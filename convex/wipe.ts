import { internalMutation } from "./_generated/server";

// One-off dev reset: wipe EVERYTHING except the catalog (categories,
// products). Keeps no users, staff accounts, sessions or transactional
// data — run auth.bootstrapSuperAdmin afterwards to recreate the root
// login. Deletes in batches so large tables don't hit mutation read
// limits.
const TABLES = [
  "users",
  "staffAccounts",
  "passwordResetRequests",
  "posState",
  "numbers",
  "stockLevels",
  "stockMovements",
  "stockCounts",
  "bills",
  "billEvents",
  "orders",
  "sections",
  "tables",
  "orderItems",
  "payments",
  "sales",
  "returnRequests",
  "posSessions",
  "counters",
  "suppliers",
  "purchases",
  "purchaseItems",
  "purchasePayments",
  "shifts",
  "expenseCategories",
  "expenses",
  "customers",
  "invoices",
  "receipts",
  "documents",
  "mpesaTransactions",
] as const;

export const purgeTransactionalData = internalMutation({
  args: {},
  handler: async (ctx) => {
    const deleted: Record<string, number> = {};
    for (const table of TABLES) {
      let count = 0;
      for (;;) {
        const docs = await ctx.db.query(table).take(500);
        if (docs.length === 0) break;
        for (const doc of docs) {
          await ctx.db.delete(doc._id);
        }
        count += docs.length;
      }
      deleted[table] = count;
    }
    return deleted;
  },
});

// ---------------------------------------------------------------------------
// Full production reset: wipes EVERY app table except `users` and
// `staffAccounts` (logins/PINs survive — the super admin stays). Includes the
// catalog, so run seed.seedCatalog (or seed.seedCatalogWithImages) afterwards.
//
//   npx convex run wipe:purgeAllExceptStaff          (dev)
//   npx convex run --prod wipe:purgeAllExceptStaff   (prod)
// ---------------------------------------------------------------------------
const ALL_TABLES_EXCEPT_AUTH = [
  "passwordResetRequests",
  "posState",
  "numbers",
  "categories",
  "products",
  "stockLevels",
  "stockMovements",
  "stockCounts",
  "bills",
  "billEvents",
  "orders",
  "sections",
  "tables",
  "orderItems",
  "payments",
  "sales",
  "returnRequests",
  "posSessions",
  "counters",
  "suppliers",
  "purchases",
  "purchaseItems",
  "purchasePayments",
  "shifts",
  "registers",
  "expenseCategories",
  "expenses",
  "customers",
  "invoices",
  "receipts",
  "documents",
  "mpesaTransactions",
] as const;

export const purgeAllExceptStaff = internalMutation({
  args: {},
  handler: async (ctx) => {
    const deleted: Record<string, number> = {};
    for (const table of ALL_TABLES_EXCEPT_AUTH) {
      let count = 0;
      for (;;) {
        const docs = await ctx.db.query(table).take(500);
        if (docs.length === 0) break;
        for (const doc of docs) {
          await ctx.db.delete(doc._id);
        }
        count += docs.length;
      }
      deleted[table] = count;
    }
    return deleted;
  },
});
