import { useMutation, useQuery, useConvexAuth } from "convex/react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import {
  firstZodMessage,
  tempPasswordSchema,
} from "#/lib/validation";
import { Button } from "#/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) {
    return String(cause.data);
  }
  console.error(cause);
  return "Something went wrong. Please try again.";
}

export function AdminPanel() {
  const { isAuthenticated } = useConvexAuth();
  const dashboard = useQuery(
    api.admin.dashboard,
    isAuthenticated ? {} : "skip",
  );

  const completeReset = useMutation(api.passwordResets.complete);
  const cancelReset = useMutation(api.passwordResets.cancel);

  const [tempPasswords, setTempPasswords] = useState<Record<string, string>>(
    {},
  );
  const [resetErrors, setResetErrors] = useState<Record<string, string>>({});
  const [resetDone, setResetDone] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (dashboard === undefined) {
    return (
      <main className="p-6">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </main>
    );
  }
  const { profile, accounts, pendingResets } = dashboard;
  if (
    profile === null ||
    !["admin", "super-admin"].includes(profile.role)
  ) {
    return (
      <main className="p-6">
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Admins only.</p>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
        <p className="text-sm text-muted-foreground">
          Signed in as {profile.displayName} ({profile.username})
        </p>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Staff accounts</CardTitle>
            <CardDescription>
              {accounts.length} account(s) — manage users, roles, status and
              POS PINs.
            </CardDescription>
          </div>
          <Button asChild>
            <Link to="/admin/users">Manage users</Link>
          </Button>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Password reset requests</CardTitle>
          <CardDescription>
            Set a temporary password and give it to the staff member in person.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {pendingResets.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No pending requests.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {pendingResets.map((r) => {
                const err = resetErrors[r._id];
                return (
                  <li key={r._id}>
                    <Card>
                      <CardHeader className="pb-3">
                        <div className="flex items-center justify-between">
                          <CardTitle className="font-mono text-base">
                            {r.username}
                          </CardTitle>
                          <span className="text-xs text-muted-foreground">
                            {new Date(r.requestedAt).toLocaleString()}
                          </span>
                        </div>
                      </CardHeader>
                      <CardContent>
                        <form
                          className="flex flex-wrap items-end gap-3"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const parsed = tempPasswordSchema.safeParse(
                              tempPasswords[r._id] ?? "",
                            );
                            if (!parsed.success) {
                              setResetErrors((s) => ({
                                ...s,
                                [r._id]: firstZodMessage(parsed.error),
                              }));
                              return;
                            }
                            setPending(true);
                            try {
                              const result = await completeReset({
                                requestId: r._id,
                                newPassword: parsed.data,
                              });
                              if (result.success) {
                                setTempPasswords((s) => ({
                                  ...s,
                                  [r._id]: "",
                                }));
                                setResetErrors((s) => ({ ...s, [r._id]: "" }));
                                setResetDone(
                                  `Password reset for ${r.username}. Give them the temporary password in person.`,
                                );
                              } else {
                                setResetErrors((s) => ({
                                  ...s,
                                  [r._id]: result.message,
                                }));
                              }
                            } catch (cause) {
                              setResetErrors((s) => ({
                                ...s,
                                [r._id]: errorText(cause),
                              }));
                            } finally {
                              setPending(false);
                            }
                          }}
                        >
                          <div className="flex flex-col gap-1.5">
                            <Label
                              htmlFor={`temp-${r._id}`}
                              className="text-xs text-muted-foreground"
                            >
                              Temporary password
                            </Label>
                            <Input
                              id={`temp-${r._id}`}
                              type="password"
                              autoComplete="new-password"
                              className="w-52"
                              value={tempPasswords[r._id] ?? ""}
                              onChange={(e) =>
                                setTempPasswords((s) => ({
                                  ...s,
                                  [r._id]: e.target.value,
                                }))
                              }
                              required
                              disabled={pending}
                            />
                          </div>
                          <Button type="submit" disabled={pending}>
                            Set temporary password
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={pending}
                            onClick={async () => {
                              try {
                                await cancelReset({ requestId: r._id });
                              } catch (cause) {
                                setResetErrors((s) => ({
                                  ...s,
                                  [r._id]: errorText(cause),
                                }));
                              }
                            }}
                          >
                            Dismiss
                          </Button>
                        </form>
                        {err ? (
                          <p
                            role="alert"
                            className="mt-2 text-sm text-destructive"
                          >
                            {err}
                          </p>
                        ) : null}
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
          {resetDone ? (
            <p className="mt-3 text-sm text-emerald-600">{resetDone}</p>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
