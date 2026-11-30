import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useQuery } from "convex/react"
import { api } from "../../../convex/_generated/api"
import type { PosBill } from "#/components/pos/posShared"
import {
  clearPosOrderDraft,
  useSessionToken,
} from "#/components/pos/posShared"
import { FloorOverviewScreen } from "#/components/waiter/screens/FloorOverviewScreen"

export const Route = createFileRoute("/waiter/floor")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()
  const navigate = useNavigate()

  // Waiters only receive their own bills server-side.
  const bills = useQuery(
    api.bills.listPosBills,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosBill[] | undefined

  return (
    <FloorOverviewScreen
      bills={bills ?? []}
      sessionToken={sessionToken}
      onOpenOrder={() => {
        navigate({ to: "/waiter/orders" })
      }}
      onNewOrderToBill={(billId) => {
        clearPosOrderDraft("waiter")
        navigate({
          to: "/waiter/order",
          search: { billId, nonce: Date.now() } as never,
        })
      }}
    />
  )
}
