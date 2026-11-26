import { v } from "convex/values";
import { query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { requireRole, resolveActor } from "./lib";
import type { Role } from "./lib";

// Finance-facing roles that may view the accounting report.
const ACCOUNTING_ROLES: Role[] = [
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

// Scan caps — Convex queries can't range-scan on _creationTime, so we take a
// bounded window and flag truncation rather than silently under-reporting.
const SCAN_LIMIT = 20000;

// Day buckets use restaurant-local time (EAT, UTC+3) so "today" matches what
// staff see on the floor.
const dayFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Nairobi",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dayKey = (ts: number) => dayFmt.format(new Date(ts));

type DayBucket = {
  date: string;
  salesCount: number;
  billedCents: number;
  returnedCents: number;
  collectedCents: number;
  tipsCents: number;
  cogsCents: number;
  expensesCents: number;
  writeOffCents: number;
};

const newBucket = (date: string): DayBucket => ({
  date,
  salesCount: 0,
  billedCents: 0,
  returnedCents: 0,
  collectedCents: 0,
  tipsCents: 0,
  cogsCents: 0,
  expensesCents: 0,
  writeOffCents: 0,
});

// Full P&L + collections report for a date range. Revenue is billed sales
// (voided sales excluded) net of returns; COGS comes from stock movements so
// it reflects the cost at time of sale; net profit deducts expenses and
// stock write-offs (waste + supplier returns).
export const accountingReport = query({
  args: {
    sessionToken: v.optional(v.string()),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ACCOUNTING_ROLES);

    const from = args.from ?? 0;
    const to = args.to ?? Number.MAX_SAFE_INTEGER;
    const inRange = (ts: number) => ts >= from && ts < to;

    const [sales, payments, movements, expenses] = await Promise.all([
      ctx.db.query("sales").order("desc").take(SCAN_LIMIT),
      ctx.db.query("payments").order("desc").take(SCAN_LIMIT),
      ctx.db.query("stockMovements").order("desc").take(SCAN_LIMIT),
      ctx.db.query("expenses").order("desc").take(SCAN_LIMIT),
    ]);
    const truncated =
      sales.length >= SCAN_LIMIT ||
      payments.length >= SCAN_LIMIT ||
      movements.length >= SCAN_LIMIT ||
      expenses.length >= SCAN_LIMIT;

    const days = new Map<string, DayBucket>();
    const bucket = (ts: number) => {
      const key = dayKey(ts);
      let b = days.get(key);
      if (b === undefined) {
        b = newBucket(key);
        days.set(key, b);
      }
      return b;
    };

    // ---- Sales ------------------------------------------------------------
    let billedCents = 0;
    let returnedCents = 0;
    let salesCount = 0;
    const paidCents = { paid: 0, partial: 0, unpaid: 0 };
    const paidCount = { paid: 0, partial: 0, unpaid: 0 };
    for (const s of sales) {
      if (!inRange(s._creationTime) || s.status === "voided") continue;
      billedCents += s.totalCents;
      returnedCents += s.returnedCents ?? 0;
      salesCount++;
      const b = bucket(s._creationTime);
      b.salesCount++;
      b.billedCents += s.totalCents;
      b.returnedCents += s.returnedCents ?? 0;
      if (s.paymentStatus === "paid") {
        paidCents.paid += s.totalCents;
        paidCount.paid++;
      } else if (s.paymentStatus === "partially_paid") {
        paidCents.partial += s.totalCents;
        paidCount.partial++;
      } else {
        paidCents.unpaid += s.totalCents;
        paidCount.unpaid++;
      }
    }
    const netRevenueCents = billedCents - returnedCents;

    // ---- Payments (money actually collected) -------------------------------
    let collectedCents = 0;
    let tipsCents = 0;
    const byMethod = new Map<string, { amountCents: number; count: number }>();
    for (const p of payments) {
      if (!inRange(p._creationTime)) continue;
      // Pending payments aren't collected money; refunded rows are negative
      // ledger entries so including them nets refunds out correctly.
      if (p.status === "pending") continue;
      const tip = p.tipCents ?? 0;
      collectedCents += p.amountCents + tip;
      tipsCents += tip;
      const b = bucket(p._creationTime);
      b.collectedCents += p.amountCents;
      b.tipsCents += tip;
      const m = byMethod.get(p.method) ?? { amountCents: 0, count: 0 };
      m.amountCents += p.amountCents;
      m.count++;
      byMethod.set(p.method, m);
    }

    // ---- Stock movements → COGS + write-offs --------------------------------
    // "sale" movements are negative qty at cost; "return" movements put goods
    // back, reducing net COGS. Products without a snapshotted cost fall back
    // to the product's current costCents.
    const productCostCache = new Map<string, number | undefined>();
    const costOf = async (productId: Id<"products">, snap: number | undefined) => {
      if (snap !== undefined) return snap;
      if (!productCostCache.has(productId)) {
        const product = await ctx.db.get("products", productId);
        productCostCache.set(productId, product?.costCents);
      }
      return productCostCache.get(productId) ?? 0;
    };

    let cogsCents = 0;
    let writeOffCents = 0;
    for (const m of movements) {
      if (!inRange(m._creationTime)) continue;
      const unitCost = await costOf(m.productId, m.unitCostCents);
      const value = Math.abs(m.quantity) * unitCost;
      if (m.type === "sale") {
        cogsCents += value; // quantity is negative → cost of goods sold
        bucket(m._creationTime).cogsCents += value;
      } else if (m.type === "return") {
        cogsCents -= value; // goods came back — not a sale after all
        bucket(m._creationTime).cogsCents -= value;
      } else if (m.type === "waste" || m.type === "supplier_return") {
        writeOffCents += value;
        bucket(m._creationTime).writeOffCents += value;
      }
    }

    // ---- Expenses -----------------------------------------------------------
    let expensesCents = 0;
    for (const e of expenses) {
      if (!inRange(e._creationTime)) continue;
      expensesCents += e.amountCents;
      bucket(e._creationTime).expensesCents += e.amountCents;
    }

    // Cash tips are pure income — no COGS — so they lift both profit lines.
    // Drink tips already flow through billed → netRevenue, never double-counted.
    const grossProfitCents = netRevenueCents + tipsCents - cogsCents;
    const netProfitCents = grossProfitCents - expensesCents - writeOffCents;
    // Outstanding is what bills still owe — cash tips were never billed.
    const outstandingCents = Math.max(
      0,
      netRevenueCents - (collectedCents - tipsCents),
    );

    const daily = [...days.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        ...d,
        netRevenueCents: d.billedCents - d.returnedCents,
        grossProfitCents:
          d.billedCents - d.returnedCents + d.tipsCents - d.cogsCents,
        netProfitCents:
          d.billedCents -
          d.returnedCents +
          d.tipsCents -
          d.cogsCents -
          d.expensesCents -
          d.writeOffCents,
      }));

    return {
      truncated,
      totals: {
        salesCount,
        billedCents,
        returnedCents,
        netRevenueCents,
        collectedCents,
        tipsCents,
        outstandingCents,
        cogsCents,
        grossProfitCents,
        expensesCents,
        writeOffCents,
        netProfitCents,
        paid: paidCents,
        paidCount,
      },
      byMethod: [...byMethod.entries()].map(([method, v]) => ({
        method,
        amountCents: v.amountCents,
        count: v.count,
      })),
      daily,
    };
  },
});
