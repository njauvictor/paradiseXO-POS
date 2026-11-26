import { createFileRoute } from "@tanstack/react-router"
import { useSessionToken } from "#/components/pos/posShared"
import { ConfirmedPayments } from "#/components/counter/ConfirmedPayments"

export const Route = createFileRoute("/counter/confirmed")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()

  return <ConfirmedPayments sessionToken={sessionToken} />
}
