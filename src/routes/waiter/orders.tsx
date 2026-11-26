import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useQuery } from "convex/react"
import { api } from "../../../convex/_generated/api"
import type { PosOrder } from "#/components/pos/posShared"
import { useSessionToken } from "#/components/pos/posShared"
import { OrderListScreen } from "#/components/waiter/screens/OrderListScreen"

export const Route = createFileRoute("/waiter/orders")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()
  const navigate = useNavigate()

  const orders = useQuery(
    api.orders.myOrders,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosOrder[] | undefined

  return (
    <OrderListScreen
      orders={orders ?? []}
      onOpenOrder={() => {
        // Can preview details or inspect
      }}
      onNewOrder={() => {
        navigate({ to: "/waiter/order", search: {} })
      }}
    />
  )
}
