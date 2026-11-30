import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  applyStockMovement,
  getOpenShift,
  requireRole,
  resolveActor
  
} from "./lib";
import type {Role} from "./lib";
import type { Id } from "./_generated/dataModel";
import { logAudit } from "./audit";

const STOCK_ROLES: Role[] = [
  "accountant",
  "manager",
  "supervisor",
  "admin",
  "super-admin",
];
const COUNT_ROLES: Role[] = [
  "accountant",
  "manager",
  "supervisor",
  "admin",
  "super-admin",
];

// ---------------------------------------------------------------------------
// Stock in / out / corrections — every change writes a movement and updates
// stockLevels.systemQty in the same transaction.
// ---------------------------------------------------------------------------

// Stock only ever comes IN through purchase orders (purchases.receivePurchase).
// Outbound adjustments here: waste, manual correction, physical counts.

// Set a product's low-stock alert threshold (null clears it).
export const setLowStockThreshold = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    productId: v.id("products"),
    threshold: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, STOCK_ROLES);
    const product = await ctx.db.get("products", args.productId);
    if (product === null) throw new ConvexError("Product not found");
    if (
      args.threshold !== null &&
      (!Number.isInteger(args.threshold) || args.threshold < 0)
    ) {
      throw new ConvexError("Threshold must be a non-negative whole number");
    }
    await ctx.db.patch("products", args.productId, {
      lowStockThreshold: args.threshold ?? undefined,
    });
    return null;
  },
});

// Breakage / spillage / write-off.
export const recordWaste = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    productId: v.id("products"),
    quantity: v.number(),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [...STOCK_ROLES, "waiter", "counter"]);
    if (!Number.isInteger(args.quantity) || args.quantity <= 0) {
      throw new ConvexError("Quantity must be a positive whole number");
    }
    const product = await ctx.db.get("products", args.productId);
    if (product === null || !product.trackStock) {
      throw new ConvexError("Product not found or doesn't track stock");
    }
    const shift = await getOpenShift(ctx, actor.staff._id);
    await applyStockMovement(ctx, {
      productId: args.productId,
      type: "waste",
      quantity: -args.quantity,
      reason: args.reason,
      shiftId: shift?._id,
      createdByStaffId: actor.staff._id,
    });
    await logAudit(ctx, actor, {
      action: "stock.wasted",
      category: "stock",
      tags: ["wastage"],
      severity: "warning",
      summary: `Waste recorded — ${args.quantity} × ${product.name} · ${args.reason}`,
      resourceType: "products",
      resourceId: args.productId,
      metadata: { quantity: args.quantity, reason: args.reason },
    });
    return null;
  },
});

// Ad-hoc stock add (opening stock, found stock, corrections) — super-admin
// only. Every other inbound path stays purchase-order based.
export const addStock = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    productId: v.id("products"),
    quantity: v.number(),
    unitCostCents: v.optional(v.number()),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ["super-admin"]);
    if (!Number.isInteger(args.quantity) || args.quantity <= 0) {
      throw new ConvexError("Quantity must be a positive whole number");
    }
    if (args.reason.trim() === "") {
      throw new ConvexError("A reason is required");
    }
    if (
      args.unitCostCents !== undefined &&
      (!Number.isInteger(args.unitCostCents) || args.unitCostCents < 0)
    ) {
      throw new ConvexError("Unit cost must be a non-negative whole number");
    }
    const product = await ctx.db.get("products", args.productId);
    if (product === null || !product.trackStock) {
      throw new ConvexError("Product not found or doesn't track stock");
    }
    const shift = await getOpenShift(ctx, actor.staff._id);
    await applyStockMovement(ctx, {
      productId: args.productId,
      type: "adjustment",
      quantity: args.quantity,
      unitCostCents: args.unitCostCents,
      reason: `manual add — ${args.reason.trim()}`,
      shiftId: shift?._id,
      createdByStaffId: actor.staff._id,
    });
    await logAudit(ctx, actor, {
      action: "stock.added",
      category: "stock",
      severity: "warning",
      summary: `Stock manually added — ${args.quantity} × ${product.name} · ${args.reason.trim()}`,
      resourceType: "products",
      resourceId: args.productId,
      metadata: { quantity: args.quantity, unitCostCents: args.unitCostCents, reason: args.reason },
    });
    return null;
  },
});

// Manual correction — set the system quantity to a counted value.
export const adjustStock = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    productId: v.id("products"),
    newSystemQty: v.number(),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, STOCK_ROLES);
    if (!Number.isInteger(args.newSystemQty) || args.newSystemQty < 0) {
      throw new ConvexError("Quantity must be a non-negative whole number");
    }
    const product = await ctx.db.get("products", args.productId);
    if (product === null || !product.trackStock) {
      throw new ConvexError("Product not found or doesn't track stock");
    }
    const level = await ctx.db
      .query("stockLevels")
      .withIndex("by_product", (q) => q.eq("productId", args.productId))
      .unique();
    const current = level?.systemQty ?? 0;
    const delta = args.newSystemQty - current;
    if (delta === 0) return null;
    const shift = await getOpenShift(ctx, actor.staff._id);
    await applyStockMovement(ctx, {
      productId: args.productId,
      type: "adjustment",
      quantity: delta,
      reason: args.reason,
      shiftId: shift?._id,
      createdByStaffId: actor.staff._id,
    });
    await logAudit(ctx, actor, {
      action: "stock.adjusted",
      category: "stock",
      severity: "warning",
      summary: `Stock adjusted — ${product.name}: ${current} → ${args.newSystemQty} (${delta >= 0 ? "+" : ""}${delta}) · ${args.reason}`,
      resourceType: "products",
      resourceId: args.productId,
      metadata: { previousQty: current, newQty: args.newSystemQty, delta, reason: args.reason },
    });
    return null;
  },
});

// Physical stock take — records countedQty per product, writes a
// count_correction movement for the variance, and stores physicalQty.
export const recordStockCounts = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    counts: v.array(
      v.object({
        productId: v.id("products"),
        countedQty: v.number(),
      }),
    ),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, COUNT_ROLES);
    const shift = await getOpenShift(ctx, actor.staff._id);
    let recorded = 0;
    for (const c of args.counts) {
      if (!Number.isInteger(c.countedQty) || c.countedQty < 0) {
        throw new ConvexError("Counted quantity must be a non-negative whole number");
      }
      const product = await ctx.db.get("products", c.productId);
      if (product === null || !product.trackStock) continue;
      const level = await ctx.db
        .query("stockLevels")
        .withIndex("by_product", (q) => q.eq("productId", c.productId))
        .unique();
      const systemQty = level?.systemQty ?? 0;
      const variance = c.countedQty - systemQty;
      const countId = await ctx.db.insert("stockCounts", {
        productId: c.productId,
        countedQty: c.countedQty,
        systemQtyAtCount: systemQty,
        variance,
        shiftId: shift?._id,
        countedByStaffId: actor.staff._id,
      });
      if (variance !== 0) {
        await applyStockMovement(ctx, {
          productId: c.productId,
          type: "count_correction",
          quantity: variance,
          reason: "physical stock count",
          stockCountId: countId,
          shiftId: shift?._id,
          createdByStaffId: actor.staff._id,
        });
      }
      if (level === null) {
        await ctx.db.insert("stockLevels", {
          productId: c.productId,
          systemQty,
          physicalQty: c.countedQty,
          lastCountedAt: Date.now(),
          countedByStaffId: actor.staff._id,
          countedInShiftId: shift?._id,
        });
      } else {
        await ctx.db.patch("stockLevels", level._id, {
          physicalQty: c.countedQty,
          lastCountedAt: Date.now(),
          countedByStaffId: actor.staff._id,
          countedInShiftId: shift?._id,
        });
      }
      recorded += 1;
    }
    await logAudit(ctx, actor, {
      action: "stock.counted",
      category: "stock",
      summary: `Stock count recorded — ${recorded} product(s) counted`,
      metadata: { counted: recorded },
    });
    return recorded;
  },
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const listStock = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      productId: v.id("products"),
      productName: v.string(),
      sku: v.optional(v.string()),
      brand: v.optional(v.string()),
      categoryId: v.id("categories"),
      categoryName: v.string(),
      systemQty: v.number(),
      lowStockThreshold: v.optional(v.number()),
      imageUrl: v.optional(v.string()),
      physicalQty: v.optional(v.number()),
      variance: v.optional(v.number()),
      lastCountedAt: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const levels = await ctx.db.query("stockLevels").take(1000);
    const categories = await ctx.db.query("categories").take(500);
    const catName = new Map(categories.map((c) => [c._id, c.name]));
    const result = [];
    for (const l of levels) {
      const product = await ctx.db.get("products", l.productId);
      if (product === null || !product.trackStock || !product.isActive) continue;
      // Only products with stock activity appear — purchases are the usual
      // source, but super-admin manual adds and adjustments count too.
      const moved = await ctx.db
        .query("stockMovements")
        .withIndex("by_product", (q) => q.eq("productId", l.productId))
        .take(1);
      if (moved.length === 0) continue;
      result.push({
        productId: l.productId,
        productName: product.name,
        sku: product.sku,
        brand: product.brand,
        categoryId: product.categoryId,
        categoryName: catName.get(product.categoryId) ?? "—",
        systemQty: l.systemQty,
        lowStockThreshold: product.lowStockThreshold,
        imageUrl:
          product.imageStorageId !== undefined
            ? ((await ctx.storage.getUrl(product.imageStorageId)) ?? undefined)
            : undefined,
        physicalQty: l.physicalQty,
        variance:
          l.physicalQty === undefined ? undefined : l.physicalQty - l.systemQty,
        lastCountedAt: l.lastCountedAt,
      });
    }
    return result;
  },
});

export const stockMovements = query({
  args: {
    sessionToken: v.optional(v.string()),
    productId: v.optional(v.id("products")),
    limit: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id("stockMovements"),
      productId: v.id("products"),
      productName: v.string(),
      type: v.string(),
      quantity: v.number(),
      unitCostCents: v.optional(v.number()),
      reason: v.optional(v.string()),
      orderId: v.optional(v.id("orders")),
      saleId: v.optional(v.id("sales")),
      shiftId: v.optional(v.id("shifts")),
      createdByName: v.string(),
      _creationTime: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const limit = Math.min(args.limit ?? 200, 500);
    const movements =
      args.productId !== undefined
        ? await ctx.db
            .query("stockMovements")
            .withIndex("by_product", (q) => q.eq("productId", args.productId!))
            .order("desc")
            .take(limit)
        : await ctx.db.query("stockMovements").order("desc").take(limit);
    const result = [];
    for (const m of movements) {
      const product = await ctx.db.get("products", m.productId);
      const who = await ctx.db.get("staffAccounts", m.createdByStaffId);
      result.push({
        _id: m._id,
        _creationTime: m._creationTime,
        productId: m.productId,
        productName: product?.name ?? "?",
        type: m.type,
        quantity: m.quantity,
        unitCostCents: m.unitCostCents,
        reason: m.reason,
        orderId: m.orderId,
        saleId: m.saleId,
        shiftId: m.shiftId,
        createdByName: who?.displayName ?? who?.username ?? "?",
      });
    }
    return result;
  },
});

// ---------------------------------------------------------------------------
// Daily stock register — reconciles one day's stock movement against physical
// counts, sales revenue and money received.
//
//   opening  = systemQty − every movement since day start
//   expected = opening + that day's movements (sales, purchases, waste,
//              returns, adjustments, count corrections)
//   system   = current stockLevels.systemQty
//   physical = latest counted quantity (stockLevels.physicalQty / counts)
//
// Variance = physical − system (stock take gap) and physical − expected
// (unrecorded sales/waste for that day).
// ---------------------------------------------------------------------------
export const dailyRegister = query({
  args: {
    sessionToken: v.optional(v.string()),
    // Day bounds in epoch ms — the client sends local-midnight → next
    // midnight so "today" matches the operator's timezone.
    startMs: v.optional(v.number()),
    endMs: v.optional(v.number()),
  },
  returns: v.object({
    startMs: v.number(),
    endMs: v.number(),
    rows: v.array(
      v.object({
        productId: v.id("products"),
        productName: v.string(),
        categoryName: v.string(),
        costCents: v.optional(v.number()),
        openingQty: v.number(),
        purchasedQty: v.number(),
        soldQty: v.number(),
        wasteQty: v.number(),
        returnedQty: v.number(),
        adjustedQty: v.number(),
        countCorrectionQty: v.number(),
        expectedQty: v.number(),
        systemQty: v.number(),
        physicalQty: v.optional(v.number()),
        physicalAt: v.optional(v.number()),
        varianceSystem: v.optional(v.number()), // physical − system
        varianceExpected: v.optional(v.number()), // physical − expected
        stockValueCents: v.optional(v.number()),
      }),
    ),
    totals: v.object({
      openingQty: v.number(),
      purchasedQty: v.number(),
      soldQty: v.number(),
      wasteQty: v.number(),
      returnedQty: v.number(),
      adjustedQty: v.number(),
      expectedQty: v.number(),
      systemQty: v.number(),
      physicalQty: v.number(),
      physicalCounted: v.number(),
      varianceUnits: v.number(),
      stockValueCents: v.number(),
    }),
    sales: v.object({
      count: v.number(),
      revenueCents: v.number(),
    }),
    payments: v.object({
      completedCount: v.number(),
      completedCents: v.number(),
      pendingCount: v.number(),
      pendingCents: v.number(),
      cashCents: v.number(),
      cardCents: v.number(),
      mobileCents: v.number(),
      otherCents: v.number(),
      tipsCents: v.number(),
    }),
    counts: v.number(),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, STOCK_ROLES);

    const now = Date.now();
    const startMs = args.startMs ?? now - 24 * 60 * 60 * 1000;
    const endMs = Math.min(args.endMs ?? now + 1, now + 366 * 24 * 60 * 60 * 1000);

    // ---- Stock levels + product names ------------------------------------
    const levels = await ctx.db.query("stockLevels").take(2000);
    const categories = await ctx.db.query("categories").take(500);
    const catName = new Map(categories.map((c) => [c._id, c.name]));

    // ---- All movements: split into "since day start" (opening math) and
    // "inside the day" (activity). One scan serves both. -------------------
    const movements = await ctx.db.query("stockMovements").collect();
    const byProduct = new Map<
      Id<"products">,
      { sinceQty: number; day: Record<string, number> }
    >();
    for (const m of movements) {
      if (m._creationTime < startMs) continue;
      let agg = byProduct.get(m.productId);
      if (agg === undefined) {
        agg = { sinceQty: 0, day: {} };
        byProduct.set(m.productId, agg);
      }
      agg.sinceQty += m.quantity;
      if (m._creationTime < endMs) {
        agg.day[m.type] = (agg.day[m.type] ?? 0) + m.quantity;
      }
    }

    // ---- Physical counts inside the day (latest wins) --------------------
    const counts = await ctx.db.query("stockCounts").collect();
    const dayCount = new Map<Id<"products">, { qty: number; at: number }>();
    for (const c of counts) {
      if (c._creationTime < startMs || c._creationTime >= endMs) continue;
      const prev = dayCount.get(c.productId);
      if (prev === undefined || c._creationTime > prev.at) {
        dayCount.set(c.productId, { qty: c.countedQty, at: c._creationTime });
      }
    }

    // ---- Per-product register rows ---------------------------------------
    const rows = [];
    const totals = {
      openingQty: 0,
      purchasedQty: 0,
      soldQty: 0,
      wasteQty: 0,
      returnedQty: 0,
      adjustedQty: 0,
      expectedQty: 0,
      systemQty: 0,
      physicalQty: 0,
      physicalCounted: 0,
      varianceUnits: 0,
      stockValueCents: 0,
    };
    const levelProductIds = new Set<Id<"products">>();

    for (const l of levels) {
      const product = await ctx.db.get("products", l.productId);
      if (product === null || !product.trackStock || !product.isActive) continue;
      const agg = byProduct.get(l.productId);
      // Only products with stock activity appear — same rule as listStock.
      if (agg === undefined && l.systemQty === 0 && l.physicalQty === undefined) {
        continue;
      }
      levelProductIds.add(l.productId);

      const day = agg?.day ?? {};
      const purchasedQty = day.purchase ?? 0;
      const soldQty = -(day.sale ?? 0); // sale movements are negative
      const wasteQty = -(day.waste ?? 0);
      const returnedQty = day.return ?? 0;
      const supplierReturnQty = day.supplier_return ?? 0;
      const adjustedQty =
        (day.adjustment ?? 0) +
        (day.count_correction ?? 0) +
        supplierReturnQty;
      const openingQty = l.systemQty - (agg?.sinceQty ?? 0);
      const expectedQty =
        openingQty +
        purchasedQty -
        soldQty -
        wasteQty +
        returnedQty +
        adjustedQty;

      // Physical: prefer a count taken inside the day, else latest stored.
      const dayC = dayCount.get(l.productId);
      const physicalQty = dayC?.qty ?? l.physicalQty;
      const physicalAt = dayC?.at ?? l.lastCountedAt;
      const counted = physicalQty !== undefined;
      const varianceSystem =
        physicalQty !== undefined ? physicalQty - l.systemQty : undefined;
      const varianceExpected =
        physicalQty !== undefined ? physicalQty - expectedQty : undefined;
      const stockValueCents =
        product.costCents !== undefined
          ? Math.round(l.systemQty * product.costCents)
          : undefined;

      rows.push({
        productId: l.productId,
        productName: product.name,
        categoryName: catName.get(product.categoryId) ?? "—",
        costCents: product.costCents,
        openingQty,
        purchasedQty,
        soldQty,
        wasteQty,
        returnedQty,
        adjustedQty,
        countCorrectionQty: day.count_correction ?? 0,
        expectedQty,
        systemQty: l.systemQty,
        physicalQty,
        physicalAt,
        varianceSystem,
        varianceExpected,
        stockValueCents,
      });

      totals.openingQty += openingQty;
      totals.purchasedQty += purchasedQty;
      totals.soldQty += soldQty;
      totals.wasteQty += wasteQty;
      totals.returnedQty += returnedQty;
      totals.adjustedQty += adjustedQty;
      totals.expectedQty += expectedQty;
      totals.systemQty += l.systemQty;
      if (counted) {
        totals.physicalQty += physicalQty;
        totals.physicalCounted++;
        if (varianceSystem !== undefined) totals.varianceUnits += varianceSystem;
      }
      if (stockValueCents !== undefined) totals.stockValueCents += stockValueCents;
    }

    // Products with day movements but no stockLevels row (shouldn't happen —
    // movements always create a level — but guard anyway).
    for (const [productId, agg] of byProduct) {
      if (levelProductIds.has(productId)) continue;
      const product = await ctx.db.get("products", productId);
      if (product === null || !product.trackStock || !product.isActive) continue;
      const day = agg.day;
      const soldQty = -(day.sale ?? 0);
      const wasteQty = -(day.waste ?? 0);
      const purchasedQty = day.purchase ?? 0;
      const returnedQty = day.return ?? 0;
      const adjustedQty =
        (day.adjustment ?? 0) + (day.count_correction ?? 0) + (day.supplier_return ?? 0);
      const expectedQty =
        purchasedQty - soldQty - wasteQty + returnedQty + adjustedQty;
      rows.push({
        productId,
        productName: product.name,
        categoryName: catName.get(product.categoryId) ?? "—",
        costCents: product.costCents,
        openingQty: 0,
        purchasedQty,
        soldQty,
        wasteQty,
        returnedQty,
        adjustedQty,
        countCorrectionQty: day.count_correction ?? 0,
        expectedQty,
        systemQty: 0,
        physicalQty: undefined,
        physicalAt: undefined,
        varianceSystem: undefined,
        varianceExpected: undefined,
        stockValueCents: undefined,
      });
      totals.soldQty += soldQty;
      totals.wasteQty += wasteQty;
      totals.purchasedQty += purchasedQty;
      totals.returnedQty += returnedQty;
      totals.adjustedQty += adjustedQty;
      totals.expectedQty += expectedQty;
    }

    // ---- Sales + payments inside the day ---------------------------------
    const sales = await ctx.db.query("sales").collect();
    let saleCount = 0;
    let revenueCents = 0;
    for (const s of sales) {
      if (s._creationTime < startMs || s._creationTime >= endMs) continue;
      if (s.status !== "completed") continue;
      saleCount++;
      revenueCents += s.totalCents;
    }

    const payments = await ctx.db.query("payments").collect();
    const pay = {
      completedCount: 0,
      completedCents: 0,
      pendingCount: 0,
      pendingCents: 0,
      cashCents: 0,
      cardCents: 0,
      mobileCents: 0,
      otherCents: 0,
      tipsCents: 0,
    };
    for (const p of payments) {
      if (p._creationTime < startMs || p._creationTime >= endMs) continue;
      if (p.status === "completed") {
        pay.completedCount++;
        pay.completedCents += p.amountCents;
        pay.tipsCents += p.tipCents ?? 0;
        if (p.method === "cash") pay.cashCents += p.amountCents;
        else if (p.method === "card") pay.cardCents += p.amountCents;
        else if (p.method === "mobile") pay.mobileCents += p.amountCents;
        else pay.otherCents += p.amountCents;
      } else if (p.status === "pending") {
        pay.pendingCount++;
        pay.pendingCents += p.amountCents;
      }
    }

    return {
      startMs,
      endMs,
      rows: rows.sort((a, b) => b.soldQty - a.soldQty || b.systemQty - a.systemQty),
      totals,
      sales: { count: saleCount, revenueCents },
      payments: pay,
      counts: dayCount.size,
    };
  },
});

export const listStockCounts = query({
  args: { sessionToken: v.optional(v.string()), limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      _id: v.id("stockCounts"),
      productId: v.id("products"),
      productName: v.string(),
      countedQty: v.number(),
      systemQtyAtCount: v.number(),
      variance: v.number(),
      countedByName: v.string(),
      shiftId: v.optional(v.id("shifts")),
      _creationTime: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const counts = await ctx.db
      .query("stockCounts")
      .order("desc")
      .take(Math.min(args.limit ?? 100, 500));
    const result = [];
    for (const c of counts) {
      const product = await ctx.db.get("products", c.productId);
      const who = await ctx.db.get("staffAccounts", c.countedByStaffId);
      result.push({
        _id: c._id,
        _creationTime: c._creationTime,
        productId: c.productId,
        productName: product?.name ?? "?",
        countedQty: c.countedQty,
        systemQtyAtCount: c.systemQtyAtCount,
        variance: c.variance,
        countedByName: who?.displayName ?? who?.username ?? "?",
        shiftId: c.shiftId,
      });
    }
    return result;
  },
});
