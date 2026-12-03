import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconClipboardList,
  IconPackageExport,
  IconPencil,
  IconTruckDelivery,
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DailyStockRegister } from "#/components/admin/DailyStockRegister"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/stock")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.stock.listStock, {}),
      () => convex.query(api.purchases.listPurchases, { limit: 200 }),
      () => convex.query(api.stock.stockMovements, { limit: 300 }),
      () => convex.query(api.stock.listStockCounts, { limit: 300 }),
      () => convex.query(api.catalog.listProducts, { includeInactive: false }),
    ]),
  component: RouteComponent,
})

type StockRow = {
  productId: Id<"products">
  productName: string
  sku?: string
  brand?: string
  categoryId: Id<"categories">
  categoryName: string
  systemQty: number
  lowStockThreshold?: number
  imageUrl?: string
  physicalQty?: number
  variance?: number
  lastCountedAt?: number
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  if (profile === undefined) return <p className="p-6 text-muted-foreground">Loading…</p>
  if (profile === null || !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)) {
    return <p className="p-6 text-muted-foreground">Stock management requires admin, supervisor or manager or accountant access.</p>
  }
  return (
    <Tabs defaultValue="levels" className="w-full flex-col gap-4">
      <TabsList className="mx-4 mt-4">
        <TabsTrigger value="levels">Stock levels</TabsTrigger>
        <TabsTrigger value="register">Daily register</TabsTrigger>
        <TabsTrigger value="movements">Movements</TabsTrigger>
        <TabsTrigger value="counts">Stock counts</TabsTrigger>
      </TabsList>
      <TabsContent value="levels" className="p-4">
        <StockLevels isSuperAdmin={profile.role === "super-admin"} />
      </TabsContent>
      <TabsContent value="register" className="p-4">
        <DailyStockRegister />
      </TabsContent>
      <TabsContent value="movements" className="p-4">
        <StockMovements />
      </TabsContent>
      <TabsContent value="counts" className="p-4">
        <StockCounts />
      </TabsContent>
    </Tabs>
  )
}

// ---------------------------------------------------------------------------
// Stock levels + actions
// ---------------------------------------------------------------------------

type ActionKind = "waste" | "adjust" | "count" | null

type PendingPurchase = {
  _id: Id<"purchases">
  purchaseNumber: string
  supplierName: string
  status: string
  totalCents: number
  paymentStatus: string
  _creationTime: number
}

type PurchaseDetails = {
  purchase: PendingPurchase
  items: {
    _id: Id<"purchaseItems">
    productName: string
    quantity: number
    receivedQty?: number
    returnedQty?: number
    shortQty?: number
    damagedQty?: number
    unitCostCents: number
    lineTotalCents: number
  }[]
}

function alertStatus(row: StockRow): "low" | "almost" | "ok" | "none" {
  if (row.lowStockThreshold === undefined) return "none"
  if (row.systemQty < row.lowStockThreshold) return "low"
  if (row.systemQty < row.lowStockThreshold * 2) return "almost"
  return "ok"
}

function StockLevels({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const stock = useQuery(api.stock.listStock, {})
  const [categoryFilter, setCategoryFilter] = React.useState("all")
  const [brandFilter, setBrandFilter] = React.useState("all")
  const [alertFilter, setAlertFilter] = React.useState("all")
  const allPurchases = useQuery(api.purchases.listPurchases, {
    limit: 200,
  }) as PendingPurchase[] | undefined
  // Only orders still awaiting (more) stock can be received.
  const pendingPurchases =
    allPurchases === undefined
      ? undefined
      : allPurchases.filter(
          (p) => p.status === "pending" || p.status === "partially_received",
        )
  const [poOpen, setPoOpen] = React.useState(false)
  const [poId, setPoId] = React.useState("")
  const [poPending, setPoPending] = React.useState(false)
  // Per-line receive quantities: good stock, arrived-broken, never-arrived.
  const [recvGood, setRecvGood] = React.useState<Record<string, string>>({})
  const [recvDamaged, setRecvDamaged] = React.useState<Record<string, string>>({})
  const [recvShort, setRecvShort] = React.useState<Record<string, string>>({})
  const [recvNotes, setRecvNotes] = React.useState<Record<string, string>>({})
  const [recvComment, setRecvComment] = React.useState("")
  const [recvError, setRecvError] = React.useState<string | null>(null)
  const poDetails = useQuery(
    api.purchases.purchaseDetails,
    poOpen && poId !== ""
      ? { purchaseId: poId as Id<"purchases"> }
      : "skip",
  ) as PurchaseDetails | null | undefined
  const receiveWholePurchase = useMutation(api.purchases.receivePurchase)
  const addStock = useMutation(api.stock.addStock)
  const [action, setAction] = React.useState<ActionKind>(null)
  const [selected, setSelected] = React.useState<StockRow | null>(null)
  const [qty, setQty] = React.useState("")
  const [reason, setReason] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const recordWaste = useMutation(api.stock.recordWaste)
  const adjustStock = useMutation(api.stock.adjustStock)
  const recordStockCounts = useMutation(api.stock.recordStockCounts)
  const setThreshold = useMutation(api.stock.setLowStockThreshold)

  // Add-stock dialog — super-admin only ad-hoc inbound.
  const [addOpen, setAddOpen] = React.useState(false)
  const [addProductId, setAddProductId] = React.useState("")
  const [addQty, setAddQty] = React.useState("")
  const [addCost, setAddCost] = React.useState("")
  const [addReason, setAddReason] = React.useState("")
  const [addError, setAddError] = React.useState<string | null>(null)
  const [addPending, setAddPending] = React.useState(false)
  const products = useQuery(
    api.catalog.listProducts,
    isSuperAdmin ? { includeInactive: false } : "skip",
  ) as
    | { _id: Id<"products">; name: string; sku?: string; trackStock: boolean }[]
    | undefined

  const openAction = (kind: Exclude<ActionKind, null>, row: StockRow) => {
    setSelected(row)
    setQty("")
    setReason("")
    setError(null)
    setAction(kind)
  }

  const submit = async () => {
    if (selected === null || action === null) return
    setError(null)
    setPending(true)
    try {
      const n = Number(qty)
      if (!Number.isInteger(n) || n < 0) {
        setError("Enter a whole number quantity")
        return
      }
      if (action === "waste") {
        if (n <= 0) {
          setError("Quantity must be positive")
          return
        }
        if (reason.trim() === "") {
          setError("Reason is required")
          return
        }
        await recordWaste({
          productId: selected.productId,
          quantity: n,
          reason: reason.trim(),
        })
        toast.success(`Recorded waste for ${selected.productName}`)
      } else if (action === "adjust") {
        await adjustStock({
          productId: selected.productId,
          newSystemQty: n,
          reason: reason.trim() || "manual adjustment",
        })
        toast.success(`Adjusted ${selected.productName} to ${n}`)
      } else {
        await recordStockCounts({
          counts: [{ productId: selected.productId, countedQty: n }],
        })
        toast.success(`Stock count recorded for ${selected.productName}`)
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

  // Remaining physical units still expected on a purchase line.
  const recvRemaining = (item: PurchaseDetails["items"][number]) =>
    item.quantity - (item.receivedQty ?? 0) - (item.shortQty ?? 0)

  const numOr = (raw: string | undefined) => {
    if (raw === undefined || raw.trim() === "") return null
    const n = Number(raw)
    return Number.isInteger(n) && n >= 0 ? n : Number.NaN
  }

  const receivePurchaseOrder = async () => {
    if (poId === "" || poDetails == null) return
    setRecvError(null)
    const items: {
      itemId: Id<"purchaseItems">
      quantity: number
      damagedQty?: number
      shortQty?: number
      note?: string
    }[] = []
    for (const item of poDetails.items) {
      const remaining = recvRemaining(item)
      if (remaining <= 0) continue
      const damaged = numOr(recvDamaged[item._id]) ?? 0
      const short = numOr(recvShort[item._id]) ?? 0
      if (Number.isNaN(damaged) || Number.isNaN(short)) {
        setRecvError(`${item.productName}: quantities must be whole numbers`)
        return
      }
      // Blank received qty means "the rest, minus broken/short".
      const goodRaw = numOr(recvGood[item._id])
      const good =
        goodRaw === null
          ? Math.max(0, remaining - damaged - short)
          : goodRaw
      if (Number.isNaN(good)) {
        setRecvError(`${item.productName}: quantities must be whole numbers`)
        return
      }
      if (good + damaged + short > remaining) {
        setRecvError(
          `${item.productName}: received + broken + not received can't exceed ${remaining} remaining`,
        )
        return
      }
      const note = recvNotes[item._id]?.trim()
      if (good + damaged + short > 0 || (note !== undefined && note !== "")) {
        items.push({
          itemId: item._id,
          quantity: good,
          damagedQty: damaged > 0 ? damaged : undefined,
          shortQty: short > 0 ? short : undefined,
          note: note === "" ? undefined : note,
        })
      }
    }
    if (items.length === 0) {
      setRecvError("Enter a quantity for at least one item")
      return
    }
    setPoPending(true)
    try {
      await receiveWholePurchase({
        purchaseId: poId as Id<"purchases">,
        note: recvComment.trim() || undefined,
        items,
      })
      toast.success("Purchase received — stock updated")
      setPoOpen(false)
      setPoId("")
    } catch (cause) {
      const msg = errorText(cause)
      setRecvError(msg)
      toast.error(msg)
    } finally {
      setPoPending(false)
    }
  }

  const submitAddStock = async () => {
    setAddError(null)
    const q = Number(addQty)
    if (addProductId === "") {
      setAddError("Pick a product")
      return
    }
    if (!Number.isInteger(q) || q <= 0) {
      setAddError("Quantity must be a positive whole number")
      return
    }
    if (addReason.trim() === "") {
      setAddError("A reason is required")
      return
    }
    const cost = parseCents(addCost)
    if (addCost.trim() !== "" && cost === null) {
      setAddError("Unit cost must be a valid amount")
      return
    }
    setAddPending(true)
    try {
      await addStock({
        productId: addProductId as Id<"products">,
        quantity: q,
        unitCostCents: cost ?? undefined,
        reason: addReason.trim(),
      })
      toast.success(`Added ${q} to stock`)
      setAddOpen(false)
      setAddProductId("")
      setAddQty("")
      setAddCost("")
      setAddReason("")
    } catch (cause) {
      const msg = errorText(cause)
      setAddError(msg)
      toast.error(msg)
    } finally {
      setAddPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<StockRow>[]>(
    () => [
      {
        accessorKey: "productName",
        header: "Product",
        cell: ({ row }) => (
          <div className="flex items-center gap-2.5">
            {row.original.imageUrl ? (
              <img
                src={row.original.imageUrl}
                alt={row.original.productName}
                className="size-9 shrink-0 rounded-md border object-cover"
              />
            ) : (
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground">
                <IconPackageExport className="size-4" />
              </div>
            )}
            <div className="flex min-w-0 flex-col gap-1">
              <span className="font-semibold">{row.original.productName}</span>
              <div className="flex gap-0.5">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6 text-muted-foreground hover:text-amber-600"
                      onClick={() => openAction("waste", row.original)}
                    >
                      <IconPackageExport className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Record waste</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6 text-muted-foreground hover:text-primary"
                      onClick={() => openAction("adjust", row.original)}
                    >
                      <IconPencil className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Adjust stock</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6 text-muted-foreground hover:text-emerald-600"
                      onClick={() => openAction("count", row.original)}
                    >
                      <IconClipboardList className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Physical count</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </div>
        ),
      },
      {
        accessorKey: "sku",
        header: "SKU",
        cell: ({ row }) => row.original.sku ?? "—",
      },
      {
        accessorKey: "brand",
        header: "Brand",
        cell: ({ row }) => row.original.brand ?? "—",
      },
      {
        accessorKey: "categoryName",
        header: "Category",
        cell: ({ row }) => row.original.categoryName,
      },
      {
        accessorKey: "systemQty",
        header: "System qty",
        cell: ({ row }) => (
          <span className="font-mono font-semibold">
            {row.original.systemQty}
          </span>
        ),
      },
      {
        id: "alert",
        header: "Alert",
        accessorFn: (row) => row.lowStockThreshold ?? -1,
        cell: ({ row }) => {
          const r = row.original
          if (r.lowStockThreshold === undefined) return "—"
          const status = alertStatus(r)
          const badge =
            status === "low" ? (
              <Badge variant="destructive">Low</Badge>
            ) : status === "almost" ? (
              <Badge className="border-amber-500/40 bg-amber-500/10 text-amber-600">
                Almost
              </Badge>
            ) : (
              <Badge variant="secondary">OK</Badge>
            )
          return (
            <span className="flex flex-col items-start gap-1">
              {badge}
              <ThresholdInput
                value={r.lowStockThreshold}
                onSave={(v) =>
                  setThreshold({
                    productId: r.productId,
                    threshold: v,
                  }).catch((cause) => toast.error(errorText(cause)))
                }
              />
            </span>
          )
        },
      },
      {
        accessorKey: "physicalQty",
        header: "Physical qty",
        cell: ({ row }) => row.original.physicalQty ?? "—",
      },
      {
        id: "variance",
        header: "Variance",
        accessorFn: (row) => row.variance ?? 0,
        cell: ({ row }) => {
          const v = row.original.variance
          if (v === undefined) return "—"
          return (
            <Badge variant={v === 0 ? "secondary" : v > 0 ? "default" : "destructive"}>
              {v > 0 ? `+${v}` : v}
            </Badge>
          )
        },
      },
      {
        accessorKey: "lastCountedAt",
        header: "Last count",
        cell: ({ row }) => formatDateTime(row.original.lastCountedAt),
      },
    ],
    [],
  )

  if (stock === undefined) return <p className="text-muted-foreground">Loading…</p>

  const categories = [...new Map(stock.map((r) => [r.categoryId, r.categoryName])).entries()]
  const brands = [...new Set(stock.map((r) => r.brand).filter((b): b is string => b !== undefined && b !== ""))].sort()
  const filteredStock = stock.filter(
    (r) =>
      (categoryFilter === "all" || r.categoryId === categoryFilter) &&
      (brandFilter === "all" || r.brand === brandFilter) &&
      (alertFilter === "all" || alertStatus(r) === alertFilter),
  )
  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-foreground">
          Purchases awaiting receipt
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin ? (
            <Button className="gap-2" onClick={() => setAddOpen(true)}>
              <IconPackageExport className="size-4" />
              Add stock
            </Button>
          ) : null}
          <Button
            variant="outline"
            className="gap-2"
            onClick={() => {
              setPoId("")
              setPoOpen(true)
            }}
          >
            <IconTruckDelivery className="size-4" />
            Receive purchase
          </Button>
        </div>
      </div>
      {pendingPurchases === undefined ? (
        <p className="text-xs text-muted-foreground">Loading purchases…</p>
      ) : pendingPurchases.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
          No purchases waiting to be received.
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {pendingPurchases.map((p) => (
            <button
              key={p._id}
              type="button"
              onClick={() => {
                setPoId(p._id)
                setPoOpen(true)
              }}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border bg-card px-3.5 py-2.5 text-left transition-colors hover:border-primary/50 hover:bg-accent/40"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-foreground">
                  {p.purchaseNumber}
                  <span className="ml-2 text-xs font-semibold text-muted-foreground">
                    {p.supplierName}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatCents(p.totalCents)} ·{" "}
                  {p.status === "partially_received"
                    ? "partially received"
                    : "not received"}
                </p>
              </div>
              <Badge
                variant={
                  p.status === "partially_received" ? "outline" : "secondary"
                }
                className="shrink-0"
              >
                {p.status === "partially_received" ? "Partial" : "Pending"}
              </Badge>
            </button>
          ))}
        </div>
      )}
      <EntityTable
        data={filteredStock}
        columns={columns}
        getRowId={(r) => r.productId}
        selectable
        defaultHiddenColumns={["sku", "brand", "lastCountedAt"]}
        filters={[
          {
            id: "category",
            label: "Category",
            value: categoryFilter,
            onChange: setCategoryFilter,
            options: [
              { value: "all", label: "All categories" },
              ...categories.map(([id, name]) => ({ value: id, label: name })),
            ],
          },
          {
            id: "brand",
            label: "Brand",
            value: brandFilter,
            onChange: setBrandFilter,
            options: [
              { value: "all", label: "All brands" },
              ...brands.map((b) => ({ value: b, label: b })),
            ],
          },
          {
            id: "alert",
            label: "Alert",
            value: alertFilter,
            onChange: setAlertFilter,
            options: [
              { value: "all", label: "All levels" },
              { value: "low", label: "Low" },
              { value: "almost", label: "Almost" },
              { value: "ok", label: "OK" },
              { value: "none", label: "No threshold" },
            ],
          },
        ]}
        emptyMessage="No received stock yet — receive a purchase order to add stock."
      />

      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {action === "waste" && "Record waste"}
              {action === "adjust" && "Adjust stock"}
              {action === "count" && "Physical stock count"}
            </DialogTitle>
            <DialogDescription>
              {selected?.productName} — system qty {selected?.systemQty}
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="s-qty">
                {action === "adjust"
                  ? "New system quantity"
                  : action === "count"
                    ? "Counted quantity"
                    : "Quantity"}
              </Label>
              <Input
                id="s-qty"
                inputMode="numeric"
                value={qty}
                onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))}
                required
                disabled={pending}
              />
            </div>
            {action !== "count" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="s-reason">
                  {action === "waste" ? "Reason" : "Note (optional)"}
                </Label>
                <Input
                  id="s-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  required={action === "waste"}
                  disabled={pending}
                />
              </div>
            ) : null}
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
                {pending ? "Saving…" : "Confirm"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Receive a pending purchase order into stock */}
      <Dialog
        open={poOpen}
        onOpenChange={(open) => {
          setPoOpen(open)
          if (!open) setPoId("")
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Receive purchase</DialogTitle>
            <DialogDescription>
              Enter what actually arrived per line: good stock, broken units
              (written off as waste) and units that never arrived (written
              off). Blank received qty means the rest, minus broken/short.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label>Purchase order</Label>
              <Select
                value={poId}
                onValueChange={(v) => {
                  setPoId(v)
                  setRecvGood({})
                  setRecvDamaged({})
                  setRecvShort({})
                  setRecvNotes({})
                  setRecvComment("")
                  setRecvError(null)
                }}
                disabled={poPending}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a pending purchase…" />
                </SelectTrigger>
                <SelectContent>
                  {(pendingPurchases ?? []).map((p) => (
                    <SelectItem key={p._id} value={p._id}>
                      {p.purchaseNumber} · {p.supplierName} ·{" "}
                      {formatCents(p.totalCents)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {pendingPurchases !== undefined &&
              pendingPurchases.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No pending purchases — create one in Purchases first.
                </p>
              ) : null}
            </div>

            {poDetails === undefined ? null : poDetails === null ? (
              <p className="text-sm text-muted-foreground">
                Purchase not found.
              </p>
            ) : (
              <div className="rounded-xl border">
                <div className="border-b px-3 py-2 text-xs font-black uppercase tracking-wider text-muted-foreground">
                  Items · {poDetails.purchase.purchaseNumber} ·{" "}
                  {poDetails.purchase.supplierName}
                </div>
                <ul className="max-h-96 divide-y overflow-y-auto">
                  {poDetails.items.map((item) => {
                    const remaining = recvRemaining(item)
                    const done = remaining <= 0
                    return (
                      <li
                        key={item._id}
                        className="flex flex-col gap-2 px-3 py-2 text-sm"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">
                            {item.productName}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {done
                              ? "complete"
                              : `${remaining} of ${item.quantity} remaining`}{" "}
                            · {formatCents(item.unitCostCents)} each
                          </span>
                        </div>
                        {done ? null : (
                          <div className="grid grid-cols-[1fr_1fr_1fr_1.4fr] items-center gap-2">
                            <label className="flex flex-col gap-0.5 text-[10px] font-black uppercase tracking-wide text-muted-foreground">
                              Received
                              <Input
                                inputMode="numeric"
                                className="h-8 text-right"
                                placeholder={String(remaining)}
                                value={recvGood[item._id] ?? ""}
                                onChange={(e) =>
                                  setRecvGood((prev) => ({
                                    ...prev,
                                    [item._id]: e.target.value.replace(/\D/g, ""),
                                  }))
                                }
                                disabled={poPending}
                              />
                            </label>
                            <label className="flex flex-col gap-0.5 text-[10px] font-black uppercase tracking-wide text-muted-foreground">
                              Broken
                              <Input
                                inputMode="numeric"
                                className="h-8 text-right"
                                placeholder="0"
                                value={recvDamaged[item._id] ?? ""}
                                onChange={(e) =>
                                  setRecvDamaged((prev) => ({
                                    ...prev,
                                    [item._id]: e.target.value.replace(/\D/g, ""),
                                  }))
                                }
                                disabled={poPending}
                              />
                            </label>
                            <label className="flex flex-col gap-0.5 text-[10px] font-black uppercase tracking-wide text-muted-foreground">
                              Not received
                              <Input
                                inputMode="numeric"
                                className="h-8 text-right"
                                placeholder="0"
                                value={recvShort[item._id] ?? ""}
                                onChange={(e) =>
                                  setRecvShort((prev) => ({
                                    ...prev,
                                    [item._id]: e.target.value.replace(/\D/g, ""),
                                  }))
                                }
                                disabled={poPending}
                              />
                            </label>
                            <label className="flex flex-col gap-0.5 text-[10px] font-black uppercase tracking-wide text-muted-foreground">
                              Note
                              <Input
                                className="h-8"
                                placeholder="e.g. 2 smashed, 1 never delivered…"
                                value={recvNotes[item._id] ?? ""}
                                onChange={(e) =>
                                  setRecvNotes((prev) => ({
                                    ...prev,
                                    [item._id]: e.target.value,
                                  }))
                                }
                                disabled={poPending}
                              />
                            </label>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
                <div className="flex items-center justify-between border-t px-3 py-2 text-sm font-black">
                  <span>Total</span>
                  <span>{formatCents(poDetails.purchase.totalCents)}</span>
                </div>
              </div>
            )}

            {poId !== "" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="recv-comment">Overall note (optional)</Label>
                <Input
                  id="recv-comment"
                  value={recvComment}
                  onChange={(e) => setRecvComment(e.target.value)}
                  placeholder="e.g. supplier short-shipped this delivery…"
                  disabled={poPending}
                />
              </div>
            ) : null}
            {recvError ? (
              <p role="alert" className="text-sm text-destructive">
                {recvError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPoOpen(false)}
                disabled={poPending}
              >
                Cancel
              </Button>
              <Button
                onClick={() => void receivePurchaseOrder()}
                disabled={poPending || poId === "" || poDetails == null}
              >
                {poPending ? "Receiving…" : "Receive into stock"}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add stock — super-admin only ad-hoc inbound */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add stock</DialogTitle>
            <DialogDescription>
              Super-admin only — adds units directly to stock without a
              purchase order. A reason is required and recorded in the stock
              movements.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitAddStock()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label>Product</Label>
              <Select
                value={addProductId}
                onValueChange={setAddProductId}
                disabled={addPending}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a product…" />
                </SelectTrigger>
                <SelectContent>
                  {(products ?? [])
                    .filter((p) => p.trackStock)
                    .map((p) => (
                      <SelectItem key={p._id} value={p._id}>
                        {p.name}
                        {p.sku ? ` · ${p.sku}` : ""}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="add-qty">Quantity</Label>
                <Input
                  id="add-qty"
                  inputMode="numeric"
                  value={addQty}
                  onChange={(e) =>
                    setAddQty(e.target.value.replace(/\D/g, ""))
                  }
                  required
                  disabled={addPending}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="add-cost">Unit cost (KES, optional)</Label>
                <Input
                  id="add-cost"
                  inputMode="decimal"
                  value={addCost}
                  onChange={(e) => setAddCost(e.target.value)}
                  disabled={addPending}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="add-reason">Reason</Label>
              <Input
                id="add-reason"
                value={addReason}
                onChange={(e) => setAddReason(e.target.value)}
                placeholder="e.g. opening stock, stock found in store room…"
                required
                disabled={addPending}
              />
            </div>
            {addError ? (
              <p role="alert" className="text-sm text-destructive">
                {addError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
                disabled={addPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={addPending}>
                {addPending ? "Adding…" : "Add to stock"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// Inline editable low-stock threshold — saves on blur/Enter when changed.
function ThresholdInput({
  value,
  onSave,
}: {
  value: number | undefined
  onSave: (v: number | null) => void
}) {
  const [text, setText] = React.useState(value?.toString() ?? "")
  React.useEffect(() => {
    setText(value?.toString() ?? "")
  }, [value])

  const commit = () => {
    const trimmed = text.trim()
    const next = trimmed === "" ? null : Number(trimmed)
    if (next !== null && (!Number.isInteger(next) || next < 0)) {
      toast.error("Enter a whole number, or leave empty to clear")
      setText(value?.toString() ?? "")
      return
    }
    if ((next ?? undefined) === value) return
    onSave(next)
  }

  return (
    <Input
      inputMode="numeric"
      className="h-6 w-16 px-1.5 text-[11px]"
      placeholder="alert ≤"
      value={text}
      onChange={(e) => setText(e.target.value.replace(/\D/g, ""))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur()
      }}
    />
  )
}

// ---------------------------------------------------------------------------
// Movements
// ---------------------------------------------------------------------------

type Movement = {
  _id: Id<"stockMovements">
  productName: string
  type: string
  quantity: number
  unitCostCents?: number
  reason?: string
  createdByName: string
  _creationTime: number
}

function StockMovements() {
  const movements = useQuery(api.stock.stockMovements, { limit: 300 }) as
    | Movement[]
    | undefined
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  const filtered = (movements ?? []).filter(
    (m) =>
      !hasDateHourFilter(dateHour) ||
      matchesDateHour(m._creationTime, dateHour),
  )

  const columns = React.useMemo<EntityColumnDef<Movement>[]>(
    () => [
      {
        accessorKey: "_creationTime",
        header: "When",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      { accessorKey: "productName", header: "Product" },
      {
        accessorKey: "type",
        header: "Type",
        cell: ({ row }) => <Badge variant="secondary">{row.original.type}</Badge>,
      },
      {
        accessorKey: "quantity",
        header: "Qty",
        cell: ({ row }) => (
          <span
            className={
              row.original.quantity > 0 ? "text-emerald-600" : "text-destructive"
            }
          >
            {row.original.quantity > 0 ? `+${row.original.quantity}` : row.original.quantity}
          </span>
        ),
      },
      {
        accessorKey: "unitCostCents",
        header: "Unit cost",
        cell: ({ row }) => formatCents(row.original.unitCostCents),
      },
      { accessorKey: "reason", header: "Reason", cell: ({ row }) => row.original.reason ?? "—" },
      { accessorKey: "createdByName", header: "By" },
    ],
    [],
  )

  if (movements === undefined) return <p className="text-muted-foreground">Loading…</p>
  return (
    <EntityTable
      data={filtered}
      columns={columns}
      getRowId={(m) => m._id}
      selectable
      defaultHiddenColumns={["unitCostCents"]}
      topFilters={
        <DateHourControls
          value={dateHour}
          onChange={(patch) =>
            setDateHour((prev) => ({ ...prev, ...patch }))
          }
          variant="light"
        />
      }
      emptyMessage="No stock movements yet."
    />
  )
}

// ---------------------------------------------------------------------------
// Stock counts
// ---------------------------------------------------------------------------

type Count = {
  _id: Id<"stockCounts">
  productName: string
  countedQty: number
  systemQtyAtCount: number
  variance: number
  countedByName: string
  _creationTime: number
}

function StockCounts() {
  const counts = useQuery(api.stock.listStockCounts, { limit: 300 }) as
    | Count[]
    | undefined
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  const filtered = (counts ?? []).filter(
    (c) =>
      !hasDateHourFilter(dateHour) ||
      matchesDateHour(c._creationTime, dateHour),
  )

  const columns = React.useMemo<EntityColumnDef<Count>[]>(
    () => [
      {
        accessorKey: "_creationTime",
        header: "When",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      { accessorKey: "productName", header: "Product" },
      { accessorKey: "countedQty", header: "Counted" },
      { accessorKey: "systemQtyAtCount", header: "System (at count)" },
      {
        accessorKey: "variance",
        header: "Variance",
        cell: ({ row }) => (
          <Badge
            variant={
              row.original.variance === 0
                ? "secondary"
                : row.original.variance > 0
                  ? "default"
                  : "destructive"
            }
          >
            {row.original.variance > 0 ? `+${row.original.variance}` : row.original.variance}
          </Badge>
        ),
      },
      { accessorKey: "countedByName", header: "Counted by" },
    ],
    [],
  )

  if (counts === undefined) return <p className="text-muted-foreground">Loading…</p>
  return (
    <EntityTable
      data={filtered}
      columns={columns}
      getRowId={(c) => c._id}
      selectable
      defaultHiddenColumns={["countedByName"]}
      topFilters={
        <DateHourControls
          value={dateHour}
          onChange={(patch) =>
            setDateHour((prev) => ({ ...prev, ...patch }))
          }
          variant="light"
        />
      }
      emptyMessage="No stock counts recorded yet."
    />
  )
}

