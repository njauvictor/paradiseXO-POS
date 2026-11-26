
import { useSignInWithUsernamePassword } from "@convex-dev/auth/methods/username-password/react";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { api } from "../../convex/_generated/api";
import { signInErrorMessage } from "#/lib/authErrors";
import { firstZodMessage, loginSchema } from "#/lib/validation";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function LogIn() {
  const { signIn, pending } = useSignInWithUsernamePassword(api.auth);
  const navigate = useNavigate();

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (pending) return;

    setError(null);

    const parsed = loginSchema.safeParse({ username, password });

    if (!parsed.success) {
      setError(firstZodMessage(parsed.error));
      setPassword("");
      return;
    }

    try {
      const result = await signIn(parsed.data);

      // Clear the password immediately after authentication.
      setPassword("");
      setShowPassword(false);

      if (result.status === "complete") {
        navigate({ to: "/" });
        return;
      }

      setError(signInErrorMessage(result.userError));
    } catch {
      setPassword("");
      setError("Unable to sign in. Please check your connection and try again.");
    }
  };

  return (
    <main className="relative flex min-h-svh items-center justify-center overflow-hidden bg-secondary px-4 py-10">
  
      <div className="relative z-10 w-full max-w-md">
            <Card className="border-border/70 shadow-xl shadow-black/[0.04]">
          <CardHeader className="space-y-1 pb-6">
            <CardTitle className="text-2xl">Sign in to your account</CardTitle>
            <CardDescription>
              Enter your credentials below to access your account.
            </CardDescription>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Username */}
              <div className="space-y-2">
                <Label htmlFor="username">
                  Email or username
                </Label>

                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />

                  <Input
                    id="username"
                    name="username"
                    type="text"
                    placeholder="Enter your email or username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete="username"
                    required
                    disabled={pending}
                    className="h-11 pl-10"
                  />
                </div>
              </div>

              {/* Password */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Password</Label>

                  <a
                    href="/password-reset"
                    className="text-xs font-medium text-primary transition-colors hover:underline"
                  >
                    Forgot password?
                  </a>
                </div>

                <div className="relative">
                  <LockKeyhole className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />

                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                    disabled={pending}
                    className="h-11 pl-10 pr-11"
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    disabled={pending}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                  >
                    {showPassword ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Error */}
              {error && (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {/* Submit */}
              <Button
                type="submit"
                disabled={pending}
                className="h-11 w-full gap-2 font-semibold"
              >
                {pending ? (
                  <>
                    <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />
                    Signing you in...
                  </>
                ) : (
                  <>
                    Sign in
                    <ArrowRight className="size-4" />
                  </>
                )}
              </Button>
            </form>

            {/* Sign up */}
            <div className="mt-6 border-t pt-6 text-center">
              <p className="text-sm text-muted-foreground">
                Don't have an account?{" "}
                <a
                  href="/signUp"
                  className="font-semibold text-primary transition-colors hover:underline"
                >
                  Create an account
                </a>
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Security note */}
        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="size-4" />
          <span>Your account is protected with secure authentication.</span>
        </div>
      </div>
    </main>
  );
}
