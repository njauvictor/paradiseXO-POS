
import * as React from "react"
import { useConvex, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconChefHat,
  IconLoader2,
  IconClock,
  IconCheck,
  IconUser,
  IconChevronRight,
  IconSearch,
  IconX,
  IconBan,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents, formatDateTime } from "#/lib/format"
import { cn } from "#/lib/utils"
import { printDispatchBatchByIds } from "#/lib/slipPrint"
import type {
  PosOrder,
  PosOrderItem,
  PosProduct,
  PosWaiterQueueGroup,
} from "#/components/pos/posShared"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"


// localStorage key remembering which waiter's dispatch modal was open.
const OPEN_WAITER_KEY = "pos:open-dispatch-waiter"

// One dispatch call = all selected items belonging to a single order.
type DispatchTarget = {
  order: PosOrder
  itemIds: Id<"orderItems">[]
}
// --------------------------------------------------
// Error handling
// --------------------------------------------------

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)

  console.error(cause)
  return "Something went wrong. Please try again."
}

// --------------------------------------------------
// Dispatch Queue
// --------------------------------------------------

export function DispatchQueue({
  sessionToken,
}: {
  sessionToken?: string
}) {
  const waiterGroups = useQuery(
    api.orders.counterQueueByWaiter,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosWaiterQueueGroup[] | undefined

  const convex = useConvex()
  const dispatchOrderItems = useMutation(api.sales.dispatchOrderItems)
  const cancelOrderItem = useMutation(api.sales.cancelOrderItem)

  const [search, setSearch] = React.useState("")
  const [waiterFilter, setWaiterFilter] = React.useState<string>("all")
  const [sortBy, setSortBy] = React.useState<"oldest" | "name" | "total">(
    "oldest",
  )
  // The open modal tracks a waiter id — the group itself is derived from the
  // live query so dispatches/cancels reflect instantly. The id is persisted
  // so a lock/logout + re-login reopens the same modal (unless it was
  // closed first, which clears the key).
  const [selectedStaffId, setSelectedStaffIdState] =
    React.useState<Id<"staffAccounts"> | null>(() => {
      try {
        const saved = window.localStorage.getItem(OPEN_WAITER_KEY)
        return saved !== null ? (saved as Id<"staffAccounts">) : null
      } catch {
        return null
      }
    })
  const setSelectedStaffId = React.useCallback(
    (id: Id<"staffAccounts"> | null) => {
      setSelectedStaffIdState(id)
      try {
        if (id === null) window.localStorage.removeItem(OPEN_WAITER_KEY)
        else window.localStorage.setItem(OPEN_WAITER_KEY, id)
      } catch {
        // Storage unavailable
      }
    },
    [],
  )
  const selectedWaiter =
    waiterGroups?.find((g) => g.staffId === selectedStaffId) ?? null

  // If the remembered waiter no longer has anything awaiting dispatch
  // (e.g. another terminal cleared the queue), drop the stale key.
  React.useEffect(() => {
    if (
      selectedStaffId !== null &&
      waiterGroups !== undefined &&
      !waiterGroups.some((g) => g.staffId === selectedStaffId)
    ) {
      setSelectedStaffId(null)
    }
  }, [selectedStaffId, waiterGroups, setSelectedStaffId])
  const [cancelTarget, setCancelTarget] = React.useState<{
    order: PosOrder
    item: PosOrderItem
  } | null>(null)
  const [cancelReason, setCancelReason] = React.useState("")
  const [pendingCancel, setPendingCancel] = React.useState(false)

  const [pendingAll, setPendingAll] = React.useState(false)

  // Product catalog for the waiter modal — photos plus unit/size info so the
  // counter can see exactly how each item must be fulfilled.
  const products = useQuery(
    api.catalog.posProducts,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosProduct[] | undefined

  const productById = React.useMemo(() => {
    const map = new Map<string, PosProduct>()
    for (const p of products ?? []) map.set(p._id, p)
    return map
  }, [products])

  // Dispatch item batches sequentially — one mutation call per order.
  const dispatchTargets = async (
    targets: DispatchTarget[],
    waiterName: string,
  ) => {
    setPendingAll(true)
    const attempted = targets.reduce((s, t) => s + t.itemIds.length, 0)
    let ok = 0
    const dispatchedOrderIds: Id<"orders">[] = []
    try {
      for (const t of targets) {
        try {
          const res = await dispatchOrderItems({
            sessionToken,
            orderId: t.order._id,
            itemIds: t.itemIds,
          })
          ok += res.dispatched
          if (res.dispatched > 0) dispatchedOrderIds.push(t.order._id)
        } catch (cause) {
          toast.error(errorText(cause))
        }
      }
      // One print job: every order's ORDER slip + a single DISPATCH docket.
      if (dispatchedOrderIds.length > 0) {
        void printDispatchBatchByIds(
          convex,
          dispatchedOrderIds,
          sessionToken,
        ).catch(() => {})
      }
      if (ok === attempted) {
        toast.success(`${waiterName}: ${ok} item(s) dispatched`)
      } else {
        toast.warning(`${waiterName}: ${ok}/${attempted} item(s) dispatched`)
      }
    } finally {
      setPendingAll(false)
    }
  }

  // Cancel a single item that hasn't been dispatched yet.
  const confirmCancel = async () => {
    if (cancelTarget === null) return
    const target = cancelTarget
    setPendingCancel(true)
    try {
      await cancelOrderItem({
        sessionToken,
        orderId: target.order._id,
        itemId: target.item._id,
        reason: cancelReason.trim() !== "" ? cancelReason.trim() : undefined,
      })
      toast.success(
        `${target.item.productName} cancelled from ${target.order.orderNumber}`,
      )
      setCancelTarget(null)
      setCancelReason("")
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPendingCancel(false)
    }
  }

  // Live filter — matches waiter name or any order number / table.
  const q = search.trim().toLowerCase()
  const filteredGroups = React.useMemo(() => {
    if (waiterGroups === undefined) return undefined
    return waiterGroups.filter((g) => {
      if (waiterFilter !== "all" && g.staffId !== waiterFilter) return false
      if (q === "") return true
      return (
        g.waiterName.toLowerCase().includes(q) ||
        g.orders.some(
          (o) =>
            o.orderNumber.toLowerCase().includes(q) ||
            (o.tableNumber != null &&
              String(o.tableNumber).includes(q.replace(/^t/i, ""))),
        )
      )
    })
  }, [waiterGroups, q, waiterFilter])

  // Sorted view of the filtered groups.
  const sortedGroups = React.useMemo(() => {
    if (filteredGroups === undefined) return undefined
    const list = [...filteredGroups]
    if (sortBy === "name") {
      list.sort((a, b) => a.waiterName.localeCompare(b.waiterName))
    } else if (sortBy === "total") {
      list.sort((a, b) => b.totalCents - a.totalCents)
    } else {
      list.sort((a, b) => a.oldestAt - b.oldestAt)
    }
    return list
  }, [filteredGroups, sortBy])

  // Waiter-name suggestions for the search dropdown.
  const suggestions = React.useMemo(() => {
    if (waiterGroups === undefined || q === "") return []
    const names = new Set<string>()
    for (const g of waiterGroups) {
      if (g.waiterName.toLowerCase().includes(q)) names.add(g.waiterName)
    }
    return [...names].slice(0, 6)
  }, [waiterGroups, q])

  // Loading
  if (waiterGroups === undefined || filteredGroups === undefined) {
    return (
      <div className="flex min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground">
        <IconLoader2 className="size-5 animate-spin" />
        Loading dispatch queue...
      </div>
    )
  }

  // Empty queue
  if (waiterGroups.length === 0) {
    return (
      <div className="flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 p-6 text-center">
        <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-emerald-500/10">
          <IconCheck className="size-6 text-emerald-600" />
        </div>

        <p className="font-bold">All orders dispatched</p>

        <p className="mt-1 text-sm text-muted-foreground">
          No orders are currently waiting.
        </p>
      </div>
    )
  }

  return (
    <>
          {/* Fast waiter search with suggestions + waiter filter */}
      <div className="mb-4 flex items-stretch gap-2">
      <div className="relative min-w-0 flex-1">
        <div className="flex items-center gap-2 rounded-xl border-2 border-zinc-200 bg-card px-3.5 py-2.5 shadow-sm transition-colors focus-within:border-emerald-500">
          <IconSearch className="size-5 shrink-0 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setSearch("")
              if (e.key === "Enter" && suggestions.length > 0) {
                const name = suggestions[0]
                const group = waiterGroups.find((g) => g.waiterName === name)
                if (group) {
                  setSelectedStaffId(group.staffId)
                  setSearch("")
                }
              }
            }}
            placeholder="Search waiter, order # or table…"
            className="w-full bg-transparent text-sm font-semibold outline-none placeholder:font-normal placeholder:text-muted-foreground"
          />
          {search !== "" ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-zinc-100 text-zinc-500 transition-colors hover:bg-zinc-200 hover:text-zinc-800"
              aria-label="Clear search"
            >
              <IconX className="size-3.5" />
            </button>
          ) : null}
        </div>

        {/* Suggestions dropdown */}
        {q !== "" && suggestions.length > 0 ? (
          <div className="absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-xl border bg-card shadow-xl">
            {suggestions.map((name) => {
              const group = waiterGroups.find((g) => g.waiterName === name)
              if (!group) return null
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setSelectedStaffId(group.staffId)
                    setSearch("")
                  }}
                  className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-emerald-500/10"
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-xs font-black text-white">
                    {name.trim().charAt(0).toUpperCase() || "?"}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-bold">
                    {name}
                  </span>
                  <span className="shrink-0 text-[11px] font-bold text-muted-foreground">
                    {group.orderCount} order{group.orderCount === 1 ? "" : "s"}
                  </span>
                  <IconChevronRight className="size-4 shrink-0 text-muted-foreground" />
                </button>
              )
            })}
          </div>
        ) : null}
      </div>

        {/* Waiter filter */}
        <div className="relative min-w-0 flex-1">
          <select
            value={waiterFilter}
            onChange={(e) => setWaiterFilter(e.target.value)}
            className="h-full w-full cursor-pointer appearance-none rounded-xl border-2 border-zinc-200 bg-card pl-3.5 pr-8 text-sm font-bold text-zinc-800 shadow-sm outline-none transition-colors focus:border-emerald-500"
          >
            <option value="all">All waiters</option>
            {waiterGroups.map((g) => (
              <option key={g.staffId} value={g.staffId}>
                {g.waiterName} ({g.orderCount})
              </option>
            ))}
          </select>
          <IconChevronRight className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 rotate-90 text-muted-foreground" />
        </div>

        {/* Sort */}
        <div className="relative min-w-0 flex-1">
          <select
            value={sortBy}
            onChange={(e) =>
              setSortBy(e.target.value as "oldest" | "name" | "total")
            }
            className={cn(
              "h-full w-full cursor-pointer appearance-none rounded-xl border-2 bg-card pl-3.5 pr-8 text-sm font-bold shadow-sm outline-none transition-colors",
              sortBy === "oldest"
                ? "border-orange-500/60 text-orange-700 focus:border-orange-500"
                : "border-zinc-200 text-zinc-800 focus:border-emerald-500",
            )}
          >
            <option value="oldest">Oldest first</option>
            <option value="name">Name A–Z</option>
            <option value="total">Highest total</option>
          </select>
          <IconChevronRight className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 rotate-90 text-muted-foreground" />
        </div>
      </div>

      {/* Waiter group cards */}
      {sortedGroups !== undefined && sortedGroups.length === 0 ? (
        <div className="flex min-h-32 flex-col items-center justify-center rounded-xl border border-dashed bg-muted/20 p-6 text-center">
          <p className="text-sm font-bold">
            No waiters match
            {q !== "" ? ` “${search}”` : ""}
            {waiterFilter !== "all" ? " the selected waiter" : ""}
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch("")
              setWaiterFilter("all")
            }}
            className="mt-2 cursor-pointer text-xs font-bold text-emerald-700 underline underline-offset-2 hover:text-emerald-600"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {(sortedGroups ?? []).map((group) => (
            <WaiterCard
              key={group.staffId}
              group={group}
              onOpen={() => setSelectedStaffId(group.staffId)}
            />
          ))}
        </div>
      )}

      {/* Waiter grouped modal */}
      <WaiterDispatchDialog
        group={selectedWaiter}
        productById={productById}
        pendingAll={pendingAll}
        onClose={() => setSelectedStaffId(null)}
        onDispatchTargets={(targets) => {
          if (selectedWaiter) {
            void dispatchTargets(targets, selectedWaiter.waiterName)
          }
        }}
        onRequestCancel={(order, item) => {
          setCancelReason("")
          setCancelTarget({ order, item })
        }}
      />

      {/* Cancel item dialog */}
      <CancelOrderDialog
        target={cancelTarget}
        reason={cancelReason}
        pending={pendingCancel}
        onReasonChange={setCancelReason}
        onClose={() => {
          if (!pendingCancel) {
            setCancelTarget(null)
            setCancelReason("")
          }
        }}
        onConfirm={() => void confirmCancel()}
      />
    </>
  )
}

// --------------------------------------------------
// Waiter Group Card — all of one waiter's orders
// --------------------------------------------------

function WaiterCard({
  group,
  onOpen,
}: {
  group: PosWaiterQueueGroup
  onOpen: () => void
}) {
  const initial = group.waiterName.trim().charAt(0).toUpperCase() || "?"

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative min-w-0 cursor-pointer overflow-hidden rounded-xl border-2 border-orange-500 bg-orange-500/10 text-left shadow-xl transition-all duration-200 hover:z-20 hover:scale-105 hover:border-emerald-500 hover:bg-emerald-500/10 hover:shadow-xl active:scale-100"
    >
      <div className="p-3">
        {/* Waiter identity */}
        <div className="flex items-center gap-2.5">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-lg font-black text-white transition-transform duration-200 group-hover:scale-110 group-hover:bg-emerald-600">
            {initial}
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-2xl font-black leading-tight tracking-tight text-emerald-700">
              {group.waiterName}
            </p>
            <p className="mt-1 truncate text-xs font-bold text-muted-foreground">
              {group.orderCount} order{group.orderCount === 1 ? "" : "s"}
              {" · "}
              {group.itemCount} item{group.itemCount === 1 ? "" : "s"}
            </p>
          </div>

          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 transition-all group-hover:bg-emerald-500 group-hover:text-white">
            <IconChevronRight className="size-5" />
          </div>
        </div>

        {/* Order numbers preview */}
        <div className="mt-2.5 flex flex-wrap gap-1">
          {group.orders.slice(0, 4).map((o) => (
            <span
              key={o._id}
              className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground"
            >
              {o.orderNumber}
              {o.tableNumber ? ` · T${o.tableNumber}` : ""}
            </span>
          ))}
          {group.orders.length > 4 ? (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-bold text-muted-foreground">
              +{group.orders.length - 4} more
            </span>
          ) : null}
        </div>

        <Separator className="my-3" />

        {/* Total */}
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
            Combined total
          </p>
          <p className="text-lg font-black tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatCents(group.totalCents)}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 border-t bg-muted/20 px-3 py-2 text-[10px] text-muted-foreground">
        <IconClock className="size-3" />
        Oldest: {formatDateTime(group.oldestAt)}
      </div>
    </button>
  )
}

// --------------------------------------------------
// Waiter Grouped Modal — every order under one waiter
// --------------------------------------------------

function WaiterDispatchDialog({
  group,
  productById,
  pendingAll,
  onClose,
  onDispatchTargets,
  onRequestCancel,
}: {
  group: PosWaiterQueueGroup | null
  productById: Map<string, PosProduct>
  pendingAll: boolean
  onClose: () => void
  onDispatchTargets: (targets: DispatchTarget[]) => void
  onRequestCancel: (order: PosOrder, item: PosOrderItem) => void
}) {
  const busy = pendingAll

  // Per-ITEM tick selection — reset whenever a different waiter opens.
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set())
  React.useEffect(() => {
    setSelectedIds(new Set())
  }, [group?.staffId])

  // Flatten every awaiting item across the waiter's orders, keeping the
  // order it belongs to for dispatch grouping and context display.
  const flatItems = React.useMemo(
    () =>
      (group?.orders ?? []).flatMap((order) =>
        order.items.map((item) => ({ order, item })),
      ),
    [group],
  )

  // Group selected item ids back into per-order dispatch calls.
  const selectedTargets = React.useMemo(() => {
    const byOrder = new Map<string, DispatchTarget>()
    for (const { order, item } of flatItems) {
      if (!selectedIds.has(item._id)) continue
      let t = byOrder.get(order._id)
      if (t === undefined) {
        t = { order, itemIds: [] }
        byOrder.set(order._id, t)
      }
      t.itemIds.push(item._id)
    }
    return [...byOrder.values()]
  }, [flatItems, selectedIds])

  const selectedCount = selectedTargets.reduce(
    (s, t) => s + t.itemIds.length,
    0,
  )

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleDispatch = () => {
    if (selectedTargets.length > 0) {
      onDispatchTargets(selectedTargets)
    } else if (group !== null) {
      onDispatchTargets(
        group.orders.map((o) => ({
          order: o,
          itemIds: o.items.map((i) => i._id),
        })),
      )
    }
  }

  return (
    <Dialog
      open={group !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        className="!left-1/2 !top-1/2 flex !h-[94dvh] !w-[82vw] !max-w-[1200px] !-translate-x-1/2 !-translate-y-1/2 flex-col gap-0 overflow-hidden rounded-xl p-0"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault()
        }}
      >
        {group && (
          <>
            {/* Header */}
            <DialogHeader className="shrink-0 border-b bg-background px-5 py-4 sm:px-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-orange-500/10 text-orange-600">
                    <IconUser className="size-6" />
                  </div>

                  <div className="min-w-0">
                    <DialogTitle className="truncate text-xl font-black sm:text-2xl">
                      {group.waiterName}
                    </DialogTitle>

                    <p className="mt-1 text-xs text-muted-foreground">
                      {group.orderCount} order{group.orderCount === 1 ? "" : "s"}
                      {" · "}
                      {group.itemCount} item{group.itemCount === 1 ? "" : "s"}
                      {" · "}
                      {formatCents(group.totalCents)}
                    </p>
                  </div>
                </div>

                <Badge className="shrink-0 bg-orange-500 text-white hover:bg-orange-500">
                  Awaiting dispatch
                </Badge>
              </div>
            </DialogHeader>

            {/* Body — one line per product, single column, no cards */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="divide-y">
                {flatItems.map(({ order, item }) => {
                  const isSelected = selectedIds.has(item._id)
                  const product = productById.get(item.productId)
                  const soldByShot = item.soldAsShots === true
                  const typeLabel = soldByShot
                    ? "SHOT"
                    : `${(product?.unit ?? "UNIT").toUpperCase()}${product?.size ? ` ${product.size.toUpperCase()}` : ""}`
                  return (
                    <div
                      key={item._id}
                      role="button"
                      tabIndex={0}
                      onClick={() => toggleItem(item._id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          toggleItem(item._id)
                        }
                      }}
                      className={`flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors ${
                        isSelected
                          ? "bg-orange-500/10 ring-1 ring-inset ring-orange-400"
                          : "hover:bg-muted/40"
                      }`}
                    >
                      {/* Select tick */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleItem(item._id)
                        }}
                        disabled={busy}
                        aria-label={isSelected ? "Unselect item" : "Select item"}
                        className={`flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border-2 transition-all ${
                          isSelected
                            ? "border-emerald-500 bg-emerald-500 text-white"
                            : "border-zinc-300 bg-white text-transparent hover:border-emerald-400 hover:bg-emerald-50"
                        }`}
                      >
                        <IconCheck className="size-4" strokeWidth={4} />
                      </button>

                      {/* Product photo */}
                      <ProductImage
                        productName={item.productName}
                        imageUrl={product?.imageUrl}
                      />

                      {/* Name + all details on ONE line */}
                      <p className="min-w-0 flex-1 truncate text-lg font-black leading-tight">
                        {item.productName}
                        <span className="ml-3 text-base font-bold text-muted-foreground">
                          ×{item.quantity} · {typeLabel} ·{" "}
                          {formatCents(item.unitPriceCents)} each ·{" "}
                          {order.orderNumber}
                          {order.tableNumber ? ` · T${order.tableNumber}` : ""}
                          {item.note ? (
                            <span className="text-amber-700">
                              {" "}· {item.note}
                            </span>
                          ) : null}
                        </span>
                      </p>

                      {/* Cancel — far right, smaller */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onRequestCancel(order, item)
                        }}
                        disabled={busy}
                        title="Cancel item (not yet dispatched)"
                        aria-label="Cancel item"
                        className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-2 border-rose-200 bg-white text-rose-500 transition-all hover:border-rose-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <IconBan className="size-3.5" />
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Footer */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t bg-background px-5 py-4 sm:px-8">
              <p className="text-xs text-muted-foreground">
                {group.orderCount} orders · {group.itemCount} items ·{" "}
                <span className="font-black text-foreground">
                  {formatCents(group.totalCents)}
                </span>
                {selectedCount > 0 ? (
                  <span className="ml-2 font-black text-emerald-600">
                    · {selectedCount} selected
                  </span>
                ) : null}
              </p>

              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={onClose}
                  disabled={busy}
                  className="h-11 px-6"
                >
                  Close
                </Button>

                <Button
                  onClick={handleDispatch}
                  disabled={busy || flatItems.length === 0}
                  className="h-11 flex-1 bg-emerald-600 px-8 font-bold text-white hover:bg-emerald-500 sm:flex-none"
                >
                  {pendingAll ? (
                    <IconLoader2 className="mr-2 size-4 animate-spin" />
                  ) : (
                    <IconChefHat className="mr-2 size-4" />
                  )}
                  {pendingAll
                    ? "Dispatching..."
                    : selectedCount > 0
                      ? `Dispatch selected (${selectedCount})`
                      : `Dispatch all ${flatItems.length}`}
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// --------------------------------------------------
// Product Thumbnail
// --------------------------------------------------

function ProductImage({
  productName,
  imageUrl,
  compact = false,
}: {
  productName: string
  imageUrl?: string
  compact?: boolean
}) {
  const [failed, setFailed] = React.useState(false)
  const size = compact
    ? "size-9 rounded-lg ring-2 ring-background sm:size-10"
    : "size-12 rounded-xl sm:size-14"

  if (imageUrl !== undefined && !failed) {
    return (
      <img
        src={imageUrl}
        alt={productName}
        loading="lazy"
        onError={() => setFailed(true)}
        className={`${size} shrink-0 border bg-white object-cover`}
      />
    )
  }

  return (
    <div
      className={`flex ${size} shrink-0 items-center justify-center border bg-orange-500/10 font-black text-orange-600 ${compact ? "text-sm" : "text-xl"}`}
      title={productName}
    >
      {productName.charAt(0).toUpperCase()}
    </div>
  )
}

// --------------------------------------------------
// Cancel Order Dialog — reason capture before voiding
// --------------------------------------------------

const CANCEL_REASONS = [
  "Customer changed mind",
  "Wrong order",
  "Out of stock",
  "Duplicate order",
  "Other",
]

function CancelOrderDialog({
  target,
  reason,
  pending,
  onReasonChange,
  onClose,
  onConfirm,
}: {
  target: { order: PosOrder; item: PosOrderItem } | null
  reason: string
  pending: boolean
  onReasonChange: (value: string) => void
  onClose: () => void
  onConfirm: () => void
}) {
  const preset = CANCEL_REASONS.includes(reason)

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <DialogContent className="max-w-md gap-0 overflow-hidden rounded-2xl p-0">
        {target && (
          <>
            {/* Header */}
            <div className="flex items-center gap-3 border-b bg-rose-50 px-5 py-4">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-500 text-white">
                <IconBan className="size-5" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="truncate text-lg font-black">
                  Cancel {target.item.productName}?
                </DialogTitle>
                <p className="mt-0.5 text-xs font-bold text-muted-foreground">
                  {target.order.orderNumber}
                  {target.order.tableNumber
                    ? ` · Table ${target.order.tableNumber}`
                    : ""}
                  {" · "}
                  ×{target.item.quantity} ·{" "}
                  {formatCents(target.item.unitPriceCents * target.item.quantity)}
                </p>
              </div>
            </div>

            <div className="space-y-4 px-5 py-4">
              <p className="text-sm text-muted-foreground">
                This item hasn&apos;t been dispatched yet, so it can be safely
                cancelled. The rest of the order still goes out.
              </p>

              {/* Quick reasons */}
              <div>
                <p className="mb-2 text-xs font-black uppercase tracking-wide text-muted-foreground">
                  Reason
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {CANCEL_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => onReasonChange(r === reason ? "" : r)}
                      className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
                        reason === r
                          ? "border-rose-500 bg-rose-500 text-white"
                          : "border-zinc-200 bg-card text-zinc-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional detail */}
              <div>
                <input
                  value={preset ? "" : reason}
                  onChange={(e) => onReasonChange(e.target.value)}
                  onFocus={() => {
                    if (preset) onReasonChange("")
                  }}
                  placeholder={
                    preset ? "Add detail…" : "Or type a reason…"
                  }
                  maxLength={200}
                  className="h-10 w-full rounded-xl border bg-background px-3 text-sm font-semibold outline-none transition-colors placeholder:font-normal placeholder:text-muted-foreground focus:border-rose-400"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="flex gap-2 border-t bg-muted/20 px-5 py-4">
              <Button
                variant="outline"
                onClick={onClose}
                disabled={pending}
                className="h-11 flex-1"
              >
                Keep item
              </Button>
              <Button
                onClick={onConfirm}
                disabled={pending}
                className="h-11 flex-1 bg-rose-600 font-bold text-white hover:bg-rose-500"
              >
                {pending ? (
                  <IconLoader2 className="mr-2 size-4 animate-spin" />
                ) : (
                  <IconBan className="mr-2 size-4" />
                )}
                Cancel item
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
