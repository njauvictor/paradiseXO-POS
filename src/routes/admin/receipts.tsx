import * as React from "react"
import { useQuery } from "convex/react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable  } from "#/components/admin/EntityTable"
import type {EntityColumnDef} from "#/components/admin/EntityTable";
import { formatDateTime } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/receipts")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.ops.listReceipts, { limit: 300 }),
    ]),
  component: RouteComponent,
})

type Receipt = {
  _id: Id<"receipts">
  receiptNumber: string
  saleId: Id<"sales">
  saleNumber: string
  issuedByName: string
  _creationTime: number
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const receipts: Receipt[] | undefined = useQuery(
    api.ops.listReceipts,
    profile !== null && profile !== undefined ? { limit: 300 } : "skip",
  )

  const columns = React.useMemo<EntityColumnDef<Receipt>[]>(
    () => [
      { accessorKey: "receiptNumber", header: "Receipt #" },
      { accessorKey: "saleNumber", header: "Sale" },
      { accessorKey: "issuedByName", header: "Issued by" },
      {
        accessorKey: "_creationTime",
        header: "Date",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        id: "status",
        header: "Status",
        cell: () => <Badge variant="secondary">Issued</Badge>,
        enableSorting: false,
      },
    ],
    [],
  )

  if (profile === undefined || receipts === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null) {
    return <p className="p-6 text-muted-foreground">Sign in required.</p>
  }

  return (
    <div className="p-4">
      <EntityTable
        data={receipts}
        columns={columns}
        getRowId={(r) => r._id}
        selectable
        emptyMessage="No receipts yet — they're issued automatically when a sale is fully paid."
      />
    </div>
  )
}
