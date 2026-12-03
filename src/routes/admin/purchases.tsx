import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconCreditCard,
  IconDotsVertical,
  IconEye,
  IconPackageImport,
  IconPackageExport,
  IconPlus,
  IconTrash,
  IconX,
} from "@tabler/icons-react"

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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/purchases")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.purchases.listPurchases, { limit: 300 }),
      () => convex.query(api.purchases.listSuppliers, {}),
      () => convex.query(api.catalog.listProducts, { includeInactive: false }),
    ]),
  component: RouteComponent,
})

type Purchase = {
  _id: Id<"purchases">
  purchaseNumber: string
  supplierId: Id<"suppliers">
  supplierName: string
  status:
    | "pending"
    | "partially_received"
    | "received"
    | "returned"
    | "cancelled"
  paymentStatus: "unpaid" | "partially_paid" | "paid"
  subtotalCents: number
  totalCents: number
  paidCents: number
  paidAt?: number
  orderedByName: string
  receivedByName?: string
  note?: string
  _creationTime: number
}

type Product = {
  _id: Id<"products">
  name: string
  trackStock: boolean
}

type PurchaseDetails = {
  purchase: Purchase
  items: {
    _id: Id<"purchaseItems">
    productId: Id<"products">
    productName: string
    quantity: number
    unitCostCents: number
    lineTotalCents: number
    receivedQty?: number
    returnedQty?: number
    shortQty?: number
    damagedQty?: number
    note?: string
  }[]
  payments: {
    _id: Id<"purchasePayments">
    amountCents: number
    method: string
    paidByName: string
    note?: string
    _creationTime: number
  }[]
}

const STATUS_VARIANT: Record<
  string,
  "default" | "secondary" | "outline" | "destructive"
> = {
  pending: "secondary",
  partially_received: "outline",
  received: "default",
  returned: "destructive",
  cancelled: "outline",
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
  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)
  const purchases = useQuery(
    api.purchases.listPurchases,
    canManage ? { limit: 300 } : "skip",
  ) as Purchase[] | undefined
  const suppliers = useQuery(
    api.purchases.listSuppliers,
    canManage ? {} : "skip",
  ) as { _id: Id<"suppliers">; name: string; isActive: boolean }[] | undefined
  const products = useQuery(
    api.catalog.listProducts,
    canManage ? { includeInactive: false } : "skip",
  ) as Product[] | undefined

  const [statusFilter, setStatusFilter] = React.useState("all")
  const [payFilter, setPayFilter] = React.useState("all")
  const [orderedDateHour, setOrderedDateHour] =
    React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  const [paidDateHour, setPaidDateHour] =
    React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  const [createOpen, setCreateOpen] = React.useState(false)
  const [detailsId, setDetailsId] = React.useState<Id<"purchases"> | null>(null)
  const [action, setAction] = React.useState<
    | { kind: "pay"; purchase: Purchase }
    | { kind: "cancel"; purchase: Purchase }
    | null
  >(null)
  const [receiveTarget, setReceiveTarget] = React.useState<Purchase | null>(
    null,
  )
  const [returnTarget, setReturnTarget] = React.useState<Purchase | null>(null)
  const [payAmount, setPayAmount] = React.useState("")
  const [payMethod, setPayMethod] = React.useState("cash")
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  // Create-purchase form state.
  const [supplierId, setSupplierId] = React.useState("")
  const [note, setNote] = React.useState("")
  const [lines, setLines] = React.useState<
    { productId: string; quantity: string; unitCost: string }[]
  >([{ productId: "", quantity: "", unitCost: "" }])
  const [createError, setCreateError] = React.useState<string | null>(null)

  // Inline new-supplier form state.
  const [supplierDialogOpen, setSupplierDialogOpen] = React.useState(false)
  const [supplierPending, setSupplierPending] = React.useState(false)
  const [supplierError, setSupplierError] = React.useState<string | null>(null)
  const [newSupplier, setNewSupplier] = React.useState({
    name: "",
    contactName: "",
    phone: "",
    note: "",
  })

  const createPurchase = useMutation(api.purchases.createPurchase)
  const createSupplier = useMutation(api.purchases.createSupplier)
  const cancelPurchase = useMutation(api.purchases.cancelPurchase)
  const payPurchase = useMutation(api.purchases.payPurchase)
  const details = useQuery(
    api.purchases.purchaseDetails,
    detailsId !== null && canManage ? { purchaseId: detailsId } : "skip",
  ) as PurchaseDetails | null | undefined

  const filtered = (purchases ?? []).filter((p) => {
    if (statusFilter !== "all" && p.status !== statusFilter) return false
    if (payFilter !== "all" && p.paymentStatus !== payFilter) return false
    if (
      hasDateHourFilter(orderedDateHour) &&
      !matchesDateHour(p._creationTime, orderedDateHour)
    ) {
      return false
    }
    // Paid-on range only matches purchases that have a payment timestamp.
    if (hasDateHourFilter(paidDateHour)) {
      if (p.paidAt === undefined || !matchesDateHour(p.paidAt, paidDateHour)) {
        return false
      }
    }
    return true
  })

  const openCreate = () => {
    setSupplierId("")
    setNote("")
    setLines([{ productId: "", quantity: "", unitCost: "" }])
    setCreateError(null)
    setCreateOpen(true)
  }

  const setLine = (i: number, patch: Partial<(typeof lines)[number]>) => {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)))
  }

  const submitCreate = async () => {
    setCreateError(null)
    setPending(true)
    try {
      if (supplierId === "") {
        setCreateError("Choose a supplier")
        return
      }
      const items = []
      for (const line of lines) {
        if (line.productId === "") continue
        const quantity = Number(line.quantity)
        const unitCostCents = parseCents(line.unitCost)
        if (!Number.isInteger(quantity) || quantity <= 0) {
          setCreateError("Every item needs a positive whole quantity")
          return
        }
        if (unitCostCents === null) {
          setCreateError("Every item needs a valid unit cost")
          return
        }
        items.push({
          productId: line.productId as Id<"products">,
          quantity,
          unitCostCents,
        })
      }
      if (items.length === 0) {
        setCreateError("Add at least one item")
        return
      }
      await createPurchase({
        supplierId: supplierId as Id<"suppliers">,
        note: note.trim() || undefined,
        items,
      })
      toast.success("Purchase order created")
      setCreateOpen(false)
    } catch (cause) {
      const msg = errorText(cause)
      setCreateError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const submitSupplier = async () => {
    setSupplierError(null)
    if (newSupplier.name.trim() === "") {
      setSupplierError("Supplier name is required")
      return
    }
    setSupplierPending(true)
    try {
      const id = await createSupplier({
        name: newSupplier.name.trim(),
        contactName: newSupplier.contactName.trim() || undefined,
        phone: newSupplier.phone.trim() || undefined,
        note: newSupplier.note.trim() || undefined,
      })
      setSupplierId(id)
      setSupplierDialogOpen(false)
      toast.success("Supplier added and selected")
    } catch (cause) {
      const msg = errorText(cause)
      setSupplierError(msg)
      toast.error(msg)
    } finally {
      setSupplierPending(false)
    }
  }

  const runAction = async () => {
    if (action === null) return
    setError(null)
    setPending(true)
    try {
      if (action.kind === "cancel") {
        await cancelPurchase({ purchaseId: action.purchase._id })
        toast.success(`${action.purchase.purchaseNumber} cancelled`)
      } else {
        const amountCents = parseCents(payAmount)
        if (amountCents === null || amountCents <= 0) {
          setError("Enter a valid amount")
          return
        }
        await payPurchase({
          purchaseId: action.purchase._id,
          amountCents,
          method: payMethod as "cash" | "card" | "mobile" | "other",
        })
        toast.success(`Payment recorded for ${action.purchase.purchaseNumber}`)
      }
      setAction(null)
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Purchase>[]>(
    () => [
      { accessorKey: "purchaseNumber", header: "PO #" },
      { accessorKey: "supplierName", header: "Supplier" },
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
        id: "paid",
        header: "Paid",
        accessorFn: (row) => row.paidCents,
        cell: ({ row }) => formatCents(row.original.paidCents),
      },
      {
        accessorKey: "orderedByName",
        header: "Ordered by",
      },
      {
        accessorKey: "_creationTime",
        header: "Date",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const p = row.original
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
                <DropdownMenuItem onClick={() => setDetailsId(p._id)}>
                  <IconEye /> View details
                </DropdownMenuItem>
                {p.status === "pending" || p.status === "partially_received" ? (
                  <DropdownMenuItem onClick={() => setReceiveTarget(p)}>
                    <IconPackageImport /> Receive stock
                  </DropdownMenuItem>
                ) : null}
                {p.status === "received" || p.status === "partially_received" ? (
                  <DropdownMenuItem onClick={() => setReturnTarget(p)}>
                    <IconPackageExport /> Return to supplier
                  </DropdownMenuItem>
                ) : null}
                {p.status === "pending" ? (
                  <DropdownMenuItem onClick={() => setAction({ kind: "cancel", purchase: p })}>
                    <IconX /> Cancel
                  </DropdownMenuItem>
                ) : null}
                {p.status !== "cancelled" && p.paymentStatus !== "paid" ? (
                  <DropdownMenuItem onClick={() => {
                    setPayAmount("")
                    setPayMethod("cash")
                    setError(null)
                    setAction({ kind: "pay", purchase: p })
                  }}>
                    <IconCreditCard /> Record payment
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

  const lineTotal = lines.reduce((sum, l) => {
    const c = parseCents(l.unitCost)
    const q = Number(l.quantity)
    return sum + (c ?? 0) * (Number.isInteger(q) ? q : 0)
  }, 0)

  if (profile === undefined || purchases === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (
    profile === null ||
    !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)
  ) {
    return (
      <p className="p-6 text-muted-foreground">
        Purchase management requires admin, supervisor or manager or accountant access.
      </p>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(p) => p._id}
        selectable
        defaultHiddenColumns={["paid", "orderedByName"]}
        topFilters={
          <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
            <DateHourControls
              value={orderedDateHour}
              onChange={(patch) =>
                setOrderedDateHour((prev) => ({ ...prev, ...patch }))
              }
              variant="light"
              label="Ordered"
            />
            <DateHourControls
              value={paidDateHour}
              onChange={(patch) =>
                setPaidDateHour((prev) => ({ ...prev, ...patch }))
              }
              variant="light"
              label="Paid"
            />
          </div>
        }
        filters={[
          {
            id: "status",
            label: "Status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "all", label: "All statuses" },
              { value: "pending", label: "Pending" },
              { value: "partially_received", label: "Partially received" },
              { value: "received", label: "Received" },
              { value: "returned", label: "Returned" },
              { value: "cancelled", label: "Cancelled" },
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
        toolbar={
          <Button size="sm" onClick={openCreate}>
            <IconPlus /> New Purchase
          </Button>
        }
        emptyMessage="No purchases yet — create a purchase order from a supplier."
      />

      {/* Create purchase */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>New purchase order</DialogTitle>
            <DialogDescription>
              Order stock from a supplier. Stock is added when you mark it received.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitCreate()
            }}
          >
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <Label>Supplier</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 px-2 text-xs"
                    disabled={pending}
                    onClick={() => {
                      setSupplierError(null)
                      setSupplierDialogOpen(true)
                    }}
                  >
                    <IconPlus className="size-3.5" /> New supplier
                  </Button>
                </div>
                <Select value={supplierId} onValueChange={setSupplierId} disabled={pending}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select supplier" />
                  </SelectTrigger>
                  <SelectContent>
                    {(suppliers ?? [])
                      .filter((s) => s.isActive)
                      .map((s) => (
                        <SelectItem key={s._id} value={s._id}>
                          {s.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="po-note">Note (optional)</Label>
                <Input
                  id="po-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  disabled={pending}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label>Items</Label>
              {lines.map((line, i) => (
                <div key={i} className="grid grid-cols-[1fr_90px_110px_36px] items-end gap-2">
                  <Select
                    value={line.productId}
                    onValueChange={(v) => setLine(i, { productId: v })}
                    disabled={pending}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Product" />
                    </SelectTrigger>
                    <SelectContent>
                      {(products ?? [])
                        .filter((p) => p.trackStock)
                        .map((p) => (
                          <SelectItem key={p._id} value={p._id}>
                            {p.name}
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Input
                    inputMode="numeric"
                    placeholder="Qty"
                    value={line.quantity}
                    onChange={(e) =>
                      setLine(i, { quantity: e.target.value.replace(/\D/g, "") })
                    }
                    disabled={pending}
                  />
                  <Input
                    inputMode="decimal"
                    placeholder="Cost KES"
                    value={line.unitCost}
                    onChange={(e) => setLine(i, { unitCost: e.target.value })}
                    disabled={pending}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={pending || lines.length === 1}
                    onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    <IconTrash className="size-4" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                disabled={pending}
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { productId: "", quantity: "", unitCost: "" },
                  ])
                }
              >
                <IconPlus /> Add item
              </Button>
            </div>

            <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
              <span className="text-muted-foreground">Estimated total</span>
              <span className="font-semibold">{formatCents(lineTotal)}</span>
            </div>

            {createError ? (
              <p role="alert" className="text-sm text-destructive">
                {createError}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Creating…" : "Create purchase"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* New supplier */}
      <Dialog
        open={supplierDialogOpen}
        onOpenChange={(open) => {
          setSupplierDialogOpen(open)
          if (!open) {
            setNewSupplier({ name: "", contactName: "", phone: "", note: "" })
            setSupplierError(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New supplier</DialogTitle>
            <DialogDescription>
              Add a supplier — it will be selected for this purchase.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitSupplier()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sup-name">Name</Label>
              <Input
                id="sup-name"
                value={newSupplier.name}
                onChange={(e) =>
                  setNewSupplier((p) => ({ ...p, name: e.target.value }))
                }
                disabled={supplierPending}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sup-contact">Contact name</Label>
                <Input
                  id="sup-contact"
                  value={newSupplier.contactName}
                  onChange={(e) =>
                    setNewSupplier((p) => ({
                      ...p,
                      contactName: e.target.value,
                    }))
                  }
                  disabled={supplierPending}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sup-phone">Phone</Label>
                <Input
                  id="sup-phone"
                  value={newSupplier.phone}
                  onChange={(e) =>
                    setNewSupplier((p) => ({ ...p, phone: e.target.value }))
                  }
                  disabled={supplierPending}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="sup-note">Note (optional)</Label>
              <Input
                id="sup-note"
                value={newSupplier.note}
                onChange={(e) =>
                  setNewSupplier((p) => ({ ...p, note: e.target.value }))
                }
                disabled={supplierPending}
              />
            </div>
            {supplierError ? (
              <p role="alert" className="text-sm text-destructive">
                {supplierError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSupplierDialogOpen(false)}
                disabled={supplierPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={supplierPending}>
                {supplierPending ? "Adding…" : "Add supplier"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Details */}
      <Dialog open={detailsId !== null} onOpenChange={(open) => !open && setDetailsId(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {details?.purchase.purchaseNumber ?? "Purchase"}
            </DialogTitle>
            <DialogDescription>{details?.purchase.supplierName}</DialogDescription>
          </DialogHeader>
          {details === undefined ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : details === null ? (
            <p className="text-sm text-muted-foreground">Not found.</p>
          ) : (
            <div className="flex flex-col gap-4 text-sm">
              <div className="flex gap-4">
                <Badge variant={STATUS_VARIANT[details.purchase.status]}>
                  {details.purchase.status}
                </Badge>
                <Badge variant={PAY_VARIANT[details.purchase.paymentStatus]}>
                  {details.purchase.paymentStatus.replace("_", " ")}
                </Badge>
                <span className="text-muted-foreground">
                  Ordered by {details.purchase.orderedByName} ·{" "}
                  {formatDateTime(details.purchase._creationTime)}
                </span>
              </div>
              {details.purchase.note ? (
                <p className="text-muted-foreground">{details.purchase.note}</p>
              ) : null}
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="bg-muted">
                    <tr>
                      <th className="px-3 py-2 text-left">Product</th>
                      <th className="px-3 py-2 text-right">Ordered</th>
                      <th className="px-3 py-2 text-right">Received</th>
                      <th className="px-3 py-2 text-right">Returned</th>
                      <th className="px-3 py-2 text-right">Short / Damaged</th>
                      <th className="px-3 py-2 text-right">Unit cost</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.items.map((i) => (
                      <tr key={i._id} className="border-t">
                        <td className="px-3 py-2">
                          {i.productName}
                          {i.note ? (
                            <span className="block text-xs text-muted-foreground">
                              {i.note}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-right">{i.quantity}</td>
                        <td className="px-3 py-2 text-right">
                          {i.receivedQty ?? 0}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {i.returnedQty ?? 0}
                        </td>
                        <td className="px-3 py-2 text-right text-xs text-muted-foreground">
                          {(i.shortQty ?? 0) > 0 || (i.damagedQty ?? 0) > 0 ? (
                            <>
                              {(i.shortQty ?? 0) > 0
                                ? `${i.shortQty} short`
                                : ""}
                              {(i.shortQty ?? 0) > 0 &&
                              (i.damagedQty ?? 0) > 0
                                ? " · "
                                : ""}
                              {(i.damagedQty ?? 0) > 0
                                ? `${i.damagedQty} damaged`
                                : ""}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatCents(i.unitCostCents)}
                        </td>
                        <td className="px-3 py-2 text-right font-medium">
                          {formatCents(i.lineTotalCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">
                  Paid {formatCents(details.purchase.paidCents)} of{" "}
                  {formatCents(details.purchase.totalCents)}
                </span>
                <span className="font-semibold">
                  {formatCents(details.purchase.totalCents)}
                </span>
              </div>
              {details.payments.length > 0 ? (
                <>
                  <Separator />
                  <div className="flex flex-col gap-1">
                    <span className="font-medium">Payments</span>
                    {details.payments.map((p) => (
                      <div key={p._id} className="flex justify-between text-sm">
                        <span className="text-muted-foreground">
                          {p.method} · {p.paidByName} ·{" "}
                          {formatDateTime(p._creationTime)}
                        </span>
                        <span>{formatCents(p.amountCents)}</span>
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Action dialog (receive / pay / cancel) */}
      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {action?.kind === "pay" && "Record supplier payment"}
              {action?.kind === "cancel" && "Cancel purchase"}
            </DialogTitle>
            <DialogDescription>
              {action?.purchase.purchaseNumber} — {action?.purchase.supplierName}
            </DialogDescription>
          </DialogHeader>
          {action?.kind === "pay" ? (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                void runAction()
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="pay-amount">Amount (KES)</Label>
                <Input
                  id="pay-amount"
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  placeholder={(
                    (action.purchase.totalCents - action.purchase.paidCents) / 100
                  ).toFixed(2)}
                  required
                  disabled={pending}
                />
                <p className="text-xs text-muted-foreground">
                  Remaining: {formatCents(action.purchase.totalCents - action.purchase.paidCents)}
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label>Method</Label>
                <Select value={payMethod} onValueChange={setPayMethod} disabled={pending}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="card">Card</SelectItem>
                    <SelectItem value="mobile">Mobile</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAction(null)} disabled={pending}>
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending ? "Saving…" : "Record payment"}
                </Button>
              </DialogFooter>
            </form>
          ) : action?.kind === "cancel" ? (
            <>
              <p className="text-sm text-muted-foreground">
                Cancel {action.purchase.purchaseNumber}? No stock will be added.
              </p>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
              <DialogFooter>
                <Button variant="outline" onClick={() => setAction(null)} disabled={pending}>
                  Keep it
                </Button>
                <Button variant="destructive" onClick={() => void runAction()} disabled={pending}>
                  {pending ? "Cancelling…" : "Cancel purchase"}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Receive stock — editable quantities + per-line comments */}
      <ReceiveReturnDialog
        kind="receive"
        purchase={receiveTarget}
        onClose={() => setReceiveTarget(null)}
      />

      {/* Return goods to supplier — editable quantities + comments */}
      <ReceiveReturnDialog
        kind="return"
        purchase={returnTarget}
        onClose={() => setReturnTarget(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Receive / return dialog — per-line editable quantities and comments.
// ---------------------------------------------------------------------------

function ReceiveReturnDialog({
  kind,
  purchase,
  onClose,
}: {
  kind: "receive" | "return"
  purchase: Purchase | null
  onClose: () => void
}) {
  const details = useQuery(
    api.purchases.purchaseDetails,
    purchase !== null ? { purchaseId: purchase._id } : "skip",
  ) as PurchaseDetails | null | undefined

  const receivePurchase = useMutation(api.purchases.receivePurchase)
  const returnPurchase = useMutation(api.purchases.returnPurchase)

  const [qtys, setQtys] = React.useState<Record<string, string>>({})
  const [damaged, setDamaged] = React.useState<Record<string, string>>({})
  const [shorts, setShorts] = React.useState<Record<string, string>>({})
  const [notes, setNotes] = React.useState<Record<string, string>>({})
  const [comment, setComment] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  // Reset line state whenever a different purchase is opened.
  React.useEffect(() => {
    setQtys({})
    setDamaged({})
    setShorts({})
    setNotes({})
    setComment("")
    setError(null)
  }, [purchase?._id])

  const lines = details?.items ?? []
  // For receive: max good units still expected (physical remaining).
  const maxFor = (item: PurchaseDetails["items"][number]) =>
    kind === "receive"
      ? item.quantity -
        (item.receivedQty ?? 0) -
        (item.shortQty ?? 0)
      : (item.receivedQty ?? 0) -
        (item.returnedQty ?? 0) -
        (item.damagedQty ?? 0)

  const qtyFor = (item: PurchaseDetails["items"][number]) => {
    const raw = qtys[item._id] as string | undefined
    if (raw === undefined || raw === "") return maxFor(item)
    const n = Number(raw)
    return Number.isInteger(n) ? n : NaN
  }

  const extraFor = (map: Record<string, string>, id: string) => {
    const raw = map[id]
    if (raw === undefined || raw.trim() === "") return 0
    const n = Number(raw)
    return Number.isInteger(n) && n >= 0 ? n : NaN
  }

  const submit = async () => {
    if (purchase === null || details == null) return
    setError(null)
    const items = []
    for (const item of lines) {
      const max = maxFor(item)
      if (max <= 0) continue
      const q = qtyFor(item)
      if (!Number.isInteger(q) || q < 0 || q > max) {
        setError(
          `${item.productName}: enter a whole quantity between 0 and ${max}`,
        )
        return
      }
      const note = (notes[item._id] as string | undefined)?.trim()
      if (kind === "receive") {
        const dmg = extraFor(damaged, item._id)
        const sht = extraFor(shorts, item._id)
        if (Number.isNaN(dmg) || Number.isNaN(sht) || dmg < 0 || sht < 0) {
          setError(`${item.productName}: broken/not-received must be whole numbers`)
          return
        }
        // Blank received qty means "the rest, minus broken/not-received".
        const rawQty = qtys[item._id] as string | undefined
        const good =
          rawQty === undefined || rawQty.trim() === ""
            ? Math.max(0, max - dmg - sht)
            : q
        if (good + dmg + sht > max) {
          setError(
            `${item.productName}: received + broken + not received can't exceed ${max} remaining`,
          )
          return
        }
        if (good > 0 || dmg > 0 || sht > 0 || (note !== undefined && note !== "")) {
          items.push({
            itemId: item._id,
            quantity: good,
            damagedQty: dmg > 0 ? dmg : undefined,
            shortQty: sht > 0 ? sht : undefined,
            note: note === "" ? undefined : note,
          })
        }
      } else if (q > 0 || note !== undefined && note !== "") {
        items.push({
          itemId: item._id,
          quantity: q,
          note: note === "" ? undefined : note,
        })
      }
    }
    if (items.every((i) => i.quantity === 0)) {
      setError("Enter at least one quantity to " + kind)
      return
    }
    setPending(true)
    try {
      const payload = {
        purchaseId: purchase._id,
        note: comment.trim() || undefined,
        items,
      }
      if (kind === "receive") {
        await receivePurchase(payload)
        toast.success(`${purchase.purchaseNumber} received — stock updated`)
      } else {
        await returnPurchase(payload)
        toast.success(`${purchase.purchaseNumber} returned to supplier`)
      }
      onClose()
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={purchase !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {kind === "receive" ? "Receive stock" : "Return to supplier"}
          </DialogTitle>
          <DialogDescription>
            {purchase?.purchaseNumber} — {purchase?.supplierName}. Edit
            quantities and add comments per line
            {kind === "receive"
              ? "; mark broken or never-arrived units and blank received qty means the rest."
              : "; blank quantity means the full remaining amount."}
          </DialogDescription>
        </DialogHeader>
        {details === undefined ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : details === null ? (
          <p className="text-sm text-muted-foreground">Not found.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="rounded-md border">
              <div
                className={`grid gap-2 border-b bg-muted px-3 py-2 text-xs font-black uppercase tracking-wider text-muted-foreground ${
                  kind === "receive"
                    ? "grid-cols-[1fr_64px_64px_64px_90px_1fr]"
                    : "grid-cols-[1fr_90px_130px_1fr]"
                }`}
              >
                <span>Product</span>
                <span className="text-right">
                  {kind === "receive" ? "Recv qty" : "Return qty"}
                </span>
                {kind === "receive" ? (
                  <>
                    <span className="text-right">Broken</span>
                    <span className="text-right">Short</span>
                  </>
                ) : null}
                <span className="text-right">Max</span>
                <span>Comment</span>
              </div>
              <ul className="max-h-72 divide-y overflow-y-auto">
                {lines.map((item) => {
                  const max = maxFor(item)
                  return (
                    <li
                      key={item._id}
                      className={`items-center gap-2 px-3 py-2 text-sm ${
                        kind === "receive"
                          ? "grid grid-cols-[1fr_64px_64px_64px_90px_1fr]"
                          : "grid grid-cols-[1fr_90px_130px_1fr]"
                      }`}
                    >
                      <span className="font-semibold">
                        {item.productName}
                        <span className="block text-xs font-normal text-muted-foreground">
                          ordered {item.quantity}
                          {kind === "receive"
                            ? ` · received ${item.receivedQty ?? 0}` +
                              ((item.shortQty ?? 0) > 0
                                ? ` · short ${item.shortQty}`
                                : "") +
                              ((item.damagedQty ?? 0) > 0
                                ? ` · damaged ${item.damagedQty}`
                                : "")
                            : ` · returnable ${(item.receivedQty ?? 0) - (item.returnedQty ?? 0) - (item.damagedQty ?? 0)}`}
                        </span>
                      </span>
                      <Input
                        inputMode="numeric"
                        className="h-8 text-right"
                        placeholder={String(max)}
                        value={qtys[item._id] ?? ""}
                        onChange={(e) =>
                          setQtys((prev) => ({
                            ...prev,
                            [item._id]: e.target.value.replace(/\D/g, ""),
                          }))
                        }
                        disabled={pending || max <= 0}
                      />
                      {kind === "receive" ? (
                        <>
                          <Input
                            inputMode="numeric"
                            className="h-8 text-right"
                            placeholder="0"
                            value={damaged[item._id] ?? ""}
                            onChange={(e) =>
                              setDamaged((prev) => ({
                                ...prev,
                                [item._id]: e.target.value.replace(/\D/g, ""),
                              }))
                            }
                            disabled={pending || max <= 0}
                          />
                          <Input
                            inputMode="numeric"
                            className="h-8 text-right"
                            placeholder="0"
                            value={shorts[item._id] ?? ""}
                            onChange={(e) =>
                              setShorts((prev) => ({
                                ...prev,
                                [item._id]: e.target.value.replace(/\D/g, ""),
                              }))
                            }
                            disabled={pending || max <= 0}
                          />
                        </>
                      ) : null}
                      <span className="text-right text-muted-foreground">
                        {max}
                      </span>
                      <Input
                        className="h-8"
                        placeholder="Comment…"
                        value={notes[item._id] ?? ""}
                        onChange={(e) =>
                          setNotes((prev) => ({
                            ...prev,
                            [item._id]: e.target.value,
                          }))
                        }
                        disabled={pending || max <= 0}
                      />
                    </li>
                  )
                })}
              </ul>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="po-comment">
                Overall comment (optional)
              </Label>
              <Input
                id="po-comment"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={
                  kind === "receive"
                    ? "e.g. delivery arrived short, 2 boxes damaged…"
                    : "e.g. expired stock returned…"
                }
                disabled={pending}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button onClick={() => void submit()} disabled={pending}>
                {pending
                  ? kind === "receive"
                    ? "Receiving…"
                    : "Returning…"
                  : kind === "receive"
                    ? "Receive into stock"
                    : "Return to supplier"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
