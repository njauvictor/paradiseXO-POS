import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  applyStockMovement,
  getOpenShift,
  requireRole,
  resolveActor
  
} from "./lib";
import type {Role} from "./lib";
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
