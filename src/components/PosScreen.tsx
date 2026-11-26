import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { useMutation, useQuery } from "convex/react";
import { LogOut, Timer } from "lucide-react";
import { api } from "../../convex/_generated/api";
import { PosPinPad } from "#/components/PosPinPad";
import { MyShiftsMenu } from "#/components/pos/MyShiftsMenu";
import { clearPosOperator, getPosOperator } from "#/lib/posOperator";
import type { PosOperator } from "#/lib/posOperator";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";

const IDLE_TIMEOUT_MS = 30_000;
const WARNING_THRESHOLD_S = 10;
const ACTIVITY_EVENTS = [
  "keydown",
  "mousedown",
  "pointerdown",
  "touchstart",
  "wheel",
] as const;

export function PosScreen({
  title,
  role,
  roles,
  nav,
  children,
}: {
  title: string;
  role?: string;
  roles?: string[];
  nav?: ReactNode;
  children?: ReactNode;
}) {
  const [operator, setOperator] = useState<PosOperator | null>(() =>
    getPosOperator()
  );
  const { pathname } = useLocation();
  const shiftPath = pathname.startsWith("/counter")
    ? "/counter/shift"
    : "/waiter/shift";
  const [secondsLeft, setSecondsLeft] = useState<number>(
    IDLE_TIMEOUT_MS / 1000
  );

  const unlocked =
    operator !== null &&
    (operator.role === role || (roles?.includes(operator.role) ?? false));
  const lastActivity = useRef(Date.now());
  const endSession = useMutation(api.pins.endSession);

  // Full logout: revoke the server-side POS session so the token dies
  // immediately (not just hidden client-side), then drop the operator.
  // Used by both the Lock button and the 30s idle auto-lock.
  const logout = useCallback(() => {
    const token = getPosOperator()?.sessionToken;
    if (token !== undefined) {
      void endSession({ sessionToken: token }).catch(() => {
        // Best-effort — the session also expires on its own TTL.
      });
    }
    clearPosOperator();
    // Drop any unsent draft cart too — on a shared terminal the next
    // operator must never see the previous user's in-progress order.
    try {
      window.localStorage.removeItem("pos-draft-lines:waiter");
      window.localStorage.removeItem("pos-draft-lines:counter");
      window.localStorage.removeItem("pos-draft-bill:waiter");
      window.localStorage.removeItem("pos-draft-bill:counter");
    } catch {
      // Storage unavailable — nothing to clear.
    }
    setOperator(null);
  }, [endSession]);

  // Liveness check for the POS session — reactive, so it fires the moment
  // the token is revoked (re-login on another terminal) or the account is
  // disabled, instead of every query erroring with "session expired".
  const sessionValid = useQuery(
    api.pins.checkSession,
    unlocked && operator?.sessionToken !== undefined
      ? { sessionToken: operator.sessionToken }
      : "skip",
  )

  useEffect(() => {
    if (sessionValid === false) logout()
  }, [sessionValid, logout])

  // Wall-clock expiry — the session row still exists after expiresAt, so
  // the reactive check can't see it; lock exactly at the TTL instead.
  useEffect(() => {
    const expiresAt = operator?.sessionExpiresAt
    if (!unlocked || expiresAt === undefined) return
    const ms = expiresAt - Date.now()
    if (ms <= 0) {
      logout()
      return
    }
    const t = setTimeout(logout, ms)
    return () => clearTimeout(t)
  }, [unlocked, operator?.sessionExpiresAt, logout])

  // Auto-logout & live countdown after 30s of inactivity
  useEffect(() => {
    if (!unlocked) return;

    lastActivity.current = Date.now();
    setSecondsLeft(IDLE_TIMEOUT_MS / 1000);

    const markActivity = () => {
      lastActivity.current = Date.now();
    };

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, markActivity, { passive: true });
    }

    const interval = setInterval(() => {
      const elapsed = Date.now() - lastActivity.current;
      const remaining = Math.max(
        0,
        Math.ceil((IDLE_TIMEOUT_MS - elapsed) / 1000)
      );

      setSecondsLeft(remaining);

      if (elapsed >= IDLE_TIMEOUT_MS) {
        logout();
      }
    }, 500);

    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, markActivity);
      }
      clearInterval(interval);
    };
  }, [unlocked, logout]);

  const isExpiringSoon = unlocked && secondsLeft <= WARNING_THRESHOLD_S;

  return (
    <div className="dark flex min-h-dvh w-full flex-col bg-zinc-950 text-zinc-100 select-none antialiased">
      {/* Persistent POS Top Bar */}
      <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between border-b border-zinc-800/80 bg-zinc-900/90 text-zinc-100 backdrop-blur-xl shadow-lg px-4 sm:px-6">
        {/* Left: Station Title */}
        <div className="flex items-center gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-extrabold tracking-tight text-zinc-100 sm:text-lg">
                {title}
              </h1>
            </div>
            <p className="text-xs text-zinc-400">
              {unlocked ? "Terminal Active" : "Terminal Locked"}
            </p>
          </div>
        </div>

        {/* Center: Station Nav (waiter views, shift, new order…) */}
        {unlocked && nav ? (
          <div className="flex min-w-0 flex-1 items-center justify-start gap-1 overflow-x-auto px-1 xl:justify-center xl:gap-1.5 xl:px-2">
            {nav}
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {/* Right: Operator Pill, Idle Warning & Touch Lock Button */}
        {unlocked ? (
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Idle Countdown Indicator (only turns urgent in last 10s) */}
            <div
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors ${
                isExpiringSoon
                  ? "animate-pulse border-destructive/50 bg-destructive/20 text-destructive"
                  : "border-zinc-800 bg-zinc-800/80 text-zinc-300"
              }`}
              title="Auto-lock timer"
            >
              <Timer className="size-3.5" />
              <span>{secondsLeft}s</span>
            </div>

            {/* Active Operator Chip */}
            <div className="hidden items-center gap-2.5 rounded-full border border-zinc-800 bg-zinc-800/70 py-1 pl-1 pr-3 text-xs shadow-xs md:flex">
              {operator.photoUrl ? (
                <img
                  src={operator.photoUrl}
                  alt={operator.displayName}
                  className="size-9 rounded-full border border-zinc-700 object-cover"
                />
              ) : (
                <span className="flex size-9 items-center justify-center rounded-full bg-primary/15 text-sm font-black text-primary">
                  {operator.displayName.charAt(0).toUpperCase()}
                </span>
              )}
              <Link
                to={shiftPath}
                className="text-base font-extrabold tracking-tight text-zinc-100 underline-offset-2 hover:text-primary hover:underline"
              >
                {operator.displayName}
              </Link>
              <MyShiftsMenu
                sessionToken={operator.sessionToken}
                shiftPath={shiftPath}
              />
            </div>

            {/* Immediate Lock / Switch Operator Action */}
            <Button
              variant="destructive"
              size="default"
              className="h-10 animate-pulse gap-2 px-5 text-xs font-black shadow-lg shadow-destructive/40 ring-2 ring-red-400/60 active:scale-[0.98] cursor-pointer"
              onClick={logout}
            >
              <LogOut className="size-4" />
              <span>Lock</span>
            </Button>
          </div>
        ) : (
          <Badge variant="outline" className="gap-1.5 border-zinc-700 bg-zinc-800/80 py-1 text-xs text-zinc-300">
            <span className="size-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]" />
            Awaiting PIN
          </Badge>
        )}
      </header>

      {/* Main Area: Background image for Login POS screen, pure Black screen for inside */}
      {unlocked ? (
        <main className="flex flex-1 flex-col bg-black text-zinc-100 min-h-0">
          <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col p-3 sm:p-5 min-h-0">
            {children ?? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/80 p-8 text-center shadow-lg">
                <p className="text-base font-bold text-zinc-100">
                  {title} Workspace Ready
                </p>
                <p className="mt-1 text-sm text-zinc-400">
                  No modules mounted yet.
                </p>
              </div>
            )}
          </div>
        </main>
      ) : (
        <main
          className="relative flex flex-1 flex-col items-center justify-center bg-cover bg-center bg-no-repeat bg-fixed p-4"
          style={{ backgroundImage: "url('/bar.webp')" }}
        >
          {/* Ambient overlay over bar image for contrast & focus on PIN pad */}
          <div className="absolute inset-0 bg-black/45 pointer-events-none" />

          <div className="relative z-10 w-full max-w-md">
            <PosPinPad
              expectedRole={role}
              onSuccess={(op) => setOperator(op)}
            />
          </div>
        </main>
      )}
    </div>
  );
}
