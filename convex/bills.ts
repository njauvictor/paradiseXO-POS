import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import {
  formatNumber,
  kes,
  logBillEvent,
  nextNumber,
  requireBillAccess,
  requireRole,
  resolveActor,
  getOpenShift,
} from "./lib";
import type { Role } from "./lib";
import { roleValidator } from "./roleValidator";
import { recomputeOrderTotals } from "./orders";
import { logAudit } from "./audit";

const BILL_ROLES: Role[] = [
  "waiter",
  "counter",
  "supervisor",
  "manager",
  "accountant",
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

const billStatusValidator = v.union(v.literal("open"), v.literal("closed"));

const orderTypeValidator = v.union(
  v.literal("dine_in"),
  v.literal("takeaway"),
  v.literal("delivery"),
);

const billView = v.object({
  _id: v.id("bills"),
  billNumber: v.string(),
  status: billStatusValidator,
  type: orderTypeValidator,
  tableId: v.optional(v.id("tables")),
  tableNumber: v.optional(v.string()),
  tableName: v.optional(v.string()),
  section: v.optional(v.string()),
  customerName: v.optional(v.string()),
  customerNote: v.optional(v.string()),
  openedByStaffId: v.id("staffAccounts"),
  openedByRole: v.optional(roleValidator),
  shiftId: v.optional(v.id("shifts")),
  closedAt: v.optional(v.number()),
  waiterName: v.string(),
  orderCount: v.number(),
  totalCents: v.number(),
  paidCents: v.number(),
  payableCents: v.number(),
  _creationTime: v.number(),
});

// Orders that still count toward the bill (cancelled orders are excluded).
const TERMINAL = new Set(["closed", "cancelled"]);

async function billOrders(ctx: QueryCtx | MutationCtx, billId: Id<"bills">) {
  return await ctx.db
    .query("orders")
    .withIndex("by_bill", (q) => q.eq("billId", billId))
    .collect();
}

// Sum a bill's live (non-cancelled) order value — the conserved quantity for
// split/combine audit checks. subtotalCents is merchandise value (order-level
// discounts stay on their original order); totalCents is the amount owed.
function sumBillOrders(orders: Doc<"orders">[]) {
  let orderCount = 0;
  let totalCents = 0;
  let subtotalCents = 0;
  for (const o of orders) {
    if (o.status === "cancelled") continue;
    orderCount++;
    totalCents += o.totalCents;
    subtotalCents += o.subtotalCents;
  }
  return { orderCount, totalCents, subtotalCents };
}

// Money on an order's sale: completed total, pending total, and the amount
// still chargeable. Payable mirrors billPayableSales — any live order
// (open/sent/dispatched) with a completed sale can be paid.
async function orderMoney(
  ctx: QueryCtx | MutationCtx,
  order: Doc<"orders">,
) {
  const sale = await ctx.db
    .query("sales")
    .withIndex("by_order", (q) => q.eq("orderId", order._id))
    .unique();
  if (sale === null) {
    const settleable =
      order.status !== "closed" && order.status !== "cancelled";
    return {
      paidCents: 0,
      pendingCents: 0,
      payableCents: settleable ? order.totalCents : 0,
    };
  }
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
  const settleable =
    order.status !== "closed" &&
    order.status !== "cancelled" &&
    sale.status === "completed";
  const payableCents = settleable
    ? Math.max(0, sale.totalCents - paidCents - pendingCents)
    : 0;
  return { paidCents, pendingCents, payableCents };
}

// Recompute a bill's open/closed status from its orders. Called whenever an
// order is cancelled or fully paid.
export async function syncBillStatus(
  ctx: MutationCtx,
  billId: Id<"bills"> | undefined,
  actorStaffId?: Id<"staffAccounts">,
) {
  if (billId === undefined) return;
  const bill = await ctx.db.get("bills", billId);
  if (bill === null) return;
  const orders = await billOrders(ctx, billId);
  const active = orders.some((o) => !TERMINAL.has(o.status));
  const status = active ? "open" : "closed";
  if (bill.status !== status) {
    // Stamp the resolution time on close; clear it if the bill reopens
    // (e.g. a new order is added to a previously closed bill).
    await ctx.db.patch("bills", billId, {
      status,
      closedAt: status === "closed" ? (bill.closedAt ?? Date.now()) : undefined,
    });
    await logBillEvent(ctx, {
      billId,
      type: status === "closed" ? "bill_closed" : "bill_reopened",
      staffId: actorStaffId,
      summary:
        status === "closed"
          ? "Bill resolved — all orders closed"
          : "Bill reopened — new activity",
    });
    const staff =
      actorStaffId !== undefined
        ? await ctx.db.get("staffAccounts", actorStaffId)
        : null;
    await logAudit(ctx, staff, {
      action: status === "closed" ? "bill.closed" : "bill.reopened",
      category: "bill",
      summary: `${bill.billNumber} ${status === "closed" ? "resolved — all orders closed" : "reopened — new activity"}`,
      resourceType: "bills",
      resourceId: billId,
    });
  }
}

async function toBillView(ctx: QueryCtx, bill: Doc<"bills">) {
  const orders = await billOrders(ctx, bill._id);
  const live = orders.filter((o) => o.status !== "cancelled");
  let totalCents = 0;
  let paidCents = 0;
  let payableCents = 0;
  for (const o of live) {
    totalCents += o.totalCents;
    const money = await orderMoney(ctx, o);
    paidCents += money.paidCents;
    payableCents += money.payableCents;
  }
  const waiter = await ctx.db.get("staffAccounts", bill.openedByStaffId);
  const table =
    bill.tableId !== undefined
      ? await ctx.db.get("tables", bill.tableId)
      : null;
  return {
    ...bill,
    tableName: table?.name,
    openedByRole: waiter?.role,
    waiterName: waiter?.displayName ?? waiter?.username ?? "?",
    orderCount: live.length,
    totalCents,
    paidCents,
    payableCents,
  };
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

// Create a bill — the container for customer/table/section that one or more
// orders attach to. Usually created implicitly by orders.createOrder.
export const createBill = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    type: orderTypeValidator,
    tableId: v.optional(v.id("tables")),
    tableNumber: v.optional(v.string()),
    section: v.optional(v.string()),
    customerName: v.optional(v.string()),
    customerNote: v.optional(v.string()),
  },
  returns: v.id("bills"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const shift = await getOpenShift(ctx, actor.staff._id);

    let tableNumber: string | undefined;
    let section: string | undefined;
    if (args.tableId !== undefined) {
      const table = await ctx.db.get("tables", args.tableId);
      if (table === null) throw new ConvexError("Table not found");
      if (table.status === "occupied" || table.status === "attention") {
        throw new ConvexError(`Table ${table.tableNumber} is already occupied`);
      }
      tableNumber = table.tableNumber;
      section = table.section;
    } else {
      // Manual seating — table number/section typed in without a table record.
      tableNumber = args.tableNumber?.trim() || undefined;
      section = args.section?.trim() || undefined;
    }

    const n = await nextNumber(ctx, "bill");
    const billId = await ctx.db.insert("bills", {
      billNumber: formatNumber("BIL", n),
      status: "open",
      type: args.type,
      tableId: args.tableId,
      tableNumber,
      section,
      customerName: args.customerName?.trim() || undefined,
      customerNote: args.customerNote?.trim() || undefined,
      openedByStaffId: actor.staff._id,
      shiftId: shift?._id,
    });
    await logBillEvent(ctx, {
      billId,
      type: "bill_opened",
      staffId: actor.staff._id,
      summary: `Bill opened · ${args.type.replace("_", " ")}${tableNumber ? ` · Table ${tableNumber}` : ""}${section ? ` (${section})` : ""}`,
    });
    const bill = await ctx.db.get("bills", billId);
    await logAudit(ctx, actor, {
      action: "bill.opened",
      category: "bill",
      summary: `${bill?.billNumber ?? "Bill"} opened · ${args.type.replace("_", " ")}${tableNumber ? ` · Table ${tableNumber}` : ""}${args.customerName ? ` · ${args.customerName}` : ""}`,
      resourceType: "bills",
      resourceId: billId,
    });
    return billId;
  },
});

// Edit customer-facing bill details while it's still open.
export const updateBill = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    customerName: v.optional(v.union(v.string(), v.null())),
    customerNote: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    requireBillAccess(actor, bill);
    if (bill.status !== "open") {
      throw new ConvexError("Bill is closed — can't edit it");
    }
    const patch: Record<string, unknown> = {};
    let nextName = bill.customerName;
    let nextNote = bill.customerNote;
    if (args.customerName !== undefined) {
      nextName =
        args.customerName === null
          ? undefined
          : args.customerName.trim() || undefined;
      patch.customerName = nextName;
    }
    if (args.customerNote !== undefined) {
      nextNote =
        args.customerNote === null
          ? undefined
          : args.customerNote.trim() || undefined;
      patch.customerNote = nextNote;
    }
    await ctx.db.patch("bills", args.billId, patch);
    await logBillEvent(ctx, {
      billId: args.billId,
      type: "bill_updated",
      staffId: actor.staff._id,
      summary: "Bill details updated",
    });
    // Keep the linked table's customer label in sync.
    if (bill.tableId !== undefined) {
      const table = await ctx.db.get("tables", bill.tableId);
      if (table !== null && table.currentOrderId !== undefined) {
        const order = await ctx.db.get("orders", table.currentOrderId);
        if (order !== null && order.billId === args.billId) {
          await ctx.db.patch("tables", bill.tableId, {
            customerName: nextName,
            customerNote: nextNote,
          });
        }
      }
    }
    await logAudit(ctx, actor, {
      action: "bill.updated",
      category: "bill",
      summary: `${bill.billNumber} details updated${nextName !== bill.customerName ? ` · customer: ${nextName ?? "cleared"}` : ""}`,
      resourceType: "bills",
      resourceId: args.billId,
      metadata: { patch },
    });
    return null;
  },
});

// Split an open bill into two bills.
// Supports moving whole orders and/or splitting specific items into a new order on the new bill.
export const splitBill = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    sourceBillId: v.id("bills"),
    orderIdsToMove: v.array(v.id("orders")),
    itemSplits: v.optional(
      v.array(
        v.object({
          orderId: v.id("orders"),
          items: v.array(
            v.object({
              orderItemId: v.id("orderItems"),
              quantity: v.number(),
            }),
          ),
        }),
      ),
    ),
    newCustomerName: v.optional(v.string()),
    newTableNumber: v.optional(v.string()),
    explanation: v.optional(v.string()),
  },
  returns: v.object({
    newBillId: v.id("bills"),
    newBillNumber: v.string(),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const sourceBill = await ctx.db.get("bills", args.sourceBillId);
    if (sourceBill === null) throw new ConvexError("Source bill not found");
    requireBillAccess(actor, sourceBill);
    if (sourceBill.status !== "open") {
      throw new ConvexError("Can only split an open bill");
    }

    const hasOrdersToMove = args.orderIdsToMove.length > 0;
    const hasItemsToSplit = (args.itemSplits ?? []).some((s) => s.items.length > 0);
    if (!hasOrdersToMove && !hasItemsToSplit) {
      throw new ConvexError("Select at least one order or item to split into the new bill");
    }

    const explanation = args.explanation?.trim();
    const before = sumBillOrders(await billOrders(ctx, args.sourceBillId));
    const splitOrderRequests = (args.itemSplits ?? []).filter((s) =>
      s.items.some((i) => i.quantity > 0),
    ).length;

    const shift = await getOpenShift(ctx, actor.staff._id);
    const n = await nextNumber(ctx, "bill");
    const newBillNumber = formatNumber("BIL", n);
    const newCustomerName =
      args.newCustomerName?.trim() ||
      `${sourceBill.customerName ? sourceBill.customerName : "Bill"} (Split 2)`;
    const newTableNumber =
      args.newTableNumber?.trim() || sourceBill.tableNumber;

    const newBillId = await ctx.db.insert("bills", {
      billNumber: newBillNumber,
      status: "open",
      type: sourceBill.type,
      tableId: sourceBill.tableId,
      tableNumber: newTableNumber,
      section: sourceBill.section,
      customerName: newCustomerName,
      customerNote: sourceBill.customerNote,
      openedByStaffId: actor.staff._id,
      shiftId: shift?._id,
    });

    await logBillEvent(ctx, {
      billId: newBillId,
      type: "bill_opened",
      staffId: actor.staff._id,
      summary: `Bill split from ${sourceBill.billNumber} — ${args.orderIdsToMove.length} order(s) + ${splitOrderRequests} item-split order(s)${explanation ? ` — ${explanation}` : ""}`,
    });

    // 1. Move whole orders
    for (const orderId of args.orderIdsToMove) {
      const order = await ctx.db.get("orders", orderId);
      if (order === null || order.billId !== args.sourceBillId) continue;
      await ctx.db.patch("orders", order._id, {
        billId: newBillId,
        billNumber: newBillNumber,
        customerName: newCustomerName,
        tableNumber: newTableNumber,
      });

      // Update returnRequests if any
      const reqs = await ctx.db
        .query("returnRequests")
        .withIndex("by_order", (q) => q.eq("orderId", order._id))
        .collect();
      for (const r of reqs) {
        await ctx.db.patch("returnRequests", r._id, { billId: newBillId });
      }

      await logBillEvent(ctx, {
        billId: newBillId,
        orderId: order._id,
        type: "order_added",
        staffId: actor.staff._id,
        summary: `${order.orderNumber} (${kes(order.totalCents)}) moved from ${sourceBill.billNumber} (${newBillNumber}) via split`,
      });
      await logBillEvent(ctx, {
        billId: args.sourceBillId,
        orderId: order._id,
        type: "order_adjusted",
        staffId: actor.staff._id,
        summary: `${order.orderNumber} (${kes(order.totalCents)}) moved to ${newBillNumber} via split`,
      });
    }

    // 2. Move specific split items from an order (if any)
    if (args.itemSplits && args.itemSplits.length > 0) {
      for (const split of args.itemSplits) {
        const origOrder = await ctx.db.get("orders", split.orderId);
        if (origOrder === null || origOrder.billId !== args.sourceBillId) continue;

        const validItems = split.items.filter((i) => i.quantity > 0);
        if (validItems.length === 0) continue;

        const ordN = await nextNumber(ctx, "order");
        const splitOrderNumber = formatNumber("ORD", ordN);
        const splitOrderId = await ctx.db.insert("orders", {
          orderNumber: splitOrderNumber,
          // Keep the source order's status: "sent"/"open" splits still need
          // dispatch (items haven't gone out), but a "dispatched" split must
          // NOT fall back to "sent" — that would re-queue it and debit stock
          // twice. dispatchOrder only debits stock for "sent" orders, and a
          // sale is created lazily at payment time, so it stays payable.
          status: origOrder.status,
          type: origOrder.type,
          tableNumber: newTableNumber,
          tableId: origOrder.tableId,
          section: origOrder.section,
          customerName: newCustomerName,
          notes: origOrder.notes
            ? `Split from ${origOrder.orderNumber} · ${origOrder.notes}`
            : `Split from ${origOrder.orderNumber}`,
          billId: newBillId,
          billNumber: newBillNumber,
          subtotalCents: 0,
          totalCents: 0,
          openedByStaffId: actor.staff._id,
          shiftId: shift?._id,
        });

        for (const itemSplit of validItems) {
          const origItem = await ctx.db.get("orderItems", itemSplit.orderItemId);
          if (origItem === null || origItem.orderId !== origOrder._id) continue;
          const qtyToMove = Math.min(itemSplit.quantity, origItem.quantity);
          if (qtyToMove <= 0) continue;

          await ctx.db.insert("orderItems", {
            orderId: splitOrderId,
            productId: origItem.productId,
            productName: origItem.productName,
            unitPriceCents: origItem.unitPriceCents,
            quantity: qtyToMove,
            soldAsShots: origItem.soldAsShots,
            shotsPerUnit: origItem.shotsPerUnit,
            note: origItem.note,
            status: origItem.status,
          });

          if (qtyToMove >= origItem.quantity) {
            await ctx.db.delete("orderItems", origItem._id);
          } else {
            await ctx.db.patch("orderItems", origItem._id, {
              quantity: origItem.quantity - qtyToMove,
            });
          }
        }
        await recomputeOrderTotals(ctx, origOrder._id);
        const splitTotals = await recomputeOrderTotals(ctx, splitOrderId);

        await logBillEvent(ctx, {
          billId: newBillId,
          orderId: splitOrderId,
          type: "order_added",
          staffId: actor.staff._id,
          summary: `${splitOrderNumber} (${kes(splitTotals.total)}) items split from ${origOrder.orderNumber} on ${sourceBill.billNumber}`,
        });
        await logBillEvent(ctx, {
          billId: args.sourceBillId,
          orderId: origOrder._id,
          type: "items_changed",
          staffId: actor.staff._id,
          summary: `Items (${kes(splitTotals.total)}) split into ${newBillNumber} from ${origOrder.orderNumber}`,
        });
      }
    }

    await syncBillStatus(ctx, args.sourceBillId, actor.staff._id);
    await syncBillStatus(ctx, newBillId, actor.staff._id);

    // Audit reconciliation — merchandise value (subtotal) must be conserved:
    // source remaining + new bill = original bill. Order-level discounts stay
    // on their original order, so totals can legitimately differ; subtotals
    // cannot.
    const sourceAfter = sumBillOrders(await billOrders(ctx, args.sourceBillId));
    const newAfter = sumBillOrders(await billOrders(ctx, newBillId));
    const subtotalsBalanced =
      sourceAfter.subtotalCents + newAfter.subtotalCents === before.subtotalCents;
    const totalsBalanced =
      sourceAfter.totalCents + newAfter.totalCents === before.totalCents;

    if (!subtotalsBalanced) {
      throw new ConvexError(
        `Split audit failed: subtotals do not balance (${kes(before.subtotalCents)} vs ${kes(sourceAfter.subtotalCents + newAfter.subtotalCents)})`,
      );
    }

    const auditSummary =
      `Split audit ${sourceBill.billNumber} → ${newBillNumber}: ` +
      `moved ${kes(newAfter.totalCents)} (${newAfter.orderCount} order(s)); ` +
      `${sourceBill.billNumber} now ${kes(sourceAfter.totalCents)}, ` +
      `${newBillNumber} now ${kes(newAfter.totalCents)}; ` +
      `subtotal ${kes(before.subtotalCents)} BALANCED` +
      (totalsBalanced ? "" : ` (totals differ by discount: owed ${kes(sourceAfter.totalCents + newAfter.totalCents)} vs original ${kes(before.totalCents)})`) +
      (explanation ? ` — ${explanation}` : "");

    await logBillEvent(ctx, {
      billId: args.sourceBillId,
      type: "bill_reconciled",
      staffId: actor.staff._id,
      summary: auditSummary,
    });
    await logBillEvent(ctx, {
      billId: newBillId,
      type: "bill_reconciled",
      staffId: actor.staff._id,
      summary: auditSummary,
    });

    await logAudit(ctx, actor, {
      action: "bill.split",
      category: "bill",
      summary: `${sourceBill.billNumber} split → ${newBillNumber} · moved ${kes(newAfter.totalCents)}${explanation ? ` — ${explanation}` : ""}`,
      resourceType: "bills",
      resourceId: newBillId,
      metadata: { sourceBillId: args.sourceBillId, sourceBillNumber: sourceBill.billNumber, newBillNumber },
    });
    return { newBillId, newBillNumber };
  },
});

// Combine one or more bills into a target open bill.
export const combineBills = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    targetBillId: v.id("bills"),
    sourceBillIds: v.array(v.id("bills")),
    explanation: v.optional(v.string()),
  },
  returns: v.object({
    targetBillId: v.id("bills"),
    targetBillNumber: v.string(),
    ordersMovedCount: v.number(),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const targetBill = await ctx.db.get("bills", args.targetBillId);
    if (targetBill === null) throw new ConvexError("Target bill not found");
    requireBillAccess(actor, targetBill);
    if (targetBill.status !== "open") {
      throw new ConvexError("Target bill must be open");
    }

    const uniqueSources = Array.from(new Set(args.sourceBillIds)).filter(
      (id) => id !== args.targetBillId,
    );
    if (uniqueSources.length === 0) {
      throw new ConvexError("Select at least one other bill to combine");
    }

    const explanation = args.explanation?.trim();
    const targetBefore = sumBillOrders(await billOrders(ctx, args.targetBillId));

    let ordersMovedCount = 0;
    let movedTotalCents = 0;
    let movedSubtotalCents = 0;
    const combinedNumbers: string[] = [];

    for (const sourceId of uniqueSources) {
      const sourceBill = await ctx.db.get("bills", sourceId);
      if (sourceBill === null) continue;
      requireBillAccess(actor, sourceBill);

      combinedNumbers.push(sourceBill.billNumber);
      const orders = await billOrders(ctx, sourceId);
      const sourceSum = sumBillOrders(orders);
      movedTotalCents += sourceSum.totalCents;
      movedSubtotalCents += sourceSum.subtotalCents;

      for (const order of orders) {
        if (order.status === "cancelled") continue;
        await ctx.db.patch("orders", order._id, {
          billId: targetBill._id,
          billNumber: targetBill.billNumber,
          tableNumber: targetBill.tableNumber ?? order.tableNumber,
          tableId: targetBill.tableId ?? order.tableId,
          section: targetBill.section ?? order.section,
        });

        // Update returnRequests if any
        const reqs = await ctx.db
          .query("returnRequests")
          .withIndex("by_order", (q) => q.eq("orderId", order._id))
          .collect();
        for (const r of reqs) {
          await ctx.db.patch("returnRequests", r._id, { billId: targetBill._id });
        }

        ordersMovedCount++;

        await logBillEvent(ctx, {
          billId: targetBill._id,
          orderId: order._id,
          type: "order_added",
          staffId: actor.staff._id,
          summary: `${order.orderNumber} (${kes(order.totalCents)}) moved from ${sourceBill.billNumber} into ${targetBill.billNumber}`,
        });
        await logBillEvent(ctx, {
          billId: sourceId,
          orderId: order._id,
          type: "order_adjusted",
          staffId: actor.staff._id,
          summary: `${order.orderNumber} (${kes(order.totalCents)}) moved to ${targetBill.billNumber} via combine`,
        });
      }

      await ctx.db.patch("bills", sourceId, {
        status: "closed",
        closedAt: Date.now(),
        customerNote:
          (sourceBill.customerNote ? `${sourceBill.customerNote} · ` : "") +
          `Combined into ${targetBill.billNumber}`,
      });

      await logBillEvent(ctx, {
        billId: sourceId,
        type: "bill_closed",
        staffId: actor.staff._id,
        summary: `Bill ${sourceBill.billNumber} (${kes(sourceSum.totalCents)}, ${sourceSum.orderCount} order(s)) combined into ${targetBill.billNumber}${explanation ? ` — ${explanation}` : ""}`,
      });
      await syncBillStatus(ctx, sourceId, actor.staff._id);
    }

    if (combinedNumbers.length > 0) {
      await logBillEvent(ctx, {
        billId: targetBill._id,
        type: "bill_updated",
        staffId: actor.staff._id,
        summary: `Combined with ${combinedNumbers.join(", ")} — ${kes(movedTotalCents)} moved across ${ordersMovedCount} order(s)${explanation ? ` — ${explanation}` : ""}`,
      });
    }

    await syncBillStatus(ctx, targetBill._id, actor.staff._id);

    // Audit reconciliation — orders move wholesale so both subtotal and total
    // must be conserved exactly: target before + moved = target after.
    const targetAfter = sumBillOrders(await billOrders(ctx, targetBill._id));
    const expectedTotal = targetBefore.totalCents + movedTotalCents;
    const expectedSubtotal = targetBefore.subtotalCents + movedSubtotalCents;

    if (
      targetAfter.totalCents !== expectedTotal ||
      targetAfter.subtotalCents !== expectedSubtotal
    ) {
      throw new ConvexError(
        `Combine audit failed: ${targetBill.billNumber} totals do not balance (expected ${kes(expectedTotal)}, got ${kes(targetAfter.totalCents)})`,
      );
    }

    await logBillEvent(ctx, {
      billId: targetBill._id,
      type: "bill_reconciled",
      staffId: actor.staff._id,
      summary:
        `Combine audit → ${targetBill.billNumber}: before ${kes(targetBefore.totalCents)} + moved ${kes(movedTotalCents)} (${combinedNumbers.join(", ")}) = ${kes(targetAfter.totalCents)} — BALANCED` +
        (explanation ? ` — ${explanation}` : ""),
    });
    for (const sourceId of uniqueSources) {
      const sb = await ctx.db.get("bills", sourceId);
      if (sb === null) continue;
      await logBillEvent(ctx, {
        billId: sourceId,
        type: "bill_reconciled",
        staffId: actor.staff._id,
        summary: `Combine audit ${sb.billNumber} → ${targetBill.billNumber}: all orders moved, bill closed — BALANCED`,
      });
    }

    await logAudit(ctx, actor, {
      action: "bill.combined",
      category: "bill",
      summary: `${combinedNumbers.join(", ")} combined → ${targetBill.billNumber} · ${ordersMovedCount} order(s) moved${explanation ? ` — ${explanation}` : ""}`,
      resourceType: "bills",
      resourceId: targetBill._id,
      metadata: { targetBillNumber: targetBill.billNumber, sourceBillIds: uniqueSources, ordersMovedCount },
    });
    return {
      targetBillId: targetBill._id,
      targetBillNumber: targetBill.billNumber,
      ordersMovedCount,
    };
  },
});

// Transfer an order to another open bill (e.g. correcting a wrongly assigned bill).
export const transferOrder = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    orderId: v.id("orders"),
    targetBillId: v.id("bills"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const order = await ctx.db.get("orders", args.orderId);
    if (order === null) throw new ConvexError("Order not found");
    if (order.status === "cancelled") {
      throw new ConvexError("Cannot transfer a cancelled order");
    }
    if (
      actor.staff.role === "waiter" &&
      order.openedByStaffId !== actor.staff._id
    ) {
      throw new ConvexError("This order belongs to another waiter");
    }

    const targetBill = await ctx.db.get("bills", args.targetBillId);
    if (targetBill === null) throw new ConvexError("Target bill not found");
    requireBillAccess(actor, targetBill);
    if (targetBill.status !== "open") {
      throw new ConvexError("Target bill must be open");
    }
    if (order.billId === args.targetBillId) {
      throw new ConvexError("Order is already on this bill");
    }

    const sourceBillId = order.billId;
    const sourceBill = sourceBillId ? await ctx.db.get("bills", sourceBillId) : null;

    await ctx.db.patch("orders", order._id, {
      billId: targetBill._id,
      billNumber: targetBill.billNumber,
      tableNumber: targetBill.tableNumber ?? order.tableNumber,
      tableId: targetBill.tableId ?? order.tableId,
      section: targetBill.section ?? order.section,
    });

    const reqs = await ctx.db
      .query("returnRequests")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .collect();
    for (const r of reqs) {
      await ctx.db.patch("returnRequests", r._id, { billId: targetBill._id });
    }

    if (sourceBillId) {
      await logBillEvent(ctx, {
        billId: sourceBillId,
        orderId: order._id,
        type: "order_adjusted",
        staffId: actor.staff._id,
        summary: `${order.orderNumber} transferred to ${targetBill.billNumber}${targetBill.tableNumber ? ` (T${targetBill.tableNumber})` : ""}`,
      });
      await syncBillStatus(ctx, sourceBillId, actor.staff._id);
    }

    await logBillEvent(ctx, {
      billId: targetBill._id,
      orderId: order._id,
      type: "order_added",
      staffId: actor.staff._id,
      summary: `${order.orderNumber} transferred from ${sourceBill?.billNumber ?? "another bill"}`,
    });
    await syncBillStatus(ctx, targetBill._id, actor.staff._id);

    await logAudit(ctx, actor, {
      action: "order.transferred",
      category: "order",
      summary: `${order.orderNumber} transferred ${sourceBill?.billNumber ?? "?"} → ${targetBill.billNumber}`,
      resourceType: "orders",
      resourceId: order._id,
      metadata: { sourceBillId, targetBillId: targetBill._id },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

// All open bills (with totals) — used by the waiter "add to existing bill"
// picker and the counter/bills screens.
export const listOpenBills = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(billView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const bills = await ctx.db
      .query("bills")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .order("desc")
      .take(200);
    const result = [];
    for (const b of bills) {
      // Waiters and counters only see bills they opened —
      // supervisor and above see everything.
      if (
        (actor.staff.role === "waiter" || actor.staff.role === "counter") &&
        b.openedByStaffId !== actor.staff._id
      ) {
        continue;
      }
      const orders = await billOrders(ctx, b._id);
      if (!orders.some((o) => !TERMINAL.has(o.status))) continue;
      result.push(await toBillView(ctx, b));
    }
    return result;
  },
});

// POS bills list — open AND closed — for the counter terminal. Waiters and
// counters only ever see bills they opened; supervisor and above see all.
export const listPosBills = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(billStatusValidator),
    limit: v.optional(v.number()),
  },
  returns: v.array(billView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const limit = Math.min(args.limit ?? 300, 1000);
    const bills =
      args.status !== undefined
        ? await ctx.db
            .query("bills")
            .withIndex("by_status", (q) => q.eq("status", args.status!))
            .order("desc")
            .take(limit)
        : await ctx.db.query("bills").order("desc").take(limit);
    const result = [];
    for (const b of bills) {
      // Waiters and counters only see bills they opened —
      // supervisor and above see everything.
      if (
        (actor.staff.role === "waiter" || actor.staff.role === "counter") &&
        b.openedByStaffId !== actor.staff._id
      ) {
        continue;
      }
      const orders = await billOrders(ctx, b._id);
      const live = orders.filter((o) => o.status !== "cancelled");
      if (live.length === 0) continue;
      result.push(await toBillView(ctx, b));
    }
    return result;
  },
});

// Bill + its orders — the waiter bill detail screen and the admin bill
// viewer. Each order carries its payment breakdown so mixed-method bills
// (cash + M-Pesa, cash + card, …) are fully visible.
export const billDetails = query({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
  },
  returns: v.union(
    v.null(),
    v.object({
      bill: billView,
      orders: v.array(
        v.object({
          _id: v.id("orders"),
          orderNumber: v.string(),
          status: v.string(),
          type: orderTypeValidator,
          totalCents: v.number(),
          returnedCents: v.optional(v.number()),
          itemCount: v.number(),
          openedByStaffId: v.id("staffAccounts"),
          waiterName: v.string(),
          saleId: v.optional(v.id("sales")),
          pendingReturnId: v.optional(v.id("returnRequests")),
          sale: v.optional(
            v.object({
              saleNumber: v.string(),
              status: v.string(),
              paymentStatus: v.string(),
              totalCents: v.number(),
              returnedCents: v.optional(v.number()),
              counterName: v.string(),
              _creationTime: v.number(),
            }),
          ),
          paidCents: v.number(),
          pendingCents: v.number(),
          remainingCents: v.number(),
          paymentMethods: v.array(v.string()),
          pendingPaymentMethods: v.array(v.string()),
          items: v.array(
            v.object({
              _id: v.id("orderItems"),
              productName: v.string(),
              unitPriceCents: v.number(),
              quantity: v.number(),
              returnedQty: v.optional(v.number()),
              soldAsShots: v.optional(v.boolean()),
              note: v.optional(v.string()),
              status: v.string(),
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
              refundedCents: v.optional(v.number()),
              tenderedCents: v.optional(v.number()),
              changeCents: v.optional(v.number()),
              tipCents: v.optional(v.number()),
              _creationTime: v.number(),
            }),
          ),
          _creationTime: v.number(),
        }),
      ),
      // Every return request raised against this bill's orders.
      returns: v.array(
        v.object({
          _id: v.id("returnRequests"),
          orderNumber: v.string(),
          status: v.string(),
          reason: v.optional(v.string()),
          itemCount: v.number(),
          returnCents: v.number(),
          requestedByName: v.string(),
          decidedByName: v.optional(v.string()),
          decidedAt: v.optional(v.number()),
          _creationTime: v.number(),
        }),
      ),
      // Full audit trail — every action on this bill, oldest first.
      events: v.array(
        v.object({
          _id: v.id("billEvents"),
          orderId: v.optional(v.id("orders")),
          orderNumber: v.optional(v.string()),
          type: v.string(),
          actorName: v.string(),
          actorRole: v.optional(v.string()),
          summary: v.string(),
          at: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) return null;
    if (
      (actor.staff.role === "waiter" || actor.staff.role === "counter") &&
      bill.openedByStaffId !== actor.staff._id
    ) {
      return null;
    }
    const orders = await billOrders(ctx, bill._id);
    const orderViews = [];
    const returns = [];
    const nameCache = new Map<Id<"staffAccounts">, string>();
    const staffName = async (id: Id<"staffAccounts">) => {
      const hit = nameCache.get(id);
      if (hit !== undefined) return hit;
      const s = await ctx.db.get("staffAccounts", id);
      const name = s?.displayName ?? s?.username ?? "?";
      nameCache.set(id, name);
      return name;
    };
    for (const o of orders) {
      const waiter = await ctx.db.get("staffAccounts", o.openedByStaffId);
      const items = await ctx.db
        .query("orderItems")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .collect();
      const sale = await ctx.db
        .query("sales")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .unique();
      const counter =
        sale !== null
          ? await ctx.db.get("staffAccounts", sale.counterStaffId)
          : null;
      const pays = await ctx.db
        .query("payments")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .collect();
      let paidCents = 0;
      let pendingCents = 0;
      const paidMethods = new Set<string>();
      const pendingMethods = new Set<string>();
      const paymentViews = [];
      for (const p of pays) {
        paymentViews.push({
          _id: p._id,
          _creationTime: p._creationTime,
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
          refundedCents: p.refundedCents,
          tenderedCents: p.tenderedCents,
          changeCents: p.changeCents,
          tipCents: p.tipCents,
        });
        if (p.status === "completed") {
          paidCents += p.amountCents;
          paidMethods.add(p.method);
        } else if (p.status === "pending") {
          pendingCents += p.amountCents;
          pendingMethods.add(p.method);
        }
      }
      // Return requests raised on this order.
      const reqs = await ctx.db
        .query("returnRequests")
        .withIndex("by_order", (q) => q.eq("orderId", o._id))
        .collect();
      for (const r of reqs) {
        returns.push({
          _id: r._id,
          orderNumber: o.orderNumber,
          status: r.status,
          reason: r.reason,
          itemCount: r.items.reduce((s, i) => s + i.quantity, 0),
          returnCents: r.items.reduce(
            (s, i) => s + Math.round(i.quantity * i.unitPriceCents),
            0,
          ),
          requestedByName: await staffName(r.requestedByStaffId),
          decidedByName:
            r.decidedByStaffId !== undefined
              ? await staffName(r.decidedByStaffId)
              : undefined,
          decidedAt: r.decidedAt,
          _creationTime: r._creationTime,
        });
      }

      orderViews.push({
        _id: o._id,
        orderNumber: o.orderNumber,
        status: o.status,
        type: o.type,
        totalCents: o.totalCents,
        returnedCents: o.returnedCents,
        itemCount: items.filter((i) => i.status !== "cancelled").length,
        openedByStaffId: o.openedByStaffId,
        waiterName: waiter?.displayName ?? waiter?.username ?? "?",
        saleId: sale?._id,
        pendingReturnId: reqs.find((r) => r.status === "pending")?._id,
        sale:
          sale !== null
            ? {
                saleNumber: sale.saleNumber,
                status: sale.status,
                paymentStatus: sale.paymentStatus,
                totalCents: sale.totalCents,
                returnedCents: sale.returnedCents,
                counterName:
                  counter?.displayName ?? counter?.username ?? "?",
                _creationTime: sale._creationTime,
              }
            : undefined,
        paidCents,
        pendingCents,
        remainingCents: Math.max(0, o.totalCents - paidCents - pendingCents),
        paymentMethods: [...paidMethods],
        pendingPaymentMethods: [...pendingMethods],
        items: items.map((i) => ({
          _id: i._id,
          productName: i.productName,
          unitPriceCents: i.unitPriceCents,
          quantity: i.quantity,
          returnedQty: i.returnedQty,
          soldAsShots: i.soldAsShots,
          note: i.note,
          status: i.status,
        })),
        payments: paymentViews,
        _creationTime: o._creationTime,
      });
    }
    returns.sort((a, b) => a._creationTime - b._creationTime);

    // Audit trail — join order numbers for readability.
    const orderNumberById = new Map(
      orders.map((o) => [o._id as string, o.orderNumber]),
    );
    const rawEvents = await ctx.db
      .query("billEvents")
      .withIndex("by_bill_at", (q) => q.eq("billId", bill._id))
      .collect();
    const events = rawEvents
      .sort((a, b) => a.at - b.at)
      .map((e) => ({
        _id: e._id,
        orderId: e.orderId,
        orderNumber:
          e.orderId !== undefined
            ? orderNumberById.get(e.orderId as string)
            : undefined,
        type: e.type,
        actorName: e.actorName,
        actorRole: e.actorRole,
        summary: e.summary,
        at: e.at,
      }));

    return {
      bill: await toBillView(ctx, bill),
      orders: orderViews,
      returns,
      events,
    };
  },
});

// Admin/supervisor view of every bill — open and closed — enriched with
// pending amounts, remaining balance and the payment methods used, so the
// admin bills table can filter and report on how each bill was settled.
const adminBillView = billView.extend({
  pendingCents: v.number(),
  remainingCents: v.number(),
  paymentMethods: v.array(v.string()),
  pendingPaymentMethods: v.array(v.string()),
  // Staff who received or confirmed money on this bill — powers the
  // admin "filter by counter" view.
  counterStaffIds: v.array(v.id("staffAccounts")),
});

export const listAllBills = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(v.union(v.literal("open"), v.literal("closed"))),
    createdAfter: v.optional(v.number()),
    createdBefore: v.optional(v.number()),
    // Resolution-time bounds — used when the admin filters by closed date.
    closedAfter: v.optional(v.number()),
    closedBefore: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  returns: v.array(adminBillView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "supervisor",
      "manager",
      "accountant",
      "admin",
      "super-admin",
    ]);
    const limit = Math.min(args.limit ?? 300, 1000);
    const bills =
      args.status !== undefined
        ? await ctx.db
            .query("bills")
            .withIndex("by_status", (q) => q.eq("status", args.status!))
            .order("desc")
            .take(limit)
        : await ctx.db.query("bills").order("desc").take(limit);
    const result = [];
    for (const b of bills) {
      if (
        (args.createdAfter !== undefined && b._creationTime < args.createdAfter) ||
        (args.createdBefore !== undefined && b._creationTime > args.createdBefore) ||
        (args.closedAfter !== undefined &&
          (b.closedAt === undefined || b.closedAt < args.closedAfter)) ||
        (args.closedBefore !== undefined &&
          (b.closedAt === undefined || b.closedAt > args.closedBefore))
      ) {
        continue;
      }
      const orders = await billOrders(ctx, b._id);
      const live = orders.filter((o) => o.status !== "cancelled");
      if (live.length === 0) continue;
      let totalCents = 0;
      let paidCents = 0;
      let pendingCents = 0;
      let payableCents = 0;
      const paidMethods = new Set<string>();
      const pendingMethods = new Set<string>();
      const counterStaffIds = new Set<Id<"staffAccounts">>();
      for (const o of live) {
        totalCents += o.totalCents;
        const pays = await ctx.db
          .query("payments")
          .withIndex("by_order", (q) => q.eq("orderId", o._id))
          .collect();
        let orderPaid = 0;
        let orderPending = 0;
        for (const p of pays) {
          counterStaffIds.add(p.receivedByStaffId);
          if (p.confirmedByStaffId !== undefined) {
            counterStaffIds.add(p.confirmedByStaffId);
          }
          if (p.status === "completed") {
            orderPaid += p.amountCents;
            paidMethods.add(p.method);
          } else if (p.status === "pending") {
            orderPending += p.amountCents;
            pendingMethods.add(p.method);
          }
        }
        paidCents += orderPaid;
        pendingCents += orderPending;
        if (o.status !== "closed" && o.status !== "cancelled") {
          const sale = await ctx.db
            .query("sales")
            .withIndex("by_order", (q) => q.eq("orderId", o._id))
            .unique();
          if (sale !== null && sale.status === "completed") {
            payableCents += Math.max(
              0,
              sale.totalCents - orderPaid - orderPending,
            );
          } else if (sale === null) {
            payableCents += Math.max(
              0,
              o.totalCents - orderPaid - orderPending,
            );
          }
        }
      }
      const waiter = await ctx.db.get("staffAccounts", b.openedByStaffId);
      result.push({
        ...b,
        openedByRole: waiter?.role,
        waiterName: waiter?.displayName ?? waiter?.username ?? "?",
        orderCount: live.length,
        totalCents,
        paidCents,
        payableCents,
        pendingCents,
        remainingCents: Math.max(0, totalCents - paidCents - pendingCents),
        paymentMethods: [...paidMethods],
        pendingPaymentMethods: [...pendingMethods],
        counterStaffIds: [...counterStaffIds],
      });
    }
    return result;
  },
});

// Counter payment queue grouped by bill: every open bill that has dispatched
// (or sent) orders with an unpaid balance.
export const billPaymentQueue = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      bill: billView,
      orders: v.array(
        v.object({
          orderId: v.id("orders"),
          orderNumber: v.string(),
          saleId: v.id("sales"),
          totalCents: v.number(),
          paidCents: v.number(),
          remainingCents: v.number(),
        }),
      ),
      remainingCents: v.number(),
      pendingCents: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, CONFIRM_ROLES);
    const bills = await ctx.db
      .query("bills")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .take(200);
    const result = [];
    for (const bill of bills) {
      const orders = await billOrders(ctx, bill._id);
      const payable: {
        orderId: Id<"orders">;
        orderNumber: string;
        saleId: Id<"sales">;
        totalCents: number;
        paidCents: number;
        remainingCents: number;
      }[] = [];
      let remainingCents = 0;
      let pendingCents = 0;
      for (const o of orders) {
        if (o.status === "closed" || o.status === "cancelled") continue;
        const sale = await ctx.db
          .query("sales")
          .withIndex("by_order", (q) => q.eq("orderId", o._id))
          .unique();
        if (sale === null || sale.status !== "completed") continue;
        const payments = await ctx.db
          .query("payments")
          .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
          .collect();
        const paidCents = payments
          .filter((p) => p.status === "completed")
          .reduce((s, p) => s + p.amountCents, 0);
        const pendingForSale = payments
          .filter((p) => p.status === "pending")
          .reduce((s, p) => s + p.amountCents, 0);
        pendingCents += pendingForSale;
        const remaining = sale.totalCents - paidCents - pendingForSale;
        if (remaining <= 0) continue;
        payable.push({
          orderId: o._id,
          orderNumber: o.orderNumber,
          saleId: sale._id,
          totalCents: sale.totalCents,
          paidCents,
          remainingCents: remaining,
        });
        remainingCents += remaining;
      }
      if (payable.length === 0) continue;
      result.push({
        bill: await toBillView(ctx, bill),
        orders: payable,
        remainingCents,
        pendingCents,
      });
    }
    return result;
  },
});

// ---------------------------------------------------------------------------
// One-off backfill: reconstruct bill history for bills created before the
// billEvents audit trail existed. Rebuilds events from the timestamps already
// stored on orders, sales, payments and returnRequests. Bills that already
// have events are skipped so nothing is duplicated.
// ---------------------------------------------------------------------------
export const backfillBillEvents = internalMutation({
  args: {},
  returns: v.object({ bills: v.number(), events: v.number() }),
  handler: async (ctx) => {
    const bills = await ctx.db.query("bills").collect();
    let eventCount = 0;
    const emit = async (e: Parameters<typeof logBillEvent>[1]) => {
      await logBillEvent(ctx, e);
      eventCount++;
    };

    for (const bill of bills) {
      const hasEvents = await ctx.db
        .query("billEvents")
        .withIndex("by_bill", (q) => q.eq("billId", bill._id))
        .first();
      if (hasEvents !== null) continue;

      await emit({
        billId: bill._id,
        type: "bill_opened",
        staffId: bill.openedByStaffId,
        summary: `Bill opened · ${bill.type.replace("_", " ")}${bill.tableNumber ? ` · Table ${bill.tableNumber}` : ""}${bill.section ? ` (${bill.section})` : ""}${bill.customerName ? ` · ${bill.customerName}` : ""}`,
        at: bill._creationTime,
      });

      const orders = await billOrders(ctx, bill._id);
      // Track who likely resolved the bill for the close event.
      let closerId: Id<"staffAccounts"> | undefined;

      for (const o of orders) {
        await emit({
          billId: bill._id,
          orderId: o._id,
          type: "order_added",
          staffId: o.openedByStaffId,
          summary: `${o.orderNumber} added · ${o.type.replace("_", " ")}`,
          at: o._creationTime,
        });
        if (o.status === "cancelled") {
          await emit({
            billId: bill._id,
            orderId: o._id,
            type: "order_cancelled",
            summary: `${o.orderNumber} cancelled`,
            at: o._creationTime,
          });
        }

        const sale = await ctx.db
          .query("sales")
          .withIndex("by_order", (q) => q.eq("orderId", o._id))
          .unique();
        if (sale !== null) {
          await emit({
            billId: bill._id,
            orderId: o._id,
            type: "order_dispatched",
            staffId: sale.counterStaffId,
            summary: `${o.orderNumber} dispatched — stock debited`,
            at: sale._creationTime,
          });
          if (sale.status === "voided") {
            await emit({
              billId: bill._id,
              orderId: o._id,
              type: "sale_voided",
              staffId: sale.counterStaffId,
              summary: `Sale ${sale.saleNumber} voided`,
              at: sale._creationTime,
            });
          } else if (sale.status === "refunded") {
            await emit({
              billId: bill._id,
              orderId: o._id,
              type: "refund_issued",
              staffId: sale.counterStaffId,
              summary: `Sale ${sale.saleNumber} refunded`,
              at: sale._creationTime,
            });
          }
        }

        const pays = await ctx.db
          .query("payments")
          .withIndex("by_order", (q) => q.eq("orderId", o._id))
          .collect();
        for (const p of [...pays].sort((a, b) => a._creationTime - b._creationTime)) {
          if (p.amountCents < 0) {
            await emit({
              billId: bill._id,
              orderId: o._id,
              type: "refund_issued",
              staffId: p.receivedByStaffId,
              summary: `Refund ${kes(-p.amountCents)} via ${p.method}${p.note ? ` — ${p.note}` : ""}`,
              at: p._creationTime,
            });
            continue;
          }
          if (p.status === "pending") {
            await emit({
              billId: bill._id,
              orderId: o._id,
              type: "payment_requested",
              staffId: p.receivedByStaffId,
              summary: `${kes(p.amountCents)} ${p.method} payment sent for counter approval`,
              at: p._creationTime,
            });
          } else if (p.status === "completed") {
            if (p.confirmedAt !== undefined && p.confirmedByStaffId !== undefined) {
              await emit({
                billId: bill._id,
                orderId: o._id,
                type: "payment_requested",
                staffId: p.receivedByStaffId,
                summary: `${kes(p.amountCents)} ${p.method} payment sent for counter approval`,
                at: p._creationTime,
              });
              await emit({
                billId: bill._id,
                orderId: o._id,
                type: "payment_confirmed",
                staffId: p.confirmedByStaffId,
                summary: `${kes(p.amountCents)} ${p.method} confirmed${p.payerName ?? p.referenceCode ? ` · ${p.payerName ?? p.referenceCode}` : ""}`,
                at: p.confirmedAt,
              });
              closerId = p.confirmedByStaffId;
            } else {
              await emit({
                billId: bill._id,
                orderId: o._id,
                type: "payment_received",
                staffId: p.receivedByStaffId,
                summary: `${kes(p.amountCents)} ${p.method} received${p.referenceCode ? ` · ${p.referenceCode}` : ""}`,
                at: p._creationTime,
              });
              closerId = p.receivedByStaffId;
            }
          } else {
            await emit({
              billId: bill._id,
              orderId: o._id,
              type: "refund_issued",
              staffId: p.receivedByStaffId,
              summary: `${kes(p.amountCents)} ${p.method} refunded`,
              at: p._creationTime,
            });
          }
        }

        const reqs = await ctx.db
          .query("returnRequests")
          .withIndex("by_order", (q) => q.eq("orderId", o._id))
          .collect();
        for (const r of reqs) {
          const itemSummary = r.items
            .map((i) => `${i.quantity} × ${i.productName}`)
            .join(", ");
          const reqCents = r.items.reduce(
            (s, i) => s + Math.round(i.quantity * i.unitPriceCents),
            0,
          );
          await emit({
            billId: bill._id,
            orderId: o._id,
            type: "return_requested",
            staffId: r.requestedByStaffId,
            summary: `Return requested — ${itemSummary}${r.reason ? ` · ${r.reason}` : ""} (awaiting counter)`,
            at: r._creationTime,
          });
          if (r.status === "confirmed" && r.decidedAt !== undefined) {
            await emit({
              billId: bill._id,
              orderId: o._id,
              type: "return_applied",
              staffId: r.decidedByStaffId,
              summary: `Return applied — ${itemSummary} · ${kes(reqCents)}`,
              at: r.decidedAt,
            });
          } else if (r.status === "rejected" && r.decidedAt !== undefined) {
            await emit({
              billId: bill._id,
              orderId: o._id,
              type: "return_rejected",
              staffId: r.decidedByStaffId,
              summary: "Return request rejected",
              at: r.decidedAt,
            });
          }
        }
      }

      if (bill.status === "closed" && bill.closedAt !== undefined) {
        await emit({
          billId: bill._id,
          type: "bill_closed",
          staffId: closerId,
          summary: "Bill resolved — all orders closed",
          at: bill.closedAt,
        });
      }
    }

    // Bills closed before `closedAt` existed have no resolution timestamp —
    // derive it from their latest recorded activity, stamp it, and add the
    // missing close event so the resolved-time filter and History work.
    for (const bill of bills) {
      if (bill.status !== "closed" || bill.closedAt !== undefined) continue;

      const evs = await ctx.db
        .query("billEvents")
        .withIndex("by_bill_at", (q) => q.eq("billId", bill._id))
        .collect();
      let ts = evs.reduce((m, e) => Math.max(m, e.at), 0);
      let closerId: Id<"staffAccounts"> | undefined = [...evs]
        .reverse()
        .find(
          (e) =>
            (e.type === "payment_confirmed" || e.type === "payment_received") &&
            e.actorStaffId !== undefined,
        )?.actorStaffId;

      if (ts === 0) {
        const ords = await billOrders(ctx, bill._id);
        for (const o of ords) {
          ts = Math.max(ts, o._creationTime);
          const pays = await ctx.db
            .query("payments")
            .withIndex("by_order", (q) => q.eq("orderId", o._id))
            .collect();
          for (const p of pays) {
            ts = Math.max(ts, p.confirmedAt ?? p._creationTime);
            if (p.status === "completed") {
              closerId = p.confirmedByStaffId ?? p.receivedByStaffId;
            }
          }
        }
      }
      if (ts === 0) ts = bill._creationTime;
      await ctx.db.patch("bills", bill._id, { closedAt: ts });

      if (!evs.some((e) => e.type === "bill_closed")) {
        await emit({
          billId: bill._id,
          type: "bill_closed",
          staffId: closerId ?? bill.openedByStaffId,
          summary: "Bill resolved — all orders closed",
          at: ts,
        });
      }
    }
    return { bills: bills.length, events: eventCount };
  },
});

const billTransferStatusValidator = v.union(
  v.literal("pending"),
  v.literal("accepted"),
  v.literal("rejected"),
  v.literal("cancelled"),
);

// Active waiters list so a bill can be transferred to another waiter.
export const listActiveWaiters = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      _id: v.id("staffAccounts"),
      displayName: v.string(),
      username: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const staff = await ctx.db.query("staffAccounts").collect();
    return staff
      .filter((s) => s.status !== "disabled" && s.role === "waiter")
      .map((s) => ({
        _id: s._id,
        displayName: s.displayName,
        username: s.username,
      }));
  },
});

// Request a bill transfer to another waiter — the target waiter must confirm it.
export const requestBillTransfer = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    toStaffId: v.id("staffAccounts"),
    reason: v.optional(v.string()),
  },
  returns: v.id("billTransfers"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (!bill) throw new ConvexError("Bill not found");
    requireBillAccess(actor, bill);
    if (bill.status !== "open") {
      throw new ConvexError("Only open bills can be transferred");
    }
    if (bill.openedByStaffId === args.toStaffId) {
      throw new ConvexError("Bill is already assigned to this waiter");
    }

    const toStaff = await ctx.db.get("staffAccounts", args.toStaffId);
    if (!toStaff || toStaff.status === "disabled" || toStaff.role !== "waiter") {
      throw new ConvexError("Target waiter is not active");
    }

    const existingPending = await ctx.db
      .query("billTransfers")
      .withIndex("by_bill_status", (q) =>
        q.eq("billId", args.billId).eq("status", "pending"),
      )
      .first();
    if (existingPending) {
      throw new ConvexError(
        `A transfer to ${existingPending.toWaiterName} is already pending`,
      );
    }

    const fromStaff = await ctx.db.get("staffAccounts", bill.openedByStaffId);
    const fromWaiterName =
      fromStaff?.displayName ?? fromStaff?.username ?? actor.staff.displayName;
    const toWaiterName = toStaff.displayName ?? toStaff.username;
    const reason = args.reason?.trim() || undefined;

    const transferId = await ctx.db.insert("billTransfers", {
      billId: args.billId,
      fromStaffId: actor.staff._id,
      fromWaiterName,
      toStaffId: toStaff._id,
      toWaiterName,
      reason,
      status: "pending",
      requestedAt: Date.now(),
    });

    await logBillEvent(ctx, {
      billId: args.billId,
      type: "bill_transfer_requested",
      staffId: actor.staff._id,
      summary: `Transfer to ${toWaiterName} requested${reason ? ` (${reason})` : ""}`,
    });

    return transferId;
  },
});

// Incoming pending bill transfers waiting for the signed-in waiter to confirm.
export const listMyPendingBillTransfers = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      _id: v.id("billTransfers"),
      billId: v.id("bills"),
      billNumber: v.string(),
      tableNumber: v.optional(v.string()),
      customerName: v.optional(v.string()),
      fromWaiterName: v.string(),
      toWaiterName: v.string(),
      reason: v.optional(v.string()),
      totalCents: v.number(),
      paidCents: v.number(),
      orderCount: v.number(),
      requestedAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const pending = await ctx.db
      .query("billTransfers")
      .withIndex("by_to_staff_status", (q) =>
        q.eq("toStaffId", actor.staff._id).eq("status", "pending"),
      )
      .take(50);

    const out = [];
    for (const t of pending) {
      const bill = await ctx.db.get("bills", t.billId);
      if (!bill || bill.status !== "open") continue;
      const view = await toBillView(ctx, bill);
      out.push({
        _id: t._id,
        billId: t.billId,
        billNumber: view.billNumber,
        tableNumber: view.tableNumber,
        customerName: view.customerName,
        fromWaiterName: t.fromWaiterName,
        toWaiterName: t.toWaiterName,
        reason: t.reason,
        totalCents: view.totalCents,
        paidCents: view.paidCents,
        orderCount: view.orderCount,
        requestedAt: t.requestedAt,
      });
    }
    return out;
  },
});

// Pending transfers indexed by bill so bill cards can show pending status / cancel.
export const listPendingBillTransfers = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      _id: v.id("billTransfers"),
      billId: v.id("bills"),
      fromStaffId: v.id("staffAccounts"),
      fromWaiterName: v.string(),
      toStaffId: v.id("staffAccounts"),
      toWaiterName: v.string(),
      status: billTransferStatusValidator,
      requestedAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const pending = await ctx.db
      .query("billTransfers")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(100);
    return pending.map((t) => ({
      _id: t._id,
      billId: t.billId,
      fromStaffId: t.fromStaffId,
      fromWaiterName: t.fromWaiterName,
      toStaffId: t.toStaffId,
      toWaiterName: t.toWaiterName,
      status: t.status,
      requestedAt: t.requestedAt,
    }));
  },
});

// Selected waiter confirms or declines a pending bill transfer.
export const respondBillTransfer = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    transferId: v.id("billTransfers"),
    accept: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const transfer = await ctx.db.get("billTransfers", args.transferId);
    if (!transfer) throw new ConvexError("Transfer request not found");
    if (transfer.status !== "pending") {
      throw new ConvexError("Transfer request is no longer pending");
    }
    if (transfer.toStaffId !== actor.staff._id) {
      throw new ConvexError(
        `Only ${transfer.toWaiterName} can confirm this bill transfer`,
      );
    }

    const bill = await ctx.db.get("bills", transfer.billId);
    if (!bill) throw new ConvexError("Bill not found");

    const now = Date.now();
    if (args.accept) {
      if (bill.status !== "open") {
        throw new ConvexError("This bill is already closed");
      }
      await ctx.db.patch("bills", bill._id, {
        openedByStaffId: transfer.toStaffId,
      });
      await ctx.db.patch("billTransfers", transfer._id, {
        status: "accepted",
        respondedAt: now,
      });
      await logBillEvent(ctx, {
        billId: bill._id,
        type: "bill_transfer_accepted",
        staffId: actor.staff._id,
        summary: `Bill transferred to ${transfer.toWaiterName} (confirmed)`,
      });
    } else {
      await ctx.db.patch("billTransfers", transfer._id, {
        status: "rejected",
        respondedAt: now,
      });
      await logBillEvent(ctx, {
        billId: bill._id,
        type: "bill_transfer_rejected",
        staffId: actor.staff._id,
        summary: `Transfer to ${transfer.toWaiterName} declined`,
      });
    }
    return null;
  },
});

// Cancel an outgoing pending bill transfer before the target waiter responds.
export const cancelBillTransfer = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    transferId: v.id("billTransfers"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, BILL_ROLES);
    const transfer = await ctx.db.get("billTransfers", args.transferId);
    if (!transfer) throw new ConvexError("Transfer request not found");
    if (transfer.status !== "pending") {
      throw new ConvexError("Transfer request is no longer pending");
    }
    const bill = await ctx.db.get("bills", transfer.billId);
    if (bill) requireBillAccess(actor, bill);

    await ctx.db.patch("billTransfers", transfer._id, {
      status: "cancelled",
      respondedAt: Date.now(),
    });
    if (bill) {
      await logBillEvent(ctx, {
        billId: bill._id,
        type: "bill_transfer_cancelled",
        staffId: actor.staff._id,
        summary: `Transfer to ${transfer.toWaiterName} cancelled`,
      });
    }
    return null;
  },
});
