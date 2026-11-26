import * as React from "react"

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

export type OrderStatusFilter =
  | "all"
  | "open"
  | "sent"
  | "dispatched"
  | "closed"
  | "cancelled"
export type OrderTypeFilter = "all" | "dine_in" | "takeaway" | "delivery"
export type OrderStaffFilter = "all" | "counter" | "waiter"

export type OrderFilters = DateHourValue & {
  status: OrderStatusFilter
  type: OrderTypeFilter
  staff: OrderStaffFilter
}

export const DEFAULT_ORDER_FILTERS: OrderFilters = {
  status: "all",
  type: "all",
  staff: "all",
  ...DEFAULT_DATE_HOUR,
}

export function useOrderFilters() {
  const [filters, setFilters] = React.useState<OrderFilters>(DEFAULT_ORDER_FILTERS)
  const update = React.useCallback(
    (patch: Partial<OrderFilters>) =>
      setFilters((f) => ({ ...f, ...patch })),
    [],
  )
  return { filters, update }
}

type FilterableOrder = {
  status: string
  type: string
  _creationTime: number
  openedByRole?: string
}

// True when the order passes every active filter. Date/hour apply to the
// order's creation timestamp.
export function orderMatchesFilters(o: FilterableOrder, f: OrderFilters): boolean {
  if (f.status !== "all" && o.status !== f.status) return false
  if (f.type !== "all" && o.type !== f.type) return false
  if (f.staff !== "all" && o.openedByRole !== f.staff) return false

  if (hasDateHourFilter(f) && !matchesDateHour(o._creationTime, f)) {
    return false
  }
  return true
}

const selectClass =
  "h-9 rounded-xl bg-zinc-900 border-zinc-800 text-xs font-bold text-zinc-200"
const contentClass = "bg-zinc-900 border-zinc-800 text-zinc-100"

// Filter bar shared by the counter and waiter Orders screens. `showStaff`
// renders the opener filter (counter sees everyone's orders; waiters are
// already restricted to their own server-side).
export function OrderFilterBar({
  filters,
  onChange,
  showStaff = false,
}: {
  filters: OrderFilters
  onChange: (patch: Partial<OrderFilters>) => void
  showStaff?: boolean
}) {
  const isDefault =
    filters.status === "all" &&
    filters.type === "all" &&
    filters.staff === "all" &&
    filters.customDateFrom === "" &&
    filters.customDateTo === "" &&
    filters.fromHour === "all" &&
    filters.toHour === "all"

  return (
    <div className="flex flex-wrap items-center gap-2">
      {showStaff ? (
        <Select
          value={filters.staff}
          onValueChange={(v) => onChange({ staff: v as OrderStaffFilter })}
        >
          <SelectTrigger className={`${selectClass} w-36`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className={contentClass}>
            <SelectItem value="all">All staff</SelectItem>
            <SelectItem value="counter">Counter orders</SelectItem>
            <SelectItem value="waiter">Waiter orders</SelectItem>
          </SelectContent>
        </Select>
      ) : null}

      <Select
        value={filters.status}
        onValueChange={(v) => onChange({ status: v as OrderStatusFilter })}
      >
        <SelectTrigger className={`${selectClass} w-32`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className={contentClass}>
          <SelectItem value="all">All statuses</SelectItem>
          <SelectItem value="open">Open</SelectItem>
          <SelectItem value="sent">Sent</SelectItem>
          <SelectItem value="dispatched">Dispatched</SelectItem>
          <SelectItem value="closed">Closed</SelectItem>
          <SelectItem value="cancelled">Cancelled</SelectItem>
        </SelectContent>
      </Select>

      <Select
        value={filters.type}
        onValueChange={(v) => onChange({ type: v as OrderTypeFilter })}
      >
        <SelectTrigger className={`${selectClass} w-32`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className={contentClass}>
          <SelectItem value="all">All types</SelectItem>
          <SelectItem value="dine_in">Dine in</SelectItem>
          <SelectItem value="takeaway">Takeaway</SelectItem>
          <SelectItem value="delivery">Delivery</SelectItem>
        </SelectContent>
      </Select>

      <DateHourControls
        value={filters}
        onChange={onChange}
      />

      <Button
        type="button"
        size="sm"
        className="h-9 px-4 text-xs font-black"
        disabled={isDefault}
        onClick={() => onChange(DEFAULT_ORDER_FILTERS)}
      >
        Clear filters
      </Button>
    </div>
  )
}
