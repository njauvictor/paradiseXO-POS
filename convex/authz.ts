import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

// Admin-level roles: "admin" manages staff except admins; "super-admin" is
// the single env-bootstrapped root that can also assign the admin role.
const ADMIN_LEVEL_ROLES = ["admin", "super-admin"] as const;

async function callerUser(ctx: QueryCtx | MutationCtx, userId: Id<"users">) {
  const user = await ctx.db.get("users", userId);
  if (user === null) {
    throw new ConvexError("Not authenticated");
  }
  return user;
}

export async function requireAdmin(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new ConvexError("Not authenticated");
  }
  const user = await callerUser(ctx, userId);
  if (user.role === undefined || !ADMIN_LEVEL_ROLES.includes(user.role as "admin" | "super-admin")) {
    throw new ConvexError("Admin access required");
  }
  return userId;
}

export async function requireSuperAdmin(ctx: QueryCtx | MutationCtx) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new ConvexError("Not authenticated");
  }
  const user = await callerUser(ctx, userId);
  if (user.role !== "super-admin") {
    throw new ConvexError("Super admin access required");
  }
  return userId;
}

// Returns the caller's role for admin-level users; used by staff management
// mutations to enforce who may assign which roles.
export async function requireAdminWithRole(ctx: QueryCtx | MutationCtx) {
  const userId = await requireAdmin(ctx);
  const user = await callerUser(ctx, userId);
  return { userId, role: user.role ?? "admin" };
}
