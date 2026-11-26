import * as React from "react"

import type { PosBill } from "#/components/pos/posShared"
import {
  DateHourControls,
  DEFAULT_DATE_HOUR,
  hasDateHourFilter,
  matchesDateHour,
} from "#/components/pos/DateHourFilter"
import type { DateHourValue } from "#/components/pos/DateHourFilter"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export type BillStatusFilter = "all" | "open" | "closed"
export type BillScopeFilter = "all" | "mine" | "waiter" | "counter"
export type BillDateField = "opened" | "closed"
export type BillDateRange = "all" | "today" | "7d" | "30d"
export type BillPayState = "all" | "pending" | "unpaid" | "partial" | "paid"

export type BillFilters = DateHourValue & {
  status: BillStatusFilter
  scope: BillScopeFilter
  dateField: BillDateField
  dateRange: BillDateRange
  payState: BillPayState
}

export const DEFAULT_BILL_FILTERS: BillFilters = {
  status: "all",
  scope: "all",
  dateField: "opened",
  dateRange: "all",
  ...DEFAULT_DATE_HOUR,
  payState: "all",
}

export function useBillFilters() {
  const [filters, setFilters] = React.useState<BillFilters>(DEFAULT_BILL_FILTERS)
  const update = React.useCallback(
    (patch: Partial<BillFilters>) =>
      setFilters((f) => ({ ...f, ...patch })),
    [],
  )
  return { filters, update }
}

// True when the bill passes every active filter. `pendingCents` is the
// unconfirmed payment total for the bill (from sales.pendingBillPayments).
export function billMatchesFilters(
  bill: PosBill,
  f: BillFilters,
  pendingCents: number,
  operatorStaffId: string | undefined,
): boolean {
  if (f.status !== "all" && bill.status !== f.status) return false

  if (f.scope === "mine") {
    if (
      operatorStaffId === undefined ||
      String(bill.openedByStaffId) !== operatorStaffId
    ) {
      return false
    }
  } else if (f.scope === "waiter" || f.scope === "counter") {
    if (bill.openedByRole !== f.scope) return false
  }

  // Date/time filters apply to the chosen timestamp — opened date or the
  // resolution (closed) date. Open bills have no closedAt, so they drop
  // out only when a date or hour narrowing is actually active. A picked
  // calendar range overrides the preset range.
  const customRange = f.customDateFrom !== "" || f.customDateTo !== ""
  const dateActive = f.dateRange !== "all" || hasDateHourFilter(f)
  if (dateActive) {
    const ts = f.dateField === "closed" ? bill.closedAt : bill._creationTime
    if (ts === undefined) return false
    if (customRange) {
      if (!matchesDateHour(ts, f)) return false
    } else {
      if (f.dateRange !== "all") {
        const dayStart = new Date()
        dayStart.setHours(0, 0, 0, 0)
        const cutoff =
          f.dateRange === "today"
            ? dayStart.getTime()
            : f.dateRange === "7d"
              ? Date.now() - 7 * 24 * 60 * 60 * 1000
              : Date.now() - 30 * 24 * 60 * 60 * 1000
        if (ts < cutoff) return false
      }
      if (!matchesDateHour(ts, f)) return false
    }
  }

  if (f.payState !== "all") {
    const paid = bill.paidCents
    const total = bill.totalCents
    switch (f.payState) {
      case "pending":
        if (pendingCents === 0) return false
        break
      case "unpaid":
        if (pendingCents !== 0 || paid !== 0) return false
        break
      case "partial":
        if (pendingCents !== 0 || paid === 0 || paid >= total) return false
        break
      case "paid":
        if (pendingCents !== 0 || total <= 0 || paid < total) return false
        break
    }
  }

  return true
}

const selectClass =
  "h-9 rounded-xl bg-zinc-900 border-zinc-800 text-xs font-bold text-zinc-200"
const contentClass = "bg-zinc-900 border-zinc-800 text-zinc-100"

// Filter bar shared by the waiter and counter Bills screens. `showScope`
// renders the opener filter (counter sees everyone's bills; waiters are
// already restricted to their own server-side).
export function BillFilterBar({
  filters,
  onChange,
  showScope = false,
}: {
  filters: BillFilters
  onChange: (patch: Partial<BillFilters>) => void
  showScope?: boolean
}) {
  const isDefault =
    filters.status === "all" &&
    filters.scope === "all" &&
    filters.dateField === "opened" &&
    filters.dateRange === "all" &&
    filters.customDateFrom === "" &&
    filters.customDateTo === "" &&
    filters.fromHour === "all" &&
    filters.toHour === "all" &&
    filters.payState === "all"

  return (
    <div className="flex flex-wrap items-center gap-2">
      {showScope ? (
        <Select
          value={filters.scope}
          onValueChange={(v) => onChange({ scope: v as BillScopeFilter })}
        >
          <SelectTrigger className={`${selectClass} w-36`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={contentClass}>
            <SelectItem value="all">All Club Bills</SelectItem>
            <SelectItem value="mine">My Bills</SelectItem>
            <SelectItem value="waiter">Waiter Bills</SelectItem>
            <SelectItem value="counter">Counter Bills</SelectItem>
          </SelectContent>
        </Select>
      ) : null}

      <Select
        value={filters.status}
        onValueChange={(v) => onChange({ status: v as BillStatusFilter })}
      >
        <SelectTrigger className={`${selectClass} w-32`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className={contentClass}>
          <SelectItem value="all">All Status</SelectItem>
          <SelectItem value="open">Unresolved</SelectItem>
          <SelectItem value="closed">Resolved</SelectItem>
        </SelectContent>
      </Select>

      <Select
        value={filters.dateField}
        onValueChange={(v) => onChange({ dateField: v as BillDateField })}
      >
        <SelectTrigger className={`${selectClass} w-32`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className={contentClass}>
          <SelectItem value="opened">Opened date</SelectItem>
          <SelectItem value="closed">Closed date</SelectItem>
        </SelectContent>
      </Select>

      <Select
        value={filters.dateRange}
        onValueChange={(v) => onChange({ dateRange: v as BillDateRange })}
      >
        <SelectTrigger className={`${selectClass} w-32`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className={contentClass}>
          <SelectItem value="all">All time</SelectItem>
          <SelectItem value="today">Today</SelectItem>
          <SelectItem value="7d">Last 7 days</SelectItem>
          <SelectItem value="30d">Last 30 days</SelectItem>
        </SelectContent>
      </Select>

      <DateHourControls
        value={filters}
        onChange={onChange}
      />

      <Select
        value={filters.payState}
        onValueChange={(v) => onChange({ payState: v as BillPayState })}
      >
        <SelectTrigger className={`${selectClass} w-40`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className={contentClass}>
          <SelectItem value="all">All payments</SelectItem>
          <SelectItem value="pending">Awaiting approval</SelectItem>
          <SelectItem value="unpaid">Unpaid</SelectItem>
          <SelectItem value="partial">Partially paid</SelectItem>
          <SelectItem value="paid">Fully paid</SelectItem>
        </SelectContent>
      </Select>

      <Button
        type="button"
        size="sm"
        className="h-9 px-4 text-xs font-black"
        disabled={isDefault}
        onClick={() => onChange(DEFAULT_BILL_FILTERS)}
      >
        Clear filters
      </Button>
    </div>
  )
}
