import { createFileRoute } from "@tanstack/react-router"
import { useSessionToken } from "#/components/pos/posShared"
import { CounterOrders } from "#/components/counter/CounterOrders"

export const Route = createFileRoute("/counter/orders")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()

  return (
    <CounterOrders
      sessionToken={sessionToken}
      onOpenOrder={() => {
        // Can open order
      }}
    />
  )
}
