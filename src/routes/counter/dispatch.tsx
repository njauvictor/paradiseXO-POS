import { createFileRoute } from "@tanstack/react-router"
import { useSessionToken } from "#/components/pos/posShared"
import { DispatchQueue } from "#/components/counter/DispatchQueue"

export const Route = createFileRoute("/counter/dispatch")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()

  return <DispatchQueue sessionToken={sessionToken} />
}
