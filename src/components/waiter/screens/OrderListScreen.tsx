import * as React from "react"
import {
  IconArmchair,
  IconArrowRight,
  IconClock,
  IconPlus,
  IconReceipt,
  IconSearch,
  IconUser,
} from "@tabler/icons-react"
import type { PosOrder } from "#/components/pos/posShared"
import { ORDER_STATUS_CONFIG } from "../waiterTypes"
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
import {
  DateHourControls,
  DEFAULT_DATE_HOUR,
  hasDateHourFilter,
  matchesDateHour,
} from "#/components/pos/DateHourFilter"
import type { DateHourValue } from "#/components/pos/DateHourFilter"
import { cn } from "#/lib/utils"

interface OrderListScreenProps {
  orders: PosOrder[]
  onOpenOrder: (orderId: string) => void
  onNewOrder: () => void
}

export function OrderListScreen({
  orders,
  onOpenOrder,
  onNewOrder,
}: OrderListScreenProps) {
  const [search, setSearch] = React.useState("")
  const [statusFilter, setStatusFilter] = React.useState<string>("all")
  const [typeFilter, setTypeFilter] = React.useState<string>("all")
  const [dateFilter, setDateFilter] = React.useState<
    "all" | "today" | "7d" | "30d"
  >("all")
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)

  // Search filter across: table number, section, customer name, order number, waiter
  const filteredOrders = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    const dayStart = new Date()
    dayStart.setHours(0, 0, 0, 0)
    const cutoff =
      dateFilter === "today"
        ? dayStart.getTime()
        : dateFilter === "7d"
          ? Date.now() - 7 * 24 * 60 * 60 * 1000
          : dateFilter === "30d"
            ? Date.now() - 30 * 24 * 60 * 60 * 1000
            : null
    return orders.filter((o) => {
      const matchSearch =
        q === "" ||
        o.orderNumber.toLowerCase().includes(q) ||
        (o.billNumber ?? "").toLowerCase().includes(q) ||
        (o.tableNumber ?? "").toLowerCase().includes(q) ||
        (o.section ?? "").toLowerCase().includes(q) ||
        (o.customerName ?? "").toLowerCase().includes(q) ||
        (o.notes ?? "").toLowerCase().includes(q) ||
        o.waiterName.toLowerCase().includes(q)

      const matchStatus =
        statusFilter === "all" || o.status === statusFilter

      const matchType =
        typeFilter === "all" || o.type === typeFilter

      // A picked calendar range overrides the preset range; the hour
      // filter always applies on top.
      let matchDate = true
      if (dateHour.customDateFrom !== "" || dateHour.customDateTo !== "") {
        matchDate = matchesDateHour(o._creationTime, dateHour)
      } else {
        if (cutoff !== null && o._creationTime < cutoff) matchDate = false
        if (matchDate && !matchesDateHour(o._creationTime, dateHour)) {
          matchDate = false
        }
      }

      return matchSearch && matchStatus && matchType && matchDate
    })
  }, [orders, search, statusFilter, typeFilter, dateFilter, dateHour])

  // Status counts
  const statusCounts = React.useMemo(() => {
    const map = { all: orders.length, open: 0, sent: 0, dispatched: 0, closed: 0, cancelled: 0 }
    for (const o of orders) {
      if (o.status in map) {
        map[o.status as keyof typeof map]++
      }
    }
    return map
  }, [orders])

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5">
      {/* Top Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border bg-card p-3 shadow-2xs">
        {/* Search Input */}
        <div className="relative w-full sm:w-80">
          <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search table #, section, client name, order #..."
            className="pl-9 rounded-xl font-semibold text-xs"
          />
        </div>

        {/* Status Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-1 sm:pb-0">
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={cn(
              "rounded-xl px-3 py-1.5 text-xs font-black transition-all cursor-pointer whitespace-nowrap",
              statusFilter === "all"
                ? "bg-secondary text-secondary-foreground shadow-2xs"
                : "bg-muted/60 text-muted-foreground hover:text-foreground",
            )}
          >
            All ({statusCounts.all})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter("open")}
            className={cn(
              "rounded-xl px-3 py-1.5 text-xs font-black transition-all cursor-pointer whitespace-nowrap",
              statusFilter === "open"
                ? "bg-amber-500 text-white shadow-2xs"
                : "bg-muted/60 text-muted-foreground hover:text-foreground",
            )}
          >
            Open ({statusCounts.open})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter("sent")}
            className={cn(
              "rounded-xl px-3 py-1.5 text-xs font-black transition-all cursor-pointer whitespace-nowrap",
              statusFilter === "sent"
                ? "bg-sky-600 text-white shadow-2xs"
                : "bg-muted/60 text-muted-foreground hover:text-foreground",
            )}
          >
            Sent ({statusCounts.sent})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter("dispatched")}
            className={cn(
              "rounded-xl px-3 py-1.5 text-xs font-black transition-all cursor-pointer whitespace-nowrap",
              statusFilter === "dispatched"
                ? "bg-violet-600 text-white shadow-2xs"
                : "bg-muted/60 text-muted-foreground hover:text-foreground",
            )}
          >
            Dispatched ({statusCounts.dispatched})
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter("closed")}
            className={cn(
              "rounded-xl px-3 py-1.5 text-xs font-black transition-all cursor-pointer whitespace-nowrap",
              statusFilter === "closed"
                ? "bg-emerald-600 text-white shadow-2xs"
                : "bg-muted/60 text-muted-foreground hover:text-foreground",
            )}
          >
            Paid ({statusCounts.closed})
          </button>
        </div>
      </div>

      {/* Type Selector Filter */}
      <div className="flex flex-wrap items-center gap-1.5 px-1">
        <span className="text-[11px] font-extrabold uppercase text-muted-foreground mr-1">
          Type:
        </span>
        {(["all", "dine_in", "takeaway", "delivery"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTypeFilter(t)}
            className={cn(
              "rounded-lg px-2.5 py-1 text-xs font-bold transition-colors cursor-pointer",
              typeFilter === t
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            {t === "all" ? "All Types" : t.replace("_", " ")}
          </button>
        ))}

        <Select
          value={dateFilter}
          onValueChange={(v) => setDateFilter(v as typeof dateFilter)}
        >
          <SelectTrigger className="h-8 w-32 rounded-lg text-xs font-bold">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All time</SelectItem>
            <SelectItem value="today">Today</SelectItem>
            <SelectItem value="7d">Last 7 days</SelectItem>
            <SelectItem value="30d">Last 30 days</SelectItem>
          </SelectContent>
        </Select>

        <DateHourControls
          value={dateHour}
          onChange={(patch) => setDateHour((d) => ({ ...d, ...patch }))}
        />

        <Button
          type="button"
          size="sm"
          className="ml-auto h-8 px-3 text-xs font-black"
          disabled={
            search === "" &&
            statusFilter === "all" &&
            typeFilter === "all" &&
            dateFilter === "all" &&
            !hasDateHourFilter(dateHour)
          }
          onClick={() => {
            setSearch("")
            setStatusFilter("all")
            setTypeFilter("all")
            setDateFilter("all")
            setDateHour(DEFAULT_DATE_HOUR)
          }}
        >
          Clear filters
        </Button>
      </div>

      {/* Orders List Container */}
      <div className="min-h-0 flex-1 overflow-y-auto rounded-2xl border bg-card shadow-sm">
        {filteredOrders.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-12 text-center">
            <IconReceipt className="size-12 text-muted-foreground/30 mb-3" />
            <p className="text-base font-black text-foreground">No orders found</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-xs">
              {search.trim()
                ? "No orders match your search criteria."
                : "You don't have any orders in this view yet."}
            </p>
            <Button
              onClick={onNewOrder}
              className="mt-4 rounded-xl font-black gap-1.5 cursor-pointer"
            >
              <IconPlus className="size-4" /> Create First Order
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-border/60">
            {filteredOrders.map((order) => {
              const statusConfig = ORDER_STATUS_CONFIG[order.status]

              return (
                <div
                  key={order._id}
                  onClick={() => onOpenOrder(order._id)}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 transition-colors hover:bg-muted/40 cursor-pointer group"
                >
                  {/* Left Column: Table & Order Info */}
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-secondary-foreground font-black text-sm shadow-2xs">
                      {order.tableNumber ? `T${order.tableNumber}` : "#"}
                    </div>

                    <div className="min-w-0 flex flex-col gap-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-black text-foreground">
                          {order.orderNumber}
                        </span>
                        {order.billNumber ? (
                          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-black text-foreground">
                            {order.billNumber}
                          </span>
                        ) : null}
                        {order.tableNumber ? (
                          <span className="flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-bold text-foreground">
                            <IconArmchair className="size-3 text-muted-foreground" />
                            Table {order.tableNumber} {order.section ? `(${order.section})` : ""}
                          </span>
                        ) : (
                          <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-black uppercase text-muted-foreground">
                            {order.type.replace("_", " ")}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {order.customerName ? (
                          <span className="flex items-center gap-1 font-bold text-foreground">
                            <IconUser className="size-3 text-muted-foreground" />
                            {order.customerName}
                          </span>
                        ) : (
                          <span>Walk-in Customer</span>
                        )}
                        <span>·</span>
                        <span className="flex items-center gap-1">
                          <IconClock className="size-3" />
                          {formatDateTime(order._creationTime)}
                        </span>
                        {order.notes ? (
                          <>
                            <span>·</span>
                            <span className="italic max-w-[150px] truncate text-muted-foreground/80">
                              "{order.notes}"
                            </span>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Status & Price */}
                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-0 border-border/40">
                    <Badge
                      variant="outline"
                      className={cn(
                        "rounded-lg px-2.5 py-1 text-xs font-black uppercase tracking-wider",
                        statusConfig.badgeClass,
                      )}
                    >
                      <span className={cn("size-1.5 rounded-full mr-1.5", statusConfig.dotClass)} />
                      {statusConfig.label}
                    </Badge>

                    <span className="text-base font-black tabular-nums text-foreground">
                      {formatCents(order.totalCents)}
                    </span>

                    <Button
                      variant="ghost"
                      size="sm"
                      className="rounded-xl font-black text-xs gap-1 group-hover:bg-foreground group-hover:text-background transition-all cursor-pointer"
                    >
                      <span>Manage</span>
                      <IconArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
