import * as React from "react"
import { Link, useLocation } from "@tanstack/react-router"
import { useMutation, useQuery } from "convex/react"
import {
  IconArmchair,
  IconChefHat,
  IconChevronDown,
  IconCircleCheck,
  IconClipboardCheck,
  IconClipboardList,
  IconLock,
  IconPlus,
  IconReceipt,
  IconClock,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { PosBill, PosOrder, PosTable } from "#/components/pos/posShared"
import { PosPinPad } from "#/components/PosPinPad"
import { MyShiftsMenu } from "#/components/pos/MyShiftsMenu"
import { clearPosOperator, getPosOperator } from "#/lib/posOperator"
import type { PosOperator } from "#/lib/posOperator"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "#/lib/utils"

const IDLE_TIMEOUT_MS = 35_000
const WARNING_THRESHOLD_S = 10
const ACTIVITY_EVENTS = [
  "keydown",
  "mousedown",
  "pointerdown",
  "touchstart",
  "wheel",
] as const

type Station = "waiter" | "counter"

interface NavItem {
  to: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  badge?: number
  isAction?: boolean
}

interface PosShellProps {
  station: Station
  children?: React.ReactNode
}

export function PosShell({ station, children }: PosShellProps) {
  const [operator, setOperator] = React.useState<PosOperator | null>(() =>
    getPosOperator(),
  )
  const { pathname } = useLocation()
  const isWaiter = station === "waiter"
  const expectedRole = station
  const shiftPath = isWaiter ? "/waiter/shift" : "/counter/shift"
  const [secondsLeft, setSecondsLeft] = React.useState<number>(
    IDLE_TIMEOUT_MS / 1000,
  )

  const unlocked = operator !== null && operator.role === expectedRole
  const lastActivity = React.useRef(Date.now())
  const endSession = useMutation(api.pins.endSession)

  // Full logout: clear memory operator first so subscribed queries switch to
  // "skip" and unsubscribe before endSession revokes the server token.
  const logout = React.useCallback(() => {
    const token = getPosOperator()?.sessionToken
    clearPosOperator()
    // Drop any ephemeral local storage keys just in case
    try {
      window.localStorage.removeItem("pos-draft-lines:waiter")
      window.localStorage.removeItem("pos-draft-lines:counter")
      window.localStorage.removeItem("pos-draft-bill:waiter")
      window.localStorage.removeItem("pos-draft-bill:counter")
    } catch {
      // Storage unavailable
    }
    setOperator(null)
    if (token !== undefined) {
      setTimeout(() => {
        void endSession({ sessionToken: token }).catch(() => {})
      }, 300)
    }
  }, [endSession])

  // Idle logout & countdown
  React.useEffect(() => {
    if (!unlocked) return

    lastActivity.current = Date.now()
    setSecondsLeft(IDLE_TIMEOUT_MS / 1000)

    const markActivity = () => {
      lastActivity.current = Date.now()
    }

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, markActivity, { passive: true })
    }

    const interval = setInterval(() => {
      const elapsed = Date.now() - lastActivity.current
      const remaining = Math.max(
        0,
        Math.ceil((IDLE_TIMEOUT_MS - elapsed) / 1000),
      )
      setSecondsLeft(remaining)

      if (elapsed >= IDLE_TIMEOUT_MS) {
        logout()
      }
    }, 500)

    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, markActivity)
      }
      clearInterval(interval)
    }
  }, [unlocked, logout])

  // Real-time badge indicators
  const sessionToken = unlocked ? operator?.sessionToken : undefined

  const tables = useQuery(
    api.tables.listTables,
    isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosTable[] | undefined

  const orders = useQuery(
    api.orders.myOrders,
    isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosOrder[] | undefined

  const bills = useQuery(
    api.bills.listOpenBills,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosBill[] | undefined

  const dispatchQueue = useQuery(
    api.orders.counterQueue,
    !isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  )
  const resolveStats = useQuery(
    api.sales.resolveStats,
    !isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  )
  const returnRequests = useQuery(
    api.sales.listReturnRequests,
    !isWaiter && sessionToken !== undefined
      ? { sessionToken, status: "pending" as const, limit: 100 }
      : "skip",
  )

  // Liveness check for the POS session — reactive, so it fires the moment
  // the token is revoked (re-login on another terminal) or the account is
  // disabled, instead of every query erroring with "session expired".
  const sessionValid = useQuery(
    api.pins.checkSession,
    unlocked && sessionToken !== undefined
      ? { sessionToken }
      : "skip",
  )

  React.useEffect(() => {
    if (sessionValid === false) logout()
  }, [sessionValid, logout])

  // Wall-clock expiry — the session row still exists after expiresAt, so
  // the reactive check can't see it; lock exactly at the TTL instead.
  React.useEffect(() => {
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

  const attentionTables = isWaiter
    ? (tables ?? []).filter((t) => t.status === "attention").length
    : 0
  const activeOrders = isWaiter
    ? (orders ?? []).filter((o) => o.status === "open" || o.status === "sent")
        .length
    : 0
  const unresolvedBills = (bills ?? []).filter((b) => b.status === "open")
    .length
  const pendingConfirm =
    !isWaiter && resolveStats !== undefined
      ? resolveStats.pendingPayments + resolveStats.pendingReturns
      : 0
  const queueLength = !isWaiter ? (dispatchQueue?.length ?? 0) : 0
  const pendingReturns = !isWaiter ? (returnRequests?.length ?? 0) : 0

  const waiterNavItems: NavItem[] = [
    { to: "/waiter/floor", label: "Floor", icon: IconArmchair, badge: attentionTables },
    { to: "/waiter/orders", label: "Orders", icon: IconClipboardList, badge: activeOrders },
    { to: "/waiter/bills", label: "Bills", icon: IconReceipt, badge: unresolvedBills },
    { to: "/waiter/order", label: "New Order", icon: IconPlus, isAction: true },
  ]

  const isConfirmActive =
    pathname === "/counter/confirm" || pathname === "/counter/confirmed"

  const isExpiringSoon = unlocked && secondsLeft <= WARNING_THRESHOLD_S

  const getNavButtonClasses = (isActive: boolean, isAction = false) =>
    cn(
      "relative flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-black uppercase tracking-wider transition-all cursor-pointer select-none",
      isActive
        ? "bg-orange-500 text-white shadow-lg shadow-orange-500/30 ring-2 ring-orange-400/50 scale-[1.15] z-10 border-transparent hover:bg-orange-500"
        : isAction
          ? "bg-emerald-600 text-white hover:bg-emerald-500 shadow-sm active:scale-95"
          : "bg-zinc-900/80 text-zinc-400 border border-zinc-800/80 hover:bg-zinc-850 hover:text-zinc-200 active:scale-95",
    )

  return (
    <div className="dark flex h-dvh w-full flex-col overflow-hidden bg-black text-zinc-100 select-none antialiased">
      {/* Top Header: Station Brand, In-Nav Action Buttons, & Security Controls */}
      <header className="sticky top-0 z-40 flex h-14 shrink-0 items-center justify-between border-b border-zinc-800/80 bg-zinc-950/95 px-2.5 sm:px-4 backdrop-blur-xl shadow-md gap-2">
        {/* Left: Station Identity */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex size-7 items-center justify-center rounded-lg bg-gradient-to-br from-emerald-500/20 to-violet-500/20 border border-emerald-500/30 text-emerald-400 font-black text-xs">
            {isWaiter ? "W" : "C"}
          </div>
          <div className="hidden md:block">
            <h1 className="text-xs font-black tracking-wider uppercase text-zinc-100">
              {isWaiter ? "Waiter POS" : "Counter POS"}
            </h1>
            <div className="flex items-center gap-1 text-[8px] text-zinc-400 font-bold">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  unlocked ? "bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]" : "bg-amber-400",
                )}
              />
              {unlocked ? "Ready" : "Locked"}
            </div>
          </div>
        </div>

        {/* Center: In-Nav Action Buttons (Compact to Fit) */}
        {unlocked ? (
          <nav className="flex items-center gap-3 sm:gap-5 overflow-x-auto scrollbar-none min-w-0 flex-1 justify-center py-2 px-2">
            {isWaiter ? (
              waiterNavItems.map((item) => {
                const Icon = item.icon
                const active = pathname === item.to || pathname.startsWith(`${item.to}/`)
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={getNavButtonClasses(active, item.isAction)}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span>{item.label}</span>
                    {(item.badge ?? 0) > 0 ? (
                      <span
                        className={cn(
                          "flex h-3.5 min-w-3.5 animate-pulse items-center justify-center rounded-full px-1 text-[9px] font-black shadow-xs",
                          active ? "bg-white text-orange-600" : "bg-rose-500 text-white",
                        )}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </Link>
                )
              })
            ) : (
              <>
                {/* Dispatch */}
                {(() => {
                  const active = pathname.startsWith("/counter/dispatch")
                  return (
                    <Link
                      to="/counter/dispatch"
                      className={getNavButtonClasses(active)}
                    >
                      <IconChefHat className="size-3.5 shrink-0" />
                      <span>Dispatch</span>
                      {queueLength > 0 ? (
                        <span
                          className={cn(
                            "flex h-3.5 min-w-3.5 animate-pulse items-center justify-center rounded-full px-1 text-[9px] font-black shadow-xs",
                            active ? "bg-white text-orange-600" : "bg-rose-500 text-white",
                          )}
                        >
                          {queueLength}
                        </span>
                      ) : null}
                    </Link>
                  )
                })()}

                {/* Orders */}
                {(() => {
                  const active = pathname.startsWith("/counter/orders")
                  return (
                    <Link
                      to="/counter/orders"
                      className={getNavButtonClasses(active)}
                    >
                      <IconClipboardList className="size-3.5 shrink-0" />
                      <span>Orders</span>
                      {pendingReturns > 0 ? (
                        <span
                          className={cn(
                            "flex h-3.5 min-w-3.5 animate-pulse items-center justify-center rounded-full px-1 text-[9px] font-black shadow-xs",
                            active ? "bg-white text-orange-600" : "bg-amber-500 text-white",
                          )}
                        >
                          {pendingReturns}
                        </span>
                      ) : null}
                    </Link>
                  )
                })()}

                {/* Confirm & Confirmed Dropdown Button */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className={getNavButtonClasses(isConfirmActive)}
                    >
                      <IconClipboardCheck
                        className={cn("size-3.5 shrink-0", isConfirmActive ? "text-white" : "text-emerald-400")}
                      />
                      <span>Confirm</span>
                      <IconChevronDown
                        className={cn("size-3", isConfirmActive ? "text-white" : "text-zinc-400")}
                      />
                      {pendingConfirm > 0 ? (
                        <span
                          className={cn(
                            "flex h-3.5 min-w-3.5 animate-pulse items-center justify-center rounded-full px-1 text-[9px] font-black shadow-xs",
                            isConfirmActive ? "bg-white text-orange-600" : "bg-rose-500 text-white",
                          )}
                        >
                          {pendingConfirm}
                        </span>
                      ) : null}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="center"
                    className="w-52 rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-zinc-100 shadow-2xl"
                  >
                    <DropdownMenuItem asChild>
                      <Link
                        to="/counter/confirm"
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer",
                          pathname === "/counter/confirm"
                            ? "bg-zinc-850 text-emerald-400"
                            : "hover:bg-zinc-900 text-zinc-200",
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <IconClipboardCheck className="size-4 text-emerald-400" />
                          <span>Pending Confirmations</span>
                        </div>
                        {pendingConfirm > 0 ? (
                          <span className="rounded-full bg-rose-500 px-1.5 py-0.2 text-[9px] font-black text-white">
                            {pendingConfirm}
                          </span>
                        ) : null}
                      </Link>
                    </DropdownMenuItem>

                    <DropdownMenuItem asChild>
                      <Link
                        to="/counter/confirmed"
                        className={cn(
                          "flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer",
                          pathname === "/counter/confirmed"
                            ? "bg-zinc-850 text-emerald-400"
                            : "hover:bg-zinc-900 text-zinc-200",
                        )}
                      >
                        <IconCircleCheck className="size-4 text-sky-400" />
                        <span>Confirmed Audit History</span>
                      </Link>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                {/* Bills */}
                {(() => {
                  const active = pathname.startsWith("/counter/bills")
                  return (
                    <Link
                      to="/counter/bills"
                      className={getNavButtonClasses(active)}
                    >
                      <IconReceipt className="size-3.5 shrink-0" />
                      <span>Bills</span>
                      {unresolvedBills > 0 ? (
                        <span
                          className={cn(
                            "flex h-3.5 min-w-3.5 animate-pulse items-center justify-center rounded-full px-1 text-[9px] font-black shadow-xs",
                            active ? "bg-white text-orange-600" : "bg-amber-500 text-white",
                          )}
                        >
                          {unresolvedBills}
                        </span>
                      ) : null}
                    </Link>
                  )
                })()}

                {/* New Order Button */}
                {(() => {
                  const active = pathname.startsWith("/counter/order")
                  return (
                    <Link
                      to="/counter/order"
                      className={getNavButtonClasses(active, true)}
                    >
                      <IconPlus className="size-3.5 stroke-[3] shrink-0" />
                      <span>New Order</span>
                    </Link>
                  )
                })()}
              </>
            )}
          </nav>
        ) : null}

        {/* Right: Security, Operator & Lock Actions (Smaller to Fit) */}
        {unlocked ? (
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Countdown Auto-Lock Pill */}
            <div
              className={cn(
                "hidden sm:flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-mono font-bold tabular-nums transition-colors h-6",
                isExpiringSoon
                  ? "animate-pulse border-rose-500/60 bg-rose-500/20 text-rose-300"
                  : "border-zinc-800 bg-zinc-900/80 text-zinc-400",
              )}
              title="Idle auto-lock timer"
            >
              <IconClock className="size-3" />
              <span>{secondsLeft}s</span>
            </div>

            {/* Operator Chip (Compact to Fit) */}
            <div className="flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/90 h-7 py-0 pl-0.5 pr-2 shadow-xs">
              {operator.photoUrl ? (
                <img
                  src={operator.photoUrl}
                  alt={operator.displayName}
                  className="size-5 rounded-full border border-zinc-700 object-cover"
                />
              ) : (
                <span className="flex size-5 items-center justify-center rounded-full bg-emerald-500/20 text-[9px] font-black text-emerald-400">
                  {operator.displayName.charAt(0).toUpperCase()}
                </span>
              )}
              <Link
                to={shiftPath}
                className="text-[11px] font-bold text-zinc-200 hover:text-emerald-400 transition-colors truncate max-w-[80px] sm:max-w-[120px]"
              >
                {operator.displayName}
              </Link>
              <MyShiftsMenu
                sessionToken={operator.sessionToken}
                shiftPath={shiftPath}
              />
            </div>

            {/* Immediate Lock Action (Compact to Fit) */}
            <Button
              variant="destructive"
              size="sm"
              className="h-10 animate-pulse gap-1.5 rounded-xl px-4 text-xs font-black shadow-lg shadow-rose-950/50 ring-2 ring-rose-400/60 active:scale-95 cursor-pointer"
              onClick={logout}
            >
              <IconLock className="size-4" />
              <span>Lock</span>
            </Button>
          </div>
        ) : (
          <Badge
            variant="outline"
            className="gap-1.5 border-zinc-800 bg-zinc-900 py-1 text-xs text-zinc-300 font-bold"
          >
            <span className="size-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]" />
            Terminal Locked
          </Badge>
        )}
      </header>

      {/* Main Workspace Area */}
      {unlocked ? (
        <main className="flex flex-1 flex-col overflow-hidden bg-black text-zinc-100 min-h-0">
          <div className="flex h-full w-full flex-1 flex-col p-2.5 sm:p-4 min-h-0 overflow-y-auto">
            {children}
          </div>
        </main>
      ) : (
        <main
          className="relative flex flex-1 flex-col items-center justify-center bg-cover bg-center bg-no-repeat bg-fixed p-4"
          style={{ backgroundImage: "url('/bar.webp')" }}
        >
          <div className="absolute inset-0 bg-black/45 pointer-events-none" />
          <div className="relative z-10 w-full max-w-sm">
            <PosPinPad
              expectedRole={expectedRole}
              onSuccess={(op) => setOperator(op)}
            />
          </div>
        </main>
      )}
    </div>
  )
}
