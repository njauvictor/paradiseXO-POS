import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconEye, IconBan, IconDotsVertical, IconPlus, IconTrash } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable  } from "#/components/admin/EntityTable"
import type {EntityColumnDef} from "#/components/admin/EntityTable";
import {
  DateHourControls,
  DEFAULT_DATE_HOUR,
  dateHourBounds,
  hasDateHourFilter,
  matchesDateHour,
} from "#/components/pos/DateHourFilter"
import type { DateHourValue } from "#/components/pos/DateHourFilter"
import { formatCents, formatDateTime } from "#/lib/format"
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
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/orders")({
  loader: () =>
    prefetchQueries([
      () => { const b = dateHourBounds(DEFAULT_DATE_HOUR); return convex.query(api.orders.listOrders, { limit: hasDateHourFilter(DEFAULT_DATE_HOUR) ? 1000 : 300, createdAfter: b.after, createdBefore: b.before }) },
      () => convex.query(api.staff.listAccounts, {}),
      () => convex.query(api.tables.listTables, {}),
      () => convex.query(api.sections.listSections, {}),
      () => convex.query(api.catalog.listProducts, { includeInactive: false }),
    ]),
  component: RouteComponent,
})

type Order = {
  _id: Id<"orders">
  orderNumber: string
  status: "open" | "sent" | "dispatched" | "closed" | "cancelled"
  type: string
  tableNumber?: string
  tableId?: Id<"tables">
  section?: string
  customerName?: string
  notes?: string
  subtotalCents: number
  discountCents?: number
  totalCents: number
  returnedCents?: number
  billId?: Id<"bills">
  billNumber?: string
  openedByStaffId: Id<"staffAccounts">
  waiterName: string
  counterStaffId?: Id<"staffAccounts">
  counterName?: string
  saleId?: Id<"sales">
  paymentMethods?: string[]
  pendingPaymentMethods?: string[]
  _creationTime: number
}

type OrderDetails = {
  order: Order
  items: {
    _id: Id<"orderItems">
    productId: Id<"products">
    productName: string
    unitPriceCents: number
    quantity: number
    returnedQty?: number
    soldAsShots?: boolean
    shotsPerUnit?: number
    note?: string
    status: string
  }[]
  saleId?: Id<"sales">
  sale?: {
    _id: Id<"sales">
    saleNumber: string
    status: "completed" | "voided" | "refunded"
    paymentStatus: "unpaid" | "partially_paid" | "paid"
    totalCents: number
    returnedCents?: number
    waiterName: string
    counterName: string
    _creationTime: number
  }
  payments: {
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
    _creationTime: number
  }[]
}

type Product = {
  _id: Id<"products">
  name: string
  size?: string
  priceCents: number
  shotsPerUnit?: number
  shotPriceCents?: number
  isActive: boolean
}

type FloorTable = {
  _id: Id<"tables">
  tableNumber: string
  name?: string
  section: string
  status: string
  customerName?: string
}

type StaffAccount = {
  _id: Id<"staffAccounts">
  username: string
  displayName: string
  role: string
  status: string
}

type OrderLine = { productId: string; quantity: string; soldAsShots: boolean }

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  open: "secondary",
  sent: "default",
  dispatched: "default",
  closed: "outline",
  cancelled: "destructive",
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

function methodLabel(method: string): string {
  return METHOD_LABEL[method] ?? method
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const [statusFilter, setStatusFilter] = React.useState("all")
  const [paidInFilter, setPaidInFilter] = React.useState("all")
  // Advanced filters: staff, floor location, date and hour-of-day.
  const [fWaiter, setFWaiter] = React.useState("all")
  const [fCounter, setFCounter] = React.useState("all")
  const [fTable, setFTable] = React.useState("all")
  const [fSection, setFSection] = React.useState("all")
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  const [detailsId, setDetailsId] = React.useState<Id<"orders"> | null>(null)
  const [cancelTarget, setCancelTarget] = React.useState<Order | null>(null)
  const [reason, setReason] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [orderDialogOpen, setOrderDialogOpen] = React.useState(false)

  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)
  // Epoch bounds for the picked From/To range — sent to the server so the
  // query itself only returns orders in that window.
  const dayBounds = React.useMemo(() => {
    const b = dateHourBounds(dateHour)
    return { createdAfter: b.after, createdBefore: b.before }
  }, [dateHour])
  const orders = useQuery(
    api.orders.listOrders,
    canManage
      ? { limit: hasDateHourFilter(dateHour) ? 1000 : 300, ...dayBounds }
      : "skip",
  ) as Order[] | undefined
  const staffAccounts = useQuery(
    api.staff.listAccounts,
    canManage ? {} : "skip",
  ) as StaffAccount[] | undefined
  const details = useQuery(
    api.orders.orderDetails,
    detailsId !== null && canManage ? { orderId: detailsId } : "skip",
  ) as OrderDetails | null | undefined
  const tables = useQuery(
    api.tables.listTables,
    canManage ? {} : "skip",
  ) as FloorTable[] | undefined
  const sections = useQuery(
    api.sections.listSections,
    canManage ? {} : "skip",
  )
  const products = useQuery(
    api.catalog.listProducts,
    canManage ? { includeInactive: false } : "skip",
  ) as Product[] | undefined
  const cancelOrder = useMutation(api.orders.cancelOrder)
  const createOrder = useMutation(api.orders.createOrder)
  const addOrderItem = useMutation(api.orders.addOrderItem)
  const sendToCounter = useMutation(api.orders.sendToCounter)

  // Order form state.
  const [orderMode, setOrderMode] = React.useState<"new" | "existing">("new")
  const [existingOrderId, setExistingOrderId] = React.useState("")
  const [orderType, setOrderType] = React.useState("dine_in")
  const [orderTableId, setOrderTableId] = React.useState("")
  const [orderTableNumber, setOrderTableNumber] = React.useState("")
  const [orderSection, setOrderSection] = React.useState("")
  const [orderCustomer, setOrderCustomer] = React.useState("")
  const [orderNote, setOrderNote] = React.useState("")
  const [orderLines, setOrderLines] = React.useState<OrderLine[]>([
    { productId: "", quantity: "", soldAsShots: false },
  ])
  const [orderError, setOrderError] = React.useState<string | null>(null)

  const openOrders = (orders ?? []).filter((o) => o.status === "open")
  const selectedTable = (tables ?? []).find((t) => t._id === orderTableId)

  const setLine = (i: number, patch: Partial<OrderLine>) =>
    setOrderLines((prev) =>
      prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)),
    )
  const productById = (id: string) =>
    (products ?? []).find((p) => p._id === id)

  const submitOrder = async () => {
    setOrderError(null)
    setPending(true)
    try {
      const items = orderLines.filter((l) => l.productId !== "")
      if (items.length === 0) {
        setOrderError("Add at least one product")
        return
      }
      for (const line of items) {
        const qty = Number(line.quantity)
        if (!Number.isInteger(qty) || qty < 1) {
          setOrderError("Every item needs a positive whole quantity")
          return
        }
      }
      let orderId: Id<"orders">
      if (orderMode === "new") {
        orderId = await createOrder({
          type: orderType as "dine_in" | "takeaway" | "delivery",
          tableId:
            orderTableId === ""
              ? undefined
              : (orderTableId as Id<"tables">),
          tableNumber:
            orderTableId === "" ? orderTableNumber.trim() || undefined : undefined,
          section:
            orderTableId === "" ? orderSection.trim() || undefined : undefined,
          customerName: orderCustomer.trim() || undefined,
          notes: orderNote.trim() || undefined,
        })
      } else {
        if (existingOrderId === "") {
          setOrderError("Choose an order to add items to")
          return
        }
        orderId = existingOrderId as Id<"orders">
      }
      for (const line of items) {
        const product = productById(line.productId)
        const asShots =
          line.soldAsShots &&
          product !== undefined &&
          product.shotsPerUnit !== undefined &&
          product.shotPriceCents !== undefined
        await addOrderItem({
          orderId,
          productId: line.productId as Id<"products">,
          quantity: Number(line.quantity),
          soldAsShots: asShots || undefined,
        })
      }
      await sendToCounter({ orderId })
      toast.success("Order sent to counter")
      setOrderDialogOpen(false)
      setOrderLines([{ productId: "", quantity: "", soldAsShots: false }])
      setOrderCustomer("")
      setOrderNote("")
      setExistingOrderId("")
    } catch (cause) {
      const msg = errorText(cause)
      setOrderError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const resetOrderForm = () => {
    setOrderMode("new")
    setOrderType("dine_in")
    setOrderTableId("")
    setOrderTableNumber("")
    setOrderSection("")
    setOrderCustomer("")
    setOrderNote("")
    setOrderLines([{ productId: "", quantity: "", soldAsShots: false }])
    setOrderError(null)
  }

  const filtered = (orders ?? []).filter((o) => {
    if (statusFilter !== "all" && o.status !== statusFilter) return false
    if (fWaiter !== "all" && o.openedByStaffId !== fWaiter) return false
    if (fCounter !== "all" && o.counterStaffId !== fCounter) return false
    if (fTable !== "all" && o.tableId !== fTable) return false
    if (fSection !== "all" && o.section !== fSection) return false
    if (hasDateHourFilter(dateHour) && !matchesDateHour(o._creationTime, dateHour)) {
      return false
    }
    const paidIn = o.paymentMethods ?? []
    const pendingIn = o.pendingPaymentMethods ?? []
    if (paidInFilter === "unpaid") {
      return paidIn.length === 0
    }
    if (paidInFilter !== "all" && !paidIn.includes(paidInFilter)) {
      return false
    }
    if (paidInFilter === "pending" && pendingIn.length === 0) {
      return false
    }
    return true
  })

  const waiters = (staffAccounts ?? []).filter((s) => s.role === "waiter")
  const counters = (staffAccounts ?? []).filter((s) => s.role !== "waiter")

  const confirmCancel = async () => {
    if (cancelTarget === null) return
    setPending(true)
    try {
      await cancelOrder({
        orderId: cancelTarget._id,
        reason: reason.trim() || undefined,
      })
      toast.success(`${cancelTarget.orderNumber} cancelled`)
      setCancelTarget(null)
      setReason("")
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Order>[]>(
    () => [
      { accessorKey: "orderNumber", header: "Order #" },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={STATUS_VARIANT[row.original.status]}>
            {row.original.status}
          </Badge>
        ),
      },
      {
        id: "table",
        accessorFn: (o) => `${o.tableNumber ?? ""} ${o.section ?? ""}`.trim(),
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
        accessorKey: "waiterName",
        header: "Waiter",
      },
      {
        accessorKey: "counterName",
        header: "Counter",
        cell: ({ row }) => row.original.counterName ?? "—",
      },
      {
        accessorKey: "customerName",
        header: "Customer",
        cell: ({ row }) => row.original.customerName ?? "—",
      },
      {
        accessorKey: "totalCents",
        header: "Total",
        cell: ({ row }) => formatCents(row.original.totalCents),
      },
      {
        id: "paidIn",
        accessorFn: (o) =>
          [...(o.paymentMethods ?? []), ...(o.pendingPaymentMethods ?? [])]
            .flatMap((m) => [m, methodLabel(m)])
            .join(" "),
        header: "Paid in",
        cell: ({ row }) => {
          const paid = row.original.paymentMethods ?? []
          const pending = row.original.pendingPaymentMethods ?? []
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
        },
      },
      {
        accessorKey: "_creationTime",
        header: "Date",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const o = row.original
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
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onClick={() => setDetailsId(o._id)}>
                  <IconEye /> View details
                </DropdownMenuItem>
                {["open", "sent"].includes(o.status) ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => {
                        setReason("")
                        setCancelTarget(o)
                      }}
                    >
                      <IconBan /> Cancel order
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        },
      },
    ],
    [],
  )

  if (profile === undefined || orders === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)) {
    return <p className="p-6 text-muted-foreground">Orders require admin or supervisor access.</p>
  }

  const hasAdvancedFilters =
    fWaiter !== "all" ||
    fCounter !== "all" ||
    fTable !== "all" ||
    fSection !== "all" ||
    hasDateHourFilter(dateHour)
  const clearAdvanced = () => {
    setFWaiter("all")
    setFCounter("all")
    setFTable("all")
    setFSection("all")
    setDateHour(DEFAULT_DATE_HOUR)
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(o) => o._id}
        selectable
        defaultHiddenColumns={[
          "counterName",
          "customerName",
          "paidIn",
          "_creationTime",
        ]}
        toolbar={
          <Button
            size="sm"
            onClick={() => {
              resetOrderForm()
              setOrderDialogOpen(true)
            }}
          >
            <IconPlus /> New order
          </Button>
        }
        topFilters={
          <>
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
              {filtered.length} order{filtered.length === 1 ? "" : "s"}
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
              ...(tables ?? []).map((t) => ({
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
              { value: "all", label: "All statuses" },
              { value: "open", label: "Open" },
              { value: "sent", label: "Sent" },
              { value: "dispatched", label: "Dispatched" },
              { value: "closed", label: "Closed" },
              { value: "cancelled", label: "Cancelled" },
            ],
          },
          {
            id: "paidIn",
            label: "Paid in",
            value: paidInFilter,
            onChange: setPaidInFilter,
            options: [
              { value: "all", label: "All payments" },
              { value: "cash", label: "Cash" },
              { value: "card", label: "Card" },
              { value: "mobile", label: "M-Pesa" },
              { value: "other", label: "Other" },
              { value: "pending", label: "Pending approval" },
              { value: "unpaid", label: "Unpaid" },
            ],
          },
        ]}
        emptyMessage="No orders yet — waiters create orders on the POS."
      />

      {/* Details */}
      <Dialog open={detailsId !== null} onOpenChange={(open) => !open && setDetailsId(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{details?.order.orderNumber ?? "Order"}</DialogTitle>
            <DialogDescription>
              {details?.order.type.replace("_", " ")}
              {details?.order.tableNumber ? ` · Table ${details.order.tableNumber}` : ""}
              {details?.order.customerName ? ` · ${details.order.customerName}` : ""}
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
                <Badge variant={STATUS_VARIANT[details.order.status]}>
                  {details.order.status}
                </Badge>
                <Badge variant="outline" className="uppercase">
                  {details.order.type.replace("_", " ")}
                </Badge>
                {details.order.billNumber ? (
                  <Badge variant="secondary" className="font-mono">
                    {details.order.billNumber}
                  </Badge>
                ) : null}
                {details.order.tableNumber ? (
                  <Badge variant="secondary">
                    Table {details.order.tableNumber}
                    {details.order.section ? ` · ${details.order.section}` : ""}
                  </Badge>
                ) : null}
                {details.order.customerName ? (
                  <Badge variant="secondary">{details.order.customerName}</Badge>
                ) : null}
              </div>

              {/* Full detail grid — every timestamp and staff member */}
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-muted/20 p-3 text-xs sm:grid-cols-3">
                <div>
                  <p className="font-black uppercase tracking-wider text-muted-foreground">
                    Created
                  </p>
                  <p className="font-bold">
                    {formatDateTime(details.order._creationTime)}
                  </p>
                </div>
                <div>
                  <p className="font-black uppercase tracking-wider text-muted-foreground">
                    Waiter
                  </p>
                  <p className="font-bold">{details.order.waiterName}</p>
                </div>
                {details.sale ? (
                  <>
                    <div>
                      <p className="font-black uppercase tracking-wider text-muted-foreground">
                        Sale
                      </p>
                      <p className="font-bold">
                        {details.sale.saleNumber} · {details.sale.status} ·{" "}
                        {details.sale.paymentStatus.replace("_", " ")}
                      </p>
                    </div>
                    <div>
                      <p className="font-black uppercase tracking-wider text-muted-foreground">
                        Sold at
                      </p>
                      <p className="font-bold">
                        {formatDateTime(details.sale._creationTime)}
                      </p>
                    </div>
                    <div>
                      <p className="font-black uppercase tracking-wider text-muted-foreground">
                        Counter
                      </p>
                      <p className="font-bold">{details.sale.counterName}</p>
                    </div>
                    <div>
                      <p className="font-black uppercase tracking-wider text-muted-foreground">
                        Sale waiter
                      </p>
                      <p className="font-bold">{details.sale.waiterName}</p>
                    </div>
                  </>
                ) : null}
              </div>
              {details.order.returnedCents ? (
                <p className="text-xs font-bold text-rose-600">
                  Returned: {formatCents(details.order.returnedCents)}
                </p>
              ) : null}
              {details.order.notes ? (
                <p className="rounded-lg border border-dashed px-3 py-2 text-xs italic text-muted-foreground">
                  {details.order.notes}
                </p>
              ) : null}

              {/* Items */}
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="px-3 py-2 text-left">Item</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Price</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2 text-left">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.items.map((i) => (
                      <tr key={i._id} className="border-t">
                        <td className="px-3 py-2">
                          {i.productName}
                          {i.note ? (
                            <span className="ml-1 text-xs text-muted-foreground">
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
                        <td className="px-3 py-2 text-right">
                          {i.quantity}
                          {i.soldAsShots === true ? " serves" : ""}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatCents(i.unitPriceCents)}
                          {i.soldAsShots === true ? "/serve" : ""}
                        </td>
                        <td className="px-3 py-2 text-right font-medium">
                          {formatCents(i.unitPriceCents * i.quantity)}
                        </td>
                        <td className="px-3 py-2">
                          <Badge variant="outline">{i.status}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Totals */}
              <div className="flex flex-col gap-1 text-sm">
                {details.order.discountCents ? (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Discount</span>
                    <span>−{formatCents(details.order.discountCents)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between font-semibold">
                  <span>Total</span>
                  <span>{formatCents(details.order.totalCents)}</span>
                </div>
              </div>

              {/* Payments — every tender with times and staff */}
              {details.payments.length > 0 ? (
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                    Payments ({details.payments.length})
                  </p>
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-xs">
                      <thead className="bg-muted">
                        <tr>
                          <th className="px-3 py-2 text-left">Time</th>
                          <th className="px-3 py-2 text-left">Method</th>
                          <th className="px-3 py-2 text-right">Amount</th>
                          <th className="px-3 py-2 text-left">Status</th>
                          <th className="px-3 py-2 text-left">Received by</th>
                          <th className="px-3 py-2 text-left">Confirmed</th>
                          <th className="px-3 py-2 text-left">Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {details.payments.map((p) => (
                          <tr key={p._id} className="border-t align-top">
                            <td className="px-3 py-2 whitespace-nowrap">
                              {formatDateTime(p._creationTime)}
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
                            <td className="px-3 py-2">{p.status}</td>
                            <td className="px-3 py-2">{p.receivedByName}</td>
                            <td className="px-3 py-2">
                              {p.confirmedByName
                                ? `${p.confirmedByName}${p.confirmedAt ? ` · ${formatDateTime(p.confirmedAt)}` : ""}`
                                : "—"}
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
                </div>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* New / add-to order */}
      <Dialog
        open={orderDialogOpen}
        onOpenChange={(open) => {
          setOrderDialogOpen(open)
          if (!open) setOrderError(null)
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Order</DialogTitle>
            <DialogDescription>
              Create a new order or add items to an open one.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitOrder()
            }}
          >
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <Label>Mode</Label>
                <Select
                  value={orderMode}
                  onValueChange={(v) => setOrderMode(v as "new" | "existing")}
                  disabled={pending}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="new">New order</SelectItem>
                    <SelectItem value="existing">Add to existing order</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {orderMode === "new" ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <Label>Type</Label>
                    <Select
                      value={orderType}
                      onValueChange={setOrderType}
                      disabled={pending}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="dine_in">Dine in</SelectItem>
                        <SelectItem value="takeaway">Takeaway</SelectItem>
                        <SelectItem value="delivery">Delivery</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {orderType === "dine_in" ? (
                    <div className="col-span-2 flex flex-col gap-1.5">
                      <Label>Table</Label>
                      <Select
                        value={orderTableId === "" ? "__none" : orderTableId}
                        onValueChange={(v) => {
                          const next = v === "__none" ? "" : v
                          setOrderTableId(next)
                          if (next !== "") {
                            setOrderTableNumber("")
                            setOrderSection("")
                          }
                        }}
                        disabled={pending}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Select table" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none">— No table —</SelectItem>
                          {(tables ?? []).map((t) => (
                            <SelectItem
                              key={t._id}
                              value={t._id}
                              disabled={
                                t.status === "occupied" || t.status === "attention"
                              }
                            >
                              {t.tableNumber} — {t.section}
                              {t.status === "occupied" || t.status === "attention"
                                ? " (occupied)"
                                : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {selectedTable ? (
                        <p className="text-xs text-muted-foreground">
                          Section: {selectedTable.section}
                          {selectedTable.customerName
                            ? ` · Last customer: ${selectedTable.customerName}`
                            : ""}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  {orderTableId === "" ? (
                    <>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="ord-table-num">
                          Table number (optional)
                        </Label>
                        <Input
                          id="ord-table-num"
                          value={orderTableNumber}
                          onChange={(e) => setOrderTableNumber(e.target.value)}
                          placeholder="e.g. T5, Bar 2"
                          disabled={pending}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="ord-section">Section (optional)</Label>
                        <Input
                          id="ord-section"
                          value={orderSection}
                          onChange={(e) => setOrderSection(e.target.value)}
                          placeholder="e.g. Terrace, VIP"
                          disabled={pending}
                          list="admin-order-sections"
                        />
                        <datalist id="admin-order-sections">
                          {(sections ?? []).map((s) => (
                            <option key={s._id} value={s.name} />
                          ))}
                        </datalist>
                      </div>
                    </>
                  ) : null}
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="ord-customer">Customer name (optional)</Label>
                    <Input
                      id="ord-customer"
                      value={orderCustomer}
                      onChange={(e) => setOrderCustomer(e.target.value)}
                      disabled={pending}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="ord-note">Note (optional)</Label>
                    <Input
                      id="ord-note"
                      value={orderNote}
                      onChange={(e) => setOrderNote(e.target.value)}
                      placeholder="e.g. VIP, window seat, allergies…"
                      disabled={pending}
                    />
                  </div>
                </>
              ) : (
                <div className="col-span-2 flex flex-col gap-1.5">
                  <Label>Open order</Label>
                  <Select
                    value={existingOrderId}
                    onValueChange={setExistingOrderId}
                    disabled={pending}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select open order" />
                    </SelectTrigger>
                    <SelectContent>
                      {openOrders.map((o) => (
                        <SelectItem key={o._id} value={o._id}>
                          {o.orderNumber}
                          {o.tableNumber ? ` · Table ${o.tableNumber}` : ""}
                          {o.customerName ? ` · ${o.customerName}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label>Items</Label>
              {orderLines.map((line, i) => {
                const product = productById(line.productId)
                const canServe =
                  product !== undefined &&
                  product.shotsPerUnit !== undefined &&
                  product.shotPriceCents !== undefined
                return (
                  <div
                    key={i}
                    className="grid grid-cols-[1fr_90px_auto_36px] items-center gap-2"
                  >
                    <Select
                      value={line.productId}
                      onValueChange={(v) => setLine(i, { productId: v })}
                      disabled={pending}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Product" />
                      </SelectTrigger>
                      <SelectContent>
                        {(products ?? []).map((p) => (
                          <SelectItem key={p._id} value={p._id}>
                            {p.name}
                            {p.size ? ` (${p.size})` : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      inputMode="numeric"
                      placeholder="Qty"
                      value={line.quantity}
                      onChange={(e) =>
                        setLine(i, {
                          quantity: e.target.value.replace(/\D/g, ""),
                        })
                      }
                      disabled={pending}
                    />
                    {canServe ? (
                      <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <Checkbox
                          checked={line.soldAsShots}
                          onCheckedChange={(v) =>
                            setLine(i, { soldAsShots: v === true })
                          }
                          disabled={pending}
                        />
                        {line.soldAsShots ? "per serve" : "per unit"}
                      </label>
                    ) : (
                      <span />
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={pending || orderLines.length === 1}
                      onClick={() =>
                        setOrderLines((prev) => prev.filter((_, idx) => idx !== i))
                      }
                    >
                      <IconTrash className="size-4" />
                    </Button>
                  </div>
                )
              })}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                disabled={pending}
                onClick={() =>
                  setOrderLines((prev) => [
                    ...prev,
                    { productId: "", quantity: "", soldAsShots: false },
                  ])
                }
              >
                <IconPlus /> Add item
              </Button>
            </div>

            {orderError ? (
              <p role="alert" className="text-sm text-destructive">
                {orderError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOrderDialogOpen(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending
                  ? "Saving…"
                  : orderMode === "new"
                    ? "Create order"
                    : "Add items"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cancel order */}
      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel order</DialogTitle>
            <DialogDescription>
              Cancel {cancelTarget?.orderNumber}? Only allowed before dispatch.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="order-reason">Reason (optional)</Label>
            <Textarea
              id="order-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={pending}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelTarget(null)} disabled={pending}>
              Keep it
            </Button>
            <Button variant="destructive" onClick={() => void confirmCancel()} disabled={pending}>
              {pending ? "Cancelling…" : "Cancel order"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
