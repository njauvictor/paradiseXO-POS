import * as React from "react"
import { Link, useLocation } from "@tanstack/react-router"
import { useMutation, useQuery } from "convex/react"
import {
  IconChefHat,
  IconChevronDown,
  IconCircleCheck,
  IconClipboardCheck,
  IconClipboardList,
  IconLock,
  IconPlus,
  IconReceipt,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { PosBill } from "#/components/pos/posShared"
import { PosPinPad } from "#/components/PosPinPad"
import { ShiftBar } from "#/components/pos/ShiftBar"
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
  // Clears the saved order draft so the order form starts fresh.
  clearDraft?: boolean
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

  const unlocked = operator !== null && operator.role === expectedRole

  // New Order always starts with a clean form — drop the saved draft for
  // this operator before navigating to the order screen.
  const clearOrderDraft = () => {
    try {
      window.localStorage.removeItem(
        `pos-order-draft:${station}:${operator?.staffAccountId ?? "anon"}`,
      )
    } catch {
      // Storage unavailable
    }
  }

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

    const markActivity = () => {
      lastActivity.current = Date.now()
    }

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, markActivity, { passive: true })
    }

    const interval = setInterval(() => {
      if (Date.now() - lastActivity.current >= IDLE_TIMEOUT_MS) {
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

  const bills = useQuery(
    api.bills.listOpenBills,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosBill[] | undefined

  const incomingTransfers = useQuery(
    api.bills.listMyPendingBillTransfers,
    isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  )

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

  const unresolvedBills = (bills ?? []).filter((b) => b.status === "open")
    .length + (isWaiter ? (incomingTransfers?.length ?? 0) : 0)
  const pendingConfirm =
    !isWaiter && resolveStats !== undefined
      ? resolveStats.pendingPayments + resolveStats.pendingReturns
      : 0
  const queueLength = !isWaiter ? (dispatchQueue?.length ?? 0) : 0
  const pendingReturns = !isWaiter ? (returnRequests?.length ?? 0) : 0

  const waiterNavItems: NavItem[] = [
    { to: "/waiter/bills", label: "Bills", icon: IconReceipt, badge: unresolvedBills },
    { to: "/waiter/order", label: "New Order", icon: IconPlus, isAction: true, clearDraft: true },
  ]


  const counterNavItems: NavItem[] = [
    { to: "/counter/dispatch", label: "Dispatch", icon: IconChefHat, badge: queueLength },
    { to: "/counter/confirm", label: "Confirm", icon: IconCircleCheck, badge: pendingConfirm },
    { to: "/counter/bills", label: "Bills", icon: IconReceipt, badge: unresolvedBills },
    { to: "/counter/order", label: "New Order", icon: IconPlus, isAction: true, clearDraft: true },
  ]

  const mobileNavItems = isWaiter ? waiterNavItems : counterNavItems

  const getNavButtonClasses = (isActive: boolean, isAction = false) =>
    cn(
      "relative flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2.5 text-[12px] font-black uppercase tracking-wider transition-all cursor-pointer select-none",
      isActive
        ? "bg-emerald-500 text-white! shadow-lg shadow-emerald-500/30 ring-2 ring-emerald-400/50 scale-105 z-10 border-transparent hover:bg-emerald-500"
        : isAction
          ? "bg-orange-500/10 text-orange-600 border border-orange-500/40 hover:bg-orange-500/20 hover:text-orange-700 active:scale-95"
          : "bg-white/80 text-zinc-600 border border-zinc-300/80 hover:bg-white hover:text-zinc-800 active:scale-95",
    )


  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-zinc-50 text-zinc-900 select-none antialiased">
      {/* Top Header: Station Brand, In-Nav Action Buttons, & Security Controls */}
      <header className="sticky top-0 z-40 flex h-14 shrink-0 items-center justify-between border-b border-zinc-300 bg-zinc-50 px-2.5 sm:px-4 shadow-md gap-2">
        {/* Mobile Station Title */}
        {unlocked ? (
          <div className="flex md:hidden items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center rounded-lg bg-zinc-900 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-white shrink-0">
              {isWaiter ? "Waiter" : "Counter"}
            </span>
          </div>
        ) : null}

        {/* Center: Desktop In-Nav Action Buttons */}
        {unlocked ? (
          <nav
            className={cn(
              "hidden md:flex items-center gap-2 sm:gap-4 overflow-x-auto scrollbar-none min-w-0 flex-1 py-2 px-1",
              "justify-start",
            )}
          >
            {isWaiter ? (
              waiterNavItems.map((item) => {
                const Icon = item.icon
                const active = pathname === item.to || pathname.startsWith(`${item.to}/`)
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    search={
                      item.clearDraft
                        ? ({ nonce: Date.now() } as never)
                        : undefined
                    }
                    onClick={item.clearDraft ? clearOrderDraft : undefined}
                    className={getNavButtonClasses(active, item.isAction)}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span>{item.label}</span>
                    {(item.badge ?? 0) > 0 ? (
                      <span
                        className={cn(
                          "flex h-5 min-w-5 animate-pulse items-center justify-center rounded-full px-1.5 text-[11px] font-black shadow-xs",
                          active ? "bg-white text-red-600" : "bg-red-600 text-white",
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
                <Link
                  to="/counter/dispatch"
                  className={getNavButtonClasses(
                    pathname.startsWith("/counter/dispatch"),
                  )}
                >
                  <IconChefHat className="size-4 shrink-0" />
                  <span>Dispatch</span>
                  {queueLength > 0 ? (
                    <span
                      className={cn(
                        "flex h-5 min-w-5 animate-pulse items-center justify-center rounded-full px-1.5 text-[11px] font-black shadow-xs",
                        pathname.startsWith("/counter/dispatch")
                          ? "bg-white text-red-600"
                          : "bg-red-600 text-white",
                      )}
                    >
                      {queueLength}
                    </span>
                  ) : null}
                </Link>

                {/* Confirm */}
                <Link
                  to="/counter/confirm"
                  className={getNavButtonClasses(pathname === "/counter/confirm")}
                >
                  <IconClipboardCheck className="size-4 shrink-0" />
                  <span>Confirm</span>
                  {pendingConfirm > 0 ? (
                    <span
                      className={cn(
                        "flex h-5 min-w-5 animate-pulse items-center justify-center rounded-full px-1.5 text-[11px] font-black shadow-xs",
                        pathname === "/counter/confirm"
                          ? "bg-white text-red-600"
                          : "bg-red-600 text-white",
                      )}
                    >
                      {pendingConfirm}
                    </span>
                  ) : null}
                </Link>

                {/* Bills */}
                <Link
                  to="/counter/bills"
                  className={getNavButtonClasses(
                    pathname.startsWith("/counter/bills"),
                  )}
                >
                  <IconReceipt className="size-4 shrink-0" />
                  <span>Bills</span>
                  {unresolvedBills > 0 ? (
                    <span
                      className={cn(
                        "flex h-5 min-w-5 animate-pulse items-center justify-center rounded-full px-1.5 text-[11px] font-black shadow-xs",
                        pathname.startsWith("/counter/bills")
                          ? "bg-white text-red-600"
                          : "bg-red-600 text-white",
                      )}
                    >
                      {unresolvedBills}
                    </span>
                  ) : null}
                </Link>
              </>
            )}
          </nav>
        ) : null}

        {/* Right: Operator, Menu & Lock Actions */}
        {unlocked ? (
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Shift register — start/end shift with cash reconciliation */}
            <ShiftBar sessionToken={sessionToken} />

            {/* Counter-only quick actions (desktop — mobile uses bottom bar) */}
            {!isWaiter ? (
              <div className="hidden md:flex items-center">
                {/* New Order */}
                <Link
                  to="/counter/order"
                  search={{ nonce: Date.now() }}
                  onClick={clearOrderDraft}
                  className={getNavButtonClasses(
                    pathname.startsWith("/counter/order"),
                    true,
                  )}
                >
                  <IconPlus className="size-4 stroke-[3] shrink-0" />
                  <span className="hidden sm:inline">New Order</span>
                </Link>
              </div>
            ) : null}

            {/* Operator Chip — name only, matches nav button size/roundness */}
            <div className="flex h-9 sm:h-10 items-center gap-1.5 sm:gap-2 rounded-lg border border-zinc-300/80 bg-white/80 px-2 sm:px-3 shadow-sm">
              <Link
                to={shiftPath}
                className="text-[11px] sm:text-[12px] font-black uppercase tracking-wider text-zinc-700 hover:text-emerald-700 transition-colors truncate max-w-[72px] sm:max-w-[130px]"
              >
                {operator.displayName}
              </Link>
              {!isWaiter ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      title="More"
                      className="flex size-6 cursor-pointer items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-200 hover:text-zinc-900"
                    >
                      <IconChevronDown className="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="w-56 rounded-xl border border-zinc-300 bg-white p-1 text-zinc-900 shadow-2xl"
                  >
                    <DropdownMenuItem asChild>
                      <Link
                        to="/counter/orders"
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-bold transition-colors cursor-pointer",
                          pathname.startsWith("/counter/orders")
                            ? "bg-orange-500/10 text-orange-700"
                            : "hover:bg-zinc-100 text-zinc-800",
                        )}
                      >
                        <span className="flex items-center gap-2">
                          <IconClipboardList className="size-4 text-zinc-500" />
                          Orders
                        </span>
                        {pendingReturns > 0 ? (
                          <span className="animate-pulse rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-black text-white">
                            {pendingReturns}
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
                            ? "bg-orange-500/10 text-orange-700"
                            : "hover:bg-zinc-100 text-zinc-800",
                        )}
                      >
                        <IconCircleCheck className="size-4 text-sky-700" />
                        Confirmed Audit History
                      </Link>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>

            {/* Immediate Lock Action (Compact to Fit) */}
            <Button
              variant="destructive"
              size="sm"
              className="h-9 sm:h-10 gap-1.5 rounded-xl bg-red-600 px-2.5 sm:px-5 text-xs font-black text-white hover:bg-red-500 active:scale-95 cursor-pointer"
              onClick={logout}
              title="Lock terminal"
            >
              <IconLock className="size-4" />
              <span className="hidden sm:inline">Lock</span>
            </Button>
          </div>
        ) : (
          <Badge
            variant="outline"
            className="gap-1.5 border-zinc-300 bg-white py-1 text-xs text-zinc-700 font-bold"
          >
            <span className="size-2 rounded-full bg-amber-400" />
            Terminal Locked
          </Badge>
        )}
      </header>

      {/* Main Workspace Area */}
      {unlocked ? (
        <>
          <main className="flex flex-1 flex-col overflow-hidden bg-zinc-50 text-zinc-900 min-h-0">
            <div className="flex h-full w-full flex-1 flex-col p-2.5 sm:p-4 min-h-0 overflow-y-auto">
              {children}
            </div>
          </main>

          {/* Mobile Bottom Navigation Bar */}
          <nav
            aria-label="Mobile navigation"
            className={cn(
              "md:hidden grid shrink-0 gap-1 border-t border-zinc-300 bg-white/95 backdrop-blur-sm px-1.5 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.06)] z-40",
              isWaiter ? "grid-cols-2" : "grid-cols-4",
            )}
          >
            {mobileNavItems.map((item) => {
              const Icon = item.icon
              const active = pathname === item.to || pathname.startsWith(`${item.to}/`)
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  search={
                    item.clearDraft
                      ? ({ nonce: Date.now() } as never)
                      : undefined
                  }
                  onClick={item.clearDraft ? clearOrderDraft : undefined}
                  className={cn(
                    "relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 px-1 text-[10px] font-black uppercase tracking-wide transition-all active:scale-95",
                    active
                      ? "bg-emerald-500 text-white! shadow-md shadow-emerald-500/25"
                      : item.isAction
                        ? "bg-orange-500/10 text-orange-600"
                        : "text-zinc-600 hover:bg-zinc-100",
                  )}
                >
                  <div className="relative">
                    <Icon className="size-5 shrink-0" />
                    {(item.badge ?? 0) > 0 ? (
                      <span
                        className={cn(
                          "absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[9px] font-black shadow-xs",
                          active ? "bg-white text-red-600" : "bg-red-600 text-white",
                        )}
                      >
                        {item.badge}
                      </span>
                    ) : null}
                  </div>
                  <span className="truncate max-w-full leading-none">{item.label}</span>
                </Link>
              )
            })}
          </nav>
        </>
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
