import { ConvexError, v } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { requireAdmin } from "./authz";
import { roleValidator, staffStatusValidator } from "./roleValidator";

const profileValidator = v.object({
  username: v.string(),
  displayName: v.string(),
  role: roleValidator,
});

const accountValidator = v.object({
  _id: v.id("staffAccounts"),
  username: v.string(),
  displayName: v.string(),
  role: roleValidator,
  status: staffStatusValidator,
  userId: v.union(v.id("users"), v.null()),
  hasPin: v.boolean(),
  photoStorageId: v.optional(v.id("_storage")),
});

const resetRequestValidator = v.object({
  _id: v.id("passwordResetRequests"),
  username: v.string(),
  requestedAt: v.number(),
});

async function staffProfile(ctx: QueryCtx, userId: Id<"users">) {
  const account = await ctx.db
    .query("staffAccounts")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .first();
  if (account === null) return null;
  return {
    username: account.username,
    displayName: account.displayName,
    role: account.role,
  };
}

// Route guard for /admin: returns the caller's staff profile or throws
// ConvexError("Not authenticated") / ConvexError("Admin access required"),
// matching requireAdmin used by every admin mutation.
export const whoami = query({
  args: {},
  returns: profileValidator,
  handler: async (ctx) => {
    const userId = await requireAdmin(ctx);
    const profile = await staffProfile(ctx, userId);
    if (profile === null) {
      throw new ConvexError("Admin access required");
    }
    return profile;
  },
});

// Admin dashboard: profile, staff accounts and pending password resets in
// one reactive query instead of three dependent ones.
export const dashboard = query({
  args: {},
  returns: v.object({
    profile: v.union(profileValidator, v.null()),
    accounts: v.array(accountValidator),
    pendingResets: v.array(resetRequestValidator),
  }),
  handler: async (ctx) => {
    const userId = await requireAdmin(ctx);

    const [profile, accounts, pendingResets] = await Promise.all([
      staffProfile(ctx, userId),
      ctx.db.query("staffAccounts").withIndex("by_status").take(500),
      ctx.db
        .query("passwordResetRequests")
        .withIndex("by_status", (q) => q.eq("status", "pending"))
        .take(100),
    ]);

    return {
      profile,
      accounts: accounts.map((a) => ({
        _id: a._id,
        username: a.username,
        displayName: a.displayName,
        role: a.role,
        status: a.status,
        userId: a.userId ?? null,
        hasPin: a.pinHash !== undefined,
        photoStorageId: a.profile_image,
      })),
      pendingResets: pendingResets.map((r) => ({
        _id: r._id,
        username: r.username,
        requestedAt: r.requestedAt,
      })),
    };
  },
});
