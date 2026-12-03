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
import { formatCents, formatDateTime } from "#/lib/format"
import { printBillSlipById } from "#/lib/slipPrint"
import type { PosPendingBill } from "#/components/pos/posShared"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "#/lib/utils"
import { ReturnRequestsPanel } from "@/components/counter/ReturnRequestsPanel"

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

function rowKey(billId: string, paymentId: string) {
  return `${billId}:${paymentId}`
}

type PendingPayment = PosPendingBill["payments"][number] & {
  billId: PosPendingBill["billId"]
  billNumber: string
  customerName?: string
  tableNumber?: string
  tableName?: string
  section?: string
  type: string
  waiterName: string
}

interface MpesaEntry {
  code: string
  time: string
}

// Waiter-sent payments waiting for the counter to confirm the money
// actually arrived — searchable/filterable list, one Confirm per payment.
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
  const [busyKey, setBusyKey] = React.useState<string | null>(null)

  // Search + filters
  const [query, setQuery] = React.useState("")
  const [methodFilter, setMethodFilter] =
    React.useState<(typeof METHOD_FILTERS)[number]>("all")
  const [waiterFilter, setWaiterFilter] = React.useState("all")

  // M-Pesa verification input per payment row: { code, time }
  const [mpesaInfo, setMpesaInfo] = React.useState<Record<string, MpesaEntry>>({})

  // Flatten to one row per pending payment.
  const rows = React.useMemo<PendingPayment[]>(() => {
    if (pending === undefined) return []
    const out: PendingPayment[] = []
    for (const b of pending) {
      for (const p of b.payments) {
        out.push({
          ...p,
          billId: b.billId,
          billNumber: b.billNumber,
          customerName: b.customerName,
          tableNumber: b.tableNumber,
          tableName: b.tableName,
          section: b.section,
          type: b.type,
          waiterName: b.waiterName,
        })
      }
    }
    return out
  }, [pending])

  const waiters = React.useMemo(() => {
    const set = new Set(rows.map((r) => r.waiterName))
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [rows])

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((r) => {
      if (methodFilter !== "all" && r.method !== methodFilter) return false
      if (waiterFilter !== "all" && r.waiterName !== waiterFilter) return false
      if (!q) return true
      const hay = [
        r.billNumber,
        r.customerName ?? "",
        r.tableNumber ?? "",
        r.tableName ?? "",
        r.section ?? "",
        r.waiterName,
        r.requestedByName,
        r.payerName ?? "",
        r.referenceCode ?? "",
      ]
        .join(" ")
        .toLowerCase()
      return hay.includes(q)
    })
  }, [rows, query, methodFilter, waiterFilter])

  // Client-side clash hint — the server still does the authoritative check.
  const codeClash = (key: string, code: string): boolean => {
    const c = code.trim().toUpperCase()
    if (!c) return false
    // A stored referenceCode on ANY other payment row clashes
    for (const r of rows) {
      if (rowKey(r.billId, r._id) !== key && r.referenceCode?.trim().toUpperCase() === c) {
        return true
      }
    }
    // Another row's typed code clashes
    for (const [k, v] of Object.entries(mpesaInfo)) {
      if (k !== key && v.code.trim().toUpperCase() === c) return true
    }
    return false
  }

  const setMpesa = (key: string, patch: Partial<MpesaEntry>) => {
    setMpesaInfo((prev) => {
      const cur = prev[key] ?? { code: "", time: "" }
      return {
        ...prev,
        [key]: {
          code: patch.code ?? cur.code,
          time: patch.time ?? cur.time,
        },
      }
    })
  }

  const confirm = async (row: PendingPayment) => {
    const key = rowKey(row.billId, row._id)
    const isMobile = row.method === "mobile"
    const info = mpesaInfo[key] ?? { code: "", time: "" }
    const code = info.code.trim().toUpperCase()
    const time = info.time.trim()

    if (isMobile) {
      if (!code || !time) {
        toast.error("Enter the M-Pesa code and time to confirm.")
        return
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
        toast.error("Enter the M-Pesa time in 24h HH:MM format.")
        return
      }
      if (codeClash(key, code)) {
        toast.error(`M-Pesa code ${code} is already used on another payment.`)
        return
      }
    }

    setBusyKey(key)
    try {
      await confirmBillPayment({
        sessionToken,
        billId: row.billId,
        paymentId: row._id,
        ...(isMobile ? { referenceCode: code, transactionAt: time } : {}),
      })
      void printBillSlipById(convex, row.billId, sessionToken, "receipt").catch(
        () => {},
      )
      setMpesaInfo((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      toast.success(`${row.billNumber} — payment confirmed`)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setBusyKey(null)
    }
  }

  if (pending === undefined || returnRequests === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  }

  const hasFilters = query !== "" || methodFilter !== "all" || waiterFilter !== "all"

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700">
        Verify the money actually arrived (drawer, card terminal, M-Pesa SMS),
        then tap Confirm. M-Pesa needs the SMS code + time.
      </p>

      {/* Search + filters */}
      {rows.length > 0 ? (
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

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No payments waiting for confirmation.
        </p>
      ) : filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No payments match the current search/filters.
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
          {filtered.map((p) => {
            const style = METHOD_STYLE[p.method] ?? METHOD_STYLE.other
            const Icon = METHOD_ICON[p.method]
            const key = rowKey(p.billId, p._id)
            const busy = busyKey === key
            const isMobile = p.method === "mobile"
            const info = mpesaInfo[key] ?? { code: "", time: "" }
            const clash = isMobile && codeClash(key, info.code)
            const timeValid = /^([01]\d|2[0-3]):[0-5]\d$/.test(info.time)
            const mpesaReady =
              !isMobile ||
              (info.code.trim() !== "" && timeValid && !clash)
            const who =
              p.customerName ??
              (p.tableNumber
                ? `Table ${p.tableNumber}${p.tableName ? ` · ${p.tableName}` : ""}${p.section ? ` · ${p.section}` : ""}`
                : p.type.replace("_", " ").toUpperCase())
            return (
              <div
                key={key}
                className="flex flex-col gap-2.5 rounded-xl border bg-card px-4 py-3 sm:flex-row sm:items-center sm:gap-3"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  {Icon ? (
                    <Icon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-base font-black tracking-tight">
                        {p.waiterName}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          "px-2 py-0.5 text-[10px] font-black tracking-wide",
                          style.className,
                        )}
                      >
                        {style.label}
                      </Badge>
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-bold text-muted-foreground">
                      <span className="font-semibold">{who}</span>
                      <span className="font-mono">{p.billNumber}</span>
                      {p.tableNumber ? (
                        <span className="flex items-center gap-1">
                          <IconArmchair className="size-3" />
                          T{p.tableNumber}
                          {p.section ? ` (${p.section})` : ""}
                        </span>
                      ) : null}
                      <span>sent by {p.requestedByName}</span>
                      <span>{formatDateTime(p._creationTime)}</span>
                      {p.referenceCode ? (
                        <span className="font-mono text-violet-700">
                          ref {p.referenceCode}
                        </span>
                      ) : null}
                    </p>

                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  <span className="text-base font-black tabular-nums">
                    {formatCents(p.amountCents)}
                  </span>

                  {/* M-Pesa verification — code + 24h time, required */}
                  {isMobile ? (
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
                          "h-10 w-32 rounded-lg border-2 border-emerald-500 bg-white px-2.5 text-center font-mono text-sm font-black uppercase tracking-wider text-zinc-900 placeholder:font-sans placeholder:font-semibold placeholder:normal-case placeholder:tracking-normal placeholder:text-zinc-400 transition-colors hover:border-orange-500 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/30",
                          clash && "border-rose-500 hover:border-rose-500 focus:border-rose-500",
                        )}
                      />
                      <input
                        value={info.time}
                        onChange={(e) => {
                          // Force 24h HH:MM — digits only, colon auto-inserted.
                          const d = e.target.value.replace(/\D/g, "").slice(0, 4)
                          const formatted =
                            d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d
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
                    className={cn("font-black text-white", style.className)}
                    disabled={busy || !mpesaReady}
                    onClick={() => void confirm(p)}
                  >
                    {busy ? "…" : "Confirm"}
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
    </div>
  )
}
