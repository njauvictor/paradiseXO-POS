import * as React from "react"
import { useQuery } from "convex/react"
import {
  IconArmchair,
  IconChefHat,
  IconCircleCheck,
  IconClipboardCheck,
  IconClipboardList,
  IconPlus,
  IconReceipt,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type {
  PosBill,
  PosOrder,
  PosTable,
} from "#/components/pos/posShared"
import { useSessionToken } from "#/components/pos/posShared"
import { PosScreen } from "#/components/PosScreen"
import { ShiftBar } from "#/components/pos/ShiftBar"
import { DispatchQueue } from "#/components/counter/DispatchQueue"
import { ConfirmBills } from "#/components/counter/ConfirmBills"
import { CounterOrders } from "#/components/counter/CounterOrders"
import { ConfirmedPayments } from "#/components/counter/ConfirmedPayments"
import { FloorOverviewScreen } from "#/components/waiter/screens/FloorOverviewScreen"
import { OrderListScreen } from "#/components/waiter/screens/OrderListScreen"
import { BillsScreen } from "#/components/waiter/screens/BillsScreen"
import { OrderScreen } from "#/components/waiter/screens/OrderScreen"
import { cn } from "#/lib/utils"

type Station = "waiter" | "counter"

type TabId =
  | "floor"
  | "dispatch"
  | "orders"
  | "confirm"
  | "confirmed"
  | "bills"
  | "new"

// What the order screen is focused on: an existing order, or a draft
// attached to a table and/or bill (orderId undefined until confirmed).
type OrderTarget = {
  orderId?: Id<"orders">
  billId?: Id<"bills">
  tableId?: Id<"tables">
}

const STATION_TABS: Record<
  Station,
  { id: TabId; label: string; icon: typeof IconArmchair }[]
> = {
  waiter: [
    { id: "floor", label: "Floor", icon: IconArmchair },
    { id: "orders", label: "Orders", icon: IconClipboardList },
    { id: "bills", label: "Bills", icon: IconReceipt },
  ],
  counter: [
    { id: "dispatch", label: "Dispatch", icon: IconChefHat },
    { id: "orders", label: "Orders", icon: IconClipboardList },
    { id: "confirm", label: "Confirm", icon: IconClipboardCheck },
    { id: "confirmed", label: "Confirmed", icon: IconCircleCheck },
    { id: "bills", label: "Bills", icon: IconReceipt },
  ],
}

// Single POS shell for both stations. Navigation lives in the PosScreen
// top bar; the workspace below always gets the full height from nav to
// bottom of the screen. The order page (products + order form) is the
// landing view — every other screen is one nav tap away.
export function PosStation({ station }: { station: Station }) {
  const sessionToken = useSessionToken()
  const isWaiter = station === "waiter"
  // Landing view per station — the order page only opens via New Order
  // or by tapping an existing order/bill.
  const [tab, setTab] = React.useState<TabId>(isWaiter ? "floor" : "dispatch")
  // Bumped each time New order is opened so every visit starts a fresh
  // draft cart.
  const [orderKey, setOrderKey] = React.useState(0)
  const [orderTarget, setOrderTarget] = React.useState<OrderTarget | null>(
    null,
  )

  // Every fresh login lands on the station home — never on a leftover
  // order screen from the previous operator's session.
  React.useEffect(() => {
    setTab(isWaiter ? "floor" : "dispatch")
    setOrderTarget(null)
  }, [sessionToken, isWaiter])

  // Station-scoped queries — skipped entirely for the other role so no
  // forbidden query ever runs.
  const tables = useQuery(
    api.tables.listTables,
    isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosTable[] | undefined

  const orders = useQuery(
    api.orders.myOrders,
    isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosOrder[] | undefined

  // Waiter sees only their own bills; the counter sees every bill —
  // open and resolved — opened by waiters or other counters.
  const bills = useQuery(
    api.bills.listPosBills,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosBill[] | undefined

  const dispatchQueue = useQuery(
    api.orders.counterQueue,
    !isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  )
  const resolveStats = useQuery(
    api.sales.resolveStats,
    !isWaiter && sessionToken !== undefined ? { sessionToken } : "skip",
  )
  const returnRequests = useQuery(
    api.sales.listReturnRequests,
    !isWaiter && sessionToken !== undefined
      ? { sessionToken, status: "pending" as const, limit: 100 }
      : "skip",
  )

  // Alert badges per station.
  const attentionTables = isWaiter
    ? (tables ?? []).filter((t) => t.status === "attention").length
    : 0
  const activeOrders = isWaiter
    ? (orders ?? []).filter((o) => o.status === "open" || o.status === "sent")
        .length
    : 0
  const unresolvedBills = (bills ?? []).filter((b) => b.status === "open")
    .length
  const pendingConfirm =
    !isWaiter && resolveStats !== undefined
      ? resolveStats.pendingPayments + resolveStats.pendingReturns
      : 0

  const badgeFor = (id: TabId): number => {
    if (isWaiter) {
      if (id === "floor") return attentionTables
      if (id === "orders") return activeOrders
      if (id === "bills") return unresolvedBills
      return 0
    }
    if (id === "dispatch") return dispatchQueue?.length ?? 0
    if (id === "confirm") return pendingConfirm
    if (id === "orders") return returnRequests?.length ?? 0
    return 0
  }

  const openTab = (t: TabId) => {
    setTab(t)
    setOrderTarget(null)
    if (t === "new") setOrderKey((k) => k + 1)
  }

  const navBtnClass = (active: boolean) =>
    cn(
      "relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer",
      active
        ? "bg-primary text-primary-foreground"
        : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100",
    )

  const stationNav = (
    <>
      {STATION_TABS[station].map((t) => {
        const Icon = t.icon
        const badge = badgeFor(t.id)
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => openTab(t.id)}
            className={navBtnClass(tab === t.id && orderTarget === null)}
          >
            <Icon className="size-4" />
            <span className="hidden sm:inline">{t.label}</span>
            {badge > 0 ? (
              <span className="flex h-4 min-w-4 animate-pulse items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-black text-white">
                {badge}
              </span>
            ) : null}
          </button>
        )
      })}

      <button
        type="button"
        onClick={() => openTab("new")}
        className={cn(
          "flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer",
          tab === "new" && orderTarget === null
            ? "bg-primary text-primary-foreground"
            : "bg-primary/90 text-primary-foreground hover:bg-primary",
        )}
      >
        <IconPlus className="size-4 stroke-[3]" />
        <span className="hidden sm:inline">New Order</span>
      </button>

      <ShiftBar sessionToken={sessionToken} />
    </>
  )

  const openOrder = (orderId: Id<"orders"> | string) =>
    setOrderTarget({ orderId: orderId as Id<"orders"> })

  const orderScreen =
    orderTarget !== null ? (
      <OrderScreen
        key={`${station}-${orderTarget.orderId ?? "draft"}-${orderTarget.billId ?? ""}-${orderTarget.tableId ?? ""}`}
        orderId={orderTarget.orderId}
        sessionToken={sessionToken}
        defaultTableId={orderTarget.tableId}
        defaultBillId={orderTarget.billId}
        onCreated={(orderId) => {
          // Waiter stays on the order they just created; counter drops back
          // to the dispatch queue to keep the flow moving.
          if (isWaiter) {
            setOrderTarget({ orderId })
          } else {
            setOrderTarget(null)
            openTab("dispatch")
          }
        }}
        onBack={() => setOrderTarget(null)}
      />
    ) : tab === "new" ? (
      <OrderScreen
        key={orderKey}
        sessionToken={sessionToken}
        onBack={isWaiter ? () => openTab("floor") : () => openTab("dispatch")}
        onCreated={(orderId) => {
          if (isWaiter) {
            setOrderTarget({ orderId })
          } else {
            openTab("dispatch")
          }
        }}
      />
    ) : null

  return (
    <PosScreen
      title={isWaiter ? "Waiter POS" : "Counter POS"}
      role={station}
      nav={stationNav}
    >
      {orderScreen !== null ? (
        // The order page renders directly — full height from nav to bottom
        // of the screen, products left / order form fixed right.
        orderScreen
      ) : (
        // Station screens scroll inside the workspace area.
        <div className="min-h-0 flex-1 overflow-y-auto">
          {isWaiter ? (
            tab === "floor" ? (
              <FloorOverviewScreen
                tables={tables ?? []}
                onOpenOrder={openOrder}
                onNewOrder={(tableId) =>
                  setOrderTarget({
                    tableId: tableId as Id<"tables"> | undefined,
                  })
                }
              />
            ) : tab === "orders" ? (
              <OrderListScreen
                orders={orders ?? []}
                onOpenOrder={openOrder}
                onNewOrder={() => openTab("new")}
              />
            ) : (
              <BillsScreen
                bills={bills ?? []}
                sessionToken={sessionToken}
                onOpenOrder={openOrder}
                onNewOrderToBill={(billId) => setOrderTarget({ billId })}
              />
            )
          ) : tab === "dispatch" ? (
            <DispatchQueue sessionToken={sessionToken} />
          ) : tab === "orders" ? (
            <CounterOrders
              sessionToken={sessionToken}
              onOpenOrder={openOrder}
            />
          ) : tab === "confirm" ? (
            <ConfirmBills sessionToken={sessionToken} />
          ) : tab === "confirmed" ? (
            <ConfirmedPayments sessionToken={sessionToken} />
          ) : (
            <BillsScreen
              bills={bills ?? []}
              sessionToken={sessionToken}
              groupByOpener
              onOpenOrder={openOrder}
              onNewOrderToBill={(billId) => setOrderTarget({ billId })}
            />
          )}
        </div>
      )}
    </PosScreen>
  )
}
