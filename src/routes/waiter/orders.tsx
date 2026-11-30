import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useQuery } from "convex/react"
import { api } from "../../../convex/_generated/api"
import type { PosBill } from "#/components/pos/posShared"
import {
  clearPosOrderDraft,
  useSessionToken,
} from "#/components/pos/posShared"
import { OrderListScreen } from "#/components/waiter/screens/OrderListScreen"

export const Route = createFileRoute("/waiter/orders")({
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
    <OrderListScreen
      bills={bills ?? []}
      sessionToken={sessionToken}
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
