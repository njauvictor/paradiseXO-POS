const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "src", "routes", "admin");

// file -> { queries: [thunk strings], extraImports: [lines] }
const PLAN = {
  "sales.tsx": {
    queries: [`() => convex.query(api.sales.listSales, { limit: 300 })`],
  },
  "products.tsx": {
    queries: [
      `() => convex.query(api.catalog.listProducts, { includeInactive: true })`,
      `() => convex.query(api.catalog.listCategories, { includeInactive: true })`,
    ],
  },
  "customers.tsx": {
    queries: [`() => convex.query(api.ops.listCustomers, { includeInactive: true })`],
  },
  "suppliers.tsx": {
    queries: [`() => convex.query(api.purchases.listSuppliers, { includeInactive: true })`],
  },
  "tables.tsx": {
    queries: [
      `() => convex.query(api.tables.listTables, {})`,
      `() => convex.query(api.sections.listSections, { includeInactive: true })`,
    ],
  },
  "users.tsx": {
    queries: [`() => convex.query(api.staff.listAccounts, {})`],
  },
  "registers.tsx": {
    queries: [
      `() => convex.query(api.registers.listRegisters, {})`,
      `() => convex.query(api.staff.listAccounts, {})`,
    ],
  },
  "shifts.tsx": {
    queries: [
      `() => convex.query(api.shifts.listShifts, { limit: 1000 })`,
      `() => convex.query(api.staff.listAccounts, {})`,
    ],
  },
  "expenses.tsx": {
    queries: [
      `() => convex.query(api.ops.listExpenses, { limit: 300 })`,
      `() => convex.query(api.ops.listExpenseCategories, {})`,
    ],
  },
  "documents.tsx": {
    queries: [`() => convex.query(api.ops.listDocuments, { limit: 300 })`],
  },
  "receipts.tsx": {
    queries: [`() => convex.query(api.ops.listReceipts, { limit: 300 })`],
  },
  "mpesa.tsx": {
    queries: [
      `() => convex.query(api.mpesa.listMpesaTransactions, { limit: 400 })`,
      `() => convex.query(api.bills.listOpenBills, {})`,
    ],
  },
  "purchases.tsx": {
    queries: [
      `() => convex.query(api.purchases.listPurchases, { limit: 300 })`,
      `() => convex.query(api.purchases.listSuppliers, {})`,
      `() => convex.query(api.catalog.listProducts, { includeInactive: false })`,
    ],
  },
  "stock.tsx": {
    queries: [
      `() => convex.query(api.stock.listStock, {})`,
      `() => convex.query(api.purchases.listPurchases, { limit: 200 })`,
      `() => convex.query(api.stock.stockMovements, { limit: 300 })`,
      `() => convex.query(api.stock.listStockCounts, { limit: 300 })`,
      `() => convex.query(api.catalog.listProducts, { includeInactive: false })`,
    ],
  },
  "bills.tsx": {
    queries: [
      `() => { const b = dateHourBounds(DEFAULT_DATE_HOUR); return convex.query(api.bills.listAllBills, { limit: hasDateHourFilter(DEFAULT_DATE_HOUR) ? 1000 : 500, createdAfter: b.after, createdBefore: b.before }) }`,
      `() => convex.query(api.staff.listAccounts, {})`,
      `() => convex.query(api.tables.listTables, {})`,
      `() => convex.query(api.sections.listSections, {})`,
    ],
    extraImports: [
      `import { convex } from "#/lib/convexClient"`,
      `import { prefetchQueries } from "#/lib/prefetch"`,
    ],
  },
  "orders.tsx": {
    queries: [
      `() => { const b = dateHourBounds(DEFAULT_DATE_HOUR); return convex.query(api.orders.listOrders, { limit: hasDateHourFilter(DEFAULT_DATE_HOUR) ? 1000 : 300, createdAfter: b.after, createdBefore: b.before }) }`,
      `() => convex.query(api.staff.listAccounts, {})`,
      `() => convex.query(api.tables.listTables, {})`,
      `() => convex.query(api.sections.listSections, {})`,
      `() => convex.query(api.catalog.listProducts, { includeInactive: false })`,
    ],
    extraImports: [
      `import { convex } from "#/lib/convexClient"`,
      `import { prefetchQueries } from "#/lib/prefetch"`,
      `import { DEFAULT_DATE_HOUR, dateHourBounds, hasDateHourFilter } from "#/components/pos/DateHourFilter"`,
    ],
  },
  "accounting.tsx": {
    queries: [
      `() => { const b = dateHourBounds(DEFAULT_DATE_HOUR); return convex.query(api.accounting.accountingReport, { from: b.after, to: b.before }) }`,
    ],
    extraImports: [
      `import { convex } from "#/lib/convexClient"`,
      `import { prefetchQueries } from "#/lib/prefetch"`,
      `import { DEFAULT_DATE_HOUR, dateHourBounds } from "#/components/pos/DateHourFilter"`,
    ],
  },
  "auditlogs.tsx": {
    queries: [
      `() => convex.query(api.audit.listAuditActions, {})`,
      `() => { const b = dateHourBounds(DEFAULT_DATE_HOUR); return convex.query(api.audit.listAuditLogs, { from: b.after, to: b.before, limit: 1000 }) }`,
    ],
    extraImports: [
      `import { convex } from "#/lib/convexClient"`,
      `import { prefetchQueries } from "#/lib/prefetch"`,
      `import { DEFAULT_DATE_HOUR, dateHourBounds } from "#/components/pos/DateHourFilter"`,
    ],
  },
  "index.tsx": {
    queries: [`() => convex.query(api.admin.dashboard, {})`],
  },
};

const SUB = path.join(ROOT, "allowed-devices", "index.tsx");
PLAN_SUB = {
  queries: [
    `() => convex.query(api.devices.listDevices, {})`,
    `() => convex.query(api.devices.listAssignableStaff, {})`,
  ],
};

function patch(file, plan) {
  let src = fs.readFileSync(file, "utf8");
  if (src.includes("prefetchQueries")) {
    console.log("SKIP (already)", file);
    return;
  }
  // 1. imports — insert after the createFileRoute import line
  const importBlock = [
    `import { convex } from "#/lib/convexClient"`,
    `import { prefetchQueries } from "#/lib/prefetch"`,
    ...(plan.extraImports ?? []).filter(
      (l) => !l.includes("convexClient") && !l.includes("prefetch"),
    ),
  ].join("\n");
  const routeImportRe = /import \{ createFileRoute \} from ["'][^"']+["']\r?\n/;
  if (!routeImportRe.test(src)) {
    console.log("NO ROUTE IMPORT", file);
    return;
  }
  src = src.replace(routeImportRe, (m) => m + importBlock + "\n");

  // 2. loader — insert right after `createFileRoute("...")({`
  const loaderLines = [
    "  loader: () =>",
    "    prefetchQueries([",
    ...plan.queries.map((q) => `      ${q},`),
    "    ]),",
  ].join("\n");
  const routeRe = /(createFileRoute\([^)]*\)\(\{\r?\n)/;
  if (!routeRe.test(src)) {
    console.log("NO ROUTE CALL", file);
    return;
  }
  src = src.replace(routeRe, `$1${loaderLines}\n`);
  fs.writeFileSync(file, src);
  console.log("OK", path.relative(process.cwd(), file));
}

for (const [name, plan] of Object.entries(PLAN)) {
  patch(path.join(ROOT, name), plan);
}
patch(SUB, PLAN_SUB);
