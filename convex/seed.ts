import { v } from "convex/values";
import { internalAction, internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { SEED_CATEGORIES, SEED_PRODUCTS } from "./seedCatalogData";

// ---------------------------------------------------------------------------
// One-off catalog seed — run AFTER wipe.purgeAllExceptStaff.
//
//   npx convex run seed:seedCatalog            (dev)
//   npx convex run --prod seed:seedCatalog     (prod)
//   npx convex run seed:seedCatalogWithImages  (dev, adds category images)
//
// Idempotent: products are matched by upper-cased name and patched, not
// duplicated, so it is safe to re-run.
// ---------------------------------------------------------------------------

async function pickStaffId(ctx: MutationCtx) {
  const accounts = await ctx.db.query("staffAccounts").collect();
  if (accounts.length === 0) return null;
  const rank = (r: string) =>
    r === "super-admin" ? 0 : r === "admin" ? 1 : r === "manager" ? 2 : 3;
  accounts.sort((a, b) => rank(a.role) - rank(b.role));
  return accounts[0]._id;
}

export const seedCatalog = internalMutation({
  args: {},
  handler: async (ctx) => {
    // Categories — find-or-create by name.
    const catIdByName = new Map<string, any>();
    for (const name of SEED_CATEGORIES) {
      const existing = await ctx.db
        .query("categories")
        .withIndex("by_name", (q) => q.eq("name", name))
        .first();
      if (existing) {
        catIdByName.set(name, existing._id);
      } else {
        catIdByName.set(
          name,
          await ctx.db.insert("categories", {
            name,
            sortOrder: SEED_CATEGORIES.indexOf(name),
            isActive: true,
          }),
        );
      }
    }

    const staffId = await pickStaffId(ctx);
    const existing = await ctx.db.query("products").collect();
    const byName = new Map(existing.map((p) => [p.name.toUpperCase(), p]));

    let inserted = 0;
    let patched = 0;
    for (const sp of SEED_PRODUCTS) {
      const categoryId = catIdByName.get(sp.category);
      if (!categoryId) continue;
      const fields = {
        name: sp.name,
        categoryId,
        priceCents: sp.priceCents,
        costCents: sp.costCents > 0 ? sp.costCents : undefined,
        size: sp.size ?? undefined,
        unit: sp.unit,
        trackStock: sp.trackStock,
        shotsPerUnit: sp.shotsPerUnit ?? undefined,
        isActive: true,
      };
      const prev = byName.get(sp.name.toUpperCase());
      let productId;
      if (prev) {
        await ctx.db.patch(prev._id, fields);
        productId = prev._id;
        patched++;
      } else {
        productId = await ctx.db.insert("products", fields);
        inserted++;
      }

      // Opening stock level + a single "purchase" movement so the stock
      // ledger and stockLevels stay consistent.
      const level = await ctx.db
        .query("stockLevels")
        .withIndex("by_product", (q) => q.eq("productId", productId))
        .first();
      if (level) {
        await ctx.db.patch(level._id, { systemQty: sp.stockQty });
      } else {
        await ctx.db.insert("stockLevels", {
          productId,
          systemQty: sp.stockQty,
        });
      }
      if (staffId && sp.stockQty > 0) {
        // Idempotent: skip if an opening-stock movement already exists.
        const prior = await ctx.db
          .query("stockMovements")
          .withIndex("by_product", (q) => q.eq("productId", productId))
          .collect();
        const hasOpening = prior.some((m) => m.reason === "Opening stock (seed)");
        if (!hasOpening) {
          await ctx.db.insert("stockMovements", {
            productId,
            type: "purchase",
            quantity: sp.stockQty,
            unitCostCents: sp.costCents > 0 ? sp.costCents : undefined,
            reason: "Opening stock (seed)",
            createdByStaffId: staffId,
          });
        }
      }
    }
    return { inserted, patched, categories: catIdByName.size };
  },
});

// Patch imageStorageId onto every product in a category.
export const applyCategoryImage = internalMutation({
  args: { categoryName: v.string(), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const cat = await ctx.db
      .query("categories")
      .withIndex("by_name", (q) => q.eq("name", args.categoryName))
      .first();
    if (!cat) return { patched: 0 };
    const products = await ctx.db
      .query("products")
      .withIndex("by_category", (q) => q.eq("categoryId", cat._id))
      .collect();
    for (const p of products) {
      await ctx.db.patch(p._id, { imageStorageId: args.storageId });
    }
    return { patched: products.length };
  },
});

// Fetches one representative image per category from Wikimedia Commons
// (Special:FilePath resolves the real file) and stores it in Convex
// storage, then tags every product in that category with it.
const CATEGORY_IMAGES: Record<string, string[]> = {
  Spirits: [
    "Bourbon.jpg",
    "Whisky_glass.jpg",
    "Whisky_bottle.png",
    "Scotch.jpg",
    "Brandy_bottle.jpg",
  ],
  Beer: [
    "Beer_bottles.jpg",
    "Pilsner_Urquell.jpg",
    "Lager.jpg",
    "Cerveza.jpg",
  ],
  Beverage: [
    "Soft_drink_bottles.jpg",
    "Coca-Cola_bottle.jpg",
    "Water_bottle.jpg",
    "Juice_box.jpg",
  ],
  Wine: ["Red_wine.jpg", "Wine_bottles.jpg", "Wine_glass.jpg"],
  Shisha: ["Hookah.jpg", "Shisha.jpg", "Waterpipe.jpg", "Narghile.jpg"],
  Food: ["Maize.jpg", "Ugali.jpg", "Staple_food.jpg"],
  Other: [],
};

export const seedCatalogWithImages = internalAction({
  args: {},
  handler: async (ctx): Promise<Record<string, unknown>> => {
    const result = await ctx.runMutation(internal.seed.seedCatalog, {});
    const imageResults: Record<string, string> = {};
    for (const [category, candidates] of Object.entries(CATEGORY_IMAGES)) {
      if (candidates.length === 0) continue;
      let stored = false;
      for (const file of candidates) {
        try {
          const url = `https://commons.wikimedia.org/wiki/Special:FilePath/${file}?width=400`;
          const res = await fetch(url);
          if (!res.ok) continue;
          const type = res.headers.get("content-type") || "";
          if (!type.startsWith("image/")) continue;
          const blob = await res.blob();
          const storageId = await ctx.storage.store(blob);
          await ctx.runMutation(internal.seed.applyCategoryImage, {
            categoryName: category,
            storageId,
          });
          imageResults[category] = "ok";
          stored = true;
          break;
        } catch {
          // try next candidate
        }
      }
      if (!stored) imageResults[category] = "no-image";
    }
    return { ...result, images: imageResults };
  },
});
