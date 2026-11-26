import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { PasswordSettings } from "#/components/PasswordSettings";
import { ForgotPassword } from "#/components/ForgotPassword";

export function PasswordReset() {
  return (
    <>
      <AuthLoading>
        <p>Loading…</p>
      </AuthLoading>
      <Unauthenticated>
        <ForgotPassword />
      </Unauthenticated>
      <Authenticated>
        <PasswordSettings />
      </Authenticated>
    </>
  );
}
