import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconArrowsExchange, IconCheck, IconUser } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosBill } from "#/components/pos/posShared"
import { formatCents } from "#/lib/format"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "#/lib/utils"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

interface TransferBillDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  bill: PosBill
  sessionToken?: string
  onSuccess?: () => void
}

export function TransferBillDialog({
  open,
  onOpenChange,
  bill,
  sessionToken,
  onSuccess,
}: TransferBillDialogProps) {
  const waiters = useQuery(
    api.bills.listActiveWaiters,
    open && sessionToken !== undefined ? { sessionToken } : "skip",
  )
  const requestTransfer = useMutation(api.bills.requestBillTransfer)

  const [selectedWaiterId, setSelectedWaiterId] = React.useState<
    Id<"staffAccounts"> | null
  >(null)
  const [reason, setReason] = React.useState("")
  const [pending, setPending] = React.useState(false)

  React.useEffect(() => {
    if (open) {
      setSelectedWaiterId(null)
      setReason("")
    }
  }, [open, bill._id])

  const candidates = React.useMemo(
    () =>
      (waiters ?? []).filter(
        (w) => String(w._id) !== String(bill.openedByStaffId),
      ),
    [waiters, bill.openedByStaffId],
  )

  const submit = async () => {
    if (!selectedWaiterId) {
      toast.error("Select a waiter to transfer this bill to")
      return
    }
    setPending(true)
    try {
      await requestTransfer({
        sessionToken,
        billId: bill._id,
        toStaffId: selectedWaiterId,
        reason: reason.trim() || undefined,
      })
      const target = candidates.find((w) => w._id === selectedWaiterId)
      toast.success(
        `Transfer request sent to ${target?.displayName ?? "waiter"} — waiting for their confirmation`,
      )
      onOpenChange(false)
      onSuccess?.()
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[440px] max-w-[94vw] max-h-[90dvh] overflow-y-auto bg-white border-zinc-200 text-zinc-900">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-black">
            <IconArrowsExchange className="size-5 text-amber-600" />
            Transfer Bill {bill.billNumber}
          </DialogTitle>
          <DialogDescription className="text-xs text-zinc-500">
            Select the waiter who will take over this bill (
            {formatCents(bill.totalCents)}). They must confirm the transfer on
            their terminal before ownership moves.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="space-y-2">
            <Label className="text-[11px] font-black uppercase tracking-wider text-zinc-500">
              Select Waiter
            </Label>
            {waiters === undefined ? (
              <p className="text-xs text-zinc-500 py-3">Loading waiters…</p>
            ) : candidates.length === 0 ? (
              <p className="rounded-xl border border-dashed border-zinc-300 p-4 text-center text-xs text-zinc-500">
                No other active waiters available.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                {candidates.map((w) => {
                  const selected = selectedWaiterId === w._id
                  return (
                    <button
                      key={w._id}
                      type="button"
                      onClick={() => setSelectedWaiterId(w._id)}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border-2 p-2.5 text-left transition-all cursor-pointer",
                        selected
                          ? "border-emerald-600 bg-emerald-50 text-emerald-900"
                          : "border-zinc-200 bg-white hover:border-zinc-300 text-zinc-800",
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-8 shrink-0 items-center justify-center rounded-lg",
                          selected
                            ? "bg-emerald-600 text-white"
                            : "bg-zinc-100 text-zinc-600",
                        )}
                      >
                        <IconUser className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-black">
                        {w.displayName}
                      </span>
                      {selected ? (
                        <IconCheck className="size-4 shrink-0 text-emerald-600" />
                      ) : null}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label className="text-[11px] font-black uppercase tracking-wider text-zinc-500">
              Note (Optional)
            </Label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Shift handover, table reassignment"
              className="h-10 rounded-xl border-zinc-300 text-sm"
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="h-10 rounded-xl"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!selectedWaiterId || pending}
            onClick={() => void submit()}
            className="h-10 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-black gap-1.5"
          >
            <IconArrowsExchange className="size-4" />
            {pending ? "Sending…" : "Send Transfer Request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
