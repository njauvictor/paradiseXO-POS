import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { requireAdmin } from "./authz";
import { resolveActor, requireRole } from "./lib";
import type { Role } from "./lib";
import { logAudit } from "./audit";

const POS_STAFF_ROLES: Role[] = [
  "waiter",
  "counter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const listCategories = query({
  args: { sessionToken: v.optional(v.string()), includeInactive: v.optional(v.boolean()) },
  returns: v.array(
    v.object({
      _id: v.id("categories"),
      _creationTime: v.number(),
      name: v.string(),
      sortOrder: v.optional(v.number()),
      isActive: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const cats = await ctx.db.query("categories").withIndex("by_name").take(200);
    return cats
      .filter((c) => args.includeInactive === true || c.isActive)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
  },
});

export const listProducts = query({
  args: {
    sessionToken: v.optional(v.string()),
    categoryId: v.optional(v.id("categories")),
    includeInactive: v.optional(v.boolean()),
    search: v.optional(v.string()),
  },
  returns: v.array(
    v.object({
      _id: v.id("products"),
      _creationTime: v.number(),
      name: v.string(),
      sku: v.optional(v.string()),
      brand: v.optional(v.string()),
      size: v.optional(v.string()),
      shotsPerUnit: v.optional(v.number()),
      shotPriceCents: v.optional(v.number()),
      categoryId: v.id("categories"),
      priceCents: v.number(),
      costCents: v.optional(v.number()),
      unit: v.optional(v.string()),
      lowStockThreshold: v.optional(v.number()),
      imageStorageId: v.optional(v.id("_storage")),
      imageUrl: v.optional(v.string()),
      trackStock: v.boolean(),
      stockQty: v.optional(v.number()),
      isActive: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const products =
      args.categoryId !== undefined
        ? await ctx.db
            .query("products")
            .withIndex("by_category", (q) => q.eq("categoryId", args.categoryId!))
            .take(500)
        : await ctx.db.query("products").withIndex("by_name").take(500);
    const q = args.search?.trim().toLowerCase();
    const filtered = products
      .filter((p) => args.includeInactive === true || p.isActive)
      .filter(
        (p) =>
          q === undefined ||
          q === "" ||
          p.name.toLowerCase().includes(q) ||
          p.sku?.toLowerCase().includes(q) === true,
      );
    // One scan for all stock levels — powers the qty column and low-stock
    // filter without a per-product lookup.
    const stockLevels = await ctx.db.query("stockLevels").collect();
    const stockByProduct = new Map(
      stockLevels.map((l) => [l.productId, l.systemQty]),
    );
    return await Promise.all(
      filtered.map(async (p) => ({
        ...p,
        stockQty: p.trackStock ? (stockByProduct.get(p._id) ?? 0) : undefined,
        imageUrl:
          p.imageStorageId !== undefined
            ? ((await ctx.storage.getUrl(p.imageStorageId)) ?? undefined)
            : undefined,
      })),
    );
  },
});

// ---------------------------------------------------------------------------
// Category mutations (admin)
// ---------------------------------------------------------------------------

export const createCategory = mutation({
  args: { name: v.string(), sortOrder: v.optional(v.number()) },
  returns: v.id("categories"),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const name = args.name.trim();
    if (name.length === 0) throw new ConvexError("Category name is required");
    const id = await ctx.db.insert("categories", {
      name,
      sortOrder: args.sortOrder,
      isActive: true,
    });
    await logAudit(ctx, { userId }, {
      action: "catalog.category_created",
      category: "system",
      summary: `Category created — ${name}`,
      resourceType: "categories",
      resourceId: id,
    });
    return id;
  },
});

export const updateCategory = mutation({
  args: {
    _id: v.id("categories"),
    name: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const { _id, ...patch } = args;
    if (patch.name !== undefined) {
      patch.name = patch.name.trim();
      if (patch.name.length === 0) throw new ConvexError("Category name is required");
    }
    const before = await ctx.db.get("categories", _id);
    await ctx.db.patch("categories", _id, patch);
    await logAudit(ctx, { userId }, {
      action: "catalog.category_updated",
      category: "system",
      summary: `Category updated — ${before?.name ?? _id}`,
      resourceType: "categories",
      resourceId: _id,
      metadata: { before: before?.name, patch },
    });
    return null;
  },
});

export const deleteCategory = mutation({
  args: { _id: v.id("categories") },
  returns: v.null(),
  handler: async (ctx, { _id }) => {
    const userId = await requireAdmin(ctx);
    const cat = await ctx.db.get("categories", _id);
    const products = await ctx.db
      .query("products")
      .withIndex("by_category", (q) => q.eq("categoryId", _id))
      .take(1);
    if (products.length > 0) {
      throw new ConvexError("Category still has products — move them first");
    }
    await ctx.db.delete("categories", _id);
    await logAudit(ctx, { userId }, {
      action: "catalog.category_deleted",
      category: "system",
      severity: "warning",
      summary: `Category deleted — ${cat?.name ?? _id}`,
      resourceType: "categories",
      resourceId: _id,
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Product mutations (admin)
// ---------------------------------------------------------------------------

export const createProduct = mutation({
  args: {
    name: v.string(),
    sku: v.optional(v.string()),
    brand: v.optional(v.string()),
    size: v.optional(v.string()),
    shotsPerUnit: v.optional(v.number()),
    shotPriceCents: v.optional(v.number()),
    categoryId: v.id("categories"),
    priceCents: v.number(),
    costCents: v.optional(v.number()),
    unit: v.optional(v.string()),
    lowStockThreshold: v.optional(v.number()),
    imageStorageId: v.optional(v.id("_storage")),
    trackStock: v.boolean(),
  },
  returns: v.id("products"),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const name = args.name.trim();
    if (name.length === 0) throw new ConvexError("Product name is required");
    if (args.priceCents < 0) throw new ConvexError("Price can't be negative");
    if (
      args.lowStockThreshold !== undefined &&
      (!Number.isInteger(args.lowStockThreshold) || args.lowStockThreshold < 0)
    ) {
      throw new ConvexError("Low stock threshold must be a non-negative whole number");
    }
    const category = await ctx.db.get("categories", args.categoryId);
    if (category === null) throw new ConvexError("Category not found");
    const id = await ctx.db.insert("products", {
      ...args,
      name,
      sku: args.sku?.trim() || undefined,
      brand: args.brand?.trim() || undefined,
      size: args.size?.trim() || undefined,
      isActive: true,
    });
    if (args.trackStock) {
      await ctx.db.insert("stockLevels", {
        productId: id,
        systemQty: 0,
      });
    }
    await logAudit(ctx, { userId }, {
      action: "catalog.product_created",
      category: "system",
      summary: `Product created — ${name} · KES ${(args.priceCents / 100).toFixed(2)}`,
      resourceType: "products",
      resourceId: id,
      metadata: { priceCents: args.priceCents, categoryId: args.categoryId, trackStock: args.trackStock },
    });
    return id;
  },
});

export const updateProduct = mutation({
  args: {
    _id: v.id("products"),
    name: v.optional(v.string()),
    sku: v.optional(v.union(v.string(), v.null())),
    brand: v.optional(v.union(v.string(), v.null())),
    size: v.optional(v.union(v.string(), v.null())),
    shotsPerUnit: v.optional(v.union(v.number(), v.null())),
    shotPriceCents: v.optional(v.union(v.number(), v.null())),
    categoryId: v.optional(v.id("categories")),
    priceCents: v.optional(v.number()),
    costCents: v.optional(v.union(v.number(), v.null())),
    unit: v.optional(v.union(v.string(), v.null())),
    lowStockThreshold: v.optional(v.union(v.number(), v.null())),
    imageStorageId: v.optional(v.union(v.id("_storage"), v.null())),
    trackStock: v.optional(v.boolean()),
    isActive: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const { _id, ...rest } = args;
    const existing = await ctx.db.get("products", _id);
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest) as [string, unknown][]) {
      if (value === undefined) continue;
      patch[key] = value === null ? undefined : value;
    }
    if (typeof patch.name === "string") {
      patch.name = patch.name.trim();
      if (patch.name === "") throw new ConvexError("Product name is required");
    }
    for (const key of ["sku", "brand", "size", "unit"] as const) {
      if (typeof patch[key] === "string") {
        const trimmed = patch[key].trim();
        patch[key] = trimmed === "" ? undefined : trimmed;
      }
    }
    if (typeof patch.priceCents === "number" && patch.priceCents < 0) {
      throw new ConvexError("Price can't be negative");
    }
    if (
      typeof patch.lowStockThreshold === "number" &&
      (!Number.isInteger(patch.lowStockThreshold) || patch.lowStockThreshold < 0)
    ) {
      throw new ConvexError("Low stock threshold must be a non-negative whole number");
    }
    if (args.categoryId !== undefined) {
      const category = await ctx.db.get("categories", args.categoryId);
      if (category === null) throw new ConvexError("Category not found");
    }
    await ctx.db.patch("products", _id, patch);
    // Keep stockLevels in sync with the trackStock flag.
    if (args.trackStock === true) {
      const level = await ctx.db
        .query("stockLevels")
        .withIndex("by_product", (q) => q.eq("productId", _id))
        .unique();
      if (level === null) {
        await ctx.db.insert("stockLevels", { productId: _id, systemQty: 0 });
      }
    }
    await logAudit(ctx, { userId }, {
      action: "catalog.product_updated",
      category: "system",
      summary: `Product updated — ${existing?.name ?? _id}${typeof patch.priceCents === "number" ? ` · price → KES ${(patch.priceCents / 100).toFixed(2)}` : ""}`,
      resourceType: "products",
      resourceId: _id,
      metadata: { patch },
    });
    return null;
  },
});

export const deleteProduct = mutation({
  args: { _id: v.id("products") },
  returns: v.null(),
  handler: async (ctx, { _id }) => {
    const userId = await requireAdmin(ctx);
    const product = await ctx.db.get("products", _id);
    const used = await ctx.db
      .query("orderItems")
      .withIndex("by_product", (q) => q.eq("productId", _id))
      .take(1);
    if (used.length > 0) {
      throw new ConvexError("Product has order history — deactivate it instead");
    }
    const level = await ctx.db
      .query("stockLevels")
      .withIndex("by_product", (q) => q.eq("productId", _id))
      .unique();
    if (level !== null) await ctx.db.delete("stockLevels", level._id);
    await ctx.db.delete("products", _id);
    await logAudit(ctx, { userId }, {
      action: "catalog.product_deleted",
      category: "system",
      severity: "warning",
      summary: `Product deleted — ${product?.name ?? _id}`,
      resourceType: "products",
      resourceId: _id,
    });
    return null;
  },
});

// Staff-scoped product lookup used by the waiter POS screen.
export const posProducts = query({
  args: {
    sessionToken: v.optional(v.string()),
    categoryId: v.optional(v.id("categories")),
    search: v.optional(v.string()),
  },
  returns: v.array(
    v.object({
      _id: v.id("products"),
      name: v.string(),
      sku: v.optional(v.string()),
      brand: v.optional(v.string()),
      size: v.optional(v.string()),
      shotsPerUnit: v.optional(v.number()),
      shotPriceCents: v.optional(v.number()),
      categoryId: v.id("categories"),
      priceCents: v.number(),
      unit: v.optional(v.string()),
      imageStorageId: v.optional(v.id("_storage")),
      imageUrl: v.optional(v.string()),
      trackStock: v.boolean(),
      stockQty: v.optional(v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, POS_STAFF_ROLES);
    const products =
      args.categoryId !== undefined
        ? await ctx.db
            .query("products")
            .withIndex("by_category", (q) => q.eq("categoryId", args.categoryId!))
            .take(500)
        : await ctx.db.query("products").withIndex("by_name").take(500);
    const q = args.search?.trim().toLowerCase();
    // One scan for all stock levels — a per-product lookup here made the
    // catalog query do hundreds of sequential reads on first load.
    const stockLevels = await ctx.db.query("stockLevels").collect();
    const stockByProduct = new Map(
      stockLevels.map((l) => [l.productId, l.systemQty]),
    );
    // Units promised to open/sent orders aren't sellable — stock only
    // debits at dispatch, so open orders still reserve their units. Same
    // math addOrderItem enforces server-side; keeps the "N left" badge
    // and out-of-stock block honest.
    const productById = new Map(products.map((p) => [p._id, p]));
    const reservedByProduct = new Map<Id<"products">, number>();
    const reservingOrders = await Promise.all(
      (["open", "sent"] as const).map((status) =>
        ctx.db
          .query("orders")
          .withIndex("by_status", (q) => q.eq("status", status))
          .collect(),
      ),
    );
    for (const order of reservingOrders.flat()) {
      const items = await ctx.db
        .query("orderItems")
        .withIndex("by_order", (q) => q.eq("orderId", order._id))
        .collect();
      for (const it of items) {
        if (it.status === "cancelled") continue;
        const spu =
          it.shotsPerUnit ?? productById.get(it.productId)?.shotsPerUnit;
        const units =
          it.soldAsShots === true && spu !== undefined && spu > 0
            ? it.quantity / spu
            : it.quantity;
        reservedByProduct.set(
          it.productId,
          (reservedByProduct.get(it.productId) ?? 0) + units,
        );
      }
    }
    // Resolve all image URLs concurrently — a sequential getUrl per product
    // was the remaining N+1 slowing the catalog on every POS screen.
    const imageUrls = await Promise.all(
      products.map((p) =>
        p.imageStorageId !== undefined
          ? ctx.storage.getUrl(p.imageStorageId)
          : Promise.resolve(null),
      ),
    );
    const result = [];
    for (let i = 0; i < products.length; i++) {
      const p = products[i];
      if (p.isActive === false) continue;
      if (q !== undefined && q !== "" && !p.name.toLowerCase().includes(q) && p.sku?.toLowerCase().includes(q) !== true) {
        continue;
      }
      const stockQty = p.trackStock
        ? Math.max(
            0,
            (stockByProduct.get(p._id) ?? 0) -
              (reservedByProduct.get(p._id) ?? 0),
          )
        : undefined;
      result.push({
        _id: p._id,
        name: p.name,
        sku: p.sku,
        brand: p.brand,
        size: p.size,
        shotsPerUnit: p.shotsPerUnit,
        shotPriceCents: p.shotPriceCents,
        categoryId: p.categoryId,
        priceCents: p.priceCents,
        unit: p.unit,
        imageStorageId: p.imageStorageId,
        imageUrl: imageUrls[i] ?? undefined,
        trackStock: p.trackStock,
        stockQty,
      });
    }
    return result;
  },
});

export const posCategories = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      _id: v.id("categories"),
      _creationTime: v.number(),
      name: v.string(),
      sortOrder: v.optional(v.number()),
      // First product photo in the category — used as the category picture.
      imageUrl: v.optional(v.string()),
      productCount: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, POS_STAFF_ROLES);
    const cats = await ctx.db.query("categories").withIndex("by_name").take(200);
    const result = [];
    for (const c of cats) {
      if (c.isActive === false) continue;
      const products = await ctx.db
        .query("products")
        .withIndex("by_category", (q) => q.eq("categoryId", c._id))
        .take(500);
      const active = products.filter((p) => p.isActive !== false);
      const withImage = active.find((p) => p.imageStorageId !== undefined);
      result.push({
        _id: c._id,
        _creationTime: c._creationTime,
        name: c.name,
        sortOrder: c.sortOrder,
        imageUrl:
          withImage?.imageStorageId !== undefined
            ? ((await ctx.storage.getUrl(withImage.imageStorageId)) ?? undefined)
            : undefined,
        productCount: active.length,
      });
    }
    return result.sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name),
    );
  },
});
