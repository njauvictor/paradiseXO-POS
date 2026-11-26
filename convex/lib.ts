import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Infer } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { roleValidator } from "./roleValidator";

export type Role = Infer<typeof roleValidator>;

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours — one POS shift

export function hashToken(token: string): string {
  return bytesToHex(sha256(new TextEncoder().encode(`pos-session:${token}`)));
}

export function newSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export type Actor = {
  staff: Doc<"staffAccounts">;
  // Present when the actor authenticated via a POS PIN session.
  session: Doc<"posSessions"> | null;
};

// Resolve who is performing an action. PIN users pass a sessionToken
// issued by pins.verifyPin; password users are resolved through their
// Convex Auth identity → linked staffAccount. Never trust a
// client-supplied staff id.
export async function resolveActor(
  ctx: QueryCtx | MutationCtx,
  sessionToken?: string,
): Promise<Actor> {
  if (sessionToken !== undefined) {
    const session = await ctx.db
      .query("posSessions")
      .withIndex("by_tokenHash", (q) =>
        q.eq("tokenHash", hashToken(sessionToken)),
      )
      .unique();
    if (
      session === null ||
      session.expiresAt <= Date.now()
    ) {
      throw new ConvexError("POS session expired — enter your PIN again");
    }
    const staff = await ctx.db.get("staffAccounts", session.staffAccountId);
    if (staff === null || staff.status === "disabled") {
      throw new ConvexError("This staff account is disabled");
    }
    return { staff, session };
  }

  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new ConvexError("Not authenticated");
  }
  const staff = await ctx.db
    .query("staffAccounts")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();
  if (staff === null || staff.status !== "claimed") {
    throw new ConvexError("No staff profile linked to this account");
  }
  return { staff, session: null };
}

export function requireRole(actor: Actor, roles: Role[]) {
  if (!roles.includes(actor.staff.role)) {
    throw new ConvexError(
      `This action requires one of: ${roles.join(", ")}`,
    );
  }
}

// Waiters may only see and act on bills they opened themselves — counter,
// supervisor and admin manage every bill.
export function requireBillAccess(actor: Actor, bill: Doc<"bills">) {
  if (
    actor.staff.role === "waiter" &&
    bill.openedByStaffId !== actor.staff._id
  ) {
    throw new ConvexError("You can only manage your own bills");
  }
}

// Atomically increment a named counter and return the next value.
export async function nextNumber(
  ctx: MutationCtx,
  key: string,
): Promise<number> {
  const existing = await ctx.db
    .query("counters")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const next = (existing?.value ?? 0) + 1;
  if (existing === null) {
    await ctx.db.insert("counters", { key, value: next });
  } else {
    await ctx.db.patch("counters", existing._id, { value: next });
  }
  return next;
}

export function formatNumber(prefix: string, n: number, width = 5) {
  return `${prefix}-${String(n).padStart(width, "0")}`;
}

// Apply a stock movement and keep stockLevels.systemQty in sync —
// stock "takes care of itself" because every quantity change goes
// through this one path inside the same transaction.
export async function applyStockMovement(
  ctx: MutationCtx,
  args: {
    productId: Id<"products">;
    type: Doc<"stockMovements">["type"];
    quantity: number; // signed: + in, - out
    unitCostCents?: number;
    reason?: string;
    orderId?: Id<"orders">;
    saleId?: Id<"sales">;
    purchaseId?: Id<"purchases">;
    stockCountId?: Id<"stockCounts">;
    shiftId?: Id<"shifts">;
    createdByStaffId: Id<"staffAccounts">;
  },
) {
  const level = await ctx.db
    .query("stockLevels")
    .withIndex("by_product", (q) => q.eq("productId", args.productId))
    .unique();
  const newQty = (level?.systemQty ?? 0) + args.quantity;
  if (newQty < 0) {
    throw new ConvexError("Not enough stock for this product");
  }
  if (level === null) {
    await ctx.db.insert("stockLevels", {
      productId: args.productId,
      systemQty: newQty,
    });
  } else {
    await ctx.db.patch("stockLevels", level._id, { systemQty: newQty });
  }
  await ctx.db.insert("stockMovements", {
    productId: args.productId,
    type: args.type,
    quantity: args.quantity,
    unitCostCents: args.unitCostCents,
    reason: args.reason,
    orderId: args.orderId,
    saleId: args.saleId,
    purchaseId: args.purchaseId,
    stockCountId: args.stockCountId,
    shiftId: args.shiftId,
    createdByStaffId: args.createdByStaffId,
  });
}

// The staff member's currently open shift, if any.
export async function getOpenShift(
  ctx: QueryCtx | MutationCtx,
  staffId: Id<"staffAccounts">,
): Promise<Doc<"shifts"> | null> {
  const shifts = await ctx.db
    .query("shifts")
    .withIndex("by_staff", (q) => q.eq("staffId", staffId))
    .order("desc")
    .take(10);
  return shifts.find((s) => s.status === "open") ?? null;
}

// The staff member's startable scheduled (rostered) shift — the most recent
// one dated today or earlier. Future-dated roster entries aren't returned so
// nobody can start a shift before their rostered day.
export async function getScheduledShift(
  ctx: QueryCtx | MutationCtx,
  staffId: Id<"staffAccounts">,
): Promise<Doc<"shifts"> | null> {
  const today = new Date().toISOString().slice(0, 10);
  const shifts = await ctx.db
    .query("shifts")
    .withIndex("by_staff", (q) => q.eq("staffId", staffId))
    .order("desc")
    .take(30);
  const eligible = shifts.filter(
    (s) =>
      s.status === "scheduled" &&
      (s.shiftDate === undefined || s.shiftDate <= today),
  );
  if (eligible.length === 0) return null;
  eligible.sort(
    (a, b) =>
      (b.shiftDate ?? "").localeCompare(a.shiftDate ?? "") ||
      b._creationTime - a._creationTime,
  );
  return eligible[0];
}

// Recompute a sale's paymentStatus from its completed payments.
export async function recomputeSalePayment(
  ctx: MutationCtx,
  sale: Doc<"sales">,
) {
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_sale", (q) => q.eq("saleId", sale._id))
    .collect();
  const paid = payments
    .filter((p) => p.status === "completed")
    .reduce((sum, p) => sum + p.amountCents, 0);
  const paymentStatus =
    paid >= sale.totalCents
      ? ("paid" as const)
      : paid > 0
        ? ("partially_paid" as const)
        : ("unpaid" as const);
  if (paymentStatus !== sale.paymentStatus) {
    await ctx.db.patch("sales", sale._id, { paymentStatus });
  }
  return paymentStatus;
}

export { SESSION_TTL_MS };

// Append one entry to a bill's audit trail. `staffId` is resolved to a
// display-name snapshot so the timeline stays readable forever.
export async function logBillEvent(
  ctx: MutationCtx,
  e: {
    billId: Id<"bills">;
    orderId?: Id<"orders">;
    type: string;
    staffId?: Id<"staffAccounts">;
    summary: string;
    at?: number;
  },
) {
  let actorName = "System";
  let actorRole: string | undefined;
  if (e.staffId !== undefined) {
    const s = await ctx.db.get("staffAccounts", e.staffId);
    actorName = s?.displayName ?? s?.username ?? "Staff";
    actorRole = s?.role;
  }
  await ctx.db.insert("billEvents", {
    billId: e.billId,
    orderId: e.orderId,
    type: e.type,
    actorStaffId: e.staffId,
    actorName,
    actorRole,
    summary: e.summary,
    at: e.at ?? Date.now(),
  });
}

// KES formatting for audit summaries (mirrors src/lib/format.ts).
export function kes(cents: number): string {
  return `KSh ${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}
