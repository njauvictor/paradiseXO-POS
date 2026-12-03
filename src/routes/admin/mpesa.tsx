import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconDeviceMobile } from "@tabler/icons-react"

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
import { formatCents, formatDateTime, parseCents } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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

export const Route = createFileRoute("/admin/mpesa")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.mpesa.listMpesaTransactions, { limit: 400 }),
      () => convex.query(api.bills.listOpenBills, {}),
    ]),
  component: RouteComponent,
})

type MpesaTxn = {
  _id: Id<"mpesaTransactions">
  source: "stk" | "c2b"
  status: "pending" | "completed" | "failed" | "received" | "allocated"
  phone?: string
  accountRef?: string
  billRefNumber?: string
  transId?: string
  receiptNumber?: string
  transTime?: string
  amountCents: number
  allocatedCents: number
  remainingCents: number
  resultCode?: number
  resultDesc?: string
  billId?: Id<"bills">
  billNumber?: string
  initiatedByName?: string
  allocatedByName?: string
  _creationTime: number
}

type OpenBill = {
  _id: Id<"bills">
  billNumber: string
  status: "open" | "closed"
  tableNumber?: string
  customerName?: string
  waiterName: string
  totalCents: number
  paidCents: number
}

const STATUS_BADGE: Record<string, string> = {
  pending: "border-amber-500/40 bg-amber-500/10 text-amber-700",
  completed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  failed: "border-rose-500/40 bg-rose-500/10 text-rose-700",
  received: "border-sky-500/40 bg-sky-500/10 text-sky-700",
  allocated: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
}

const SOURCE_BADGE: Record<string, string> = {
  stk: "border-violet-500/40 bg-violet-500/10 text-violet-700",
  c2b: "border-sky-500/40 bg-sky-500/10 text-sky-700",
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const [sourceFilter, setSourceFilter] = React.useState("all")
  const [statusFilter, setStatusFilter] = React.useState("all")
  const [dateFilter, setDateFilter] = React.useState("all")
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  const [allocTxns, setAllocTxns] = React.useState<MpesaTxn[] | null>(null)
  const [allocBillId, setAllocBillId] = React.useState("")
  const [allocAmounts, setAllocAmounts] = React.useState<
    Record<string, string>
  >({})
  const [pending, setPending] = React.useState(false)

  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)

  const txns = useQuery(
    api.mpesa.listMpesaTransactions,
    canManage ? { limit: 400 } : "skip",
  ) as MpesaTxn[] | undefined
  const openBills = useQuery(
    api.bills.listOpenBills,
    canManage ? {} : "skip",
  ) as OpenBill[] | undefined
  const allocate = useMutation(api.mpesa.allocateC2bToBill)

  const dateCutoff =
    dateFilter === "today"
      ? new Date().setHours(0, 0, 0, 0)
      : dateFilter === "7d"
        ? Date.now() - 7 * 24 * 60 * 60 * 1000
        : dateFilter === "30d"
          ? Date.now() - 30 * 24 * 60 * 60 * 1000
          : null

  const filtered = (txns ?? []).filter((t) => {
    if (sourceFilter !== "all" && t.source !== sourceFilter) return false
    if (statusFilter !== "all" && t.status !== statusFilter) return false
    if (dateCutoff !== null && t._creationTime < dateCutoff) return false
    if (hasDateHourFilter(dateHour) && !matchesDateHour(t._creationTime, dateHour)) {
      return false
    }
    return true
  })

  const openAllocDialog = (selected: MpesaTxn[]) => {
    const eligible = selected.filter(
      (t) => t.source === "c2b" && t.status === "received" && t.remainingCents > 0,
    )
    if (eligible.length === 0) {
      toast.error("Only unallocated till (C2B) payments can be applied")
      return
    }
    setAllocTxns(eligible)
    setAllocBillId("")
    setAllocAmounts(
      Object.fromEntries(
        eligible.map((t) => [
          t._id,
          (t.remainingCents / 100).toFixed(2),
        ]),
      ),
    )
  }

  const submitAllocation = async () => {
    if (allocTxns === null || allocBillId === "") return
    const allocations = allocTxns
      .map((t) => ({
        txnId: t._id,
        amountCents: parseCents(allocAmounts[t._id] ?? "") ?? 0,
      }))
      .filter((a) => a.amountCents > 0)
    if (allocations.length === 0) {
      toast.error("Enter an amount for at least one payment")
      return
    }
    setPending(true)
    try {
      await allocate({
        billId: allocBillId as Id<"bills">,
        allocations,
      })
      const total = allocations.reduce((s, a) => s + a.amountCents, 0)
      toast.success(`Applied ${formatCents(total)} to the bill`)
      setAllocTxns(null)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<MpesaTxn>[]>(
    () => [
      {
        accessorKey: "_creationTime",
        header: "Time",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        accessorKey: "source",
        header: "Via",
        cell: ({ row }) => (
          <Badge
            variant="outline"
            className={`text-[10px] font-black uppercase ${SOURCE_BADGE[row.original.source] ?? ""}`}
          >
            {row.original.source === "stk" ? "STK push" : "Till (C2B)"}
          </Badge>
        ),
      },
      {
        accessorKey: "phone",
        header: "Phone",
        cell: ({ row }) => row.original.phone ?? "—",
      },
      {
        id: "ref",
        header: "Account ref",
        cell: ({ row }) =>
          row.original.billRefNumber ?? row.original.accountRef ?? "—",
      },
      {
        accessorKey: "billNumber",
        header: "Bill",
        cell: ({ row }) => row.original.billNumber ?? "—",
      },
      {
        accessorKey: "amountCents",
        header: "Amount",
        cell: ({ row }) => formatCents(row.original.amountCents),
      },
      {
        accessorKey: "allocatedCents",
        header: "Allocated",
        cell: ({ row }) => formatCents(row.original.allocatedCents),
      },
      {
        accessorKey: "remainingCents",
        header: "Unallocated",
        cell: ({ row }) =>
          row.original.remainingCents > 0 ? (
            <span className="font-semibold text-sky-700">
              {formatCents(row.original.remainingCents)}
            </span>
          ) : (
            formatCents(0)
          ),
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
        id: "receipt",
        header: "Receipt / Trans ID",
        cell: ({ row }) =>
          row.original.receiptNumber ?? row.original.transId ?? "—",
      },
      {
        accessorKey: "initiatedByName",
        header: "Sent by",
        cell: ({ row }) => row.original.initiatedByName ?? "—",
      },
      {
        accessorKey: "allocatedByName",
        header: "Applied by",
        cell: ({ row }) => row.original.allocatedByName ?? "—",
      },
      {
        accessorKey: "resultDesc",
        header: "Result",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {row.original.resultDesc ?? "—"}
          </span>
        ),
      },
    ],
    [],
  )

  if (profile === undefined || txns === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)) {
    return (
      <p className="p-6 text-muted-foreground">
        M-Pesa requires admin or supervisor access.
      </p>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(t) => t._id}
        defaultHiddenColumns={[
          "allocatedCents",
          "initiatedByName",
          "allocatedByName",
          "resultDesc",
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
        renderBulkActions={(selected) => (
          <Button size="sm" onClick={() => openAllocDialog(selected)}>
            <IconDeviceMobile /> Allocate to bill ({selected.length})
          </Button>
        )}
        filters={[
          {
            id: "source",
            label: "Channel",
            value: sourceFilter,
            onChange: setSourceFilter,
            options: [
              { value: "all", label: "All channels" },
              { value: "stk", label: "STK push" },
              { value: "c2b", label: "Till (C2B)" },
            ],
          },
          {
            id: "status",
            label: "Status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "all", label: "All statuses" },
              { value: "pending", label: "Pending" },
              { value: "completed", label: "Completed (STK)" },
              { value: "failed", label: "Failed" },
              { value: "received", label: "Received (unallocated)" },
              { value: "allocated", label: "Allocated" },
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
        emptyMessage="No M-Pesa transactions yet — STK pushes and till payments will appear here."
      />

      {/* Allocate received C2B payments to a bill */}
      <Dialog
        open={allocTxns !== null}
        onOpenChange={(open) => !open && setAllocTxns(null)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Apply M-Pesa payments to a bill</DialogTitle>
            <DialogDescription>
              Pick the bill and how much of each till payment to apply —
              combine several payments or take part of one.
            </DialogDescription>
          </DialogHeader>
          {allocTxns !== null ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <Label>Bill</Label>
                <Select value={allocBillId} onValueChange={setAllocBillId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose an open bill" />
                  </SelectTrigger>
                  <SelectContent>
                    {(openBills ?? []).map((b) => (
                      <SelectItem key={b._id} value={b._id}>
                        {b.billNumber}
                        {b.tableNumber ? ` · Table ${b.tableNumber}` : ""}
                        {b.customerName ? ` · ${b.customerName}` : ""} —{" "}
                        {formatCents(Math.max(0, b.totalCents - b.paidCents))}{" "}
                        due
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="px-3 py-2 text-left">Phone</th>
                      <th className="px-3 py-2 text-left">Trans ID</th>
                      <th className="px-3 py-2 text-right">Received</th>
                      <th className="px-3 py-2 text-right">Apply (KES)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allocTxns.map((t) => (
                      <tr key={t._id} className="border-t">
                        <td className="px-3 py-2">{t.phone ?? "—"}</td>
                        <td className="px-3 py-2 font-mono text-xs">
                          {t.transId ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatCents(t.remainingCents)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Input
                            inputMode="decimal"
                            className="ml-auto h-8 w-28 text-right"
                            value={allocAmounts[t._id] ?? ""}
                            onChange={(e) =>
                              setAllocAmounts((prev) => ({
                                ...prev,
                                [t._id]: e.target.value,
                              }))
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setAllocTxns(null)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void submitAllocation()}
              disabled={pending || allocBillId === ""}
            >
              {pending ? "Applying…" : "Apply to bill"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
