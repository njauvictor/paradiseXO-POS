import { ConvexError, v } from "convex/values";
import { anyApi } from "convex/server";
import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import {
  applyStockMovement,
  formatNumber,
  getOpenShift,
  kes,
  logBillEvent,
  nextNumber,
  recomputeSalePayment,
  requireBillAccess,
  requireRole,
  resolveActor
} from "./lib";
import type {Role} from "./lib";
import { roleValidator } from "./roleValidator";
import { occupyTable, releaseTableForOrder } from "./tables";
import { syncBillStatus } from "./bills";
import { logAudit } from "./audit";

const ORDER_ROLES: Role[] = [
  "waiter",
  "counter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];
const DISPATCH_ROLES: Role[] = [
  "counter",
  "supervisor",
  "manager",
  "admin",
  "super-admin",
];
const PAY_ROLES: Role[] = [
  "waiter",
  "counter",
  "supervisor",
  "manager",
  "admin",
  "super-admin",
];
// Wastage applies immediately only for manager and above — everyone else
// files a request the counter confirms and a manager approves.
const WASTE_APPROVE_ROLES: Role[] = ["manager", "admin", "super-admin"];

const orderTypeValidator = v.union(
  v.literal("dine_in"),
  v.literal("takeaway"),
  v.literal("delivery"),
);

async function getOrderOrThrow(ctx: MutationCtx, orderId: Id<"orders">) {
  const order = await ctx.db.get("orders", orderId);
  if (order === null) throw new ConvexError("Order not found");
  return order;
}

export async function recomputeOrderTotals(
  ctx: MutationCtx,
  orderId: Id<"orders">,
) {
  const items = await ctx.db
    .query("orderItems")
    .withIndex("by_order", (q) => q.eq("orderId", orderId))
    .collect();
  const subtotal = items
    .filter((i) => i.status !== "cancelled")
    .reduce((sum, i) => sum + i.unitPriceCents * i.quantity, 0);
  const order = await ctx.db.get("orders", orderId);
  const discount = order?.discountCents ?? 0;
  const total = Math.max(0, subtotal - discount);
  await ctx.db.patch("orders", orderId, { subtotalCents: subtotal, totalCents: total });
  return { subtotal, total };
}

// Stock units consumed by one order item — shots convert to a fraction of
// a stock unit (same math dispatchOrder uses when debiting).
function itemStockUnits(
  product: Doc<"products">,
  item: { quantity: number; soldAsShots?: boolean; shotsPerUnit?: number },
): number {
  const spu = item.shotsPerUnit ?? product.shotsPerUnit;
  return item.soldAsShots === true && spu !== undefined && spu > 0
    ? item.quantity / spu
    : item.quantity;
}

// Units still sellable for a tracked product: on-hand minus what's already
// promised on open/sent orders (stock only debits at dispatch, so orders
// in the pipeline still reserve their units).
async function availableStockUnits(
  ctx: MutationCtx,
  product: Doc<"products">,
  excludeItemId?: Id<"orderItems">,
): Promise<number> {
  const level = await ctx.db
    .query("stockLevels")
    .withIndex("by_product", (q) => q.eq("productId", product._id))
    .unique();
  const onHand = level?.systemQty ?? 0;
  const items = await ctx.db
    .query("orderItems")
    .withIndex("by_product", (q) => q.eq("productId", product._id))
    .collect();
  let reserved = 0;
  for (const item of items) {
    if (item._id === excludeItemId || item.status === "cancelled") continue;
    const order = await ctx.db.get("orders", item.orderId);
    if (
      order === null ||
      (order.status !== "open" && order.status !== "sent")
    ) {
      continue;
    }
    reserved += itemStockUnits(product, item);
  }
  return onHand - reserved;
}

function fmtStockUnits(units: number): string {
  return Number.isInteger(units) ? String(units) : units.toFixed(1);
}

async function assertOrderEditable(
  ctx: MutationCtx,
  orderId: Id<"orders">,
  actor: { staffId: Id<"staffAccounts">; role: Role },
) {
  const order = await getOrderOrThrow(ctx, orderId);
  if (order.status !== "open") {
    throw new ConvexError(`Order is ${order.status} — can't modify it`);
  }
  // Waiters can only touch their own orders; counter/supervisors/admins can modify.
  if (!["counter", "supervisor", "manager", "admin", "super-admin"].includes(actor.role) && order.openedByStaffId !== actor.staffId) {
    throw new ConvexError("This order belongs to another waiter");
  }
  return order;
}

// ---------------------------------------------------------------------------
// Waiter: build the order
// ---------------------------------------------------------------------------

export const createOrder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    type: orderTypeValidator,
    tableNumber: v.optional(v.string()),
    tableId: v.optional(v.id("tables")),
    section: v.optional(v.string()),
    customerName: v.optional(v.string()),
    notes: v.optional(v.string()),
    // Attach this order to an existing open bill. When omitted, a new bill
    // is created automatically from the order's own details.
    billId: v.optional(v.id("bills")),
  },
  returns: v.id("orders"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    const shift = await getOpenShift(ctx, actor.staff._id);
    // POS operators must be clocked in — every order/bill/payment is
    // recorded against their open shift register.
    if (
      shift === null &&
      (actor.staff.role === "waiter" || actor.staff.role === "counter")
    ) {
      throw new ConvexError("Start your shift before creating orders");
    }

    // Resolve the bill: explicit billId, or create one for this order.
    let bill: Doc<"bills"> | null = null;
    let billJustCreated = false;
    if (args.billId !== undefined) {
      bill = await ctx.db.get("bills", args.billId);
      if (bill === null) throw new ConvexError("Bill not found");
      requireBillAccess(actor, bill);
      if (bill.status !== "open") {
        throw new ConvexError("That bill is already closed");
      }
    }

    // The bill owns type/table/customer — order args are fallbacks.
    const type = bill?.type ?? args.type;
    const tableId = bill?.tableId ?? args.tableId;
    let tableNumber = bill?.tableNumber ?? args.tableNumber;
    let section = bill?.section ?? args.section;
    const customerName = bill?.customerName ?? args.customerName;
    const notes = bill?.customerNote ?? args.notes;

    // Fill table details from the table record when we have a tableId.
    if (tableId !== undefined) {
      const table = await ctx.db.get("tables", tableId);
      if (table === null) throw new ConvexError("Table not found");
      tableNumber = table.tableNumber;
      section = table.section;
    }

    if (bill === null) {
      const bn = await nextNumber(ctx, "bill");
      const billId = await ctx.db.insert("bills", {
        billNumber: formatNumber("BIL", bn),
        status: "open",
        type,
        tableId,
        tableNumber: tableNumber?.trim() || undefined,
        section: section?.trim() || undefined,
        customerName: customerName?.trim() || undefined,
        customerNote: notes?.trim() || undefined,
        openedByStaffId: actor.staff._id,
        shiftId: shift?._id,
      });
      bill = (await ctx.db.get("bills", billId))!;
      billJustCreated = true;
    }

    const n = await nextNumber(ctx, "order");
    const orderNumber = formatNumber("ORD", n);
    const orderId = await ctx.db.insert("orders", {
      orderNumber,
      status: "open",
      type,
      tableNumber,
      tableId,
      section,
      customerName,
      notes,
      billId: bill._id,
      billNumber: bill.billNumber,
      subtotalCents: 0,
      totalCents: 0,
      openedByStaffId: actor.staff._id,
      shiftId: shift?._id,
    });

    // A table can have many simultaneous open bills — no restriction.
    // Always update the pointer to the latest order for display purposes.
    if (tableId !== undefined) {
      const table = await ctx.db.get("tables", tableId);
      if (table !== null) {
        await occupyTable(ctx, tableId, orderId, customerName, notes);
      }
    }
    if (billJustCreated) {
      await logBillEvent(ctx, {
        billId: bill._id,
        type: "bill_opened",
        staffId: actor.staff._id,
        summary: `Bill opened · ${type.replace("_", " ")}${tableNumber ? ` · Table ${tableNumber}` : ""}${section ? ` (${section})` : ""}`,
      });
    }
    await logBillEvent(ctx, {
      billId: bill._id,
      orderId,
      type: "order_added",
      staffId: actor.staff._id,
      summary: `${orderNumber} added · ${type.replace("_", " ")}${tableNumber ? ` · Table ${tableNumber}` : ""}${customerName ? ` · ${customerName}` : ""}`,
    });
    if (billJustCreated) {
      await logAudit(ctx, actor, {
        action: "bill.opened",
        category: "bill",
        summary: `Bill ${bill.billNumber} opened · ${type.replace("_", " ")}${tableNumber ? ` · Table ${tableNumber}` : ""}`,
        resourceType: "bills",
        resourceId: bill._id,
      });
    }
    await logAudit(ctx, actor, {
      action: "order.created",
      category: "order",
      summary: `${orderNumber} created · ${type.replace("_", " ")}${tableNumber ? ` · Table ${tableNumber}` : ""}${customerName ? ` · ${customerName}` : ""} · ${bill.billNumber}`,
      resourceType: "orders",
      resourceId: orderId,
      metadata: { billId: bill._id, billNumber: bill.billNumber },
    });
    return orderId;
  },
});

export const addOrderItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    productId: v.id("products"),
    quantity: v.number(),
    soldAsShots: v.optional(v.boolean()),
    note: v.optional(v.string()),
  },
  returns: v.id("orderItems"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new ConvexError("Quantity must be a positive whole number");
    }
    const order = await assertOrderEditable(ctx, args.orderId, { staffId: actor.staff._id, role: actor.staff.role });
    const product = await ctx.db.get("products", args.productId);
    if (product === null || !product.isActive) {
      throw new ConvexError("Product not found or inactive");
    }
    const soldAsShots = args.soldAsShots === true;
    if (soldAsShots && (product.shotPriceCents === undefined || product.shotsPerUnit === undefined)) {
      throw new ConvexError("This product isn't sold by shots");
    }
    if (product.trackStock) {
      const units = itemStockUnits(product, {
        quantity: args.quantity,
        soldAsShots,
      });
      const available = await availableStockUnits(ctx, product);
      if (available <= 0) {
        throw new ConvexError(`${product.name} is out of stock`);
      }
      if (units > available + 1e-9) {
        throw new ConvexError(
          `Only ${fmtStockUnits(Math.max(0, available))} × ${product.name} in stock`,
        );
      }
    }
    const itemId = await ctx.db.insert("orderItems", {
      orderId: args.orderId,
      productId: args.productId,
      productName: product.name,
      unitPriceCents: soldAsShots ? product.shotPriceCents! : product.priceCents,
      quantity: args.quantity,
      soldAsShots: soldAsShots || undefined,
      shotsPerUnit: soldAsShots ? product.shotsPerUnit : undefined,
      note: args.note,
      status: "pending",
    });
    await recomputeOrderTotals(ctx, args.orderId);
    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: args.orderId,
        type: "items_changed",
        staffId: actor.staff._id,
        summary: `Added ${args.quantity} × ${product.name}`,
      });
    }
    await logAudit(ctx, actor, {
      action: "order.item_added",
      category: "order",
      summary: `${order.orderNumber}: added ${args.quantity} × ${product.name}`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: { productId: args.productId, quantity: args.quantity, itemId },
    });
    return itemId;
  },
});

export const updateOrderItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    itemId: v.id("orderItems"),
    quantity: v.optional(v.number()),
    soldAsShots: v.optional(v.boolean()),
    note: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    const order = await assertOrderEditable(ctx, args.orderId, { staffId: actor.staff._id, role: actor.staff.role });
    const item = await ctx.db.get("orderItems", args.itemId);
    if (item === null || item.orderId !== args.orderId) {
      throw new ConvexError("Order item not found");
    }
    const patch: {
      quantity?: number;
      unitPriceCents?: number;
      soldAsShots?: boolean | undefined;
      shotsPerUnit?: number | undefined;
      note?: string | undefined;
    } = {};
    if (args.quantity !== undefined) {
      if (!Number.isInteger(args.quantity) || args.quantity < 1) {
        throw new ConvexError("Quantity must be a positive whole number");
      }
      patch.quantity = args.quantity;
    }
    if (args.soldAsShots !== undefined) {
      const product = await ctx.db.get("products", item.productId);
      if (product === null) throw new ConvexError("Product not found");
      if (args.soldAsShots) {
        if (product.shotPriceCents === undefined || product.shotsPerUnit === undefined) {
          throw new ConvexError("This product isn't sold by shots");
        }
        patch.soldAsShots = true;
        patch.unitPriceCents = product.shotPriceCents;
        patch.shotsPerUnit = product.shotsPerUnit;
      } else {
        patch.soldAsShots = undefined;
        patch.shotsPerUnit = undefined;
        patch.unitPriceCents = product.priceCents;
      }
    }
    if (args.note !== undefined) {
      patch.note = args.note === null ? undefined : args.note;
    }
    // Stock guard: the item's new reservation (this item excluded from the
    // reserved total) must fit in what's left.
    if (args.quantity !== undefined || args.soldAsShots !== undefined) {
      const product = await ctx.db.get("products", item.productId);
      if (product !== null && product.trackStock) {
        const newUnits = itemStockUnits(product, {
          quantity: args.quantity ?? item.quantity,
          soldAsShots: args.soldAsShots ?? item.soldAsShots === true,
        });
        const available = await availableStockUnits(
          ctx,
          product,
          args.itemId,
        );
        if (newUnits > available + 1e-9) {
          throw new ConvexError(
            `Only ${fmtStockUnits(Math.max(0, available))} × ${product.name} in stock`,
          );
        }
      }
    }
    await ctx.db.patch("orderItems", args.itemId, patch);
    await recomputeOrderTotals(ctx, args.orderId);
    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: args.orderId,
        type: "items_changed",
        staffId: actor.staff._id,
        summary: `Updated ${item.productName}${args.quantity !== undefined ? ` → qty ${args.quantity}` : ""}`,
      });
    }
    await logAudit(ctx, actor, {
      action: "order.item_updated",
      category: "order",
      summary: `${order.orderNumber}: updated ${item.productName}${args.quantity !== undefined ? ` → qty ${args.quantity}` : ""}`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: { itemId: args.itemId, patch },
    });
    return null;
  },
});

export const removeOrderItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    itemId: v.id("orderItems"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    const order = await assertOrderEditable(ctx, args.orderId, { staffId: actor.staff._id, role: actor.staff.role });
    const item = await ctx.db.get("orderItems", args.itemId);
    if (item === null || item.orderId !== args.orderId) {
      throw new ConvexError("Order item not found");
    }
    await ctx.db.delete("orderItems", args.itemId);
    await recomputeOrderTotals(ctx, args.orderId);
    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: args.orderId,
        type: "items_changed",
        staffId: actor.staff._id,
        summary: `Removed ${item.productName}`,
      });
    }
    await logAudit(ctx, actor, {
      action: "order.item_removed",
      category: "order",
      summary: `${order.orderNumber}: removed ${item.quantity} × ${item.productName}`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: { itemId: args.itemId },
    });
    return null;
  },
});

export const setOrderDiscount = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    discountCents: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    if (args.discountCents < 0) throw new ConvexError("Discount can't be negative");
    const order = await assertOrderEditable(ctx, args.orderId, { staffId: actor.staff._id, role: actor.staff.role });
    await ctx.db.patch("orders", args.orderId, {
      discountCents: args.discountCents,
    });
    await recomputeOrderTotals(ctx, args.orderId);
    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: args.orderId,
        type: "discount_set",
        staffId: actor.staff._id,
        summary: `Discount set — ${kes(args.discountCents)}`,
      });
    }
    await logAudit(ctx, actor, {
      action: "order.discount_set",
      category: "order",
      summary: `${order.orderNumber}: discount set — ${kes(args.discountCents)}`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: { discountCents: args.discountCents },
    });
    return null;
  },
});

// Waiter sends the order to the counter.
export const sendToCounter = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    const order = await getOrderOrThrow(ctx, args.orderId);
    if (order.status !== "open") {
      throw new ConvexError(`Order is already ${order.status}`);
    }
    if (order.openedByStaffId !== actor.staff._id && !["counter", "supervisor", "manager", "admin", "super-admin"].includes(actor.staff.role)) {
      throw new ConvexError("This order belongs to another waiter");
    }
    const items = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .collect();
    const active = items.filter((i) => i.status !== "cancelled");
    if (active.length === 0) {
      throw new ConvexError("Add at least one item before sending");
    }
    await ctx.db.patch("orders", args.orderId, { status: "sent" });
    for (const item of active) {
      if (item.status === "pending") {
        await ctx.db.patch("orderItems", item._id, { status: "sent" });
      }
    }
    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: args.orderId,
        type: "order_sent",
        staffId: actor.staff._id,
        summary: `${order.orderNumber} sent to counter`,
      });
    }
    await logAudit(ctx, actor, {
      action: "order.sent",
      category: "order",
      summary: `${order.orderNumber} sent to counter`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: { billId: order.billId, totalCents: order.totalCents },
    });
    return null;
  },
});

// Cancel before dispatch — no stock has moved yet.
export const cancelOrder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    const order = await getOrderOrThrow(ctx, args.orderId);
    if (!["open", "sent"].includes(order.status)) {
      throw new ConvexError(
        order.status === "dispatched" || order.status === "closed"
          ? "Order already dispatched — use refund instead"
          : `Order is already ${order.status}`,
      );
    }
    if (order.openedByStaffId !== actor.staff._id && !["counter", "supervisor", "manager", "admin", "super-admin"].includes(actor.staff.role)) {
      throw new ConvexError("This order belongs to another waiter");
    }
    await ctx.db.patch("orders", args.orderId, { status: "cancelled" });
    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: args.orderId,
        type: "order_cancelled",
        staffId: actor.staff._id,
        summary: `${order.orderNumber} cancelled${args.reason ? ` — ${args.reason}` : ""}`,
      });
    }
    await releaseTableForOrder(ctx, order);
    await syncBillStatus(ctx, order.billId, actor.staff._id);
    await logAudit(ctx, actor, {
      action: "order.cancelled",
      category: "order",
      severity: "warning",
      summary: `${order.orderNumber} cancelled${args.reason ? ` — ${args.reason}` : ""}`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: { billId: order.billId, reason: args.reason, totalCents: order.totalCents },
    });
    return null;
  },
});

// Wastage: For orders destroyed before the customer takes it (broken, spilled, burnt, etc.)
// Can be recorded by waiter (for their order) or counter/supervisor/admin (any order).
export const wasteOrder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    explanation: v.string(),
  },
  returns: v.object({ pendingApproval: v.boolean() }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    const explanation = args.explanation.trim();
    if (!explanation) {
      throw new ConvexError("An explanation is required for wasted/destroyed orders");
    }
    const order = await getOrderOrThrow(ctx, args.orderId);
    if (order.status === "cancelled") {
      throw new ConvexError("Order is already cancelled");
    }
    if (order.status === "closed") {
      throw new ConvexError("Order is already closed/paid — use return/refund instead");
    }
    if (
      actor.staff.role === "waiter" &&
      order.openedByStaffId !== actor.staff._id
    ) {
      throw new ConvexError("This order belongs to another waiter");
    }

    if (!WASTE_APPROVE_ROLES.includes(actor.staff.role)) {
      // Floor staff can't apply wastage — file a request. The counter
      // confirms the goods are physically gone, a manager approves.
      const dup = await ctx.db
        .query("wastageRequests")
        .withIndex("by_order", (q) => q.eq("orderId", order._id))
        .collect();
      if (
        dup.some(
          (r) =>
            (r.status === "pending" || r.status === "confirmed") &&
            r.itemId === undefined,
        )
      ) {
        throw new ConvexError("A wastage request for this order is already awaiting approval");
      }
      const reqId = await ctx.db.insert("wastageRequests", {
        orderId: order._id,
        explanation,
        billId: order.billId,
        status: "pending",
        requestedByStaffId: actor.staff._id,
      });
      if (order.billId !== undefined) {
        await logBillEvent(ctx, {
          billId: order.billId,
          orderId: order._id,
          type: "wastage_requested",
          staffId: actor.staff._id,
          summary: `${order.orderNumber} wastage reported · ${explanation}`,
        });
      }
      await logAudit(ctx, actor, {
        action: "wastage.requested",
        category: "order",
        tags: ["wastage"],
        severity: "warning",
        summary: `${order.orderNumber} wastage reported · ${explanation}`,
        resourceType: "wastageRequests",
        resourceId: reqId,
        metadata: { orderId: order._id, billId: order.billId, explanation },
      });
      return { pendingApproval: true };
    }

    const shift = await getOpenShift(ctx, actor.staff._id);
    const items = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .collect();
    const active = items.filter((i) => i.status !== "cancelled");

    const sale = await ctx.db
      .query("sales")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .unique();
    if (sale !== null) {
      const pays = await ctx.db
        .query("payments")
        .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
        .collect();
      if (pays.some((p) => p.status === "completed")) {
        throw new ConvexError(
          "Order already has payments — use return/refund instead",
        );
      }
    }

    if (order.status === "dispatched") {
      // Stock was already debited as "sale" at dispatch.
      // Reversal of sale stock movement, then write waste stock movement.
      for (const item of active) {
        const product = await ctx.db.get("products", item.productId);
        if (product === null || !product.trackStock) continue;
        const shotsPerUnit = item.shotsPerUnit ?? product.shotsPerUnit;
        const qty =
          item.soldAsShots === true && shotsPerUnit !== undefined
            ? item.quantity / shotsPerUnit
            : item.quantity;

        // Reversal of sale
        await applyStockMovement(ctx, {
          productId: item.productId,
          type: "return",
          quantity: qty,
          unitCostCents: product.costCents,
          reason: `Wastage reversal of sale — ${explanation}`,
          orderId: order._id,
          saleId: sale?._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });

        // Debit as waste
        await applyStockMovement(ctx, {
          productId: item.productId,
          type: "waste",
          quantity: -qty,
          unitCostCents: product.costCents,
          reason: `Destroyed before customer took it: ${explanation}`,
          orderId: order._id,
          saleId: sale?._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }

      if (sale !== null) {
        await ctx.db.patch("sales", sale._id, {
          status: "voided",
          paymentStatus: "unpaid",
        });
        const payments = await ctx.db
          .query("payments")
          .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
          .collect();
        for (const p of payments) {
          if (p.status === "pending") {
            await ctx.db.patch("payments", p._id, {
              status: "refunded",
              note: `Voided due to wastage: ${explanation}`,
            });
          }
        }
      }
    } else {
      // open or sent — stock was not debited by dispatch yet.
      // If products were poured/prepared and destroyed, record waste now:
      for (const item of active) {
        const product = await ctx.db.get("products", item.productId);
        if (product === null || !product.trackStock) continue;
        const shotsPerUnit = item.shotsPerUnit ?? product.shotsPerUnit;
        const qty =
          item.soldAsShots === true && shotsPerUnit !== undefined
            ? item.quantity / shotsPerUnit
            : item.quantity;

        await applyStockMovement(ctx, {
          productId: item.productId,
          type: "waste",
          quantity: -qty,
          unitCostCents: product.costCents,
          reason: `Destroyed before customer took it: ${explanation}`,
          orderId: order._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }
    }

    await ctx.db.patch("orders", args.orderId, {
      status: "cancelled",
      notes: (order.notes ? `${order.notes} · ` : "") + `[WASTAGE] ${explanation}`,
    });
    for (const item of active) {
      await ctx.db.patch("orderItems", item._id, { status: "cancelled" });
    }

    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: args.orderId,
        type: "order_cancelled",
        staffId: actor.staff._id,
        summary: `${order.orderNumber} marked as wastage (destroyed) · ${explanation}`,
      });
    }

    await releaseTableForOrder(ctx, order);
    await syncBillStatus(ctx, order.billId, actor.staff._id);
    await logAudit(ctx, actor, {
      action: "order.wasted",
      category: "order",
      tags: ["wastage"],
      severity: "warning",
      summary: `${order.orderNumber} wasted/destroyed · ${explanation}`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: { billId: order.billId, explanation, totalCents: order.totalCents },
    });
    return { pendingApproval: false };
  },
});

// Wastage for a single order item (or part of its quantity) — e.g. one bottle
// broke, one plate spilled. Mirrors wasteOrder's stock handling per item.
export const wasteOrderItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    itemId: v.id("orderItems"),
    quantity: v.optional(v.number()),
    explanation: v.string(),
  },
  returns: v.object({ pendingApproval: v.boolean() }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ORDER_ROLES);
    const explanation = args.explanation.trim();
    if (!explanation) {
      throw new ConvexError("An explanation is required for wastage");
    }
    const order = await getOrderOrThrow(ctx, args.orderId);
    if (order.status === "cancelled") {
      throw new ConvexError("Order is already cancelled");
    }
    if (order.status === "closed") {
      throw new ConvexError("Order is already closed/paid — use return/refund instead");
    }
    if (
      actor.staff.role === "waiter" &&
      order.openedByStaffId !== actor.staff._id
    ) {
      throw new ConvexError("This order belongs to another waiter");
    }
    const item = await ctx.db.get("orderItems", args.itemId);
    if (item === null || item.orderId !== args.orderId) {
      throw new ConvexError("Order item not found");
    }
    if (item.status === "cancelled") {
      throw new ConvexError("Item is already cancelled");
    }
    const qty = args.quantity ?? item.quantity;
    if (!(qty > 0) || qty > item.quantity + 1e-9) {
      throw new ConvexError(`Quantity must be between 0 and ${item.quantity}`);
    }

    if (!WASTE_APPROVE_ROLES.includes(actor.staff.role)) {
      // Floor staff can't apply wastage — file a request for counter
      // confirmation and manager approval.
      const dup = await ctx.db
        .query("wastageRequests")
        .withIndex("by_order", (q) => q.eq("orderId", order._id))
        .collect();
      if (
        dup.some(
          (r) =>
            (r.status === "pending" || r.status === "confirmed") &&
            r.itemId === args.itemId,
        )
      ) {
        throw new ConvexError("A wastage request for this item is already awaiting approval");
      }
      const reqId = await ctx.db.insert("wastageRequests", {
        orderId: order._id,
        itemId: args.itemId,
        quantity: qty,
        productName: item.productName,
        explanation,
        billId: order.billId,
        status: "pending",
        requestedByStaffId: actor.staff._id,
      });
      if (order.billId !== undefined) {
        await logBillEvent(ctx, {
          billId: order.billId,
          orderId: order._id,
          type: "wastage_requested",
          staffId: actor.staff._id,
          summary: `${order.orderNumber} wastage reported · ${qty} × ${item.productName} — ${explanation}`,
        });
      }
      await logAudit(ctx, actor, {
        action: "wastage.requested",
        category: "order",
        tags: ["wastage"],
        severity: "warning",
        summary: `${order.orderNumber} wastage reported · ${qty} × ${item.productName} — ${explanation}`,
        resourceType: "wastageRequests",
        resourceId: reqId,
        metadata: {
          orderId: order._id,
          itemId: args.itemId,
          quantity: qty,
          billId: order.billId,
          explanation,
        },
      });
      return { pendingApproval: true };
    }

    const shift = await getOpenShift(ctx, actor.staff._id);
    const product = await ctx.db.get("products", item.productId);
    const sale = await ctx.db
      .query("sales")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .unique();
    if (sale !== null) {
      const pays = await ctx.db
        .query("payments")
        .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
        .collect();
      if (pays.some((p) => p.status === "completed")) {
        throw new ConvexError(
          "Order already has payments — use return/refund instead",
        );
      }
    }

    if (product !== null && product.trackStock) {
      const shotsPerUnit = item.shotsPerUnit ?? product.shotsPerUnit;
      const units =
        item.soldAsShots === true && shotsPerUnit !== undefined
          ? qty / shotsPerUnit
          : qty;
      if (order.status === "dispatched") {
        // Stock was debited as a sale at dispatch — reclassify to waste.
        await applyStockMovement(ctx, {
          productId: item.productId,
          type: "return",
          quantity: units,
          unitCostCents: product.costCents,
          reason: `Wastage reversal of sale — ${explanation}`,
          orderId: order._id,
          saleId: sale?._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }
      await applyStockMovement(ctx, {
        productId: item.productId,
        type: "waste",
        quantity: -units,
        unitCostCents: product.costCents,
        reason: `Destroyed before customer took it: ${explanation}`,
        orderId: order._id,
        saleId: sale?._id,
        shiftId: shift?._id,
        createdByStaffId: actor.staff._id,
      });
    }

    const remaining = item.quantity - qty;
    await ctx.db.patch("orderItems", item._id, {
      quantity: remaining,
      ...(remaining <= 1e-9 ? { status: "cancelled" as const } : {}),
    });
    await recomputeOrderTotals(ctx, args.orderId);

    const fresh = (await ctx.db.get("orders", args.orderId))!;
    if (order.status === "dispatched" && sale !== null) {
      await ctx.db.patch("sales", sale._id, {
        subtotalCents: fresh.subtotalCents,
        discountCents: fresh.discountCents,
        totalCents: fresh.totalCents,
      });
      await recomputeSalePayment(ctx, { ...sale, totalCents: fresh.totalCents });
    }

    // If nothing active remains on the order, close it out like wasteOrder.
    const items = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .collect();
    const active = items.filter((i) => i.status !== "cancelled");
    if (active.length === 0 && fresh.status !== "cancelled") {
      await ctx.db.patch("orders", args.orderId, { status: "cancelled" });
      await releaseTableForOrder(ctx, fresh);
      await syncBillStatus(ctx, fresh.billId, actor.staff._id);
    }

    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: args.orderId,
        type: "items_changed",
        staffId: actor.staff._id,
        summary: `${order.orderNumber}: wasted ${qty} × ${item.productName} — ${explanation}`,
      });
    }
    await logAudit(ctx, actor, {
      action: "order.item_wasted",
      category: "order",
      tags: ["wastage"],
      severity: "warning",
      summary: `${order.orderNumber}: wasted ${qty} × ${item.productName} — ${explanation}`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: {
        itemId: args.itemId,
        quantity: qty,
        explanation,
      },
    });
    return { pendingApproval: false };
  },
});

// ---------------------------------------------------------------------------
// Wastage approval workflow
// ---------------------------------------------------------------------------

// Counter+ confirms a reported wastage — the goods are physically verified
// gone. Manager+ then approves, which applies the stock/totals changes.
export const confirmWastageRequest = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    requestId: v.id("wastageRequests"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, DISPATCH_ROLES);
    const req = await ctx.db.get("wastageRequests", args.requestId);
    if (req === null) throw new ConvexError("Wastage request not found");
    if (req.status !== "pending") {
      throw new ConvexError(`Wastage request is already ${req.status}`);
    }
    await ctx.db.patch("wastageRequests", req._id, {
      status: "confirmed",
      confirmedByStaffId: actor.staff._id,
    });
    return null;
  },
});

// Manager+ approves (applies the wastage) or rejects a confirmed request.
export const decideWastageRequest = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    requestId: v.id("wastageRequests"),
    approve: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    const req = await ctx.db.get("wastageRequests", args.requestId);
    if (req === null) throw new ConvexError("Wastage request not found");
    if (req.status !== "confirmed") {
      throw new ConvexError("Counter must confirm this wastage first");
    }
    if (args.approve) {
      requireRole(actor, WASTE_APPROVE_ROLES);
      // Re-run the same mutation as the approver — it re-validates current
      // order state and applies stock/totals atomically.
      if (req.itemId !== undefined) {
        await ctx.runMutation(anyApi.orders.wasteOrderItem, {
          sessionToken: args.sessionToken,
          orderId: req.orderId,
          itemId: req.itemId,
          quantity: req.quantity,
          explanation: req.explanation,
        });
      } else {
        await ctx.runMutation(anyApi.orders.wasteOrder, {
          sessionToken: args.sessionToken,
          orderId: req.orderId,
          explanation: req.explanation,
        });
      }
      await ctx.db.patch("wastageRequests", req._id, {
        status: "applied",
        decidedByStaffId: actor.staff._id,
        decidedAt: Date.now(),
      });
    } else {
      requireRole(actor, DISPATCH_ROLES);
      await ctx.db.patch("wastageRequests", req._id, {
        status: "rejected",
        decidedByStaffId: actor.staff._id,
        decidedAt: Date.now(),
      });
    }
    return null;
  },
});

// Pending + counter-confirmed wastage requests for the approval panel.
export const listWastageRequests = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(
      v.union(v.literal("pending"), v.literal("confirmed")),
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, DISPATCH_ROLES);
    const statuses =
      args.status !== undefined ? [args.status] : (["pending", "confirmed"] as const);
    const rows = [];
    for (const s of statuses) {
      rows.push(
        ...(await ctx.db
          .query("wastageRequests")
          .withIndex("by_status", (q) => q.eq("status", s))
          .order("desc")
          .take(Math.min(args.limit ?? 100, 200))),
      );
    }
    rows.sort((a, b) => b._creationTime - a._creationTime);
    const result = [];
    for (const r of rows) {
      const order = await ctx.db.get("orders", r.orderId);
      const bill =
        r.billId !== undefined ? await ctx.db.get("bills", r.billId) : null;
      const requester = await ctx.db.get("staffAccounts", r.requestedByStaffId);
      const confirmer =
        r.confirmedByStaffId !== undefined
          ? await ctx.db.get("staffAccounts", r.confirmedByStaffId)
          : null;
      result.push({
        ...r,
        orderNumber: order?.orderNumber ?? "?",
        tableNumber: order?.tableNumber,
        customerName: order?.customerName ?? bill?.customerName,
        billNumber: bill?.billNumber,
        requestedByName:
          requester?.displayName ?? requester?.username ?? "?",
        confirmedByName: confirmer?.displayName ?? confirmer?.username,
      });
    }
    return { viewerRole: actor.staff.role, requests: result };
  },
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const orderItemView = v.object({
  _id: v.id("orderItems"),
  orderId: v.id("orders"),
  _creationTime: v.number(),
  productId: v.id("products"),
  productName: v.string(),
  unitPriceCents: v.number(),
  quantity: v.number(),
  returnedQty: v.optional(v.number()),
  soldAsShots: v.optional(v.boolean()),
  shotsPerUnit: v.optional(v.number()),
  note: v.optional(v.string()),
  status: v.union(
    v.literal("pending"),
    v.literal("sent"),
    v.literal("served"),
    v.literal("cancelled"),
  ),
});

const orderView = v.object({
  _id: v.id("orders"),
  orderNumber: v.string(),
  status: v.union(
    v.literal("open"),
    v.literal("sent"),
    v.literal("dispatched"),
    v.literal("closed"),
    v.literal("cancelled"),
  ),
  type: orderTypeValidator,
  tableNumber: v.optional(v.string()),
  tableId: v.optional(v.id("tables")),
  tableName: v.optional(v.string()),
  section: v.optional(v.string()),
  customerName: v.optional(v.string()),
  notes: v.optional(v.string()),
  billId: v.optional(v.id("bills")),
  billNumber: v.optional(v.string()),
  subtotalCents: v.number(),
  discountCents: v.optional(v.number()),
  totalCents: v.number(),
  returnedCents: v.optional(v.number()),
  openedByStaffId: v.id("staffAccounts"),
  waiterName: v.string(),
  shiftId: v.optional(v.id("shifts")),
  _creationTime: v.number(),
});

export const myOrders = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(orderView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "waiter",
      "supervisor",
      "manager",
      "accountant",
      "admin",
      "super-admin",
    ]);
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_waiter", (q) => q.eq("openedByStaffId", actor.staff._id))
      .order("desc")
      .take(100);
    // Every order here belongs to the actor — resolve the name once instead
    // of a staffAccounts read per order (was an N+1 on every screen load).
    const waiterName = actor.staff.displayName || actor.staff.username || "?";
    // Resolve table labels once per distinct table (not per order).
    const tableIds = [
      ...new Set(
        orders
          .map((o) => o.tableId)
          .filter((id): id is Id<"tables"> => id !== undefined),
      ),
    ];
    const tableNames = new Map<Id<"tables">, string>();
    await Promise.all(
      tableIds.map(async (id) => {
        const t = await ctx.db.get("tables", id);
        if (t?.name !== undefined) tableNames.set(id, t.name);
      }),
    );
    return orders.map((o) => ({
      ...o,
      waiterName,
      tableName: o.tableId !== undefined ? tableNames.get(o.tableId) : undefined,
    }));
  },
});

const orderDetailsView = v.object({
  order: orderView,
  items: v.array(orderItemView),
  saleId: v.optional(v.id("sales")),
  sale: v.optional(
    v.object({
      _id: v.id("sales"),
      saleNumber: v.string(),
      status: v.union(
        v.literal("completed"),
        v.literal("voided"),
        v.literal("refunded"),
      ),
      paymentStatus: v.union(
        v.literal("unpaid"),
        v.literal("partially_paid"),
        v.literal("paid"),
      ),
      totalCents: v.number(),
      returnedCents: v.optional(v.number()),
      waiterName: v.string(),
      counterName: v.string(),
      _creationTime: v.number(),
    }),
  ),
  payments: v.array(
    v.object({
      _id: v.id("payments"),
      method: v.string(),
      amountCents: v.number(),
      status: v.string(),
      note: v.optional(v.string()),
      payerName: v.optional(v.string()),
      referenceCode: v.optional(v.string()),
      transactionAt: v.optional(v.string()),
      receivedByName: v.string(),
      confirmedByName: v.optional(v.string()),
      confirmedAt: v.optional(v.number()),
      tenderedCents: v.optional(v.number()),
      changeCents: v.optional(v.number()),
      tipCents: v.optional(v.number()),
      _creationTime: v.number(),
    }),
  ),
});

export const orderDetails = query({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
  },
  returns: v.union(v.null(), orderDetailsView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    const order = await ctx.db.get("orders", args.orderId);
    if (order === null) return null;
    // Waiters may only inspect their own orders.
    if (
      actor.staff.role === "waiter" &&
      order.openedByStaffId !== actor.staff._id
    ) {
      return null;
    }
    const items = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .collect();
    const waiter = await ctx.db.get("staffAccounts", order.openedByStaffId);
    const sale = await ctx.db
      .query("sales")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .unique();
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .collect();

    const nameCache = new Map<Id<"staffAccounts">, string>();
    const staffName = async (id: Id<"staffAccounts">) => {
      const hit = nameCache.get(id);
      if (hit !== undefined) return hit;
      const s = await ctx.db.get("staffAccounts", id);
      const name = s?.displayName ?? s?.username ?? "?";
      nameCache.set(id, name);
      return name;
    };

    let saleView;
    if (sale !== null) {
      const [waiterName, counterName] = await Promise.all([
        staffName(sale.waiterStaffId),
        staffName(sale.counterStaffId),
      ]);
      saleView = {
        _id: sale._id,
        saleNumber: sale.saleNumber,
        status: sale.status,
        paymentStatus: sale.paymentStatus,
        totalCents: sale.totalCents,
        returnedCents: sale.returnedCents,
        waiterName,
        counterName,
        _creationTime: sale._creationTime,
      };
    }
    const paymentViews = [];
    for (const p of payments) {
      paymentViews.push({
        _id: p._id,
        method: p.method,
        amountCents: p.amountCents,
        status: p.status,
        note: p.note,
        payerName: p.payerName,
        referenceCode: p.referenceCode,
        transactionAt: p.transactionAt,
        receivedByName: await staffName(p.receivedByStaffId),
        confirmedByName:
          p.confirmedByStaffId !== undefined
            ? await staffName(p.confirmedByStaffId)
            : undefined,
        confirmedAt: p.confirmedAt,
        tenderedCents: p.tenderedCents,
        changeCents: p.changeCents,
        tipCents: p.tipCents,
        _creationTime: p._creationTime,
      });
    }
    const table =
      order.tableId !== undefined
        ? await ctx.db.get("tables", order.tableId)
        : null;
    return {
      order: {
        ...order,
        waiterName: waiter?.displayName ?? waiter?.username ?? "?",
        tableName: table?.name,
      },
      items,
      saleId: sale?._id,
      sale: saleView,
      payments: paymentViews,
    };
  },
});

// Counter view: every order (any status) with its waiter and payment
// methods — powers the counter "Orders" tab for edit/adjust access.
export const counterOrders = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("open"),
        v.literal("sent"),
        v.literal("dispatched"),
        v.literal("closed"),
        v.literal("cancelled"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  returns: v.array(
    orderView.extend({
      paymentMethods: v.array(v.string()),
      pendingPaymentMethods: v.array(v.string()),
      openedByRole: v.optional(roleValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ["counter", "supervisor", "manager", "admin", "super-admin"]);
    const limit = Math.min(args.limit ?? 200, 500);
    const orders =
      args.status !== undefined
        ? await ctx.db
            .query("orders")
            .withIndex("by_status", (q) => q.eq("status", args.status!))
            .order("desc")
            .take(limit)
        : await ctx.db.query("orders").order("desc").take(limit);
    const result = [];
    for (const o of orders) {
      const waiter = await ctx.db.get("staffAccounts", o.openedByStaffId);
      const payments = await ctx.db
        .query("payments")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .collect();
      const paid = new Set<string>();
      const pending = new Set<string>();
      for (const p of payments) {
        if (p.status === "completed") paid.add(p.method);
        else if (p.status === "pending") pending.add(p.method);
      }
      result.push({
        ...o,
        waiterName: waiter?.displayName ?? waiter?.username ?? "?",
        openedByRole: waiter?.role,
        paymentMethods: [...paid],
        pendingPaymentMethods: [...pending],
      });
    }
    return result;
  },
});

// Admin/supervisor view of every order, enriched with the payment methods
// used (completed) and awaiting confirmation (pending) on each order, plus
// the counter staff member who closed the sale (when one exists).
const adminOrderView = orderView.extend({
  paymentMethods: v.array(v.string()),
  pendingPaymentMethods: v.array(v.string()),
  saleId: v.optional(v.id("sales")),
  counterStaffId: v.optional(v.id("staffAccounts")),
  counterName: v.optional(v.string()),
});

export const listOrders = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("open"),
        v.literal("sent"),
        v.literal("dispatched"),
        v.literal("closed"),
        v.literal("cancelled"),
      ),
    ),
    // Epoch-ms bounds on the order creation time — powers the admin
    // date/hour filters without scanning the whole table client-side.
    createdAfter: v.optional(v.number()),
    createdBefore: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.array(adminOrderView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "supervisor",
      "manager",
      "accountant",
      "admin",
      "super-admin",
    ]);
    const limit = Math.min(args.limit ?? 200, 1000);
    const orders =
      args.status !== undefined
        ? await ctx.db
            .query("orders")
            .withIndex("by_status", (q) => q.eq("status", args.status!))
            .order("desc")
            .take(limit)
        : await ctx.db.query("orders").order("desc").take(limit);
    const result = [];
    for (const o of orders) {
      if (
        (args.createdAfter !== undefined && o._creationTime < args.createdAfter) ||
        (args.createdBefore !== undefined && o._creationTime > args.createdBefore)
      ) {
        continue;
      }
      const waiter = await ctx.db.get("staffAccounts", o.openedByStaffId);
      const payments = await ctx.db
        .query("payments")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .collect();
      const paid = new Set<string>();
      const pending = new Set<string>();
      for (const p of payments) {
        if (p.status === "completed") paid.add(p.method);
        else if (p.status === "pending") pending.add(p.method);
      }
      const sale = await ctx.db
        .query("sales")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .unique();
      const counter =
        sale !== null
          ? await ctx.db.get("staffAccounts", sale.counterStaffId)
          : null;
      result.push({
        ...o,
        waiterName: waiter?.displayName ?? waiter?.username ?? "?",
        paymentMethods: [...paid],
        pendingPaymentMethods: [...pending],
        saleId: sale?._id,
        counterStaffId: sale?.counterStaffId,
        counterName: counter?.displayName ?? counter?.username,
      });
    }
    return result;
  },
});

// Counter queue: orders waiting to be dispatched.
export const counterQueue = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    orderView.extend({
      itemCount: v.number(),
      itemsPreview: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, DISPATCH_ROLES);
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_status", (q) => q.eq("status", "sent"))
      .order("asc")
      .take(100);
    // One staffAccounts scan for all waiters instead of a get per order.
    const staff = await ctx.db.query("staffAccounts").collect();
    const nameById = new Map(
      staff.map((s) => [s._id, s.displayName || s.username || "?"]),
    );
    const result = [];
    for (const o of orders) {
      // Item count + short product preview so the counter card is scannable
      // without expanding every order.
      const items = await ctx.db
        .query("orderItems")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .collect();
      // Only items still awaiting dispatch count — served items were
      // already sent to the floor by an earlier partial dispatch.
      const active = items.filter(
        (i) => i.status !== "cancelled" && i.status !== "served",
      );
      if (active.length === 0) continue;
      const itemCount = active.reduce((s, i) => s + i.quantity, 0);
      const previewParts = active
        .slice(0, 3)
        .map((i) => `${i.quantity}× ${i.productName}`);
      const itemsPreview =
        previewParts.join(", ") +
        (active.length > 3 ? ` +${active.length - 3} more` : "");
      result.push({
        ...o,
        waiterName: nameById.get(o.openedByStaffId) ?? "?",
        itemCount,
        itemsPreview,
      });
    }
    return result;
  },
});

// Dispatch queue grouped by waiter — one card per waiter containing all of
// their sent orders with full item lists, for batch dispatch.
export const counterQueueByWaiter = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      staffId: v.id("staffAccounts"),
      waiterName: v.string(),
      orderCount: v.number(),
      itemCount: v.number(),
      totalCents: v.number(),
      oldestAt: v.number(),
      orders: v.array(orderView.extend({ items: v.array(orderItemView) })),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, DISPATCH_ROLES);
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_status", (q) => q.eq("status", "sent"))
      .order("asc")
      .take(100);
    const staff = await ctx.db.query("staffAccounts").collect();
    const nameById = new Map(
      staff.map((s) => [s._id, s.displayName || s.username || "?"]),
    );
    const groups = new Map<
      Id<"staffAccounts">,
      {
        staffId: Id<"staffAccounts">;
        waiterName: string;
        orderCount: number;
        itemCount: number;
        totalCents: number;
        oldestAt: number;
        orders: Array<Doc<"orders"> & { waiterName: string; items: Doc<"orderItems">[] }>;
      }
    >();
    for (const o of orders) {
      const items = await ctx.db
        .query("orderItems")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .collect();
      const active = items.filter(
        (i) => i.status !== "cancelled" && i.status !== "served",
      );
      if (active.length === 0) continue;
      const waiterName = nameById.get(o.openedByStaffId) ?? "?";
      let g = groups.get(o.openedByStaffId);
      if (g === undefined) {
        g = {
          staffId: o.openedByStaffId,
          waiterName,
          orderCount: 0,
          itemCount: 0,
          totalCents: 0,
          oldestAt: o._creationTime,
          orders: [],
        };
        groups.set(o.openedByStaffId, g);
      }
      g.orderCount += 1;
      g.itemCount += active.reduce((s, i) => s + i.quantity, 0);
      g.totalCents += o.totalCents;
      g.oldestAt = Math.min(g.oldestAt, o._creationTime);
      g.orders.push({ ...o, waiterName, items: active });
    }
    return [...groups.values()].sort((a, b) => a.oldestAt - b.oldestAt);
  },
});

// Payment queue: dispatched orders awaiting (full) payment.
export const paymentQueue = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      order: orderView,
      saleId: v.id("sales"),
      paidCents: v.number(),
      paymentStatus: v.union(
        v.literal("unpaid"),
        v.literal("partially_paid"),
        v.literal("paid"),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_status", (q) => q.eq("status", "dispatched"))
      .order("asc")
      .take(100);
    const result = [];
    for (const o of orders) {
      const sale = await ctx.db
        .query("sales")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .unique();
      if (sale === null || sale.status !== "completed" || sale.paymentStatus === "paid") {
        continue;
      }
      const payments = await ctx.db
        .query("payments")
        .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
        .collect();
      const paidCents = payments
        .filter((p) => p.status === "completed")
        .reduce((s, p) => s + p.amountCents, 0);
      const waiter = await ctx.db.get("staffAccounts", o.openedByStaffId);
      result.push({
        order: { ...o, waiterName: waiter?.displayName ?? waiter?.username ?? "?" },
        saleId: sale._id,
        paidCents,
        paymentStatus: sale.paymentStatus,
      });
    }
    return result;
  },
});
