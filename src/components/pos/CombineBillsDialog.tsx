import * as React from "react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconArmchair,
  IconArrowsJoin2,
  IconCheck,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosBill } from "#/components/pos/posShared"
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
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ScrollList } from "#/components/pos/ScrollList"
import { cn } from "#/lib/utils"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong while combining bills."
}

interface CombineBillsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialTargetBill: PosBill | null
  allBills?: PosBill[]
  sessionToken?: string
  onSuccess?: (targetBillId: Id<"bills">) => void
}

export function CombineBillsDialog({
  open,
  onOpenChange,
  initialTargetBill,
  allBills = [],
  sessionToken,
  onSuccess,
}: CombineBillsDialogProps) {
  const [targetBillId, setTargetBillId] = React.useState<Id<"bills"> | null>(
    initialTargetBill?._id ?? null,
  )
  const [selectedSourceIds, setSelectedSourceIds] = React.useState<Set<Id<"bills">>>(
    new Set(),
  )
  const [explanation, setExplanation] = React.useState("")
  const [submitting, setSubmitting] = React.useState(false)

  // Reset when dialog opens or initial bill changes
  React.useEffect(() => {
    if (initialTargetBill?._id) {
      setTargetBillId(initialTargetBill._id)
    } else if (allBills.length > 0 && !targetBillId) {
      setTargetBillId(allBills[0]._id)
    }
    setSelectedSourceIds(new Set())
    setExplanation("")
  }, [open, initialTargetBill?._id])

  const targetBill = React.useMemo(() => {
    return allBills.find((b) => b._id === targetBillId) ?? null
  }, [allBills, targetBillId])

  // Available bills to merge (excluding target bill)
  const candidateBills = React.useMemo(() => {
    return allBills.filter((b) => b._id !== targetBillId && b.status === "open")
  }, [allBills, targetBillId])

  const toggleSourceBill = (billId: Id<"bills">) => {
    setSelectedSourceIds((prev) => {
      const next = new Set(prev)
      if (next.has(billId)) next.delete(billId)
      else next.add(billId)
      return next
    })
  }

  const selectedBills = candidateBills.filter((b) => selectedSourceIds.has(b._id))
  const mergedTotalCents = selectedBills.reduce((s, b) => s + b.totalCents, 0)
  const mergedOrderCount = selectedBills.reduce((s, b) => s + b.orderCount, 0)

  const combineBillsMutation = useMutation(api.bills.combineBills)

  const handleCombine = async () => {
    if (!targetBill) return
    if (selectedSourceIds.size === 0) {
      toast.error("Please select at least one bill to combine into this bill")
      return
    }

    setSubmitting(true)
    try {
      const res = await combineBillsMutation({
        sessionToken,
        targetBillId: targetBill._id,
        sourceBillIds: Array.from(selectedSourceIds),
        explanation: explanation.trim() || undefined,
      })

      toast.success(
        `Combined into ${res.targetBillNumber}! (${res.ordersMovedCount} order(s) moved)`,
      )
      onOpenChange(false)
      onSuccess?.(res.targetBillId)
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col p-0 overflow-hidden bg-zinc-950 border-zinc-800 text-zinc-100">
        <DialogHeader className="p-4 sm:p-5 border-b-2 border-violet-500/40 bg-gradient-to-r from-violet-950/60 to-zinc-900">
          <div className="flex items-center gap-2 text-violet-400 text-xs font-black uppercase tracking-widest">
            <IconArrowsJoin2 className="size-4" />
            <span>Combine Bills</span>
          </div>
          <DialogTitle className="text-lg sm:text-xl font-black text-zinc-100 tracking-tight">
            Merge Bills Into One Tab
          </DialogTitle>
          <DialogDescription className="text-xs text-zinc-400">
            Pick a target bill, then tick the bills to merge into it.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Target Bill Selection */}
          <div className="space-y-1.5">
            <Label className="text-xs font-bold text-zinc-300">Keep This Bill Open</Label>
            <select
              value={targetBillId ?? ""}
              onChange={(e) => {
                const nextId = e.target.value as Id<"bills">
                setTargetBillId(nextId)
                setSelectedSourceIds((prev) => {
                  const next = new Set(prev)
                  next.delete(nextId)
                  return next
                })
              }}
              className="w-full h-11 rounded-xl bg-zinc-900 border-2 border-violet-500/50 px-3 text-xs font-bold text-zinc-100 focus:border-violet-400 outline-none"
            >
              {allBills.map((b) => (
                <option key={b._id} value={b._id}>
                  {b.billNumber} · {b.customerName ?? `Table ${b.tableNumber ?? "Tab"}`} ({formatCents(b.totalCents)})
                </option>
              ))}
            </select>
          </div>

          {targetBill ? (
            <div className="p-3.5 rounded-2xl bg-violet-500/15 border-2 border-violet-500/50 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-black text-violet-300">
                    {targetBill.billNumber}
                  </span>
                  <span className="text-sm font-black text-zinc-100">
                    {targetBill.customerName ?? `Table ${targetBill.tableNumber ?? "Tab"}`}
                  </span>
                  {targetBill.tableNumber ? (
                    <Badge variant="outline" className="border-violet-400/60 text-violet-300 font-black">
                      T{targetBill.tableNumber}
                    </Badge>
                  ) : null}
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 font-bold">
                  by {targetBill.waiterName} · {targetBill.orderCount} order(s)
                </p>
              </div>
              <span className="font-mono text-lg font-black tabular-nums text-violet-200">
                {formatCents(targetBill.totalCents)}
              </span>
            </div>
          ) : null}

          {/* Explanation */}
          <div className="space-y-1.5">
            <Label className="text-xs font-bold text-zinc-300">
              Reason / Explanation <span className="text-zinc-500 font-medium">(optional)</span>
            </Label>
            <Textarea
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="e.g. Guests joining one tab, split bills paid together…"
              rows={2}
              className="rounded-xl bg-zinc-900 border-zinc-700 text-xs font-medium text-zinc-100 placeholder:text-zinc-600 focus:border-violet-400 resize-none"
            />
          </div>

          {/* Source Bills Picker */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-black uppercase tracking-wider text-zinc-300">
                Bills to Merge In
              </Label>
              <span className="text-[11px] font-black text-violet-300 bg-violet-500/15 border border-violet-500/40 rounded-full px-2 py-0.5">
                {selectedSourceIds.size} selected
              </span>
            </div>

            {candidateBills.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-500 rounded-2xl border-2 border-dashed border-zinc-800">
                No other open bills available to combine.
              </div>
            ) : (
              <ScrollList viewportClassName="max-h-[38vh] grid gap-2 pr-8 content-start">
                {candidateBills.map((b) => {
                  const isSelected = selectedSourceIds.has(b._id)

                  return (
                    <div
                      key={b._id}
                      onClick={() => toggleSourceBill(b._id)}
                      className={cn(
                        "flex items-center justify-between p-3 rounded-2xl border-2 transition-all cursor-pointer",
                        isSelected
                          ? "border-violet-400 bg-violet-500/20 shadow-[0_0_0_1px_rgba(167,139,250,0.4)]"
                          : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-600",
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={cn(
                            "size-6 rounded-lg border-2 flex items-center justify-center transition-colors shrink-0",
                            isSelected
                              ? "bg-violet-500 border-violet-300 text-white"
                              : "border-zinc-600 bg-zinc-800",
                          )}
                        >
                          {isSelected ? <IconCheck className="size-4 stroke-[3]" /> : null}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-black text-zinc-100">
                              {b.billNumber}
                            </span>
                            <span className="text-xs font-bold text-zinc-200 truncate">
                              {b.customerName ?? `Table ${b.tableNumber ?? "Tab"}`}
                            </span>
                            {b.tableNumber ? (
                              <span className="flex items-center gap-0.5 text-[10px] font-bold text-emerald-400">
                                <IconArmchair className="size-3" /> T{b.tableNumber}
                              </span>
                            ) : null}
                          </div>
                          <span className="text-[11px] text-zinc-400 font-bold">
                            by {b.waiterName} · {b.orderCount} order(s)
                          </span>
                        </div>
                      </div>

                      <span className="font-mono text-sm font-black tabular-nums text-white shrink-0">
                        {formatCents(b.totalCents)}
                      </span>
                    </div>
                  )
                })}
              </ScrollList>
            )}
          </div>

          {/* Merge Summary Preview */}
          {selectedSourceIds.size > 0 && targetBill ? (
            <div className="p-3.5 rounded-2xl bg-violet-950/40 border-2 border-violet-500/50 text-xs space-y-1.5">
              <span className="font-black text-violet-300 block uppercase tracking-wider text-[10px]">
                Combined Result
              </span>
              <div className="flex justify-between items-center text-zinc-300 font-bold">
                <span>New Total Orders:</span>
                <span className="font-black text-zinc-100">
                  {targetBill.orderCount + mergedOrderCount} orders
                </span>
              </div>
              <div className="flex justify-between items-center text-zinc-300 font-bold">
                <span>New Combined Total:</span>
                <span className="font-mono font-black text-emerald-400 text-base">
                  {formatCents(targetBill.totalCents + mergedTotalCents)}
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 italic mt-1">
                Selected bills will be closed and their orders moved to {targetBill.billNumber}.
              </p>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="p-3.5 sm:p-4 border-t-2 border-violet-500/40 bg-zinc-900 flex items-center justify-between gap-3">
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
            onClick={handleCombine}
            disabled={selectedSourceIds.size === 0 || submitting}
            className="h-11 px-6 rounded-xl bg-violet-500 hover:bg-violet-400 text-white font-black text-xs gap-2 cursor-pointer shadow-lg shadow-violet-950 disabled:opacity-50 border-2 border-violet-300/60"
          >
            <IconArrowsJoin2 className="size-4" />
            <span>
              {submitting
                ? "Combining…"
                : `Combine ${selectedSourceIds.size} Bill${selectedSourceIds.size === 1 ? "" : "s"}`}
            </span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
