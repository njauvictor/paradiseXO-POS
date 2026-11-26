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
    chip: "border-zinc-700 bg-zinc-800 text-zinc-300",
    label: "Bill opened",
  },
  bill_updated: {
    icon: IconEdit,
    chip: "border-zinc-700 bg-zinc-800 text-zinc-300",
    label: "Bill updated",
  },
  bill_closed: {
    icon: IconLock,
    chip: "border-emerald-500/50 bg-emerald-500/20 text-emerald-400",
    label: "Resolved",
  },
  bill_reopened: {
    icon: IconLockOpen,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-400",
    label: "Reopened",
  },
  order_added: {
    icon: IconPackage,
    chip: "border-sky-500/50 bg-sky-500/20 text-sky-400",
    label: "Order added",
  },
  order_sent: {
    icon: IconSend,
    chip: "border-sky-500/50 bg-sky-500/20 text-sky-400",
    label: "Sent to counter",
  },
  order_dispatched: {
    icon: IconTruckDelivery,
    chip: "border-violet-500/50 bg-violet-500/20 text-violet-400",
    label: "Dispatched",
  },
  items_changed: {
    icon: IconEdit,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-400",
    label: "Items changed",
  },
  order_cancelled: {
    icon: IconBan,
    chip: "border-rose-500/50 bg-rose-500/20 text-rose-400",
    label: "Cancelled",
  },
  order_adjusted: {
    icon: IconAdjustmentsHorizontal,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-400",
    label: "Order adjusted",
  },
  order_wasted: {
    icon: IconAlertTriangle,
    chip: "border-rose-500/50 bg-rose-500/20 text-rose-400",
    label: "Order wasted",
  },
  order_transferred: {
    icon: IconArrowsExchange,
    chip: "border-indigo-500/50 bg-indigo-500/20 text-indigo-400",
    label: "Order transferred",
  },
  bill_split: {
    icon: IconScissors,
    chip: "border-sky-500/50 bg-sky-500/20 text-sky-400",
    label: "Bill split",
  },
  bill_combined: {
    icon: IconArrowsJoin2,
    chip: "border-indigo-500/50 bg-indigo-500/20 text-indigo-400",
    label: "Bills combined",
  },
  return_requested: {
    icon: IconRotate,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-400",
    label: "Return requested",
  },
  return_applied: {
    icon: IconRotate,
    chip: "border-rose-500/50 bg-rose-500/20 text-rose-400",
    label: "Return applied",
  },
  return_rejected: {
    icon: IconX,
    chip: "border-zinc-700 bg-zinc-800 text-zinc-400",
    label: "Return rejected",
  },
  payment_requested: {
    icon: IconClock,
    chip: "border-amber-500/50 bg-amber-500/20 text-amber-400",
    label: "Payment pending",
  },
  payment_received: {
    icon: IconCash,
    chip: "border-emerald-500/50 bg-emerald-500/20 text-emerald-400",
    label: "Payment received",
  },
  payment_confirmed: {
    icon: IconCheck,
    chip: "border-emerald-500/60 bg-emerald-500/30 text-emerald-300",
    label: "Payment confirmed",
  },
}

const EVENT_FALLBACK = {
  icon: IconClock,
  chip: "border-zinc-700 bg-zinc-800 text-zinc-400",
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
          "flex flex-col rounded-2xl border transition-all duration-200 shadow-md",
          isSettled
            ? "border-emerald-500/30 bg-zinc-900/90"
            : hasPending
              ? "border-amber-500/40 bg-zinc-900/95"
              : "border-zinc-800 bg-zinc-900/80 hover:border-zinc-700",
        )}
      >
        {/* Bill Card Summary Header */}
        <button
          type="button"
          onClick={() => {
            setWideModalOpen(true)
            onToggle()
          }}
          className="flex w-full cursor-pointer items-start justify-between gap-3 p-4 text-left"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-lg font-black tracking-tight text-zinc-100">
                {bill.customerName ??
                  (bill.tableNumber
                    ? `Table ${bill.tableNumber}${bill.section ? ` · ${bill.section}` : ""}`
                    : bill.type.replace("_", " ").toUpperCase())}
              </span>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {bill.tableNumber && bill.customerName ? (
                <span className="flex items-center gap-1 rounded-md bg-zinc-800 px-2 py-0.5 text-xs font-bold text-zinc-300">
                  <IconArmchair className="size-3 text-emerald-400" /> T{bill.tableNumber}
                </span>
              ) : null}
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] font-black uppercase tracking-wider",
                  bill.status === "open"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
                )}
              >
                {bill.status}
              </Badge>
              <Badge
                variant="outline"
                className={cn(
                  "text-[10px] font-black uppercase tracking-wider",
                  isSettled
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                    : hasPending
                      ? "border-amber-500/40 bg-amber-500/15 text-amber-400 animate-pulse"
                      : "border-rose-500/40 bg-rose-500/15 text-rose-400",
                )}
              >
                {isSettled ? "Settled" : hasPending ? "Approval Pending" : "Unpaid"}
              </Badge>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-bold text-zinc-400">
              <span className="font-mono text-zinc-300">{bill.billNumber}</span>
              <span>·</span>
              <span className="flex items-center gap-1">
                <IconUser className="size-3 text-zinc-500" /> {bill.waiterName}
              </span>
              <span>·</span>
              <span>{bill.orderCount} order(s)</span>
              <span>·</span>
              <span>{formatDateTime(bill._creationTime)}</span>
            </div>

            {bill.customerNote ? (
              <p className="mt-1 text-xs italic text-zinc-400">"{bill.customerNote}"</p>
            ) : null}
          </div>

          {/* Right Financials */}
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="text-lg font-black tabular-nums text-zinc-100 font-mono">
              {formatCents(bill.totalCents)}
            </span>
            {bill.paidCents > 0 ? (
              <span className="text-xs font-bold text-emerald-400">
                Paid: {formatCents(bill.paidCents)}
              </span>
            ) : null}
            {remaining > 0 ? (
              <span className="text-xs font-bold text-rose-400 font-mono">
                Due: {formatCents(remaining)}
              </span>
            ) : null}
            {pendingCents > 0 ? (
              <span className="flex items-center gap-1 text-xs font-bold text-amber-400">
                <IconClock className="size-3" />
                {formatCents(pendingCents)} pending
              </span>
            ) : null}
          </div>
        </button>

        {/* Actions — dominant settle button reveals the payment screen */}
        <div className="flex items-center gap-2 px-4 pb-3.5 pt-0">
          <Button
            size="sm"
            onClick={() => setWideModalOpen(true)}
            className="h-9 flex-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700/80 text-zinc-100 text-[11px] font-black gap-1.5 cursor-pointer shadow-xs active:scale-[0.98]"
          >
            <IconMaximize className="size-3.5 text-emerald-400" />
            <span>Details</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            title="Print bill"
            onClick={() =>
              void printBillSlipById(convex, bill._id, sessionToken, "bill").catch(
                () => {},
              )
            }
            className="h-9 rounded-xl border-zinc-700 text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            <IconPrinter className="size-4" />
          </Button>
          {onRequestPayment ? (
            <Button
              size="sm"
              disabled={bill.status !== "open" || remaining <= 0}
              onClick={() => onRequestPayment()}
              className="h-10 flex-[1.8] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black gap-1.5 cursor-pointer shadow-md shadow-emerald-950 active:scale-[0.98] disabled:opacity-40"
            >
              <IconCash className="size-4" />
              <span>Settle · {formatCents(remaining)}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Very Wide Card Modal with Blurred Rest & Close Button */}
      {wideModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md animate-in fade-in-0"
          onClick={() => setWideModalOpen(false)}
        >
          <div
            className="relative flex flex-col w-full max-w-5xl max-h-[92vh] rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Wide Card Header */}
            <div className="flex items-start justify-between gap-4 border-b border-zinc-800/80 bg-zinc-900/70 p-4 sm:p-6">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-xl sm:text-2xl font-black text-zinc-100 tracking-tight truncate">
                    {bill.customerName ??
                      (bill.tableNumber
                        ? `Table ${bill.tableNumber}${bill.section ? ` · ${bill.section}` : ""}`
                        : bill.type.replace("_", " ").toUpperCase())}
                  </h2>
                  {bill.tableNumber ? (
                    <span className="flex items-center gap-1 rounded-md bg-zinc-800 px-2 py-0.5 text-xs font-bold text-zinc-200 border border-zinc-700">
                      <IconArmchair className="size-3.5 text-emerald-400" /> T{bill.tableNumber}
                    </span>
                  ) : null}
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] font-black uppercase tracking-wider",
                      bill.status === "open"
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                        : "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
                    )}
                  >
                    {bill.status}
                  </Badge>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px] font-black uppercase tracking-wider",
                      isSettled
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                        : hasPending
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-400 animate-pulse"
                          : "border-rose-500/40 bg-rose-500/15 text-rose-400",
                    )}
                  >
                    {isSettled ? "Settled" : hasPending ? "Approval Pending" : "Unpaid"}
                  </Badge>
                  <span className="text-zinc-600">·</span>
                  <span className="font-mono text-zinc-300 text-xs font-bold">{bill.billNumber}</span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-xs text-zinc-400 flex items-center gap-1">
                    <IconUser className="size-3.5 text-zinc-500" /> {bill.waiterName}
                  </span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-xs text-zinc-400">{bill.orderCount} order(s)</span>
                  <span className="text-zinc-600">·</span>
                  <span className="text-xs text-zinc-400">{formatDateTime(bill._creationTime)}</span>
                </div>

                {bill.customerNote ? (
                  <p className="mt-2 text-xs italic text-zinc-400 bg-zinc-900/60 p-2 rounded-lg border border-zinc-800/80">
                    "{bill.customerNote}"
                  </p>
                ) : null}
              </div>

              {/* Right: Big Financials & Close Button */}
              <div className="flex items-start gap-4 shrink-0">
                <div className="flex flex-col items-end text-right">
                  <span className="text-2xl font-black font-mono tabular-nums text-zinc-100">
                    {formatCents(bill.totalCents)}
                  </span>
                  {bill.paidCents > 0 ? (
                    <span className="text-xs font-bold text-emerald-400">
                      Paid: {formatCents(bill.paidCents)}
                    </span>
                  ) : null}
                  {remaining > 0 ? (
                    <span className="text-xs font-black font-mono text-rose-400">
                      Due: {formatCents(remaining)}
                    </span>
                  ) : null}
                  {pendingCents > 0 ? (
                    <span className="flex items-center gap-1 text-xs font-bold text-amber-400">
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
                    className="size-9 flex items-center justify-center rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer transition-colors shadow-sm"
                  >
                    <IconPrinter className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setWideModalOpen(false)}
                    className="size-9 flex items-center justify-center rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer transition-colors shadow-sm"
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
                  <TabsList className="grid w-full max-w-md grid-cols-2 rounded-xl bg-zinc-900 border border-zinc-800 mb-4">
                    <TabsTrigger value="orders" className="rounded-lg text-xs font-bold">
                      Orders &amp; Items ({details.orders.length})
                    </TabsTrigger>
                    <TabsTrigger value="history" className="rounded-lg text-xs font-bold gap-1.5">
                      <IconHistory className="size-3.5" />
                      Audit Trail ({details.events?.length ?? 0})
                    </TabsTrigger>
                  </TabsList>

                  {/* TAB 1: Orders and Items Breakdown */}
                  <TabsContent value="orders" className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      {details.orders.map((o) => (
                        <div
                          key={o._id}
                          className="flex flex-col gap-2 rounded-2xl border border-zinc-800/80 bg-zinc-900/70 p-3.5 hover:border-zinc-700 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2 border-b border-zinc-800 pb-2">
                            <div className="flex items-center gap-2">
                              <span className={cn("size-2.5 rounded-full", ORDER_DOT[o.status] ?? "bg-zinc-500")} />
                              <button
                                type="button"
                                onClick={() => {
                                  setWideModalOpen(false)
                                  onOpenOrder?.(o._id)
                                }}
                                className="text-sm font-black text-zinc-100 hover:text-emerald-400 hover:underline cursor-pointer"
                              >
                                {o.orderNumber}
                              </button>
                              <span className="text-xs text-zinc-400">by {o.waiterName}</span>
                              <Badge variant="outline" className="text-[9px] font-black uppercase text-zinc-400">
                                {o.status}
                              </Badge>
                            </div>
                            <span className="text-sm font-black font-mono tabular-nums text-zinc-100">
                              {formatCents(o.totalCents)}
                            </span>
                          </div>

                          {/* Items Table */}
                          {o.items.length > 0 ? (
                            <div className="rounded-xl bg-zinc-950/70 p-2.5 text-xs space-y-1.5">
                              {o.items.map((item) => (
                                <div key={item._id} className="flex justify-between items-center text-zinc-300">
                                  <span className="font-medium">
                                    <strong className="text-zinc-100 mr-1">{item.quantity}</strong>
                                    {item.soldAsShots ? (
                                      <span className="text-emerald-400 font-bold mr-1">shot(s)</span>
                                    ) : (
                                      <span className="text-zinc-400 mr-1">x</span>
                                    )}
                                    {item.productName}
                                    {item.note ? <span className="text-zinc-500 italic ml-1">({item.note})</span> : null}
                                    {item.returnedQty ? (
                                      <span className="text-rose-400 ml-1">(returned: {item.returnedQty})</span>
                                    ) : null}
                                  </span>
                                  <span className="tabular-nums font-mono text-zinc-400">
                                    {formatCents(item.unitPriceCents * item.quantity)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          ) : null}

                          {/* Order Action Buttons — only on non-cancelled orders */}
                          {o.status !== "cancelled" ? (
                            <div className="flex flex-wrap gap-1.5 pt-1 border-t border-zinc-800/60 mt-0.5">
                              {/* Wastage — available for open/sent/dispatched */}
                              {["open", "sent", "dispatched"].includes(o.status) ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openOrderAction(o, "wastage")}
                                  className="h-7 text-[11px] font-bold text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 px-2 rounded-lg gap-1 cursor-pointer"
                                >
                                  <IconAlertTriangle className="size-3" />
                                  Wastage
                                </Button>
                              ) : null}

                              {/* Transfer — available for open/sent; dispatched allowed for counter */}
                              {["open", "sent", "dispatched"].includes(o.status) ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openOrderAction(o, "transfer")}
                                  className="h-7 text-[11px] font-bold text-amber-400 hover:text-amber-300 hover:bg-amber-950/40 px-2 rounded-lg gap-1 cursor-pointer"
                                >
                                  <IconArrowsExchange className="size-3" />
                                  Transfer
                                </Button>
                              ) : null}

                              {/* Return — only on dispatched orders */}
                              {o.status === "dispatched" ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openOrderAction(o, "return")}
                                  className={cn(
                                    "h-7 text-[11px] font-bold px-2 rounded-lg gap-1 cursor-pointer",
                                    o.pendingReturnId
                                      ? "text-amber-300 hover:text-amber-200 hover:bg-amber-950/40"
                                      : "text-sky-400 hover:text-sky-300 hover:bg-sky-950/40",
                                  )}
                                >
                                  <IconRotate className="size-3" />
                                  {o.pendingReturnId ? "Return (pending)" : "Return"}
                                </Button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </TabsContent>

                  {/* TAB 2: Full History & Audit Trail */}
                  <TabsContent value="history">
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 sm:p-5">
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
                                    <span className="w-px h-full min-h-7 bg-zinc-800 my-1" />
                                  ) : null}
                                </div>
                                <div className="min-w-0 flex-1 pb-1">
                                  <div className="flex flex-wrap items-center justify-between gap-1">
                                    <span className="text-xs font-black text-zinc-200">
                                      {meta.label}
                                      {e.orderNumber ? (
                                       <span className="ml-1.5 text-emerald-400 font-mono">({e.orderNumber})</span>
                                      ) : null}
                                    </span>
                                    <span className="text-[10px] font-mono font-bold text-zinc-500">
                                      {formatDateTime(e.at)}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-xs text-zinc-300 font-medium">
                                    {e.summary}
                                  </p>
                                  <div className="mt-1 flex items-center gap-1.5 text-[10px] text-zinc-500">
                                    <span className="font-bold text-zinc-400">{e.actorName}</span>
                                    {e.actorRole ? (
                                      <Badge variant="outline" className="text-[8px] py-0 px-1 border-zinc-800 text-zinc-400 uppercase">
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
            <div className="flex items-center justify-between gap-3 border-t border-zinc-800 bg-zinc-900/80 p-3 sm:p-4">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setWideModalOpen(false)}
                className="h-10 px-4 rounded-xl border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-black text-xs gap-1.5 cursor-pointer"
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
                    className="h-10 px-3 rounded-xl border-sky-500/30 bg-zinc-800 hover:bg-sky-900/40 text-sky-300 font-black text-xs gap-1.5 cursor-pointer"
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
                    className="h-10 px-3 rounded-xl border-indigo-500/30 bg-zinc-800 hover:bg-indigo-900/40 text-indigo-300 font-black text-xs gap-1.5 cursor-pointer"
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
                    className="h-10 px-4 rounded-xl border-zinc-700 bg-zinc-800 hover:bg-zinc-700 font-bold text-zinc-200 cursor-pointer gap-1.5"
                  >
                    <IconPlus className="size-4 text-emerald-400" />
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
                    Settle Bill ({formatCents(remaining)})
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
