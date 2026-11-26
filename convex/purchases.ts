import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireAdmin } from "./authz";
import {
  applyStockMovement,
  formatNumber,
  getOpenShift,
  nextNumber,
  requireRole,
  resolveActor
  
} from "./lib";
import type {Role} from "./lib";
import { logAudit } from "./audit";

const PURCHASE_ROLES: Role[] = [
  "accountant",
  "manager",
  "supervisor",
  "admin",
  "super-admin",
];
const PAY_ROLES: Role[] = [
  "accountant",
  "manager",
  "supervisor",
  "admin",
  "super-admin",
];

const paymentMethodValidator = v.union(
  v.literal("cash"),
  v.literal("card"),
  v.literal("mobile"),
  v.literal("other"),
);

async function recomputePurchasePayment(
  ctx: MutationCtx,
  purchaseId: Id<"purchases">,
) {
  const purchase = await ctx.db.get("purchases", purchaseId);
  if (purchase === null) return;
  const payments = await ctx.db
    .query("purchasePayments")
    .withIndex("by_purchase", (q) => q.eq("purchaseId", purchaseId))
    .collect();
  const paid = payments.reduce((s, p) => s + p.amountCents, 0);
  const paymentStatus =
    paid >= purchase.totalCents
      ? ("paid" as const)
      : paid > 0
        ? ("partially_paid" as const)
        : ("unpaid" as const);
  if (paymentStatus !== purchase.paymentStatus) {
    await ctx.db.patch("purchases", purchaseId, { paymentStatus });
  }
}

// ---------------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------------

export const listSuppliers = query({
  args: {
    sessionToken: v.optional(v.string()),
    includeInactive: v.optional(v.boolean()),
  },
  returns: v.array(
    v.object({
      _id: v.id("suppliers"),
      _creationTime: v.number(),
      name: v.string(),
      contactName: v.optional(v.string()),
      phone: v.optional(v.string()),
      note: v.optional(v.string()),
      isActive: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const suppliers = await ctx.db
      .query("suppliers")
      .withIndex("by_name")
      .take(500);
    return suppliers.filter(
      (s) => args.includeInactive === true || s.isActive,
    );
  },
});

export const createSupplier = mutation({
  args: {
    name: v.string(),
    contactName: v.optional(v.string()),
    phone: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  returns: v.id("suppliers"),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const name = args.name.trim();
    if (name.length === 0) throw new ConvexError("Supplier name is required");
    return await ctx.db.insert("suppliers", {
      name,
      contactName: args.contactName?.trim() || undefined,
      phone: args.phone?.trim() || undefined,
      note: args.note?.trim() || undefined,
      isActive: true,
    });
  },
});

export const updateSupplier = mutation({
  args: {
    _id: v.id("suppliers"),
    name: v.optional(v.string()),
    contactName: v.optional(v.union(v.string(), v.null())),
    phone: v.optional(v.union(v.string(), v.null())),
    note: v.optional(v.union(v.string(), v.null())),
    isActive: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const { _id, ...rest } = args;
    const patch: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(rest) as [string, unknown][]) {
      if (val === undefined) continue;
      patch[k] = val === null ? undefined : val;
    }
    if (typeof patch.name === "string") {
      patch.name = patch.name.trim();
      if (patch.name === "") throw new ConvexError("Supplier name is required");
    }
    await ctx.db.patch("suppliers", _id, patch);
    return null;
  },
});

export const deleteSupplier = mutation({
  args: { _id: v.id("suppliers") },
  returns: v.null(),
  handler: async (ctx, { _id }) => {
    await requireAdmin(ctx);
    const purchases = await ctx.db
      .query("purchases")
      .withIndex("by_supplier", (q) => q.eq("supplierId", _id))
      .take(1);
    if (purchases.length > 0) {
      throw new ConvexError("Supplier has purchase history — deactivate instead");
    }
    await ctx.db.delete("suppliers", _id);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Purchases (buying stock from suppliers)
// ---------------------------------------------------------------------------

// Create a purchase order with line items. Prices come from the client
// (negotiated supplier prices), validated as non-negative integers.
export const createPurchase = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    supplierId: v.id("suppliers"),
    note: v.optional(v.string()),
    items: v.array(
      v.object({
        productId: v.id("products"),
        quantity: v.number(),
        unitCostCents: v.number(),
      }),
    ),
  },
  returns: v.id("purchases"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PURCHASE_ROLES);
    const supplier = await ctx.db.get("suppliers", args.supplierId);
    if (supplier === null || !supplier.isActive) {
      throw new ConvexError("Supplier not found or inactive");
    }
    if (args.items.length === 0) {
      throw new ConvexError("Add at least one item");
    }
    let subtotal = 0;
    const lines = [];
    for (const item of args.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new ConvexError("Item quantities must be positive whole numbers");
      }
      if (!Number.isInteger(item.unitCostCents) || item.unitCostCents < 0) {
        throw new ConvexError("Unit cost can't be negative");
      }
      const product = await ctx.db.get("products", item.productId);
      if (product === null || !product.trackStock) {
        throw new ConvexError(`Product ${product?.name ?? "?"} not found or doesn't track stock`);
      }
      subtotal += item.quantity * item.unitCostCents;
      lines.push({
        productId: item.productId,
        productName: product.name,
        quantity: item.quantity,
        unitCostCents: item.unitCostCents,
      });
    }
    const shift = await getOpenShift(ctx, actor.staff._id);
    const n = await nextNumber(ctx, "purchase");
    const purchaseId = await ctx.db.insert("purchases", {
      purchaseNumber: formatNumber("PO", n),
      supplierId: args.supplierId,
      status: "pending",
      paymentStatus: "unpaid",
      subtotalCents: subtotal,
      totalCents: subtotal,
      orderedByStaffId: actor.staff._id,
      shiftId: shift?._id,
      note: args.note,
    });
    for (const line of lines) {
      await ctx.db.insert("purchaseItems", { purchaseId, ...line });
    }
    await logAudit(ctx, actor, {
      action: "purchase.created",
      category: "stock",
      summary: `Purchase order ${formatNumber("PO", n)} created — ${supplier.name} · ${args.items.length} item(s) · KES ${(subtotal / 100).toFixed(2)}`,
      resourceType: "purchases",
      resourceId: purchaseId,
      metadata: { supplierId: args.supplierId, supplierName: supplier.name, totalCents: subtotal, itemCount: args.items.length },
    });
    return purchaseId;
  },
});

const purchaseStatusValidator = v.union(
  v.literal("pending"),
  v.literal("partially_received"),
  v.literal("received"),
  v.literal("returned"),
  v.literal("cancelled"),
);

// Receive goods against a purchase order. Per-item quantities may be edited
// (partial deliveries) and each line can carry a comment plus write-offs:
//   quantity    — good units added to stock
//   damagedQty  — units that arrived broken (stock in, then written off)
//   shortQty    — units that never arrived (written off, no stock movement)
// Stock only ever comes in through this path — there is no ad-hoc stock
// receive (except the super-admin manual add in stock.ts).
export const receivePurchase = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    purchaseId: v.id("purchases"),
    note: v.optional(v.string()),
    items: v.optional(
      v.array(
        v.object({
          itemId: v.id("purchaseItems"),
          quantity: v.number(),
          damagedQty: v.optional(v.number()),
          shortQty: v.optional(v.number()),
          note: v.optional(v.string()),
        }),
      ),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PURCHASE_ROLES);
    const purchase = await ctx.db.get("purchases", args.purchaseId);
    if (purchase === null) throw new ConvexError("Purchase not found");
    if (purchase.status === "cancelled" || purchase.status === "returned") {
      throw new ConvexError(`Purchase is ${purchase.status}`);
    }
    const items = await ctx.db
      .query("purchaseItems")
      .withIndex("by_purchase", (q) => q.eq("purchaseId", args.purchaseId))
      .collect();
    const requested = new Map(
      (args.items ?? []).map((i) => [i.itemId, i]),
    );
    const shift = await getOpenShift(ctx, actor.staff._id);
    let anyReceived = false;
    let allReceived = true;
    for (const item of items) {
      const already = item.receivedQty ?? 0;
      const alreadyShort = item.shortQty ?? 0;
      const remaining =
        item.quantity - already - alreadyShort;
      const req = requested.get(item._id);
      // No explicit line → receive everything still outstanding as good.
      const goodQty = req === undefined ? remaining : req.quantity;
      const damagedQty = req?.damagedQty ?? 0;
      const shortQty = req?.shortQty ?? 0;
      for (const [label, q] of [
        ["received", goodQty],
        ["damaged", damagedQty],
        ["short", shortQty],
      ] as const) {
        if (!Number.isInteger(q) || q < 0) {
          throw new ConvexError(
            `Invalid ${label} quantity for ${item.productName}`,
          );
        }
      }
      if (goodQty + damagedQty + shortQty > remaining) {
        throw new ConvexError(
          `Invalid quantities for ${item.productName} (max ${remaining} remaining)`,
        );
      }
      const lineDone =
        already + goodQty + damagedQty + shortQty >= item.quantity;
      if (!lineDone) allReceived = false;
      if (goodQty + damagedQty + shortQty === 0) continue;
      anyReceived = true;
      const noteParts = [
        `purchase ${purchase.purchaseNumber}`,
        args.note?.trim() || undefined,
        req?.note?.trim() || undefined,
        damagedQty > 0 ? `${damagedQty} arrived damaged` : undefined,
        shortQty > 0 ? `${shortQty} never arrived` : undefined,
      ].filter((s): s is string => s !== undefined && s !== "");
      // Damaged units physically arrived, so they go through stock and are
      // written straight back out — receivedQty tracks physical arrival.
      const arrived = goodQty + damagedQty;
      if (arrived > 0) {
        await applyStockMovement(ctx, {
          productId: item.productId,
          type: "purchase",
          quantity: arrived,
          unitCostCents: item.unitCostCents,
          reason: noteParts.join(" — "),
          purchaseId: purchase._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }
      if (damagedQty > 0) {
        await applyStockMovement(ctx, {
          productId: item.productId,
          type: "waste",
          quantity: -damagedQty,
          unitCostCents: item.unitCostCents,
          reason: `damaged on arrival — purchase ${purchase.purchaseNumber}${req?.note?.trim() ? ` — ${req.note.trim()}` : ""}`,
          purchaseId: purchase._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }
      await ctx.db.patch("purchaseItems", item._id, {
        receivedQty: already + arrived,
        damagedQty: (item.damagedQty ?? 0) + damagedQty,
        shortQty: alreadyShort + shortQty,
        note: req?.note?.trim() || item.note,
      });
    }
    if (!anyReceived) {
      throw new ConvexError("Nothing to receive — all quantities are zero");
    }
    await ctx.db.patch("purchases", purchase._id, {
      status: allReceived ? "received" : "partially_received",
      receivedByStaffId: actor.staff._id,
    });
    await logAudit(ctx, actor, {
      action: "purchase.received",
      category: "stock",
      summary: `${purchase.purchaseNumber} received${allReceived ? " in full" : " (partial)"}`,
      resourceType: "purchases",
      resourceId: purchase._id,
      metadata: { purchaseNumber: purchase.purchaseNumber, status: allReceived ? "received" : "partially_received" },
    });
    return null;
  },
});

// Send received goods back to the supplier — stock moves out and the
// purchase flips to "returned" once everything received has been returned.
export const returnPurchase = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    purchaseId: v.id("purchases"),
    note: v.optional(v.string()),
    items: v.optional(
      v.array(
        v.object({
          itemId: v.id("purchaseItems"),
          quantity: v.number(),
          note: v.optional(v.string()),
        }),
      ),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PURCHASE_ROLES);
    const purchase = await ctx.db.get("purchases", args.purchaseId);
    if (purchase === null) throw new ConvexError("Purchase not found");
    if (purchase.status !== "received" && purchase.status !== "partially_received") {
      throw new ConvexError("Only received purchases can be returned");
    }
    const items = await ctx.db
      .query("purchaseItems")
      .withIndex("by_purchase", (q) => q.eq("purchaseId", args.purchaseId))
      .collect();
    const requested = new Map(
      (args.items ?? []).map((i) => [i.itemId, i]),
    );
    const shift = await getOpenShift(ctx, actor.staff._id);
    let anyReturned = false;
    let allReturned = true;
    for (const item of items) {
      const received = item.receivedQty ?? 0;
      const alreadyReturned = item.returnedQty ?? 0;
      const returnable =
        received - alreadyReturned - (item.damagedQty ?? 0);
      const req = requested.get(item._id);
      const qty = req === undefined ? returnable : req.quantity;
      if (!Number.isInteger(qty) || qty < 0 || qty > returnable) {
        throw new ConvexError(
          `Invalid return quantity for ${item.productName} (max ${returnable})`,
        );
      }
      if (returnable > 0 && qty < returnable) allReturned = false;
      if (qty === 0) continue;
      anyReturned = true;
      const noteParts = [
        `return ${purchase.purchaseNumber}`,
        args.note?.trim() || undefined,
        req?.note?.trim() || undefined,
      ].filter((s): s is string => s !== undefined && s !== "");
      await applyStockMovement(ctx, {
        productId: item.productId,
        type: "supplier_return",
        quantity: -qty,
        reason: noteParts.join(" — "),
        purchaseId: purchase._id,
        shiftId: shift?._id,
        createdByStaffId: actor.staff._id,
      });
      await ctx.db.patch("purchaseItems", item._id, {
        returnedQty: alreadyReturned + qty,
        note: req?.note?.trim() || item.note,
      });
    }
    if (!anyReturned) {
      throw new ConvexError("Nothing to return");
    }
    await ctx.db.patch("purchases", purchase._id, {
      status: allReturned ? "returned" : purchase.status,
    });
    await logAudit(ctx, actor, {
      action: "purchase.returned",
      category: "stock",
      severity: "warning",
      summary: `${purchase.purchaseNumber} goods returned to supplier${allReturned ? " in full" : " (partial)"}`,
      resourceType: "purchases",
      resourceId: purchase._id,
    });
    return null;
  },
});

// Post-delivery adjustments against a purchase — each line carries a kind
// and a mandatory explanation:
//  - not_received: goods never arrived — written off, no stock movement.
//  - damaged:     arrived broken — stock written off as waste.
//  - returned:    sent back to the supplier — stock moves out.
// Every adjustment lands on the purchase item (shortQty / damagedQty /
// returnedQty) so the purchase itself reflects what happened, and stock
// movements carry the same reason for the audit trail.
const adjustKindValidator = v.union(
  v.literal("not_received"),
  v.literal("damaged"),
  v.literal("returned"),
);

export const adjustPurchase = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    purchaseId: v.id("purchases"),
    note: v.optional(v.string()),
    items: v.array(
      v.object({
        itemId: v.id("purchaseItems"),
        kind: adjustKindValidator,
        quantity: v.number(),
        note: v.optional(v.string()),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PURCHASE_ROLES);
    const purchase = await ctx.db.get("purchases", args.purchaseId);
    if (purchase === null) throw new ConvexError("Purchase not found");
    if (
      purchase.status === "cancelled" ||
      purchase.status === "returned"
    ) {
      throw new ConvexError(`Purchase is ${purchase.status}`);
    }
    const items = await ctx.db
      .query("purchaseItems")
      .withIndex("by_purchase", (q) => q.eq("purchaseId", args.purchaseId))
      .collect();
    const byId = new Map(items.map((i) => [i._id, i]));
    // Running totals per item so the final status check sees the
    // post-adjustment quantities without re-reading every doc.
    const state = new Map(
      items.map((i) => [
        i._id,
        {
          received: i.receivedQty ?? 0,
          returned: i.returnedQty ?? 0,
          short: i.shortQty ?? 0,
          damaged: i.damagedQty ?? 0,
        },
      ]),
    );
    const shift = await getOpenShift(ctx, actor.staff._id);
    let any = false;
    for (const adj of args.items) {
      const item = byId.get(adj.itemId);
      if (item === undefined || item.purchaseId !== args.purchaseId) {
        throw new ConvexError("Adjustment references an unknown item");
      }
      if (!Number.isInteger(adj.quantity) || adj.quantity <= 0) {
        throw new ConvexError(
          `Quantity for ${item.productName} must be a positive whole number`,
        );
      }
      const s = state.get(adj.itemId)!;
      const lineNote = adj.note?.trim() || undefined;
      const noteParts = [
        `purchase ${purchase.purchaseNumber}`,
        args.note?.trim() || undefined,
        lineNote,
      ].filter((x): x is string => x !== undefined && x !== "");
      const reason = noteParts.join(" — ");

      if (adj.kind === "not_received") {
        const outstanding = item.quantity - s.received - s.short;
        if (adj.quantity > outstanding) {
          throw new ConvexError(
            `${item.productName}: only ${outstanding} left to write off`,
          );
        }
        s.short += adj.quantity;
        await ctx.db.patch("purchaseItems", item._id, {
          shortQty: s.short,
        });
      } else {
        // damaged / returned both come out of stock on hand for this line.
        const onHand = s.received - s.returned - s.damaged;
        if (adj.quantity > onHand) {
          throw new ConvexError(
            `${item.productName}: only ${onHand} on hand from this purchase`,
          );
        }
        await applyStockMovement(ctx, {
          productId: item.productId,
          type: adj.kind === "damaged" ? "waste" : "supplier_return",
          quantity: -adj.quantity,
          unitCostCents: item.unitCostCents,
          reason:
            adj.kind === "damaged"
              ? `damaged — ${reason}`
              : reason,
          purchaseId: purchase._id,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
        if (adj.kind === "damaged") {
          s.damaged += adj.quantity;
          await ctx.db.patch("purchaseItems", item._id, {
            damagedQty: s.damaged,
          });
        } else {
          s.returned += adj.quantity;
          await ctx.db.patch("purchaseItems", item._id, {
            returnedQty: s.returned,
          });
        }
      }
      any = true;
    }
    if (!any) throw new ConvexError("Nothing to adjust");

    // Recompute the purchase status from the post-adjustment totals:
    // fully written off / accounted → received; everything received sent
    // back or written off → returned; otherwise pending/partial.
    const totals = [...state.values()];
    const receivedTotal = totals.reduce((sum, s) => sum + s.received, 0);
    const accounted = items.every(
      (i, idx) =>
        totals[idx]!.received + totals[idx]!.short >= i.quantity,
    );
    const gone =
      accounted &&
      receivedTotal > 0 &&
      items.every(
        (_i, idx) =>
          totals[idx]!.returned + totals[idx]!.damaged >=
          totals[idx]!.received,
      );
    const newStatus = gone
      ? ("returned" as const)
      : accounted
        ? ("received" as const)
        : receivedTotal > 0 ||
            totals.some((s) => s.returned + s.damaged > 0)
          ? ("partially_received" as const)
          : ("pending" as const);
    if (newStatus !== purchase.status) {
      await ctx.db.patch("purchases", purchase._id, { status: newStatus });
    }
    await logAudit(ctx, actor, {
      action: "purchase.adjusted",
      category: "stock",
      severity: "warning",
      summary: `${purchase.purchaseNumber} adjusted — ${args.items.length} line(s)${args.note ? ` · ${args.note}` : ""}`,
      resourceType: "purchases",
      resourceId: purchase._id,
      metadata: { adjustments: args.items.map((i) => ({ kind: i.kind, quantity: i.quantity })) },
    });
    return null;
  },
});

export const cancelPurchase = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    purchaseId: v.id("purchases"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PURCHASE_ROLES);
    const purchase = await ctx.db.get("purchases", args.purchaseId);
    if (purchase === null) throw new ConvexError("Purchase not found");
    if (purchase.status !== "pending") {
      throw new ConvexError("Only pending purchases can be cancelled");
    }
    await ctx.db.patch("purchases", purchase._id, { status: "cancelled" });
    await logAudit(ctx, actor, {
      action: "purchase.cancelled",
      category: "stock",
      severity: "warning",
      summary: `${purchase.purchaseNumber} cancelled`,
      resourceType: "purchases",
      resourceId: purchase._id,
    });
    return null;
  },
});

// Pay a supplier — full or partial. Recomputes paymentStatus.
export const payPurchase = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    purchaseId: v.id("purchases"),
    amountCents: v.number(),
    method: paymentMethodValidator,
    note: v.optional(v.string()),
  },
  returns: v.id("purchasePayments"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const purchase = await ctx.db.get("purchases", args.purchaseId);
    if (purchase === null) throw new ConvexError("Purchase not found");
    if (purchase.status === "cancelled" || purchase.status === "returned") {
      throw new ConvexError("Can't pay a cancelled or returned purchase");
    }
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new ConvexError("Amount must be a positive whole number of cents");
    }
    const existing = await ctx.db
      .query("purchasePayments")
      .withIndex("by_purchase", (q) => q.eq("purchaseId", args.purchaseId))
      .collect();
    const paidSoFar = existing.reduce((s, p) => s + p.amountCents, 0);
    if (paidSoFar + args.amountCents > purchase.totalCents) {
      throw new ConvexError("Payment exceeds the purchase total");
    }
    const shift = await getOpenShift(ctx, actor.staff._id);
    const paymentId = await ctx.db.insert("purchasePayments", {
      purchaseId: args.purchaseId,
      amountCents: args.amountCents,
      method: args.method,
      paidByStaffId: actor.staff._id,
      shiftId: shift?._id,
      note: args.note,
    });
    await recomputePurchasePayment(ctx, args.purchaseId);
    await logAudit(ctx, actor, {
      action: "purchase.paid",
      category: "payment",
      summary: `${purchase.purchaseNumber}: KES ${(args.amountCents / 100).toFixed(2)} ${args.method} paid to supplier`,
      resourceType: "purchasePayments",
      resourceId: paymentId,
      metadata: { purchaseId: args.purchaseId, purchaseNumber: purchase.purchaseNumber, method: args.method, amountCents: args.amountCents },
    });
    return paymentId;
  },
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const purchaseView = v.object({
  _id: v.id("purchases"),
  purchaseNumber: v.string(),
  supplierId: v.id("suppliers"),
  supplierName: v.string(),
  status: purchaseStatusValidator,
  paymentStatus: v.union(
    v.literal("unpaid"),
    v.literal("partially_paid"),
    v.literal("paid"),
  ),
  subtotalCents: v.number(),
  totalCents: v.number(),
  paidCents: v.number(),
  paidAt: v.optional(v.number()),
  orderedByName: v.string(),
  receivedByName: v.optional(v.string()),
  note: v.optional(v.string()),
  _creationTime: v.number(),
});

async function toPurchaseView(ctx: QueryCtx, p: Doc<"purchases">) {
  const supplier = await ctx.db.get("suppliers", p.supplierId);
  const orderedBy = await ctx.db.get("staffAccounts", p.orderedByStaffId);
  const receivedBy =
    p.receivedByStaffId !== undefined
      ? await ctx.db.get("staffAccounts", p.receivedByStaffId)
      : null;
  const payments = await ctx.db
    .query("purchasePayments")
    .withIndex("by_purchase", (q) => q.eq("purchaseId", p._id))
    .collect();
  return {
    _id: p._id,
    _creationTime: p._creationTime,
    purchaseNumber: p.purchaseNumber,
    supplierId: p.supplierId,
    supplierName: supplier?.name ?? "?",
    status: p.status,
    paymentStatus: p.paymentStatus,
    subtotalCents: p.subtotalCents,
    totalCents: p.totalCents,
    paidCents: payments.reduce((s, pay) => s + pay.amountCents, 0),
    paidAt: payments.reduce<number | undefined>(
      (latest, pay) =>
        latest === undefined || pay._creationTime > latest
          ? pay._creationTime
          : latest,
      undefined,
    ),
    orderedByName: orderedBy?.displayName ?? orderedBy?.username ?? "?",
    receivedByName: receivedBy?.displayName ?? receivedBy?.username,
    note: p.note,
  };
}

export const listPurchases = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(purchaseStatusValidator),
    paymentStatus: v.optional(
      v.union(
        v.literal("unpaid"),
        v.literal("partially_paid"),
        v.literal("paid"),
      ),
    ),
    supplierId: v.optional(v.id("suppliers")),
    limit: v.optional(v.number()),
  },
  returns: v.array(purchaseView),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const limit = Math.min(args.limit ?? 200, 500);
    let purchases;
    if (args.supplierId !== undefined) {
      purchases = await ctx.db
        .query("purchases")
        .withIndex("by_supplier", (q) => q.eq("supplierId", args.supplierId!))
        .order("desc")
        .take(limit);
    } else if (args.status !== undefined) {
      purchases = await ctx.db
        .query("purchases")
        .withIndex("by_status", (q) => q.eq("status", args.status!))
        .order("desc")
        .take(limit);
    } else {
      purchases = await ctx.db.query("purchases").order("desc").take(limit);
    }
    const filtered =
      args.paymentStatus !== undefined
        ? purchases.filter((p) => p.paymentStatus === args.paymentStatus)
        : purchases;
    const result = [];
    for (const p of filtered) result.push(await toPurchaseView(ctx, p));
    return result;
  },
});

export const purchaseDetails = query({
  args: {
    sessionToken: v.optional(v.string()),
    purchaseId: v.id("purchases"),
  },
  returns: v.union(
    v.null(),
    v.object({
      purchase: purchaseView,
      items: v.array(
        v.object({
          _id: v.id("purchaseItems"),
          productId: v.id("products"),
          productName: v.string(),
          quantity: v.number(),
          unitCostCents: v.number(),
          lineTotalCents: v.number(),
          receivedQty: v.optional(v.number()),
          returnedQty: v.optional(v.number()),
          shortQty: v.optional(v.number()),
          damagedQty: v.optional(v.number()),
          note: v.optional(v.string()),
        }),
      ),
      payments: v.array(
        v.object({
          _id: v.id("purchasePayments"),
          amountCents: v.number(),
          method: v.string(),
          paidByName: v.string(),
          note: v.optional(v.string()),
          _creationTime: v.number(),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const purchase = await ctx.db.get("purchases", args.purchaseId);
    if (purchase === null) return null;
    const items = await ctx.db
      .query("purchaseItems")
      .withIndex("by_purchase", (q) => q.eq("purchaseId", args.purchaseId))
      .collect();
    const payments = await ctx.db
      .query("purchasePayments")
      .withIndex("by_purchase", (q) => q.eq("purchaseId", args.purchaseId))
      .collect();
    const paymentViews = [];
    for (const p of payments) {
      const who = await ctx.db.get("staffAccounts", p.paidByStaffId);
      paymentViews.push({
        _id: p._id,
        _creationTime: p._creationTime,
        amountCents: p.amountCents,
        method: p.method,
        paidByName: who?.displayName ?? who?.username ?? "?",
        note: p.note,
      });
    }
    return {
      purchase: await toPurchaseView(ctx, purchase),
      items: items.map((i) => ({
        _id: i._id,
        productId: i.productId,
        productName: i.productName,
        quantity: i.quantity,
        unitCostCents: i.unitCostCents,
        lineTotalCents: i.quantity * i.unitCostCents,
        receivedQty: i.receivedQty,
        returnedQty: i.returnedQty,
        shortQty: i.shortQty,
        damagedQty: i.damagedQty,
        note: i.note,
      })),
      payments: paymentViews,
    };
  },
});
