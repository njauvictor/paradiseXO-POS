import * as React from "react"
import { useQuery } from "convex/react"
import {
  IconAlertTriangle,
  IconArmchair,
  IconClipboardList,
  IconRotate,
  IconUser,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents, formatDateTime } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "#/lib/utils"
import { ReturnRequestsPanel } from "#/components/counter/ReturnRequestsPanel"
import { OrderActionModal } from "#/components/pos/OrderActionModal"
import type { OrderActionTarget } from "#/components/pos/OrderActionModal"
import type { PosBill } from "#/components/pos/posShared"
import {
  OrderFilterBar,
  orderMatchesFilters,
  useOrderFilters,
} from "#/components/pos/OrderFilters"

type CounterOrder = {
  _id: Id<"orders">
  orderNumber: string
  status: string
  type: string
  tableNumber?: string
  section?: string
  customerName?: string
  billNumber?: string
  totalCents: number
  returnedCents?: number
  waiterName: string
  openedByRole?: string
  paymentMethods: string[]
  pendingPaymentMethods: string[]
  _creationTime: number
}

const STATUS_STYLE: Record<string, string> = {
  open: "border-amber-500/40 bg-amber-500/10 text-amber-700",
  sent: "border-sky-500/40 bg-sky-500/10 text-sky-700",
  dispatched: "border-violet-500/40 bg-violet-500/10 text-violet-700",
  closed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  cancelled: "border-zinc-400/40 bg-zinc-400/10 text-zinc-500",
}

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  mobile: "M-Pesa",
  other: "Other",
}

// Every order in the house — counter can open any of them to edit
// quantities or process returns on dispatched orders.
export function CounterOrders({
  sessionToken,
  onOpenOrder,
}: {
  sessionToken?: string
  onOpenOrder: (orderId: Id<"orders">) => void
}) {
  const { filters, update } = useOrderFilters()
  const [actionOrder, setActionOrder] = React.useState<OrderActionTarget | null>(null)
  const [actionTab, setActionTab] = React.useState<"wastage" | "return">("wastage")

  const openBills = useQuery(
    api.bills.listOpenBills,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosBill[] | undefined

  const orders = useQuery(
    api.orders.counterOrders,
    sessionToken !== undefined
      ? { sessionToken, limit: 500 }
      : "skip",
  ) as CounterOrder[] | undefined

  const visibleOrders = (orders ?? []).filter((o) =>
    orderMatchesFilters(o, filters),
  )

  const returnRequests = useQuery(
    api.sales.listReturnRequests,
    sessionToken !== undefined
      ? { sessionToken, status: "pending" as const, limit: 100 }
      : "skip",
  )
  const pendingReturns = returnRequests?.length ?? 0

  if (orders === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Waiter return requests awaiting counter confirmation */}
      <div className="flex flex-col gap-2 rounded-xl border-2 border-rose-500/30 bg-rose-500/5 p-3">
        <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-rose-700">
          <IconRotate className="size-4" />
          Returns to confirm
          <span
            className={cn(
              "ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-black text-white",
              pendingReturns > 0 ? "bg-rose-600" : "bg-zinc-400",
            )}
          >
            {pendingReturns}
          </span>
        </p>
        <ReturnRequestsPanel
          sessionToken={sessionToken}
          emptyText="No waiter returns waiting for confirmation."
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
          <IconClipboardList className="size-4" />
          {visibleOrders.length} order{visibleOrders.length === 1 ? "" : "s"} — open any to
          edit or adjust
        </p>
        <OrderFilterBar
          filters={filters}
          onChange={update}
          showStaff
        />
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {visibleOrders.map((o) => (
          <div
            key={o._id}
            className="flex flex-col gap-2 rounded-xl border bg-card p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-black">
                  {o.customerName ?? o.orderNumber}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-bold text-muted-foreground">
                  <span className="font-mono">{o.orderNumber}</span>
                  {o.billNumber ? <span>· {o.billNumber}</span> : null}
                  {o.tableNumber ? (
                    <span className="flex items-center gap-0.5">
                      <IconArmchair className="size-3" /> T{o.tableNumber}
                      {o.section ? ` (${o.section})` : ""}
                    </span>
                  ) : (
                    <span className="uppercase">{o.type.replace("_", " ")}</span>
                  )}
                </p>
              </div>
              <span className="shrink-0 text-sm font-black tabular-nums">
                {formatCents(o.totalCents)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant="outline"
                className={cn(
                  "text-[9px] font-black uppercase",
                  STATUS_STYLE[o.status],
                )}
              >
                {o.status}
              </Badge>
              <span className="flex items-center gap-1 text-[10px] font-bold text-muted-foreground">
                <IconUser className="size-3" /> {o.waiterName}
              </span>
              {o.openedByRole ? (
                <Badge
                  variant="secondary"
                  className="text-[9px] font-black uppercase"
                >
                  {o.openedByRole}
                </Badge>
              ) : null}
              {o.paymentMethods.map((m) => (
                <Badge
                  key={m}
                  variant="secondary"
                  className="text-[9px] font-black uppercase"
                >
                  {METHOD_LABEL[m] ?? m}
                </Badge>
              ))}
              {o.pendingPaymentMethods.map((m) => (
                <Badge
                  key={`p-${m}`}
                  variant="outline"
                  className="border-amber-500/50 text-[9px] font-black uppercase text-amber-600"
                >
                  {METHOD_LABEL[m] ?? m} pending
                </Badge>
              ))}
              {o.returnedCents ? (
                <Badge
                  variant="outline"
                  className="border-rose-500/40 text-[9px] font-black uppercase text-rose-600"
                >
                  −{formatCents(o.returnedCents)} returned
                </Badge>
              ) : null}
            </div>

            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[10px] text-muted-foreground/70">
                {formatDateTime(o._creationTime)}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {["open", "sent", "dispatched"].includes(o.status) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px] font-bold border-rose-300 text-rose-700 hover:bg-rose-50 gap-1"
                    onClick={() => {
                      setActionTab("wastage")
                      setActionOrder({
                        _id: o._id,
                        orderNumber: o.orderNumber,
                        status: o.status,
                        totalCents: o.totalCents,
                        billNumber: o.billNumber,
                        tableNumber: o.tableNumber,
                        customerName: o.customerName,
                        waiterName: o.waiterName,
                      })
                    }}
                  >
                    <IconAlertTriangle className="size-3" />
                    Waste
                  </Button>
                ) : null}
                {["dispatched", "closed"].includes(o.status) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px] font-bold border-sky-300 text-sky-700 hover:bg-sky-50 gap-1"
                    onClick={() => {
                      setActionTab("return")
                      setActionOrder({
                        _id: o._id,
                        orderNumber: o.orderNumber,
                        status: o.status,
                        totalCents: o.totalCents,
                        billNumber: o.billNumber,
                        tableNumber: o.tableNumber,
                        customerName: o.customerName,
                        waiterName: o.waiterName,
                      })
                    }}
                  >
                    <IconRotate className="size-3" />
                    Return
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs font-bold"
                  onClick={() => onOpenOrder(o._id)}
                >
                  {o.status === "dispatched" || o.status === "closed"
                    ? "Adjust"
                    : "View"}
                </Button>
              </div>
            </div>
          </div>
        ))}
        {visibleOrders.length === 0 ? (
          <p className="col-span-full rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            No orders match this filter.
          </p>
        ) : null}
      </div>

      <OrderActionModal
        open={actionOrder !== null}
        onOpenChange={(o) => {
          if (!o) setActionOrder(null)
        }}
        order={actionOrder}
        initialTab={actionTab}
        sessionToken={sessionToken}
        canConfirmReturnDirectly
        allBills={openBills ?? []}
        onSuccess={() => setActionOrder(null)}
      />
    </div>
  )
}
