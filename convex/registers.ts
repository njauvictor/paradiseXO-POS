import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireRole, resolveActor } from "./lib";
import type { Role } from "./lib";
import { logAudit } from "./audit";

const REGISTER_ROLES: Role[] = [
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

// Who may be rostered on each station for the day. Senior roles can cover
// either side; dedicated POS roles stay on their own station.
const COUNTER_STAFF_ROLES: Role[] = [
  "counter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];
const WAITER_STAFF_ROLES: Role[] = [
  "waiter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

async function getOpenRegister(ctx: MutationCtx | QueryCtx) {
  return await ctx.db
    .query("registers")
    .withIndex("by_status", (q) => q.eq("status", "open"))
    .first();
}

function staffNames(
  staff: Map<Id<"staffAccounts">, Doc<"staffAccounts">>,
  ids: Id<"staffAccounts">[],
): string[] {
  return ids.map((id) => {
    const s = staff.get(id);
    return s?.displayName ?? s?.username ?? "?";
  });
}

// ---------------------------------------------------------------------------
// Mutations
// ---------------------------------------------------------------------------

// Open the store-day register: pick the date, roster who manned counter and
// waiter, and declare the opening cash float. Only one register may be open.
export const openRegister = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    businessDate: v.optional(v.string()), // YYYY-MM-DD, defaults to today
    counterStaffIds: v.array(v.id("staffAccounts")),
    waiterStaffIds: v.array(v.id("staffAccounts")),
    openingFloatCents: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  returns: v.id("registers"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, REGISTER_ROLES);

    const open = await getOpenRegister(ctx);
    if (open !== null) {
      throw new ConvexError(
        `A register is already open for ${open.businessDate} — close it first`,
      );
    }

    const businessDate =
      args.businessDate ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
      throw new ConvexError("Register date must be YYYY-MM-DD");
    }
    if (
      args.openingFloatCents !== undefined &&
      (!Number.isInteger(args.openingFloatCents) || args.openingFloatCents < 0)
    ) {
      throw new ConvexError("Opening float must be a non-negative amount");
    }
    if (args.counterStaffIds.length + args.waiterStaffIds.length === 0) {
      throw new ConvexError("Assign at least one staff member to the register");
    }
    if (args.counterStaffIds.length + args.waiterStaffIds.length > 60) {
      throw new ConvexError("Too many staff assigned");
    }

    // Validate every assignee exists, is active, and fits the station bucket.
    const seen = new Set<string>();
    const checkBucket = async (
      ids: Id<"staffAccounts">[],
      allowed: Role[],
      bucket: string,
    ) => {
      for (const id of ids) {
        if (seen.has(String(id))) {
          throw new ConvexError("A staff member can't be on both stations");
        }
        seen.add(String(id));
        const s = await ctx.db.get("staffAccounts", id);
        if (s === null || s.status === "disabled") {
          throw new ConvexError(`Unknown or inactive staff on ${bucket}`);
        }
        if (!allowed.includes(s.role)) {
          throw new ConvexError(
            `${s.displayName} (${s.role}) can't be assigned to ${bucket}`,
          );
        }
      }
    };
    await checkBucket(args.counterStaffIds, COUNTER_STAFF_ROLES, "counter");
    await checkBucket(args.waiterStaffIds, WAITER_STAFF_ROLES, "waiter");

    const registerId = await ctx.db.insert("registers", {
      businessDate,
      status: "open",
      openedByStaffId: actor.staff._id,
      openedAt: Date.now(),
      counterStaffIds: args.counterStaffIds,
      waiterStaffIds: args.waiterStaffIds,
      openingFloatCents: args.openingFloatCents ?? 0,
      note: args.note,
    });
    await logAudit(ctx, actor, {
      action: "register.opened",
      category: "system",
      summary: `Register opened for ${businessDate} — ${args.counterStaffIds.length} counter, ${args.waiterStaffIds.length} waiter · float KES ${((args.openingFloatCents ?? 0) / 100).toFixed(2)}`,
      resourceType: "registers",
      resourceId: registerId,
    });
    return registerId;
  },
});

// Re-roster an open register (staff call-outs, shift swaps).
export const updateRegisterStaff = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    registerId: v.id("registers"),
    counterStaffIds: v.array(v.id("staffAccounts")),
    waiterStaffIds: v.array(v.id("staffAccounts")),
    note: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, REGISTER_ROLES);
    const register = await ctx.db.get("registers", args.registerId);
    if (register === null) throw new ConvexError("Register not found");
    if (register.status !== "open") {
      throw new ConvexError("Only an open register can be re-rostered");
    }
    if (args.counterStaffIds.length + args.waiterStaffIds.length === 0) {
      throw new ConvexError("Assign at least one staff member");
    }
    const seen = new Set<string>();
    for (const id of [...args.counterStaffIds, ...args.waiterStaffIds]) {
      if (seen.has(String(id))) {
        throw new ConvexError("A staff member can't be on both stations");
      }
      seen.add(String(id));
      const s = await ctx.db.get("staffAccounts", id);
      if (s === null || s.status === "disabled") {
        throw new ConvexError("Unknown or inactive staff assigned");
      }
    }
    await ctx.db.patch("registers", args.registerId, {
      counterStaffIds: args.counterStaffIds,
      waiterStaffIds: args.waiterStaffIds,
      note: args.note ?? register.note,
    });
    return null;
  },
});

// Close the register: snapshot the day's money + stock totals and reconcile
// the physical cash count against float + cash collected.
export const closeRegister = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    registerId: v.id("registers"),
    countedCents: v.number(),
    note: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, REGISTER_ROLES);
    const register = await ctx.db.get("registers", args.registerId);
    if (register === null) throw new ConvexError("Register not found");
    if (register.status !== "open") {
      throw new ConvexError("This register is already closed");
    }
    if (!Number.isInteger(args.countedCents) || args.countedCents < 0) {
      throw new ConvexError("Counted cash must be a non-negative amount");
    }

    const startMs = register.openedAt;
    const endMs = Date.now();

    // ---- Money collected inside the window -------------------------------
    const payments = await ctx.db.query("payments").collect();
    let revenueCents = 0;
    const sales = await ctx.db.query("sales").collect();
    for (const s of sales) {
      if (s._creationTime >= startMs && s._creationTime < endMs && s.status === "completed") {
        revenueCents += s.totalCents;
      }
    }
    let collectedCents = 0;
    let cashCents = 0;
    let cardCents = 0;
    let mobileCents = 0;
    let otherCents = 0;
    let tipsCents = 0;
    let pendingCount = 0;
    let pendingCents = 0;
    let cashIn = 0;
    for (const p of payments) {
      if (p._creationTime < startMs || p._creationTime >= endMs) continue;
      if (p.status === "completed") {
        collectedCents += p.amountCents;
        tipsCents += p.tipCents ?? 0;
        if (p.method === "cash") {
          cashCents += p.amountCents;
          cashIn += p.amountCents + (p.tipCents ?? 0);
        } else if (p.method === "card") cardCents += p.amountCents;
        else if (p.method === "mobile") mobileCents += p.amountCents;
        else otherCents += p.amountCents;
      } else if (p.status === "pending") {
        pendingCount++;
        pendingCents += p.amountCents;
      } else if (p.status === "refunded" && p.method === "cash") {
        cashIn -= p.amountCents;
      }
    }

    // ---- Stock units moved inside the window ------------------------------
    const movements = await ctx.db.query("stockMovements").collect();
    let unitsSold = 0;
    let unitsReceived = 0;
    let unitsWasted = 0;
    for (const m of movements) {
      if (m._creationTime < startMs || m._creationTime >= endMs) continue;
      if (m.type === "sale") unitsSold += -m.quantity;
      else if (m.type === "purchase") unitsReceived += m.quantity;
      else if (m.type === "waste") unitsWasted += -m.quantity;
    }

    const expected =
      (register.openingFloatCents ?? 0) + cashIn;
    const variance = args.countedCents - expected;

    await ctx.db.patch("registers", args.registerId, {
      status: "closed",
      closedByStaffId: actor.staff._id,
      closedAt: endMs,
      closingCountedCents: args.countedCents,
      expectedCashCents: expected,
      varianceCents: variance,
      note: args.note ?? register.note,
      revenueCents,
      collectedCents,
      cashCents,
      cardCents,
      mobileCents,
      otherCents,
      tipsCents,
      pendingCount,
      pendingCents,
      unitsSold,
      unitsReceived,
      unitsWasted,
    });
    await logAudit(ctx, actor, {
      action: "register.closed",
      category: "system",
      summary: `Register closed for ${register.businessDate} — revenue KES ${(revenueCents / 100).toFixed(2)}, collected KES ${(collectedCents / 100).toFixed(2)}, expected cash KES ${(expected / 100).toFixed(2)}, counted KES ${(args.countedCents / 100).toFixed(2)}, variance KES ${(variance / 100).toFixed(2)}`,
      resourceType: "registers",
      resourceId: args.registerId,
      metadata: { expectedCashCents: expected, countedCents: args.countedCents, varianceCents: variance },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const registerView = v.object({
  _id: v.id("registers"),
  businessDate: v.string(),
  status: v.string(),
  openedByStaffId: v.id("staffAccounts"),
  openedByName: v.string(),
  openedAt: v.number(),
  closedByStaffId: v.optional(v.id("staffAccounts")),
  closedByName: v.optional(v.string()),
  closedAt: v.optional(v.number()),
  counterStaffIds: v.array(v.id("staffAccounts")),
  counterNames: v.array(v.string()),
  waiterStaffIds: v.array(v.id("staffAccounts")),
  waiterNames: v.array(v.string()),
  openingFloatCents: v.optional(v.number()),
  closingCountedCents: v.optional(v.number()),
  expectedCashCents: v.optional(v.number()),
  varianceCents: v.optional(v.number()),
  note: v.optional(v.string()),
  revenueCents: v.optional(v.number()),
  collectedCents: v.optional(v.number()),
  cashCents: v.optional(v.number()),
  cardCents: v.optional(v.number()),
  mobileCents: v.optional(v.number()),
  otherCents: v.optional(v.number()),
  tipsCents: v.optional(v.number()),
  pendingCount: v.optional(v.number()),
  pendingCents: v.optional(v.number()),
  unitsSold: v.optional(v.number()),
  unitsReceived: v.optional(v.number()),
  unitsWasted: v.optional(v.number()),
  _creationTime: v.number(),
});

function registerViewOf(
  r: Doc<"registers">,
  staff: Map<Id<"staffAccounts">, Doc<"staffAccounts">>,
) {
  const openedBy = staff.get(r.openedByStaffId);
  const closedBy =
    r.closedByStaffId !== undefined ? staff.get(r.closedByStaffId) : undefined;
  return {
    _id: r._id,
    _creationTime: r._creationTime,
    businessDate: r.businessDate,
    status: r.status,
    openedByStaffId: r.openedByStaffId,
    openedByName: openedBy?.displayName ?? openedBy?.username ?? "?",
    openedAt: r.openedAt,
    closedByStaffId: r.closedByStaffId,
    closedByName:
      closedBy?.displayName ?? closedBy?.username ?? undefined,
    closedAt: r.closedAt,
    counterStaffIds: r.counterStaffIds,
    counterNames: staffNames(staff, r.counterStaffIds),
    waiterStaffIds: r.waiterStaffIds,
    waiterNames: staffNames(staff, r.waiterStaffIds),
    openingFloatCents: r.openingFloatCents,
    closingCountedCents: r.closingCountedCents,
    expectedCashCents: r.expectedCashCents,
    varianceCents: r.varianceCents,
    note: r.note,
    revenueCents: r.revenueCents,
    collectedCents: r.collectedCents,
    cashCents: r.cashCents,
    cardCents: r.cardCents,
    mobileCents: r.mobileCents,
    otherCents: r.otherCents,
    tipsCents: r.tipsCents,
    pendingCount: r.pendingCount,
    pendingCents: r.pendingCents,
    unitsSold: r.unitsSold,
    unitsReceived: r.unitsReceived,
    unitsWasted: r.unitsWasted,
  };
}

export const listRegisters = query({
  args: { sessionToken: v.optional(v.string()), limit: v.optional(v.number()) },
  returns: v.array(registerView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, REGISTER_ROLES);
    const limit = Math.min(args.limit ?? 60, 200);
    const registers = await ctx.db.query("registers").order("desc").take(limit);
    const staff = new Map<Id<"staffAccounts">, Doc<"staffAccounts">>();
    const need = new Set<Id<"staffAccounts">>();
    for (const r of registers) {
      need.add(r.openedByStaffId);
      if (r.closedByStaffId) need.add(r.closedByStaffId);
      for (const id of [...r.counterStaffIds, ...r.waiterStaffIds]) need.add(id);
    }
    for (const id of need) {
      const s = await ctx.db.get("staffAccounts", id);
      if (s !== null) staff.set(id, s);
    }
    return registers.map((r) => registerViewOf(r, staff));
  },
});

// The currently open register, if any — powers the admin banner/POS checks.
export const currentRegister = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.union(v.null(), registerView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, REGISTER_ROLES);
    const register = await getOpenRegister(ctx);
    if (register === null) return null;
    const staff = new Map<Id<"staffAccounts">, Doc<"staffAccounts">>();
    const need = new Set<Id<"staffAccounts">>([
      register.openedByStaffId,
      ...register.counterStaffIds,
      ...register.waiterStaffIds,
    ]);
    for (const id of need) {
      const s = await ctx.db.get("staffAccounts", id);
      if (s !== null) staff.set(id, s);
    }
    return registerViewOf(register, staff);
  },
});
