import * as React from "react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconAlertTriangle,
  IconArrowsExchange,
  IconCheck,
  IconClock,
  IconRotate,
  IconTrash,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosBill } from "#/components/pos/posShared"
import { ScrollList } from "#/components/pos/ScrollList"
import { formatCents } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "#/lib/utils"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

export type OrderActionItem = {
  _id: Id<"orderItems">
  productName: string
  unitPriceCents: number
  quantity: number
  returnedQty?: number
}

export type OrderActionTarget = {
  _id: Id<"orders">
  orderNumber: string
  status: string
  totalCents: number
  billId?: Id<"bills">
  billNumber?: string
  tableNumber?: string
  customerName?: string
  waiterName?: string
  saleId?: Id<"sales">
  pendingReturnId?: Id<"returnRequests">
  items?: OrderActionItem[]
}

const WASTAGE_REASON_CHIPS = [
  "Spilled / dropped tray",
  "Broken bottle / glass",
  "Burnt / kitchen prep error",
  "Customer rejected before delivery",
  "Wrong pour / beverage mistake",
]

const RETURN_REASON_CHIPS = [
  "Customer changed mind",
  "Wrong drink/item delivered",
  "Defective taste / flat",
  "Customer left table",
]

interface OrderActionModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  order: OrderActionTarget | null
  initialTab?: "wastage" | "transfer" | "return"
  sessionToken?: string
  canConfirmReturnDirectly?: boolean
  allBills?: PosBill[]
  onSuccess?: () => void
}

export function OrderActionModal({
  open,
  onOpenChange,
  order,
  initialTab = "wastage",
  sessionToken,
  canConfirmReturnDirectly = false,
  allBills = [],
  onSuccess,
}: OrderActionModalProps) {
  const [tab, setTab] = React.useState<"wastage" | "transfer" | "return">(initialTab)

  React.useEffect(() => {
    if (open) {
      setTab(initialTab)
    }
  }, [open, initialTab])

  // ---------------- WASTAGE STATE ----------------
  const [wasteExplanation, setWasteExplanation] = React.useState("")
  const [wastePending, setWastePending] = React.useState(false)
  const wasteOrderMutation = useMutation(api.orders.wasteOrder)

  // ---------------- TRANSFER STATE ----------------
  const [targetBillId, setTargetBillId] = React.useState<Id<"bills"> | null>(null)
  const [transferPending, setTransferPending] = React.useState(false)
  const [searchBill, setSearchBill] = React.useState("")
  const transferOrderMutation = useMutation(api.bills.transferOrder)

  // ---------------- RETURN STATE ----------------
  const [returnQty, setReturnQty] = React.useState<Record<string, number>>({})
  const [returnReason, setReturnReason] = React.useState("")
  const [returnPending, setReturnPending] = React.useState(false)
  const requestReturnMutation = useMutation(api.sales.requestReturn)
  const returnSaleItemsMutation = useMutation(api.sales.returnSaleItems)
  const confirmReturnRequestMutation = useMutation(api.sales.confirmReturnRequest)

  // Reset form when order changes
  React.useEffect(() => {
    setWasteExplanation("")
    setTargetBillId(null)
    setReturnReason("")
    setSearchBill("")
    // Initialize return quantities to 0
    setReturnQty({})
  }, [order?._id, open])

  if (!order) return null

  const items = order.items ?? []
  const returnableItems = items.filter((i) => {
    const left = i.quantity - (i.returnedQty ?? 0)
    return left > 0
  })

  // Transfer candidate bills (exclude current bill)
  const transferCandidateBills = allBills.filter(
    (b) => b._id !== order.billId && b.status === "open",
  )
  const filteredTransferBills = transferCandidateBills.filter((b) => {
    const q = searchBill.trim().toLowerCase()
    if (!q) return true
    return (
      b.billNumber.toLowerCase().includes(q) ||
      (b.customerName ?? "").toLowerCase().includes(q) ||
      (b.tableNumber ?? "").toLowerCase().includes(q) ||
      b.waiterName.toLowerCase().includes(q)
    )
  })

  // ---------------- HANDLERS ----------------
  const handleWasteSubmit = async () => {
    if (!wasteExplanation.trim()) {
      toast.error("Please enter or select an explanation for wastage")
      return
    }

    setWastePending(true)
    try {
      await wasteOrderMutation({
        sessionToken,
        orderId: order._id,
        explanation: wasteExplanation.trim(),
      })
      toast.success(`Order ${order.orderNumber} recorded as wastage (destroyed)`)
      onOpenChange(false)
      onSuccess?.()
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setWastePending(false)
    }
  }

  const handleTransferSubmit = async () => {
    if (!targetBillId) {
      toast.error("Please select a target bill to transfer this order to")
      return
    }

    setTransferPending(true)
    try {
      await transferOrderMutation({
        sessionToken,
        orderId: order._id,
        targetBillId,
      })
      toast.success(`Order ${order.orderNumber} transferred to new bill!`)
      onOpenChange(false)
      onSuccess?.()
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setTransferPending(false)
    }
  }

  const handleSelectAllReturn = () => {
    const all: Record<string, number> = {}
    for (const item of returnableItems) {
      const left = item.quantity - (item.returnedQty ?? 0)
      all[item._id] = left
    }
    setReturnQty(all)
  }

  const handleReturnSubmit = async () => {
    if (!order.saleId && (order.status === "open" || order.status === "sent")) {
      toast.error(
        "Order has not been dispatched yet. You can cancel or edit it instead.",
      )
      return
    }
    if (!order.saleId) {
      toast.error("This order has no completed sale to return against.")
      return
    }

    const lines: { orderItemId: Id<"orderItems">; quantity: number }[] = []
    for (const item of returnableItems) {
      const qty = returnQty[item._id] ?? 0
      if (qty > 0) {
        lines.push({
          orderItemId: item._id,
          quantity: qty,
        })
      }
    }

    if (lines.length === 0) {
      toast.error("Please select at least one item and quantity to return")
      return
    }

    setReturnPending(true)
    try {
      if (canConfirmReturnDirectly) {
        // Counter direct return
        const res = await returnSaleItemsMutation({
          sessionToken,
          saleId: order.saleId,
          items: lines,
          reason: returnReason.trim() || undefined,
        })
        toast.success(
          `Return confirmed directly · ${formatCents(res.returnedCents)} refunded to customer`,
        )
      } else {
        // Waiter request return -> counter must confirm
        await requestReturnMutation({
          sessionToken,
          saleId: order.saleId,
          items: lines,
          reason: returnReason.trim() || undefined,
        })
        toast.success(
          `Return request submitted! Counter must confirm receipt of returned goods.`,
        )
      }
      onOpenChange(false)
      onSuccess?.()
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setReturnPending(false)
    }
  }

  const handleApprovePendingReturn = async () => {
    if (!order.pendingReturnId) return
    setReturnPending(true)
    try {
      await confirmReturnRequestMutation({
        sessionToken,
        requestId: order.pendingReturnId,
        approve: true,
      })
      toast.success("Return request approved and applied!")
      onOpenChange(false)
      onSuccess?.()
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setReturnPending(false)
    }
  }

  const isDispatchedOrClosed =
    order.status === "dispatched" || order.status === "closed"

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[92vh] flex flex-col p-0 overflow-hidden bg-zinc-950 border-zinc-800 text-zinc-100">
        <DialogHeader className="p-4 sm:p-5 border-b border-zinc-800 bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-mono text-base font-black text-zinc-100">
                {order.orderNumber}
              </span>
              <Badge
                variant="outline"
                className="text-[10px] font-black uppercase text-zinc-400 py-0"
              >
                {order.status}
              </Badge>
              {order.tableNumber ? (
                <Badge variant="outline" className="text-[10px] text-emerald-400 py-0">
                  T{order.tableNumber}
                </Badge>
              ) : null}
            </div>
            <span className="font-mono text-base font-black tabular-nums text-zinc-100">
              {formatCents(order.totalCents)}
            </span>
          </div>
          <DialogDescription className="text-xs text-zinc-400 mt-1">
            Order currently on {order.billNumber ?? "Bill"} · opened by {order.waiterName ?? "waiter"}
          </DialogDescription>
        </DialogHeader>

        {/* Tab Selection */}
        <div className="px-4 pt-3">
          <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="w-full">
            <TabsList className="grid grid-cols-3 h-10 w-full rounded-xl bg-zinc-900 border border-zinc-800 p-1">
              <TabsTrigger
                value="wastage"
                className="rounded-lg text-xs font-bold gap-1.5 data-[state=active]:bg-rose-600 data-[state=active]:text-white"
              >
                <IconTrash className="size-3.5" />
                <span>Wastage</span>
              </TabsTrigger>
              <TabsTrigger
                value="transfer"
                className="rounded-lg text-xs font-bold gap-1.5 data-[state=active]:bg-amber-600 data-[state=active]:text-white"
              >
                <IconArrowsExchange className="size-3.5" />
                <span>Transfer Bill</span>
              </TabsTrigger>
              <TabsTrigger
                value="return"
                className="rounded-lg text-xs font-bold gap-1.5 data-[state=active]:bg-sky-600 data-[state=active]:text-white"
              >
                <IconRotate className="size-3.5" />
                <span>Return / Refund</span>
              </TabsTrigger>
            </TabsList>

            {/* TAB 1: WASTAGE */}
            <TabsContent value="wastage" className="pt-3 pb-2 focus-visible:outline-none">
             <ScrollList viewportClassName="max-h-[52vh] pr-8">
             <div className="space-y-3 pb-2">
              <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3 text-xs text-rose-300 space-y-1">
                <p className="font-black flex items-center gap-1.5 text-rose-200">
                  <IconAlertTriangle className="size-4 text-rose-400" />
                  Order Destroyed Before Customer Took It
                </p>
                <p className="text-[11px] text-rose-300/80 leading-relaxed">
                  Use this when drinks/food were spilled, broken, or ruined before delivery.
                  Stock is logged under wastage loss and the bill total is relieved.
                </p>
              </div>

              {/* Fast 1-Click Explanation Chips */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-zinc-300">
                  Quick Explanation (1-Click):
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  {WASTAGE_REASON_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setWasteExplanation(chip)}
                      className={cn(
                        "rounded-lg px-2.5 py-1 text-xs font-bold transition-all cursor-pointer border",
                        wasteExplanation === chip
                          ? "bg-rose-500 border-rose-400 text-white shadow-xs"
                          : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-white",
                      )}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>

              {/* Custom Explanation Input */}
              <div className="space-y-1">
                <Label className="text-xs font-bold text-zinc-300">
                  Explanation details:
                </Label>
                <Textarea
                  value={wasteExplanation}
                  onChange={(e) => setWasteExplanation(e.target.value)}
                  placeholder="Explain how the order was destroyed / reason for wastage…"
                  className="rounded-xl bg-zinc-900 border-zinc-800 text-xs min-h-[75px]"
                />
              </div>

              <Button
                type="button"
                onClick={handleWasteSubmit}
                disabled={!wasteExplanation.trim() || wastePending}
                className="w-full h-10 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs gap-2 cursor-pointer shadow-md shadow-rose-950"
              >
                <IconTrash className="size-4" />
                <span>
                  {wastePending ? "Recording Wastage…" : "Confirm Wastage (Cancel Order)"}
                </span>
              </Button>
             </div>
             </ScrollList>
            </TabsContent>

            {/* TAB 2: TRANSFER ORDER TO CORRECT BILL */}
            <TabsContent value="transfer" className="pt-3 pb-2 focus-visible:outline-none">
             <ScrollList viewportClassName="max-h-[52vh] pr-8">
             <div className="space-y-3 pb-2">
              <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-300 space-y-1">
                <p className="font-black flex items-center gap-1.5 text-amber-200">
                  <IconArrowsExchange className="size-4 text-amber-400" />
                  Correcting Order to Its Proper Bill
                </p>
                <p className="text-[11px] text-amber-300/80 leading-relaxed">
                  Accidentally placed this order on the wrong bill/table? Select the correct open bill below to move it instantly.
                </p>
              </div>

              {/* Search input for target bill */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-zinc-300">
                  Select Destination Bill:
                </Label>
                <Input
                  value={searchBill}
                  onChange={(e) => setSearchBill(e.target.value)}
                  placeholder="Filter by bill #, customer, table, waiter…"
                  className="h-9 rounded-xl bg-zinc-900 border-zinc-800 text-xs font-medium"
                />
              </div>

              {/* Destination bills list */}
              <div className="space-y-1.5">
                {filteredTransferBills.length === 0 ? (
                  <div className="p-6 text-center text-xs text-zinc-500 rounded-xl border border-dashed border-zinc-800">
                    No matching open bills available to receive this order.
                  </div>
                ) : (
                  filteredTransferBills.map((b) => {
                    const isSelected = targetBillId === b._id

                    return (
                      <div
                        key={b._id}
                        onClick={() => setTargetBillId(b._id)}
                        className={cn(
                          "flex items-center justify-between p-2.5 rounded-xl border transition-all cursor-pointer text-xs",
                          isSelected
                            ? "border-amber-500 bg-amber-950/30 text-zinc-100"
                            : "border-zinc-800/80 bg-zinc-900/60 hover:border-zinc-700 text-zinc-300",
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={cn(
                              "size-4 rounded-full border flex items-center justify-center shrink-0",
                              isSelected
                                ? "border-amber-400 bg-amber-500"
                                : "border-zinc-700",
                            )}
                          >
                            {isSelected ? <div className="size-1.5 rounded-full bg-white" /> : null}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold">{b.billNumber}</span>
                              <span className="font-semibold truncate">
                                {b.customerName ?? `Table ${b.tableNumber ?? "Tab"}`}
                              </span>
                              {b.tableNumber ? (
                                <Badge variant="outline" className="text-[9px] py-0 text-emerald-400">
                                  T{b.tableNumber}
                                </Badge>
                              ) : null}
                            </div>
                            <span className="text-[10px] text-zinc-500">
                              by {b.waiterName} · {b.orderCount} order(s)
                            </span>
                          </div>
                        </div>

                        <span className="font-mono font-bold tabular-nums text-zinc-200 shrink-0">
                          {formatCents(b.totalCents)}
                        </span>
                      </div>
                    )
                  })
                )}
              </div>

              <Button
                type="button"
                onClick={handleTransferSubmit}
                disabled={!targetBillId || transferPending}
                className="w-full h-10 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-black text-xs gap-2 cursor-pointer shadow-md shadow-amber-950"
              >
                <IconArrowsExchange className="size-4" />
                <span>
                  {transferPending ? "Transferring Order…" : "Transfer to Selected Bill"}
                </span>
              </Button>
             </div>
             </ScrollList>
            </TabsContent>

            {/* TAB 3: RETURN / REFUND ORDER */}
            <TabsContent value="return" className="pt-3 pb-2 focus-visible:outline-none">
             <ScrollList viewportClassName="max-h-[52vh] pr-8">
             <div className="space-y-3 pb-2">
              {/* If there is a pending return on this order awaiting counter */}
              {order.pendingReturnId ? (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-black text-amber-400 flex items-center gap-1.5">
                      <IconClock className="size-4 animate-spin" />
                      Return Request Pending Counter Confirmation
                    </p>
                    <Badge variant="outline" className="border-amber-500 text-amber-400 text-[9px]">
                      Awaiting Counter
                    </Badge>
                  </div>
                  <p className="text-[11px] text-zinc-300">
                    A return request was already submitted for this order.
                  </p>
                  {canConfirmReturnDirectly ? (
                    <Button
                      size="sm"
                      onClick={handleApprovePendingReturn}
                      disabled={returnPending}
                      className="w-full h-8 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs gap-1.5 cursor-pointer"
                    >
                      <IconCheck className="size-3.5" />
                      <span>{returnPending ? "Approving…" : "Approve Return Now (Counter)"}</span>
                    </Button>
                  ) : (
                    <p className="text-[10px] text-amber-400 font-bold italic">
                      Please ask the counter operator to approve the return.
                    </p>
                  )}
                </div>
              ) : null}

              {/* Status explanation */}
              <div
                className={cn(
                  "rounded-xl border p-3 text-xs space-y-1",
                  canConfirmReturnDirectly
                    ? "border-sky-500/30 bg-sky-950/20 text-sky-300"
                    : "border-amber-500/30 bg-amber-950/20 text-amber-300",
                )}
              >
                <p className="font-black flex items-center gap-1.5">
                  <IconRotate className="size-4" />
                  {canConfirmReturnDirectly
                    ? "Counter Direct Return & Refund"
                    : "Waiter Return Request — Counter Must Confirm"}
                </p>
                <p className="text-[11px] leading-relaxed opacity-90">
                  {canConfirmReturnDirectly
                    ? "Counter applies returns directly to stock and refunds the customer immediately."
                    : "Waiter returns submit a request. The counter must confirm receipt of returned goods before totals adjust."}
                </p>
              </div>

              {!isDispatchedOrClosed ? (
                <div className="p-4 rounded-xl bg-zinc-900 border border-zinc-800 text-center text-xs text-zinc-400 space-y-2">
                  <p>
                    This order is <strong className="text-zinc-200">{order.status}</strong> (not dispatched yet).
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Returns apply to dispatched or served orders. If destroyed before delivery, use the <strong>Wastage</strong> tab.
                  </p>
                </div>
              ) : returnableItems.length === 0 ? (
                <div className="p-6 text-center text-xs text-zinc-500 rounded-xl border border-dashed border-zinc-800">
                  All items on this order have already been returned.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold text-zinc-300">
                      Items to Return:
                    </Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={handleSelectAllReturn}
                      className="h-6 text-[11px] text-sky-400 hover:text-sky-300 px-2 cursor-pointer"
                    >
                      Select Entire Order
                    </Button>
                  </div>

                  {/* Return item rows */}
                  <div className="space-y-1.5">
                    {returnableItems.map((item) => {
                      const maxQty = item.quantity - (item.returnedQty ?? 0)
                      const currQty = returnQty[item._id] ?? 0

                      return (
                        <div
                          key={item._id}
                          className="flex items-center justify-between p-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs"
                        >
                          <div className="min-w-0 pr-2">
                            <span className="font-bold text-zinc-200 truncate block">
                              {item.productName}
                            </span>
                            <span className="text-[10px] text-zinc-500 font-mono">
                              {formatCents(item.unitPriceCents)} each · Available: {maxQty}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="flex items-center rounded-lg bg-zinc-800 border border-zinc-700 overflow-hidden">
                              <button
                                type="button"
                                onClick={() =>
                                  setReturnQty((p) => ({
                                    ...p,
                                    [item._id]: Math.max(0, currQty - 1),
                                  }))
                                }
                                disabled={currQty <= 0}
                                className="size-6 flex items-center justify-center text-zinc-400 hover:text-white disabled:opacity-30 cursor-pointer"
                              >
                                -
                              </button>
                              <span className="w-6 text-center font-bold text-xs font-mono text-zinc-100">
                                {currQty}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setReturnQty((p) => ({
                                    ...p,
                                    [item._id]: Math.min(maxQty, currQty + 1),
                                  }))
                                }
                                disabled={currQty >= maxQty}
                                className="size-6 flex items-center justify-center text-zinc-400 hover:text-white disabled:opacity-30 cursor-pointer"
                              >
                                +
                              </button>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {/* Quick Return Reason Chips */}
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-zinc-300">
                      Reason for Return (1-Click):
                    </Label>
                    <div className="flex flex-wrap gap-1.5">
                      {RETURN_REASON_CHIPS.map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => setReturnReason(chip)}
                          className={cn(
                            "rounded-lg px-2 py-0.5 text-[11px] font-bold transition-all cursor-pointer border",
                            returnReason === chip
                              ? "bg-sky-500 border-sky-400 text-white"
                              : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700",
                          )}
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                  </div>

                  <Button
                    type="button"
                    onClick={handleReturnSubmit}
                    disabled={
                      Object.values(returnQty).reduce((s, q) => s + q, 0) === 0 ||
                      returnPending
                    }
                    className="w-full h-10 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-black text-xs gap-2 cursor-pointer shadow-md shadow-sky-950"
                  >
                    <IconRotate className="size-4" />
                    <span>
                      {returnPending
                        ? "Processing Return…"
                        : canConfirmReturnDirectly
                          ? "Confirm & Process Direct Return"
                          : "Submit Return Request (To Counter)"}
                    </span>
                  </Button>
                </>
              )}
             </div>
             </ScrollList>
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  )
}
