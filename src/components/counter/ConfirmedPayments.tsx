import * as React from "react"
import { useQuery } from "convex/react"
import { IconSearch } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents, formatDateTime } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "#/lib/utils"

type ConfirmedPayment = {
  _id: Id<"payments">
  method: string
  amountCents: number
  status: string
  note?: string
  orderNumber: string
  billNumber?: string
  customerName?: string
  tableNumber?: string
  section?: string
  saleNumber?: string
  receivedByName: string
  confirmedByName?: string
  confirmedAt?: number
  payerName?: string
  referenceCode?: string
  transactionAt?: string
  _creationTime: number
}

const METHOD_BADGE: Record<string, string> = {
  cash: "border-transparent bg-emerald-600 text-white",
  card: "border-transparent bg-sky-600 text-white",
  mobile: "border-transparent bg-violet-600 text-white",
  other: "border-transparent bg-zinc-500 text-white",
}

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  mobile: "M-Pesa",
  other: "Other",
}

function todayString(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

// Every completed cash/card (and other) payment the counter has confirmed —
// searchable by bill, customer, table, staff, with a date + time-range filter.
export function ConfirmedPayments({ sessionToken }: { sessionToken?: string }) {
  const [method, setMethod] = React.useState("all")
  const [search, setSearch] = React.useState("")
  const [date, setDate] = React.useState("")
  const [timeFrom, setTimeFrom] = React.useState("")
  const [timeTo, setTimeTo] = React.useState("")

  const { confirmedAfter, confirmedBefore } = React.useMemo(() => {
    if (date === "") return { confirmedAfter: undefined, confirmedBefore: undefined }
    const start = new Date(`${date}T${timeFrom === "" ? "00:00" : timeFrom}:00`)
    const end = new Date(
      `${date}T${timeTo === "" ? "23:59" : timeTo}:59.999`,
    )
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return { confirmedAfter: undefined, confirmedBefore: undefined }
    }
    return { confirmedAfter: start.getTime(), confirmedBefore: end.getTime() }
  }, [date, timeFrom, timeTo])

  const payments = useQuery(
    api.sales.listPayments,
    sessionToken !== undefined
      ? {
          sessionToken,
          status: "completed" as const,
          method:
            method === "all"
              ? undefined
              : (method as "cash" | "card" | "mobile" | "other"),
          confirmedAfter,
          confirmedBefore,
          limit: 500,
        }
      : "skip",
  ) as ConfirmedPayment[] | undefined

  const filtered = React.useMemo(() => {
    if (payments === undefined) return undefined
    const q = search.trim().toLowerCase()
    if (q === "") return payments
    return payments.filter((p) =>
      [
        p.billNumber,
        p.customerName,
        p.tableNumber,
        p.section,
        p.orderNumber,
        p.saleNumber,
        p.receivedByName,
        p.confirmedByName,
        p.note,
      ].some((v) => v?.toLowerCase().includes(q)),
    )
  }, [payments, search])

  if (payments === undefined || filtered === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  }

  const hasRange = date !== ""

  return (
    <div className="flex flex-col gap-3">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bill, customer, table, staff…"
            className="pl-9"
          />
        </div>
        <Select value={method} onValueChange={setMethod}>
          <SelectTrigger className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All methods</SelectItem>
            <SelectItem value="cash">Cash</SelectItem>
            <SelectItem value="card">Card</SelectItem>
            <SelectItem value="mobile">M-Pesa</SelectItem>
            <SelectItem value="other">Other</SelectItem>
          </SelectContent>
        </Select>
        <Input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="w-36"
          aria-label="Date"
        />
        <Input
          type="time"
          value={timeFrom}
          onChange={(e) => setTimeFrom(e.target.value)}
          className="w-28"
          aria-label="From time"
          disabled={!hasRange}
        />
        <span className="text-xs font-bold text-muted-foreground">to</span>
        <Input
          type="time"
          value={timeTo}
          onChange={(e) => setTimeTo(e.target.value)}
          className="w-28"
          aria-label="To time"
          disabled={!hasRange}
        />
        {date !== "" || search !== "" || method !== "all" ? (
          <button
            type="button"
            onClick={() => {
              setSearch("")
              setMethod("all")
              setDate("")
              setTimeFrom("")
              setTimeTo("")
            }}
            className="cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-bold text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            Clear
          </button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={() => setDate(todayString())}
        >
          Today
        </Button>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[900px] text-sm">
          <thead>
            <tr className="border-b text-left text-[11px] font-black uppercase tracking-wide text-muted-foreground">
              <th className="px-3 py-2.5">Confirmed</th>
              <th className="px-3 py-2.5">Bill</th>
              <th className="px-3 py-2.5">Customer</th>
              <th className="px-3 py-2.5">Table</th>
              <th className="px-3 py-2.5">Method</th>
              <th className="px-3 py-2.5 text-right">Amount</th>
              <th className="px-3 py-2.5">Payer</th>
              <th className="px-3 py-2.5">Code / time</th>
              <th className="px-3 py-2.5">Received by</th>
              <th className="px-3 py-2.5">Confirmed by</th>
              <th className="px-3 py-2.5">Order</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={11}
                  className="px-3 py-10 text-center text-sm text-muted-foreground"
                >
                  No confirmed payments match these filters.
                </td>
              </tr>
            ) : (
              filtered.map((p) => (
                <tr key={p._id} className="hover:bg-muted/40">
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs font-semibold">
                    {formatDateTime(p.confirmedAt ?? p._creationTime)}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs font-bold">
                    {p.billNumber ?? "—"}
                  </td>
                  <td className="max-w-[160px] truncate px-3 py-2.5 text-xs font-semibold">
                    {p.customerName ?? "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                    {p.tableNumber
                      ? `T${p.tableNumber}${p.section ? ` (${p.section})` : ""}`
                      : "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[10px] font-black uppercase",
                        METHOD_BADGE[p.method] ?? "",
                      )}
                    >
                      {METHOD_LABEL[p.method] ?? p.method}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-black tabular-nums">
                    {formatCents(p.amountCents)}
                  </td>
                  <td className="max-w-[140px] truncate px-3 py-2.5 text-xs">
                    {p.payerName ?? "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                    {p.referenceCode ?? "—"}
                    {p.transactionAt ? (
                      <span className="ml-1 font-sans">· {p.transactionAt}</span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                    {p.receivedByName}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground">
                    {p.confirmedByName ?? "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-muted-foreground">
                    {p.orderNumber}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {filtered.length} payment{filtered.length === 1 ? "" : "s"}
        {hasRange ? " in selected period" : " shown"}
      </p>
    </div>
  )
}
