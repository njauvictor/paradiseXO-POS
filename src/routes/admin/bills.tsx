import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconAdjustmentsHorizontal,
  IconBan,
  IconCash,
  IconCheck,
  IconClock,
  IconDotsVertical,
  IconEdit,
  IconEye,
  IconLock,
  IconLockOpen,
  IconPackage,
  IconReceipt,
  IconReceiptRefund,
  IconRotate,
  IconSend,
  IconTruckDelivery,
  IconX,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import { BillSettleDialog } from "#/components/pos/SettleBill/BillSettleDialog"
import {
  DateHourControls,
  DEFAULT_DATE_HOUR,
  dateHourBounds,
  hasDateHourFilter,
  matchesDateHour,
} from "#/components/pos/DateHourFilter"
import type { DateHourValue } from "#/components/pos/DateHourFilter"
import { formatCents, formatDateTime } from "#/lib/format"
import { cn } from "#/lib/utils"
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/bills")({
  loader: () =>
    prefetchQueries([
      () => { const b = dateHourBounds(DEFAULT_DATE_HOUR); return convex.query(api.bills.listAllBills, { limit: hasDateHourFilter(DEFAULT_DATE_HOUR) ? 1000 : 500, createdAfter: b.after, createdBefore: b.before }) },
      () => convex.query(api.staff.listAccounts, {}),
      () => convex.query(api.tables.listTables, {}),
      () => convex.query(api.sections.listSections, {}),
    ]),
  component: RouteComponent,
})

type AdminBill = {
  _id: Id<"bills">
  billNumber: string
  status: "open" | "closed"
  type: string
  tableId?: Id<"tables">
  tableNumber?: string
  section?: string
  customerName?: string
  customerNote?: string
  openedByStaffId: Id<"staffAccounts">
  openedByRole?: string
  waiterName: string
  orderCount: number
  totalCents: number
  paidCents: number
  payableCents: number
  pendingCents: number
  remainingCents: number
  paymentMethods: string[]
  pendingPaymentMethods: string[]
  counterStaffIds?: Id<"staffAccounts">[]
  closedAt?: number
  _creationTime: number
}

type BillPayment = {
  _id: Id<"payments">
  method: string
  amountCents: number
  status: string
  note?: string
  payerName?: string
  referenceCode?: string
  transactionAt?: string
  receivedByName: string
  confirmedByName?: string
  confirmedAt?: number
  refundedCents?: number
  _creationTime: number
}

type BillOrderDetail = {
  _id: Id<"orders">
  orderNumber: string
  status: string
  type: string
  totalCents: number
  returnedCents?: number
  itemCount?: number
  waiterName: string
  sale?: {
    saleNumber: string
    status: string
    paymentStatus: string
    totalCents: number
    returnedCents?: number
    counterName: string
    _creationTime: number
  }
  paidCents: number
  pendingCents: number
  remainingCents: number
  paymentMethods: string[]
  pendingPaymentMethods: string[]
  items: BillOrderItem[]
  payments: BillPayment[]
  _creationTime: number
}

type BillOrderItem = {
  _id: Id<"orderItems">
  productName: string
  unitPriceCents: number
  quantity: number
  returnedQty?: number
  soldAsShots?: boolean
  note?: string
  status: string
}

type BillReturn = {
  _id: Id<"returnRequests">
  orderNumber: string
  status: string
  reason?: string
  itemCount: number
  returnCents: number
  requestedByName: string
  decidedByName?: string
  decidedAt?: number
  _creationTime: number
}

type BillEvent = {
  _id: Id<"billEvents">
  orderId?: Id<"orders">
  orderNumber?: string
  type: string
  actorName: string
  actorRole?: string
  summary: string
  at: number
}

type BillDetails = {
  bill: Omit<AdminBill, "pendingCents" | "remainingCents" | "paymentMethods" | "pendingPaymentMethods" | "counterStaffIds">
  orders: BillOrderDetail[]
  returns?: BillReturn[]
  events?: BillEvent[]
}

type StaffAccount = {
  _id: Id<"staffAccounts">
  username: string
  displayName: string
  role: string
  status: string
}

// Audit-trail event types → icon + colour for the bill timeline.
const EVENT_META: Record<
  string,
  { icon: typeof IconClock; chip: string; label: string }
> = {
  bill_opened: {
    icon: IconReceipt,
    chip: "border-slate-300 bg-slate-100 text-slate-600",
    label: "Bill opened",
  },
  bill_updated: {
    icon: IconEdit,
    chip: "border-slate-300 bg-slate-100 text-slate-600",
    label: "Bill updated",
  },
  bill_closed: {
    icon: IconLock,
    chip: "border-emerald-400 bg-emerald-50 text-emerald-700",
    label: "Resolved",
  },
  bill_reopened: {
    icon: IconLockOpen,
    chip: "border-amber-400 bg-amber-50 text-amber-700",
    label: "Reopened",
  },
  order_added: {
    icon: IconPackage,
    chip: "border-sky-300 bg-sky-50 text-sky-700",
    label: "Order added",
  },
  order_sent: {
    icon: IconSend,
    chip: "border-sky-300 bg-sky-50 text-sky-700",
    label: "Sent to counter",
  },
  order_dispatched: {
    icon: IconTruckDelivery,
    chip: "border-violet-300 bg-violet-50 text-violet-700",
    label: "Dispatched",
  },
  items_changed: {
    icon: IconEdit,
    chip: "border-amber-300 bg-amber-50 text-amber-700",
    label: "Items changed",
  },
  discount_set: {
    icon: IconReceipt,
    chip: "border-emerald-300 bg-emerald-50 text-emerald-700",
    label: "Discount",
  },
  order_cancelled: {
    icon: IconBan,
    chip: "border-rose-300 bg-rose-50 text-rose-700",
    label: "Cancelled",
  },
  order_adjusted: {
    icon: IconAdjustmentsHorizontal,
    chip: "border-orange-300 bg-orange-50 text-orange-700",
    label: "Order adjusted",
  },
  return_requested: {
    icon: IconRotate,
    chip: "border-amber-300 bg-amber-50 text-amber-700",
    label: "Return requested",
  },
  return_applied: {
    icon: IconRotate,
    chip: "border-rose-300 bg-rose-50 text-rose-700",
    label: "Return applied",
  },
  return_rejected: {
    icon: IconX,
    chip: "border-rose-300 bg-rose-50 text-rose-700",
    label: "Return rejected",
  },
  refund_issued: {
    icon: IconReceiptRefund,
    chip: "border-rose-300 bg-rose-50 text-rose-700",
    label: "Refund issued",
  },
  sale_voided: {
    icon: IconBan,
    chip: "border-rose-300 bg-rose-50 text-rose-700",
    label: "Sale voided",
  },
  payment_requested: {
    icon: IconClock,
    chip: "border-amber-300 bg-amber-50 text-amber-700",
    label: "Payment pending",
  },
  payment_received: {
    icon: IconCash,
    chip: "border-emerald-300 bg-emerald-50 text-emerald-700",
    label: "Payment received",
  },
  payment_confirmed: {
    icon: IconCheck,
    chip: "border-emerald-400 bg-emerald-100 text-emerald-800",
    label: "Payment confirmed",
  },
  payment_failed: {
    icon: IconX,
    chip: "border-rose-300 bg-rose-50 text-rose-700",
    label: "Payment failed",
  },
}
const EVENT_FALLBACK = {
  icon: IconClock,
  chip: "border-slate-300 bg-slate-50 text-slate-600",
  label: "Event",
}

type FloorTable = {
  _id: Id<"tables">
  tableNumber: string
  section: string
}

type Section = {
  _id: Id<"sections">
  name: string
  isActive: boolean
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

const PAY_STATE_LABEL: Record<string, string> = {
  resolved: "Resolved",
  awaiting: "Awaiting approval",
  partial: "Partially paid",
  unpaid: "Unpaid",
}

const PAY_STATE_BADGE: Record<string, string> = {
  resolved: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  awaiting: "border-amber-500/40 bg-amber-500/10 text-amber-700",
  partial: "border-sky-500/40 bg-sky-500/10 text-sky-700",
  unpaid: "border-rose-500/40 bg-rose-500/10 text-rose-700",
}

function methodLabel(method: string): string {
  return METHOD_LABEL[method] ?? method
}

function payState(b: {
  totalCents: number
  paidCents: number
  pendingCents: number
}): keyof typeof PAY_STATE_LABEL {
  if (b.pendingCents > 0) return "awaiting"
  if (b.totalCents > 0 && b.paidCents >= b.totalCents) return "resolved"
  if (b.paidCents > 0) return "partial"
  return "unpaid"
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function MethodBadges({
  paid,
  pending,
}: {
  paid: string[]
  pending: string[]
}) {
  if (paid.length === 0 && pending.length === 0) {
    return <span className="text-muted-foreground">—</span>
  }
  return (
    <div className="flex flex-wrap gap-1">
      {paid.map((m) => (
        <Badge
          key={m}
          variant="outline"
          className={`text-[10px] font-black uppercase ${METHOD_BADGE[m] ?? ""}`}
        >
          {methodLabel(m)}
        </Badge>
      ))}
      {pending.map((m) => (
        <Badge
          key={`pending-${m}`}
          variant="outline"
          className="border-amber-500/40 bg-amber-500/10 text-[10px] font-black uppercase text-amber-700"
        >
          {methodLabel(m)} pending
        </Badge>
      ))}
    </div>
  )
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const [statusFilter, setStatusFilter] = React.useState("all")
  const [payFilter, setPayFilter] = React.useState("all")
  const [paidInFilter, setPaidInFilter] = React.useState("all")
  // Advanced filters: staff, floor location, date and hour-of-day.
  const [fWaiter, setFWaiter] = React.useState("all")
  const [fCounter, setFCounter] = React.useState("all")
  const [fTable, setFTable] = React.useState("all")
  const [fSection, setFSection] = React.useState("all")
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  // Which timestamp the date/time range applies to.
  const [fTimeField, setFTimeField] = React.useState<"opened" | "resolved">("opened")
  const [detailsId, setDetailsId] = React.useState<Id<"bills"> | null>(null)
  const [approveTarget, setApproveTarget] = React.useState<AdminBill | null>(null)
  const [settleTarget, setSettleTarget] = React.useState<AdminBill | null>(null)
  const [pending, setPending] = React.useState(false)

  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)

  // Epoch bounds for the picked From/To range — sent to the server.
  const dayBounds = React.useMemo(() => {
    const b = dateHourBounds(dateHour)
    return { createdAfter: b.after, createdBefore: b.before }
  }, [dateHour])
  const bills = useQuery(
    api.bills.listAllBills,
    canManage
      ? {
          limit: hasDateHourFilter(dateHour) ? 1000 : 500,
          // Server-side bounds follow the chosen time field.
          ...(fTimeField === "opened"
            ? dayBounds
            : {
                closedAfter: dayBounds.createdAfter,
                closedBefore: dayBounds.createdBefore,
              }),
        }
      : "skip",
  ) as AdminBill[] | undefined
  const staffAccounts = useQuery(
    api.staff.listAccounts,
    canManage ? {} : "skip",
  ) as StaffAccount[] | undefined
  const floorTables = useQuery(
    api.tables.listTables,
    canManage ? {} : "skip",
  ) as FloorTable[] | undefined
  const sections = useQuery(
    api.sections.listSections,
    canManage ? {} : "skip",
  ) as Section[] | undefined
  const details = useQuery(
    api.bills.billDetails,
    detailsId !== null && canManage ? { billId: detailsId } : "skip",
  ) as BillDetails | null | undefined

  const confirmBillPayment = useMutation(api.sales.confirmBillPayment)

  const filtered = (bills ?? []).filter((b) => {
    if (statusFilter !== "all" && b.status !== statusFilter) return false
    if (fWaiter !== "all" && b.openedByStaffId !== fWaiter) return false
    if (
      fCounter !== "all" &&
      !(b.counterStaffIds ?? []).includes(fCounter as Id<"staffAccounts">)
    ) {
      return false
    }
    if (fTable !== "all" && b.tableId !== fTable) return false
    if (fSection !== "all" && b.section !== fSection) return false
    // Resolved mode only matches bills that actually closed.
    if (fTimeField === "resolved" && b.closedAt === undefined) return false
    if (hasDateHourFilter(dateHour)) {
      const ts = fTimeField === "resolved" ? b.closedAt : b._creationTime
      if (ts === undefined || !matchesDateHour(ts, dateHour)) return false
    }
    if (payFilter !== "all" && payState(b) !== payFilter) return false
    if (paidInFilter === "unpaid") {
      if (b.paymentMethods.length > 0) return false
    } else if (paidInFilter === "pending") {
      if (b.pendingPaymentMethods.length === 0) return false
    } else if (
      paidInFilter !== "all" &&
      !b.paymentMethods.includes(paidInFilter)
    ) {
      return false
    }
    return true
  })

  const waiters = (staffAccounts ?? []).filter((s) => s.role === "waiter")
  const counters = (staffAccounts ?? []).filter((s) => s.role !== "waiter")

  const approvePayments = async () => {
    if (approveTarget === null) return
    setPending(true)
    try {
      await confirmBillPayment({ billId: approveTarget._id })
      toast.success(`${approveTarget.billNumber} — payments approved`)
      setApproveTarget(null)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<AdminBill>[]>(
    () => [
      { accessorKey: "billNumber", header: "Bill #" },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={row.original.status === "open" ? "secondary" : "outline"}>
            {row.original.status}
          </Badge>
        ),
      },
      {
        accessorKey: "type",
        header: "Type",
        cell: ({ row }) => row.original.type.replace("_", " "),
      },
      {
        id: "table",
        accessorFn: (b) =>
          `${b.tableNumber ?? ""} ${b.section ?? ""}`.trim(),
        header: "Table",
        cell: ({ row }) =>
          row.original.tableNumber ? (
            <div className="flex flex-col">
              <span>{row.original.tableNumber}</span>
              {row.original.section ? (
                <span className="text-xs text-muted-foreground">
                  {row.original.section}
                </span>
              ) : null}
            </div>
          ) : (
            "—"
          ),
      },
      {
        id: "openedBy",
        accessorFn: (b) => `${b.waiterName} ${b.openedByRole ?? ""}`.trim(),
        header: "Opened by",
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span>{row.original.waiterName}</span>
            {row.original.openedByRole ? (
              <Badge variant="outline" className="w-fit text-[10px] uppercase">
                {row.original.openedByRole}
              </Badge>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: "customerName",
        header: "Customer",
        cell: ({ row }) => row.original.customerName ?? "—",
      },
      {
        accessorKey: "orderCount",
        header: "Orders",
        cell: ({ row }) => row.original.orderCount,
      },
      {
        accessorKey: "totalCents",
        header: "Total",
        cell: ({ row }) => formatCents(row.original.totalCents),
      },
      {
        accessorKey: "paidCents",
        header: "Paid",
        cell: ({ row }) => formatCents(row.original.paidCents),
      },
      {
        accessorKey: "pendingCents",
        header: "Pending",
        cell: ({ row }) =>
          row.original.pendingCents > 0 ? (
            <span className="font-semibold text-amber-700">
              {formatCents(row.original.pendingCents)}
            </span>
          ) : (
            formatCents(0)
          ),
      },
      {
        accessorKey: "remainingCents",
        header: "Balance",
        cell: ({ row }) => formatCents(row.original.remainingCents),
      },
      {
        id: "paidIn",
        accessorFn: (b) =>
          [...b.paymentMethods, ...b.pendingPaymentMethods].join(" "),
        header: "Paid in",
        cell: ({ row }) => (
          <MethodBadges
            paid={row.original.paymentMethods}
            pending={row.original.pendingPaymentMethods}
          />
        ),
      },
      {
        accessorKey: "closedAt",
        header: "Closed",
        cell: ({ row }) =>
          row.original.closedAt ? (
            <span className="text-muted-foreground">
              {formatDateTime(row.original.closedAt)}
            </span>
          ) : (
            "—"
          ),
      },
      {
        accessorKey: "_creationTime",
        header: "Opened",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        id: "payState",
        accessorFn: (b) => PAY_STATE_LABEL[payState(b)],
        header: "Payment",
        cell: ({ row }) => {
          const s = payState(row.original)
          return (
            <Badge
              variant="outline"
              className={`text-[10px] font-black uppercase ${PAY_STATE_BADGE[s]}`}
            >
              {PAY_STATE_LABEL[s]}
            </Badge>
          )
        },
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const b = row.original
          const canPay = b.status === "open" && b.remainingCents > 0
          const canApprove = b.status === "open" && b.pendingCents > 0
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="flex size-8 text-muted-foreground data-[state=open]:bg-muted"
                  size="icon"
                >
                  <IconDotsVertical />
                  <span className="sr-only">Open menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={() => setDetailsId(b._id)}>
                  <IconEye /> View details
                </DropdownMenuItem>
                {canApprove || canPay ? <DropdownMenuSeparator /> : null}
                {canApprove ? (
                  <DropdownMenuItem onClick={() => setApproveTarget(b)}>
                    <IconCheck /> Approve payments
                  </DropdownMenuItem>
                ) : null}
                {canPay ? (
                  <DropdownMenuItem onClick={() => setSettleTarget(b)}>
                    <IconReceipt /> Settle bill
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        },
      },
    ],
    [],
  )

  const detailsTotals = details
    ? details.orders
        .filter((o) => o.status !== "cancelled")
        .reduce(
          (acc, o) => ({
            total: acc.total + o.totalCents,
            paid: acc.paid + o.paidCents,
            pending: acc.pending + o.pendingCents,
            returned: acc.returned + (o.returnedCents ?? 0),
          }),
          { total: 0, paid: 0, pending: 0, returned: 0 },
        )
    : null

  // Every tender across the bill's orders, oldest first — the Payments tab.
  const billPayments = React.useMemo(
    () =>
      (details?.orders ?? [])
        .flatMap((o) =>
          o.payments.map((p) => ({ ...p, orderNumber: o.orderNumber })),
        )
        .sort((a, b) => a._creationTime - b._creationTime),
    [details],
  )
  // The event that resolved the bill — powers "resolved by … at …".
  const closedEvent = React.useMemo(
    () =>
      [...(details?.events ?? [])]
        .reverse()
        .find((e) => e.type === "bill_closed"),
    [details],
  )

  if (profile === undefined || bills === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)) {
    return (
      <p className="p-6 text-muted-foreground">
        Bills require admin or supervisor access.
      </p>
    )
  }

  const hasAdvancedFilters =
    fWaiter !== "all" ||
    fCounter !== "all" ||
    fTable !== "all" ||
    fSection !== "all" ||
    hasDateHourFilter(dateHour) ||
    fTimeField !== "opened"
  const clearAdvanced = () => {
    setFWaiter("all")
    setFCounter("all")
    setFTable("all")
    setFSection("all")
    setDateHour(DEFAULT_DATE_HOUR)
    setFTimeField("opened")
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(b) => b._id}
        selectable
        defaultHiddenColumns={[
          "type",
          "customerName",
          "orderCount",
          "paidCents",
          "pendingCents",
          "closedAt",
          "_creationTime",
        ]}
        topFilters={
          <>
            <Select
              value={fTimeField}
              onValueChange={(v) => setFTimeField(v as "opened" | "resolved")}
            >
              <SelectTrigger size="sm" className="h-8 w-32 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="opened">Opened</SelectItem>
                <SelectItem value="resolved">Resolved</SelectItem>
              </SelectContent>
            </Select>
            <DateHourControls
              value={dateHour}
              onChange={(patch) =>
                setDateHour((prev) => ({ ...prev, ...patch }))
              }
              variant="light"
            />
            {hasAdvancedFilters ? (
              <Button
                variant="ghost"
                size="sm"
                className="h-8 text-xs font-bold text-muted-foreground"
                onClick={clearAdvanced}
              >
                Clear
              </Button>
            ) : null}
            <span className="ml-auto text-xs font-bold text-muted-foreground">
              {filtered.length} bill{filtered.length === 1 ? "" : "s"}
            </span>
          </>
        }
        filters={[
          {
            id: "waiter",
            label: "Waiter",
            value: fWaiter,
            onChange: setFWaiter,
            options: [
              { value: "all", label: "All waiters" },
              ...waiters.map((s) => ({
                value: s._id,
                label: s.displayName,
              })),
            ],
          },
          {
            id: "counter",
            label: "Counter",
            value: fCounter,
            onChange: setFCounter,
            options: [
              { value: "all", label: "All counters" },
              ...counters.map((s) => ({
                value: s._id,
                label: s.displayName,
              })),
            ],
          },
          {
            id: "table",
            label: "Table",
            value: fTable,
            onChange: setFTable,
            options: [
              { value: "all", label: "All tables" },
              ...(floorTables ?? []).map((t) => ({
                value: t._id,
                label: `${t.tableNumber} — ${t.section}`,
              })),
            ],
          },
          {
            id: "section",
            label: "Section",
            value: fSection,
            onChange: setFSection,
            options: [
              { value: "all", label: "All sections" },
              ...(sections ?? [])
                .filter((s) => s.isActive)
                .map((s) => ({ value: s.name, label: s.name })),
            ],
          },
          {
            id: "status",
            label: "Status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "all", label: "All bills" },
              { value: "open", label: "Open" },
              { value: "closed", label: "Closed" },
            ],
          },
          {
            id: "payState",
            label: "Payment",
            value: payFilter,
            onChange: setPayFilter,
            options: [
              { value: "all", label: "All payments" },
              { value: "resolved", label: "Resolved" },
              { value: "awaiting", label: "Awaiting approval" },
              { value: "partial", label: "Partially paid" },
              { value: "unpaid", label: "Unpaid" },
            ],
          },
          {
            id: "paidIn",
            label: "Paid in",
            value: paidInFilter,
            onChange: setPaidInFilter,
            options: [
              { value: "all", label: "All methods" },
              { value: "cash", label: "Cash" },
              { value: "card", label: "Card" },
              { value: "mobile", label: "M-Pesa" },
              { value: "other", label: "Other" },
              { value: "pending", label: "Pending approval" },
              { value: "unpaid", label: "Unpaid" },
            ],
          },
        ]}
        emptyMessage="No bills yet — bills are created when orders are opened on the POS."
      />

      {/* Bill details */}
      <Dialog
        open={detailsId !== null}
        onOpenChange={(open) => !open && setDetailsId(null)}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{details?.bill.billNumber ?? "Bill"}</DialogTitle>
            <DialogDescription>
              {details?.bill.type.replace("_", " ")}
              {details?.bill.tableNumber
                ? ` · Table ${details.bill.tableNumber}${details.bill.section ? ` (${details.bill.section})` : ""}`
                : ""}
              {details?.bill.customerName
                ? ` · ${details.bill.customerName}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {details === undefined ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : details === null ? (
            <p className="text-sm text-muted-foreground">Not found.</p>
          ) : (
            <div className="flex flex-col gap-4 text-sm">
              {/* Status + identity */}
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={details.bill.status === "open" ? "secondary" : "outline"}
                >
                  {details.bill.status}
                </Badge>
                <Badge variant="outline" className="uppercase">
                  {details.bill.type.replace("_", " ")}
                </Badge>
                {details.bill.tableNumber ? (
                  <Badge variant="secondary">
                    Table {details.bill.tableNumber}
                    {details.bill.section ? ` · ${details.bill.section}` : ""}
                  </Badge>
                ) : null}
                {details.bill.customerName ? (
                  <Badge variant="secondary">{details.bill.customerName}</Badge>
                ) : null}
              </div>

              {/* Lifecycle grid — opened → closed, staff, counts */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-muted/20 p-3 text-xs sm:grid-cols-3">
                <div>
                  <p className="font-black uppercase tracking-wider text-muted-foreground">
                    Opened
                  </p>
                  <p className="font-bold">
                    {formatDateTime(details.bill._creationTime)}
                  </p>
                </div>
                <div>
                  <p className="font-black uppercase tracking-wider text-muted-foreground">
                    Opened by
                  </p>
                  <p className="font-bold">
                    {details.bill.waiterName}
                    {details.bill.openedByRole
                      ? ` (${details.bill.openedByRole})`
                      : ""}
                  </p>
                </div>
                <div>
                  <p className="font-black uppercase tracking-wider text-muted-foreground">
                    Orders
                  </p>
                  <p className="font-bold">{details.orders.length}</p>
                </div>
                <div>
                  <p className="font-black uppercase tracking-wider text-muted-foreground">
                    Closed
                  </p>
                  <p className="font-bold">
                    {details.bill.closedAt
                      ? formatDateTime(details.bill.closedAt)
                      : "—"}
                  </p>
                </div>
                <div>
                  <p className="font-black uppercase tracking-wider text-muted-foreground">
                    Returns
                  </p>
                  <p className="font-bold">
                    {(details.returns ?? []).filter((r) => r.status === "confirmed")
                      .length}
                  </p>
                </div>
              </div>
              {details.bill.customerNote ? (
                <p className="rounded-lg border border-dashed px-3 py-2 text-xs italic text-muted-foreground">
                  {details.bill.customerNote}
                </p>
              ) : null}

              <Tabs defaultValue="bill" className="w-full gap-3">
                <TabsList className="w-full">
                  <TabsTrigger value="bill" className="flex-1">
                    Bill &amp; orders
                  </TabsTrigger>
                  <TabsTrigger value="history" className="flex-1">
                    History
                    {(details.events ?? []).length > 0
                      ? ` (${details.events?.length})`
                      : ""}
                  </TabsTrigger>
                  <TabsTrigger value="payments" className="flex-1">
                    Payments
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="bill" className="mt-3 flex flex-col gap-3">
              {/* Lifecycle: every return request raised on this bill */}
              {(details.returns ?? []).length > 0 ? (
                <div className="flex flex-col gap-2 rounded-md border border-rose-200 bg-rose-50/50 p-3">
                  <p className="text-xs font-black uppercase tracking-wider text-rose-700">
                    Returns ({details.returns?.length})
                  </p>
                  {(details.returns ?? []).map((r) => (
                    <div
                      key={r._id}
                      className="flex flex-wrap items-center justify-between gap-2 border-t border-rose-100 pt-2 text-xs first:border-t-0 first:pt-0"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{r.orderNumber}</span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[10px] uppercase",
                            r.status === "confirmed" &&
                              "border-emerald-500/40 text-emerald-700",
                            r.status === "pending" &&
                              "border-amber-500/40 text-amber-700",
                            r.status === "rejected" &&
                              "border-rose-500/40 text-rose-700",
                          )}
                        >
                          {r.status}
                        </Badge>
                        <span className="text-muted-foreground">
                          {r.itemCount} item{r.itemCount === 1 ? "" : "s"} ·{" "}
                          {formatCents(r.returnCents)}
                        </span>
                        {r.reason ? (
                          <span className="text-muted-foreground italic">
                            “{r.reason}”
                          </span>
                        ) : null}
                      </div>
                      <span className="text-muted-foreground">
                        {r.requestedByName} · {formatDateTime(r._creationTime)}
                        {r.decidedByName
                          ? ` → ${r.decidedByName}${r.decidedAt ? ` ${formatDateTime(r.decidedAt)}` : ""}`
                          : ""}
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="flex flex-col gap-3">
                {details.orders.map((o) => (
                  <div key={o._id} className="rounded-md border">
                    {/* Order header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted px-3 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{o.orderNumber}</span>
                        <Badge variant="outline" className="text-[10px] uppercase">
                          {o.status}
                        </Badge>
                        <Badge variant="outline" className="text-[10px] uppercase">
                          {o.type.replace("_", " ")}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {o.waiterName} · {formatDateTime(o._creationTime)}
                        </span>
                        {o.sale ? (
                          <Badge variant="secondary" className="text-[10px]">
                            {o.sale.saleNumber} · {o.sale.paymentStatus}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        {o.returnedCents ? (
                          <span className="font-semibold text-rose-700">
                            Returned {formatCents(o.returnedCents)}
                          </span>
                        ) : null}
                        <span className="font-semibold">
                          {formatCents(o.totalCents)}
                        </span>
                      </div>
                    </div>

                    {/* Order meta line — counter, sale time, payment state */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-1.5 text-[11px] text-muted-foreground">
                      {o.sale ? (
                        <span>
                          Counter: <span className="font-semibold text-foreground">{o.sale.counterName}</span>
                          {" · "}sold {formatDateTime(o.sale._creationTime)}
                        </span>
                      ) : null}
                      <span>
                        Paid <span className="font-semibold text-emerald-700">{formatCents(o.paidCents)}</span>
                        {o.pendingCents > 0 ? (
                          <>
                            {" · "}Pending{" "}
                            <span className="font-semibold text-amber-700">
                              {formatCents(o.pendingCents)}
                            </span>
                          </>
                        ) : null}
                        {" · "}Due{" "}
                        <span className="font-semibold">{formatCents(o.remainingCents)}</span>
                      </span>
                    </div>

                    {/* Items */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-muted/50">
                          <tr>
                            <th className="px-3 py-1.5 text-left font-bold">Item</th>
                            <th className="px-3 py-1.5 text-right font-bold">Qty</th>
                            <th className="px-3 py-1.5 text-right font-bold">Price</th>
                            <th className="px-3 py-1.5 text-right font-bold">Total</th>
                            <th className="px-3 py-1.5 text-left font-bold">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {o.items.map((i) => (
                            <tr key={i._id} className="border-t">
                              <td className="px-3 py-1.5">
                                {i.productName}
                                {i.note ? (
                                  <span className="ml-1 text-muted-foreground">
                                    ({i.note})
                                  </span>
                                ) : null}
                                {(i.returnedQty ?? 0) > 0 ? (
                                  <Badge
                                    variant="outline"
                                    className="ml-2 border-rose-500/40 text-[9px] font-black uppercase text-rose-600"
                                  >
                                    {i.returnedQty} returned
                                  </Badge>
                                ) : null}
                              </td>
                              <td className="px-3 py-1.5 text-right">
                                {i.quantity}
                                {i.soldAsShots === true ? " serves" : ""}
                              </td>
                              <td className="px-3 py-1.5 text-right">
                                {formatCents(i.unitPriceCents)}
                                {i.soldAsShots === true ? "/serve" : ""}
                              </td>
                              <td className="px-3 py-1.5 text-right font-medium">
                                {formatCents(i.unitPriceCents * i.quantity)}
                              </td>
                              <td className="px-3 py-1.5">
                                <Badge variant="outline" className="text-[10px]">
                                  {i.status}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                  </div>
                ))}
              </div>
                </TabsContent>

                <TabsContent value="history" className="mt-3">
              {/* Activity — the bill's full audit trail, creation → close */}
              {(details.events ?? []).length > 0 ? (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                    Activity ({details.events?.length})
                  </p>
                  <div className="rounded-md border">
                    <ol className="flex flex-col p-3">
                      {(details.events ?? []).map((e, i, arr) => {
                        const meta = EVENT_META[e.type] ?? EVENT_FALLBACK
                        const Icon = meta.icon
                        const last = i === arr.length - 1
                        return (
                          <li key={e._id} className="flex gap-3">
                            <div className="flex flex-col items-center">
                              <span
                                className={cn(
                                  "z-10 flex size-6 shrink-0 items-center justify-center rounded-full border",
                                  meta.chip,
                                )}
                              >
                                <Icon className="size-3.5" />
                              </span>
                              {!last ? (
                                <span className="w-px flex-1 bg-border" />
                              ) : null}
                            </div>
                            <div className={cn("min-w-0 flex-1", !last && "pb-3")}>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                                  {meta.label}
                                </span>
                                <span className="text-[10px] text-muted-foreground">
                                  {formatDateTime(e.at)}
                                </span>
                                {e.orderNumber ? (
                                  <Badge variant="secondary" className="px-1.5 py-0 text-[9px] font-mono">
                                    {e.orderNumber}
                                  </Badge>
                                ) : null}
                              </div>
                              <p className="text-xs font-medium">{e.summary}</p>
                              <p className="text-[10px] text-muted-foreground">
                                {e.actorName}
                                {e.actorRole ? ` · ${e.actorRole}` : ""}
                              </p>
                            </div>
                          </li>
                        )
                      })}
                    </ol>
                  </div>
                </div>
              ) : null}

                </TabsContent>

                <TabsContent value="payments" className="mt-3 flex flex-col gap-4">
                  {/* Resolution state — who closed it and when */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
                    <Badge
                      variant={details.bill.status === "open" ? "secondary" : "outline"}
                    >
                      {details.bill.status}
                    </Badge>
                    <span className="text-muted-foreground">
                      Opened {formatDateTime(details.bill._creationTime)}
                    </span>
                    {details.bill.closedAt ? (
                      <span className="font-semibold text-emerald-700">
                        Resolved {formatDateTime(details.bill.closedAt)}
                        {closedEvent ? ` by ${closedEvent.actorName}` : ""}
                      </span>
                    ) : (
                      <span className="font-semibold text-amber-700">
                        Awaiting resolution
                      </span>
                    )}
                  </div>

                  {detailsTotals ? (
                <div className="flex flex-col gap-1 rounded-lg border bg-muted/20 px-3 py-2 text-sm">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Bill total</span>
                    <span>{formatCents(detailsTotals.total)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700">
                    <span>Paid</span>
                    <span className="font-semibold">
                      {formatCents(detailsTotals.paid)}
                    </span>
                  </div>
                  {detailsTotals.pending > 0 ? (
                    <div className="flex justify-between text-amber-700">
                      <span>Pending approval</span>
                      <span className="font-semibold">
                        {formatCents(detailsTotals.pending)}
                      </span>
                    </div>
                  ) : null}
                  {detailsTotals.returned > 0 ? (
                    <div className="flex justify-between text-rose-700">
                      <span>Returned</span>
                      <span className="font-semibold">
                        −{formatCents(detailsTotals.returned)}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex justify-between border-t pt-1 font-semibold">
                    <span>Balance due</span>
                    <span>
                      {formatCents(
                        Math.max(
                          0,
                          detailsTotals.total -
                            detailsTotals.paid -
                            detailsTotals.pending,
                        ),
                      )}
                    </span>
                  </div>
                </div>
              ) : null}

                  {/* Every tender on the bill — method, amount, who, when */}
                  <div className="flex flex-col gap-2">
                    <p className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                      Payments ({billPayments.length})
                    </p>
                    {billPayments.length === 0 ? (
                      <p className="rounded-md border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                        No payments recorded yet.
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-md border">
                        <table className="w-full text-xs">
                          <thead className="bg-muted/50">
                            <tr>
                              <th className="px-3 py-2 text-left font-bold">Time</th>
                              <th className="px-3 py-2 text-left font-bold">Order</th>
                              <th className="px-3 py-2 text-left font-bold">Method</th>
                              <th className="px-3 py-2 text-right font-bold">Amount</th>
                              <th className="px-3 py-2 text-left font-bold">Status</th>
                              <th className="px-3 py-2 text-left font-bold">Received by</th>
                              <th className="px-3 py-2 text-left font-bold">Confirmed</th>
                              <th className="px-3 py-2 text-left font-bold">Details</th>
                            </tr>
                          </thead>
                          <tbody>
                            {billPayments.map((p) => (
                              <tr key={p._id} className="border-t align-top">
                                <td className="px-3 py-2 whitespace-nowrap">
                                  {formatDateTime(p._creationTime)}
                                </td>
                                <td className="px-3 py-2 font-mono text-[10px]">
                                  {p.orderNumber}
                                </td>
                                <td className="px-3 py-2">
                                  <Badge
                                    variant="outline"
                                    className={`text-[10px] font-black uppercase ${METHOD_BADGE[p.method] ?? ""}`}
                                  >
                                    {methodLabel(p.method)}
                                  </Badge>
                                </td>
                                <td
                                  className={`px-3 py-2 text-right font-bold tabular-nums ${p.amountCents < 0 ? "text-rose-600" : ""}`}
                                >
                                  {formatCents(p.amountCents)}
                                </td>
                                <td className="px-3 py-2">
                                  <Badge
                                    variant="outline"
                                    className={cn(
                                      "text-[10px] uppercase",
                                      p.status === "completed" &&
                                        "border-emerald-500/40 text-emerald-700",
                                      p.status === "pending" &&
                                        "border-amber-500/40 text-amber-700",
                                      p.status === "refunded" &&
                                        "border-rose-500/40 text-rose-700",
                                    )}
                                  >
                                    {p.status}
                                  </Badge>
                                </td>
                                <td className="px-3 py-2">{p.receivedByName}</td>
                                <td className="px-3 py-2">
                                  {p.confirmedByName ? (
                                    <span>
                                      {p.confirmedByName}
                                      {p.confirmedAt
                                        ? ` · ${formatDateTime(p.confirmedAt)}`
                                        : ""}
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex flex-col gap-0.5">
                                    {p.payerName ? (
                                      <span className="font-semibold">
                                        {p.payerName}
                                      </span>
                                    ) : null}
                                    {p.referenceCode ? (
                                      <span className="font-mono text-[10px]">
                                        {p.referenceCode}
                                      </span>
                                    ) : null}
                                    {p.transactionAt ? (
                                      <span className="text-[10px] text-muted-foreground">
                                        txn {p.transactionAt}
                                      </span>
                                    ) : null}
                                    {p.note ? (
                                      <span className="text-[10px] italic text-muted-foreground">
                                        {p.note}
                                      </span>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </TabsContent>
              </Tabs>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Approve pending payments */}
      <Dialog
        open={approveTarget !== null}
        onOpenChange={(open) => !open && setApproveTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Approve payments — {approveTarget?.billNumber}</DialogTitle>
            <DialogDescription>
              Confirm the pending payments on this bill. Confirmed payments
              count toward the total, close paid orders and issue receipts.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setApproveTarget(null)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button onClick={() => void approvePayments()} disabled={pending}>
              {pending ? "Approving…" : "Approve payments"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BillSettleDialog
        bill={settleTarget}
        pendingCents={settleTarget?.pendingCents ?? 0}
        canSettleDirectly
        open={settleTarget !== null}
        onOpenChange={(o) => {
          if (!o) setSettleTarget(null)
        }}
      />
    </div>
  )
}
