import { useQuery } from "convex/react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents } from "#/lib/format"
import { cn } from "#/lib/utils"

type ShiftSummary = {
  shiftId: Id<"shifts">
  staffName: string
  station: string
  status: string
  startedAt?: number
  endedAt?: number
  openingFloatCents?: number
  orders: {
    total: number
    valueCents: number
    open: number
    sent: number
    dispatched: number
    closed: number
    cancelled: number
    returnedCents: number
  }
  bills: { opened: number; open: number; closed: number }
  payments: {
    completedCount: number
    completedCents: number
    pendingCount: number
    pendingCents: number
    cashCents: number
    cardCents: number
    mobileCents: number
    otherCents: number
    tipsCents: number
    refundedCents: number
  }
  sales: { count: number; totalCents: number }
  expenses: { count: number; totalCents: number }
  wastage: { count: number; units: number }
  expectedCashCents: number
}

function Stat({
  label,
  value,
  tone = "default",
}: {
  label: string
  value: string
  tone?: "default" | "good" | "warn" | "bad"
}) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white/80 px-3 py-2.5">
      <p className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
        {label}
      </p>
      <p
        className={cn(
          "mt-0.5 text-sm font-black tabular-nums",
          tone === "good"
            ? "text-emerald-700"
            : tone === "warn"
              ? "text-amber-700"
              : tone === "bad"
                ? "text-rose-700"
                : "text-zinc-900",
        )}
      >
        {value}
      </p>
    </div>
  )
}

// The shift register — live totals for everything that flowed through the
// shift: orders, bills, payments by method, sales, expenses, wastage,
// unresolved work and expected drawer cash.
export function ShiftRegister({
  sessionToken,
  shiftId,
}: {
  sessionToken?: string
  shiftId?: Id<"shifts">
}) {
  const s = useQuery(
    api.shifts.shiftSummary,
    sessionToken !== undefined ? { sessionToken, shiftId } : "skip",
  ) as ShiftSummary | null | undefined

  if (s === undefined || s === null) return null

  const unresolvedOrders = s.orders.open + s.orders.sent + s.orders.dispatched
  const methodTotal =
    s.payments.cashCents +
    s.payments.cardCents +
    s.payments.mobileCents +
    s.payments.otherCents

  return (
    <div className="rounded-2xl border border-zinc-200 bg-zinc-50/80 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-xs font-black uppercase tracking-wider text-zinc-500">
          Shift register
        </p>
        <p className="text-[11px] font-bold text-zinc-500">
          {s.staffName} · {s.station}
          {s.status === "closed" ? " · closed" : ""}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 ">
        <Stat
          label="Orders"
          value={`${s.orders.total} · ${formatCents(s.orders.valueCents)}`}
        />
        <Stat
          label="Unresolved orders"
          value={String(unresolvedOrders)}
          tone={unresolvedOrders > 0 ? "warn" : "good"}
        />
        <Stat
          label="Bills opened"
          value={`${s.bills.opened} · ${s.bills.open} open`}
          tone={s.bills.open > 0 ? "warn" : "good"}
        />
        <Stat
          label="Payments collected"
          value={formatCents(s.payments.completedCents)}
        />
        <Stat
          label="Pending confirmation"
          value={`${s.payments.pendingCount} · ${formatCents(s.payments.pendingCents)}`}
          tone={s.payments.pendingCount > 0 ? "warn" : "default"}
        />
        <Stat
          label="Sales completed"
          value={`${s.sales.count} · ${formatCents(s.sales.totalCents)}`}
        />
        {/* <Stat
          label="Cash tips"
          value={formatCents(s.payments.tipsCents)}
        /> */}
        <Stat
          label="Expected drawer cash"
          value={formatCents(s.expectedCashCents)}
          tone="good"
        />
        {/* <Stat
          label="Expenses"
          value={`${s.expenses.count} · ${formatCents(s.expenses.totalCents)}`}
          tone={s.expenses.totalCents > 0 ? "bad" : "default"}
        /> */}
        <Stat
          label="Wastage"
          value={`${s.wastage.count} item${s.wastage.count === 1 ? "" : "s"} · ${s.wastage.units} unit${s.wastage.units === 1 ? "" : "s"}`}
          tone={s.wastage.count > 0 ? "warn" : "default"}
        />
        <Stat
          label="Returned value"
          value={formatCents(s.orders.returnedCents)}
          tone={s.orders.returnedCents > 0 ? "bad" : "default"}
        />
        {/* <Stat
          label="Cancelled orders"
          value={String(s.orders.cancelled)}
          tone={s.orders.cancelled > 0 ? "warn" : "default"}
        /> */}
      </div>

      {/* Payment method split */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-zinc-200 pt-3">
        <span className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
          By method
        </span>
        {(
          [
            ["Cash", s.payments.cashCents],
            ["Card", s.payments.cardCents],
            ["M-Pesa", s.payments.mobileCents],
            ["Other", s.payments.otherCents],
          ] as const
        ).map(([label, cents]) => (
          <span
            key={label}
            className={cn(
              "rounded-lg border px-2 py-1 text-[11px] font-bold tabular-nums",
              cents > 0
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800"
                : "border-zinc-200 bg-white text-zinc-400",
            )}
          >
            {label} {formatCents(cents)}
          </span>
        ))}
        <span className="ml-auto text-[11px] font-bold text-zinc-500">
          {s.payments.completedCount} payment
          {s.payments.completedCount === 1 ? "" : "s"} · total{" "}
          {formatCents(methodTotal + s.payments.tipsCents)}
        </span>
      </div>
    </div>
  )
}
