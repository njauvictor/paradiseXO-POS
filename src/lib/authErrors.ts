import type {
  SignInWithUsernamePasswordResult,
  SignUpWithUsernamePasswordResult,
} from "@convex-dev/auth/methods/username-password/react";

export type SignInUserError = Extract<
  SignInWithUsernamePasswordResult,
  { status: "error" }
>["userError"];

export type SignUpUserError = Extract<
  SignUpWithUsernamePasswordResult,
  { status: "error" }
>["userError"];

export function signInErrorMessage(userError: SignInUserError): string {
  switch (userError.error) {
    case "USER_NOT_FOUND":
      return "No active account for that username. Sign up first if you're new staff.";
    case "INVALID_CREDENTIALS":
      return "Incorrect password.";
    case "PASSWORD_TOO_SHORT":
      return `Password must be at least ${userError.minimumLength} characters.`;
    case "PASSWORD_TOO_LONG":
      return `Password must be at most ${userError.maximumLength} characters.`;
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return "Password can't start or end with whitespace.";
    case "RATE_LIMITED":
      return `Too many attempts. Try again in ${Math.ceil(userError.retryAfterMs / 1000)} seconds, or use password reset.`;
    case "OTHER_ERROR":
      // The mutation threw unexpectedly; the original error is
      // available on `cause` if you want to log or inspect it.
      console.error("Sign-in failed:", userError.cause);
      return "Something went wrong. Please try again.";
    default:
      userError satisfies never;
      console.error("Sign-in failed:", userError);
      return "Something went wrong. Please try again.";
  }
}

export function signUpErrorMessage(userError: SignUpUserError): string {
  switch (userError.error) {
    case "USERNAME_TAKEN":
      return "That username isn't available. Pick one of the available staff usernames.";
    case "USERNAME_TOO_SHORT":
      return `Username must be at least ${userError.minimumLength} characters.`;
    case "USERNAME_TOO_LONG":
      return `Username must be at most ${userError.maximumLength} characters.`;
    case "USERNAME_HAS_SURROUNDING_WHITESPACE":
      return "Username can't start or end with whitespace.";
    case "USERNAME_HAS_INVALID_CHARACTERS":
      return "Username contains characters that aren't allowed.";
    case "PASSWORD_TOO_SHORT":
      return `Password must be at least ${userError.minimumLength} characters.`;
    case "PASSWORD_TOO_LONG":
      return `Password must be at most ${userError.maximumLength} characters.`;
    case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
      return "Password can't start or end with whitespace.";
    case "PASSWORD_TOO_COMMON":
      return "This password is one of the most commonly used passwords. Please choose a different one.";
    case "OTHER_ERROR":
      // The mutation threw unexpectedly; the original error is
      // available on `cause` if you want to log or inspect it.
      console.error("Sign-up failed:", userError.cause);
      return "Something went wrong. Please try again.";
    default:
      userError satisfies never;
      console.error("Sign-up failed:", userError);
      return "Something went wrong. Please try again.";
  }
}
