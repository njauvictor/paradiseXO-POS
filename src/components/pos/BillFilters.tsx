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
import { cn } from "#/lib/utils"
import { IconAdjustmentsHorizontal, IconChevronDown } from "@tabler/icons-react"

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

export function useBillFilters(initial?: Partial<BillFilters>) {
  const [filters, setFilters] = React.useState<BillFilters>({
    ...DEFAULT_BILL_FILTERS,
    ...initial,
  })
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
  "h-8 rounded-lg bg-white border-zinc-300 text-[11px] font-bold text-zinc-800"
const contentClass = "bg-white border-zinc-300 text-zinc-900"

// Filter bar shared by the waiter and counter Bills screens. `showScope`
// renders the opener filter (counter sees everyone's bills; waiters are
// already restricted to their own server-side). `collapsible` keeps only
// status + date range on the main row and tucks scope/date-field/payments/
// from-to pickers behind a "Filters" toggle.
export function BillFilterBar({
  filters,
  onChange,
  showScope = false,
  onClear,
  collapsible = false,
}: {
  filters: BillFilters
  onChange: (patch: Partial<BillFilters>) => void
  showScope?: boolean
  // Optional override for the Clear button (e.g. also reset search).
  onClear?: () => void
  collapsible?: boolean
}) {
  const [advancedOpen, setAdvancedOpen] = React.useState(false)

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

  const advancedCount =
    (showScope && filters.scope !== "all" ? 1 : 0) +
    (filters.dateField !== "opened" ? 1 : 0) +
    (filters.payState !== "all" ? 1 : 0) +
    (hasDateHourFilter(filters) ? 1 : 0)

  const scopeSelect = showScope ? (
    <Select
      value={filters.scope}
      onValueChange={(v) => onChange({ scope: v as BillScopeFilter })}
    >
      <SelectTrigger className={`${selectClass} w-32`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className={contentClass}>
        <SelectItem value="all">All Club Bills</SelectItem>
        <SelectItem value="mine">My Bills</SelectItem>
        <SelectItem value="waiter">Waiter Bills</SelectItem>
        <SelectItem value="counter">Counter Bills</SelectItem>
      </SelectContent>
    </Select>
  ) : null

  const statusSelect = (
    <Select
      value={filters.status}
      onValueChange={(v) => onChange({ status: v as BillStatusFilter })}
    >
      <SelectTrigger className={`${selectClass} w-28`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className={contentClass}>
        <SelectItem value="all">All Status</SelectItem>
        <SelectItem value="open">Unresolved</SelectItem>
        <SelectItem value="closed">Resolved</SelectItem>
      </SelectContent>
    </Select>
  )

  const dateFieldSelect = (
    <Select
      value={filters.dateField}
      onValueChange={(v) => onChange({ dateField: v as BillDateField })}
    >
      <SelectTrigger className={`${selectClass} w-28`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className={contentClass}>
        <SelectItem value="opened">Opened date</SelectItem>
        <SelectItem value="closed">Closed date</SelectItem>
      </SelectContent>
    </Select>
  )

  const dateRangeSelect = (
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
  )

  const dateHour = (
    <DateHourControls value={filters} onChange={onChange} compact />
  )

  const payStateSelect = (
    <Select
      value={filters.payState}
      onValueChange={(v) => onChange({ payState: v as BillPayState })}
    >
      <SelectTrigger className={`${selectClass} w-36`}>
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
  )

  const clearButton = (
    <Button
      type="button"
      size="sm"
      className="h-8 px-3.5 text-[11px] font-black"
      disabled={isDefault}
      onClick={() => (onClear ? onClear() : onChange(DEFAULT_BILL_FILTERS))}
    >
      Clear
    </Button>
  )

  if (!collapsible) {
    return (
      <div className="flex items-center gap-2">
        {scopeSelect}
        {statusSelect}
        {dateFieldSelect}
        {dateRangeSelect}
        {dateHour}
        {payStateSelect}
        {clearButton}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      {/* Primary row — status, date range, filters toggle, clear */}
      <div className="flex items-center gap-1.5">
        {statusSelect}
        {dateRangeSelect}
        <button
          type="button"
          onClick={() => setAdvancedOpen((o) => !o)}
          className={cn(
            "flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-[11px] font-black transition-colors",
            advancedOpen || advancedCount > 0
              ? "border-orange-500/50 bg-orange-500/10 text-orange-700"
              : "border-zinc-300 bg-white text-zinc-600 hover:bg-zinc-50",
          )}
        >
          <IconAdjustmentsHorizontal className="size-3.5" />
          Filters
          {advancedCount > 0 ? (
            <span className="flex size-4 items-center justify-center rounded-full bg-red-600 text-[9px] font-black text-white!">
              {advancedCount}
            </span>
          ) : null}
          <IconChevronDown
            className={cn(
              "size-3.5 transition-transform",
              advancedOpen && "rotate-180",
            )}
          />
        </button>
        {clearButton}
      </div>

      {/* Advanced filters */}
      {advancedOpen ? (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {scopeSelect}
          {dateFieldSelect}
          {dateHour}
          {payStateSelect}
        </div>
      ) : null}
    </div>
  )
}
