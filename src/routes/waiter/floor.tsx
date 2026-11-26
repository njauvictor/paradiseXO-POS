import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useQuery } from "convex/react"
import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosTable } from "#/components/pos/posShared"
import { useSessionToken } from "#/components/pos/posShared"
import { FloorOverviewScreen } from "#/components/waiter/screens/FloorOverviewScreen"

export const Route = createFileRoute("/waiter/floor")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()
  const navigate = useNavigate()

  const tables = useQuery(
    api.tables.listTables,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosTable[] | undefined

  return (
    <FloorOverviewScreen
      tables={tables ?? []}
      onOpenOrder={() => {
        navigate({ to: "/waiter/orders" })
      }}
      onNewOrder={(tableId) => {
        if (tableId) {
          navigate({ to: "/waiter/order", search: { tableId: tableId as Id<"tables"> } })
        } else {
          navigate({ to: "/waiter/order", search: {} })
        }
      }}
    />
  )
}
