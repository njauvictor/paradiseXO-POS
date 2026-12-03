import * as React from "react"
import { useQuery } from "convex/react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import {
  DateHourControls,
  DEFAULT_DATE_HOUR,
  hasDateHourFilter,
  matchesDateHour,
} from "#/components/pos/DateHourFilter"
import type { DateHourValue } from "#/components/pos/DateHourFilter"
import { formatCents, formatDateTime } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/payments")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.sales.listPayments, { limit: 300 }),
    ]),
  component: RouteComponent,
})

type Payment = {
  _id: Id<"payments">
  method: string
  amountCents: number
  tipCents?: number
  tenderedCents?: number
  changeCents?: number
  status: string
  note?: string
  orderId: Id<"orders">
  orderNumber: string
  billId?: Id<"bills">
  billNumber?: string
  saleId?: Id<"sales">
  saleNumber?: string
  receivedByName: string
  confirmedByName?: string
  _creationTime: number
}

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  mobile: "M-Pesa",
  other: "Other",
}

const METHOD_BADGE: Record<string, string> = {
  cash: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  card: "border-sky-500/40 bg-sky-500/10 text-sky-700",
  mobile: "border-violet-500/40 bg-violet-500/10 text-violet-700",
  other: "border-zinc-500/40 bg-zinc-500/10 text-zinc-600",
}

const STATUS_BADGE: Record<string, string> = {
  pending: "border-amber-500/40 bg-amber-500/10 text-amber-700",
  completed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  refunded: "border-rose-500/40 bg-rose-500/10 text-rose-700",
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const [methodFilter, setMethodFilter] = React.useState("all")
  const [statusFilter, setStatusFilter] = React.useState("all")
  const [dateFilter, setDateFilter] = React.useState("all")
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)

  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)

  const payments = useQuery(
    api.sales.listPayments,
    canManage ? { limit: 300 } : "skip",
  ) as Payment[] | undefined

  const dateCutoff =
    dateFilter === "today"
      ? new Date().setHours(0, 0, 0, 0)
      : dateFilter === "7d"
        ? Date.now() - 7 * 24 * 60 * 60 * 1000
        : dateFilter === "30d"
          ? Date.now() - 30 * 24 * 60 * 60 * 1000
          : null

  const filtered = (payments ?? []).filter((p) => {
    if (methodFilter !== "all" && p.method !== methodFilter) return false
    if (statusFilter !== "all" && p.status !== statusFilter) return false
    if (dateCutoff !== null && p._creationTime < dateCutoff) return false
    if (hasDateHourFilter(dateHour) && !matchesDateHour(p._creationTime, dateHour)) {
      return false
    }
    return true
  })

  const columns = React.useMemo<EntityColumnDef<Payment>[]>(
    () => [
      {
        accessorKey: "_creationTime",
        header: "Time",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        accessorKey: "method",
        header: "Method",
        cell: ({ row }) => (
          <Badge
            variant="outline"
            className={`text-[10px] font-black uppercase ${METHOD_BADGE[row.original.method] ?? ""}`}
          >
            {METHOD_LABEL[row.original.method] ?? row.original.method}
          </Badge>
        ),
      },
      {
        accessorKey: "amountCents",
        header: "Amount",
        cell: ({ row }) => formatCents(row.original.amountCents),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge
            variant="outline"
            className={`text-[10px] font-black uppercase ${STATUS_BADGE[row.original.status] ?? ""}`}
          >
            {row.original.status}
          </Badge>
        ),
      },
      {
        accessorKey: "orderNumber",
        header: "Order",
      },
      {
        accessorKey: "billNumber",
        header: "Bill",
        cell: ({ row }) => row.original.billNumber ?? "—",
      },
      {
        accessorKey: "saleNumber",
        header: "Sale",
        cell: ({ row }) => row.original.saleNumber ?? "—",
      },
      {
        accessorKey: "receivedByName",
        header: "Received by",
      },
      {
        accessorKey: "confirmedByName",
        header: "Confirmed by",
        cell: ({ row }) => row.original.confirmedByName ?? "—",
      },
      {
        accessorKey: "tipCents",
        header: "Tip",
        cell: ({ row }) =>
          row.original.tipCents !== undefined && row.original.tipCents > 0
            ? formatCents(row.original.tipCents)
            : "—",
      },
      {
        accessorKey: "tenderedCents",
        header: "Tendered",
        cell: ({ row }) =>
          row.original.tenderedCents !== undefined
            ? formatCents(row.original.tenderedCents)
            : "—",
      },
      {
        accessorKey: "changeCents",
        header: "Change",
        cell: ({ row }) =>
          row.original.changeCents !== undefined
            ? formatCents(row.original.changeCents)
            : "—",
      },
      {
        accessorKey: "note",
        header: "Note",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {row.original.note ?? "—"}
          </span>
        ),
      },
    ],
    [],
  )

  if (profile === undefined || payments === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)) {
    return (
      <p className="p-6 text-muted-foreground">
        Payments require admin or supervisor access.
      </p>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-black">Payments</h1>
        <Select value={methodFilter} onValueChange={setMethodFilter}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="View" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All payments</SelectItem>
            <SelectItem value="mobile">M-Pesa</SelectItem>
            <SelectItem value="cash">Cash</SelectItem>
            <SelectItem value="card">Card</SelectItem>
            <SelectItem value="other">Other</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(p) => p._id}
        selectable
        defaultHiddenColumns={[
          "tipCents",
          "tenderedCents",
          "changeCents",
          "saleNumber",
          "confirmedByName",
          "note",
        ]}
        topFilters={
          <DateHourControls
            value={dateHour}
            onChange={(patch) =>
              setDateHour((prev) => ({ ...prev, ...patch }))
            }
            variant="light"
          />
        }
        filters={[
          {
            id: "status",
            label: "Status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "all", label: "All statuses" },
              { value: "completed", label: "Completed" },
              { value: "pending", label: "Pending approval" },
              { value: "refunded", label: "Refunded" },
            ],
          },
          {
            id: "date",
            label: "Date",
            value: dateFilter,
            onChange: setDateFilter,
            options: [
              { value: "all", label: "All time" },
              { value: "today", label: "Today" },
              { value: "7d", label: "Last 7 days" },
              { value: "30d", label: "Last 30 days" },
            ],
          },
        ]}
        emptyMessage="No payments recorded yet."
      />
    </div>
  )
}
