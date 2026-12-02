import { Outlet, createFileRoute } from "@tanstack/react-router"
import { PosShell } from "#/components/pos/PosShell"
import { DeviceGate } from "#/components/DeviceGate"
import { api } from "../../../convex/_generated/api"
import { convex } from "#/lib/convexClient"
import { getPosOperator } from "#/lib/posOperator"

export const Route = createFileRoute("/waiter")({
  loader: async () => {
    if (typeof window === "undefined") return
    const token = getPosOperator()?.sessionToken
    if (token === undefined) return
    void convex
      .query(api.catalog.posCategories, { sessionToken: token })
      .catch(() => {})
    void convex
      .query(api.catalog.posProducts, { sessionToken: token })
      .catch(() => {})
    void convex
      .query(api.tables.listTables, { sessionToken: token })
      .catch(() => {})
    void convex
      .query(api.orders.myOrders, { sessionToken: token })
      .catch(() => {})
    void convex
      .query(api.bills.listOpenBills, { sessionToken: token })
      .catch(() => {})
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
