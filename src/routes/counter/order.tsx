import { createFileRoute } from "@tanstack/react-router"
import type { Id } from "../../../convex/_generated/dataModel"
import { useSessionToken } from "#/components/pos/posShared"
import { PosOrderPage } from "#/components/pos/PosOrderPage"

type OrderSearch = {
  tableId?: Id<"tables">
  billId?: Id<"bills">
  // Unique nonce forces a fresh order form mount on every New Order click.
  nonce?: number
}

export const Route = createFileRoute("/counter/order")({
  validateSearch: (search: Record<string, unknown>): OrderSearch => {
    return {
      tableId: search.tableId as Id<"tables"> | undefined,
      billId: search.billId as Id<"bills"> | undefined,
      nonce: typeof search.nonce === "number" ? search.nonce : undefined,
    }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()
  const search = Route.useSearch()

  return (
    <PosOrderPage
      key={search.nonce ?? "order"}
      station="counter"
      sessionToken={sessionToken}
      initialTableId={search.tableId}
      initialBillId={search.billId}
    />
  )
}
