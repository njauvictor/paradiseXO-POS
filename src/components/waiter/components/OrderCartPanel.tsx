import * as React from "react"
import {
  IconArmchair,
  IconBan,
  IconMinus,
  IconPlus,
  IconPrinter,
  IconReceipt,
  IconSend,
  IconTrash,
  IconUser,
  IconX,
} from "@tabler/icons-react"
import type { PosOrderDetails, PosProduct } from "#/components/pos/posShared"
import { formatCents } from "#/lib/format"
import { printOrderSlip } from "#/lib/slipPrint"
import { ORDER_STATUS_CONFIG } from "../waiterTypes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "#/lib/utils"

interface OrderCartPanelProps {
  details: PosOrderDetails | null | undefined
  products?: PosProduct[]
  pending: boolean
  editable: boolean
  isModal?: boolean
  onClose?: () => void
  onChangeQty: (item: PosOrderDetails["items"][number], delta: number) => void
  onToggleServe: (item: PosOrderDetails["items"][number]) => void
  onRemoveItem: (item: PosOrderDetails["items"][number]) => void
  onSendToCounter: () => void
  onCancelOrder: () => void
}

export function OrderCartPanel({
  details,
  products = [],
  pending,
  editable,
  isModal = false,
  onClose,
  onChangeQty,
  onToggleServe,
  onRemoveItem,
  onSendToCounter,
  onCancelOrder,
}: OrderCartPanelProps) {
  const order = details?.order
  const items = details?.items ?? []
  const activeItems = items.filter((i) => i.status !== "cancelled")

  const productMap = React.useMemo(() => {
    const map = new Map<string, PosProduct>()
    for (const p of products) map.set(p._id, p)
    return map
  }, [products])

  const total = activeItems.reduce(
    (sum, i) => sum + i.unitPriceCents * i.quantity,
    0,
  )

  const statusConfig = order ? ORDER_STATUS_CONFIG[order.status] : undefined

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col bg-card",
        isModal
          ? "w-full max-w-md shadow-2xl rounded-l-3xl border-l"
          : "rounded-2xl border shadow-sm",
      )}
    >
      {/* Checkout Header */}
      <div className="flex items-center justify-between border-b px-4 py-3 bg-muted/20">
        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-base font-black tracking-tight text-foreground">
              {order?.orderNumber ?? "Checkout"}
            </span>
            {statusConfig ? (
              <Badge
                variant="outline"
                className={cn("text-[10px] font-extrabold uppercase", statusConfig.badgeClass)}
              >
                {statusConfig.label}
              </Badge>
            ) : null}
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground truncate mt-0.5">
            {order?.tableNumber ? (
              <span className="flex items-center gap-1 font-bold text-foreground">
                <IconArmchair className="size-3.5 text-primary" /> Table {order.tableNumber}
              </span>
            ) : (
              <span className="uppercase text-[11px] font-bold">{order?.type.replace("_", " ")}</span>
            )}
            {order?.customerName ? (
              <span className="flex items-center gap-1 truncate">
                <IconUser className="size-3" /> {order.customerName}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1">
          {details != null ? (
            <Button
              variant="ghost"
              size="icon"
              title="Print order slip"
              onClick={() => printOrderSlip(details, "ORDER")}
              className="size-8 rounded-full text-muted-foreground hover:text-foreground"
            >
              <IconPrinter className="size-4" />
            </Button>
          ) : null}
          {onClose ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="size-8 rounded-full text-muted-foreground hover:text-foreground"
            >
              <IconX className="size-4" />
            </Button>
          ) : null}
        </div>
      </div>

      {/* Items List */}
      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-border/60 p-1">
        {activeItems.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-8 text-center text-muted-foreground">
            <div className="flex size-14 items-center justify-center rounded-2xl bg-muted/60 mb-3">
              <IconReceipt className="size-7 opacity-50" />
            </div>
            <p className="text-sm font-bold text-foreground">No items in order yet</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-[200px]">
              Tap products on the left to add items to this order.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border/50">
            {activeItems.map((item) => {
              const prod = productMap.get(item.productId)
              const canServe =
                prod !== undefined &&
                prod.shotsPerUnit !== undefined &&
                prod.shotPriceCents !== undefined

              return (
                <li
                  key={item._id}
                  className="group flex flex-col gap-2 p-3 transition-colors hover:bg-muted/30"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {prod?.imageUrl ? (
                        <img
                          src={prod.imageUrl}
                          alt={item.productName}
                          className="size-10 shrink-0 rounded-lg object-cover border"
                        />
                      ) : (
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary font-black text-xs">
                          {item.productName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-foreground truncate">
                          {item.productName}
                        </p>
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <span className="font-semibold tabular-nums">
                            {formatCents(item.unitPriceCents)}
                          </span>
                          {item.soldAsShots === true ? (
                            <span className="rounded bg-primary/15 px-1 py-0.2 text-[10px] font-bold text-primary">
                              serve / shot
                            </span>
                          ) : null}
                          {item.note ? (
                            <span className="italic text-muted-foreground/80">
                              "{item.note}"
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <span className="text-sm font-black tabular-nums text-foreground whitespace-nowrap">
                      {formatCents(item.unitPriceCents * item.quantity)}
                    </span>
                  </div>

                  {/* Quantity Stepper & Serving Toggle */}
                  {editable ? (
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex items-center rounded-xl border bg-muted/20 shadow-2xs">
                        <button
                          type="button"
                          className="flex size-7 cursor-pointer items-center justify-center rounded-l-xl hover:bg-muted active:scale-95 text-muted-foreground hover:text-foreground transition-all"
                          disabled={pending}
                          onClick={() => onChangeQty(item, -1)}
                          title="Decrease"
                        >
                          <IconMinus className="size-3.5" />
                        </button>
                        <span className="w-8 text-center text-xs font-black tabular-nums text-foreground">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          className="flex size-7 cursor-pointer items-center justify-center rounded-r-xl hover:bg-muted active:scale-95 text-muted-foreground hover:text-foreground transition-all"
                          disabled={pending}
                          onClick={() => onChangeQty(item, 1)}
                          title="Increase"
                        >
                          <IconPlus className="size-3.5" />
                        </button>
                      </div>

                      {canServe ? (
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => onToggleServe(item)}
                          className={cn(
                            "cursor-pointer rounded-lg border px-2 py-1 text-[11px] font-bold transition-colors",
                            item.soldAsShots === true
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-card text-muted-foreground hover:border-primary/50",
                          )}
                        >
                          {item.soldAsShots === true ? "Shot mode" : "Unit mode"}
                        </button>
                      ) : null}

                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 ml-auto"
                        disabled={pending}
                        onClick={() => onRemoveItem(item)}
                        title="Remove item"
                      >
                        <IconTrash className="size-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <div className="text-xs font-bold text-muted-foreground">
                      Qty: {item.quantity}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Bill Breakdown & Actions */}
      <div className="border-t bg-muted/10 p-4 flex flex-col gap-3">
        <div className="flex flex-col gap-1.5 text-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span>Items ({activeItems.reduce((acc, i) => acc + i.quantity, 0)})</span>
            <span className="font-bold tabular-nums">{formatCents(total)}</span>
          </div>
          {order?.discountCents ? (
            <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 font-bold">
              <span>Discount</span>
              <span className="tabular-nums">-{formatCents(order.discountCents)}</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between text-base font-black text-foreground pt-1 border-t">
            <span>Total</span>
            <span className="text-xl tabular-nums text-primary font-black">
              {formatCents(order?.totalCents ?? total)}
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        {editable ? (
          <div className="flex flex-col gap-2 pt-1">
            <Button
              className="w-full h-12 text-sm font-black shadow-lg shadow-primary/20 gap-2 cursor-pointer transition-transform active:scale-[0.98]"
              size="lg"
              disabled={pending || activeItems.length === 0}
              onClick={onSendToCounter}
            >
              <IconSend className="size-4" /> Send to Counter
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive cursor-pointer font-bold"
              disabled={pending}
              onClick={onCancelOrder}
            >
              <IconBan className="size-3.5 mr-1" /> Cancel Order
            </Button>
          </div>
        ) : order?.status === "sent" ? (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-center text-xs font-bold text-sky-700 dark:text-sky-300">
            ⏳ Order sent to counter. Waiting for dispatch.
          </div>
        ) : order?.status === "dispatched" ? (
          <div className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-center text-xs font-bold text-primary">
            🚀 Order dispatched! Ready to serve.
          </div>
        ) : null}
      </div>
    </div>
  )
}
