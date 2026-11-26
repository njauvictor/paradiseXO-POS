import * as React from "react"
import { useQuery } from "convex/react"
import {

  IconCash,
  IconChevronDown,
  IconChevronUp,
  IconDeviceMobile,
  IconPlus,
  IconReceipt,
  IconSearch,
  IconUser,
} from "@tabler/icons-react"

import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import type {
  PosBill,
  PosBillDetails,
  PosPendingBill,
} from "#/components/pos/posShared"
import { getPosOperator } from "#/lib/posOperator"
import { BillSettleDialog } from "#/components/pos/SettleBill/BillSettleDialog"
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

const BILL_STATUS_STYLE: Record<string, string> = {
  open: "border-transparent bg-amber-500 text-white",
  closed: "border-transparent bg-emerald-600 text-white",
}

const ORDER_DOT: Record<string, string> = {
  open: "bg-amber-500",
  sent: "bg-sky-500",
  dispatched: "bg-violet-500",
  closed: "bg-emerald-500",
  cancelled: "bg-destructive",
}

type PayState = "settled" | "pending" | "unsettled"

const PAY_STATE: Record<
  PayState,
  { label: string; accent: string; badge: string }
> = {
  settled: {
    label: "Resolved",
    accent: "border-l-emerald-500",
    badge: "border-transparent bg-emerald-600 text-white",
  },
  pending: {
    label: "Awaiting approval",
    accent: "border-l-amber-500",
    badge: "border-transparent bg-amber-500 text-white",
  },
  unsettled: {
    label: "Not settled",
    accent: "border-l-rose-400",
    badge: "border-transparent bg-rose-500 text-white",
  },
}

interface BillsScreenProps {
  bills: PosBill[]
  sessionToken?: string
  onOpenOrder: (orderId: Id<"orders">) => void
  onNewOrderToBill: (billId: Id<"bills">) => void
  // Counter terminal: split bills into "My bills" / "Counter bills" /
  // "Waiter bills" sections by who opened them.
  groupByOpener?: boolean
}

// Open bills — each bill groups several orders under one customer/tab.
export function BillsScreen({
  bills,
  sessionToken,
  onOpenOrder,
  onNewOrderToBill,
  groupByOpener = false,
}: BillsScreenProps) {
  const [search, setSearch] = React.useState("")
  const [expanded, setExpanded] = React.useState<Id<"bills"> | null>(null)
  const [payingBill, setPayingBill] = React.useState<{
    bill: PosBill
    pendingCents: number
  } | null>(null)
  const [operator] = React.useState(() => getPosOperator())
  const operatorStaffId = operator?.staffAccountId
  // Counter-and-above operators settle cash/card directly — they are the
  // ones holding the cash / confirming the card, so no approval round-trip.
  const canSettleDirectly = ["counter", "supervisor", "manager", "admin", "super-admin"].includes(
    operator?.role ?? "",
  )
  const [scope, setScope] = React.useState<"all" | "mine" | "others">("all")
  const [roleFilter, setRoleFilter] = React.useState<"all" | "counter" | "waiter">("all")
  const [dateFilter, setDateFilter] = React.useState<
    "all" | "today" | "7d" | "30d"
  >("all")
  const [payFilter, setPayFilter] = React.useState<
    "all" | "pending" | "resolved"
  >("all")

  // Pending (unconfirmed) payment totals per bill
  const pending = useQuery(
    api.sales.pendingBillPayments,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosPendingBill[] | undefined
  const pendingByBill = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const p of pending ?? []) map.set(p.billId, p.pendingCents)
    return map
  }, [pending])

  const q = search.trim().toLowerCase()
  const filtered = bills.filter(
    (b) =>
      q === "" ||
      b.billNumber.toLowerCase().includes(q) ||
      (b.tableNumber ?? "").toLowerCase().includes(q) ||
      (b.section ?? "").toLowerCase().includes(q) ||
      (b.customerName ?? "").toLowerCase().includes(q) ||
      (b.customerNote ?? "").toLowerCase().includes(q) ||
      b.waiterName.toLowerCase().includes(q),
  )

  const visible = React.useMemo(() => {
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
    return filtered.filter((b) => {
      if (scope === "mine" && String(b.openedByStaffId) !== operatorStaffId) {
        return false
      }
      if (scope === "others" && String(b.openedByStaffId) === operatorStaffId) {
        return false
      }
      if (roleFilter !== "all" && b.openedByRole !== roleFilter) return false
      if (cutoff !== null && b._creationTime < cutoff) return false
      const pendingCents = pendingByBill.get(b._id) ?? 0
      if (payFilter === "pending" && pendingCents === 0) return false
      if (
        payFilter === "resolved" &&
        (pendingCents > 0 || b.paidCents === 0)
      ) {
        return false
      }
      return true
    })
  }, [
    filtered,
    scope,
    roleFilter,
    dateFilter,
    payFilter,
    operatorStaffId,
    pendingByBill,
  ])

  const groups = React.useMemo(() => {
    if (!groupByOpener) return null
    const mine: PosBill[] = []
    const counter: PosBill[] = []
    const waiter: PosBill[] = []
    const other: PosBill[] = []
    for (const b of visible) {
      if (
        operatorStaffId !== undefined &&
        String(b.openedByStaffId) === operatorStaffId
      ) {
        mine.push(b)
      } else if (b.openedByRole === "counter") {
        counter.push(b)
      } else if (b.openedByRole === "waiter") {
        waiter.push(b)
      } else {
        other.push(b)
      }
    }
    return [
      { title: "My bills", bills: mine },
      { title: "Counter bills", bills: counter },
      { title: "Waiter bills", bills: waiter },
      { title: "Other bills", bills: other },
    ].filter((g) => g.bills.length > 0)
  }, [visible, groupByOpener, operatorStaffId])

  const renderCards = (list: PosBill[]) =>
    list.map((bill) => (
      <BillCard
        key={bill._id}
        bill={bill}
        sessionToken={sessionToken}
        expanded={expanded === bill._id}
        onToggle={() =>
          setExpanded((cur) => (cur === bill._id ? null : bill._id))
        }
        onOpenOrder={onOpenOrder}
        onNewOrder={() => onNewOrderToBill(bill._id)}
        onRequestPayment={() =>
          setPayingBill({
            bill,
            pendingCents: pendingByBill.get(bill._id) ?? 0,
          })
        }
        pendingCents={pendingByBill.get(bill._id) ?? 0}
      />
    ))

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-80">
          <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bill #, table, section, client…"
            className="pl-9 rounded-xl font-bold text-xs"
          />
        </div>
        {visible.length > 0 ? (
          <span className="flex items-center gap-1.5 rounded-full bg-destructive/10 px-2.5 py-1 text-[11px] font-black text-destructive">
            <span className="size-1.5 animate-pulse rounded-full bg-destructive" />
            {visible.length} bill{visible.length === 1 ? "" : "s"}
            {visible.filter((b) => b.status === "open").length > 0
              ? ` · ${visible.filter((b) => b.status === "open").length} open`
              : ""}
          </span>
        ) : (
          <span className="text-xs font-bold text-muted-foreground">
            No bills
          </span>
        )}
        {groupByOpener ? (
          <>
            <Select value={scope} onValueChange={(v) => setScope(v as typeof scope)}>
              <SelectTrigger className="ml-auto h-8 w-32 text-xs font-bold sm:w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All bills</SelectItem>
                <SelectItem value="mine">My bills</SelectItem>
                <SelectItem value="others">Other bills</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={roleFilter}
              onValueChange={(v) => setRoleFilter(v as typeof roleFilter)}
            >
              <SelectTrigger className="h-8 w-28 text-xs font-bold sm:w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All staff</SelectItem>
                <SelectItem value="counter">Counter</SelectItem>
                <SelectItem value="waiter">Waiter</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={dateFilter}
              onValueChange={(v) => setDateFilter(v as typeof dateFilter)}
            >
              <SelectTrigger className="h-8 w-32 text-xs font-bold sm:w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All time</SelectItem>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={payFilter}
              onValueChange={(v) => setPayFilter(v as typeof payFilter)}
            >
              <SelectTrigger className="h-8 w-32 text-xs font-bold sm:w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All payments</SelectItem>
                <SelectItem value="pending">Not resolved</SelectItem>
                <SelectItem value="resolved">Resolved</SelectItem>
              </SelectContent>
            </Select>
          </>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visible.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed bg-card/40 p-12 text-center">
            <IconReceipt className="mb-3 size-12 text-muted-foreground/30" />
            <p className="text-base font-black text-foreground">
              {q === "" ? "No bills" : "No bills match your search"}
            </p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
              Every new order creates a bill automatically — or add orders to
              an existing bill from the New Order screen.
            </p>
          </div>
        ) : (
          <div className="flex h-full flex-col gap-4">
            {groups === null ? (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {renderCards(visible)}
              </div>
            ) : (
              groups.map((g) => (
                <section key={g.title} className="flex flex-col gap-2">
                  <h3 className="text-xs font-black uppercase tracking-wide text-muted-foreground">
                    {g.title} · {g.bills.length}
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {renderCards(g.bills)}
                  </div>
                </section>
              ))
            )}
          </div>
        )}
      </div>

      <BillSettleDialog
        bill={payingBill?.bill ?? null}
        pendingCents={payingBill?.pendingCents ?? 0}
        sessionToken={sessionToken}
        canSettleDirectly={canSettleDirectly}
        open={payingBill !== null}
        onOpenChange={(o) => {
          if (!o) setPayingBill(null)
        }}
      />
    </div>
  )
}

function BillCard({
  bill,
  sessionToken,
  expanded,
  onToggle,
  onOpenOrder,
  onNewOrder,
  onRequestPayment,
  pendingCents,
}: {
  bill: PosBill
  sessionToken?: string
  expanded: boolean
  onToggle: () => void
  onOpenOrder: (orderId: Id<"orders">) => void
  onNewOrder: () => void
  onRequestPayment: () => void
  pendingCents: number
}) {
  const details = useQuery(
    api.bills.billDetails,
    expanded && sessionToken !== undefined
      ? { billId: bill._id, sessionToken }
      : "skip",
  ) as PosBillDetails | null | undefined
  // Resolve options stay tucked away until the waiter/counter asks for them.
  const [actionsOpen, setActionsOpen] = React.useState(false)

  const remaining = bill.totalCents - bill.paidCents
  const payState: PayState =
    pendingCents > 0
      ? "pending"
      : bill.totalCents - bill.paidCents - pendingCents <= 0 &&
          bill.paidCents > 0
        ? "settled"
        : "unsettled"
  const payStyle = PAY_STATE[payState]

  return (
    <div
      className={cn(
        "flex flex-col rounded-xl border border-border bg-card shadow-sm",
        "border-l-4",
        payStyle.accent,
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        className="flex cursor-pointer items-start justify-between gap-3 p-4 text-left"
      >
        <div className="min-w-0 flex-1">
          <div className="truncate text-xl font-black leading-tight text-foreground">
            {bill.customerName ??
              (bill.tableNumber
                ? `Table ${bill.tableNumber}${bill.section ? ` (${bill.section})` : ""}`
                : bill.type.replace("_", " ").toUpperCase())}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            {bill.customerName && bill.tableNumber ? (
              <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-sm font-bold text-foreground">
                Table {bill.tableNumber}
                {bill.section ? ` (${bill.section})` : ""}
              </span>
            ) : null}
            <Badge
              variant="outline"
              className={cn(
                "text-[10px] font-black uppercase",
                BILL_STATUS_STYLE[bill.status],
              )}
            >
              {bill.status}
            </Badge>
            <Badge
              variant="outline"
              className={cn(
                "text-[10px] font-black uppercase",
                payStyle.badge,
              )}
            >
              {payStyle.label}
            </Badge>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
            {bill.customerName || bill.tableNumber ? (
              <span>{bill.type.replace("_", " ")}</span>
            ) : null}
            <span className="font-mono normal-case">{bill.billNumber}</span>
            <span className="flex items-center gap-1 normal-case">
              <IconUser className="size-3" /> {bill.waiterName}
            </span>
            <span className="normal-case">
              {bill.orderCount} order(s) · {formatDateTime(bill._creationTime)}
            </span>
          </div>
          {bill.customerNote ? (
            <p className="mt-1 truncate text-[11px] italic text-muted-foreground/80">
              "{bill.customerNote}"
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-base font-black tabular-nums text-foreground">
            {formatCents(bill.totalCents)}
          </span>
          {bill.paidCents > 0 ? (
            <span className="text-[11px] font-bold text-emerald-600">
              paid {formatCents(bill.paidCents)}
            </span>
          ) : null}
          {remaining > 0 ? (
            <span className="text-[11px] font-bold text-amber-600">
              due {formatCents(remaining)}
            </span>
          ) : null}
          {pendingCents > 0 ? (
            <span className="flex items-center gap-1 text-[11px] font-bold text-sky-600">
              <IconCash className="size-3" />
              {formatCents(pendingCents)} pending
            </span>
          ) : null}
          {expanded ? (
            <IconChevronUp className="size-4 text-muted-foreground" />
          ) : (
            <IconChevronDown className="size-4 text-muted-foreground" />
          )}
        </div>
      </button>

      {expanded ? (
        <div className="border-t px-4 py-3">
          {details === undefined ? (
            <p className="text-sm text-muted-foreground">Loading orders…</p>
          ) : details === null ? (
            <p className="text-sm text-muted-foreground">Bill not found.</p>
          ) : (
            <>
              <ul className="mb-3 space-y-1.5">
                {details.orders.map((o) => (
                  <li key={o._id}>
                    <button
                      type="button"
                      onClick={() => onOpenOrder(o._id)}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-muted/60"
                    >
                      <span
                        className={cn(
                          "size-2 shrink-0 rounded-full",
                          ORDER_DOT[o.status] ?? "bg-muted-foreground",
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-bold text-foreground">
                        {o.orderNumber}
                        <span className="ml-2 text-xs font-semibold text-muted-foreground">
                          {o.waiterName}
                        </span>
                      </span>
                      <span className="text-xs font-bold uppercase text-muted-foreground">
                        {o.status}
                      </span>
                      <span className="text-sm font-black tabular-nums">
                        {formatCents(o.totalCents)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => setActionsOpen((o) => !o)}
                className="flex w-full cursor-pointer items-center justify-between rounded-lg border bg-muted/30 px-3 py-2 text-xs font-black text-foreground transition-colors hover:bg-muted/60"
              >
                <span className="flex items-center gap-1.5">
                  <IconCash className="size-4 text-primary" />
                  Resolve bill
                </span>
                {actionsOpen ? (
                  <IconChevronUp className="size-4 text-muted-foreground" />
                ) : (
                  <IconChevronDown className="size-4 text-muted-foreground" />
                )}
              </button>
              {actionsOpen ? (
                <div className="mt-2 flex gap-2">
                  <Button
                    className="flex-1 gap-1.5 bg-emerald-600 font-bold text-white hover:bg-emerald-700"
                    size="sm"
                    disabled={
                      bill.status !== "open" ||
                      (bill.payableCents ?? bill.totalCents - bill.paidCents) <=
                        0
                    }
                    onClick={onRequestPayment}
                  >
                    <IconDeviceMobile className="size-4" /> Settle bill
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1 gap-1.5 font-bold"
                    onClick={onNewOrder}
                  >
                    <IconPlus className="size-4" /> Add order
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
