import * as React from "react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconAlertTriangle,
  IconPlayerStop,
  IconRotate,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents } from "#/lib/format"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "#/lib/utils"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

export type OrderItemActionTarget = {
  _id: Id<"orderItems">
  productName: string
  unitPriceCents: number
  quantity: number
  returnedQty?: number
  soldAsShots?: boolean
  status: string
}

export type OrderItemActionOrder = {
  _id: Id<"orders">
  orderNumber: string
  status: string
  saleId?: Id<"sales">
}

const WASTE_CHIPS = [
  "Spilled / dropped",
  "Broken",
  "Burnt / wrong prep",
  "Customer rejected",
]

type Mode = "waste" | "return" | "cancel"

const MODE_META: Record<
  Mode,
  { title: string; verb: string; icon: typeof IconAlertTriangle; btn: string; chip: string }
> = {
  waste: {
    title: "Wastage",
    verb: "Wasted",
    icon: IconAlertTriangle,
    btn: "bg-rose-600 hover:bg-rose-500",
    chip: "border-rose-200 bg-rose-50 text-rose-700",
  },
  return: {
    title: "Return",
    verb: "Returned",
    icon: IconRotate,
    btn: "bg-sky-600 hover:bg-sky-500",
    chip: "border-sky-200 bg-sky-50 text-sky-700",
  },
  cancel: {
    title: "Cancel item",
    verb: "Cancelled",
    icon: IconPlayerStop,
    btn: "bg-zinc-700 hover:bg-zinc-600",
    chip: "border-zinc-300 bg-zinc-100 text-zinc-700",
  },
}

interface OrderItemActionDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: Mode
  item: OrderItemActionTarget | null
  order: OrderItemActionOrder | null
  sessionToken?: string
  canConfirmReturnDirectly?: boolean
  onDone?: () => void
}

export function OrderItemActionDialog({
  open,
  onOpenChange,
  mode,
  item,
  order,
  sessionToken,
  canConfirmReturnDirectly = false,
  onDone,
}: OrderItemActionDialogProps) {
  const [qty, setQty] = React.useState(1)
  const [explanation, setExplanation] = React.useState("")
  const [pending, setPending] = React.useState(false)

  const wasteItem = useMutation(api.orders.wasteOrderItem)
  const cancelItem = useMutation(api.sales.cancelOrderItem)
  const removeItem = useMutation(api.orders.removeOrderItem)
  const updateItem = useMutation(api.orders.updateOrderItem)
  const requestReturn = useMutation(api.sales.requestReturn)
  const returnItems = useMutation(api.sales.returnSaleItems)

  const maxQty = React.useMemo(() => {
    if (!item) return 1
    if (mode === "return") {
      return Math.max(0, item.quantity - (item.returnedQty ?? 0))
    }
    return item.quantity
  }, [item, mode])

  React.useEffect(() => {
    if (open) {
      setQty(maxQty)
      setExplanation("")
    }
  }, [open, maxQty, item?._id, mode])

  if (!item || !order) return null
  const meta = MODE_META[mode]
  const Icon = meta.icon
  const lineTotal = item.unitPriceCents * qty

  const handleConfirm = async () => {
    if (qty <= 0 || qty > maxQty) {
      toast.error(`Quantity must be between 1 and ${maxQty}`)
      return
    }
    if (mode === "waste" && !explanation.trim()) {
      toast.error("Pick or type a reason for the wastage")
      return
    }
    if (mode === "return" && !order.saleId) {
      toast.error("This order has no completed sale to return against.")
      return
    }

    setPending(true)
    try {
      if (mode === "waste") {
        const res = await wasteItem({
          sessionToken,
          orderId: order._id,
          itemId: item._id,
          quantity: qty < item.quantity ? qty : undefined,
          explanation: explanation.trim(),
        })
        toast.success(
          res.pendingApproval
            ? "Wastage reported — counter must confirm, then a manager approves"
            : `${meta.verb} ${qty} × ${item.productName}`,
        )
        onOpenChange(false)
        onDone?.()
        return
      } else if (mode === "cancel") {
        if (order.status === "open") {
          if (qty >= item.quantity) {
            await removeItem({
              sessionToken,
              orderId: order._id,
              itemId: item._id,
            })
          } else {
            const next = item.quantity - qty
            if (!Number.isInteger(next) || next < 1) {
              throw new ConvexError("Partial cancel not possible for this quantity — cancel the whole line")
            }
            await updateItem({
              sessionToken,
              orderId: order._id,
              itemId: item._id,
              quantity: next,
            })
          }
        } else {
          await cancelItem({
            sessionToken,
            orderId: order._id,
            itemId: item._id,
            quantity: qty < item.quantity ? qty : undefined,
          })
        }
      } else {
        const lines = [{ orderItemId: item._id, quantity: qty }]
        if (canConfirmReturnDirectly) {
          const res = await returnItems({
            sessionToken,
            saleId: order.saleId!,
            items: lines,
          })
          toast.success(
            `Return confirmed · ${formatCents(res.returnedCents)} refunded`,
          )
          onOpenChange(false)
          onDone?.()
          return
        }
        await requestReturn({
          sessionToken,
          saleId: order.saleId!,
          items: lines,
        })
        toast.success("Return request sent — counter will confirm.")
        onOpenChange(false)
        onDone?.()
        return
      }
      toast.success(`${meta.verb} ${qty} × ${item.productName}`)
      onOpenChange(false)
      onDone?.()
    } catch (err) {
      toast.error(errorText(err))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm p-0 overflow-hidden bg-white border-zinc-300 text-zinc-900">
        <DialogHeader className="px-5 pt-4 pb-3 border-b border-zinc-200">
          <div className="flex items-center justify-between gap-2">
            <DialogTitle className="text-sm font-black text-zinc-900 truncate">
              {item.productName}
            </DialogTitle>
            <span className={cn("rounded-lg border px-2 py-0.5 text-[10px] font-black uppercase", meta.chip)}>
              {meta.title}
            </span>
          </div>
          <p className="text-[11px] text-zinc-500 mt-0.5">
            {order.orderNumber} · {formatCents(item.unitPriceCents)} each
            {item.soldAsShots ? " · per shot" : ""}
          </p>
        </DialogHeader>

        <div className="px-5 py-4 space-y-4">
          {/* Quantity — big stepper like settle bill's amount */}
          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              disabled={qty <= 1}
              className="flex size-11 cursor-pointer items-center justify-center rounded-xl border border-zinc-300 bg-zinc-50 text-xl font-black text-zinc-700 hover:bg-zinc-100 disabled:opacity-30"
            >
              −
            </button>
            <div className="w-20 text-center">
              <div className="text-3xl font-black font-mono tabular-nums text-zinc-900">
                {qty}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400">
                of {maxQty}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
              disabled={qty >= maxQty}
              className="flex size-11 cursor-pointer items-center justify-center rounded-xl border border-zinc-300 bg-zinc-50 text-xl font-black text-zinc-700 hover:bg-zinc-100 disabled:opacity-30"
            >
              +
            </button>
          </div>
          {maxQty > 1 ? (
            <button
              type="button"
              onClick={() => setQty(maxQty)}
              className="mx-auto block cursor-pointer text-[11px] font-bold text-emerald-700 hover:underline"
            >
              Use all {maxQty}
            </button>
          ) : null}

          <div className="text-center text-sm font-black font-mono tabular-nums text-zinc-900">
            {formatCents(lineTotal)}
          </div>

          {mode === "waste" ? (
            <div className="space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wide text-zinc-500">
                Reason
              </p>
              <div className="flex flex-wrap justify-center gap-1.5">
                {WASTE_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setExplanation(chip)}
                    className={cn(
                      "cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-bold",
                      explanation === chip
                        ? "border-rose-400 bg-rose-500 text-white"
                        : "border-zinc-300 bg-white text-zinc-600 hover:border-zinc-400",
                    )}
                  >
                    {chip}
                  </button>
                ))}
              </div>
              <input
                value={explanation}
                onChange={(e) => setExplanation(e.target.value)}
                placeholder="Or type a reason…"
                className="h-9 w-full rounded-xl border border-zinc-300 bg-white px-3 text-xs font-medium text-zinc-800 outline-none focus:border-rose-400"
              />
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2 border-t border-zinc-200 px-5 py-3">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="h-10 flex-1 rounded-xl border-zinc-300 font-bold text-xs"
          >
            Cancel
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={pending}
            className={cn("h-10 flex-1 rounded-xl font-black text-xs gap-1.5 text-white cursor-pointer", meta.btn)}
          >
            <Icon className="size-4" />
            {pending
              ? "Working…"
              : `${meta.title} · ${formatCents(lineTotal)}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
