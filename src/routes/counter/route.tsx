import * as React from "react"
import { Outlet, createFileRoute, useLocation } from "@tanstack/react-router"
import { PosShell } from "#/components/pos/PosShell"
import { DeviceGate } from "#/components/DeviceGate"
import { api } from "../../../convex/_generated/api"
import { convex } from "#/lib/convexClient"
import { getPosOperator } from "#/lib/posOperator"

export const Route = createFileRoute("/counter")({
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
      .query(api.orders.counterQueue, { sessionToken: token })
      .catch(() => {})
    void convex
      .query(api.sales.resolveStats, { sessionToken: token })
      .catch(() => {})
    void convex
      .query(api.bills.listOpenBills, { sessionToken: token })
      .catch(() => {})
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
