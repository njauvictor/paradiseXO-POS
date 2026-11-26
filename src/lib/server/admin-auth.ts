import { ConvexError } from "convex/values";
import { api } from "../../../convex/_generated/api";
import { convex } from "#/lib/convexClient";

export type AdminProfile = {
  username: string;
  displayName: string;
  role:
    | "super-admin"
    | "admin"
    | "manager"
    | "supervisor"
    | "accountant"
    | "waiter"
    | "counter";
};

/**
 * Verifies the current Convex Auth session belongs to an admin and returns
 * their staff profile. Throws Error("UNAUTHORIZED") when signed out and
 * Error("FORBIDDEN") for non-admin users; infrastructure errors propagate.
 *
 * SSR note: Convex Auth tokens live in the browser (localStorage via
 * ConvexAuthProvider), so there is no session for the server to verify.
 * During SSR this returns null and the client-side beforeLoad/navigation
 * performs the real check. Convex queries remain the enforcement layer —
 * every admin function calls requireAdmin server-side regardless.
 */
export async function requireAdmin(): Promise<AdminProfile | null> {
  if (typeof window === "undefined") {
    return null;
  }

  // The auth token attaches asynchronously after login/navigation — retry
  // briefly so a "Not authenticated" during that window doesn't bounce a
  // signed-in admin to /login.
  let profile: AdminProfile | undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      profile = await convex.query(api.admin.whoami, {});
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      const unauthenticated =
        error instanceof ConvexError && String(error.data) === "Not authenticated";
      if (!unauthenticated || attempt === 5) break;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (lastError !== undefined) {
    const error = lastError;
    if (error instanceof ConvexError) {
      const data = String(error.data);
      if (data === "Not authenticated") {
        throw new Error("UNAUTHORIZED");
      }
      if (data === "Admin access required") {
        throw new Error("FORBIDDEN");
      }
    }
    throw error;
  }
  if (profile === undefined) {
    throw new Error("UNAUTHORIZED");
  }

  if (profile.role !== "admin" && profile.role !== "super-admin") {
    throw new Error("FORBIDDEN");
  }
  return profile;
}
