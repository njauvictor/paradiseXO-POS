import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconScissors,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosBill, PosBillDetails } from "#/components/pos/posShared"
import { formatCents } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ScrollList } from "#/components/pos/ScrollList"
import { cn } from "#/lib/utils"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong while splitting the bill."
}

interface SplitBillDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialBill: PosBill | null
  allBills?: PosBill[]
  sessionToken?: string
  onSuccess?: (newBillId: Id<"bills">) => void
}

export function SplitBillDialog({
  open,
  onOpenChange,
  initialBill,
  allBills,
  sessionToken,
  onSuccess,
}: SplitBillDialogProps) {
  const [selectedBillId, setSelectedBillId] = React.useState<Id<"bills"> | null>(
    initialBill?._id ?? null,
  )

  React.useEffect(() => {
    if (initialBill?._id) {
      setSelectedBillId(initialBill._id)
    }
  }, [initialBill?._id])

  const sourceBill = React.useMemo(() => {
    if (initialBill && initialBill._id === selectedBillId) return initialBill
    return (allBills ?? []).find((b) => b._id === selectedBillId) ?? null
  }, [initialBill, allBills, selectedBillId])

  const billDetails = useQuery(
    api.bills.billDetails,
    open && selectedBillId && sessionToken !== undefined
      ? { billId: selectedBillId, sessionToken }
      : "skip",
  ) as PosBillDetails | null | undefined

  const [selectedOrderIds, setSelectedOrderIds] = React.useState<Set<Id<"orders">>>(
    new Set(),
  )
  const [expandedOrders, setExpandedOrders] = React.useState<Set<Id<"orders">>>(
    new Set(),
  )
  const [itemSplits, setItemSplits] = React.useState<Record<string, number>>({})
  const [newCustomerName, setNewCustomerName] = React.useState("")
  const [newTableNumber, setNewTableNumber] = React.useState("")
  const [explanation, setExplanation] = React.useState("")
  const [submitting, setSubmitting] = React.useState(false)

  // Reset selections when bill changes
  React.useEffect(() => {
    setSelectedOrderIds(new Set())
    setExpandedOrders(new Set())
    setItemSplits({})
    setExplanation("")
    if (sourceBill) {
      setNewCustomerName(
        sourceBill.customerName
          ? `${sourceBill.customerName} (Split 2)`
          : `Table ${sourceBill.tableNumber ?? "Tab"} (Split 2)`,
      )
      setNewTableNumber(sourceBill.tableNumber ?? "")
    }
  }, [sourceBill?._id])

  const splitBillMutation = useMutation(api.bills.splitBill)

  const toggleOrder = (orderId: Id<"orders">) => {
    setSelectedOrderIds((prev) => {
      const next = new Set(prev)
      if (next.has(orderId)) next.delete(orderId)
      else next.add(orderId)
      return next
    })
  }

  const toggleExpand = (orderId: Id<"orders">) => {
    setExpandedOrders((prev) => {
      const next = new Set(prev)
      if (next.has(orderId)) next.delete(orderId)
      else next.add(orderId)
      return next
    })
  }

  const setItemQty = (itemId: string, maxQty: number, nextQty: number) => {
    const clamped = Math.max(0, Math.min(maxQty, nextQty))
    setItemSplits((prev) => ({
      ...prev,
      [itemId]: clamped,
    }))
  }

  const activeOrders = React.useMemo(() => {
    return (billDetails?.orders ?? []).filter((o) => o.status !== "cancelled")
  }, [billDetails?.orders])

  const totalItemsSplitCount = Object.values(itemSplits).reduce((s, q) => s + q, 0)
  const canSplit = selectedOrderIds.size > 0 || totalItemsSplitCount > 0

  const handleSplit = async () => {
    if (!sourceBill) return
    if (!canSplit) {
      toast.error("Please select at least one order or item to split into Bill 2")
      return
    }

    setSubmitting(true)
    try {
      const itemSplitList: {
        orderId: Id<"orders">
        items: { orderItemId: Id<"orderItems">; quantity: number }[]
      }[] = []

      for (const order of activeOrders) {
        if (!selectedOrderIds.has(order._id)) {
          const splitLines: { orderItemId: Id<"orderItems">; quantity: number }[] = []
          for (const item of order.items) {
            const qty = itemSplits[item._id] ?? 0
            if (qty > 0) {
              splitLines.push({ orderItemId: item._id, quantity: qty })
            }
          }
          if (splitLines.length > 0) {
            itemSplitList.push({ orderId: order._id, items: splitLines })
          }
        }
      }

      const res = await splitBillMutation({
        sessionToken,
        sourceBillId: sourceBill._id,
        orderIdsToMove: Array.from(selectedOrderIds),
        itemSplits: itemSplitList.length > 0 ? itemSplitList : undefined,
        newCustomerName: newCustomerName.trim() || undefined,
        newTableNumber: newTableNumber.trim() || undefined,
        explanation: explanation.trim() || undefined,
      })

      toast.success(`Bill successfully split into ${res.newBillNumber}!`)
      onOpenChange(false)
      onSuccess?.(res.newBillId)
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col p-0 overflow-hidden bg-zinc-950 border-zinc-800 text-zinc-100">
        <DialogHeader className="p-4 sm:p-5 border-b-2 border-sky-500/40 bg-gradient-to-r from-sky-950/60 to-zinc-900">
          <div className="flex items-center gap-2 text-sky-400 text-xs font-black uppercase tracking-widest">
            <IconScissors className="size-4" />
            <span>Split Bill</span>
          </div>
          <DialogTitle className="text-lg sm:text-xl font-black text-zinc-100 tracking-tight">
            {sourceBill ? (
              <span>
                {sourceBill.customerName ?? `Table ${sourceBill.tableNumber ?? "Tab"}`}{" "}
                <span className="font-mono text-sky-400">({sourceBill.billNumber})</span>
              </span>
            ) : (
              "Select a Bill to Split"
            )}
          </DialogTitle>
          <DialogDescription className="text-xs text-zinc-400">
            Tick orders or individual items to move into a new bill.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Bill Picker if none preselected */}
          {!initialBill && allBills && allBills.length > 0 ? (
            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-zinc-300">Source Bill</Label>
              <select
                value={selectedBillId ?? ""}
                onChange={(e) => setSelectedBillId(e.target.value as Id<"bills">)}
                className="w-full h-10 rounded-xl bg-zinc-900 border-2 border-sky-500/50 px-3 text-xs font-bold text-zinc-100 focus:border-sky-400 outline-none"
              >
                <option value="" disabled>
                  Choose bill to split…
                </option>
                {allBills.map((b) => (
                  <option key={b._id} value={b._id}>
                    {b.billNumber} · {b.customerName ?? `Table ${b.tableNumber ?? "Tab"}`} ({formatCents(b.totalCents)})
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {/* New Bill Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-sky-950/30 border-2 border-sky-500/40">
            <div>
              <Label className="text-xs font-bold text-sky-300 mb-1 block">
                New Bill 2 Name / Label
              </Label>
              <Input
                value={newCustomerName}
                onChange={(e) => setNewCustomerName(e.target.value)}
                placeholder="e.g. Table 4 (Split 2)"
                className="h-9 rounded-xl bg-zinc-900 border-zinc-700 text-xs font-bold text-zinc-100 focus:border-sky-400"
              />
            </div>
            <div>
              <Label className="text-xs font-bold text-sky-300 mb-1 block">
                Table # (optional)
              </Label>
              <Input
                value={newTableNumber}
                onChange={(e) => setNewTableNumber(e.target.value)}
                placeholder="e.g. 4"
                className="h-9 rounded-xl bg-zinc-900 border-zinc-700 text-xs font-bold text-zinc-100 focus:border-sky-400"
              />
            </div>
          </div>

          {/* Explanation */}
          <div className="space-y-1.5">
            <Label className="text-xs font-bold text-zinc-300">
              Reason / Explanation <span className="text-zinc-500 font-medium">(optional)</span>
            </Label>
            <Textarea
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="e.g. Guest paying separately, wrong item on this bill…"
              rows={2}
              className="rounded-xl bg-zinc-900 border-zinc-700 text-xs font-medium text-zinc-100 placeholder:text-zinc-600 focus:border-sky-400 resize-none"
            />
          </div>

          {/* Orders & Items Selection */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-black uppercase tracking-wider text-zinc-300">
                Move to Bill 2
              </Label>
              <span className="text-[11px] font-black text-sky-400 bg-sky-500/15 border border-sky-500/40 rounded-full px-2 py-0.5">
                {selectedOrderIds.size} order(s) · {totalItemsSplitCount} item(s)
              </span>
            </div>

            {billDetails === undefined ? (
              <div className="p-8 text-center text-xs text-zinc-500">Loading bill orders…</div>
            ) : activeOrders.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500 rounded-xl border-2 border-dashed border-zinc-800">
                No active orders found in this bill to split.
              </div>
            ) : (
              <ScrollList viewportClassName="max-h-[42vh] space-y-2 pr-8">
                {activeOrders.map((order) => {
                  const isOrderSelected = selectedOrderIds.has(order._id)
                  const isExpanded = expandedOrders.has(order._id)

                  return (
                    <div
                      key={order._id}
                      className={cn(
                        "rounded-2xl border-2 transition-all overflow-hidden",
                        isOrderSelected
                          ? "border-sky-400 bg-sky-500/15 shadow-[0_0_0_1px_rgba(56,189,248,0.4)]"
                          : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-600",
                      )}
                    >
                      {/* Order Row Header */}
                      <div className="flex items-center justify-between p-3 gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            onClick={() => toggleOrder(order._id)}
                            className={cn(
                              "size-6 rounded-lg border-2 flex items-center justify-center transition-colors cursor-pointer shrink-0",
                              isOrderSelected
                                ? "bg-sky-500 border-sky-300 text-white"
                                : "border-zinc-600 bg-zinc-800 hover:border-sky-400",
                            )}
                          >
                            {isOrderSelected ? <IconCheck className="size-4 stroke-[3]" /> : null}
                          </button>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-black text-zinc-100">
                                {order.orderNumber}
                              </span>
                              <Badge
                                variant="outline"
                                className="text-[9px] font-black uppercase text-zinc-400 py-0"
                              >
                                {order.status}
                              </Badge>
                              <span className="text-[11px] text-zinc-500 truncate">
                                by {order.waiterName}
                              </span>
                            </div>
                            <span className="text-[11px] text-zinc-400 font-bold">
                              {order.items.length} item(s)
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono text-sm font-black tabular-nums text-white">
                            {formatCents(order.totalCents)}
                          </span>

                          {!isOrderSelected && order.items.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => toggleExpand(order._id)}
                              className="size-7 rounded-lg bg-zinc-800 hover:bg-sky-600 border border-zinc-700 hover:border-sky-400 text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                              title="Split individual items"
                            >
                              {isExpanded ? (
                                <IconChevronDown className="size-4" />
                              ) : (
                                <IconChevronRight className="size-4" />
                              )}
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {/* Item level split drawer */}
                      {!isOrderSelected && isExpanded && order.items.length > 0 ? (
                        <div className="border-t-2 border-sky-500/30 bg-zinc-950/80 p-3 space-y-2">
                          <p className="text-[10px] font-black uppercase tracking-wider text-sky-400">
                            Split specific items:
                          </p>
                          <div className="space-y-1.5">
                            {order.items.map((item) => {
                              const currQty = itemSplits[item._id] ?? 0

                              return (
                                <div
                                  key={item._id}
                                  className="flex items-center justify-between text-xs py-1.5 px-2.5 rounded-lg bg-zinc-900 border border-zinc-700/80"
                                >
                                  <div className="min-w-0 pr-2">
                                    <span className="font-bold text-zinc-200 truncate block">
                                      {item.productName}
                                    </span>
                                    <span className="text-[10px] text-zinc-500 font-mono">
                                      {formatCents(item.unitPriceCents)} each · available: {item.quantity}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-[11px] text-sky-400 font-bold">
                                      Move:
                                    </span>
                                    <div className="flex items-center rounded-lg bg-zinc-800 border border-zinc-600 overflow-hidden">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setItemQty(item._id, item.quantity, currQty - 1)
                                        }
                                        disabled={currQty <= 0}
                                        className="size-6 flex items-center justify-center text-zinc-300 hover:text-white hover:bg-sky-600 disabled:opacity-40 cursor-pointer font-bold"
                                      >
                                        -
                                      </button>
                                      <span className="w-7 text-center font-black text-xs font-mono text-white bg-zinc-900">
                                        {currQty}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setItemQty(item._id, item.quantity, currQty + 1)
                                        }
                                        disabled={currQty >= item.quantity}
                                        className="size-6 flex items-center justify-center text-zinc-300 hover:text-white hover:bg-sky-600 disabled:opacity-40 cursor-pointer font-bold"
                                      >
                                        +
                                      </button>
                                    </div>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() =>
                                        setItemQty(
                                          item._id,
                                          item.quantity,
                                          currQty === item.quantity ? 0 : item.quantity,
                                        )
                                      }
                                      className="h-6 text-[10px] px-1.5 font-black text-sky-400 hover:text-sky-300 hover:bg-sky-500/15"
                                    >
                                      {currQty === item.quantity ? "Clear" : "All"}
                                    </Button>
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </ScrollList>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-3.5 sm:p-4 border-t-2 border-sky-500/40 bg-zinc-900 flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            className="text-xs font-bold text-zinc-400 hover:text-zinc-200"
          >
            Cancel
          </Button>

          <Button
            type="button"
            onClick={handleSplit}
            disabled={!canSplit || submitting}
            className="h-11 px-6 rounded-xl bg-sky-500 hover:bg-sky-400 text-zinc-950 font-black text-xs gap-2 cursor-pointer shadow-lg shadow-sky-950 disabled:opacity-50 border-2 border-sky-300/60"
          >
            <IconScissors className="size-4" />
            <span>{submitting ? "Splitting…" : "Confirm Split"}</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
