import * as React from "react"
import { useConvex, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconArrowLeft,
  IconChevronDown,
  IconChevronUp,
  IconPlus,
  IconSearch,
  IconShoppingBag,
} from "@tabler/icons-react"

import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import type {
  PosBill,
  PosCategory,
  PosOrderDetails,
  PosProduct,
  PosTable,
} from "#/components/pos/posShared"
import { ProductCard } from "../components/ProductCard"
import { OrderCartPanel } from "../components/OrderCartPanel"
import { OrderAdjustDialog } from "#/components/pos/OrderAdjustDialog"
import { DraftCartPanel } from "../components/DraftCartPanel"
import type { DraftLine } from "../components/DraftCartPanel"
import { formatCents } from "#/lib/format"
import { printOrderSlipById } from "#/lib/slipPrint"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "#/lib/utils"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

interface OrderScreenProps {
  // Undefined = draft mode: build a local cart, create bill+order on confirm.
  orderId?: Id<"orders">
  sessionToken?: string
  onBack: () => void
  onCreated?: (orderId: Id<"orders">) => void
  defaultTableId?: Id<"tables">
  defaultBillId?: Id<"bills">
}

export function OrderScreen({
  orderId,
  sessionToken,
  onBack,
  onCreated,
  defaultTableId,
  defaultBillId,
}: OrderScreenProps) {
  const isDraft = orderId === undefined
  const station =
    typeof window !== "undefined" &&
    window.location.pathname.startsWith("/counter")
      ? "counter"
      : "waiter"
  const draftKey = `pos-draft-lines:${station}`

  const details = useQuery(
    api.orders.orderDetails,
    !isDraft && sessionToken !== undefined
      ? { orderId, sessionToken }
      : "skip",
  ) as PosOrderDetails | null | undefined

  const [categoryId, setCategoryId] = React.useState<string>("all")
  const [search, setSearch] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [cartModalOpen, setCartModalOpen] = React.useState(false)
  const [adjustOpen, setAdjustOpen] = React.useState(false)
  const gridScrollRef = React.useRef<HTMLDivElement>(null)

  const scrollGrid = (dir: "up" | "down") => {
    const el = gridScrollRef.current
    if (el === null) return
    el.scrollBy({
      top: dir === "down" ? el.clientHeight * 0.85 : -el.clientHeight * 0.85,
      behavior: "smooth",
    })
  }

  // Draft cart (new order not yet created) — persisted to localStorage so an
  // in-progress order survives PIN lock / logout and app reloads.
  const [draftLines, setDraftLines] = React.useState<DraftLine[]>(() => {
    if (!isDraft || typeof window === "undefined") return []
    try {
      const raw = window.localStorage.getItem(draftKey)
      return raw === null ? [] : (JSON.parse(raw) as DraftLine[])
    } catch {
      return []
    }
  })
  React.useEffect(() => {
    if (!isDraft || typeof window === "undefined") return
    if (draftLines.length === 0) {
      window.localStorage.removeItem(draftKey)
    } else {
      window.localStorage.setItem(draftKey, JSON.stringify(draftLines))
    }
  }, [isDraft, draftLines, draftKey])

  // Draft-mode lookups: tables for dine-in, open bills for "add to bill"
  const tables = useQuery(
    api.tables.listTables,
    isDraft && sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosTable[] | undefined
  const openBills = useQuery(
    api.bills.listOpenBills,
    isDraft && sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosBill[] | undefined

  const categories = useQuery(
    api.catalog.posCategories,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosCategory[] | undefined

  const products = useQuery(
    api.catalog.posProducts,
    sessionToken !== undefined
      ? {
          sessionToken,
          categoryId:
            categoryId === "all" ? undefined : (categoryId as Id<"categories">),
          search: search.trim() === "" ? undefined : search.trim(),
        }
      : "skip",
  ) as PosProduct[] | undefined

  const addOrderItem = useMutation(api.orders.addOrderItem)
  const updateOrderItem = useMutation(api.orders.updateOrderItem)
  const removeOrderItem = useMutation(api.orders.removeOrderItem)
  const sendToCounter = useMutation(api.orders.sendToCounter)
  const cancelOrder = useMutation(api.orders.cancelOrder)

  const order = details?.order
  const items = details?.items ?? []
  const editable = isDraft || order?.status === "open"
  // Dispatched/closed orders with a sale can be quantity-edited and returned.
  const adjustable =
    !isDraft &&
    details?.saleId !== undefined &&
    (order?.status === "dispatched" || order?.status === "closed")

  const convex = useConvex()
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setPending(true)
    try {
      await fn()
      if (ok !== undefined) toast.success(ok)
      return true
    } catch (cause) {
      toast.error(errorText(cause))
      return false
    } finally {
      setPending(false)
    }
  }

  // ---- Draft cart helpers ----
  const draftAdd = (product: PosProduct, asShots: boolean) => {
    setDraftLines((prev) => {
      const idx = prev.findIndex(
        (l) => l.product._id === product._id && l.soldAsShots === asShots,
      )
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, quantity: l.quantity + 1 } : l,
        )
      }
      return [...prev, { product, quantity: 1, soldAsShots: asShots }]
    })
  }

  const draftRemove = (product: PosProduct) => {
    setDraftLines((prev) => {
      const idx = prev.findIndex(
        (l) => l.product._id === product._id && !l.soldAsShots,
      )
      if (idx < 0) return prev
      return prev
        .map((l, i) =>
          i === idx ? { ...l, quantity: l.quantity - 1 } : l,
        )
        .filter((l) => l.quantity > 0)
    })
  }

  const draftChangeQty = (index: number, delta: number) => {
    setDraftLines((prev) =>
      prev
        .map((l, i) =>
          i === index ? { ...l, quantity: l.quantity + delta } : l,
        )
        .filter((l) => l.quantity > 0),
    )
  }

  const draftToggleServe = (index: number) => {
    setDraftLines((prev) =>
      prev.map((l, i) =>
        i === index ? { ...l, soldAsShots: !l.soldAsShots } : l,
      ),
    )
  }

  const draftRemoveLine = (index: number) => {
    setDraftLines((prev) => prev.filter((_, i) => i !== index))
  }

  // ---- Server-side (existing order) helpers ----
  const cartQuantities = React.useMemo(() => {
    const map = new Map<string, number>()
    if (isDraft) {
      for (const l of draftLines) {
        map.set(
          l.product._id,
          (map.get(l.product._id) ?? 0) + l.quantity,
        )
      }
    } else {
      for (const item of items) {
        if (item.status !== "cancelled") {
          map.set(
            item.productId,
            (map.get(item.productId) ?? 0) + item.quantity,
          )
        }
      }
    }
    return map
  }, [isDraft, draftLines, items])

  const handleAddProduct = (product: PosProduct, asShots: boolean) => {
    if (isDraft) {
      draftAdd(product, asShots)
      return
    }
    void run(
      () =>
        addOrderItem({
          sessionToken,
          orderId,
          productId: product._id,
          quantity: 1,
          soldAsShots: asShots || undefined,
        }),
      `Added ${product.name}`,
    )
  }

  const handleRemoveProduct = (product: PosProduct) => {
    if (isDraft) {
      draftRemove(product)
      return
    }
    // Find the latest unit item in cart to decrement
    const targetItem = [...items]
      .reverse()
      .find((i) => i.productId === product._id && i.status !== "cancelled")
    if (!targetItem) return

    if (targetItem.quantity <= 1) {
      void run(
        () =>
          removeOrderItem({
            sessionToken,
            orderId,
            itemId: targetItem._id,
          }),
        `Removed ${product.name}`,
      )
    } else {
      void run(() =>
        updateOrderItem({
          sessionToken,
          orderId,
          itemId: targetItem._id,
          quantity: targetItem.quantity - 1,
        }),
      )
    }
  }

  const handleChangeQty = (
    item: PosOrderDetails["items"][number],
    delta: number,
  ) => {
    if (orderId === undefined) return
    if (item.quantity + delta < 1) {
      void run(
        () =>
          removeOrderItem({
            sessionToken,
            orderId,
            itemId: item._id,
          }),
        `Removed ${item.productName}`,
      )
    } else {
      void run(() =>
        updateOrderItem({
          sessionToken,
          orderId,
          itemId: item._id,
          quantity: item.quantity + delta,
        }),
      )
    }
  }

  const handleToggleServe = (item: PosOrderDetails["items"][number]) => {
    if (orderId === undefined) return
    void run(() =>
      updateOrderItem({
        sessionToken,
        orderId,
        itemId: item._id,
        soldAsShots: item.soldAsShots !== true,
      }),
    )
  }

  const handleRemoveItem = (item: PosOrderDetails["items"][number]) => {
    if (orderId === undefined) return
    void run(
      () =>
        removeOrderItem({
          sessionToken,
          orderId,
          itemId: item._id,
        }),
      `Removed ${item.productName}`,
    )
  }

  const handleSendToCounter = () => {
    if (orderId === undefined) return
    void run(
      () => sendToCounter({ sessionToken, orderId }),
      "Order sent to Counter!",
    ).then((ok) => {
      if (ok) {
        void printOrderSlipById(convex, orderId, sessionToken, "ORDER").catch(
          () => {},
        )
      }
    })
  }

  const handleCancelOrder = () => {
    if (orderId === undefined) return
    if (confirm("Are you sure you want to cancel this entire order?")) {
      void run(
        () => cancelOrder({ sessionToken, orderId }),
        "Order cancelled",
      ).then(() => onBack())
    }
  }

  const handleDraftCreated = (newOrderId: Id<"orders">) => {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(draftKey)
    }
    if (onCreated !== undefined) {
      onCreated(newOrderId)
    } else {
      onBack()
    }
  }

  const draftTotal = draftLines.reduce(
    (sum, l) =>
      sum +
      (l.soldAsShots
        ? (l.product.shotPriceCents ?? 0)
        : l.product.priceCents) *
        l.quantity,
    0,
  )

  // Discard the whole draft order — cart lines plus the persisted bill
  // wizard — so closing/backing out always lands on a fresh form.
  const resetDraft = () => {
    if (!isDraft || typeof window === "undefined") return
    setDraftLines([])
    window.localStorage.removeItem(draftKey)
    window.localStorage.removeItem(`pos-draft-bill:${station}`)
  }

  const activeItemCount = isDraft
    ? draftLines.reduce((s, l) => s + l.quantity, 0)
    : items
        .filter((i) => i.status !== "cancelled")
        .reduce((sum, i) => sum + i.quantity, 0)

  const renderCartPanel = (isModal: boolean) =>
    isDraft ? (
      <DraftCartPanel
        lines={draftLines}
        tables={tables ?? []}
        openBills={openBills}
        sessionToken={sessionToken}
        defaultTableId={defaultTableId}
        defaultBillId={defaultBillId}
        isModal={isModal}
        onClose={
          isModal
            ? () => {
                resetDraft()
                setCartModalOpen(false)
              }
            : undefined
        }
        onReset={resetDraft}
        onChangeQty={draftChangeQty}
        onToggleServe={draftToggleServe}
        onRemoveLine={draftRemoveLine}
        onCreated={handleDraftCreated}
      />
    ) : (
      <OrderCartPanel
        details={details}
        products={products}
        pending={pending}
        editable={editable}
        isModal={isModal}
        onClose={() => setCartModalOpen(false)}
        onChangeQty={handleChangeQty}
        onToggleServe={handleToggleServe}
        onRemoveItem={handleRemoveItem}
        onSendToCounter={() => {
          handleSendToCounter()
          if (isModal) setCartModalOpen(false)
        }}
        onCancelOrder={handleCancelOrder}
      />
    )

  return (
    <div className="relative flex h-full min-h-0 w-full flex-1 flex-col gap-3">
      {/* Floating back button */}
      <button
        type="button"
        onClick={() => {
          resetDraft()
          onBack()
        }}
        className="absolute bottom-5 left-5 z-20 flex size-10 cursor-pointer items-center justify-center rounded-full border bg-card/90 text-foreground shadow-md backdrop-blur transition-colors hover:bg-muted"
        aria-label="Go back"
      >
        <IconArrowLeft className="size-5" />
      </button>

      {/* Main Area: Product Catalog (Left) + Checkout panel on Right.
          The single grid row is pinned to the container height so the
          checkout panel always fits the screen and scrolls internally —
          it no longer stretches to the height of the product list. */}
      {/* Products and checkout are TWO independent containers side by side —
          each is locked to the exact remaining screen height (nav → bottom),
          so the order form can never stretch to the product list's height. */}
      <div className="flex min-h-0 flex-1 gap-3">
        {/* Left Side: Product Catalog — own scroll container */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {/* Search and Category Filters */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-72">
              <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  // Enter quick-adds the top match — fastest path for
                  // "type Jo, hit enter" workflows.
                  if (e.key === "Enter" && products !== undefined && products.length > 0 && editable) {
                    e.preventDefault()
                    handleAddProduct(products[0], false)
                  }
                }}
                placeholder="Search products…"
                className="pl-9 rounded-xl font-bold text-xs"
                disabled={!editable || pending}
              />
              {search !== "" ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-black text-muted-foreground hover:text-foreground"
                >
                  Clear
                </button>
              ) : null}

              {/* Quick-add suggestions — tap a match to drop it straight
                  into the order; the list stays open so several drinks can
                  be added in a row. */}
              {search.trim() !== "" &&
              products !== undefined &&
              products.length > 0 ? (
                <div className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-72 overflow-y-auto rounded-xl border bg-popover shadow-xl">
                  {products.slice(0, 12).map((prod) => {
                    const qty = cartQuantities.get(prod._id) ?? 0
                    return (
                      <button
                        key={prod._id}
                        type="button"
                        disabled={!editable || pending}
                        onClick={() => handleAddProduct(prod, false)}
                        className="flex w-full cursor-pointer items-center gap-2.5 border-b px-3 py-2 text-left last:border-b-0 hover:bg-muted/60 disabled:opacity-50"
                      >
                        {prod.imageUrl ? (
                          <img
                            src={prod.imageUrl}
                            alt=""
                            className="size-9 shrink-0 rounded-lg border object-cover"
                          />
                        ) : (
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <IconShoppingBag className="size-4" />
                          </div>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-extrabold text-foreground">
                            {prod.name}
                          </span>
                          <span className="block text-[10px] font-bold text-muted-foreground">
                            {formatCents(prod.priceCents)}
                            {prod.size ? ` · ${prod.size}` : ""}
                          </span>
                        </span>
                        {qty > 0 ? (
                          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-black text-primary-foreground">
                            {qty}
                          </span>
                        ) : (
                          <IconPlus className="size-4 text-muted-foreground" />
                        )}
                      </button>
                    )
                  })}
                </div>
              ) : null}
            </div>

            {/* Category picture filters — small square thumbnails */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setCategoryId("all")}
                className={cn(
                  "relative flex aspect-square w-14 shrink-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-lg border-2 p-1 transition-all cursor-pointer",
                  categoryId === "all"
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-border bg-card text-muted-foreground hover:border-primary/50",
                )}
              >
                <IconShoppingBag className="size-4" />
                <span className="text-[9px] font-black leading-tight text-center">
                  All
                </span>
              </button>
              {(categories ?? []).map((c) => (
                <button
                  key={c._id}
                  type="button"
                  onClick={() => setCategoryId(c._id)}
                  className={cn(
                    "relative flex aspect-square w-14 shrink-0 flex-col justify-end overflow-hidden rounded-lg border-2 p-1 transition-all cursor-pointer",
                    categoryId === c._id
                      ? "border-primary ring-2 ring-primary/30 shadow-sm"
                      : "border-border hover:border-primary/50",
                  )}
                >
                  {c.imageUrl ? (
                    <img
                      src={c.imageUrl}
                      alt={c.name}
                      className="absolute inset-0 h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="absolute inset-0 bg-gradient-to-br from-primary/20 via-muted to-muted" />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
                  <span className="relative line-clamp-2 text-[9px] font-black leading-tight text-white drop-shadow">
                    {c.name}
                  </span>
                  {categoryId === c._id ? (
                    <div className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary ring-1 ring-white" />
                  ) : null}
                </button>
              ))}
            </div>
          </div>

          {/* Adjust dispatched order (edit quantities / return items) */}
          {adjustable ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border bg-card px-3 py-2">
              <p className="text-xs font-bold text-muted-foreground">
                Order {order.orderNumber} is {order.status} —{" "}
                {station === "counter"
                  ? "quantities can still be adjusted and items returned."
                  : "items can be flagged for return — the counter confirms receipt."}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="shrink-0 font-bold"
                onClick={() => setAdjustOpen(true)}
              >
                Adjust order
              </Button>
            </div>
          ) : null}

          {/* Product Grid — scrollable with floating up/down controls */}
          <div className="relative min-h-0 flex-1">
            <div
              ref={gridScrollRef}
              className="h-full overflow-y-auto pb-4 pr-1"
            >
              {products === undefined ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="aspect-[4/5] animate-pulse rounded-2xl border bg-card/60"
                  />
                ))}
              </div>
            ) : products.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed bg-card/40 p-8 text-center text-muted-foreground">
                <IconSearch className="size-10 opacity-30 mb-2" />
                <p className="text-sm font-black text-foreground">No products found</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Try another category or clear the search query.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4 gap-3">
                {products.map((prod) => (
                  <ProductCard
                    key={prod._id}
                    product={prod}
                    cartQty={cartQuantities.get(prod._id) ?? 0}
                    editable={editable}
                    pending={pending}
                    onAdd={handleAddProduct}
                    onRemove={handleRemoveProduct}
                  />
                ))}
              </div>
            )}
            </div>

            {/* Floating scroll controls — jump through the catalog fast */}
            <div className="pointer-events-none absolute bottom-3 right-3 z-10 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => scrollGrid("up")}
                aria-label="Scroll products up"
                className="pointer-events-auto flex size-9 cursor-pointer items-center justify-center rounded-full border bg-card/90 text-foreground shadow-md backdrop-blur transition-colors hover:bg-muted"
              >
                <IconChevronUp className="size-5" />
              </button>
              <button
                type="button"
                onClick={() => scrollGrid("down")}
                aria-label="Scroll products down"
                className="pointer-events-auto flex size-9 cursor-pointer items-center justify-center rounded-full border bg-card/90 text-foreground shadow-md backdrop-blur transition-colors hover:bg-muted"
              >
                <IconChevronDown className="size-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Right Side: Checkout Panel (Desktop) — fixed 400px column,
            exactly screen height, clips anything that would overflow. */}
        <div className="hidden w-[400px] shrink-0 overflow-hidden lg:flex lg:flex-col">
          <div className="h-full min-h-0 w-full">
            {renderCartPanel(false)}
          </div>
        </div>
      </div>

      {/* Mobile/Tablet: floating checkout button */}
      <Button
        onClick={() => setCartModalOpen(true)}
        className="fixed bottom-5 right-5 z-40 h-12 gap-2 rounded-full px-5 font-black shadow-lg shadow-primary/30 lg:hidden"
      >
        <IconShoppingBag className="size-4" />
        <span>Checkout</span>
        <span className="rounded-full bg-primary-foreground/25 px-2 py-0.5 text-xs tabular-nums">
          {activeItemCount} · {formatCents(isDraft ? draftTotal : (order?.totalCents ?? 0))}
        </span>
      </Button>

      {adjustOpen && details !== null && details !== undefined ? (
        <OrderAdjustDialog
          details={details}
          sessionToken={sessionToken}
          canEdit={station === "counter"}
          canReturnDirectly={station === "counter"}
          onClose={() => setAdjustOpen(false)}
        />
      ) : null}

      {/* Pop-out Modal Checkout (Mobile / Tablet) */}
      {cartModalOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="h-full w-full animate-in slide-in-from-right duration-250">
            {renderCartPanel(true)}
          </div>
        </div>
      ) : null}
    </div>
  )
}
