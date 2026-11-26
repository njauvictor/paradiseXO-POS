import { createFileRoute } from "@tanstack/react-router"
import { useSessionToken } from "#/components/pos/posShared"
import { ConfirmBills } from "#/components/counter/ConfirmBills"

export const Route = createFileRoute("/counter/confirm")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()

  return <ConfirmBills sessionToken={sessionToken} />
}
