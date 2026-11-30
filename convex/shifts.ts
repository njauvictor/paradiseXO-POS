import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  getOpenShift,
  getScheduledShift,
  requireRole,
  resolveActor

} from "./lib";
import type { Doc } from "./_generated/dataModel";
import type {Role} from "./lib";
import { logAudit } from "./audit";

const SHIFT_ROLES: Role[] = [
  "waiter",
  "counter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

const shiftView = v.object({
  _id: v.id("shifts"),
  staffId: v.id("staffAccounts"),
  station: v.string(),
  status: v.string(),
  shiftDate: v.optional(v.string()),
  startTime: v.optional(v.string()),
  endTime: v.optional(v.string()),
  startedAt: v.optional(v.number()),
  endedAt: v.optional(v.number()),
  openingFloatCents: v.optional(v.number()),
  closingCountedCents: v.optional(v.number()),
  expectedCashCents: v.optional(v.number()),
  varianceCents: v.optional(v.number()),
  notes: v.optional(v.string()),
  _creationTime: v.number(),
});

function shiftDocView(s: Doc<"shifts">) {
  return {
    _id: s._id,
    _creationTime: s._creationTime,
    staffId: s.staffId,
    station: s.station,
    status: s.status,
    shiftDate: s.shiftDate,
    startTime: s.startTime,
    endTime: s.endTime,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    openingFloatCents: s.openingFloatCents,
    closingCountedCents: s.closingCountedCents,
    expectedCashCents: s.expectedCashCents,
    varianceCents: s.varianceCents,
    notes: s.notes,
  };
}

// Open a shift for the current staff member (PIN session or auth user).
export const openShift = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    openingFloatCents: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  returns: v.id("shifts"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, SHIFT_ROLES);
    const existing = await getOpenShift(ctx, actor.staff._id);
    if (existing !== null) {
      throw new ConvexError("You already have an open shift — close it first");
    }
    if (
      args.openingFloatCents !== undefined &&
      (!Number.isInteger(args.openingFloatCents) || args.openingFloatCents < 0)
    ) {
      throw new ConvexError("Opening float must be a non-negative amount");
    }
    // If the admin rostered a shift for this staff member, starting work
    // activates that assignment instead of creating a new record.
    const scheduled = await getScheduledShift(ctx, actor.staff._id);
    if (scheduled !== null) {
      await ctx.db.patch("shifts", scheduled._id, {
        status: "open",
        startedAt: Date.now(),
        openingFloatCents: args.openingFloatCents ?? scheduled.openingFloatCents ?? 0,
        notes: args.notes ?? scheduled.notes,
      });
      await logAudit(ctx, actor, {
        action: "shift.opened",
        category: "system",
        summary: `${actor.staff.displayName || actor.staff.username} opened shift (${actor.staff.role}) — float KES ${((args.openingFloatCents ?? scheduled.openingFloatCents ?? 0) / 100).toFixed(2)}`,
        resourceType: "shifts",
        resourceId: scheduled._id,
      });
      return scheduled._id;
    }
    const shiftId = await ctx.db.insert("shifts", {
      staffId: actor.staff._id,
      station: actor.staff.role,
      status: "open",
      startedAt: Date.now(),
      openingFloatCents: args.openingFloatCents ?? 0,
      notes: args.notes,
    });
    await logAudit(ctx, actor, {
      action: "shift.opened",
      category: "system",
      summary: `${actor.staff.displayName || actor.staff.username} opened shift (${actor.staff.role}) — float KES ${((args.openingFloatCents ?? 0) / 100).toFixed(2)}`,
      resourceType: "shifts",
      resourceId: shiftId,
    });
    return shiftId;
  },
});

// Admin/supervisor rosters staff onto shift dates (single day or a whole
// week). Each staff member gets a "scheduled" shift per date that they must
// start themselves — attendance start/end is then recorded on the record.
export const createShiftAssignment = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    staffIds: v.array(v.id("staffAccounts")),
    dates: v.array(v.string()), // YYYY-MM-DD roster dates
    startTime: v.optional(v.string()), // HH:MM
    endTime: v.optional(v.string()), // HH:MM
    openingFloatCents: v.optional(v.number()),
    notes: v.optional(v.string()),
  },
  returns: v.object({
    created: v.number(),
    skipped: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "supervisor",
      "manager",
      "accountant",
      "admin",
      "super-admin",
    ]);
    if (args.staffIds.length === 0) {
      throw new ConvexError("Select at least one staff member");
    }
    if (args.staffIds.length > 100) {
      throw new ConvexError("Too many staff members selected");
    }
    if (args.dates.length === 0) {
      throw new ConvexError("Select at least one date");
    }
    if (args.dates.length > 31) {
      throw new ConvexError("Too many dates selected (max 31)");
    }
    for (const d of args.dates) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        throw new ConvexError("Shift dates must be YYYY-MM-DD");
      }
    }
    const dates = [...new Set(args.dates)].sort();
    for (const t of [args.startTime, args.endTime]) {
      if (t !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) {
        throw new ConvexError("Shift times must be HH:MM (24h)");
      }
    }
    if (
      args.openingFloatCents !== undefined &&
      (!Number.isInteger(args.openingFloatCents) || args.openingFloatCents < 0)
    ) {
      throw new ConvexError("Opening float must be a non-negative amount");
    }

    const today = new Date().toISOString().slice(0, 10);
    let created = 0;
    const skipped = new Set<string>();

    for (const staffId of args.staffIds) {
      const staff = await ctx.db.get("staffAccounts", staffId);
      if (staff === null || staff.status === "disabled") {
        skipped.add("inactive/unknown staff");
        continue;
      }
      const recent = await ctx.db
        .query("shifts")
        .withIndex("by_staff", (q) => q.eq("staffId", staffId))
        .order("desc")
        .take(60);
      const workingNow = recent.some((s) => s.status === "open");

      for (const date of dates) {
        const conflict = recent.some(
          (s) =>
            (s.status === "scheduled" || s.status === "open") &&
            s.shiftDate === date,
        );
        // Can't roster today/past while they're already on shift.
        const onShiftConflict = workingNow && date <= today;
        if (conflict || onShiftConflict) {
          skipped.add(staff.displayName);
          continue;
        }
        await ctx.db.insert("shifts", {
          staffId,
          station: staff.role,
          status: "scheduled",
          shiftDate: date,
          startTime: args.startTime,
          endTime: args.endTime,
          assignedByStaffId: actor.staff._id,
          openingFloatCents: args.openingFloatCents ?? 0,
          notes: args.notes,
        });
        created++;
      }
    }

    if (created === 0) {
      throw new ConvexError(
        `No shifts created — ${[...skipped].join(", ")} already have a shift on those dates`,
      );
    }
    await logAudit(ctx, actor, {
      action: "shift.assigned",
      category: "system",
      summary: `${created} shift${created === 1 ? "" : "s"} scheduled for ${args.staffIds.length} staff × ${dates.length} date${dates.length === 1 ? "" : "s"} (${dates[0]}${dates.length > 1 ? ` – ${dates[dates.length - 1]}` : ""})`,
      metadata: {
        staffIds: args.staffIds,
        dates,
        created,
        skipped: [...skipped],
      },
    });
    return { created, skipped: [...skipped] };
  },
});

// Cancel a scheduled (not yet started) shift assignment.
export const cancelShift = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    shiftId: v.id("shifts"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "supervisor",
      "manager",
      "accountant",
      "admin",
      "super-admin",
    ]);
    const shift = await ctx.db.get("shifts", args.shiftId);
    if (shift === null) throw new ConvexError("Shift not found");
    if (shift.status !== "scheduled") {
      throw new ConvexError("Only scheduled shifts can be cancelled");
    }
    const staff = await ctx.db.get("staffAccounts", shift.staffId);
    await ctx.db.patch("shifts", args.shiftId, { status: "cancelled" });
    await logAudit(ctx, actor, {
      action: "shift.cancelled",
      category: "system",
      severity: "warning",
      summary: `Scheduled shift cancelled — ${staff?.displayName ?? staff?.username ?? "?"} on ${shift.shiftDate}`,
      resourceType: "shifts",
      resourceId: args.shiftId,
      metadata: { staffId: shift.staffId, shiftDate: shift.shiftDate },
    });
    return null;
  },
});

// Close a shift: compute expected cash = float + cash payments taken -
// cash refunds - cash expenses, then record the physical count variance.
export const closeShift = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    countedCents: v.number(),
    notes: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, SHIFT_ROLES);
    const shift = await getOpenShift(ctx, actor.staff._id);
    if (shift === null) {
      throw new ConvexError("No open shift to close");
    }
    if (!Number.isInteger(args.countedCents) || args.countedCents < 0) {
      throw new ConvexError("Counted cash must be a non-negative amount");
    }

    // Cash that flowed through this shift for this staff member.
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_shift", (q) => q.eq("shiftId", shift._id))
      .collect();
    let cashIn = 0;
    for (const p of payments) {
      if (p.receivedByStaffId !== actor.staff._id) continue;
      if (p.method !== "cash") continue;
      // Completed counts in, refunded counts out, pending counts nothing.
      // Cash tips ride on tipCents — they're drawer cash too.
      if (p.status === "completed") cashIn += p.amountCents + (p.tipCents ?? 0);
      else if (p.status === "refunded") cashIn -= p.amountCents;
    }
    const expenses = await ctx.db
      .query("expenses")
      .withIndex("by_shift", (q) => q.eq("shiftId", shift._id))
      .collect();
    let cashOut = 0;
    for (const e of expenses) {
      if (e.spentByStaffId === actor.staff._id) cashOut += e.amountCents;
    }

    const expected =
      (shift.openingFloatCents ?? 0) + cashIn - cashOut;
    await ctx.db.patch("shifts", shift._id, {
      status: "closed",
      endedAt: Date.now(),
      closingCountedCents: args.countedCents,
      expectedCashCents: expected,
      varianceCents: args.countedCents - expected,
      notes: args.notes ?? shift.notes,
    });
    await logAudit(ctx, actor, {
      action: "shift.closed",
      category: "system",
      summary: `Shift closed — expected KES ${(expected / 100).toFixed(2)}, counted KES ${(args.countedCents / 100).toFixed(2)}, variance KES ${((args.countedCents - expected) / 100).toFixed(2)}`,
      resourceType: "shifts",
      resourceId: shift._id,
      metadata: { expectedCashCents: expected, countedCents: args.countedCents, varianceCents: args.countedCents - expected },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const myShift = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.union(v.null(), shiftView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    const open = await getOpenShift(ctx, actor.staff._id);
    if (open !== null) return shiftDocView(open);
    const scheduled = await getScheduledShift(ctx, actor.staff._id);
    return scheduled === null ? null : shiftDocView(scheduled);
  },
});

// The actor's own shift history — powers the POS "my shifts" dropdown.
export const myShifts = query({
  args: { sessionToken: v.optional(v.string()), limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      _id: v.id("shifts"),
      station: v.string(),
      status: v.string(),
      shiftDate: v.optional(v.string()),
      startTime: v.optional(v.string()),
      endTime: v.optional(v.string()),
      startedAt: v.optional(v.number()),
      endedAt: v.optional(v.number()),
      openingFloatCents: v.optional(v.number()),
      closingCountedCents: v.optional(v.number()),
      expectedCashCents: v.optional(v.number()),
      varianceCents: v.optional(v.number()),
      notes: v.optional(v.string()),
      _creationTime: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    const limit = Math.min(args.limit ?? 30, 100);
    const shifts = await ctx.db
      .query("shifts")
      .withIndex("by_staff", (q) => q.eq("staffId", actor.staff._id))
      .order("desc")
      .take(limit);
    return shifts.map((s) => ({
      _id: s._id,
      _creationTime: s._creationTime,
      station: s.station,
      status: s.status,
      shiftDate: s.shiftDate,
      startTime: s.startTime,
      endTime: s.endTime,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      openingFloatCents: s.openingFloatCents,
      closingCountedCents: s.closingCountedCents,
      expectedCashCents: s.expectedCashCents,
      varianceCents: s.varianceCents,
      notes: s.notes,
    }));
  },
});

// Live register for a shift — everything that flowed through it: orders,
// bills, payments by method, sales, expenses, wastage and unresolved items.
// Defaults to the actor's open shift (or most recent closed one).
export const shiftSummary = query({
  args: {
    sessionToken: v.optional(v.string()),
    shiftId: v.optional(v.id("shifts")),
  },
  returns: v.union(
    v.null(),
    v.object({
      shiftId: v.id("shifts"),
      staffName: v.string(),
      station: v.string(),
      status: v.string(),
      startedAt: v.optional(v.number()),
      endedAt: v.optional(v.number()),
      openingFloatCents: v.optional(v.number()),
      orders: v.object({
        total: v.number(),
        valueCents: v.number(),
        open: v.number(),
        sent: v.number(),
        dispatched: v.number(),
        closed: v.number(),
        cancelled: v.number(),
        returnedCents: v.number(),
      }),
      bills: v.object({
        opened: v.number(),
        open: v.number(),
        closed: v.number(),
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
        refundedCents: v.number(),
      }),
      sales: v.object({ count: v.number(), totalCents: v.number() }),
      expenses: v.object({ count: v.number(), totalCents: v.number() }),
      wastage: v.object({ count: v.number(), units: v.number() }),
      expectedCashCents: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    const privileged = [
      "supervisor",
      "manager",
      "accountant",
      "admin",
      "super-admin",
    ].includes(actor.staff.role);

    let shift: Doc<"shifts"> | null = null;
    if (args.shiftId !== undefined) {
      shift = await ctx.db.get("shifts", args.shiftId);
      if (shift === null) return null;
      if (!privileged && shift.staffId !== actor.staff._id) return null;
    } else {
      shift = await getOpenShift(ctx, actor.staff._id);
      if (shift === null) {
        const recent = await ctx.db
          .query("shifts")
          .withIndex("by_staff", (q) => q.eq("staffId", actor.staff._id))
          .order("desc")
          .first();
        shift = recent;
      }
    }
    if (shift === null) return null;
    const sid = shift._id;

    // Orders on this shift.
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_shift", (q) => q.eq("shiftId", sid))
      .collect();
    const orderStats = {
      total: orders.length,
      valueCents: orders.reduce((s, o) => s + o.totalCents, 0),
      open: 0,
      sent: 0,
      dispatched: 0,
      closed: 0,
      cancelled: 0,
      returnedCents: orders.reduce((s, o) => s + (o.returnedCents ?? 0), 0),
    };
    for (const o of orders) {
      if (o.status === "open") orderStats.open++;
      else if (o.status === "sent") orderStats.sent++;
      else if (o.status === "dispatched") orderStats.dispatched++;
      else if (o.status === "closed") orderStats.closed++;
      else if (o.status === "cancelled") orderStats.cancelled++;
    }

    // Bills opened on this shift.
    const bills = await ctx.db
      .query("bills")
      .withIndex("by_shift", (q) => q.eq("shiftId", sid))
      .collect();
    const billStats = {
      opened: bills.length,
      open: bills.filter((b) => b.status === "open").length,
      closed: bills.filter((b) => b.status === "closed").length,
    };

    // Payments stamped with this shift — by method and status.
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_shift", (q) => q.eq("shiftId", sid))
      .collect();
    const payStats = {
      completedCount: 0,
      completedCents: 0,
      pendingCount: 0,
      pendingCents: 0,
      cashCents: 0,
      cardCents: 0,
      mobileCents: 0,
      otherCents: 0,
      tipsCents: 0,
      refundedCents: 0,
    };
    let cashIn = 0;
    for (const p of payments) {
      if (p.status === "completed") {
        payStats.completedCount++;
        payStats.completedCents += p.amountCents;
        payStats.tipsCents += p.tipCents ?? 0;
        if (p.method === "cash") {
          payStats.cashCents += p.amountCents;
          cashIn += p.amountCents + (p.tipCents ?? 0);
        } else if (p.method === "card") payStats.cardCents += p.amountCents;
        else if (p.method === "mobile") payStats.mobileCents += p.amountCents;
        else payStats.otherCents += p.amountCents;
      } else if (p.status === "pending") {
        payStats.pendingCount++;
        payStats.pendingCents += p.amountCents;
      } else if (p.status === "refunded") {
        payStats.refundedCents += p.amountCents;
        if (p.method === "cash") cashIn -= p.amountCents;
      }
    }

    // Sales formed on this shift.
    const sales = await ctx.db
      .query("sales")
      .withIndex("by_shift", (q) => q.eq("shiftId", sid))
      .collect();
    const saleStats = {
      count: sales.length,
      totalCents: sales
        .filter((s) => s.status === "completed")
        .reduce((sum, s) => sum + s.totalCents, 0),
    };

    // Cash expenses paid out of this shift.
    const expenses = await ctx.db
      .query("expenses")
      .withIndex("by_shift", (q) => q.eq("shiftId", sid))
      .collect();
    const expenseStats = {
      count: expenses.length,
      totalCents: expenses.reduce((s, e) => s + e.amountCents, 0),
    };
    const cashOut = expenses
      .filter((e) => e.spentByStaffId === shift.staffId)
      .reduce((s, e) => s + e.amountCents, 0);

    // Wastage written off during this shift.
    const movements = await ctx.db
      .query("stockMovements")
      .withIndex("by_shift", (q) => q.eq("shiftId", sid))
      .collect();
    const wasteStats = {
      count: 0,
      units: 0,
    };
    for (const m of movements) {
      if (m.type === "waste") {
        wasteStats.count++;
        wasteStats.units += Math.abs(m.quantity);
      }
    }

    const staff = await ctx.db.get("staffAccounts", shift.staffId);
    return {
      shiftId: sid,
      staffName: staff?.displayName ?? staff?.username ?? "?",
      station: shift.station,
      status: shift.status,
      startedAt: shift.startedAt,
      endedAt: shift.endedAt,
      openingFloatCents: shift.openingFloatCents,
      orders: orderStats,
      bills: billStats,
      payments: payStats,
      sales: saleStats,
      expenses: expenseStats,
      wastage: wasteStats,
      expectedCashCents:
        (shift.openingFloatCents ?? 0) + cashIn - cashOut,
    };
  },
});

export const listShifts = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("scheduled"),
        v.literal("open"),
        v.literal("closed"),
        v.literal("cancelled"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id("shifts"),
      staffId: v.id("staffAccounts"),
      staffName: v.string(),
      station: v.string(),
      status: v.string(),
      shiftDate: v.optional(v.string()),
      startTime: v.optional(v.string()),
      endTime: v.optional(v.string()),
      startedAt: v.optional(v.number()),
      endedAt: v.optional(v.number()),
      openingFloatCents: v.optional(v.number()),
      closingCountedCents: v.optional(v.number()),
      expectedCashCents: v.optional(v.number()),
      varianceCents: v.optional(v.number()),
      notes: v.optional(v.string()),
      _creationTime: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, [
      "supervisor",
      "manager",
      "accountant",
      "admin",
      "super-admin",
    ]);
    const limit = Math.min(args.limit ?? 100, 500);
    let shifts;
    if (args.status !== undefined) {
      shifts = await ctx.db
        .query("shifts")
        .withIndex("by_status", (q) => q.eq("status", args.status!))
        .order("desc")
        .take(limit);
    } else {
      shifts = await ctx.db.query("shifts").order("desc").take(limit);
    }
    const result = [];
    for (const s of shifts) {
      const staff = await ctx.db.get("staffAccounts", s.staffId);
      result.push({
        _id: s._id,
        _creationTime: s._creationTime,
        staffId: s.staffId,
        staffName: staff?.displayName ?? staff?.username ?? "?",
        station: s.station,
        status: s.status,
        shiftDate: s.shiftDate,
        startTime: s.startTime,
        endTime: s.endTime,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        openingFloatCents: s.openingFloatCents,
        closingCountedCents: s.closingCountedCents,
        expectedCashCents: s.expectedCashCents,
        varianceCents: s.varianceCents,
        notes: s.notes,
      });
    }
    return result;
  },
});
