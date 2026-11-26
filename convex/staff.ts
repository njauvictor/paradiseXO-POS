import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api";
import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { requireAdmin, requireAdminWithRole } from "./authz";
import { roleValidator, staffStatusValidator } from "./roleValidator";
import type { Role } from "./lib";
import { logAudit } from "./audit";

const accountValidator = v.object({
  _id: v.id("staffAccounts"),
  username: v.string(),
  displayName: v.string(),
  email: v.optional(v.string()),
  role: roleValidator,
  status: staffStatusValidator,
  userId: v.union(v.id("users"), v.null()),
  hasPin: v.boolean(),
  photoStorageId: v.optional(v.id("_storage")),
});

const USERNAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,29}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(email: string | undefined): string | undefined {
  if (email === undefined) return undefined;
  const trimmed = email.trim();
  if (trimmed === "") return undefined;
  if (!EMAIL_PATTERN.test(trimmed)) {
    throw new ConvexError("Enter a valid email address");
  }
  return trimmed;
}

// Emails are unique across staff accounts when set — they double as a
// login identifier.
async function assertEmailAvailable(
  ctx: MutationCtx,
  email: string,
  excludeId?: Id<"staffAccounts">,
) {
  const existing = await ctx.db
    .query("staffAccounts")
    .withIndex("by_email", (q) => q.eq("email", email))
    .first();
  if (existing !== null && existing._id !== excludeId) {
    throw new ConvexError("Another staff account already uses that email");
  }
}

// Admin-only: every staff account, for admin pickers and the staff table.
// Was public for the old login dropdown — that leaked the full staff list,
// so it now requires an admin-level sign-in.
export const listAccounts = query({
  args: {},
  returns: v.array(accountValidator),
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const accounts = await ctx.db
      .query("staffAccounts")
      .withIndex("by_status")
      .take(500);
    return accounts.map((a) => ({
      _id: a._id,
      username: a.username,
      displayName: a.displayName,
      email: a.email,
      role: a.role,
      status: a.status,
      userId: a.userId ?? null,
      hasPin: a.pinHash !== undefined,
      photoStorageId: a.profile_image,
    }));
  },
});

// Authenticated: the staff profile linked to the current user.
export const myProfile = query({
  args: {},
  returns: v.union(
    v.object({
      username: v.string(),
      displayName: v.string(),
      role: roleValidator,
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null;
    const account = await ctx.db
      .query("staffAccounts")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();
    if (account === null) return null;
    const authUsername = await ctx.runQuery(
      components.authUsername.public.getUsername,
      { userId },
    );
    return {
      username: authUsername ?? account.username,
      displayName: account.displayName,
      role: account.role,
    };
  },
});

// Role hierarchy: only the super-admin (env-bootstrapped, exactly one) may
// assign the "admin" role. Admins may assign every other role. The
// "super-admin" role itself can never be assigned here — it only exists via
// auth.bootstrapSuperAdmin.
function assertAssignableRole(callerRole: Role, targetRole: Role) {
  if (targetRole === "super-admin") {
    throw new ConvexError("The super-admin role cannot be assigned");
  }
  if (targetRole === "admin" && callerRole !== "super-admin") {
    throw new ConvexError("Only the super-admin can assign the admin role");
  }
}

// One-time bootstrap: create the first admin staff account. Only works
// while no claimed admin-level account exists, so it can't be used to add
// more admins later (use createStaffAccount for that, which requires an
// admin-level sign-in).
export const bootstrapAdmin = mutation({
  args: { username: v.string(), displayName: v.string() },
  returns: v.id("staffAccounts"),
  handler: async (ctx, { username, displayName }) => {
    const claimed = await ctx.db
      .query("staffAccounts")
      .withIndex("by_status", (q) => q.eq("status", "claimed"))
      .filter((q) =>
        q.or(
          q.eq(q.field("role"), "admin"),
          q.eq(q.field("role"), "super-admin"),
        ),
      )
      .first();
    if (claimed !== null) {
      throw new ConvexError("An admin already exists");
    }
    const normalized = username.trim();
    if (!USERNAME_PATTERN.test(normalized)) {
      throw new ConvexError("Invalid username format");
    }
    const existing = await ctx.db
      .query("staffAccounts")
      .withIndex("by_username", (q) => q.eq("username", normalized))
      .unique();
    if (existing !== null) {
      throw new ConvexError("A staff account with that username already exists");
    }
    const id = await ctx.db.insert("staffAccounts", {
      username: normalized,
      displayName: displayName.trim(),
      role: "admin",
      status: "available",
    });
    await logAudit(ctx, null, {
      action: "staff.bootstrap_admin",
      category: "staff",
      severity: "warning",
      summary: `Bootstrap admin created — ${normalized} (${displayName.trim()})`,
      resourceType: "staffAccounts",
      resourceId: id,
      actorName: "system",
    });
    return id;
  },
});

// Admin: pre-provision a staff username.
export const createStaffAccount = mutation({
  args: {
    username: v.string(),
    displayName: v.string(),
    role: roleValidator,
    email: v.optional(v.string()),
  },
  returns: v.id("staffAccounts"),
  handler: async (ctx, { username, displayName, role, email }) => {
    const caller = await requireAdminWithRole(ctx);
    assertAssignableRole(caller.role, role);
    const normalizedEmail = normalizeEmail(email);
    if (normalizedEmail !== undefined) {
      await assertEmailAvailable(ctx, normalizedEmail);
    }
    const normalized = username.trim();
    if (!USERNAME_PATTERN.test(normalized)) {
      throw new ConvexError(
        "Username must be 2-30 characters: letters, digits, dot, dash, underscore; must start with a letter or digit.",
      );
    }
    const existing = await ctx.db
      .query("staffAccounts")
      .withIndex("by_username", (q) => q.eq("username", normalized))
      .unique();
    if (existing !== null) {
      throw new ConvexError("A staff account with that username already exists");
    }
    const id = await ctx.db.insert("staffAccounts", {
      username: normalized,
      displayName: displayName.trim(),
      role,
      status: "available",
      email: normalizedEmail,
    });
    await logAudit(ctx, { userId: caller.userId }, {
      action: "staff.created",
      category: "staff",
      summary: `Staff account created — ${displayName.trim()} (${normalized}, ${role})`,
      resourceType: "staffAccounts",
      resourceId: id,
      metadata: { username: normalized, role },
    });
    return id;
  },
});

// Admin: edit a staff account. Username is immutable (it's the login
// identity). Claimed accounts can't be un-claimed or deleted — only their
// display name and role can change. Unclaimed accounts can move between
// "available" and "disabled".
export const updateStaffAccount = mutation({
  args: {
    _id: v.id("staffAccounts"),
    displayName: v.optional(v.string()),
    role: v.optional(roleValidator),
    status: v.optional(staffStatusValidator),
    photoStorageId: v.optional(v.union(v.id("_storage"), v.null())),
    email: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, { _id, displayName, role, status, photoStorageId, email }) => {
    const caller = await requireAdminWithRole(ctx);
    const account = await ctx.db.get("staffAccounts", _id);
    if (account === null) {
      throw new ConvexError("Staff account not found");
    }
    if (account.role === "super-admin") {
      throw new ConvexError("The super-admin account cannot be modified");
    }
    // Admins can't touch other admin-level accounts; only the super-admin
    // can change an admin's role or status.
    if (caller.role !== "super-admin" && account.role === "admin") {
      throw new ConvexError(
        "Only the super-admin can modify admin accounts",
      );
    }
    if (role !== undefined) {
      assertAssignableRole(caller.role, role);
    }

    const patch: {
      displayName?: string;
      role?: Role;
      status?: "available" | "disabled";
      profile_image?: Id<"_storage">;
      email?: string;
    } = {};
    if (displayName !== undefined) {
      patch.displayName = displayName.trim();
    }
    if (photoStorageId !== undefined) {
      patch.profile_image = photoStorageId ?? undefined;
    }
    if (email !== undefined) {
      const normalizedEmail = email === null ? undefined : normalizeEmail(email);
      if (normalizedEmail !== undefined) {
        await assertEmailAvailable(ctx, normalizedEmail, _id);
      }
      patch.email = normalizedEmail;
    }
    if (role !== undefined) {
      patch.role = role;
      // PINs are only for floor staff — moving someone to an admin-level
      // role revokes their POS PIN.
      if (role !== "waiter" && role !== "counter" && account.pinHash !== undefined) {
        await ctx.db.patch("staffAccounts", _id, { pinHash: undefined });
      }
    }
    if (status !== undefined) {
      if (account.status === "claimed") {
        if (status !== "claimed") {
          throw new ConvexError(
            "A claimed account can't be disabled or unclaimed here",
          );
        }
      } else {
        if (status === "claimed") {
          throw new ConvexError(
            "Accounts become claimed automatically at sign-up",
          );
        }
        patch.status = status;
      }
    }
    await ctx.db.patch("staffAccounts", _id, patch);
    // Keep the auth user's role in sync so requireAdmin sees the new role.
    if (role !== undefined && account.userId !== undefined) {
      await ctx.db.patch("users", account.userId, { role });
    }
    await logAudit(ctx, { userId: caller.userId }, {
      action: "staff.updated",
      category: "staff",
      summary: `Staff account updated — ${account.displayName || account.username}${role !== undefined && role !== account.role ? ` · role ${account.role} → ${role}` : ""}${status !== undefined && status !== account.status ? ` · status → ${status}` : ""}`,
      resourceType: "staffAccounts",
      resourceId: _id,
      metadata: { username: account.username, patch, previousRole: account.role, previousStatus: account.status },
    });
    return null;
  },
});

// Admin: delete an unclaimed staff account.
export const deleteStaffAccount = mutation({
  args: { _id: v.id("staffAccounts") },
  returns: v.null(),
  handler: async (ctx, { _id }) => {
    const userId = await requireAdmin(ctx);
    const account = await ctx.db.get("staffAccounts", _id);
    if (account === null) {
      throw new ConvexError("Staff account not found");
    }
    if (account.role === "super-admin") {
      throw new ConvexError("The super-admin account cannot be deleted");
    }
    if (account.status === "claimed") {
      throw new ConvexError(
        "Can't delete a claimed account — disable it or remove the user instead",
      );
    }
    await ctx.db.delete("staffAccounts", _id);
    await logAudit(ctx, { userId }, {
      action: "staff.deleted",
      category: "staff",
      severity: "warning",
      summary: `Staff account deleted — ${account.displayName || account.username} (${account.username}, ${account.role})`,
      resourceType: "staffAccounts",
      resourceId: _id,
      metadata: { username: account.username, role: account.role },
    });
    return null;
  },
});
