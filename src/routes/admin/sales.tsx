import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconEye, IconReceipt, IconRotate, IconBan, IconDotsVertical } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable  } from "#/components/admin/EntityTable"
import type {EntityColumnDef} from "#/components/admin/EntityTable";
import {
  DateHourControls,
  DEFAULT_DATE_HOUR,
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Separator } from "@/components/ui/separator"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/sales")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.sales.listSales, { limit: 300 }),
    ]),
  component: RouteComponent,
})

type Sale = {
  _id: Id<"sales">
  saleNumber: string
  orderId: Id<"orders">
  orderNumber: string
  waiterStaffId: Id<"staffAccounts">
  waiterName: string
  counterStaffId: Id<"staffAccounts">
  counterName: string
  subtotalCents: number
  discountCents?: number
  totalCents: number
  returnedCents?: number
  status: "completed" | "voided" | "refunded"
  paymentStatus: "unpaid" | "partially_paid" | "paid"
  shiftId?: Id<"shifts">
  _creationTime: number
}

type SaleDetails = {
  sale: Sale
  order: {
    _id: Id<"orders">
    orderNumber: string
    status: string
    type: string
    tableNumber?: string
    totalCents: number
  }
  items: {
    _id: Id<"orderItems">
    productName: string
    unitPriceCents: number
    quantity: number
    returnedQty?: number
    soldAsShots?: boolean
    shotsPerUnit?: number
    note?: string
    status: string
  }[]
  payments: {
    _id: Id<"payments">
    method: string
    amountCents: number
    tenderedCents?: number
    changeCents?: number
    status: string
    receivedByName: string
    _creationTime: number
  }[]
  receipt: { _id: Id<"receipts">; receiptNumber: string } | null
}

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  completed: "default",
  voided: "outline",
  refunded: "destructive",
}
const PAY_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  unpaid: "destructive",
  partially_paid: "secondary",
  paid: "default",
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const [statusFilter, setStatusFilter] = React.useState("all")
  const [payFilter, setPayFilter] = React.useState("all")
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  const [detailsId, setDetailsId] = React.useState<Id<"sales"> | null>(null)
  const [action, setAction] = React.useState<
    | { kind: "refund" | "void"; sale: Sale }
    | null
  >(null)
  const [reason, setReason] = React.useState("")
  const [pending, setPending] = React.useState(false)

  // Return-items state (inside the details dialog)
  const [returnQty, setReturnQty] = React.useState<Record<string, string>>({})
  const [returnReason, setReturnReason] = React.useState("")
  const [returnPending, setReturnPending] = React.useState(false)

  React.useEffect(() => {
    setReturnQty({})
    setReturnReason("")
  }, [detailsId])

  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)
  const sales = useQuery(
    api.sales.listSales,
    canManage ? { limit: 300 } : "skip",
  ) as Sale[] | undefined
  const details = useQuery(
    api.sales.saleDetails,
    detailsId !== null && canManage ? { saleId: detailsId } : "skip",
  ) as SaleDetails | null | undefined
  const refundSale = useMutation(api.sales.refundSale)
  const voidSale = useMutation(api.sales.voidSale)
  const returnSaleItems = useMutation(api.sales.returnSaleItems)

  const filtered = (sales ?? []).filter(
    (s) =>
      (statusFilter === "all" || s.status === statusFilter) &&
      (payFilter === "all" || s.paymentStatus === payFilter) &&
      (!hasDateHourFilter(dateHour) || matchesDateHour(s._creationTime, dateHour)),
  )

  const runAction = async () => {
    if (action === null) return
    setPending(true)
    try {
      if (action.kind === "refund") {
        await refundSale({ saleId: action.sale._id, reason: reason.trim() || undefined })
        toast.success(`${action.sale.saleNumber} refunded — stock returned`)
      } else {
        await voidSale({ saleId: action.sale._id, reason: reason.trim() || undefined })
        toast.success(`${action.sale.saleNumber} voided`)
      }
      setAction(null)
      setReason("")
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  const canReturn = details?.sale.status === "completed"

  const returnableQty = (i: SaleDetails["items"][number]) =>
    i.status === "cancelled"
      ? 0
      : Math.max(0, i.quantity - (i.returnedQty ?? 0))

  const returnLines = React.useMemo(() => {
    if (details === undefined || details === null) return []
    const out: { orderItemId: Id<"orderItems">; quantity: number; lineCents: number }[] = []
    for (const i of details.items) {
      if (!(i._id in returnQty)) continue
      const raw = returnQty[i._id]
      if (raw.trim() === "") continue
      const qty = Number(raw)
      if (!Number.isFinite(qty) || qty <= 0) continue
      out.push({
        orderItemId: i._id,
        quantity: qty,
        lineCents: Math.round(qty * i.unitPriceCents),
      })
    }
    return out
  }, [details, returnQty])

  const returnTotal = returnLines.reduce((s, l) => s + l.lineCents, 0)

  const processReturn = async () => {
    if (details === undefined || details === null || detailsId === null) return
    setReturnPending(true)
    try {
      const result = await returnSaleItems({
        saleId: detailsId,
        items: returnLines.map((l) => ({
          orderItemId: l.orderItemId,
          quantity: l.quantity,
        })),
        reason: returnReason.trim() || undefined,
      })
      toast.success(
        `Returned ${formatCents(result.returnedCents)} — ` +
          (result.refundedCents > 0
            ? `${formatCents(result.refundedCents)} refunded to customer`
            : "balance reduced"),
      )
      setReturnQty({})
      setReturnReason("")
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setReturnPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Sale>[]>(
    () => [
      { accessorKey: "saleNumber", header: "Sale #" },
      { accessorKey: "orderNumber", header: "Order" },
      { accessorKey: "waiterName", header: "Waiter" },
      { accessorKey: "counterName", header: "Counter" },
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
        accessorKey: "paymentStatus",
        header: "Payment",
        cell: ({ row }) => (
          <Badge variant={PAY_VARIANT[row.original.paymentStatus]}>
            {row.original.paymentStatus.replace("_", " ")}
          </Badge>
        ),
      },
      {
        accessorKey: "totalCents",
        header: "Total",
        cell: ({ row }) => formatCents(row.original.totalCents),
      },
      {
        accessorKey: "_creationTime",
        header: "Date",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const s = row.original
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
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => setDetailsId(s._id)}>
                  <IconEye /> View details
                </DropdownMenuItem>
                {s.status === "completed" && s.paymentStatus !== "unpaid" ? (
                  <DropdownMenuItem
                    onClick={() => {
                      setReason("")
                      setAction({ kind: "refund", sale: s })
                    }}
                  >
                    <IconRotate /> Refund
                  </DropdownMenuItem>
                ) : null}
                {s.status === "completed" && s.paymentStatus === "unpaid" ? (
                  <DropdownMenuItem
                    onClick={() => {
                      setReason("")
                      setAction({ kind: "void", sale: s })
                    }}
                  >
                    <IconBan /> Void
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

  if (profile === undefined || sales === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)) {
    return <p className="p-6 text-muted-foreground">Sales require admin or supervisor access.</p>
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(s) => s._id}
        selectable
        defaultHiddenColumns={["orderNumber", "counterName"]}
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
              { value: "voided", label: "Voided" },
              { value: "refunded", label: "Refunded" },
            ],
          },
          {
            id: "payment",
            label: "Payment",
            value: payFilter,
            onChange: setPayFilter,
            options: [
              { value: "all", label: "All payments" },
              { value: "unpaid", label: "Unpaid" },
              { value: "partially_paid", label: "Partially paid" },
              { value: "paid", label: "Paid" },
            ],
          },
        ]}
        emptyMessage="No sales yet — sales appear when orders are dispatched and paid."
      />

      {/* Sale details */}
      <Dialog open={detailsId !== null} onOpenChange={(open) => !open && setDetailsId(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{details?.sale.saleNumber ?? "Sale"}</DialogTitle>
            <DialogDescription>
              Order {details?.order.orderNumber} · {details?.order.type}
              {details?.order.tableNumber ? ` · Table ${details.order.tableNumber}` : ""}
            </DialogDescription>
          </DialogHeader>
          {details === undefined ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : details === null ? (
            <p className="text-sm text-muted-foreground">Not found.</p>
          ) : (
            <div className="flex flex-col gap-4 text-sm">
              <div className="flex flex-wrap gap-2">
                <Badge variant={STATUS_VARIANT[details.sale.status]}>
                  {details.sale.status}
                </Badge>
                <Badge variant={PAY_VARIANT[details.sale.paymentStatus]}>
                  {details.sale.paymentStatus.replace("_", " ")}
                </Badge>
                <span className="text-muted-foreground">
                  Waiter {details.sale.waiterName} · Counter {details.sale.counterName} ·{" "}
                  {formatDateTime(details.sale._creationTime)}
                </span>
              </div>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="px-3 py-2 text-left">Item</th>
                      <th className="px-3 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Price</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      {canReturn ? (
                        <th className="w-20 px-3 py-2 text-right">Return</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {details.items.map((i) => {
                      const ret = returnableQty(i)
                      const returned = (i.returnedQty ?? 0) > 0 || i.status === "cancelled"
                      return (
                        <tr key={i._id} className="border-t">
                          <td className="px-3 py-2">
                            {i.productName}
                            {i.note ? (
                              <span className="ml-1 text-xs text-muted-foreground">
                                ({i.note})
                              </span>
                            ) : null}
                            {returned ? (
                              <Badge variant="outline" className="ml-2 border-rose-500/40 bg-rose-500/10 text-[9px] font-black uppercase text-rose-700">
                                Returned{i.returnedQty ? ` ${i.returnedQty}` : ""}
                              </Badge>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {i.quantity}
                            {i.soldAsShots === true ? " serves" : ""}
                            {ret < i.quantity && ret > 0 ? (
                              <span className="block text-[10px] text-muted-foreground">
                                {ret} returnable
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {formatCents(i.unitPriceCents)}
                            {i.soldAsShots === true ? "/serve" : ""}
                          </td>
                          <td className="px-3 py-2 text-right font-medium">
                            {formatCents(i.unitPriceCents * i.quantity)}
                          </td>
                          {canReturn ? (
                            <td className="px-3 py-2 text-right">
                              {ret > 0 ? (
                                <Input
                                  type="number"
                                  min={0}
                                  max={ret}
                                  step="any"
                                  inputMode="decimal"
                                  value={returnQty[i._id] ?? ""}
                                  onChange={(e) =>
                                    setReturnQty((prev) => ({
                                      ...prev,
                                      [i._id]: e.target.value,
                                    }))
                                  }
                                  disabled={returnPending}
                                  className="ml-auto h-7 w-16 px-1.5 text-right text-xs"
                                  placeholder="0"
                                />
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </td>
                          ) : null}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {canReturn && returnLines.length > 0 ? (
                <div className="flex flex-col gap-2 rounded-md border border-rose-500/30 bg-rose-500/5 p-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium">
                      Return {returnLines.length} line
                      {returnLines.length === 1 ? "" : "s"} ·{" "}
                      <span className="font-black">{formatCents(returnTotal)}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Stock is restocked and collected money is refunded.
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      placeholder="Reason (e.g. wrong order, customer return)"
                      disabled={returnPending}
                      className="h-8 text-xs"
                    />
                    <Button
                      size="sm"
                      variant="destructive"
                      className="shrink-0 font-bold"
                      disabled={returnPending}
                      onClick={() => void processReturn()}
                    >
                      {returnPending ? "Processing…" : "Process return"}
                    </Button>
                  </div>
                </div>
              ) : null}
              <div className="flex flex-col gap-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span>{formatCents(details.sale.subtotalCents)}</span>
                </div>
                {details.sale.discountCents ? (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Discount</span>
                    <span>-{formatCents(details.sale.discountCents)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between font-semibold">
                  <span>Total</span>
                  <span>{formatCents(details.sale.totalCents)}</span>
                </div>
              </div>
              {details.payments.length > 0 ? (
                <>
                  <Separator />
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">Payments</span>
                    {details.payments.map((p) => (
                      <div key={p._id} className="flex justify-between text-sm">
                        <span className="text-muted-foreground">
                          {p.method} · {p.receivedByName} ·{" "}
                          {formatDateTime(p._creationTime)}
                          {p.changeCents ? ` · change ${formatCents(p.changeCents)}` : ""}
                        </span>
                        <span>{formatCents(p.amountCents)}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
              {details.receipt ? (
                <p className="flex items-center gap-1 text-sm text-muted-foreground">
                  <IconReceipt className="size-4" /> Receipt{" "}
                  {details.receipt.receiptNumber}
                </p>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Refund / void */}
      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {action?.kind === "refund" ? "Refund sale" : "Void sale"}
            </DialogTitle>
            <DialogDescription>
              {action?.sale.saleNumber} — {formatCents(action?.sale.totalCents ?? 0)}
              {action?.kind === "refund"
                ? ". Payments are marked refunded and stock is returned."
                : ". The unpaid sale is cancelled and stock is returned."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sale-reason">Reason (optional)</Label>
            <Textarea
              id="sale-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={pending}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAction(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void runAction()}
              disabled={pending}
            >
              {pending ? "Processing…" : action?.kind === "refund" ? "Refund" : "Void"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
