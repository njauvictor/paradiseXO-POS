import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { getAuthUserId, setupConvexAuth } from "@convex-dev/auth/server";
import { env } from "./_generated/server";
import type {
  ChangePasswordResult,
  SignInResult,
  SignUpResult,
} from "@convex-dev/auth/methods/username-password/server";
import type { TokenBundle } from "@convex-dev/auth/react";
import type { RegisteredMutation } from "convex/server";
import type {
  ObjectType,
  PropertyValidators,
  Validator,
} from "convex/values";
import { v } from "convex/values";

const auth = setupConvexAuth({ component: components.auth });
export const { signOut, refreshSession, isAuthenticated } = auth;

// Custom username-password method: identical to the built-in one, except
// the minimum password length is 8 (the password component's hard floor)
// instead of the built-in default of 10. Sign-up is also gated to
// admin-provisioned staff usernames and claims the staff account in the
// same transaction.
export const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 100;

// `bindMethod` exists at runtime (the built-in methods use it) but is not
// exposed in the published AuthCore type, so we describe the slice we need.
type ConvexAuthHelpers = {
  completeSignUp: (args: {
    profile: Record<string, never>;
    authenticatedBy: object;
  }) => Promise<TokenBundle>;
  completeSignIn: (args: {
    userId: string;
    profile: Record<string, never>;
    authenticatedBy: object;
  }) => Promise<TokenBundle>;
  revokeOtherSessions: () => Promise<number>;
};

type AuthMutationBuilder = <TArgs extends PropertyValidators, TReturn>(fn: {
  args: TArgs;
  returns?: Validator<unknown, "required", string> | void;
  handler: (
    ctx: MutationCtx & { convexAuth: ConvexAuthHelpers },
    args: ObjectType<TArgs>,
  ) => Promise<TReturn>;
}) => RegisteredMutation<"public", ObjectType<TArgs>, Promise<TReturn>>;

const { authMutation } = (
  auth as unknown as {
    // `unknown` (not `typeof internal.users.createUser`) to avoid a type
    // cycle: the generated `internal` API type includes this file.
    bindMethod: (options: {
      name: string;
      createUser: unknown;
    }) => { authMutation: AuthMutationBuilder };
  }
).bindMethod({ name: "usernamePassword", createUser: internal.users.createUser });

function validatePasswordFormat(password: string) {
  // Length is measured in code points, matching the component's rules.
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) {
    return {
      error: "PASSWORD_TOO_SHORT" as const,
      minimumLength: MIN_PASSWORD_LENGTH,
    };
  }
  if (length > MAX_PASSWORD_LENGTH) {
    return {
      error: "PASSWORD_TOO_LONG" as const,
      maximumLength: MAX_PASSWORD_LENGTH,
    };
  }
  // `\s` with the `u` flag matches Unicode whitespace.
  if (/^\s|\s$/u.test(password)) {
    return { error: "PASSWORD_HAS_SURROUNDING_WHITESPACE" as const };
  }
  return null;
}

export const signUpWithUsernamePassword = authMutation({
  args: { username: v.string(), password: v.string() },
  handler: async (ctx, { username, password }): Promise<SignUpResult> => {
    // Only admin-provisioned staff usernames may register. The form accepts
    // email or username — resolve to the account's username first.
    const authUsername = await resolveLoginUsername(ctx, username);
    if (authUsername === null) {
      return {
        status: "error",
        userError: { error: "USERNAME_TAKEN" },
      };
    }
    const account = await ctx.db
      .query("staffAccounts")
      .withIndex("by_username", (q) => q.eq("username", authUsername))
      .unique();
    if (account === null || account.status !== "available") {
      return {
        status: "error",
        userError: { error: "USERNAME_TAKEN" },
      };
    }

    // Waiter/counter are PIN-only POS roles — they never get a password.
    if (account.role === "waiter" || account.role === "counter") {
      return {
        status: "error",
        userError: { error: "USERNAME_TAKEN" },
      };
    }

    const passwordError = validatePasswordFormat(password);
    if (passwordError !== null) {
      return { status: "error", userError: passwordError };
    }

    const tokens = await ctx.convexAuth.completeSignUp({
      profile: {},
      authenticatedBy: components.authPassword,
    });

    const setUsernameResult = await ctx.runMutation(
      components.authUsername.public.setUsername,
      { userId: tokens.userId, username: authUsername },
    );
    if (!setUsernameResult.success) {
      // Unexpected: staff usernames are pre-validated, and this handler is
      // a mutation, so the check above and this call are one transaction.
      // Throwing rolls everything back.
      throw new Error(
        "Unexpected error when setting the username: " +
          setUsernameResult.userError.error,
        { cause: setUsernameResult.userError },
      );
    }

    const setResult = await ctx.runMutation(
      components.authPassword.public._internal_dangerous_setPassword,
      {
        userId: tokens.userId,
        password,
        minimumLength: MIN_PASSWORD_LENGTH,
      },
    );
    if (!setResult.success) {
      // Reachable for checks we don't pre-validate (e.g. common passwords).
      // Throwing rolls back the just-created account.
      throw new Error(
        "Unexpected error when setting the password: " +
          setResult.userError.error,
        { cause: setResult.userError },
      );
    }

    // Claim the staff account and attach the profile, atomically.
    const userId = tokens.userId as Id<"users">;
    await ctx.db.patch("staffAccounts", account._id, {
      status: "claimed",
      userId,
      claimedAt: Date.now(),
    });
    await ctx.db.patch("users", userId, {
      displayName: account.displayName,
      role: account.role,
      isActive: true,
    });

    return { status: "complete", tokens };
  },
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Resolve a login identifier (email or username) to the staff account's
// auth username. Returns null when nothing matches — callers must not
// distinguish "no such email" from "no such username" (no enumeration).
async function resolveLoginUsername(
  ctx: MutationCtx,
  identifier: string,
): Promise<string | null> {
  const trimmed = identifier.trim();
  if (EMAIL_PATTERN.test(trimmed)) {
    const byEmail = await ctx.db
      .query("staffAccounts")
      .withIndex("by_email", (q) => q.eq("email", trimmed))
      .first();
    if (byEmail !== null) return byEmail.username;
  }
  const byUsername = await ctx.db
    .query("staffAccounts")
    .withIndex("by_username", (q) => q.eq("username", trimmed))
    .first();
  return byUsername?.username ?? null;
}

export const signInWithUsernamePassword = authMutation({
  args: { username: v.string(), password: v.string() },
  handler: async (ctx, { username, password }): Promise<SignInResult> => {
    // The login form accepts email or username; resolve to the auth
    // username before the credential check.
    const authUsername = await resolveLoginUsername(ctx, username);
    if (authUsername === null) {
      return {
        status: "error",
        userError: { error: "INVALID_CREDENTIALS" },
      };
    }
    const userId = await ctx.runQuery(
      components.authUsername.public.getUserIdByUsername,
      { username: authUsername },
    );
    if (userId === null) {
      return {
        status: "error",
        userError: { error: "USER_NOT_FOUND" },
      };
    }

    // Disabled staff accounts (and auth users with no staff profile) can't
    // sign in.
    const staffAccount = await ctx.db
      .query("staffAccounts")
      .withIndex("by_userId", (q) => q.eq("userId", userId as Id<"users">))
      .first();
    if (staffAccount === null || staffAccount.status === "disabled") {
      return {
        status: "error",
        userError: { error: "USER_NOT_FOUND" },
      };
    }

    const verifyResult = await ctx.runMutation(
      components.authPassword.public.verifyPassword,
      { userId, password },
    );
    if (!verifyResult.success) {
      return { status: "error", userError: verifyResult.userError };
    }

    const tokens = await ctx.convexAuth.completeSignIn({
      userId,
      profile: {},
      authenticatedBy: components.authPassword,
    });
    return { status: "complete", tokens };
  },
});

// One-time root bootstrap: creates the single super-admin account from the
// SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD deployment env vars. Run once
// with `npx convex run auth:bootstrapSuperAdmin`; it refuses to run again
// once a claimed super-admin exists. The email doubles as the login
// username. Nobody — including admins — can create or assign this role
// through the staff mutations.
export const bootstrapSuperAdmin = authMutation({
  args: {},
  handler: async (ctx) => {
    const email = env.SUPER_ADMIN_EMAIL;
    const password = env.SUPER_ADMIN_PASSWORD;
    if (email === undefined || password === undefined) {
      throw new Error(
        "SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD must be set on the deployment",
      );
    }

    const existing = await ctx.db
      .query("staffAccounts")
      .withIndex("by_status", (q) => q.eq("status", "claimed"))
      .filter((q) => q.eq(q.field("role"), "super-admin"))
      .first();
    if (existing !== null) {
      return { status: "already_exists" as const };
    }

    const passwordError = validatePasswordFormat(password);
    if (passwordError !== null) {
      throw new Error(
        `SUPER_ADMIN_PASSWORD rejected: ${passwordError.error}`,
      );
    }

    // A previous wipe may have left an orphaned auth username behind; free
    // it so setUsername below doesn't fail with USERNAME_TAKEN.
    const takenBy = await ctx.runQuery(
      components.authUsername.public.getUserIdByUsername,
      { username: email },
    );
    if (takenBy !== null) {
      await ctx.runMutation(
        components.authUsername.public.deleteUsername,
        { userId: takenBy },
      );
    }

    const accountId = await ctx.db.insert("staffAccounts", {
      username: email,
      displayName: "Super Admin",
      email,
      role: "super-admin",
      status: "available",
    });

    const tokens = await ctx.convexAuth.completeSignUp({
      profile: {},
      authenticatedBy: components.authPassword,
    });
    const userId = tokens.userId as Id<"users">;

    const setUsernameResult = await ctx.runMutation(
      components.authUsername.public.setUsername,
      { userId: tokens.userId, username: email },
    );
    const setResult = setUsernameResult.success
      ? await ctx.runMutation(
          components.authPassword.public._internal_dangerous_setPassword,
          { userId: tokens.userId, password, minimumLength: MIN_PASSWORD_LENGTH },
        )
      : null;

    if (!setUsernameResult.success || setResult === null || !setResult.success) {
      await ctx.db.delete("staffAccounts", accountId);
      throw new Error("Failed to provision the super-admin credentials");
    }

    await ctx.db.patch("staffAccounts", accountId, {
      status: "claimed",
      userId,
      claimedAt: Date.now(),
    });
    await ctx.db.patch("users", userId, {
      displayName: "Super Admin",
      role: "super-admin",
      isActive: true,
    });

    return { status: "complete" as const };
  },
});

export const changePassword = authMutation({
  args: {
    currentPassword: v.string(),
    newPassword: v.string(),
    signOutOtherSessions: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { currentPassword, newPassword, signOutOtherSessions = false },
  ): Promise<ChangePasswordResult> => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return { success: false, userError: { error: "NOT_LOGGED_IN" } };
    }

    // Validate the new password before verifying the current one, so invalid
    // new passwords are ignored by the rate limit.
    const newPasswordError = validatePasswordFormat(newPassword);
    if (newPasswordError !== null) {
      return { success: false, userError: newPasswordError };
    }

    const verifyResult = await ctx.runMutation(
      components.authPassword.public.verifyPassword,
      { userId, password: currentPassword },
    );
    if (!verifyResult.success) {
      if (verifyResult.userError.error === "RATE_LIMITED") {
        return { success: false, userError: verifyResult.userError };
      }
      // Format errors on the current password are reported as
      // INVALID_CREDENTIALS so the user doesn't think the new password
      // is the problem.
      return {
        success: false,
        userError: { error: "INVALID_CREDENTIALS" },
      };
    }

    const setResult = await ctx.runMutation(
      components.authPassword.public._internal_dangerous_setPassword,
      {
        userId,
        password: newPassword,
        minimumLength: MIN_PASSWORD_LENGTH,
      },
    );
    if (!setResult.success) {
      // Only reachable for checks we don't pre-validate (common passwords).
      return { success: false, userError: setResult.userError };
    }

    // The current password was just verified, so the caller owns this
    // session: sign out the user's other sessions if requested.
    if (signOutOtherSessions) {
      await ctx.convexAuth.revokeOtherSessions();
    }
    return { success: true };
  },
});
