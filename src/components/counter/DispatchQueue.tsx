import * as React from "react"
import { useConvex, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconChefHat, IconChevronDown, IconChevronUp } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents, formatDateTime } from "#/lib/format"
import { printOrderSlipById } from "#/lib/slipPrint"
import type { PosOrder, PosOrderDetails } from "#/components/pos/posShared"
import { Button } from "@/components/ui/button"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

// Orders waiters sent — counter reviews items and dispatches (debits stock).
export function DispatchQueue({ sessionToken }: { sessionToken?: string }) {
  const queue = useQuery(
    api.orders.counterQueue,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosOrder[] | undefined

  const convex = useConvex()
  const dispatchOrder = useMutation(api.sales.dispatchOrder)
  const [expanded, setExpanded] = React.useState<Id<"orders"> | null>(null)
  const [pendingId, setPendingId] = React.useState<Id<"orders"> | null>(null)

  const dispatch = async (order: PosOrder) => {
    setPendingId(order._id)
    try {
      await dispatchOrder({ sessionToken, orderId: order._id })
      void printOrderSlipById(convex, order._id, sessionToken, "DISPATCH").catch(
        () => {},
      )
      toast.success(`${order.orderNumber} dispatched — moved to payments`)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPendingId(null)
    }
  }

  if (queue === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  }
  if (queue.length === 0) {
    return (
      <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
        No orders waiting — the dispatch queue is clear.
      </p>
    )
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {queue.map((o) => (
        <DispatchCard
          key={o._id}
          order={o}
          sessionToken={sessionToken}
          expanded={expanded === o._id}
          onToggle={() =>
            setExpanded((cur) => (cur === o._id ? null : o._id))
          }
          pending={pendingId === o._id}
          onDispatch={() => void dispatch(o)}
        />
      ))}
    </div>
  )
}

function DispatchCard({
  order,
  sessionToken,
  expanded,
  onToggle,
  pending,
  onDispatch,
}: {
  order: PosOrder
  sessionToken?: string
  expanded: boolean
  onToggle: () => void
  pending: boolean
  onDispatch: () => void
}) {
  const details = useQuery(
    api.orders.orderDetails,
    expanded && sessionToken !== undefined
      ? { orderId: order._id, sessionToken }
      : "skip",
  ) as PosOrderDetails | null | undefined

  const initial = order.waiterName.trim().charAt(0).toUpperCase() || "?"

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border-2 border-zinc-700 bg-zinc-900 shadow-lg">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full cursor-pointer flex-col gap-2.5 p-4 text-left"
      >
        {/* Waiter — the most dominant element on the card */}
        <div className="flex items-center gap-3">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-orange-500 text-lg font-black text-white shadow-md">
            {initial}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xl font-black leading-tight text-zinc-50">
              {order.waiterName}
            </p>
            <p className="text-[11px] font-bold text-zinc-400">
              {order.orderNumber}
              {order.billNumber ? (
                <span className="ml-1.5 rounded bg-orange-500/20 px-1.5 py-0.5 text-[10px] font-black text-orange-300">
                  {order.billNumber}
                </span>
              ) : null}
              {" · "}
              {formatDateTime(order._creationTime)}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="text-lg font-black tabular-nums text-emerald-400">
              {formatCents(order.totalCents)}
            </span>
            {expanded ? (
              <IconChevronUp className="size-4 text-zinc-500" />
            ) : (
              <IconChevronDown className="size-4 text-zinc-500" />
            )}
          </div>
        </div>

        {/* Order context chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-zinc-300">
            {order.type.replace("_", " ")}
          </span>
          {order.tableNumber ? (
            <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-[10px] font-black text-sky-300">
              Table {order.tableNumber}
              {order.section ? ` · ${order.section}` : ""}
            </span>
          ) : null}
          {order.customerName ? (
            <span className="rounded-md bg-violet-500/15 px-2 py-0.5 text-[10px] font-black text-violet-300">
              {order.customerName}
            </span>
          ) : null}
        </div>

        {/* Product preview — no need to expand to see what's being made */}
        <p className="truncate text-xs font-semibold text-zinc-400">
          <span className="font-black text-zinc-200">
            {order.itemCount ?? "?"} item{(order.itemCount ?? 0) === 1 ? "" : "s"}
          </span>
          {order.itemsPreview ? ` — ${order.itemsPreview}` : ""}
        </p>
      </button>

      {expanded ? (
        <div className="border-t border-zinc-800 bg-zinc-950/60 px-4 py-3">
          {details === undefined ? (
            <p className="text-sm text-zinc-500">Loading items…</p>
          ) : details === null ? (
            <p className="text-sm text-zinc-500">Not found.</p>
          ) : (
            <>
              <ul className="mb-3 space-y-1.5 text-sm">
                {details.items.map((i) => (
                  <li key={i._id} className="flex justify-between gap-2">
                    <span className="min-w-0 truncate font-semibold text-zinc-200">
                      {i.quantity}
                      {i.soldAsShots === true ? " serve" : ""} × {i.productName}
                    </span>
                    <span className="tabular-nums text-zinc-500">
                      {formatCents(i.unitPriceCents * i.quantity)}
                    </span>
                  </li>
                ))}
              </ul>
              {order.notes ? (
                <p className="mb-3 rounded-md bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-300">
                  {order.notes}
                </p>
              ) : null}
            </>
          )}
          <Button
            className="h-11 w-full rounded-xl bg-emerald-600 text-sm font-black text-white hover:bg-emerald-500"
            disabled={pending || details === undefined || details === null}
            onClick={onDispatch}
          >
            <IconChefHat className="size-4" />{" "}
            {pending ? "Dispatching…" : "Dispatch order"}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
