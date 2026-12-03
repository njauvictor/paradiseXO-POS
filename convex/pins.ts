import { env, mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { roleValidator } from "./roleValidator";
import { requireAdmin } from "./authz";
import {
  hashToken,
  newSessionToken,
  SESSION_TTL_MS,
} from "./lib";
import { requireValidDevice } from "./devices";
import { logAudit } from "./audit";
import type { Id } from "./_generated/dataModel";

const MIN_PIN_LENGTH = 4;
const MAX_PIN_LENGTH = 4;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
// Lockout is per DEVICE — too many wrong PINs on one terminal only lock
// that terminal, never the whole floor.
const LOCK_STATE_PREFIX = "pos-pin-entry:";

// Server-side pepper so PIN hashes can't be brute-forced offline.
// Set POS_PIN_PEPPER on the deployment; the fallback only exists so dev
// works before the env var is configured.
const PIN_PEPPER =
  env.POS_PIN_PEPPER ?? "paradiseXO-dev-only-pepper-change-me";

const PIN_PATTERN = new RegExp(`^\\d{${MIN_PIN_LENGTH},${MAX_PIN_LENGTH}}$`);

function hashPin(pin: string): string {
  return bytesToHex(
    sha256(new TextEncoder().encode(`${PIN_PEPPER}:${pin}`)),
  );
}

async function getLockState(ctx: MutationCtx, lockKey: string) {
  return await ctx.db
    .query("posState")
    .withIndex("by_key", (q) => q.eq("key", lockKey))
    .unique();
}

async function recordPinFailure(ctx: MutationCtx, lockKey: string) {
  const state = await getLockState(ctx, lockKey);
  const attempts = (state?.failedPinAttempts ?? 0) + 1;
  const lockedUntil =
    attempts >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : undefined;
  const fields = {
    failedPinAttempts: lockedUntil === undefined ? attempts : 0,
    pinLockedUntil: lockedUntil,
  };
  if (state === null) {
    await ctx.db.insert("posState", { key: lockKey, ...fields });
  } else {
    await ctx.db.patch("posState", state._id, fields);
  }
  return lockedUntil;
}

async function resetPinFailures(ctx: MutationCtx, lockKey: string) {
  const state = await getLockState(ctx, lockKey);
  if (
    state !== null &&
    (state.failedPinAttempts > 0 || state.pinLockedUntil !== undefined)
  ) {
    await ctx.db.patch("posState", state._id, {
      failedPinAttempts: 0,
      pinLockedUntil: undefined,
    });
  }
}

const operatorValidator = v.object({
  staffAccountId: v.id("staffAccounts"),
  username: v.string(),
  displayName: v.string(),
  role: roleValidator,
  photoUrl: v.optional(v.string()),
});

const verifyResult = v.union(
  v.object({
    success: v.literal(true),
    operator: operatorValidator,
    sessionToken: v.string(),
    expiresAt: v.number(),
  }),
  v.object({
    success: v.literal(false),
    lockedUntil: v.optional(v.number()),
    // PIN was valid but the staff member's role doesn't match the
    // terminal's expected role. The client must NOT reveal which — it
    // shows a generic error; the real reason is only in server logs.
    wrongTerminal: v.optional(v.literal(true)),
  }),
);

// Public: verify a POS PIN and return the staff profile. This is the ONLY
// way waiter/counter staff "log in" — there is no password for them.
// The returned profile is terminal state, not a Convex Auth session;
// order/sale mutations must re-check it server-side before writing.
export const verifyPin = mutation({
  args: {
    pin: v.string(),
    // The station this terminal serves (e.g. "waiter" / "counter"). When
    // provided, a valid PIN for a different role is refused so a waiter
    // can't unlock a counter terminal (or vice versa).
    expectedRole: v.optional(roleValidator),
    // Device credentials from the approve-first device gate. When provided,
    // the device must be approved and — if bound — assigned to this staff
    // member before the PIN is accepted.
    deviceId: v.optional(v.string()),
    deviceSecret: v.optional(v.string()),
  },
  returns: verifyResult,
  handler: async (ctx, { pin, expectedRole, deviceId, deviceSecret }) => {
    if (!PIN_PATTERN.test(pin)) {
      await logAudit(ctx, null, {
        action: "auth.login_failed",
        category: "auth",
        severity: "warning",
        summary: "PIN rejected — invalid format",
        metadata: { reason: "invalid_format" },
      });
      return { success: false as const };
    }

    // Per-device lockout — deviceId identifies the terminal even before
    // the device secret is validated, so failed attempts still count.
    const lockKey = `${LOCK_STATE_PREFIX}${deviceId ?? "unbound"}`;

    const state = await getLockState(ctx, lockKey);
    const now = Date.now();
    if (state?.pinLockedUntil !== undefined && state.pinLockedUntil > now) {
      await logAudit(ctx, null, {
        action: "auth.login_failed",
        category: "auth",
        severity: "warning",
        summary: "PIN rejected — entry locked out",
        metadata: { reason: "locked_out" },
      });
      return { success: false as const, lockedUntil: state.pinLockedUntil };
    }

    const account = await ctx.db
      .query("staffAccounts")
      .withIndex("by_pinHash", (q) => q.eq("pinHash", hashPin(pin)))
      .first();
    if (
      account === null ||
      account.pinHash === undefined ||
      account.status === "disabled" ||
      // Only floor staff (waiter/counter) sign in with a PIN — admin-level
      // accounts always use username/password.
      (account.role !== "waiter" && account.role !== "counter")
    ) {
      await recordPinFailure(ctx, lockKey);
      await logAudit(ctx, null, {
        action: "auth.login_failed",
        category: "auth",
        severity: "warning",
        summary: "PIN rejected — no matching active staff PIN",
        metadata: { reason: "unknown_pin" },
      });
      return { success: false as const };
    }

    // Device binding: when the terminal presents device credentials, the
    // device must be approved and — if an admin bound it to specific staff —
    // this account must be on that list.
    if (deviceId !== undefined && deviceSecret !== undefined) {
      const device = await requireValidDevice(ctx, deviceId, deviceSecret);
      // Resolve the binding to staff accounts that still exist — deleted
      // accounts leave dangling ids behind, and a binding whose members are
      // all gone must not brick the device (it behaves as unbound).
      let bound: Id<"staffAccounts">[] | null = null;
      if (
        device !== null &&
        device.status === "approved" &&
        device.assignedStaffIds !== undefined &&
        device.assignedStaffIds.length > 0
      ) {
        const live: Id<"staffAccounts">[] = [];
        for (const id of device.assignedStaffIds) {
          if ((await ctx.db.get("staffAccounts", id)) !== null) {
            live.push(id);
          }
        }
        bound = live.length > 0 ? live : null;
      }
      if (device === null || device.status !== "approved") {
        await recordPinFailure(ctx, lockKey);
        await logAudit(ctx, null, {
          action: "auth.login_failed",
          category: "auth",
          severity: "warning",
          summary: "PIN rejected — unapproved device",
          metadata: { reason: "device_not_approved", deviceId },
        });
        return { success: false as const };
      }
      if (bound !== null && !bound.includes(account._id)) {
        await recordPinFailure(ctx, lockKey);
        await logAudit(ctx, account, {
          action: "auth.login_failed",
          category: "auth",
          severity: "warning",
          summary: `Valid PIN refused — device "${device.deviceName}" not assigned to ${account.displayName || account.username}`,
          metadata: { reason: "device_staff_mismatch", deviceId },
        });
        return { success: false as const, wrongTerminal: true as const };
      }
    }

    // Wrong station: the PIN is valid but belongs to a different role.
    // Refuse without issuing a session. This IS recorded in the admin
    // audit log (staff-only visibility) but never reaches the client.
    if (expectedRole !== undefined && account.role !== expectedRole) {
      await logAudit(ctx, account, {
        action: "auth.login_failed",
        category: "auth",
        severity: "warning",
        summary: `Valid PIN refused — ${account.role} PIN on ${expectedRole} terminal`,
        metadata: { reason: "wrong_terminal", expectedRole },
      });
      return { success: false as const, wrongTerminal: true as const };
    }

    await resetPinFailures(ctx, lockKey);
    await logAudit(ctx, account, {
      action: "auth.login",
      category: "auth",
      summary: `${account.displayName || account.username} signed in via PIN (${account.role}${expectedRole ? ` → ${expectedRole} terminal` : ""})`,
      resourceType: "staffAccounts",
      resourceId: account._id,
    });

    // Multiple concurrent sessions per staff member are allowed — the same
    // PIN may be used on several terminals/tabs (e.g. a supervisor who also
    // waits tables). Each terminal revokes only its own token via
    // pins.endSession on lock, so a re-login elsewhere must NOT kill live
    // sessions or the other terminal's queries start failing with
    // "POS session expired".

    // Issue a POS session — all waiter/counter mutations require this
    // token, so a client can never impersonate another staff member.
    const sessionToken = newSessionToken();
    const expiresAt = Date.now() + SESSION_TTL_MS;
    await ctx.db.insert("posSessions", {
      tokenHash: hashToken(sessionToken),
      staffAccountId: account._id,
      role: account.role,
      expiresAt,
    });

    const photoUrl =
      account.profile_image !== undefined
        ? ((await ctx.storage.getUrl(account.profile_image)) ?? undefined)
        : undefined;

    return {
      success: true as const,
      sessionToken,
      expiresAt,
      operator: {
        staffAccountId: account._id,
        username: account.username,
        displayName: account.displayName,
        role: account.role,
        photoUrl,
      },
    };
  },
});

// Admin: set or change a staff member's POS PIN. Works for accounts that
// were never claimed (waiter/counter never sign up).
export const setStaffPin = mutation({
  args: { staffAccountId: v.id("staffAccounts"), pin: v.string() },
  returns: v.null(),
  handler: async (ctx, { staffAccountId, pin }) => {
    const userId = await requireAdmin(ctx);
    if (!PIN_PATTERN.test(pin)) {
      throw new ConvexError(
        "PIN must be exactly 4 digits",
      );
    }
    const account = await ctx.db.get("staffAccounts", staffAccountId);
    if (account === null) {
      throw new ConvexError("Staff account not found");
    }
    if (account.role !== "waiter" && account.role !== "counter") {
      throw new ConvexError("Only waiter and counter accounts can have a POS PIN");
    }
    const pinHash = hashPin(pin);
    // PINs must be unique across staff, or verification couldn't tell
    // them apart.
    const existing = await ctx.db
      .query("staffAccounts")
      .withIndex("by_pinHash", (q) => q.eq("pinHash", pinHash))
      .first();
    if (existing !== null && existing._id !== staffAccountId) {
      throw new ConvexError("That PIN is already in use by another staff member");
    }
    await ctx.db.patch("staffAccounts", staffAccountId, { pinHash });
    await logAudit(ctx, { userId }, {
      action: "staff.pin_reset",
      category: "staff",
      summary: `POS PIN ${account.pinHash === undefined ? "set" : "changed"} for ${account.displayName || account.username}`,
      resourceType: "staffAccounts",
      resourceId: staffAccountId,
    });
    return null;
  },
});

// Public: cheap liveness check for a POS session token. The POS shell polls
// this so a revoked (re-login elsewhere) or disabled-account session locks
// the terminal back to the PIN pad instead of erroring on every query.
export const checkSession = query({
  args: { sessionToken: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { sessionToken }) => {
    const session = await ctx.db
      .query("posSessions")
      .withIndex("by_tokenHash", (q) =>
        q.eq("tokenHash", hashToken(sessionToken)),
      )
      .unique();
    if (session === null || session.expiresAt <= Date.now()) {
      return false;
    }
    const staff = await ctx.db.get("staffAccounts", session.staffAccountId);
    return staff !== null && staff.status !== "disabled";
  },
});

// Admin: remove a staff member's POS PIN.
export const clearStaffPin = mutation({
  args: { staffAccountId: v.id("staffAccounts") },
  returns: v.null(),
  handler: async (ctx, { staffAccountId }) => {
    const userId = await requireAdmin(ctx);
    const account = await ctx.db.get("staffAccounts", staffAccountId);
    if (account === null) {
      throw new ConvexError("Staff account not found");
    }
    if (account.role !== "waiter" && account.role !== "counter") {
      throw new ConvexError("Only waiter and counter accounts can have a POS PIN");
    }
    await ctx.db.patch("staffAccounts", staffAccountId, {
      pinHash: undefined,
    });
    await logAudit(ctx, { userId }, {
      action: "staff.pin_reset",
      category: "staff",
      summary: `POS PIN cleared for ${account.displayName || account.username}`,
      resourceType: "staffAccounts",
      resourceId: staffAccountId,
    });
    return null;
  },
});

// Public: revoke a POS session on logout / idle lock. The token itself is
// the credential, so no separate auth is needed — deleting the row makes
// the token useless immediately instead of lingering until expiry.
export const endSession = mutation({
  args: { sessionToken: v.string() },
  returns: v.null(),
  handler: async (ctx, { sessionToken }) => {
    const session = await ctx.db
      .query("posSessions")
      .withIndex("by_tokenHash", (q) =>
        q.eq("tokenHash", hashToken(sessionToken)),
      )
      .unique();
    if (session !== null) {
      await ctx.db.delete("posSessions", session._id);
      const staff = await ctx.db.get("staffAccounts", session.staffAccountId);
      if (staff !== null) {
        await logAudit(ctx, staff, {
          action: "auth.logout",
          category: "auth",
          summary: `${staff.displayName || staff.username} signed out`,
          resourceType: "staffAccounts",
          resourceId: staff._id,
        });
      }
    }
    return null;
  },
});
