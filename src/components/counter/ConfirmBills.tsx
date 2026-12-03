import * as React from "react"
import { useConvex, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconArmchair,
  IconCash,
  IconCreditCard,
  IconDeviceMobile,
  IconSearch,
  IconX,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents, formatDateTime } from "#/lib/format"
import { printBillSlipById } from "#/lib/slipPrint"
import type { PosPendingBill } from "#/components/pos/posShared"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "#/lib/utils"
import { ReturnRequestsPanel } from "@/components/counter/ReturnRequestsPanel"
import { WastageRequestsPanel } from "@/components/counter/WastageRequestsPanel"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

const METHOD_STYLE: Record<string, { label: string; className: string }> = {
  cash: {
    label: "CASH",
    className: "border-transparent bg-emerald-600 text-white",
  },
  card: {
    label: "CARD",
    className: "border-transparent bg-sky-600 text-white",
  },
  mobile: {
    label: "M-PESA",
    className: "border-transparent bg-violet-600 text-white",
  },
  other: {
    label: "OTHER",
    className: "border-transparent bg-zinc-500 text-white",
  },
}

const METHOD_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  cash: IconCash,
  card: IconCreditCard,
  mobile: IconDeviceMobile,
}

const METHOD_FILTERS = ["all", "cash", "card", "mobile", "other"] as const

const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/

type PendingPayment = PosPendingBill["payments"][number]

// One card per BILL — every pending payment on it is confirmed together.
interface BillGroup {
  billId: Id<"bills">
  billNumber: string
  customerName?: string
  tableNumber?: string
  tableName?: string
  section?: string
  type: string
  waiterName: string
  payments: PendingPayment[]
  pendingCents: number
  hasMobile: boolean
  methodTotals: { method: string; cents: number }[]
  requestedByNames: string[]
  latestAt: number
}

interface MpesaEntry {
  code: string
  time: string
}

// Waiter-sent payments waiting for the counter to confirm the money
// actually arrived — one card per bill, one Confirm settles the whole bill.
export function ConfirmBills({ sessionToken }: { sessionToken?: string }) {
  const pending = useQuery(
    api.sales.pendingBillPayments,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosPendingBill[] | undefined

  const returnRequests = useQuery(
    api.sales.listReturnRequests,
    sessionToken !== undefined
      ? { sessionToken, status: "pending" as const, limit: 100 }
      : "skip",
  ) as unknown[] | undefined

  const convex = useConvex()
  const confirmBillPayment = useMutation(api.sales.confirmBillPayment)
  const [busyBillId, setBusyBillId] = React.useState<Id<"bills"> | null>(null)

  // Search + filters
  const [query, setQuery] = React.useState("")
  const [methodFilter, setMethodFilter] =
    React.useState<(typeof METHOD_FILTERS)[number]>("all")
  const [waiterFilter, setWaiterFilter] = React.useState("all")

  // M-Pesa verification input per BILL: { code, time }
  const [mpesaInfo, setMpesaInfo] = React.useState<
    Record<string, MpesaEntry>
  >({})

  // Group pending payments by bill — confirmation is per bill, not per order.
  const groups = React.useMemo<BillGroup[]>(() => {
    if (pending === undefined) return []
    const map = new Map<string, BillGroup>()
    for (const b of pending) {
      let g = map.get(b.billId)
      if (g === undefined) {
        g = {
          billId: b.billId,
          billNumber: b.billNumber,
          customerName: b.customerName,
          tableNumber: b.tableNumber,
          tableName: b.tableName,
          section: b.section,
          type: b.type,
          waiterName: b.waiterName,
          payments: [],
          pendingCents: 0,
          hasMobile: false,
          methodTotals: [],
          requestedByNames: [],
          latestAt: 0,
        }
        map.set(b.billId, g)
      }
      for (const p of b.payments) {
        g.payments.push(p)
        g.pendingCents += p.amountCents
        g.latestAt = Math.max(g.latestAt, p._creationTime)
        if (p.method === "mobile") g.hasMobile = true
        if (!g.requestedByNames.includes(p.requestedByName)) {
          g.requestedByNames.push(p.requestedByName)
        }
        const mt = g.methodTotals.find((m) => m.method === p.method)
        if (mt !== undefined) mt.cents += p.amountCents
        else g.methodTotals.push({ method: p.method, cents: p.amountCents })
      }
    }
    return [...map.values()]
  }, [pending])

  const waiters = React.useMemo(() => {
    const set = new Set(groups.map((g) => g.waiterName))
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [groups])

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return groups.filter((g) => {
      if (waiterFilter !== "all" && g.waiterName !== waiterFilter) return false
      if (methodFilter !== "all" && !g.methodTotals.some((m) => m.method === methodFilter)) {
        return false
      }
      if (!q) return true
      const hay = [
        g.billNumber,
        g.customerName ?? "",
        g.tableNumber ?? "",
        g.tableName ?? "",
        g.section ?? "",
        g.waiterName,
        ...g.requestedByNames,
        ...g.payments.flatMap((p) => [p.payerName ?? "", p.referenceCode ?? ""]),
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }, [groups, query, methodFilter, waiterFilter])

  // Client-side clash hint — the server still does the authoritative check.
  const codeClash = (billId: string, code: string): boolean => {
    const c = code.trim().toUpperCase()
    if (!c) return false
    // Same code typed into another bill's inputs
    for (const [k, v] of Object.entries(mpesaInfo)) {
      if (k !== billId && v.code.trim().toUpperCase() === c) return true
    }
    // A code already stored on any pending payment of ANOTHER bill
    for (const g of groups) {
      if (g.billId === billId) continue
      if (
        g.payments.some(
          (p) => p.referenceCode?.trim().toUpperCase() === c,
        )
      ) {
        return true
      }
    }
    return false
  }

  const setMpesa = (billId: string, patch: Partial<MpesaEntry>) => {
    setMpesaInfo((prev) => {
      const cur = prev[billId] ?? { code: "", time: "" }
      return {
        ...prev,
        [billId]: {
          code: patch.code ?? cur.code,
          time: patch.time ?? cur.time,
        },
      }
    })
  }

  const confirm = async (g: BillGroup) => {
    const key = g.billId
    const info = mpesaInfo[key] ?? { code: "", time: "" }
    const code = info.code.trim().toUpperCase()
    const time = info.time.trim()

    if (g.hasMobile) {
      if (!code || !time) {
        toast.error("Enter the M-Pesa code and time to confirm this bill.")
        return
      }
      if (!TIME_24H.test(time)) {
        toast.error("Enter the M-Pesa time in 24h HH:MM format.")
        return
      }
      if (codeClash(key, code)) {
        toast.error(`M-Pesa code ${code} is already used on another bill.`)
        return
      }
    }

    setBusyBillId(g.billId)
    try {
      // No paymentId/methods — confirms EVERY pending payment on the bill.
      await confirmBillPayment({
        sessionToken,
        billId: g.billId,
        ...(g.hasMobile
          ? { referenceCode: code, transactionAt: time }
          : {}),
      })
      void printBillSlipById(convex, g.billId, sessionToken, "receipt").catch(
        () => {},
      )
      setMpesaInfo((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      toast.success(`${g.billNumber} — bill confirmed`)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setBusyBillId(null)
    }
  }

  if (pending === undefined || returnRequests === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  }

  const hasFilters =
    query !== "" || methodFilter !== "all" || waiterFilter !== "all"

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700">
        Verify the money actually arrived (drawer, card terminal, M-Pesa SMS),
        then tap Confirm — one confirm settles the whole bill. M-Pesa needs
        the SMS code + time.
      </p>

      {/* Search + filters */}
      {groups.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="relative">
            <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search bill #, table, guest, waiter, M-Pesa code…"
              className="h-10 rounded-xl border-2 border-emerald-500 bg-white pl-9 pr-9 text-sm font-semibold text-zinc-900 transition-colors hover:border-orange-500 focus-visible:border-orange-500 focus-visible:ring-orange-500"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-zinc-400 hover:text-zinc-700"
              >
                <IconX className="size-4" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {METHOD_FILTERS.map((m) => {
              const active = methodFilter === m
              const label =
                m === "all" ? "All" : (METHOD_STYLE[m]?.label ?? m)
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethodFilter(m)}
                  className={cn(
                    "h-8 rounded-lg px-3 text-[11px] font-black uppercase tracking-wide transition-colors cursor-pointer",
                    active
                      ? m === "all"
                        ? "bg-zinc-900 text-white"
                        : METHOD_STYLE[m].className
                      : "border border-zinc-300 bg-white text-zinc-600 hover:border-zinc-400 hover:text-zinc-900",
                  )}
                >
                  {label}
                </button>
              )
            })}

            <select
              value={waiterFilter}
              onChange={(e) => setWaiterFilter(e.target.value)}
              className="ml-auto h-8 rounded-lg border border-zinc-300 bg-white px-2 text-[11px] font-black uppercase tracking-wide text-zinc-700"
            >
              <option value="all">All waiters</option>
              {waiters.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}

      {groups.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No payments waiting for confirmation.
        </p>
      ) : filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No bills match the current search/filters.
          {hasFilters ? (
            <button
              type="button"
              onClick={() => {
                setQuery("")
                setMethodFilter("all")
                setWaiterFilter("all")
              }}
              className="ml-2 font-black text-orange-600 underline cursor-pointer"
            >
              Clear
            </button>
          ) : null}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((g) => {
            const busy = busyBillId === g.billId
            const key = g.billId
            const info = mpesaInfo[key] ?? { code: "", time: "" }
            const clash = g.hasMobile && codeClash(key, info.code)
            const timeValid = TIME_24H.test(info.time)
            const ready =
              !g.hasMobile ||
              (info.code.trim() !== "" && timeValid && !clash)
            const who =
              g.customerName ??
              (g.tableNumber
                ? `Table ${g.tableNumber}${g.tableName ? ` · ${g.tableName}` : ""}${g.section ? ` · ${g.section}` : ""}`
                : g.type.replace("_", " ").toUpperCase())
            const primaryMethod = g.methodTotals[0]?.method ?? "other"
            const PrimaryIcon =
              METHOD_ICON[primaryMethod] ?? IconDeviceMobile
            return (
              <div
                key={key}
                className="flex flex-col gap-2.5 rounded-xl border bg-card px-4 py-3 sm:flex-row sm:items-center sm:gap-3"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <PrimaryIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-base font-black tracking-tight">
                        {g.waiterName}
                      </span>
                      <span className="truncate text-sm font-bold text-muted-foreground">
                        {who}
                      </span>
                      {g.methodTotals.map((m) => {
                        const style =
                          METHOD_STYLE[m.method] ?? METHOD_STYLE.other
                        return (
                          <Badge
                            key={m.method}
                            variant="outline"
                            className={cn(
                              "px-2 py-0.5 text-[10px] font-black tracking-wide",
                              style.className,
                            )}
                          >
                            {style.label} {formatCents(m.cents)}
                          </Badge>
                        )
                      })}
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-bold text-muted-foreground">
                      <span className="font-mono">{g.billNumber}</span>
                      {g.tableNumber ? (
                        <span className="flex items-center gap-1">
                          <IconArmchair className="size-3" />
                          T{g.tableNumber}
                          {g.section ? ` (${g.section})` : ""}
                        </span>
                      ) : null}
                      <span>
                        sent by {g.requestedByNames.join(", ")}
                      </span>
                      <span>{formatDateTime(g.latestAt)}</span>
                      {g.payments.some((p) => p.referenceCode) ? (
                        <span className="font-mono text-violet-700">
                          ref{" "}
                          {g.payments
                            .map((p) => p.referenceCode)
                            .filter(Boolean)
                            .join(", ")}
                        </span>
                      ) : null}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  <span className="text-base font-black tabular-nums">
                    {formatCents(g.pendingCents)}
                  </span>

                  {/* M-Pesa verification — one code + 24h time per bill */}
                  {g.hasMobile ? (
                    <>
                      <input
                        value={info.code}
                        onChange={(e) =>
                          setMpesa(key, {
                            code: e.target.value.toUpperCase().slice(0, 10),
                          })
                        }
                        placeholder="M-Pesa code"
                        inputMode="text"
                        autoComplete="off"
                        spellCheck={false}
                        className={cn(
                          "h-10 w-32 rounded-lg border-2 bg-white px-2.5 text-center font-mono text-sm font-black uppercase tracking-wider text-zinc-900 placeholder:font-sans placeholder:font-semibold placeholder:normal-case placeholder:tracking-normal placeholder:text-zinc-400 transition-colors hover:border-orange-500 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/30",
                          "border-emerald-500",
                          clash &&
                            "border-rose-500 hover:border-rose-500 focus:border-rose-500",
                        )}
                      />
                      <input
                        value={info.time}
                        onChange={(e) => {
                          // Force 24h HH:MM — digits only, colon auto-inserted.
                          const d = e.target.value
                            .replace(/\D/g, "")
                            .slice(0, 4)
                          const formatted =
                            d.length > 2
                              ? `${d.slice(0, 2)}:${d.slice(2)}`
                              : d
                          setMpesa(key, { time: formatted })
                        }}
                        placeholder="HH:MM"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={5}
                        className={cn(
                          "h-10 w-20 rounded-lg border-2 bg-white px-2 text-center font-mono text-sm font-black text-zinc-900 placeholder:font-sans placeholder:font-semibold placeholder:text-zinc-400 transition-colors",
                          info.time !== "" && !timeValid
                            ? "border-rose-500 hover:border-rose-500 focus:border-rose-500"
                            : "border-emerald-500 hover:border-orange-500 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/30",
                        )}
                      />
                      {clash ? (
                        <span className="text-[11px] font-black text-rose-600">
                          Code already used
                        </span>
                      ) : null}
                    </>
                  ) : null}

                  <Button
                    className={cn("font-black text-white", METHOD_STYLE[primaryMethod]?.className ?? METHOD_STYLE.other.className)}
                    disabled={busy || !ready}
                    onClick={() => void confirm(g)}
                  >
                    {busy ? "…" : "Confirm Bill"}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {(returnRequests?.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-[11px] font-black uppercase tracking-widest text-rose-600">
            Return requests ({returnRequests?.length})
          </p>
          <ReturnRequestsPanel sessionToken={sessionToken} />
        </div>
      ) : null}

      <WastageRequestsPanel sessionToken={sessionToken} />
    </div>
  )
}
