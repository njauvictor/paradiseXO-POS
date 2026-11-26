import * as React from "react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconChecklist, IconRotate } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents } from "#/lib/format"
import type { PosOrderDetails, PosOrderItem } from "#/components/pos/posShared"
import { ScrollList } from "#/components/pos/ScrollList"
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
import { cn } from "#/lib/utils"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

type Mode = "edit" | "return"

// Adjust a dispatched order: edit line quantities (totals + bill update
// immediately) or send items back as a return — waiters' returns go to the
// counter for confirmation, counter+ returns apply instantly.
export function OrderAdjustDialog({
  details,
  sessionToken,
  canEdit,
  canReturnDirectly,
  onClose,
}: {
  details: PosOrderDetails
  sessionToken?: string
  canEdit: boolean
  canReturnDirectly: boolean
  onClose: () => void
}) {
  const saleId = details.saleId
  const [mode, setMode] = React.useState<Mode>(canEdit ? "edit" : "return")
  const [editQty, setEditQty] = React.useState<Record<string, string>>({})
  const [returnQty, setReturnQty] = React.useState<Record<string, string>>({})
  const [reason, setReason] = React.useState("")
  const [pending, setPending] = React.useState(false)

  const editSaleItems = useMutation(api.sales.editSaleItems)
  const returnSaleItems = useMutation(api.sales.returnSaleItems)
  const requestReturn = useMutation(api.sales.requestReturn)

  const activeItems = details.items.filter((i) => i.status !== "cancelled")

  const returnable = (i: PosOrderItem) =>
    Math.max(0, i.quantity - (i.returnedQty ?? 0))

  const parseQty = (raw: string | undefined): number | null => {
    if (raw === undefined || raw.trim() === "") return null
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  }

  const editLines = React.useMemo(() => {
    const out: { orderItemId: Id<"orderItems">; quantity: number }[] = []
    for (const i of activeItems) {
      const q = parseQty(editQty[i._id])
      if (q !== null && Math.abs(q - i.quantity) > 1e-9) {
        out.push({ orderItemId: i._id, quantity: q })
      }
    }
    return out
  }, [activeItems, editQty])

  const returnLines = React.useMemo(() => {
    const out: { orderItemId: Id<"orderItems">; quantity: number; lineCents: number }[] = []
    for (const i of activeItems) {
      const q = parseQty(returnQty[i._id])
      if (q !== null && q > 0) {
        out.push({
          orderItemId: i._id,
          quantity: q,
          lineCents: Math.round(q * i.unitPriceCents),
        })
      }
    }
    return out
  }, [activeItems, returnQty])

  const returnTotal = returnLines.reduce((s, l) => s + l.lineCents, 0)

  const submit = async () => {
    if (saleId === undefined) {
      toast.error("This order has no sale yet")
      return
    }
    setPending(true)
    try {
      if (mode === "edit") {
        if (editLines.length === 0) {
          toast.error("No quantity changes")
          return
        }
        const result = await editSaleItems({
          sessionToken,
          saleId,
          edits: editLines,
          reason: reason.trim() || undefined,
        })
        toast.success(
          `Order updated — new total ${formatCents(result.newTotalCents)}` +
            (result.refundedCents > 0
              ? `, ${formatCents(result.refundedCents)} refunded`
              : ""),
        )
      } else {
        if (returnLines.length === 0) {
          toast.error("Select items to return")
          return
        }
        if (canReturnDirectly) {
          const result = await returnSaleItems({
            sessionToken,
            saleId,
            items: returnLines.map((l) => ({
              orderItemId: l.orderItemId,
              quantity: l.quantity,
            })),
            reason: reason.trim() || undefined,
          })
          toast.success(
            `Returned ${formatCents(result.returnedCents)}` +
              (result.refundedCents > 0
                ? ` — ${formatCents(result.refundedCents)} refunded`
                : " — bill updated"),
          )
        } else {
          await requestReturn({
            sessionToken,
            saleId,
            items: returnLines.map((l) => ({
              orderItemId: l.orderItemId,
              quantity: l.quantity,
            })),
            reason: reason.trim() || undefined,
          })
          toast.success(
            "Return sent — the counter will confirm receipt of the goods",
          )
        }
      }
      onClose()
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Adjust order {details.order.orderNumber}</DialogTitle>
          <DialogDescription>
            {details.order.billNumber
              ? `Bill ${details.order.billNumber} · `
              : ""}
            {details.order.tableNumber
              ? `Table ${details.order.tableNumber}`
              : details.order.type.replace("_", " ")}
            {" · "}total {formatCents(details.order.totalCents)}
            {details.order.returnedCents
              ? ` (${formatCents(details.order.returnedCents)} returned)`
              : ""}
          </DialogDescription>
        </DialogHeader>

        {/* Mode switch — waiters only get returns, no quantity edits */}
        {canEdit ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode("edit")}
            className={cn(
              "flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border-2 px-3 py-2 text-sm font-black transition-colors",
              mode === "edit"
                ? "border-foreground bg-foreground text-background"
                : "border-border bg-card text-muted-foreground hover:border-foreground/40",
            )}
          >
            <IconChecklist className="size-4" /> Edit quantities
          </button>
          <button
            type="button"
            onClick={() => setMode("return")}
            className={cn(
              "flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border-2 px-3 py-2 text-sm font-black transition-colors",
              mode === "return"
                ? "border-rose-600 bg-rose-600 text-white"
                : "border-border bg-card text-muted-foreground hover:border-rose-400",
            )}
          >
            <IconRotate className="size-4" /> Return items
          </button>
        </div>
        ) : null}

        {mode === "edit" ? (
          <p className="text-xs text-muted-foreground">
            Change quantities — stock, order total and the bill update
            immediately. Reducing below the paid amount refunds the
            difference.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {canReturnDirectly
              ? "Returned goods go back to stock and collected money is refunded now."
              : "The counter confirms they received the goods — then stock, totals and refunds update."}
          </p>
        )}

        {/* Items */}
        <ScrollList viewportClassName="max-h-72 flex flex-col gap-1.5 pr-8">
          {activeItems.map((i) => {
            const ret = returnable(i)
            const alreadyReturned = (i.returnedQty ?? 0) > 0
            return (
              <div
                key={i._id}
                className="flex items-center gap-2 rounded-lg border px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{i.productName}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {formatCents(i.unitPriceCents)} each · ordered {i.quantity}
                    {i.soldAsShots === true ? " serves" : ""}
                    {alreadyReturned
                      ? ` · ${i.returnedQty} returned`
                      : ""}
                  </p>
                </div>
                {mode === "edit" ? (
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    inputMode="decimal"
                    value={editQty[i._id] ?? String(i.quantity)}
                    onChange={(e) =>
                      setEditQty((prev) => ({ ...prev, [i._id]: e.target.value }))
                    }
                    disabled={pending}
                    className="h-8 w-20 text-right text-sm"
                  />
                ) : (
                  ret > 0 ? (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold text-muted-foreground">
                        max {ret}
                      </span>
                      <Input
                        type="number"
                        min={0}
                        max={ret}
                        step="any"
                        inputMode="decimal"
                        value={returnQty[i._id] ?? ""}
                        onChange={(e) =>
                          setReturnQty((prev) => ({
                            ...prev,
                            [i._id]: e.target.value,
                          }))
                        }
                        disabled={pending}
                        placeholder="0"
                        className="h-8 w-16 text-right text-sm"
                      />
                    </div>
                  ) : (
                    <Badge variant="outline" className="text-[9px] font-black uppercase">
                      Returned
                    </Badge>
                  )
                )}
              </div>
            )
          })}
          {activeItems.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              No returnable items on this order.
            </p>
          ) : null}
        </ScrollList>

        {/* Reason + submit */}
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="adjust-reason" className="text-xs">
              Reason {mode === "return" ? "(optional)" : "(optional)"}
            </Label>
            <Textarea
              id="adjust-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                mode === "edit"
                  ? "e.g. customer changed mind, wrong quantity"
                  : "e.g. wrong order, customer return"
              }
              disabled={pending}
              className="min-h-10 text-xs"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-muted-foreground">
              {mode === "edit"
                ? `${editLines.length} line${editLines.length === 1 ? "" : "s"} changed`
                : returnLines.length > 0
                  ? `Return total ${formatCents(returnTotal)}`
                  : ""}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant={mode === "return" ? "destructive" : "default"}
                className="font-bold"
                disabled={pending || saleId === undefined}
                onClick={() => void submit()}
              >
                {pending
                  ? "Saving…"
                  : mode === "edit"
                    ? "Update order"
                    : canReturnDirectly
                      ? "Process return"
                      : "Request return"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
