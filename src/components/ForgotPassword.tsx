import { useMutation } from "convex/react";
import { useState } from "react";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import { firstZodMessage, resetRequestSchema } from "#/lib/validation";

export function ForgotPassword() {
  const requestReset = useMutation(api.passwordResets.request);
  const [username, setUsername] = useState("");
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (sent) {
    return (
      <>
        <h1>Password reset requested</h1>
        <p>
          If an account exists for that email or username, your administrator
          has been notified. They will set a temporary password — sign in with
          it and change your password right away.
        </p>
        <p>
          <a href="/login">Back to sign in</a>
        </p>
      </>
    );
  }

  return (
    <>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          const parsed = resetRequestSchema.safeParse({ username });
          if (!parsed.success) {
            setError(firstZodMessage(parsed.error));
            return;
          }
          setPending(true);
          try {
            await requestReset({ username: parsed.data.username });
            setSent(true);
          } catch (cause) {
            console.error("Password reset request failed:", cause);
            setError(
              cause instanceof ConvexError
                ? String(cause.data)
                : "Something went wrong. Please try again.",
            );
          } finally {
            setPending(false);
          }
        }}
      >
        <h1>Reset your password</h1>
        <p>
          Enter your email or username and an administrator will set a
          temporary password for you.
        </p>
        <label htmlFor="username">
          Email or username
          <input
            id="username"
            name="username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
            disabled={pending}
          />
        </label>
        {error ? (
          <p role="alert">
            <strong>{error}</strong>
          </p>
        ) : null}
        <button type="submit" disabled={pending}>
          {pending ? "Requesting…" : "Request password reset"}
        </button>
      </form>
      <p>
        <a href="/login">Back to sign in</a>
      </p>
    </>
  );
}
