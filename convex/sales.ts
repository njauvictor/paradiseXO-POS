import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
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
import type {Actor,Role} from "./lib";
import { releaseTableForOrder } from "./tables";
import { syncBillStatus } from "./bills";
import { recomputeOrderTotals } from "./orders";
import { logAudit } from "./audit";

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
const CONFIRM_ROLES: Role[] = [
  "counter",
  "supervisor",
  "manager",
  "admin",
  "super-admin",
];
const MANAGE_ROLES: Role[] = [
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

const paymentMethodValidator = v.union(
  v.literal("cash"),
  v.literal("card"),
  v.literal("mobile"),
  v.literal("other"),
);

// Find or create the sale record for an order. Created at dispatch (or
// first payment if that comes first) with paymentStatus "unpaid".
async function ensureSale(
  ctx: MutationCtx,
  order: Doc<"orders">,
  counterStaffId: Id<"staffAccounts">,
  shiftId: Id<"shifts"> | undefined,
) {
  const existing = await ctx.db
    .query("sales")
    .withIndex("by_order", (q) => q.eq("orderId", order._id))
    .unique();
  if (existing !== null) return existing;
  const n = await nextNumber(ctx, "sale");
  const saleId = await ctx.db.insert("sales", {
    saleNumber: formatNumber("S", n),
    orderId: order._id,
    waiterStaffId: order.openedByStaffId,
    counterStaffId,
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    totalCents: order.totalCents,
    status: "completed",
    paymentStatus: "unpaid",
    shiftId,
  });
  return (await ctx.db.get("sales", saleId))!;
}

// ---------------------------------------------------------------------------
// Counter: dispatch the order — stock debits itself here.
// ---------------------------------------------------------------------------

export const dispatchOrder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
  },
  returns: v.id("sales"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, DISPATCH_ROLES);
    const order = await ctx.db.get("orders", args.orderId);
    if (order === null) throw new ConvexError("Order not found");
    if (order.status !== "sent" && order.status !== "dispatched") {
      throw new ConvexError(`Order is ${order.status} — can't dispatch`);
    }

    const items = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .collect();
    const active = items.filter((i) => i.status !== "cancelled");
    if (active.length === 0) throw new ConvexError("Order has no items");

    const shift = await getOpenShift(ctx, actor.staff._id);
    const sale = await ensureSale(ctx, order, actor.staff._id, shift?._id);

    if (order.status === "sent") {
      // Debit stock once, at dispatch — every tracked item leaves the bar.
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
          type: "sale",
          quantity: -qty,
          unitCostCents: product.costCents,
          orderId: order._id,
          saleId: sale._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }
      await ctx.db.patch("orders", order._id, { status: "dispatched" });
      for (const item of active) {
        if (item.status === "sent") {
          await ctx.db.patch("orderItems", item._id, { status: "served" });
        }
      }
      if (order.billId !== undefined) {
        await logBillEvent(ctx, {
          billId: order.billId,
          orderId: order._id,
          type: "order_dispatched",
          staffId: actor.staff._id,
          summary: `${order.orderNumber} dispatched — stock debited`,
        });
      }
      await logAudit(ctx, actor, {
        action: "order.dispatched",
        category: "order",
        summary: `${order.orderNumber} dispatched${order.billNumber ? ` · ${order.billNumber}` : ""} — stock debited`,
        resourceType: "orders",
        resourceId: order._id,
        metadata: { saleId: sale._id, billId: order.billId },
      });
    }
    return sale._id;
  },
});

// Dispatch a subset of an order's items — the counter ticks off products as
// they leave the bar. Stock debits per item; the order flips to "dispatched"
// only once nothing is left awaiting dispatch.
export const dispatchOrderItems = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    itemIds: v.array(v.id("orderItems")),
  },
  returns: v.object({ dispatched: v.number(), remaining: v.number() }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, DISPATCH_ROLES);
    const order = await ctx.db.get("orders", args.orderId);
    if (order === null) throw new ConvexError("Order not found");
    if (order.status !== "sent") {
      throw new ConvexError(`Order is ${order.status} — can't dispatch`);
    }

    const items = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .collect();
    const wanted = new Set<Id<"orderItems">>(args.itemIds);
    const targets = items.filter(
      (i) =>
        wanted.has(i._id) &&
        i.status !== "cancelled" &&
        i.status !== "served",
    );
    if (targets.length === 0) {
      throw new ConvexError("No matching items awaiting dispatch");
    }

    const shift = await getOpenShift(ctx, actor.staff._id);
    const sale = await ensureSale(ctx, order, actor.staff._id, shift?._id);

    const done = new Set<Id<"orderItems">>();
    for (const item of targets) {
      const product = await ctx.db.get("products", item.productId);
      if (product !== null && product.trackStock) {
        const shotsPerUnit = item.shotsPerUnit ?? product.shotsPerUnit;
        const qty =
          item.soldAsShots === true && shotsPerUnit !== undefined
            ? item.quantity / shotsPerUnit
            : item.quantity;
        await applyStockMovement(ctx, {
          productId: item.productId,
          type: "sale",
          quantity: -qty,
          unitCostCents: product.costCents,
          orderId: order._id,
          saleId: sale._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }
      await ctx.db.patch("orderItems", item._id, { status: "served" });
      done.add(item._id);
    }

    const remaining = items.filter(
      (i) =>
        i.status !== "cancelled" &&
        i.status !== "served" &&
        !done.has(i._id),
    ).length;

    if (remaining === 0) {
      await ctx.db.patch("orders", order._id, { status: "dispatched" });
      if (order.billId !== undefined) {
        await logBillEvent(ctx, {
          billId: order.billId,
          orderId: order._id,
          type: "order_dispatched",
          staffId: actor.staff._id,
          summary: `${order.orderNumber} fully dispatched — stock debited`,
        });
      }
      await logAudit(ctx, actor, {
        action: "order.dispatched",
        category: "order",
        summary: `${order.orderNumber} dispatched${order.billNumber ? ` · ${order.billNumber}` : ""} — ${targets.length} item(s), stock debited`,
        resourceType: "orders",
        resourceId: order._id,
        metadata: { saleId: sale._id, billId: order.billId, items: targets.length },
      });
    } else {
      if (order.billId !== undefined) {
        await logBillEvent(ctx, {
          billId: order.billId,
          orderId: order._id,
          type: "items_dispatched",
          staffId: actor.staff._id,
          summary: `${order.orderNumber}: ${targets.length} item(s) dispatched — ${remaining} remaining`,
        });
      }
      await logAudit(ctx, actor, {
        action: "order.items_dispatched",
        category: "order",
        summary: `${order.orderNumber}: dispatched ${targets.map((i) => i.productName).join(", ")} — ${remaining} item(s) remaining`,
        resourceType: "orders",
        resourceId: order._id,
        metadata: { saleId: sale._id, billId: order.billId, items: targets.length, remaining },
      });
    }
    return { dispatched: targets.length, remaining };
  },
});

// Cancel a single item that hasn't been dispatched yet — e.g. the customer
// sent back one drink while the rest of the order still goes out.
export const cancelOrderItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    itemId: v.id("orderItems"),
    quantity: v.optional(v.number()),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [...DISPATCH_ROLES, "waiter"]);
    const order = await ctx.db.get("orders", args.orderId);
    if (order === null) throw new ConvexError("Order not found");
    if (
      actor.staff.role === "waiter" &&
      order.openedByStaffId !== actor.staff._id
    ) {
      throw new ConvexError("This order belongs to another waiter");
    }
    if (order.status !== "sent") {
      throw new ConvexError(
        order.status === "dispatched" || order.status === "closed"
          ? "Order already dispatched — use returns instead"
          : `Order is ${order.status} — can't cancel items`,
      );
    }
    const item = await ctx.db.get("orderItems", args.itemId);
    if (item === null || item.orderId !== args.orderId) {
      throw new ConvexError("Order item not found");
    }
    if (item.status === "cancelled") {
      throw new ConvexError("Item is already cancelled");
    }
    if (item.status === "served") {
      throw new ConvexError("Item already dispatched — use returns instead");
    }
    const cancelQty = args.quantity ?? item.quantity;
    if (!(cancelQty > 0) || cancelQty > item.quantity + 1e-9) {
      throw new ConvexError(`Quantity must be between 0 and ${item.quantity}`);
    }
    const isPartial = cancelQty < item.quantity - 1e-9;

    await ctx.db.patch(
      "orderItems",
      item._id,
      isPartial
        ? { quantity: item.quantity - cancelQty }
        : { status: "cancelled" },
    );
    await recomputeOrderTotals(ctx, args.orderId);
    const fresh = (await ctx.db.get("orders", args.orderId))!;

    // Keep the sale in sync if an earlier partial dispatch created one.
    const sale = await ctx.db
      .query("sales")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .unique();
    if (sale !== null) {
      await ctx.db.patch("sales", sale._id, {
        subtotalCents: fresh.subtotalCents,
        discountCents: fresh.discountCents,
        totalCents: fresh.totalCents,
      });
      await recomputeSalePayment(ctx, { ...sale, totalCents: fresh.totalCents });
    }

    const items = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .collect();
    const awaiting = items.filter(
      (i) => i.status !== "cancelled" && i.status !== "served",
    );
    const active = items.filter((i) => i.status !== "cancelled");

    if (awaiting.length === 0) {
      if (active.length === 0) {
        // Nothing left at all — the whole order is void.
        await ctx.db.patch("orders", args.orderId, { status: "cancelled" });
        await releaseTableForOrder(ctx, fresh);
        await syncBillStatus(ctx, fresh.billId, actor.staff._id);
      } else {
        // Everything remaining was already served — order is done.
        await ctx.db.patch("orders", args.orderId, { status: "dispatched" });
      }
    }

    const reasonText = args.reason !== undefined && args.reason.trim() !== ""
      ? ` — ${args.reason.trim()}`
      : "";
    if (fresh.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: fresh.billId,
        orderId: args.orderId,
        type: "items_changed",
        staffId: actor.staff._id,
        summary: `${order.orderNumber}: cancelled ${cancelQty} × ${item.productName}${reasonText}`,
      });
    }
    await logAudit(ctx, actor, {
      action: "order.item_cancelled",
      category: "order",
      severity: "warning",
      summary: `${order.orderNumber}: cancelled ${cancelQty} × ${item.productName}${reasonText}`,
      resourceType: "orders",
      resourceId: args.orderId,
      metadata: { itemId: args.itemId, reason: args.reason },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Payment — counter/supervisor/admin collects payment directly; the sale
// reconciles to paid/partially_paid. Waiters record payments via
// requestBillPayment instead so the counter can approve them first.
// ---------------------------------------------------------------------------

export const takePayment = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    method: paymentMethodValidator,
    amountCents: v.number(),
    tenderedCents: v.optional(v.number()),
    tipCents: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  returns: v.id("payments"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, CONFIRM_ROLES);
    const order = await ctx.db.get("orders", args.orderId);
    if (order === null) throw new ConvexError("Order not found");
    if (order.status !== "dispatched") {
      throw new ConvexError(
        order.status === "closed" || order.status === "cancelled"
          ? `Order is ${order.status} — can't take payment`
          : "Order must be dispatched before payment",
      );
    }
    // Counters settle only bills/orders they opened themselves.
    if (actor.staff.role === "counter") {
      const ownerId =
        order.billId !== undefined
          ? (await ctx.db.get("bills", order.billId))?.openedByStaffId
          : order.openedByStaffId;
      if (ownerId !== actor.staff._id) {
        throw new ConvexError("You can only settle bills you opened");
      }
    }
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new ConvexError("Amount must be a positive whole number of cents");
    }
    if (
      args.tipCents !== undefined &&
      (!Number.isInteger(args.tipCents) || args.tipCents < 0)
    ) {
      throw new ConvexError("Tip must be a non-negative whole number of cents");
    }

    const shift = await getOpenShift(ctx, actor.staff._id);
    const sale = await ensureSale(ctx, order, actor.staff._id, shift?._id);
    if (sale.status !== "completed") {
      throw new ConvexError(`Sale is ${sale.status}`);
    }

    const existing = await ctx.db
      .query("payments")
      .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
      .collect();
    const paidSoFar = existing
      .filter((p) => p.status === "completed")
      .reduce((s, p) => s + p.amountCents, 0);
    const remaining = sale.totalCents - paidSoFar;
    if (args.amountCents > remaining) {
      throw new ConvexError(
        `Amount exceeds remaining balance (KES ${(remaining / 100).toFixed(2)})`,
      );
    }

    let changeCents: number | undefined;
    if (args.method === "cash" && args.tenderedCents !== undefined) {
      if (args.tenderedCents < args.amountCents) {
        throw new ConvexError("Tendered amount is less than the bill");
      }
      changeCents = args.tenderedCents - args.amountCents;
    }

    const paymentId = await ctx.db.insert("payments", {
      orderId: order._id,
      saleId: sale._id,
      method: args.method,
      amountCents: args.amountCents,
      tenderedCents: args.tenderedCents,
      changeCents,
      tipCents: args.tipCents,
      status: "completed",
      receivedByStaffId: actor.staff._id,
      shiftId: shift?._id,
      note: args.note,
    });

    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: order._id,
        type: "payment_received",
        staffId: actor.staff._id,
        summary: `${kes(args.amountCents)} ${args.method} received${changeCents ? ` · change ${kes(changeCents)}` : ""}`,
      });
    }

    const paymentStatus = await recomputeSalePayment(ctx, sale);
    if (paymentStatus === "paid") {
      await ctx.db.patch("orders", order._id, { status: "closed" });
      await releaseTableForOrder(ctx, order);
      // Issue the receipt automatically on full payment.
      const rn = await nextNumber(ctx, "receipt");
      await ctx.db.insert("receipts", {
        receiptNumber: formatNumber("RCP", rn),
        saleId: sale._id,
        issuedByStaffId: actor.staff._id,
      });
    }
    await syncBillStatus(ctx, order.billId, actor.staff._id);
    await logAudit(ctx, actor, {
      action: "payment.received",
      category: "payment",
      summary: `${order.orderNumber}: ${kes(args.amountCents)} ${args.method} received${changeCents ? ` · change ${kes(changeCents)}` : ""}`,
      resourceType: "payments",
      resourceId: paymentId,
      metadata: {
        orderId: order._id,
        saleId: sale._id,
        billId: order.billId,
        method: args.method,
        amountCents: args.amountCents,
        tenderedCents: args.tenderedCents,
        changeCents,
        tipCents: args.tipCents,
      },
    });
    return paymentId;
  },
});

// Pay a whole bill at once — the amount is distributed across the bill's
// unpaid order sales oldest-first. Partial payment is allowed; each sale
// that reaches "paid" closes its order, releases the table and gets a
// receipt, exactly like takePayment.
export const takeBillPayment = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    method: paymentMethodValidator,
    amountCents: v.number(),
    tenderedCents: v.optional(v.number()),
    tipCents: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  returns: v.array(v.id("payments")),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, CONFIRM_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    if (bill.status !== "open") throw new ConvexError("Bill is closed");
    if (
      actor.staff.role === "counter" &&
      bill.openedByStaffId !== actor.staff._id
    ) {
      throw new ConvexError("You can only settle bills you opened");
    }
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new ConvexError("Amount must be a positive whole number of cents");
    }
    if (
      args.tipCents !== undefined &&
      (!Number.isInteger(args.tipCents) || args.tipCents < 0)
    ) {
      throw new ConvexError("Tip must be a non-negative whole number of cents");
    }

    const shift = await getOpenShift(ctx, actor.staff._id);

    // Collect every unpaid sale on the bill's live orders, net of pending
    // payments so a direct payment can't double-count an unconfirmed one.
    const payable = await billPayableSales(ctx, args.billId, actor.staff._id, shift?._id);
    const totalRemaining = payable.reduce((s, p) => s + p.remaining, 0);
    if (payable.length === 0) {
      throw new ConvexError("Nothing left to pay on this bill");
    }
    if (args.amountCents > totalRemaining) {
      throw new ConvexError(
        `Amount exceeds the bill balance (KES ${(totalRemaining / 100).toFixed(2)})`,
      );
    }

    let changeCents: number | undefined;
    if (args.method === "cash" && args.tenderedCents !== undefined) {
      if (args.tenderedCents < args.amountCents) {
        throw new ConvexError("Tendered amount is less than the bill");
      }
      changeCents = args.tenderedCents - args.amountCents;
    }

    const paymentIds: Id<"payments">[] = [];
    let left = args.amountCents;
    let first = true;
    for (const p of payable) {
      if (left <= 0) break;
      const portion = Math.min(left, p.remaining);
      const paymentId = await ctx.db.insert("payments", {
        orderId: p.order._id,
        saleId: p.sale._id,
        method: args.method,
        amountCents: portion,
        tenderedCents:
          first && args.method === "cash" ? args.tenderedCents : undefined,
        changeCents: first ? changeCents : undefined,
        tipCents: first ? args.tipCents : undefined,
        status: "completed",
        receivedByStaffId: actor.staff._id,
        shiftId: shift?._id,
        note: args.note,
      });
      paymentIds.push(paymentId);
      first = false;
      left -= portion;

      await logBillEvent(ctx, {
        billId: args.billId,
        orderId: p.order._id,
        type: "payment_received",
        staffId: actor.staff._id,
        summary: `${kes(portion)} ${args.method} received`,
      });

      const paymentStatus = await recomputeSalePayment(ctx, p.sale);
      if (paymentStatus === "paid") {
        await ctx.db.patch("orders", p.order._id, { status: "closed" });
        await releaseTableForOrder(ctx, p.order);
        const rn = await nextNumber(ctx, "receipt");
        await ctx.db.insert("receipts", {
          receiptNumber: formatNumber("RCP", rn),
          saleId: p.sale._id,
          issuedByStaffId: actor.staff._id,
        });
      }
    }
    await syncBillStatus(ctx, args.billId, actor.staff._id);
    await logAudit(ctx, actor, {
      action: "payment.received",
      category: "payment",
      summary: `${bill.billNumber}: ${kes(args.amountCents)} ${args.method} received${changeCents ? ` · change ${kes(changeCents)}` : ""}`,
      resourceType: "payments",
      resourceId: paymentIds[0],
      metadata: {
        billId: args.billId,
        method: args.method,
        amountCents: args.amountCents,
        tenderedCents: args.tenderedCents,
        changeCents,
        tipCents: args.tipCents,
        paymentCount: paymentIds.length,
      },
    });
    return paymentIds;
  },
});

// Counter: settle a bill with multiple payment legs in one atomic transaction.
export const takeBillPayments = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    tipCents: v.optional(v.number()),
    legs: v.array(
      v.object({
        method: paymentMethodValidator,
        amountCents: v.number(),
        tenderedCents: v.optional(v.number()),
        note: v.optional(v.string()),
      }),
    ),
  },
  returns: v.array(v.id("payments")),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, CONFIRM_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    if (bill.status !== "open") throw new ConvexError("Bill is closed");
    if (
      actor.staff.role === "counter" &&
      bill.openedByStaffId !== actor.staff._id
    ) {
      throw new ConvexError("You can only settle bills you opened");
    }
    if (args.legs.length === 0) {
      throw new ConvexError("No payment legs provided");
    }

    const totalAmount = args.legs.reduce((s, l) => s + l.amountCents, 0);
    if (!Number.isInteger(totalAmount) || totalAmount <= 0) {
      throw new ConvexError("Total amount must be a positive whole number of cents");
    }
    if (
      args.tipCents !== undefined &&
      (!Number.isInteger(args.tipCents) || args.tipCents < 0)
    ) {
      throw new ConvexError("Tip must be a non-negative whole number of cents");
    }

    const shift = await getOpenShift(ctx, actor.staff._id);
    const payable = await billPayableSales(ctx, args.billId, actor.staff._id, shift?._id);
    const totalRemaining = payable.reduce((s, p) => s + p.remaining, 0);
    if (payable.length === 0) {
      throw new ConvexError("Nothing left to pay on this bill");
    }
    if (totalAmount > totalRemaining) {
      throw new ConvexError(
        `Total amount exceeds the bill balance (KES ${(totalRemaining / 100).toFixed(2)})`,
      );
    }

    const allPaymentIds: Id<"payments">[] = [];
    const remainingBySale = new Map<Id<"sales">, number>();
    for (const p of payable) {
      remainingBySale.set(p.sale._id, p.remaining);
    }

    let pIndex = 0;
    for (const leg of args.legs) {
      if (!Number.isInteger(leg.amountCents) || leg.amountCents <= 0) {
        throw new ConvexError("Each leg amount must be a positive whole number of cents");
      }
      let changeCents: number | undefined;
      if (leg.method === "cash" && leg.tenderedCents !== undefined) {
        if (leg.tenderedCents < leg.amountCents) {
          throw new ConvexError("Tendered amount is less than the leg amount");
        }
        changeCents = leg.tenderedCents - leg.amountCents;
      }

      let legLeft = leg.amountCents;
      let first = true;
      while (legLeft > 0 && pIndex < payable.length) {
        const p = payable[pIndex];
        const curRemaining = remainingBySale.get(p.sale._id) ?? 0;
        if (curRemaining <= 0) {
          pIndex++;
          continue;
        }
        const portion = Math.min(legLeft, curRemaining);
        const paymentId = await ctx.db.insert("payments", {
          orderId: p.order._id,
          saleId: p.sale._id,
          method: leg.method,
          amountCents: portion,
          tenderedCents: first && leg.method === "cash" ? leg.tenderedCents : undefined,
          changeCents: first ? changeCents : undefined,
          tipCents: allPaymentIds.length === 0 ? args.tipCents : undefined,
          status: "completed",
          receivedByStaffId: actor.staff._id,
          shiftId: shift?._id,
          note: leg.note,
        });
        allPaymentIds.push(paymentId);
        first = false;
        legLeft -= portion;
        remainingBySale.set(p.sale._id, curRemaining - portion);

        await logBillEvent(ctx, {
          billId: args.billId,
          orderId: p.order._id,
          type: "payment_received",
          staffId: actor.staff._id,
          summary: `${kes(portion)} ${leg.method} received`,
        });

        if (curRemaining - portion <= 0) {
          const paymentStatus = await recomputeSalePayment(ctx, p.sale);
          if (paymentStatus === "paid") {
            await ctx.db.patch("orders", p.order._id, { status: "closed" });
            await releaseTableForOrder(ctx, p.order);
            const rn = await nextNumber(ctx, "receipt");
            await ctx.db.insert("receipts", {
              receiptNumber: formatNumber("RCP", rn),
              saleId: p.sale._id,
              issuedByStaffId: actor.staff._id,
            });
          }
          pIndex++;
        }
      }
    }

    // Verify if any remaining touched sales reached paid
    for (const p of payable) {
      if ((remainingBySale.get(p.sale._id) ?? 0) <= 0) {
        const order = await ctx.db.get("orders", p.order._id);
        if (order !== null && order.status !== "closed") {
          const pStatus = await recomputeSalePayment(ctx, p.sale);
          if (pStatus === "paid") {
            await ctx.db.patch("orders", order._id, { status: "closed" });
            await releaseTableForOrder(ctx, order);
            const rn = await nextNumber(ctx, "receipt");
            await ctx.db.insert("receipts", {
              receiptNumber: formatNumber("RCP", rn),
              saleId: p.sale._id,
              issuedByStaffId: actor.staff._id,
            });
          }
        }
      }
    }

    await syncBillStatus(ctx, args.billId, actor.staff._id);
    await logAudit(ctx, actor, {
      action: "payment.received",
      category: "payment",
      summary: `${bill.billNumber}: ${args.legs.length} payment leg(s) · ${kes(totalAmount)} received`,
      resourceType: "payments",
      resourceId: allPaymentIds[0],
      metadata: {
        billId: args.billId,
        totalAmountCents: totalAmount,
        legs: args.legs.map((l) => ({
          method: l.method,
          amountCents: l.amountCents,
          tenderedCents: l.tenderedCents,
        })),
        tipCents: args.tipCents,
        paymentCount: allPaymentIds.length,
      },
    });
    return allPaymentIds;
  },
});

// ---------------------------------------------------------------------------
// Pending payments — any POS role records that the customer paid; the money
// only counts once the counter (or above) confirms it. Waiter-recorded cash,
// card and mobile payments all wait for counter approval.
// ---------------------------------------------------------------------------

// All sales on a bill that still owe money, net of pending payments.
// Exported for the M-Pesa module, which applies received funds the same way.
export async function billPayableSales(
  ctx: MutationCtx,
  billId: Id<"bills">,
  staffId?: Id<"staffAccounts">,
  shiftId?: Id<"shifts">,
) {
  const orders = await ctx.db
    .query("orders")
    .withIndex("by_bill", (q) => q.eq("billId", billId))
    .collect();
  const payable: {
    order: Doc<"orders">;
    sale: Doc<"sales">;
    remaining: number;
  }[] = [];
  for (const o of orders) {
    // Only dispatched orders are settleable — a bill must be dispatched
    // before any payment can be taken on it.
    if (o.status !== "dispatched") continue;
    let sale = await ctx.db
      .query("sales")
      .withIndex("by_order", (q) => q.eq("orderId", o._id))
      .unique();
    if (sale === null) {
      const fallbackStaffId = staffId ?? o.openedByStaffId;
      sale = await ensureSale(ctx, o, fallbackStaffId, shiftId);
    }
    if (sale === null || sale.status !== "completed") continue;
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
      .collect();
    const paidCents = payments
      .filter((p) => p.status === "completed")
      .reduce((s, p) => s + p.amountCents, 0);
    const pendingCents = payments
      .filter((p) => p.status === "pending")
      .reduce((s, p) => s + p.amountCents, 0);
    const remaining = sale.totalCents - paidCents - pendingCents;
    if (remaining <= 0) continue;
    payable.push({ order: o, sale, remaining });
  }
  return payable;
}

// Waiter records a payment on a bill — stays "pending" until confirmed.
export const requestBillPayment = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    method: paymentMethodValidator,
    amountCents: v.number(),
    tenderedCents: v.optional(v.number()),
    tipCents: v.optional(v.number()),
    note: v.optional(v.string()),
    payerName: v.optional(v.string()),
    referenceCode: v.optional(v.string()),
    transactionAt: v.optional(v.string()),
  },
  returns: v.array(v.id("payments")),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    requireBillAccess(actor, bill);
    if (bill.status !== "open") throw new ConvexError("Bill is closed");
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new ConvexError("Amount must be a positive whole number of cents");
    }
    if (
      args.tipCents !== undefined &&
      (!Number.isInteger(args.tipCents) || args.tipCents < 0)
    ) {
      throw new ConvexError("Tip must be a non-negative whole number of cents");
    }

    const shift = await getOpenShift(ctx, actor.staff._id);
    const payable = await billPayableSales(ctx, args.billId, actor.staff._id, shift?._id);
    const totalRemaining = payable.reduce((s, p) => s + p.remaining, 0);
    if (payable.length === 0) {
      throw new ConvexError("Nothing left to pay on this bill");
    }
    if (args.amountCents > totalRemaining) {
      throw new ConvexError(
        `Amount exceeds the bill balance (KES ${(totalRemaining / 100).toFixed(2)})`,
      );
    }

    let changeCents: number | undefined;
    if (args.method === "cash" && args.tenderedCents !== undefined) {
      if (args.tenderedCents < args.amountCents) {
        throw new ConvexError("Tendered amount is less than the bill");
      }
      changeCents = args.tenderedCents - args.amountCents;
    }

    const paymentIds: Id<"payments">[] = [];
    let left = args.amountCents;
    let first = true;
    for (const p of payable) {
      if (left <= 0) break;
      const portion = Math.min(left, p.remaining);
      const paymentId = await ctx.db.insert("payments", {
        orderId: p.order._id,
        saleId: p.sale._id,
        method: args.method,
        amountCents: portion,
        tenderedCents:
          first && args.method === "cash" ? args.tenderedCents : undefined,
        changeCents: first ? changeCents : undefined,
        tipCents: first ? args.tipCents : undefined,
        status: "pending",
        receivedByStaffId: actor.staff._id,
        shiftId: shift?._id,
        note: args.note,
        payerName: args.payerName,
        referenceCode: args.referenceCode,
        transactionAt: args.transactionAt,
      });
      paymentIds.push(paymentId);
      first = false;
      left -= portion;
    }
    await logBillEvent(ctx, {
      billId: args.billId,
      type: "payment_requested",
      staffId: actor.staff._id,
      summary: `${kes(args.amountCents)} ${args.method} payment sent for counter approval${args.referenceCode ? ` · ${args.referenceCode}` : ""}`,
    });
    await logAudit(ctx, actor, {
      action: "payment.requested",
      category: "payment",
      summary: `${bill.billNumber}: ${kes(args.amountCents)} ${args.method} payment sent for counter approval${args.referenceCode ? ` · ${args.referenceCode}` : ""}`,
      resourceType: "payments",
      resourceId: paymentIds[0],
      metadata: {
        billId: args.billId,
        method: args.method,
        amountCents: args.amountCents,
        tenderedCents: args.tenderedCents,
        payerName: args.payerName,
        referenceCode: args.referenceCode,
        transactionAt: args.transactionAt,
        tipCents: args.tipCents,
        paymentCount: paymentIds.length,
      },
    });
    return paymentIds;
  },
});

// Waiter records multiple payment legs on a bill — all stay pending until counter confirms.
export const requestBillPayments = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    tipCents: v.optional(v.number()),
    legs: v.array(
      v.object({
        method: paymentMethodValidator,
        amountCents: v.number(),
        tenderedCents: v.optional(v.number()),
        note: v.optional(v.string()),
        payerName: v.optional(v.string()),
        referenceCode: v.optional(v.string()),
        transactionAt: v.optional(v.string()),
      }),
    ),
  },
  returns: v.array(v.id("payments")),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    requireBillAccess(actor, bill);
    if (bill.status !== "open") throw new ConvexError("Bill is closed");
    if (args.legs.length === 0) {
      throw new ConvexError("No payment legs provided");
    }

    const totalAmount = args.legs.reduce((s, l) => s + l.amountCents, 0);
    if (!Number.isInteger(totalAmount) || totalAmount <= 0) {
      throw new ConvexError("Total amount must be a positive whole number of cents");
    }
    if (
      args.tipCents !== undefined &&
      (!Number.isInteger(args.tipCents) || args.tipCents < 0)
    ) {
      throw new ConvexError("Tip must be a non-negative whole number of cents");
    }

    const shift = await getOpenShift(ctx, actor.staff._id);
    const payable = await billPayableSales(ctx, args.billId, actor.staff._id, shift?._id);
    const totalRemaining = payable.reduce((s, p) => s + p.remaining, 0);
    if (payable.length === 0) {
      throw new ConvexError("Nothing left to pay on this bill");
    }
    if (totalAmount > totalRemaining) {
      throw new ConvexError(
        `Total amount exceeds the bill balance (KES ${(totalRemaining / 100).toFixed(2)})`,
      );
    }

    const allPaymentIds: Id<"payments">[] = [];
    const remainingBySale = new Map<Id<"sales">, number>();
    for (const p of payable) {
      remainingBySale.set(p.sale._id, p.remaining);
    }

    let pIndex = 0;
    for (const leg of args.legs) {
      if (!Number.isInteger(leg.amountCents) || leg.amountCents <= 0) {
        throw new ConvexError("Each leg amount must be a positive whole number of cents");
      }
      let changeCents: number | undefined;
      if (leg.method === "cash" && leg.tenderedCents !== undefined) {
        if (leg.tenderedCents < leg.amountCents) {
          throw new ConvexError("Tendered amount is less than the leg amount");
        }
        changeCents = leg.tenderedCents - leg.amountCents;
      }

      let legLeft = leg.amountCents;
      let first = true;
      while (legLeft > 0 && pIndex < payable.length) {
        const p = payable[pIndex];
        const curRemaining = remainingBySale.get(p.sale._id) ?? 0;
        if (curRemaining <= 0) {
          pIndex++;
          continue;
        }
        const portion = Math.min(legLeft, curRemaining);
        const paymentId = await ctx.db.insert("payments", {
          orderId: p.order._id,
          saleId: p.sale._id,
          method: leg.method,
          amountCents: portion,
          tenderedCents: first && leg.method === "cash" ? leg.tenderedCents : undefined,
          changeCents: first ? changeCents : undefined,
          tipCents: allPaymentIds.length === 0 ? args.tipCents : undefined,
          status: "pending",
          receivedByStaffId: actor.staff._id,
          shiftId: shift?._id,
          note: leg.note,
          payerName: leg.payerName,
          referenceCode: leg.referenceCode,
          transactionAt: leg.transactionAt,
        });
        allPaymentIds.push(paymentId);
        first = false;
        legLeft -= portion;
        remainingBySale.set(p.sale._id, curRemaining - portion);

        if (curRemaining - portion <= 0) {
          pIndex++;
        }
      }

      await logBillEvent(ctx, {
        billId: args.billId,
        type: "payment_requested",
        staffId: actor.staff._id,
        summary: `${kes(leg.amountCents)} ${leg.method} payment sent for counter approval${leg.referenceCode ? ` · ${leg.referenceCode}` : ""}`,
      });
    }

    await logAudit(ctx, actor, {
      action: "payment.requested",
      category: "payment",
      summary: `${bill.billNumber}: ${args.legs.length} payment leg(s) · ${kes(totalAmount)} sent for counter approval`,
      resourceType: "payments",
      resourceId: allPaymentIds[0],
      metadata: {
        billId: args.billId,
        totalAmountCents: totalAmount,
        legs: args.legs.map((l) => ({
          method: l.method,
          amountCents: l.amountCents,
          payerName: l.payerName,
          referenceCode: l.referenceCode,
        })),
        tipCents: args.tipCents,
        paymentCount: allPaymentIds.length,
      },
    });
    return allPaymentIds;
  },
});

// Confirm pending payments on a bill — always requires counter (or above),
// regardless of method, so waiter-recorded payments can't complete without
// counter approval.
export const confirmBillPayment = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    // When set, only pending payments using these methods are confirmed —
    // lets the counter verify cash and card separately.
    methods: v.optional(v.array(paymentMethodValidator)),
    // When set, only this single payment is confirmed — one tap per row.
    paymentId: v.optional(v.id("payments")),
    // Verification details captured at the counter (card auth / M-Pesa SMS).
    payerName: v.optional(v.string()),
    referenceCode: v.optional(v.string()),
    transactionAt: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    if (bill.status !== "open") throw new ConvexError("Bill is closed");

    const orders = await ctx.db
      .query("orders")
      .withIndex("by_bill", (q) => q.eq("billId", args.billId))
      .collect();
    const pending: Doc<"payments">[] = [];
    for (const o of orders) {
      const sale = await ctx.db
        .query("sales")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .unique();
      if (sale === null) continue;
      const payments = await ctx.db
        .query("payments")
        .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
        .collect();
      pending.push(
        ...payments.filter(
          (p) =>
            p.status === "pending" &&
            (args.paymentId === undefined || p._id === args.paymentId) &&
            (args.methods === undefined ||
              args.methods.includes(p.method)),
        ),
      );
    }
    if (pending.length === 0) {
      throw new ConvexError(
        args.methods !== undefined && args.methods.length === 1
          ? `No pending ${args.methods[0]} payments on this bill`
          : "No pending payments on this bill",
      );
    }

    requireRole(actor, CONFIRM_ROLES);

    // M-Pesa confirmations must carry the receipt code + time from the
    // customer's SMS — and a code can only ever settle one payment.
    const refCode = args.referenceCode?.trim().toUpperCase() || undefined;
    const txnAt = args.transactionAt?.trim() || undefined;
    if (pending.some((p) => p.method === "mobile")) {
      if (refCode === undefined || txnAt === undefined) {
        throw new ConvexError(
          "M-Pesa payments require the transaction code and time",
        );
      }
      const confirmingIds = new Set(pending.map((p) => p._id));
      const withCode = await ctx.db
        .query("payments")
        .withIndex("by_referenceCode", (q) => q.eq("referenceCode", refCode))
        .collect();
      if (withCode.some((d) => !confirmingIds.has(d._id))) {
        throw new ConvexError(
          `M-Pesa code ${refCode} is already used on another payment`,
        );
      }
    }

    const touchedSales = new Set<Id<"sales">>();
    for (const p of pending) {
      await ctx.db.patch("payments", p._id, {
        status: "completed",
        confirmedByStaffId: actor.staff._id,
        confirmedAt: Date.now(),
        payerName: args.payerName ?? p.payerName,
        // Verification details only apply to the mobile payment they
        // verified — never stamp an M-Pesa code onto cash/card legs.
        referenceCode:
          p.method === "mobile" ? (refCode ?? p.referenceCode) : p.referenceCode,
        transactionAt:
          p.method === "mobile" ? (txnAt ?? p.transactionAt) : p.transactionAt,
      });
      if (p.saleId !== undefined) touchedSales.add(p.saleId);
      const payer =
        args.payerName ?? p.payerName ?? p.referenceCode ?? p.transactionAt;
      await logBillEvent(ctx, {
        billId: args.billId,
        orderId: p.orderId,
        type: "payment_confirmed",
        staffId: actor.staff._id,
        summary: `${kes(p.amountCents)} ${p.method} confirmed${payer ? ` · ${payer}` : ""}`,
      });
    }

    // Each sale that reaches "paid" closes its order, frees the table and
    // issues a receipt — same as an immediate payment.
    for (const saleId of touchedSales) {
      const sale = await ctx.db.get("sales", saleId);
      if (sale === null) continue;
      const paymentStatus = await recomputeSalePayment(ctx, sale);
      if (paymentStatus !== "paid") continue;
      const order = await ctx.db.get("orders", sale.orderId);
      if (order === null) continue;
      await ctx.db.patch("orders", order._id, { status: "closed" });
      await releaseTableForOrder(ctx, order);
      const rn = await nextNumber(ctx, "receipt");
      await ctx.db.insert("receipts", {
        receiptNumber: formatNumber("RCP", rn),
        saleId: sale._id,
        issuedByStaffId: actor.staff._id,
      });
    }
    await syncBillStatus(ctx, args.billId, actor.staff._id);
    const confirmedTotal = pending.reduce((s, p) => s + p.amountCents, 0);
    await logAudit(ctx, actor, {
      action: "payment.confirmed",
      category: "payment",
      summary: `${bill.billNumber}: ${pending.length} payment(s) confirmed · ${kes(confirmedTotal)}${args.methods ? ` · ${args.methods.join("+")}` : ""}`,
      resourceType: "bills",
      resourceId: args.billId,
      metadata: {
        billId: args.billId,
        paymentCount: pending.length,
        totalCents: confirmedTotal,
        methods: args.methods,
        paymentIds: pending.map((p) => p._id),
      },
    });
    return null;
  },
});

// Bills with payments waiting for confirmation — powers the counter's
// Resolve tab and the waiter's pending badge.
export const pendingBillPayments = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      billId: v.id("bills"),
      billNumber: v.string(),
      type: v.union(
        v.literal("dine_in"),
        v.literal("takeaway"),
        v.literal("delivery"),
      ),
      tableNumber: v.optional(v.string()),
      tableName: v.optional(v.string()),
      section: v.optional(v.string()),
      customerName: v.optional(v.string()),
      waiterName: v.string(),
      pendingCents: v.number(),
      hasCash: v.boolean(),
      payments: v.array(
        v.object({
          _id: v.id("payments"),
          method: v.string(),
          amountCents: v.number(),
          requestedByName: v.string(),
          payerName: v.optional(v.string()),
          referenceCode: v.optional(v.string()),
          transactionAt: v.optional(v.string()),
          _creationTime: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const bills = await ctx.db
      .query("bills")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .take(200);
    const result = [];
    for (const bill of bills) {
      // Waiters only see bills they opened — counter/supervisor/admin see all.
      if (
        actor.staff.role === "waiter" &&
        bill.openedByStaffId !== actor.staff._id
      ) {
        continue;
      }
      const orders = await ctx.db
        .query("orders")
        .withIndex("by_bill", (q) => q.eq("billId", bill._id))
        .collect();
      const payments: {
        _id: Id<"payments">;
        method: string;
        amountCents: number;
        requestedByName: string;
        payerName?: string;
        referenceCode?: string;
        transactionAt?: string;
        _creationTime: number;
      }[] = [];
      let pendingCents = 0;
      let hasCash = false;
      for (const o of orders) {
        const sale = await ctx.db
          .query("sales")
          .withIndex("by_order", (q) => q.eq("orderId", o._id))
          .unique();
        if (sale === null) continue;
        const pays = await ctx.db
          .query("payments")
          .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
          .collect();
        for (const p of pays) {
          if (p.status !== "pending") continue;
          const by = await ctx.db.get("staffAccounts", p.receivedByStaffId);
          payments.push({
            _id: p._id,
            method: p.method,
            amountCents: p.amountCents,
            requestedByName: by?.displayName ?? by?.username ?? "?",
            payerName: p.payerName,
            referenceCode: p.referenceCode,
            transactionAt: p.transactionAt,
            _creationTime: p._creationTime,
          });
          pendingCents += p.amountCents;
          if (p.method === "cash") hasCash = true;
        }
      }
      if (payments.length === 0) continue;
      const [waiter, table] = await Promise.all([
        ctx.db.get("staffAccounts", bill.openedByStaffId),
        bill.tableId !== undefined
          ? ctx.db.get("tables", bill.tableId)
          : Promise.resolve(null),
      ]);
      result.push({
        billId: bill._id,
        billNumber: bill.billNumber,
        type: bill.type,
        tableNumber: bill.tableNumber,
        tableName: table?.name,
        section: bill.section,
        customerName: bill.customerName,
        waiterName: waiter?.displayName ?? waiter?.username ?? "?",
        pendingCents,
        hasCash,
        payments,
      });
    }
    return result;
  },
});

// Badge stats for the counter Resolve tab: bills still waiting on payment
// confirmation, and bills resolved (payments confirmed) today.
export const resolveStats = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.object({
    pendingBills: v.number(),
    pendingPayments: v.number(),
    pendingReturns: v.number(),
    resolvedToday: v.number(),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, CONFIRM_ROLES);

    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const since = dayStart.getTime();

    // Bills with at least one pending payment.
    const openBills = await ctx.db
      .query("bills")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .take(200);
    let pendingBills = 0;
    for (const bill of openBills) {
      const orders = await ctx.db
        .query("orders")
        .withIndex("by_bill", (q) => q.eq("billId", bill._id))
        .collect();
      let hasPending = false;
      for (const o of orders) {
        const sale = await ctx.db
          .query("sales")
          .withIndex("by_order", (q) => q.eq("orderId", o._id))
          .unique();
        if (sale === null) continue;
        const pays = await ctx.db
          .query("payments")
          .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
          .collect();
        if (pays.some((p) => p.status === "pending")) {
          hasPending = true;
          break;
        }
      }
      if (hasPending) pendingBills++;
    }

    // Distinct bills whose payments were confirmed today.
    const recentPayments = await ctx.db
      .query("payments")
      .order("desc")
      .take(500);
    const resolvedBillIds = new Set<Id<"bills">>();
    for (const p of recentPayments) {
      if (p.confirmedAt === undefined || p.confirmedAt < since) continue;
      if (p.saleId === undefined) continue;
      const sale = await ctx.db.get("sales", p.saleId);
      if (sale === null) continue;
      const order = await ctx.db.get("orders", sale.orderId);
      if (order?.billId !== undefined) resolvedBillIds.add(order.billId);
    }

    // Pending transaction counts across every confirm queue (cash, card,
    // M-Pesa payments + return requests) — powers the red alert badges.
    // Only payments on OPEN bills count — orphans left behind by direct
    // settles, cancellations or voided sales would otherwise inflate the
    // badge while the confirm queue shows nothing.
    const pendingPaymentRows = await ctx.db
      .query("payments")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();
    let pendingPayments = 0;
    for (const p of pendingPaymentRows) {
      if (p.saleId === undefined) continue;
      const sale = await ctx.db.get("sales", p.saleId);
      if (sale === null) continue;
      const order = await ctx.db.get("orders", sale.orderId);
      if (order?.billId === undefined) continue;
      const bill = await ctx.db.get("bills", order.billId);
      if (bill !== null && bill.status === "open") pendingPayments++;
    }
    const pendingReturns = await ctx.db
      .query("returnRequests")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();

    return {
      pendingBills,
      pendingPayments,
      pendingReturns: pendingReturns.length,
      resolvedToday: resolvedBillIds.size,
    };
  },
});

// ---------------------------------------------------------------------------
// Refund / void — supervisor & admin only.
// ---------------------------------------------------------------------------

async function restockOrder(
  ctx: MutationCtx,
  order: Doc<"orders">,
  sale: Doc<"sales">,
  staffId: Id<"staffAccounts">,
  shiftId: Id<"shifts"> | undefined,
  reason: string,
) {
  const items = await ctx.db
    .query("orderItems")
    .withIndex("by_order", (q) => q.eq("orderId", order._id))
    .collect();
  for (const item of items) {
    if (item.status === "cancelled") continue;
    const product = await ctx.db.get("products", item.productId);
    if (product === null || !product.trackStock) continue;
    const shotsPerUnit = item.shotsPerUnit ?? product.shotsPerUnit;
    const qty =
      item.soldAsShots === true && shotsPerUnit !== undefined
        ? item.quantity / shotsPerUnit
        : item.quantity;
    await applyStockMovement(ctx, {
      productId: item.productId,
      type: "return",
      quantity: qty,
      unitCostCents: product.costCents,
      reason,
      orderId: order._id,
      saleId: sale._id,
      shiftId,
      createdByStaffId: staffId,
    });
  }
}

// Refund a paid/partially-paid sale — goods come back as "return" stock.
export const refundSale = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    saleId: v.id("sales"),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, MANAGE_ROLES);
    const sale = await ctx.db.get("sales", args.saleId);
    if (sale === null) throw new ConvexError("Sale not found");
    if (sale.status !== "completed") {
      throw new ConvexError(`Sale is already ${sale.status}`);
    }
    const order = await ctx.db.get("orders", sale.orderId);
    if (order === null) throw new ConvexError("Order not found");

    const payments = await ctx.db
      .query("payments")
      .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
      .collect();
    for (const p of payments) {
      if (p.status === "completed") {
        await ctx.db.patch("payments", p._id, { status: "refunded" });
      }
    }
    const shift = await getOpenShift(ctx, actor.staff._id);
    await restockOrder(
      ctx,
      order,
      sale,
      actor.staff._id,
      shift?._id,
      args.reason ?? "refund",
    );
    await ctx.db.patch("sales", sale._id, { status: "refunded" });
    if (order.status === "closed" || order.status === "dispatched") {
      await ctx.db.patch("orders", order._id, { status: "cancelled" });
      await releaseTableForOrder(ctx, order);
    }
    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: order._id,
        type: "refund_issued",
        staffId: actor.staff._id,
        summary: `Sale ${sale.saleNumber} refunded${args.reason ? ` — ${args.reason}` : ""}`,
      });
    }
    await syncBillStatus(ctx, order.billId, actor.staff._id);
    await logAudit(ctx, actor, {
      action: "payment.refunded",
      category: "payment",
      severity: "warning",
      summary: `Sale ${sale.saleNumber} refunded${args.reason ? ` — ${args.reason}` : ""}`,
      resourceType: "sales",
      resourceId: sale._id,
      metadata: { orderId: order._id, billId: order.billId, reason: args.reason, totalCents: sale.totalCents },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Returns & adjustments on dispatched orders.
// A waiter requests a return → the counter confirms receipt of the goods
// (optionally adjusting quantities) → stock, order/sale totals, payments
// and the bill all update together. Counter+ can also return or edit
// directly.
// ---------------------------------------------------------------------------

const returnLineValidator = v.object({
  orderItemId: v.id("orderItems"),
  quantity: v.number(), // units returned (shots when soldAsShots)
});

type ReturnLine = { orderItemId: Id<"orderItems">; quantity: number };

// Load a completed sale + its dispatched/closed order. Waiters may only
// touch orders they opened; counter and up can adjust any.
async function loadAdjustableSale(
  ctx: MutationCtx,
  actor: Actor,
  saleId: Id<"sales">,
) {
  const sale = await ctx.db.get("sales", saleId);
  if (sale === null) throw new ConvexError("Sale not found");
  if (sale.status !== "completed") {
    throw new ConvexError(`Sale is already ${sale.status}`);
  }
  const order = await ctx.db.get("orders", sale.orderId);
  if (order === null) throw new ConvexError("Order not found");
  if (
    actor.staff.role === "waiter" &&
    order.openedByStaffId !== actor.staff._id
  ) {
    throw new ConvexError("This order belongs to another waiter");
  }
  if (order.status !== "dispatched" && order.status !== "closed") {
    throw new ConvexError("Only dispatched orders can be adjusted");
  }
  return { sale, order };
}

// Validate return lines against the order's items (no writes).
async function validateReturnLines(
  ctx: MutationCtx,
  order: Doc<"orders">,
  lines: ReturnLine[],
) {
  if (lines.length === 0) {
    throw new ConvexError("Select at least one item");
  }
  if (lines.length > 100) {
    throw new ConvexError("Too many items in one return");
  }
  const seen = new Set<string>();
  const out: { item: Doc<"orderItems">; quantity: number }[] = [];
  for (const req of lines) {
    if (!Number.isFinite(req.quantity) || req.quantity <= 0) {
      throw new ConvexError("Return quantity must be positive");
    }
    if (seen.has(req.orderItemId)) {
      throw new ConvexError("Duplicate item in return");
    }
    seen.add(req.orderItemId);
    const item = await ctx.db.get("orderItems", req.orderItemId);
    if (item === null || item.orderId !== order._id) {
      throw new ConvexError("Return item does not belong to this order");
    }
    if (item.status === "cancelled") {
      throw new ConvexError(`"${item.productName}" is already cancelled`);
    }
    const remaining = item.quantity - (item.returnedQty ?? 0);
    if (req.quantity > remaining + 1e-9) {
      throw new ConvexError(
        `Cannot return ${req.quantity} × ${item.productName} — only ${remaining} left`,
      );
    }
    out.push({ item, quantity: req.quantity });
  }
  return out;
}

// Refund collected money via negative payment rows mirroring the original
// methods, capped at what each payment still has refundable.
async function refundCollected(
  ctx: MutationCtx,
  args: {
    sale: Doc<"sales">;
    order: Doc<"orders">;
    amountCents: number;
    staffId: Id<"staffAccounts">;
    shiftId?: Id<"shifts">;
    note: string;
  },
): Promise<{ refundedCents: number; netPaidCents: number }> {
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_sale", (q) => q.eq("saleId", args.sale._id))
    .collect();
  const completed = payments.filter((p) => p.status === "completed");
  const netBefore = completed.reduce((s, p) => s + p.amountCents, 0);
  const paidRows = completed
    .filter((p) => p.amountCents > 0)
    .sort((a, b) => a._creationTime - b._creationTime);
  const paidCents = paidRows.reduce((s, p) => s + p.amountCents, 0);
  let toRefund = Math.min(args.amountCents, paidCents);
  let refundedCents = 0;
  for (const p of paidRows) {
    if (toRefund <= 0) break;
    const refundable = p.amountCents - (p.refundedCents ?? 0);
    const amount = Math.min(toRefund, refundable);
    if (amount <= 0) continue;
    await ctx.db.insert("payments", {
      orderId: args.order._id,
      saleId: args.sale._id,
      method: p.method,
      amountCents: -amount,
      status: "completed",
      receivedByStaffId: args.staffId,
      shiftId: args.shiftId,
      note: args.note,
    });
    await ctx.db.patch("payments", p._id, {
      refundedCents: (p.refundedCents ?? 0) + amount,
    });
    refundedCents += amount;
    toRefund -= amount;
  }
  return { refundedCents, netPaidCents: netBefore - refundedCents };
}

// Apply a confirmed return: restock, drop order+sale totals (the bill
// re-computes from them), refund collected money, close out when empty.
async function applyReturnItems(
  ctx: MutationCtx,
  args: {
    sale: Doc<"sales">;
    order: Doc<"orders">;
    lines: ReturnLine[];
    reason: string;
    staffId: Id<"staffAccounts">;
    shiftId?: Id<"shifts">;
  },
) {
  const { sale, order } = args;
  const validated = await validateReturnLines(ctx, order, args.lines);

  let returnedCents = 0;
  for (const { item, quantity } of validated) {
    const product = await ctx.db.get("products", item.productId);
    const shotsPerUnit = item.shotsPerUnit ?? product?.shotsPerUnit;
    const stockQty =
      item.soldAsShots === true && shotsPerUnit !== undefined
        ? quantity / shotsPerUnit
        : quantity;
    if (product !== null && product.trackStock) {
      await applyStockMovement(ctx, {
        productId: item.productId,
        type: "return",
        quantity: stockQty,
        unitCostCents: product.costCents,
        reason: args.reason,
        orderId: order._id,
        saleId: sale._id,
        shiftId: args.shiftId,
        createdByStaffId: args.staffId,
      });
    }
    returnedCents += Math.round(quantity * item.unitPriceCents);
    const newReturned = (item.returnedQty ?? 0) + quantity;
    await ctx.db.patch("orderItems", item._id, {
      returnedQty: newReturned,
      status: newReturned >= item.quantity - 1e-9 ? "cancelled" : item.status,
    });
  }
  if (returnedCents <= 0) {
    throw new ConvexError("Return has no value");
  }

  const newOrderTotal = Math.max(0, order.totalCents - returnedCents);
  const newOrderSubtotal = Math.max(0, order.subtotalCents - returnedCents);
  const newSaleTotal = Math.max(0, sale.totalCents - returnedCents);
  const newSaleSubtotal = Math.max(0, sale.subtotalCents - returnedCents);
  await ctx.db.patch("orders", order._id, {
    totalCents: newOrderTotal,
    subtotalCents: newOrderSubtotal,
    returnedCents: (order.returnedCents ?? 0) + returnedCents,
  });
  await ctx.db.patch("sales", sale._id, {
    totalCents: newSaleTotal,
    subtotalCents: newSaleSubtotal,
    returnedCents: (sale.returnedCents ?? 0) + returnedCents,
  });

  const { refundedCents, netPaidCents } = await refundCollected(ctx, {
    sale,
    order,
    amountCents: returnedCents,
    staffId: args.staffId,
    shiftId: args.shiftId,
    note: `Return refund — ${args.reason}`,
  });

  // Fully returned → order/sale close out like a refund/void.
  const allItems = await ctx.db
    .query("orderItems")
    .withIndex("by_order", (q) => q.eq("orderId", order._id))
    .collect();
  const nothingLeft = allItems.every(
    (i) =>
      i.status === "cancelled" || (i.returnedQty ?? 0) >= i.quantity - 1e-9,
  );
  if (newSaleTotal === 0 || nothingLeft) {
    await ctx.db.patch("sales", sale._id, {
      status: netPaidCents > 0 ? "refunded" : "voided",
    });
    await ctx.db.patch("orders", order._id, { status: "cancelled" });
    await releaseTableForOrder(ctx, order);
  }
  const updatedSale = await ctx.db.get("sales", sale._id);
  if (updatedSale !== null) {
    await recomputeSalePayment(ctx, updatedSale);
  }
  const itemSummary = validated
    .map(({ item, quantity }) => `${quantity} × ${item.productName}`)
    .join(", ");
  if (order.billId !== undefined) {
    await logBillEvent(ctx, {
      billId: order.billId,
      orderId: order._id,
      type: "return_applied",
      staffId: args.staffId,
      summary: `Return applied — ${itemSummary} · ${kes(returnedCents)}${refundedCents > 0 ? ` · refund ${kes(refundedCents)}` : ""}`,
    });
  }
  await syncBillStatus(ctx, order.billId, args.staffId);
  return { returnedCents, refundedCents, newTotalCents: newSaleTotal };
}

// Waiter requests a return on a dispatched order — the counter must confirm
// receipt of the goods before stock/totals/payments change.
export const requestReturn = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    saleId: v.id("sales"),
    items: v.array(returnLineValidator),
    reason: v.optional(v.string()),
  },
  returns: v.id("returnRequests"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const { sale, order } = await loadAdjustableSale(ctx, actor, args.saleId);
    if (order.status === "closed") {
      throw new ConvexError(
        "Order already settled — use refund/void instead of a return",
      );
    }
    const validated = await validateReturnLines(ctx, order, args.items);
    const requestId = await ctx.db.insert("returnRequests", {
      orderId: order._id,
      saleId: sale._id,
      billId: order.billId,
      items: validated.map(({ item, quantity }) => ({
        orderItemId: item._id,
        quantity,
        productName: item.productName,
        unitPriceCents: item.unitPriceCents,
      })),
      reason: args.reason,
      status: "pending",
      requestedByStaffId: actor.staff._id,
    });
    if (order.billId !== undefined) {
      const itemSummary = validated
        .map(({ item, quantity }) => `${quantity} × ${item.productName}`)
        .join(", ");
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: order._id,
        type: "return_requested",
        staffId: actor.staff._id,
        summary: `Return requested — ${itemSummary}${args.reason ? ` · ${args.reason}` : ""} (awaiting counter)`,
      });
    }
    await logAudit(ctx, actor, {
      action: "return.requested",
      category: "return",
      summary: `${order.orderNumber}: return requested — ${validated.map(({ item, quantity }) => `${quantity} × ${item.productName}`).join(", ")}${args.reason ? ` · ${args.reason}` : ""}`,
      resourceType: "returnRequests",
      resourceId: requestId,
      metadata: { saleId: sale._id, orderId: order._id, billId: order.billId, reason: args.reason },
    });
    return requestId;
  },
});

// Counter confirms receipt of returned goods — applies the return, with
// optional quantity adjustments — or rejects the request.
export const confirmReturnRequest = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    requestId: v.id("returnRequests"),
    approve: v.boolean(),
    items: v.optional(v.array(returnLineValidator)),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, CONFIRM_ROLES);
    const req = await ctx.db.get("returnRequests", args.requestId);
    if (req === null) throw new ConvexError("Return request not found");
    if (req.status !== "pending") {
      throw new ConvexError(`Return request already ${req.status}`);
    }
    if (!args.approve) {
      await ctx.db.patch("returnRequests", args.requestId, {
        status: "rejected",
        decidedByStaffId: actor.staff._id,
        decidedAt: Date.now(),
      });
      const rejOrder = await ctx.db.get("orders", req.orderId);
      if (rejOrder?.billId !== undefined) {
        await logBillEvent(ctx, {
          billId: rejOrder.billId,
          orderId: req.orderId,
          type: "return_rejected",
          staffId: actor.staff._id,
          summary: "Return request rejected",
        });
      }
      await logAudit(ctx, actor, {
        action: "return.rejected",
        category: "return",
        severity: "warning",
        summary: `Return request on ${req.orderId} rejected`,
        resourceType: "returnRequests",
        resourceId: args.requestId,
      });
      return null;
    }
    const { sale, order } = await loadAdjustableSale(ctx, actor, req.saleId);
    const lines: ReturnLine[] =
      args.items ??
      req.items.map((i) => ({
        orderItemId: i.orderItemId,
        quantity: i.quantity,
      }));
    const shift = await getOpenShift(ctx, actor.staff._id);
    await applyReturnItems(ctx, {
      sale,
      order,
      lines,
      reason: args.reason ?? req.reason ?? "return",
      staffId: actor.staff._id,
      shiftId: shift?._id,
    });
    await ctx.db.patch("returnRequests", args.requestId, {
      status: "confirmed",
      decidedByStaffId: actor.staff._id,
      decidedAt: Date.now(),
    });
    await logAudit(ctx, actor, {
      action: "return.approved",
      category: "return",
      summary: `Return on order ${req.orderId} approved${args.reason ? ` — ${args.reason}` : ""}`,
      resourceType: "returnRequests",
      resourceId: args.requestId,
      metadata: { saleId: req.saleId, orderId: req.orderId, billId: req.billId, reason: args.reason ?? req.reason },
    });
    return null;
  },
});

// Direct return — counter and up apply immediately (admin sales page).
export const returnSaleItems = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    saleId: v.id("sales"),
    items: v.array(returnLineValidator),
    reason: v.optional(v.string()),
  },
  returns: v.object({
    returnedCents: v.number(),
    refundedCents: v.number(),
    newTotalCents: v.number(),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, CONFIRM_ROLES);
    const { sale, order } = await loadAdjustableSale(ctx, actor, args.saleId);
    if (order.status === "closed") {
      throw new ConvexError(
        "Order already settled — use refund/void instead of a return",
      );
    }
    const shift = await getOpenShift(ctx, actor.staff._id);
    const result = await applyReturnItems(ctx, {
      sale,
      order,
      lines: args.items,
      reason: args.reason ?? "return",
      staffId: actor.staff._id,
      shiftId: shift?._id,
    });
    await logAudit(ctx, actor, {
      action: "return.approved",
      category: "return",
      summary: `Direct return on ${order.orderNumber} — ${kes(result.returnedCents)} returned${args.reason ? ` · ${args.reason}` : ""}`,
      resourceType: "sales",
      resourceId: sale._id,
      metadata: { orderId: order._id, billId: order.billId, reason: args.reason, returnedCents: result.returnedCents, refundedCents: result.refundedCents },
    });
    return result;
  },
});

// Edit quantities on a dispatched order — stock moves for the delta, order
// + sale totals (and therefore the bill) update, and any overpayment is
// refunded through the same negative-payment path as returns.
export const editSaleItems = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    saleId: v.id("sales"),
    edits: v.array(
      v.object({
        orderItemId: v.id("orderItems"),
        quantity: v.number(), // new ordered quantity (shots when soldAsShots)
      }),
    ),
    reason: v.optional(v.string()),
  },
  returns: v.object({
    newTotalCents: v.number(),
    refundedCents: v.number(),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    // Quantity edits are a counter+ privilege — waiters can only request
    // returns (requestReturn) and never change ordered quantities.
    requireRole(actor, CONFIRM_ROLES);
    if (args.edits.length === 0) {
      throw new ConvexError("No changes to apply");
    }
    if (args.edits.length > 100) {
      throw new ConvexError("Too many items in one edit");
    }
    const { sale, order } = await loadAdjustableSale(ctx, actor, args.saleId);
    if (order.status === "closed") {
      throw new ConvexError(
        "Order already settled — use refund/void instead of a return",
      );
    }
    const shift = await getOpenShift(ctx, actor.staff._id);
    const reason = args.reason ?? "order edit";

    const seen = new Set<string>();
    let changed = false;
    for (const e of args.edits) {
      if (!Number.isFinite(e.quantity) || e.quantity < 0) {
        throw new ConvexError("Quantity must be zero or positive");
      }
      if (seen.has(e.orderItemId)) {
        throw new ConvexError("Duplicate item in edit");
      }
      seen.add(e.orderItemId);
      const item = await ctx.db.get("orderItems", e.orderItemId);
      if (item === null || item.orderId !== order._id) {
        throw new ConvexError("Edited item does not belong to this order");
      }
      if (item.status === "cancelled") {
        throw new ConvexError(`"${item.productName}" is already cancelled`);
      }
      const returned = item.returnedQty ?? 0;
      if (e.quantity < returned - 1e-9) {
        throw new ConvexError(
          `Cannot set ${item.productName} below its returned quantity (${returned})`,
        );
      }
      const delta = e.quantity - item.quantity;
      if (Math.abs(delta) < 1e-9) continue;
      changed = true;

      // Stock follows the effective-quantity delta (returns already moved
      // their share, so the delta equals the ordered-qty change).
      const product = await ctx.db.get("products", item.productId);
      const shotsPerUnit = item.shotsPerUnit ?? product?.shotsPerUnit;
      const stockDelta =
        item.soldAsShots === true && shotsPerUnit !== undefined
          ? delta / shotsPerUnit
          : delta;
      if (
        product !== null &&
        product.trackStock &&
        Math.abs(stockDelta) > 1e-9
      ) {
        await applyStockMovement(ctx, {
          productId: item.productId,
          type: stockDelta < 0 ? "return" : "adjustment",
          quantity: Math.abs(stockDelta),
          unitCostCents: product.costCents,
          reason,
          orderId: order._id,
          saleId: sale._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }
      await ctx.db.patch("orderItems", item._id, {
        quantity: e.quantity,
        status: e.quantity <= 1e-9 ? "cancelled" : item.status,
      });
    }

    // Recompute totals from effective quantities (ordered − returned).
    const allItems = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .collect();
    const subtotal = allItems
      .filter((i) => i.status !== "cancelled")
      .reduce(
        (s, i) =>
          s + Math.max(0, i.quantity - (i.returnedQty ?? 0)) * i.unitPriceCents,
        0,
      );
    const newTotal = Math.max(0, subtotal - (order.discountCents ?? 0));
    await ctx.db.patch("orders", order._id, {
      subtotalCents: subtotal,
      totalCents: newTotal,
    });
    await ctx.db.patch("sales", sale._id, {
      subtotalCents: subtotal,
      totalCents: newTotal,
    });

    // Price dropped below what was collected → refund the difference.
    let refundedCents = 0;
    let netPaidCents = 0;
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
      .collect();
    const paidNow = payments
      .filter((p) => p.status === "completed")
      .reduce((s, p) => s + p.amountCents, 0);
    const excess = paidNow - newTotal;
    if (excess > 0) {
      const result = await refundCollected(ctx, {
        sale,
        order,
        amountCents: excess,
        staffId: actor.staff._id,
        shiftId: shift?._id,
        note: `Edit refund — ${reason}`,
      });
      refundedCents = result.refundedCents;
      netPaidCents = result.netPaidCents;
    } else {
      netPaidCents = paidNow;
    }

    const nothingLeft = allItems.every(
      (i) =>
        i.status === "cancelled" ||
        (i.returnedQty ?? 0) >= i.quantity - 1e-9,
    );
    if (newTotal === 0 || nothingLeft) {
      await ctx.db.patch("sales", sale._id, {
        status: netPaidCents > 0 ? "refunded" : "voided",
      });
      await ctx.db.patch("orders", order._id, { status: "cancelled" });
      await releaseTableForOrder(ctx, order);
    }
    const updatedSale = await ctx.db.get("sales", sale._id);
    if (updatedSale !== null) {
      await recomputeSalePayment(ctx, updatedSale);
    }
    if (order.billId !== undefined && changed) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: order._id,
        type: "order_adjusted",
        staffId: actor.staff._id,
        summary: `Quantities edited — total now ${kes(newTotal)}${refundedCents > 0 ? ` · refund ${kes(refundedCents)}` : ""}`,
      });
    }
    await syncBillStatus(ctx, order.billId, actor.staff._id);
    await logAudit(ctx, actor, {
      action: "order.items_edited",
      category: "order",
      severity: "warning",
      summary: `${order.orderNumber}: quantities edited — total now ${kes(newTotal)}${refundedCents > 0 ? ` · refund ${kes(refundedCents)}` : ""}`,
      resourceType: "sales",
      resourceId: sale._id,
      metadata: { orderId: order._id, billId: order.billId, newTotalCents: newTotal, refundedCents },
    });
    return { newTotalCents: newTotal, refundedCents };
  },
});

// Return requests queue — waiters see their own, counter+ sees everything.
const returnRequestView = v.object({
  _id: v.id("returnRequests"),
  orderId: v.id("orders"),
  saleId: v.id("sales"),
  billId: v.optional(v.id("bills")),
  orderNumber: v.string(),
  billNumber: v.optional(v.string()),
  tableNumber: v.optional(v.string()),
  section: v.optional(v.string()),
  customerName: v.optional(v.string()),
  items: v.array(
    v.object({
      orderItemId: v.id("orderItems"),
      quantity: v.number(),
      productName: v.string(),
      unitPriceCents: v.number(),
    }),
  ),
  reason: v.optional(v.string()),
  status: v.string(),
  requestedByName: v.string(),
  decidedByName: v.optional(v.string()),
  decidedAt: v.optional(v.number()),
  _creationTime: v.number(),
});

export const listReturnRequests = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("confirmed"),
        v.literal("rejected"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  returns: v.array(returnRequestView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const limit = Math.min(args.limit ?? 100, 300);
    let requests;
    if (args.status !== undefined) {
      requests = await ctx.db
        .query("returnRequests")
        .withIndex("by_status", (q) => q.eq("status", args.status!))
        .order("desc")
        .take(limit * 4);
    } else {
      requests = await ctx.db
        .query("returnRequests")
        .order("desc")
        .take(limit * 4);
    }
    // Waiters only see returns they asked for.
    if (actor.staff.role === "waiter") {
      requests = requests.filter(
        (r) => r.requestedByStaffId === actor.staff._id,
      );
    }
    requests = requests.slice(0, limit);

    const result = [];
    for (const r of requests) {
      const order = await ctx.db.get("orders", r.orderId);
      const requester = await ctx.db.get(
        "staffAccounts",
        r.requestedByStaffId,
      );
      const decider =
        r.decidedByStaffId !== undefined
          ? await ctx.db.get("staffAccounts", r.decidedByStaffId)
          : null;
      result.push({
        _id: r._id,
        _creationTime: r._creationTime,
        orderId: r.orderId,
        saleId: r.saleId,
        billId: r.billId,
        orderNumber: order?.orderNumber ?? "?",
        billNumber: order?.billNumber,
        tableNumber: order?.tableNumber,
        section: order?.section,
        customerName: order?.customerName,
        items: r.items,
        reason: r.reason,
        status: r.status,
        requestedByName:
          requester?.displayName ?? requester?.username ?? "?",
        decidedByName: decider?.displayName ?? decider?.username,
        decidedAt: r.decidedAt,
      });
    }
    return result;
  },
});

// Void an unpaid sale — order cancelled, stock returned if dispatched.
export const voidSale = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    saleId: v.id("sales"),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, MANAGE_ROLES);
    const sale = await ctx.db.get("sales", args.saleId);
    if (sale === null) throw new ConvexError("Sale not found");
    if (sale.status !== "completed") {
      throw new ConvexError(`Sale is already ${sale.status}`);
    }
    if (sale.paymentStatus !== "unpaid") {
      throw new ConvexError("Sale has payments — use refund instead");
    }
    const order = await ctx.db.get("orders", sale.orderId);
    if (order === null) throw new ConvexError("Order not found");

    const shift = await getOpenShift(ctx, actor.staff._id);
    await restockOrder(
      ctx,
      order,
      sale,
      actor.staff._id,
      shift?._id,
      args.reason ?? "void",
    );
    await ctx.db.patch("sales", sale._id, { status: "voided" });
    await ctx.db.patch("orders", order._id, { status: "cancelled" });
    await releaseTableForOrder(ctx, order);
    if (order.billId !== undefined) {
      await logBillEvent(ctx, {
        billId: order.billId,
        orderId: order._id,
        type: "sale_voided",
        staffId: actor.staff._id,
        summary: `Sale ${sale.saleNumber} voided${args.reason ? ` — ${args.reason}` : ""}`,
      });
    }
    await syncBillStatus(ctx, order.billId, actor.staff._id);
    await logAudit(ctx, actor, {
      action: "order.voided",
      category: "order",
      severity: "warning",
      summary: `Sale ${sale.saleNumber} voided${args.reason ? ` — ${args.reason}` : ""}`,
      resourceType: "sales",
      resourceId: sale._id,
      metadata: { orderId: order._id, billId: order.billId, reason: args.reason, totalCents: sale.totalCents },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const saleView = v.object({
  _id: v.id("sales"),
  saleNumber: v.string(),
  orderId: v.id("orders"),
  orderNumber: v.string(),
  waiterStaffId: v.id("staffAccounts"),
  waiterName: v.string(),
  counterStaffId: v.id("staffAccounts"),
  counterName: v.string(),
  subtotalCents: v.number(),
  discountCents: v.optional(v.number()),
  totalCents: v.number(),
  returnedCents: v.optional(v.number()),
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
  shiftId: v.optional(v.id("shifts")),
  _creationTime: v.number(),
});

async function toSaleView(ctx: QueryCtx, sale: Doc<"sales">) {
  const order = await ctx.db.get("orders", sale.orderId);
  const waiter = await ctx.db.get("staffAccounts", sale.waiterStaffId);
  const counter = await ctx.db.get("staffAccounts", sale.counterStaffId);
  return {
    _id: sale._id,
    _creationTime: sale._creationTime,
    saleNumber: sale.saleNumber,
    orderId: sale.orderId,
    orderNumber: order?.orderNumber ?? "?",
    waiterStaffId: sale.waiterStaffId,
    waiterName: waiter?.displayName ?? waiter?.username ?? "?",
    counterStaffId: sale.counterStaffId,
    counterName: counter?.displayName ?? counter?.username ?? "?",
    subtotalCents: sale.subtotalCents,
    discountCents: sale.discountCents,
    totalCents: sale.totalCents,
    returnedCents: sale.returnedCents,
    status: sale.status,
    paymentStatus: sale.paymentStatus,
    shiftId: sale.shiftId,
  };
}

export const listSales = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("completed"),
        v.literal("voided"),
        v.literal("refunded"),
      ),
    ),
    paymentStatus: v.optional(
      v.union(
        v.literal("unpaid"),
        v.literal("partially_paid"),
        v.literal("paid"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  returns: v.array(saleView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "waiter",
      "counter",
      "supervisor",
      "manager",
      "admin",
      "super-admin",
    ]);
    const limit = Math.min(args.limit ?? 100, 500);
    let sales;
    if (args.status !== undefined) {
      sales = await ctx.db
        .query("sales")
        .withIndex("by_status", (q) => q.eq("status", args.status!))
        .order("desc")
        .take(limit);
    } else {
      sales = await ctx.db.query("sales").order("desc").take(limit);
    }
    const filtered =
      args.paymentStatus !== undefined
        ? sales.filter((s) => s.paymentStatus === args.paymentStatus)
        : sales;
    const result = [];
    for (const s of filtered) result.push(await toSaleView(ctx, s));
    return result;
  },
});

export const saleDetails = query({
  args: {
    sessionToken: v.optional(v.string()),
    saleId: v.id("sales"),
  },
  returns: v.union(
    v.null(),
    v.object({
      sale: saleView,
      order: v.object({
        _id: v.id("orders"),
        orderNumber: v.string(),
        status: v.string(),
        type: v.string(),
        tableNumber: v.optional(v.string()),
        totalCents: v.number(),
      }),
      items: v.array(
        v.object({
          _id: v.id("orderItems"),
          productName: v.string(),
          unitPriceCents: v.number(),
          quantity: v.number(),
          returnedQty: v.optional(v.number()),
          soldAsShots: v.optional(v.boolean()),
          shotsPerUnit: v.optional(v.number()),
          note: v.optional(v.string()),
          status: v.string(),
        }),
      ),
      payments: v.array(
        v.object({
          _id: v.id("payments"),
          method: v.string(),
          amountCents: v.number(),
          tenderedCents: v.optional(v.number()),
          changeCents: v.optional(v.number()),
          tipCents: v.optional(v.number()),
          status: v.string(),
          receivedByName: v.string(),
          _creationTime: v.number(),
        }),
      ),
      receipt: v.union(
        v.null(),
        v.object({
          _id: v.id("receipts"),
          receiptNumber: v.string(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "waiter",
      "counter",
      "supervisor",
      "manager",
      "admin",
      "super-admin",
    ]);
    const sale = await ctx.db.get("sales", args.saleId);
    if (sale === null) return null;
    const order = await ctx.db.get("orders", sale.orderId);
    if (order === null) return null;
    const items = await ctx.db
      .query("orderItems")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .collect();
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
      .collect();
    const paymentViews = [];
    for (const p of payments) {
      const who = await ctx.db.get("staffAccounts", p.receivedByStaffId);
      paymentViews.push({
        _id: p._id,
        _creationTime: p._creationTime,
        method: p.method,
        amountCents: p.amountCents,
        tenderedCents: p.tenderedCents,
        changeCents: p.changeCents,
        tipCents: p.tipCents,
        status: p.status,
        receivedByName: who?.displayName ?? who?.username ?? "?",
      });
    }
    const receipt = await ctx.db
      .query("receipts")
      .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
      .unique();
    return {
      sale: await toSaleView(ctx, sale),
      order: {
        _id: order._id,
        orderNumber: order.orderNumber,
        status: order.status,
        type: order.type,
        tableNumber: order.tableNumber,
        totalCents: order.totalCents,
      },
      items: items.map((i) => ({
        _id: i._id,
        productName: i.productName,
        unitPriceCents: i.unitPriceCents,
        quantity: i.quantity,
        returnedQty: i.returnedQty,
        soldAsShots: i.soldAsShots,
        shotsPerUnit: i.shotsPerUnit,
        note: i.note,
        status: i.status,
      })),
      payments: paymentViews,
      receipt: receipt === null ? null : { _id: receipt._id, receiptNumber: receipt.receiptNumber },
    };
  },
});

// Every recorded payment — cash, card, M-Pesa — joined with its order, bill
// and the staff who received/confirmed it. Powers the admin payments table.
const paymentListView = v.object({
  _id: v.id("payments"),
  method: v.string(),
  amountCents: v.number(),
  tenderedCents: v.optional(v.number()),
  changeCents: v.optional(v.number()),
  tipCents: v.optional(v.number()),
  status: v.string(),
  note: v.optional(v.string()),
  orderId: v.id("orders"),
  orderNumber: v.string(),
  billId: v.optional(v.id("bills")),
  billNumber: v.optional(v.string()),
  customerName: v.optional(v.string()),
  tableNumber: v.optional(v.string()),
  section: v.optional(v.string()),
  saleId: v.optional(v.id("sales")),
  saleNumber: v.optional(v.string()),
  receivedByName: v.string(),
  confirmedByName: v.optional(v.string()),
  confirmedAt: v.optional(v.number()),
  payerName: v.optional(v.string()),
  referenceCode: v.optional(v.string()),
  transactionAt: v.optional(v.string()),
  _creationTime: v.number(),
});

export const listPayments = query({
  args: {
    sessionToken: v.optional(v.string()),
    method: v.optional(
      v.union(
        v.literal("cash"),
        v.literal("card"),
        v.literal("mobile"),
        v.literal("other"),
      ),
    ),
    status: v.optional(
      v.union(
        v.literal("pending"),
        v.literal("completed"),
        v.literal("refunded"),
      ),
    ),
    // Filter on confirmation time (falls back to record time for payments
    // completed directly without a confirm step).
    confirmedAfter: v.optional(v.number()),
    confirmedBefore: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.array(paymentListView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "waiter",
      "counter",
      "supervisor",
      "manager",
      "admin",
      "super-admin",
    ]);
    const limit = Math.min(args.limit ?? 200, 500);
    // Time-range filters run after the fetch, so pull a wider pool when a
    // range is requested.
    const pool =
      args.confirmedAfter !== undefined || args.confirmedBefore !== undefined
        ? 1000
        : limit;
    const payments =
      args.method !== undefined
        ? await ctx.db
            .query("payments")
            .withIndex("by_method", (q) => q.eq("method", args.method!))
            .order("desc")
            .take(pool)
        : args.status !== undefined
          ? await ctx.db
              .query("payments")
              .withIndex("by_status", (q) => q.eq("status", args.status!))
              .order("desc")
              .take(pool)
          : await ctx.db.query("payments").order("desc").take(pool);
    const scoped = payments.filter(
      (p) =>
        (args.method === undefined || p.method === args.method) &&
        (args.status === undefined || p.status === args.status),
    );
    const result = [];
    for (const p of scoped) {
      const order = await ctx.db.get("orders", p.orderId);
      let billNumber: string | undefined;
      let billId: Id<"bills"> | undefined;
      let customerName: string | undefined;
      let tableNumber: string | undefined;
      let section: string | undefined;
      if (order?.billId !== undefined) {
        billId = order.billId;
        const bill = await ctx.db.get("bills", order.billId);
        billNumber = bill?.billNumber;
        customerName = bill?.customerName;
        tableNumber = bill?.tableNumber;
        section = bill?.section;
      }
      const sale =
        p.saleId !== undefined
          ? await ctx.db.get("sales", p.saleId)
          : await ctx.db
              .query("sales")
              .withIndex("by_order", (q) => q.eq("orderId", p.orderId))
              .unique();
      const receivedBy = await ctx.db.get(
        "staffAccounts",
        p.receivedByStaffId,
      );
      const confirmedBy =
        p.confirmedByStaffId !== undefined
          ? await ctx.db.get("staffAccounts", p.confirmedByStaffId)
          : null;
      result.push({
        _id: p._id,
        _creationTime: p._creationTime,
        method: p.method,
        amountCents: p.amountCents,
        tenderedCents: p.tenderedCents,
        changeCents: p.changeCents,
        tipCents: p.tipCents,
        status: p.status,
        note: p.note,
        orderId: p.orderId,
        orderNumber: order?.orderNumber ?? "?",
        billId,
        billNumber,
        customerName,
        tableNumber,
        section,
        saleId: sale?._id,
        saleNumber: sale?.saleNumber,
        receivedByName:
          receivedBy?.displayName ?? receivedBy?.username ?? "?",
        confirmedByName: confirmedBy?.displayName,
        confirmedAt: p.confirmedAt,
        payerName: p.payerName,
        referenceCode: p.referenceCode,
        transactionAt: p.transactionAt,
      });
    }
    const ranged = result.filter((r) => {
      const t = r.confirmedAt ?? r._creationTime;
      if (args.confirmedAfter !== undefined && t < args.confirmedAfter) {
        return false;
      }
      if (args.confirmedBefore !== undefined && t > args.confirmedBefore) {
        return false;
      }
      return true;
    });
    return ranged.slice(0, limit);
  },
});

// ---------------------------------------------------------------------------
// Drink tip — a product (e.g. alcohol) added to a bill at settle time. It is
// a real order item: it joins the order totals, the bill total, the sale,
// and stock debits exactly like a normal item. Cash tips instead ride on the
// payment row as tipCents and never touch stock.
// ---------------------------------------------------------------------------

export const addBillTipItem = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    productId: v.id("products"),
    quantity: v.optional(v.number()),
  },
  returns: v.object({
    orderId: v.id("orders"),
    orderItemId: v.id("orderItems"),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    requireBillAccess(actor, bill);
    if (bill.status !== "open") throw new ConvexError("Bill is closed");

    const product = await ctx.db.get("products", args.productId);
    if (product === null || !product.isActive) {
      throw new ConvexError("Product not found");
    }
    const qty = args.quantity ?? 1;
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new ConvexError("Quantity must be a positive number");
    }

    // Attach the tip to the bill's most recent live order — prefer a
    // dispatched one (stock already debited → we debit now), then sent,
    // then still-open (it'll debit normally when dispatched).
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_bill", (q) => q.eq("billId", args.billId))
      .collect();
    const rank = (o: (typeof orders)[number]) =>
      o.status === "dispatched" ? 0 : o.status === "sent" ? 1 : 2;
    const target = orders
      .filter((o) => o.status !== "closed" && o.status !== "cancelled")
      .sort(
        (a, b) => rank(a) - rank(b) || b._creationTime - a._creationTime,
      )[0];
    if (target === undefined) {
      throw new ConvexError("No active order on this bill to attach the tip to");
    }

    const dispatched = target.status === "dispatched";
    const itemId = await ctx.db.insert("orderItems", {
      orderId: target._id,
      productId: product._id,
      productName: product.name,
      unitPriceCents: product.priceCents,
      quantity: qty,
      // Matches the order's stage: pending on open orders, sent once the
      // order is with the counter, served once dispatched.
      status:
        target.status === "dispatched"
          ? "served"
          : target.status === "sent"
            ? "sent"
            : "pending",
      note: "Tip",
    });
    const totals = await recomputeOrderTotals(ctx, target._id);

    // Keep the sale snapshot in step with the order so payment math stays
    // correct even if the sale was already created.
    const sale = await ctx.db
      .query("sales")
      .withIndex("by_order", (q) => q.eq("orderId", target._id))
      .unique();
    if (sale !== null) {
      await ctx.db.patch("sales", sale._id, {
        subtotalCents: totals.subtotal,
        discountCents: target.discountCents,
        totalCents: totals.total,
      });
    }

    // Dispatched orders already debited stock at dispatch — debit the tip
    // now. Sent orders get debited normally when the counter dispatches.
    if (dispatched && product.trackStock) {
      const shift = await getOpenShift(ctx, actor.staff._id);
      await applyStockMovement(ctx, {
        productId: product._id,
        type: "sale",
        quantity: -qty,
        unitCostCents: product.costCents,
        orderId: target._id,
        saleId: sale?._id,
        shiftId: shift?._id,
        createdByStaffId: actor.staff._id,
      });
    }

    await logAudit(ctx, actor, {
      action: "order.tip_added",
      category: "order",
      tags: ["tip"],
      summary: `${bill.billNumber}: drink tip — ${qty}× ${product.name} (${kes(product.priceCents * qty)}) added to ${target.orderNumber}`,
      resourceType: "bills",
      resourceId: args.billId,
      metadata: {
        billId: args.billId,
        orderId: target._id,
        productId: product._id,
        productName: product.name,
        quantity: qty,
        unitPriceCents: product.priceCents,
      },
    });
    return { orderId: target._id, orderItemId: itemId };
  },
});
