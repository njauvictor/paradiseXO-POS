import { Outlet, createFileRoute } from "@tanstack/react-router"
import { PosShell } from "#/components/pos/PosShell"
import { DeviceGate } from "#/components/DeviceGate"
import { api } from "../../../convex/_generated/api"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"
import { getPosOperator } from "#/lib/posOperator"

export const Route = createFileRoute("/waiter")({
  loader: () => {
    if (typeof window === "undefined") return
    const token = getPosOperator()?.sessionToken
    if (token === undefined) return
    // Warm every query the waiter station renders — catalog, tables,
    // orders, bills and incoming transfers — so screens mount with data.
    return prefetchQueries([
      () => convex.query(api.catalog.posCategories, { sessionToken: token }),
      () => convex.query(api.catalog.posProducts, { sessionToken: token }),
      () => convex.query(api.tables.listTables, { sessionToken: token }),
      () => convex.query(api.orders.myOrders, { sessionToken: token }),
      () => convex.query(api.bills.listOpenBills, { sessionToken: token }),
      () => convex.query(api.bills.listMyPendingBillTransfers, {
        sessionToken: token,
      }),
    ])
  },
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <DeviceGate>
      <PosShell station="waiter">
        <Outlet />
      </PosShell>
    </DeviceGate>
  )
}
