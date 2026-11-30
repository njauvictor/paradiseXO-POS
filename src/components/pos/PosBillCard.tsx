import * as React from "react"
import { useConvex, useQuery } from "convex/react"
import {
  IconAdjustmentsHorizontal,
  IconAlertTriangle,
  IconArmchair,
  IconArrowsExchange,
  IconArrowsJoin2,
  IconBan,
  IconCash,
  IconCheck,
  IconClock,
  IconEdit,
  IconHistory,
  IconLock,
  IconLockOpen,
  IconMaximize,
  IconPackage,
  IconPlus,
  IconPrinter,
  IconReceipt,
  IconRotate,
  IconScissors,
  IconSend,
  IconTruckDelivery,
  IconUser,
  IconX,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosBill, PosBillDetails } from "#/components/pos/posShared"
import { formatCents, formatDateTime } from "#/lib/format"
import { printBillSlip, printBillSlipById } from "#/lib/slipPrint"
import { getPosOperator } from "#/lib/posOperator"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "#/lib/utils"
import { SplitBillDialog } from "#/components/pos/SplitBillDialog"
import { CombineBillsDialog } from "#/components/pos/CombineBillsDialog"
import { OrderActionModal } from "#/components/pos/OrderActionModal"
import type { OrderActionTarget } from "#/components/pos/OrderActionModal"

const EVENT_META: Record<
  string,
  { icon: React.ComponentType<{ className?: string }>; chip: string; label: string }
> = {
  bill_opened: {
    icon: IconReceipt,
    chip: "border-zinc-300 bg-zinc-100 text-zinc-700",
    label: "Bill opened",
  },
  bill_updated: {
    icon: IconEdit,
    chip: "border-zinc-300 bg-zinc-100 text-zinc-700",
    label: "Bill updated",
  },
  bill_closed: {
    icon: IconLock,
    chip: "border-emerald-500/50 bg-emerald-500/20 text-emerald-700",
    label: "Resolved",
  },
  bill_reopened: {
    icon: IconLockOpen,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-700",
    label: "Reopened",
  },
  order_added: {
    icon: IconPackage,
    chip: "border-sky-500/50 bg-sky-500/20 text-sky-700",
    label: "Order added",
  },
  order_sent: {
    icon: IconSend,
    chip: "border-sky-500/50 bg-sky-500/20 text-sky-700",
    label: "Sent to counter",
  },
  order_dispatched: {
    icon: IconTruckDelivery,
    chip: "border-violet-500/50 bg-violet-500/20 text-violet-700",
    label: "Dispatched",
  },
  items_changed: {
    icon: IconEdit,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-700",
    label: "Items changed",
  },
  order_cancelled: {
    icon: IconBan,
    chip: "border-rose-500/50 bg-rose-500/20 text-rose-700",
    label: "Cancelled",
  },
  order_adjusted: {
    icon: IconAdjustmentsHorizontal,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-700",
    label: "Order adjusted",
  },
  order_wasted: {
    icon: IconAlertTriangle,
    chip: "border-rose-500/50 bg-rose-500/20 text-rose-700",
    label: "Order wasted",
  },
  order_transferred: {
    icon: IconArrowsExchange,
    chip: "border-indigo-500/50 bg-indigo-500/20 text-indigo-700",
    label: "Order transferred",
  },
  bill_split: {
    icon: IconScissors,
    chip: "border-sky-500/50 bg-sky-500/20 text-sky-700",
    label: "Bill split",
  },
  bill_combined: {
    icon: IconArrowsJoin2,
    chip: "border-indigo-500/50 bg-indigo-500/20 text-indigo-700",
    label: "Bills combined",
  },
  return_requested: {
    icon: IconRotate,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-700",
    label: "Return requested",
  },
  return_applied: {
    icon: IconRotate,
    chip: "border-rose-500/50 bg-rose-500/20 text-rose-700",
    label: "Return applied",
  },
  return_rejected: {
    icon: IconX,
    chip: "border-zinc-300 bg-zinc-100 text-zinc-600",
    label: "Return rejected",
  },
  payment_requested: {
    icon: IconClock,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-700",
    label: "Payment pending",
  },
  payment_received: {
    icon: IconCash,
    chip: "border-emerald-500/50 bg-emerald-500/20 text-emerald-700",
    label: "Payment received",
  },
  payment_confirmed: {
    icon: IconCheck,
    chip: "border-emerald-500/60 bg-emerald-500/30 text-emerald-700",
    label: "Payment confirmed",
  },
}

const EVENT_FALLBACK = {
  icon: IconClock,
  chip: "border-zinc-300 bg-zinc-100 text-zinc-600",
  label: "Event",
}

const ORDER_DOT: Record<string, string> = {
  open: "bg-amber-500",
  sent: "bg-sky-500",
  dispatched: "bg-violet-500",
  closed: "bg-emerald-500",
  cancelled: "bg-rose-500",
}

interface PosBillCardProps {
  bill: PosBill
  sessionToken?: string
  expanded: boolean
  onToggle: () => void
  onOpenOrder?: (orderId: Id<"orders">) => void
  onNewOrderToBill?: (billId: Id<"bills">) => void
  onRequestPayment?: () => void
  pendingCents?: number
  allBills?: PosBill[]
}

export function PosBillCard({
  bill,
  sessionToken,
  expanded,
  onToggle,
  onOpenOrder,
  onNewOrderToBill,
  onRequestPayment,
  pendingCents = 0,
  allBills = [],
}: PosBillCardProps) {
  const convex = useConvex()
  const [wideModalOpen, setWideModalOpen] = React.useState(false)
  const isDetailsOpen = wideModalOpen || expanded

  // Split / Combine / OrderAction dialog state
  const [splitOpen, setSplitOpen] = React.useState(false)
  const [combineOpen, setCombineOpen] = React.useState(false)
  const [orderAction, setOrderAction] = React.useState<OrderActionTarget | null>(null)
  const [orderActionInitialTab, setOrderActionInitialTab] = React.useState<
    "wastage" | "transfer" | "return"
  >("wastage")

  const operator = React.useMemo(() => getPosOperator(), [])
  const canConfirmReturnDirectly = ["counter", "supervisor", "manager", "admin", "super-admin"].includes(
    operator?.role ?? "",
  )

  const details = useQuery(
    api.bills.billDetails,
    isDetailsOpen && sessionToken !== undefined
      ? { billId: bill._id, sessionToken }
      : "skip",
  ) as PosBillDetails | null | undefined

  const remaining = Math.max(0, bill.totalCents - bill.paidCents - pendingCents)
  const isSettled = bill.status === "closed" || (bill.totalCents > 0 && remaining <= 0 && pendingCents === 0)
  const hasPending = pendingCents > 0

  // Helper: open an order action modal
  function openOrderAction(
    o: PosBillDetails["orders"][number],
    tab: "wastage" | "transfer" | "return",
  ) {
    setOrderAction({
      _id: o._id,
      orderNumber: o.orderNumber,
      status: o.status,
      totalCents: o.totalCents,
      billId: bill._id,
      billNumber: bill.billNumber,
      tableNumber: bill.tableNumber,
      customerName: bill.customerName,
      waiterName: o.waiterName,
      saleId: o.saleId,
      pendingReturnId: o.pendingReturnId,
      items: o.items,
    })
    setOrderActionInitialTab(tab)
  }

  return (
    <>
      <div
        className={cn(
          "flex flex-col rounded-2xl border border-orange-500/60 bg-orange-500/10 transition-all duration-200 shadow-xl hover:bg-emerald-500/10 hover:border-emerald-500 hover:shadow-2xl hover:-translate-y-0.5",
        )}
      >
        {/* Bill Card Summary Header */}
        <button
          type="button"
          onClick={() => {
            setWideModalOpen(true)
            onToggle()
          }}
          className="flex w-full cursor-pointer items-start justify-between gap-4 p-5 text-left"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-2xl font-black tracking-tight text-emerald-700">
                {bill.customerName ??
                  (bill.tableNumber
                    ? `Table ${bill.tableNumber}${bill.section ? ` · ${bill.section}` : ""}`
                    : bill.type.replace("_", " ").toUpperCase())}
              </span>
            </div>

            {bill.customerName && bill.tableNumber ? (
              <div className="mt-1 flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-lg font-black text-emerald-700">
                <span className="shrink-0">T{bill.tableNumber}</span>
                {bill.section ? (
                  <span className="truncate font-bold text-emerald-600/80">
                    · {bill.section}
                  </span>
                ) : null}
              </div>
            ) : null}

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] font-black uppercase tracking-wider",
                  bill.status === "open"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
                )}
              >
                {bill.status}
              </Badge>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] font-black uppercase tracking-wider",
                  isSettled
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700"
                    : hasPending
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-700 animate-pulse"
                      : "border-rose-500/40 bg-rose-500/15 text-rose-700",
                )}
              >
                {isSettled ? "Settled" : hasPending ? "Approval Pending" : "Unpaid"}
              </Badge>
            </div>

            <div className="mt-2.5 flex items-center gap-2 text-[11px] font-bold text-zinc-500">
              <span className="font-mono">{bill.billNumber}</span>
              <span>·</span>
              <span>{bill.orderCount} order(s)</span>
            </div>

            {bill.customerNote ? (
              <p className="mt-1.5 text-xs italic text-zinc-600">"{bill.customerNote}"</p>
            ) : null}
          </div>

          {/* Right Financials */}
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="text-xl font-black tabular-nums text-zinc-900">
              {formatCents(bill.totalCents)}
            </span>
            {bill.paidCents > 0 ? (
              <span className="text-xs font-bold text-emerald-700">
                Paid: {formatCents(bill.paidCents)}
              </span>
            ) : null}
            {remaining > 0 ? (
              <span className="text-xs font-bold text-rose-700 font-mono">
                Due: {formatCents(remaining)}
              </span>
            ) : null}
            {pendingCents > 0 ? (
              <span className="flex items-center gap-1 text-xs font-bold text-amber-700">
                <IconClock className="size-3" />
                {formatCents(pendingCents)} pending
              </span>
            ) : null}
          </div>
        </button>

        {/* Actions — view/print as small icons, add-order & settle as mains */}
        <div className="flex items-center gap-2.5 px-5 pb-4 pt-0">
          <button
            type="button"
            onClick={() => setWideModalOpen(true)}
            title="View details"
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-300 bg-zinc-100 text-zinc-600 transition-colors hover:bg-zinc-200 hover:text-zinc-900"
          >
            <IconMaximize className="size-4" />
          </button>
          <button
            type="button"
            title="Print bill"
            onClick={() =>
              void printBillSlipById(convex, bill._id, sessionToken, "bill").catch(
                () => {},
              )
            }
            className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-zinc-300 bg-zinc-100 text-zinc-600 transition-colors hover:bg-zinc-200 hover:text-zinc-900"
          >
            <IconPrinter className="size-4" />
          </button>
          {onNewOrderToBill ? (
            <Button
              size="sm"
              variant="outline"
              disabled={bill.status !== "open"}
              onClick={() => onNewOrderToBill(bill._id)}
              className="h-10 flex-1 rounded-xl border-orange-500/50 bg-orange-500/10 text-orange-700 text-xs font-black gap-1.5 cursor-pointer hover:bg-orange-500/20 active:scale-[0.98] disabled:opacity-40"
            >
              <IconPlus className="size-4" />
              <span>Add order</span>
            </Button>
          ) : null}
          {onRequestPayment ? (
            <Button
              size="sm"
              disabled={bill.status !== "open" || remaining <= 0}
              onClick={() => onRequestPayment()}
              className="h-10 flex-[1.4] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black gap-1.5 cursor-pointer shadow-md shadow-emerald-950 active:scale-[0.98] disabled:opacity-40"
            >
              <IconCash className="size-4" />
              <span>Settle</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Very Wide Card Modal with Blurred Rest & Close Button */}
      {wideModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 animate-in fade-in-0"
          onClick={() => setWideModalOpen(false)}
        >
          <div
            className="relative flex flex-col w-full max-w-5xl max-h-[92vh] rounded-3xl border border-zinc-300 bg-zinc-50 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Wide Card Header */}
            <div className="flex items-start justify-between gap-4 border-b border-zinc-300/80 bg-white/70 p-4 sm:p-6">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-xl sm:text-2xl font-black text-zinc-900 tracking-tight truncate">
                    {bill.customerName ??
                      (bill.tableNumber
                        ? `Table ${bill.tableNumber}${bill.section ? ` · ${bill.section}` : ""}`
                        : bill.type.replace("_", " ").toUpperCase())}
                  </h2>
                  {bill.tableNumber ? (
                    <span className="flex items-center gap-1 rounded-md bg-zinc-100 px-2 py-0.5 text-xs font-bold text-zinc-800 border border-zinc-300">
                      <IconArmchair className="size-3.5 text-emerald-700" /> T{bill.tableNumber}
                    </span>
                  ) : null}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] font-black uppercase tracking-wider",
                      bill.status === "open"
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-700"
                        : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
                    )}
                  >
                    {bill.status}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] font-black uppercase tracking-wider",
                      isSettled
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700"
                        : hasPending
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-700 animate-pulse"
                          : "border-rose-500/40 bg-rose-500/15 text-rose-700",
                    )}
                  >
                    {isSettled ? "Settled" : hasPending ? "Approval Pending" : "Unpaid"}
                  </Badge>
                  <span className="text-zinc-600">·</span>
                  <span className="font-mono text-zinc-700 text-xs font-bold">{bill.billNumber}</span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-xs text-zinc-600 flex items-center gap-1">
                    <IconUser className="size-3.5 text-zinc-500" /> {bill.waiterName}
                  </span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-xs text-zinc-600">{bill.orderCount} order(s)</span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-xs text-zinc-600">{formatDateTime(bill._creationTime)}</span>
                </div>

                {bill.customerNote ? (
                  <p className="mt-2 text-xs italic text-zinc-600 bg-white/60 p-2 rounded-lg border border-zinc-300/80">
                    "{bill.customerNote}"
                  </p>
                ) : null}
              </div>

              {/* Right: Big Financials & Close Button */}
              <div className="flex items-start gap-4 shrink-0">
                <div className="flex flex-col items-end text-right">
                  <span className="text-2xl font-black font-mono tabular-nums text-zinc-900">
                    {formatCents(bill.totalCents)}
                  </span>
                  {bill.paidCents > 0 ? (
                    <span className="text-xs font-bold text-emerald-700">
                      Paid: {formatCents(bill.paidCents)}
                    </span>
                  ) : null}
                  {remaining > 0 ? (
                    <span className="text-xs font-black font-mono text-rose-700">
                      Due: {formatCents(remaining)}
                    </span>
                  ) : null}
                  {pendingCents > 0 ? (
                    <span className="flex items-center gap-1 text-xs font-bold text-amber-700">
                      <IconClock className="size-3" />
                      {formatCents(pendingCents)} pending
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    title="Print bill slip"
                    onClick={() => {
                      if (details != null) {
                        printBillSlip(details)
                      } else {
                        void printBillSlipById(convex, bill._id, sessionToken, "bill").catch(
                          () => {},
                        )
                      }
                    }}
                    className="size-9 flex items-center justify-center rounded-xl bg-white border border-zinc-300 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer transition-colors shadow-sm"
                  >
                    <IconPrinter className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setWideModalOpen(false)}
                    className="size-9 flex items-center justify-center rounded-xl bg-white border border-zinc-300 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer transition-colors shadow-sm"
                    title="Close Details"
                  >
                    <IconX className="size-5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Wide Card Scrollable Content */}
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
              {details === undefined ? (
                <div className="flex items-center justify-center p-12 text-sm text-zinc-500">
                  Loading bill details &amp; activity timeline…
                </div>
              ) : details === null ? (
                <p className="text-sm text-zinc-500">Bill details not found.</p>
              ) : (
                <Tabs defaultValue="orders" className="w-full">
                  <TabsList className="grid w-full max-w-md grid-cols-2 rounded-xl bg-white border border-zinc-300 mb-4">
                    <TabsTrigger value="orders" className="rounded-lg text-xs font-bold">
                      Orders &amp; Items ({details.orders.length})
                    </TabsTrigger>
                    <TabsTrigger value="history" className="rounded-lg text-xs font-bold gap-1.5">
                      <IconHistory className="size-3.5" />
                      Audit Trail ({details.events?.length ?? 0})
                    </TabsTrigger>
                  </TabsList>

                  {/* TAB 1: Orders and Items Breakdown — flat list, actions inline */}
                  <TabsContent value="orders" className="space-y-1">
                    {details.orders.map((o) => (
                      <div key={o._id} className="border-b border-zinc-200 py-3 last:border-b-0">
                        {/* Order row: info + actions + total on one line */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                          <span className={cn("size-2.5 shrink-0 rounded-full", ORDER_DOT[o.status] ?? "bg-zinc-400")} />
                          <button
                            type="button"
                            onClick={() => {
                              setWideModalOpen(false)
                              onOpenOrder?.(o._id)
                            }}
                            className="text-sm font-black text-zinc-900 hover:text-emerald-700 hover:underline cursor-pointer"
                          >
                            {o.orderNumber}
                          </button>
                          <span className="text-xs text-zinc-500">by {o.waiterName}</span>
                          <Badge variant="outline" className="text-[9px] font-black uppercase text-zinc-500">
                            {o.status}
                          </Badge>

                          {/* Actions — same row */}
                          {o.status !== "cancelled" ? (
                            <span className="ml-auto flex items-center gap-1.5">
                              {["open", "sent", "dispatched"].includes(o.status) ? (
                                <button
                                  type="button"
                                  onClick={() => openOrderAction(o, "wastage")}
                                  className="flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
                                >
                                  <IconAlertTriangle className="size-3" />
                                  Wastage
                                </button>
                              ) : null}
                              {["open", "sent", "dispatched"].includes(o.status) ? (
                                <button
                                  type="button"
                                  onClick={() => openOrderAction(o, "transfer")}
                                  className="flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11px] font-bold text-amber-700 hover:bg-amber-50"
                                >
                                  <IconArrowsExchange className="size-3" />
                                  Transfer
                                </button>
                              ) : null}
                              {o.status === "dispatched" ? (
                                <button
                                  type="button"
                                  onClick={() => openOrderAction(o, "return")}
                                  className={cn(
                                    "flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2 text-[11px] font-bold",
                                    o.pendingReturnId
                                      ? "text-amber-700 hover:bg-amber-50"
                                      : "text-sky-700 hover:bg-sky-50",
                                  )}
                                >
                                  <IconRotate className="size-3" />
                                  {o.pendingReturnId ? "Return (pending)" : "Return"}
                                </button>
                              ) : null}
                              <span className="pl-1 text-sm font-black font-mono tabular-nums text-zinc-900">
                                {formatCents(o.totalCents)}
                              </span>
                            </span>
                          ) : (
                            <span className="ml-auto text-sm font-black font-mono tabular-nums text-zinc-900">
                              {formatCents(o.totalCents)}
                            </span>
                          )}
                        </div>

                        {/* Items — plain rows, no card */}
                        {o.items.length > 0 ? (
                          <div className="mt-1.5 space-y-1 pl-5 text-xs">
                            {o.items.map((item) => (
                              <div key={item._id} className="flex justify-between items-center text-zinc-700">
                                <span className="font-medium">
                                  <strong className="mr-1 text-zinc-900">{item.quantity}</strong>
                                  {item.soldAsShots ? (
                                    <span className="mr-1 font-bold text-emerald-700">shot(s)</span>
                                  ) : (
                                    <span className="mr-1 text-zinc-500">x</span>
                                  )}
                                  {item.productName}
                                  {item.note ? <span className="ml-1 italic text-zinc-500">({item.note})</span> : null}
                                  {item.returnedQty ? (
                                    <span className="ml-1 text-rose-700">(returned: {item.returnedQty})</span>
                                  ) : null}
                                </span>
                                <span className="font-mono tabular-nums text-zinc-500">
                                  {formatCents(item.unitPriceCents * item.quantity)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </TabsContent>

                  {/* TAB 2: Full History & Audit Trail */}
                  <TabsContent value="history">
                    <div className="rounded-2xl border border-zinc-300 bg-white/50 p-4 sm:p-5">
                      {(details.events ?? []).length === 0 ? (
                        <p className="text-xs text-zinc-500 text-center py-6">No events logged for this bill.</p>
                      ) : (
                        <ol className="flex flex-col space-y-3.5">
                          {(details.events ?? []).map((e, idx, arr) => {
                            const meta = EVENT_META[e.type] ?? EVENT_FALLBACK
                            const Icon = meta.icon
                            const isLast = idx === arr.length - 1

                            return (
                              <li key={e._id} className="relative flex items-start gap-3.5">
                                <div className="flex flex-col items-center">
                                  <span
                                    className={cn(
                                      "z-10 flex size-8 shrink-0 items-center justify-center rounded-full border shadow-sm",
                                      meta.chip,
                                    )}
                                  >
                                    <Icon className="size-4" />
                                  </span>
                                  {!isLast ? (
                                    <span className="w-px h-full min-h-7 bg-zinc-100 my-1" />
                                  ) : null}
                                </div>
                                <div className="min-w-0 flex-1 pb-1">
                                  <div className="flex flex-wrap items-center justify-between gap-1">
                                    <span className="text-xs font-black text-zinc-800">
                                      {meta.label}
                                      {e.orderNumber ? (
                                       <span className="ml-1.5 text-emerald-700 font-mono">({e.orderNumber})</span>
                                      ) : null}
                                    </span>
                                    <span className="text-[10px] font-mono font-bold text-zinc-500">
                                      {formatDateTime(e.at)}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-xs text-zinc-700 font-medium">
                                    {e.summary}
                                  </p>
                                  <div className="mt-1 flex items-center gap-1.5 text-[10px] text-zinc-500">
                                    <span className="font-bold text-zinc-600">{e.actorName}</span>
                                    {e.actorRole ? (
                                      <Badge variant="outline" className="text-[8px] py-0 px-1 border-zinc-300 text-zinc-600 uppercase">
                                        {e.actorRole}
                                      </Badge>
                                    ) : null}
                                  </div>
                                </div>
                              </li>
                            )
                          })}
                        </ol>
                      )}
                    </div>
                  </TabsContent>
                </Tabs>
              )}
            </div>

            {/* Wide Card Action Footer */}
            <div className="flex items-center justify-between gap-3 border-t border-zinc-300 bg-white/80 p-3 sm:p-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setWideModalOpen(false)}
                className="h-10 px-4 rounded-xl border-zinc-300 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-black text-xs gap-1.5 cursor-pointer"
              >
                <IconX className="size-4" />
                Close
              </Button>

              <div className="flex flex-wrap items-center gap-2">
                {/* Split Bill — open bills only */}
                {bill.status === "open" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSplitOpen(true)}
                    className="h-10 px-3 rounded-xl border-sky-500/30 bg-zinc-100 hover:bg-sky-900/40 text-sky-700 font-black text-xs gap-1.5 cursor-pointer"
                  >
                    <IconScissors className="size-3.5" />
                    Split Bill
                  </Button>
                ) : null}

                {/* Combine Bills — open bills only */}
                {bill.status === "open" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCombineOpen(true)}
                    className="h-10 px-3 rounded-xl border-indigo-500/30 bg-zinc-100 hover:bg-indigo-900/40 text-indigo-700 font-black text-xs gap-1.5 cursor-pointer"
                  >
                    <IconArrowsJoin2 className="size-3.5" />
                    Combine
                  </Button>
                ) : null}

                {onNewOrderToBill && bill.status === "open" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setWideModalOpen(false)
                      onNewOrderToBill(bill._id)
                    }}
                    className="h-10 px-4 rounded-xl border-zinc-300 bg-zinc-100 hover:bg-zinc-200 font-bold text-zinc-800 cursor-pointer gap-1.5"
                  >
                    <IconPlus className="size-4 text-emerald-700" />
                    Add Order
                  </Button>
                ) : null}

                {onRequestPayment ? (
                  <Button
                    size="sm"
                    disabled={bill.status !== "open" || remaining <= 0}
                    onClick={() => {
                      setWideModalOpen(false)
                      onRequestPayment()
                    }}
                    className="h-10 px-5 gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-black text-white cursor-pointer shadow-md shadow-emerald-950"
                  >
                    <IconCash className="size-4" />
                    Settle Bill
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Split Bill Dialog */}
      <SplitBillDialog
        open={splitOpen}
        onOpenChange={setSplitOpen}
        initialBill={bill}
        allBills={allBills}
        sessionToken={sessionToken}
        onSuccess={() => {
          setSplitOpen(false)
          setWideModalOpen(false)
        }}
      />

      {/* Combine Bills Dialog */}
      <CombineBillsDialog
        open={combineOpen}
        onOpenChange={setCombineOpen}
        initialTargetBill={bill}
        allBills={allBills}
        sessionToken={sessionToken}
        onSuccess={() => {
          setCombineOpen(false)
          setWideModalOpen(false)
        }}
      />

      {/* Order Action Modal (Wastage / Transfer / Return) */}
      <OrderActionModal
        open={orderAction !== null}
        onOpenChange={(o) => {
          if (!o) setOrderAction(null)
        }}
        order={orderAction}
        initialTab={orderActionInitialTab}
        sessionToken={sessionToken}
        canConfirmReturnDirectly={canConfirmReturnDirectly}
        allBills={allBills}
        onSuccess={() => {
          setOrderAction(null)
        }}
      />
    </>
  )
}
