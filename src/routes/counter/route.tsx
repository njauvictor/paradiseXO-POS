import * as React from "react"
import { Outlet, createFileRoute, useLocation } from "@tanstack/react-router"
import { PosShell } from "#/components/pos/PosShell"
import { DeviceGate } from "#/components/DeviceGate"
import { api } from "../../../convex/_generated/api"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"
import { getPosOperator } from "#/lib/posOperator"

export const Route = createFileRoute("/counter")({
  loader: () => {
    if (typeof window === "undefined") return
    const token = getPosOperator()?.sessionToken
    if (token === undefined) return
    // Warm every query the counter station renders — PosShell badges,
    // dispatch queue, catalog and the confirm screen — so screens mount
    // with data instead of spinners.
    return prefetchQueries([
      () => convex.query(api.catalog.posCategories, { sessionToken: token }),
      () => convex.query(api.catalog.posProducts, { sessionToken: token }),
      () => convex.query(api.orders.counterQueue, { sessionToken: token }),
      () => convex.query(api.sales.resolveStats, { sessionToken: token }),
      () => convex.query(api.bills.listOpenBills, { sessionToken: token }),
      () => convex.query(api.sales.pendingBillPayments, { sessionToken: token }),
      () => convex.query(api.sales.listReturnRequests, {
        sessionToken: token,
        status: "pending" as const,
        limit: 100,
      }),
      () => convex.query(api.orders.listWastageRequests, {
        sessionToken: token,
      }),
    ])
  },
  component: RouteComponent,
})

function RouteComponent() {
  const { pathname } = useLocation()

  // Remember the last counter screen so a fresh PIN login lands back on it.
  React.useEffect(() => {
    if (pathname === "/counter" || pathname === "/counter/") return
    try {
      window.localStorage.setItem("pos:last-path:counter", pathname)
    } catch {
      // Storage unavailable
    }
  }, [pathname])

  return (
    <DeviceGate>
      <PosShell station="counter">
        <Outlet />
      </PosShell>
    </DeviceGate>
  )
}
