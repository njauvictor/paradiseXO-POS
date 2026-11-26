import { ConvexError, v } from "convex/values";
import { MIN_PASSWORD_LENGTH } from "./auth";
import { components } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireAdmin } from "./authz";
import { logAudit } from "./audit";

const resetRequestValidator = v.object({
  _id: v.id("passwordResetRequests"),
  username: v.string(),
  requestedAt: v.number(),
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Public: staff request a password reset. Always succeeds silently so the
// endpoint can't be used to enumerate valid usernames or emails. Accepts
// either a username or the account's email. An admin completes the reset
// from the admin page (no email provider is configured).
export const request = mutation({
  args: { username: v.string() },
  returns: v.null(),
  handler: async (ctx, { username }) => {
    const identifier = username.trim();
    let account: Doc<"staffAccounts"> | null = null;
    if (EMAIL_PATTERN.test(identifier)) {
      account = await ctx.db
        .query("staffAccounts")
        .withIndex("by_email", (q) => q.eq("email", identifier))
        .first();
    }
    account ??= await ctx.db
      .query("staffAccounts")
      .withIndex("by_username", (q) => q.eq("username", identifier))
      .unique();
    if (account === null || account.status !== "claimed") {
      return null;
    }
    const userId = account.userId;
    if (userId === undefined) {
      return null;
    }
    const pending = await ctx.db
      .query("passwordResetRequests")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .filter((q) => q.eq(q.field("status"), "pending"))
      .first();
    if (pending !== null) {
      return null;
    }
    await ctx.db.insert("passwordResetRequests", {
      userId,
      username: account.username,
      status: "pending",
      requestedAt: Date.now(),
    });
    await logAudit(ctx, null, {
      action: "auth.password_reset_requested",
      category: "auth",
      summary: `Password reset requested — ${account.username}`,
      resourceType: "staffAccounts",
      resourceId: account._id,
      actorName: account.displayName || account.username,
    });
    return null;
  },
});

// Admin: list pending reset requests.
export const listPending = query({
  args: {},
  returns: v.array(resetRequestValidator),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const requests = await ctx.db
      .query("passwordResetRequests")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(100);
    return requests.map((r) => ({
      _id: r._id,
      username: r.username,
      requestedAt: r.requestedAt,
    }));
  },
});

// Admin: set a new (temporary) password for the requesting user.
// The user must change it after logging in.
export const complete = mutation({
  args: {
    requestId: v.id("passwordResetRequests"),
    newPassword: v.string(),
  },
  returns: v.union(
    v.object({ success: v.literal(true) }),
    v.object({ success: v.literal(false), message: v.string() }),
  ),
  handler: async (ctx, { requestId, newPassword }) => {
    const adminId = await requireAdmin(ctx);
    const resetRequest = await ctx.db.get("passwordResetRequests", requestId);
    if (resetRequest === null || resetRequest.status !== "pending") {
      throw new ConvexError("Reset request not found or already handled");
    }

    // This is the component's supported escape hatch for admin-driven
    // resets; it re-validates the password before storing the Argon2id hash.
    const result = await ctx.runMutation(
      components.authPassword.public._internal_dangerous_setPassword,
      {
        userId: resetRequest.userId,
        password: newPassword,
        minimumLength: MIN_PASSWORD_LENGTH,
      },
    );
    if (!result.success) {
      return {
        success: false as const,
        message: describePasswordError(result.userError),
      };
    }

    await ctx.db.patch("passwordResetRequests", requestId, {
      status: "completed",
      completedAt: Date.now(),
      completedBy: adminId,
    });
    await logAudit(ctx, { userId: adminId }, {
      action: "auth.password_reset_completed",
      category: "auth",
      severity: "warning",
      summary: `Password reset completed — ${resetRequest.username}`,
      resourceType: "passwordResetRequests",
      resourceId: requestId,
    });
    return { success: true as const };
  },
});

// Admin: dismiss a pending request without resetting.
export const cancel = mutation({
  args: { requestId: v.id("passwordResetRequests") },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    const userId = await requireAdmin(ctx);
    const resetRequest = await ctx.db.get("passwordResetRequests", requestId);
    if (resetRequest === null || resetRequest.status !== "pending") {
      throw new ConvexError("Reset request not found or already handled");
    }
    await ctx.db.patch("passwordResetRequests", requestId, {
      status: "cancelled",
      completedAt: Date.now(),
    });
    await logAudit(ctx, { userId }, {
      action: "auth.password_reset_cancelled",
      category: "auth",
      summary: `Password reset dismissed — ${resetRequest.username}`,
      resourceType: "passwordResetRequests",
      resourceId: requestId,
    });
    return null;
  },
});

function describePasswordError(userError: {
  error: string;
  minimumLength?: number;
  maximumLength?: number;
}): string {
  switch (userError.error) {
    case "PASSWORD_TOO_SHORT":
      return `Password must be at least ${userError.minimumLength ?? MIN_PASSWORD_LENGTH} characters.`;
    case "PASSWORD_TOO_LONG":
      return `Password must be at most ${userError.maximumLength ?? 100} characters.`;
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return "Password can't start or end with whitespace.";
    case "PASSWORD_TOO_COMMON":
      return "This password is too common. Choose a stronger one.";
    default:
      return "Invalid password.";
  }
}
