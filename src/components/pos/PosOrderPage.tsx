import * as React from "react"
import { useNavigate } from "@tanstack/react-router"
import { useConvex, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconGlassFull,
  IconMinus,
  IconPlus,
  IconReceipt,
  IconSearch,
  IconSend,
  IconShoppingBag,
  IconTrash,
  IconX,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type {
  PosBill,
  PosCategory,
  PosProduct,
  PosTable,
} from "#/components/pos/posShared"
import { formatCents } from "#/lib/format"
import { printOrderSlipById } from "#/lib/slipPrint"
import { getPosOperator } from "#/lib/posOperator"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "#/lib/utils"

export interface CartLine {
  product: PosProduct
  quantity: number
  soldAsShots: boolean
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

interface PosOrderPageProps {
  station: "waiter" | "counter"
  sessionToken?: string
  initialTableId?: Id<"tables">
  initialBillId?: Id<"bills">
}

export function PosOrderPage({
  station,
  sessionToken,
  initialTableId,
  initialBillId,
}: PosOrderPageProps) {
  const navigate = useNavigate()
  const isWaiter = station === "waiter"

  // Catalog Queries
  const categories = useQuery(
    api.catalog.posCategories,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosCategory[] | undefined

  const [categoryId, setCategoryId] = React.useState<string>("all")
  const [search, setSearch] = React.useState("")
  const [searchFocused, setSearchFocused] = React.useState(false)
  const searchContainerRef = React.useRef<HTMLDivElement>(null)

  // Products query for catalog
  const products = useQuery(
    api.catalog.posProducts,
    sessionToken !== undefined
      ? {
          sessionToken,
          categoryId: categoryId === "all" ? undefined : (categoryId as Id<"categories">),
          search: search.trim() === "" ? undefined : search.trim(),
        }
      : "skip",
  ) as PosProduct[] | undefined

  // Global search suggestions
  const allProductsForSearch = useQuery(
    api.catalog.posProducts,
    sessionToken !== undefined && search.trim().length > 0
      ? {
          sessionToken,
          search: search.trim(),
        }
      : "skip",
  ) as PosProduct[] | undefined

  // Close search suggestions on click outside
  React.useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setSearchFocused(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [])

  const operator = getPosOperator()

  // Tables and Open Bills
  const tables = useQuery(
    api.tables.listTables,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosTable[] | undefined

  const openBills = useQuery(
    api.bills.listOpenBills,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosBill[] | undefined

  // Filter & sort open bills:
  // - Waiter can only add to own existing bills
  // - Counter can add to any waiter's (or own) existing bill
  // - Always sort by newest first (descending _creationTime)
  const accessibleOpenBills = React.useMemo(() => {
    if (!openBills) return []
    let list = [...openBills]
    if (isWaiter && operator?.staffAccountId) {
      list = list.filter(
        (b) => String(b.openedByStaffId) === operator.staffAccountId,
      )
    }
    return list.sort((a, b) => b._creationTime - a._creationTime)
  }, [openBills, isWaiter, operator])

  // Order Mutations
  const convex = useConvex()
  const createOrder = useMutation(api.orders.createOrder)
  const addOrderItem = useMutation(api.orders.addOrderItem)
  const cancelOrder = useMutation(api.orders.cancelOrder)
  const sendToCounter = useMutation(api.orders.sendToCounter)
  const dispatchOrder = useMutation(api.sales.dispatchOrder)

  // In-Memory Order Cart State
  const [cart, setCart] = React.useState<CartLine[]>([])
  const [activeStep, setActiveStep] = React.useState<"items" | "bill">("items")
  const [orderType, setOrderType] = React.useState<"dine_in" | "takeaway" | "delivery">("dine_in")
  const [billMode, setBillMode] = React.useState<"new" | "existing">(
    initialBillId ? "existing" : "new",
  )
  const [selectedTableId, setSelectedTableId] = React.useState<Id<"tables"> | undefined>(initialTableId)
  const [selectedBillId, setSelectedBillId] = React.useState<Id<"bills"> | undefined>(initialBillId)
  const [customerName, setCustomerName] = React.useState("")
  const [orderNotes, setOrderNotes] = React.useState("")
  const [pendingSubmit, setPendingSubmit] = React.useState(false)
  const [mobileCartOpen, setMobileCartOpen] = React.useState(false)

  // When switching to existing bill: pre-select latest existing bill if none chosen
  React.useEffect(() => {
    if (billMode === "existing" && !selectedBillId && accessibleOpenBills.length > 0) {
      const latest = accessibleOpenBills[0]
      setSelectedBillId(latest._id)
      if (latest.tableId) setSelectedTableId(latest.tableId)
      if (latest.customerName) setCustomerName(latest.customerName)
      if (latest.customerNote && !orderNotes) setOrderNotes(latest.customerNote)
    }
  }, [billMode, selectedBillId, accessibleOpenBills, orderNotes])

  // If initial table is given or changes, prefill details
  React.useEffect(() => {
    if (initialTableId && tables) {
      const match = tables.find((t) => t._id === initialTableId)
      if (match) {
        setSelectedTableId(match._id)
        if (match.customerName) setCustomerName(match.customerName)
        if (match.currentBillId) {
          setSelectedBillId(match.currentBillId)
          setBillMode("existing")
        }
      }
    }
  }, [initialTableId, tables])

  const handleBillSelect = (billIdString: string) => {
    if (billIdString === "new") {
      setSelectedBillId(undefined)
      return
    }
    const found = accessibleOpenBills.find((b) => b._id === billIdString)
    if (found) {
      setSelectedBillId(found._id)
      if (found.tableId) setSelectedTableId(found.tableId)
      if (found.customerName) setCustomerName(found.customerName)
      if (found.customerNote && !orderNotes) setOrderNotes(found.customerNote)
    }
  }

  // Stock helpers — stockQty is in product units; shots consume a fraction
  // of a unit (quantity / shotsPerUnit), same as the dispatch debit.
  const isOutOfStock = (p: PosProduct) =>
    p.trackStock && (p.stockQty ?? 0) <= 0

  const stockUnitsOf = (line: CartLine) =>
    line.soldAsShots && line.product.shotsPerUnit
      ? line.quantity / line.product.shotsPerUnit
      : line.quantity

  // Cart operations
  const addToCart = (product: PosProduct, asShots: boolean) => {
    if (isOutOfStock(product)) {
      toast.error(`${product.name} is out of stock`)
      return
    }
    if (product.trackStock) {
      const available = product.stockQty ?? 0
      const addUnits =
        asShots && product.shotsPerUnit ? 1 / product.shotsPerUnit : 1
      const cartUnits = cart
        .filter((l) => l.product._id === product._id)
        .reduce((s, l) => s + stockUnitsOf(l), 0)
      if (cartUnits + addUnits > available + 1e-9) {
        toast.error(`Only ${available} × ${product.name} left in stock`)
        return
      }
    }
    setCart((prev) => {
      const existing = prev.findIndex(
        (l) => l.product._id === product._id && l.soldAsShots === asShots,
      )
      if (existing >= 0) {
        return prev.map((l, i) =>
          i === existing ? { ...l, quantity: l.quantity + 1 } : l,
        )
      }
      return [...prev, { product, quantity: 1, soldAsShots: asShots }]
    })
  }

  const changeQty = (index: number, delta: number) => {
    const line = cart[index]
    if (delta > 0 && line !== undefined && line.product.trackStock) {
      const available = line.product.stockQty ?? 0
      const newUnits = stockUnitsOf({
        ...line,
        quantity: line.quantity + delta,
      })
      const otherUnits = cart
        .filter((l, i) => i !== index && l.product._id === line.product._id)
        .reduce((s, l) => s + stockUnitsOf(l), 0)
      if (otherUnits + newUnits > available + 1e-9) {
        toast.error(`Only ${available} × ${line.product.name} left in stock`)
        return
      }
    }
    setCart((prev) =>
      prev
        .map((l, i) => (i === index ? { ...l, quantity: l.quantity + delta } : l))
        .filter((l) => l.quantity > 0),
    )
  }

  const toggleLineServeType = (index: number, asShots: boolean) => {
    setCart((prev) => {
      const target = prev[index]
      if (!target || target.soldAsShots === asShots) return prev
      const existingIdx = prev.findIndex(
        (l, i) =>
          i !== index &&
          l.product._id === target.product._id &&
          l.soldAsShots === asShots,
      )
      if (existingIdx >= 0) {
        return prev
          .map((l, i) =>
            i === existingIdx
              ? { ...l, quantity: l.quantity + target.quantity }
              : l,
          )
          .filter((_, i) => i !== index)
      }
      return prev.map((l, i) =>
        i === index ? { ...l, soldAsShots: asShots } : l,
      )
    })
  }

  const removeFromCart = (index: number) => {
    setCart((prev) => prev.filter((_, i) => i !== index))
  }

  const clearCart = () => {
    setCart([])
    setActiveStep("items")
  }

  // Totals Calculation
  const totalCents = cart.reduce((sum, item) => {
    const price =
      item.soldAsShots && item.product.shotPriceCents
        ? item.product.shotPriceCents
        : item.product.priceCents
    return sum + price * item.quantity
  }, 0)

  const totalItemsCount = cart.reduce((sum, i) => sum + i.quantity, 0)

  // Order Submission. Modals pass explicit billMode/billId overrides so the
  // submit never depends on React state updates that haven't flushed yet.
  const handleSubmit = async (
    action: "send" | "save_draft" | "dispatch_now",
    overrides?: { billMode?: "new" | "existing"; billId?: Id<"bills"> },
  ) => {
    const mode = overrides?.billMode ?? billMode
    const targetBillId =
      mode === "existing" ? (overrides?.billId ?? selectedBillId) : undefined

    if (cart.length === 0) {
      toast.error("Your cart is empty. Add products before placing order.")
      return
    }

    if (mode === "existing" && targetBillId === undefined) {
      toast.error("Please choose an existing open bill.")
      setActiveStep("bill")
      return
    }

    setPendingSubmit(true)
    // If adding items fails mid-submit (e.g. stock ran out since the page
    // loaded), cancel the just-created order so no empty order/bill is left.
    let createdOrderId: Id<"orders"> | undefined
    try {
      const selectedTable = tables?.find((t) => t._id === selectedTableId)

      const orderId = await createOrder({
        sessionToken,
        type: orderType,
        tableId: selectedTableId,
        tableNumber: selectedTable?.tableNumber,
        section: selectedTable?.section,
        billId: mode === "existing" ? targetBillId : undefined,
        customerName: customerName.trim() || undefined,
        notes: orderNotes.trim() || undefined,
      })
      createdOrderId = orderId

      for (const line of cart) {
        await addOrderItem({
          sessionToken,
          orderId,
          productId: line.product._id,
          quantity: line.quantity,
          soldAsShots: line.soldAsShots || undefined,
        })
      }

      if (action === "dispatch_now") {
        await sendToCounter({ sessionToken, orderId })
        await dispatchOrder({ sessionToken, orderId })
        void printOrderSlipById(convex, orderId, sessionToken, "DISPATCH").catch(
          () => {},
        )
        toast.success("Order dispatched to bar!")
        clearCart()
        navigate({ to: "/counter/dispatch" })
        return
      }

      if (isWaiter || action === "send") {
        await sendToCounter({ sessionToken, orderId })
      }
      void printOrderSlipById(convex, orderId, sessionToken, "ORDER").catch(
        () => {},
      )

      toast.success(
        action === "send"
          ? "Order sent to counter for dispatch"
          : "Order created",
      )
      clearCart()
      navigate({ to: isWaiter ? "/waiter/orders" : "/counter/dispatch" })
    } catch (cause) {
      if (createdOrderId !== undefined) {
        try {
          await cancelOrder({ sessionToken, orderId: createdOrderId })
        } catch {
          // Best-effort cleanup — the order may already be non-cancellable.
        }
      }
      toast.error(errorText(cause))
    } finally {
      setPendingSubmit(false)
    }
  }

  const showSuggestions =
    searchFocused && search.trim().length > 0 && allProductsForSearch !== undefined

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row gap-3">
      {/* Left Area: Catalog with Portrait Pictures */}
      <div className="flex min-w-0 flex-1 flex-col gap-3 min-h-0">
        {/* Search with Live Dropdown Suggestions */}
        <div ref={searchContainerRef} className="relative w-full shrink-0 z-30">
          <div className="relative w-full">
            <IconSearch className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
            <Input
              value={search}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => {
                setSearch(e.target.value)
                setSearchFocused(true)
              }}
              placeholder="Search drinks, beers, spirits, cocktails, soft drinks..."
              className="pl-10 h-11 rounded-xl bg-zinc-900 border-zinc-800 text-zinc-100 placeholder:text-zinc-500 font-medium text-sm focus-visible:ring-orange-500 shadow-md"
            />
            {search ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("")
                  setSearchFocused(false)
                }}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
              >
                <IconX className="size-4" />
              </button>
            ) : null}
          </div>

          {/* Autocomplete Dropdown Matches */}
          {showSuggestions ? (
            <div className="absolute left-0 right-0 top-12 mt-1 max-h-80 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950/98 p-2 shadow-2xl backdrop-blur-xl">
              {allProductsForSearch.length === 0 ? (
                <div className="p-4 text-center text-xs text-zinc-500 font-bold">
                  No matching products found for "{search}"
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="px-2 py-1 text-[10px] font-black uppercase tracking-wider text-zinc-500">
                    Matches ({allProductsForSearch.length})
                  </div>
                  {allProductsForSearch.slice(0, 8).map((p) => {
                    const hasShots =
                      p.shotPriceCents !== undefined && p.shotPriceCents > 0
                    const suggOut = isOutOfStock(p)

                    return (
                      <div
                        key={p._id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-zinc-900 bg-zinc-900/60 p-2 hover:bg-zinc-850 hover:border-zinc-700 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {p.imageUrl ? (
                            <img
                              src={p.imageUrl}
                              alt={p.name}
                              className="size-11 rounded-lg object-cover bg-zinc-800 border border-zinc-700 shrink-0"
                            />
                          ) : (
                            <div className="flex size-11 items-center justify-center rounded-lg bg-zinc-800 border border-zinc-700 text-orange-400 shrink-0 font-black text-xs">
                              XO
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-black text-zinc-100 truncate">
                              {p.name}
                              {suggOut ? (
                                <span className="ml-1.5 rounded bg-rose-600/90 px-1 py-0.5 text-[9px] font-black uppercase text-white align-middle">
                                  Out of stock
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-zinc-400">
                              {p.brand ? <span>{p.brand}</span> : null}
                              {p.size ? <span>· {p.size}</span> : null}
                              <span className="font-mono text-orange-400 font-extrabold">
                                {formatCents(p.priceCents)}
                              </span>
                              {hasShots ? (
                                <span className="font-mono text-emerald-400 font-extrabold">
                                  · Shot: {formatCents(p.shotPriceCents!)}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        {/* Dropdown Action Buttons */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            disabled={suggOut}
                            onClick={() => {
                              addToCart(p, false)
                              toast.success(`Added ${p.name} to cart`)
                            }}
                            className="h-8 rounded-lg bg-orange-600 hover:bg-orange-500 text-white font-black text-xs px-2.5 gap-1 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <IconPlus className="size-3.5 stroke-[3]" />
                            {p.unit ? p.unit : "Unit"}
                          </Button>
                          {hasShots ? (
                            <Button
                              size="sm"
                              disabled={suggOut}
                              onClick={() => {
                                addToCart(p, true)
                                toast.success(`Added 1 shot of ${p.name}`)
                              }}
                              className="h-8 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs px-2.5 gap-1 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <IconGlassFull className="size-3" />
                              Shot
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Category Horizontal Bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none shrink-0">
          <button
            type="button"
            onClick={() => setCategoryId("all")}
            className={cn(
              "h-9 px-3.5 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer",
              categoryId === "all"
                ? "bg-orange-500 text-white shadow-md shadow-orange-500/20"
                : "bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200 hover:bg-zinc-800",
            )}
          >
            All Items
          </button>
          {(categories ?? []).map((cat) => {
            const active = categoryId === cat._id
            return (
              <button
                key={cat._id}
                type="button"
                onClick={() => setCategoryId(cat._id)}
                className={cn(
                  "h-9 px-3 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5",
                  active
                    ? "bg-orange-500 text-white shadow-md shadow-orange-500/20"
                    : "bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200 hover:bg-zinc-800",
                )}
              >
                <span>{cat.name}</span>
                {cat.productCount !== undefined ? (
                  <span
                    className={cn(
                      "text-[10px] px-1.5 py-0.2 rounded-full font-extrabold",
                      active ? "bg-black/40 text-white" : "bg-zinc-800 text-zinc-500",
                    )}
                  >
                    {cat.productCount}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>

        {/* Products Grid with Enlarged Portrait Pictures */}
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {products === undefined ? (
            <div className="flex h-64 items-center justify-center text-sm text-zinc-500">
              Loading products…
            </div>
          ) : products.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 p-8 text-center">
              <IconShoppingBag className="size-10 text-zinc-600 mb-2" />
              <p className="text-sm font-bold text-zinc-300">No products found</p>
              <p className="text-xs text-zinc-500 mt-1">Try another search or category filter.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {products.map((p) => {
                const inCartQty = cart
                  .filter((l) => l.product._id === p._id && !l.soldAsShots)
                  .reduce((sum, l) => sum + l.quantity, 0)

                const inCartShots = cart
                  .filter((l) => l.product._id === p._id && l.soldAsShots)
                  .reduce((sum, l) => sum + l.quantity, 0)

                const hasShots =
                  p.shotPriceCents !== undefined && p.shotPriceCents > 0
                const outOfStock = isOutOfStock(p)
                const lowStock =
                  !outOfStock && p.trackStock && (p.stockQty ?? 0) <= 5

                return (
                  <div
                    key={p._id}
                    onClick={() => {
                      if (!outOfStock) addToCart(p, false)
                    }}
                    className={cn(
                      "group flex flex-col justify-between rounded-2xl border border-zinc-800/90 bg-zinc-900/90 p-2.5 shadow-md hover:border-orange-500/60 hover:bg-zinc-850/90 transition-all overflow-hidden",
                      outOfStock
                        ? "opacity-50 cursor-not-allowed"
                        : "cursor-pointer active:scale-[0.98]",
                    )}
                  >
                    {/* Portrait Picture Container (Enlarged) */}
                    <div className="relative aspect-3/4 w-full overflow-hidden rounded-xl bg-zinc-950 border border-zinc-800/80 mb-2.5">
                      {p.imageUrl ? (
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          loading="lazy"
                          onError={(e) => {
                            e.currentTarget.style.display = "none"
                            e.currentTarget.nextElementSibling?.classList.remove("hidden")
                          }}
                        />
                      ) : null}

                      {/* Stylish Graphic Fallback */}
                      <div
                        className={cn(
                          "flex h-full w-full flex-col items-center justify-center bg-gradient-to-b from-zinc-850 to-zinc-950 p-3 text-center",
                          p.imageUrl ? "hidden" : "flex",
                        )}
                      >
                        <span className="text-xl font-black text-orange-400/80">
                          {p.name.slice(0, 2).toUpperCase()}
                        </span>
                        <span className="text-[10px] text-zinc-500 font-bold mt-1 line-clamp-1">
                          {p.brand ?? "Club XO"}
                        </span>
                      </div>

                      {/* Top Badges */}
                      <div className="absolute top-2 left-2 flex flex-wrap gap-1">
                        {p.size ? (
                          <span className="rounded-md bg-black/80 px-2 py-0.5 text-[10px] font-black uppercase text-zinc-200 backdrop-blur-xs border border-zinc-700/50">
                            {p.size}
                          </span>
                        ) : null}
                      </div>

                      {inCartQty + inCartShots > 0 ? (
                        <div className="absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-orange-500 text-xs font-black text-white shadow-lg ring-2 ring-orange-300">
                          {inCartQty + inCartShots}
                        </div>
                      ) : null}

                      {/* Out of stock overlay */}
                      {outOfStock ? (
                        <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/80 backdrop-blur-[1px]">
                          <span className="rounded-lg border border-rose-500/50 bg-rose-600/90 px-2.5 py-1 text-[11px] font-black uppercase tracking-wider text-white">
                            Out of stock
                          </span>
                        </div>
                      ) : null}

                      {/* Low stock badge */}
                      {lowStock ? (
                        <span className="absolute bottom-2 left-2 rounded-md bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-black text-white shadow-xs">
                          {p.stockQty} left
                        </span>
                      ) : null}
                    </div>

                    {/* Product Name & Brand */}
                    <div className="px-1">
                      <h3 className="text-xs font-black text-zinc-100 line-clamp-1 leading-snug">
                        {p.name}
                      </h3>
                      <p className="text-[10px] font-bold text-zinc-400 truncate mt-0.5">
                        {p.brand ?? "Beverage"}
                      </p>
                    </div>

                    {/* Action Buttons: Primary Orange for Normal Product, Green for Shots */}
                    <div className="mt-2.5 flex flex-col gap-1.5">
                      {/* Normal Product Button (Orange, text-white) */}
                      <button
                        type="button"
                        disabled={outOfStock}
                        onClick={(e) => {
                          e.stopPropagation()
                          addToCart(p, false)
                        }}
                        className={cn(
                          "flex items-center justify-between rounded-xl px-2.5 py-2 text-xs font-black transition-all",
                          outOfStock
                            ? "bg-zinc-800 text-zinc-500 cursor-not-allowed"
                            : cn(
                                "cursor-pointer active:scale-95 text-white",
                                inCartQty > 0
                                  ? "bg-orange-500 shadow-md shadow-orange-500/25 ring-2 ring-orange-300"
                                  : "bg-orange-600 hover:bg-orange-500 shadow-sm",
                              ),
                        )}
                      >
                        <span className="truncate mr-1">
                          {outOfStock ? "Out of stock" : p.unit ? p.unit : "Unit"}
                        </span>
                        <span className="tabular-nums font-mono text-[11px] shrink-0 font-extrabold text-white">
                          {formatCents(p.priceCents)}
                          {inCartQty > 0 ? ` (${inCartQty})` : ""}
                        </span>
                      </button>

                      {/* Shots / Glass Button (Green, text-white) */}
                      {hasShots ? (
                        <button
                          type="button"
                          disabled={outOfStock}
                          onClick={(e) => {
                            e.stopPropagation()
                            addToCart(p, true)
                          }}
                          className={cn(
                            "flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-black transition-all",
                            outOfStock
                              ? "bg-zinc-800 text-zinc-500 cursor-not-allowed"
                              : cn(
                                  "cursor-pointer active:scale-95 text-white",
                                  inCartShots > 0
                                    ? "bg-emerald-500 shadow-md shadow-emerald-500/25 ring-2 ring-emerald-300"
                                    : "bg-emerald-600 hover:bg-emerald-500 shadow-sm",
                                ),
                          )}
                        >
                          <span className="flex items-center gap-1">
                            <IconGlassFull className="size-3.5" />
                            Shot
                          </span>
                          <span className="tabular-nums font-mono text-[11px] shrink-0 font-extrabold text-white">
                            {formatCents(p.shotPriceCents!)}
                            {inCartShots > 0 ? ` (${inCartShots})` : ""}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Area: Order Form Panel (Tab 1: Items & Quantities, Tab 2: Seating & Bill) */}
      <div className="hidden lg:flex w-96 shrink-0 flex-col rounded-2xl border border-zinc-800 bg-zinc-900/90 shadow-xl overflow-hidden min-h-0">
        <CartTabsPanel
          station={station}
          cart={cart}
          activeStep={activeStep}
          setActiveStep={setActiveStep}
          orderType={orderType}
          setOrderType={setOrderType}
          billMode={billMode}
          setBillMode={setBillMode}
          tables={tables ?? []}
          selectedTableId={selectedTableId}
          setSelectedTableId={setSelectedTableId}
          openBills={accessibleOpenBills}
          selectedBillId={selectedBillId}
          handleBillSelect={handleBillSelect}
          customerName={customerName}
          setCustomerName={setCustomerName}
          orderNotes={orderNotes}
          setOrderNotes={setOrderNotes}
          changeQty={changeQty}
          toggleLineServeType={toggleLineServeType}
          removeFromCart={removeFromCart}
          clearCart={clearCart}
          totalCents={totalCents}
          totalItemsCount={totalItemsCount}
          pendingSubmit={pendingSubmit}
          onSubmit={handleSubmit}
        />
      </div>

      {/* Mobile Floating Cart Trigger */}
      <div className="lg:hidden flex items-center justify-between rounded-2xl border border-zinc-800 bg-zinc-900 p-3 shadow-xl">
        <div>
          <span className="text-xs text-zinc-400 font-bold">
            {totalItemsCount} item(s) in cart
          </span>
          <div className="text-base font-black text-emerald-400 font-mono">
            {formatCents(totalCents)}
          </div>
        </div>
        <Button
          onClick={() => setMobileCartOpen(true)}
          disabled={cart.length === 0}
          className="rounded-xl bg-orange-600 hover:bg-orange-500 text-white font-black"
        >
          View Cart ({totalItemsCount})
        </Button>
      </div>

      {/* Mobile Modal Drawer */}
      {mobileCartOpen ? (
        <div className="lg:hidden fixed inset-0 z-50 flex flex-col bg-black/80 backdrop-blur-sm">
          <div className="flex-1" onClick={() => setMobileCartOpen(false)} />
          <div className="flex max-h-[85vh] w-full flex-col rounded-t-3xl border-t border-zinc-800 bg-zinc-900 p-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
              <h2 className="text-base font-black text-zinc-100">Order Cart</h2>
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="text-zinc-400 hover:text-zinc-100"
              >
                <IconX className="size-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto py-2">
              <CartTabsPanel
                station={station}
                cart={cart}
                activeStep={activeStep}
                setActiveStep={setActiveStep}
                orderType={orderType}
                setOrderType={setOrderType}
                billMode={billMode}
                setBillMode={setBillMode}
                tables={tables ?? []}
                selectedTableId={selectedTableId}
                setSelectedTableId={setSelectedTableId}
                openBills={accessibleOpenBills}
                selectedBillId={selectedBillId}
                handleBillSelect={handleBillSelect}
                customerName={customerName}
                setCustomerName={setCustomerName}
                orderNotes={orderNotes}
                setOrderNotes={setOrderNotes}
                changeQty={changeQty}
                toggleLineServeType={toggleLineServeType}
                removeFromCart={removeFromCart}
                clearCart={clearCart}
                totalCents={totalCents}
                totalItemsCount={totalItemsCount}
                pendingSubmit={pendingSubmit}
                onSubmit={async (act) => {
                  await handleSubmit(act)
                  setMobileCartOpen(false)
                }}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function CartTabsPanel({
  station,
  cart,
  activeStep,
  setActiveStep,
  orderType,
  setOrderType,
  billMode,
  setBillMode,
  tables,
  selectedTableId,
  setSelectedTableId,
  openBills,
  selectedBillId,
  handleBillSelect,
  customerName,
  setCustomerName,
  orderNotes,
  setOrderNotes,
  changeQty,
  toggleLineServeType,
  removeFromCart,
  clearCart,
  totalCents,
  totalItemsCount,
  pendingSubmit,
  onSubmit,
}: {
  station: "waiter" | "counter"
  cart: CartLine[]
  activeStep: "items" | "bill"
  setActiveStep: (step: "items" | "bill") => void
  orderType: "dine_in" | "takeaway" | "delivery"
  setOrderType: (t: "dine_in" | "takeaway" | "delivery") => void
  billMode: "new" | "existing"
  setBillMode: (mode: "new" | "existing") => void
  tables: PosTable[]
  selectedTableId?: Id<"tables">
  setSelectedTableId: (t?: Id<"tables">) => void
  openBills: PosBill[]
  selectedBillId?: Id<"bills">
  handleBillSelect: (b: string) => void
  customerName: string
  setCustomerName: (n: string) => void
  orderNotes: string
  setOrderNotes: (n: string) => void
  changeQty: (idx: number, delta: number) => void
  toggleLineServeType: (idx: number, asShots: boolean) => void
  removeFromCart: (idx: number) => void
  clearCart: () => void
  totalCents: number
  totalItemsCount: number
  pendingSubmit: boolean
  onSubmit: (
    act: "send" | "save_draft" | "dispatch_now",
    overrides?: { billMode?: "new" | "existing"; billId?: Id<"bills"> },
  ) => Promise<void>
}) {
  const isWaiter = station === "waiter"
  const selectedBill = openBills.find((b) => b._id === selectedBillId)
  const [newBillModalOpen, setNewBillModalOpen] = React.useState(false)
  const [existingBillModalOpen, setExistingBillModalOpen] = React.useState(false)
  const [tableSearch, setTableSearch] = React.useState("")

  const filteredTables = React.useMemo(() => {
    const q = tableSearch.trim().toLowerCase()
    if (!q) return tables
    return tables.filter(
      (tbl) =>
        tbl.tableNumber.toLowerCase().includes(q) ||
        tbl.section.toLowerCase().includes(q) ||
        (tbl.name && tbl.name.toLowerCase().includes(q)),
    )
  }, [tables, tableSearch])

  return (
    <div className="flex h-full flex-col p-3.5 gap-3 min-h-0">
      {/* 2-Step Tabs Header: Step 1 (Items) -> Step 2 (Table & Bill) */}
      <div className="flex rounded-xl bg-zinc-950 p-1 border border-zinc-800 shrink-0">
        <button
          type="button"
          onClick={() => setActiveStep("items")}
          className={cn(
            "flex-1 py-2 text-xs font-black uppercase tracking-wider rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5",
            activeStep === "items"
              ? "bg-zinc-800 text-zinc-100 shadow-sm border border-zinc-700"
              : "text-zinc-400 hover:text-zinc-200",
          )}
        >
          <span>1. Items ({totalItemsCount})</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (cart.length > 0) setActiveStep("bill")
          }}
          disabled={cart.length === 0}
          className={cn(
            "flex-1 py-2 text-xs font-black uppercase tracking-wider rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5",
            activeStep === "bill"
              ? "bg-emerald-500 text-black shadow-md font-extrabold"
              : "text-zinc-400 hover:text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed",
          )}
        >
          <IconReceipt className="size-3.5" />
          <span>2. Bill & Seating</span>
        </button>
      </div>

      {/* STEP 1: All Items & Quantities List */}
      {activeStep === "items" ? (
        <div className="flex flex-1 flex-col min-h-0 gap-3">
          <div className="flex items-center justify-between pb-1 border-b border-zinc-800 shrink-0">
            <span className="text-xs font-black uppercase text-zinc-400">
              Selected Products ({totalItemsCount})
            </span>
            {cart.length > 0 ? (
              <button
                type="button"
                onClick={clearCart}
                className="text-[11px] font-bold text-rose-400 hover:text-rose-300 cursor-pointer"
              >
                Clear Cart
              </button>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto space-y-2 pr-1">
            {cart.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center text-center text-zinc-500 text-xs">
                <IconShoppingBag className="size-8 text-zinc-600 mb-2" />
                <p className="font-bold text-zinc-400">Cart is empty</p>
                <p className="text-[11px] text-zinc-600 mt-0.5">
                  Tap products or search suggestions to add items.
                </p>
              </div>
            ) : (
              cart.map((line, idx) => {
                const hasShots =
                  line.product.shotPriceCents !== undefined &&
                  line.product.shotPriceCents > 0
                const unitPrice =
                  line.soldAsShots && line.product.shotPriceCents
                    ? line.product.shotPriceCents
                    : line.product.priceCents
                const lineTotal = unitPrice * line.quantity

                return (
                  <div
                    key={`${line.product._id}-${line.soldAsShots ? "shot" : "unit"}`}
                    className="flex flex-col gap-1.5 rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5"
                  >
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-zinc-200 line-clamp-1">
                          {line.product.name}
                        </span>

                        {/* Interactive Toggle for Bottle/Unit vs Shot in form */}
                        {hasShots ? (
                          <div className="flex items-center gap-1 mt-1">
                            <button
                              type="button"
                              onClick={() => toggleLineServeType(idx, false)}
                              className={cn(
                                "px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer",
                                !line.soldAsShots
                                  ? "bg-orange-500 text-white shadow-xs"
                                  : "bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800",
                              )}
                            >
                              {line.product.unit ? line.product.unit : "Unit"}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleLineServeType(idx, true)}
                              className={cn(
                                "px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer flex items-center gap-0.5",
                                line.soldAsShots
                                  ? "bg-emerald-500 text-white shadow-xs"
                                  : "bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800",
                              )}
                            >
                              <IconGlassFull className="size-2.5" />
                              Shot
                            </button>
                            <span className="text-[10px] text-zinc-500 font-mono ml-1">
                              ({formatCents(unitPrice)})
                            </span>
                          </div>
                        ) : (
                          <span className="text-[10px] text-zinc-400 flex items-center gap-1 font-mono mt-0.5">
                            <span className="text-orange-400 font-bold">
                              {line.product.unit ? line.product.unit : "Unit"}
                            </span>
                            · {formatCents(unitPrice)}
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-black tabular-nums text-zinc-100 font-mono">
                        {formatCents(lineTotal)}
                      </span>
                    </div>

                    {/* Stepper with Add / Minus buttons */}
                    <div className="flex items-center justify-between pt-1">
                      <div className="flex items-center gap-1.5 rounded-lg bg-zinc-900 border border-zinc-800 p-0.5">
                        <button
                          type="button"
                          onClick={() => changeQty(idx, -1)}
                          className="size-7 flex items-center justify-center rounded-md text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                        >
                          <IconMinus className="size-3.5" />
                        </button>
                        <span className="w-7 text-center text-xs font-black tabular-nums text-zinc-100 font-mono">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => changeQty(idx, 1)}
                          className="size-7 flex items-center justify-center rounded-md text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer"
                        >
                          <IconPlus className="size-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeFromCart(idx)}
                        className="size-7 flex items-center justify-center text-zinc-500 hover:text-rose-400 cursor-pointer"
                        title="Remove item"
                      >
                        <IconTrash className="size-4" />
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {/* Bottom Bar: Total and Next Step */}
          <div className="pt-2 border-t border-zinc-800 shrink-0 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black uppercase text-zinc-400">Total</span>
              <span className="text-xl font-black text-emerald-400 font-mono tabular-nums">
                {formatCents(totalCents)}
              </span>
            </div>

            <Button
              disabled={cart.length === 0}
              onClick={() => setActiveStep("bill")}
              className="w-full h-11 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs gap-1.5 cursor-pointer shadow-lg shadow-emerald-950"
            >
              <span>Next: Attach Bill & Seating</span>
              <IconArrowRight className="size-4" />
            </Button>
          </div>
        </div>
      ) : (
        /* STEP 2: Seating & Attach Bill Step */
        <div className="flex flex-1 flex-col min-h-0 gap-3 justify-between">
          <div className="space-y-3 overflow-y-auto pr-1">
            {/* Ultra-compact Dine In / Takeaway / Delivery Buttons */}
            <div>
              <label className="text-[10px] font-black uppercase tracking-wider text-zinc-400 mb-1 block">
                Order Type
              </label>
              <div className="flex rounded-lg bg-zinc-950 p-0.5 border border-zinc-800">
                {(["dine_in", "takeaway", "delivery"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setOrderType(t)}
                    className={cn(
                      "flex-1 h-6 py-0 px-1 text-[9px] font-black uppercase tracking-wider rounded transition-all cursor-pointer",
                      orderType === t
                        ? "bg-orange-500 text-white shadow-xs"
                        : "text-zinc-400 hover:text-zinc-200",
                    )}
                  >
                    {t.replace("_", " ")}
                  </button>
                ))}
              </div>
            </div>

            {/* Bill Destination: two bold actions — New Bill (primary), Existing Bill (green) */}
            <div className="space-y-2.5">
              <label className="text-[10px] font-black uppercase tracking-wider text-zinc-400 block">
                Bill Destination
              </label>

              {/* New Bill Button (primary orange) */}
              <button
                type="button"
                onClick={() => { setBillMode("new"); setNewBillModalOpen(true) }}
                className={cn(
                  "w-full flex items-center gap-3 p-3.5 rounded-xl border-2 transition-all cursor-pointer text-left shadow-lg",
                  billMode === "new" && selectedBillId === undefined
                    ? "border-orange-300 bg-orange-600 text-white ring-2 ring-orange-300/60 scale-[1.01]"
                    : "border-orange-800/70 bg-orange-600/95 text-white hover:bg-orange-500",
                )}
              >
                <div className="size-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <IconPlus className="size-5 stroke-[3] text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-black text-white">New Bill</div>
                  {billMode === "new" && selectedBillId === undefined && (selectedTableId || customerName) ? (
                    <div className="text-[11px] text-orange-100 font-bold truncate mt-0.5">
                      {customerName || ""}
                      {selectedTableId ? ` · T${tables.find(t => t._id === selectedTableId)?.tableNumber ?? ""}` : ""}
                      {orderNotes ? ` · "${orderNotes}"` : ""}
                    </div>
                  ) : (
                    <div className="text-[11px] text-orange-100/80 font-semibold mt-0.5">Create a fresh tab — pick table & client</div>
                  )}
                </div>
                <IconArrowRight className="size-5 shrink-0 text-white/90" />
              </button>

              {/* Add to Existing Bill Button (green) */}
              <button
                type="button"
                onClick={() => { setBillMode("existing"); setExistingBillModalOpen(true) }}
                className={cn(
                  "w-full flex items-center gap-3 p-3.5 rounded-xl border-2 transition-all cursor-pointer text-left shadow-lg",
                  billMode === "existing" && selectedBill
                    ? "border-emerald-300 bg-emerald-600 text-white ring-2 ring-emerald-300/60 scale-[1.01]"
                    : "border-emerald-800/70 bg-emerald-600/95 text-white hover:bg-emerald-500",
                )}
              >
                <div className="size-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <IconReceipt className="size-5 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-black text-white">
                    Add to Existing Bill
                    <span className="ml-1.5 text-[10px] font-bold bg-white/20 rounded px-1.5 py-0.5">
                      {openBills.length} open
                    </span>
                  </div>
                  {billMode === "existing" && selectedBill ? (
                    <div className="text-[11px] text-emerald-100 font-bold truncate mt-0.5">
                      {selectedBill.customerName || (selectedBill.tableNumber ? `Table ${selectedBill.tableNumber}` : "Walk-in")}
                      <span className="font-mono text-emerald-100/80 ml-1 font-semibold text-[10px]">#{selectedBill.billNumber}</span>
                      <span className="ml-1 font-mono font-black text-white">· {formatCents(selectedBill.totalCents)}</span>
                    </div>
                  ) : (
                    <div className="text-[11px] text-emerald-100/80 font-semibold mt-0.5">Merge order into an open tab or bill</div>
                  )}
                </div>
                <IconArrowRight className="size-5 shrink-0 text-white/90" />
              </button>
            </div>

            {/* Summary preview */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5 text-xs space-y-1.5 mt-1">
              <div className="flex justify-between text-zinc-400">
                <span>Items in Order:</span>
                <span className="font-bold text-zinc-200">{totalItemsCount}</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>This Order Total:</span>
                <span className="font-mono font-black text-emerald-400">
                  {formatCents(totalCents)}
                </span>
              </div>
              {billMode === "existing" && selectedBill ? (
                <div className="pt-1 border-t border-zinc-800/80 flex justify-between text-zinc-300">
                  <span className="font-bold">Estimated Bill Total:</span>
                  <span className="font-mono font-black text-emerald-300">
                    {formatCents(selectedBill.totalCents + totalCents)}
                  </span>
                </div>
              ) : null}
            </div>

            {/* ── NEW BILL MODAL (Simple, White Background like Existing Bill) ── */}
            {newBillModalOpen && (
              <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                <div
                  className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                  onClick={() => setNewBillModalOpen(false)}
                />
                <div className="relative w-full sm:max-w-lg bg-white text-zinc-900 rounded-t-3xl sm:rounded-2xl shadow-2xl max-h-[90vh] flex flex-col z-10 overflow-hidden border border-zinc-200">
                  {/* Header (White Background) */}
                  <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-zinc-200 bg-white shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="size-9 rounded-lg bg-emerald-500 flex items-center justify-center text-black font-black shadow-xs">
                        <IconPlus className="size-4 stroke-[3]" />
                      </div>
                      <div>
                        <div className="text-sm font-black text-zinc-900">New Bill Setup</div>
                        <div className="text-[11px] text-zinc-500 font-medium">
                          Select table, add client name & description
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewBillModalOpen(false)}
                      className="size-8 rounded-full bg-zinc-100 hover:bg-zinc-200 flex items-center justify-center cursor-pointer text-zinc-600 transition-colors"
                    >
                      <IconX className="size-4" />
                    </button>
                  </div>

                  {/* Body (Simple white form with clear sections) */}
                  <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5 bg-zinc-50/70">
                    {/* 1. Select Table with quick search */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-black uppercase tracking-wider text-zinc-700 block">
                          1. Select Table (Seating)
                        </label>
                        <span className="text-[11px] font-bold text-emerald-600">
                          {selectedTableId
                            ? `Table ${tables.find((t) => t._id === selectedTableId)?.tableNumber ?? ""} selected`
                            : "Walk-in / Bar selected"}
                        </span>
                      </div>

                      {/* Quick Search Input for Table # or Section */}
                      <div className="relative">
                        <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-zinc-400 pointer-events-none" />
                        <Input
                          value={tableSearch}
                          onChange={(e) => setTableSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && filteredTables.length > 0) {
                              e.preventDefault()
                              const first = filteredTables[0]
                              setSelectedTableId(first._id)
                              if (first.customerName && !customerName) {
                                setCustomerName(first.customerName)
                              }
                            }
                          }}
                          placeholder="Type table # or section (e.g. 1, 2, 3, VIP, Floor)..."
                          className="h-9 pl-9 pr-8 rounded-xl border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-400 text-xs focus-visible:ring-emerald-500 shadow-xs"
                        />
                        {tableSearch ? (
                          <button
                            type="button"
                            onClick={() => setTableSearch("")}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 size-4 flex items-center justify-center cursor-pointer"
                          >
                            <IconX className="size-3.5" />
                          </button>
                        ) : null}
                      </div>

                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto p-1.5 bg-white rounded-xl border border-zinc-200 shadow-xs">
                        {/* Walk-in Option */}
                        {(!tableSearch.trim() ||
                          "walk-in bar no table".includes(
                            tableSearch.trim().toLowerCase(),
                          )) && (
                          <button
                            type="button"
                            onClick={() => setSelectedTableId(undefined)}
                          className={cn(
                            "flex flex-col items-center justify-center p-2 rounded-xl border transition-all cursor-pointer text-center relative",
                            !selectedTableId
                              ? "border-emerald-500 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500 font-bold shadow-xs"
                              : "border-zinc-200 bg-zinc-50 hover:border-zinc-300 text-zinc-600",
                          )}
                        >
                          <div
                            className={cn(
                              "size-4 rounded border flex items-center justify-center absolute top-1.5 right-1.5",
                              !selectedTableId
                                ? "border-emerald-500 bg-emerald-500 text-white"
                                : "border-zinc-300 bg-white",
                            )}
                          >
                            {!selectedTableId && <IconCheck className="size-3 stroke-[3]" />}
                          </div>
                          <span className="text-xs font-black">Walk-in</span>
                          <span className="text-[9px] text-zinc-400">Bar tab</span>
                        </button>
                        )}

                        {/* Tables List */}
                        {filteredTables.map((tbl) => {
                          const isTblSelected = selectedTableId === tbl._id
                          return (
                            <button
                              key={tbl._id}
                              type="button"
                              onClick={() => {
                                setSelectedTableId(tbl._id)
                                if (tbl.customerName && !customerName) {
                                  setCustomerName(tbl.customerName)
                                }
                              }}
                              className={cn(
                                "flex flex-col items-center justify-center p-2 rounded-xl border transition-all cursor-pointer text-center relative",
                                isTblSelected
                                  ? "border-emerald-500 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500 font-bold shadow-xs"
                                  : "border-zinc-200 bg-zinc-50 hover:border-zinc-300 text-zinc-700",
                              )}
                            >
                              <div
                                className={cn(
                                  "size-4 rounded border flex items-center justify-center absolute top-1.5 right-1.5",
                                  isTblSelected
                                    ? "border-emerald-500 bg-emerald-500 text-white"
                                    : "border-zinc-300 bg-white",
                                )}
                              >
                                {isTblSelected && <IconCheck className="size-3 stroke-[3]" />}
                              </div>
                              <span className="text-xs font-black">T{tbl.tableNumber}</span>
                              <span className="text-[9px] text-zinc-500 truncate max-w-full">
                                {tbl.section}
                              </span>
                            </button>
                          )
                        })}

                        {filteredTables.length === 0 && Boolean(tableSearch.trim()) && (
                          <div className="col-span-full py-4 text-center text-xs text-zinc-400">
                            No tables matching "{tableSearch}"
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 2. Client / Guest Name */}
                    <div className="space-y-1">
                      <label className="text-xs font-black uppercase tracking-wider text-zinc-700 block">
                        2. Client / Guest Name
                      </label>
                      <Input
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="e.g. VIP Mike, Sarah, Table 4 guest..."
                        className="h-10 rounded-xl border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-400 text-sm focus-visible:ring-emerald-500 shadow-xs"
                      />
                    </div>

                    {/* 3. Description / Note */}
                    <div className="space-y-1">
                      <label className="text-xs font-black uppercase tracking-wider text-zinc-700 block">
                        3. Description / Note
                      </label>
                      <Input
                        value={orderNotes}
                        onChange={(e) => setOrderNotes(e.target.value)}
                        placeholder="e.g. Birthday party, Counter seat 2, Corporate account..."
                        className="h-10 rounded-xl border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-400 text-sm focus-visible:ring-emerald-500 shadow-xs"
                      />
                    </div>

                    {/* 4. Order Type */}
                    <div className="space-y-1">
                      <label className="text-xs font-black uppercase tracking-wider text-zinc-700 block">
                        4. Order Type
                      </label>
                      <div className="flex rounded-xl border border-zinc-200 bg-white p-1 gap-1 shadow-xs">
                        {(["dine_in", "takeaway", "delivery"] as const).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setOrderType(t)}
                            className={cn(
                              "flex-1 h-8 text-xs font-black uppercase rounded-lg transition-all cursor-pointer",
                              orderType === t
                                ? "bg-emerald-600 text-white shadow-xs"
                                : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100",
                            )}
                          >
                            {t.replace("_", " ")}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Footer (White Background - Direct Actions) */}
                  <div className="px-5 py-3 border-t border-zinc-200 bg-white shrink-0 flex items-center gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setNewBillModalOpen(false)}
                      className="h-10 px-3 rounded-xl font-bold text-xs border-zinc-300 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 cursor-pointer"
                    >
                      Cancel
                    </Button>

                    {isWaiter ? (
                      <Button
                        disabled={cart.length === 0 || pendingSubmit}
                        onClick={async () => {
                          setBillMode("new")
                          handleBillSelect("new")
                          await onSubmit("send", { billMode: "new" })
                          setNewBillModalOpen(false)
                        }}
                        className="flex-1 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs cursor-pointer shadow-sm gap-1.5"
                      >
                        <IconSend className="size-4" />
                        {pendingSubmit ? "Sending..." : "Send to Bar / Counter"}
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="outline"
                          disabled={cart.length === 0 || pendingSubmit}
                          onClick={async () => {
                            setBillMode("new")
                            handleBillSelect("new")
                            await onSubmit("send", { billMode: "new" })
                            setNewBillModalOpen(false)
                          }}
                          className="flex-1 h-10 rounded-xl border-zinc-300 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-black text-xs cursor-pointer gap-1.5"
                        >
                          <IconSend className="size-4" />
                          {pendingSubmit ? "Sending..." : "Send to Bar"}
                        </Button>
                        <Button
                          disabled={cart.length === 0 || pendingSubmit}
                          onClick={async () => {
                            setBillMode("new")
                            handleBillSelect("new")
                            await onSubmit("dispatch_now", { billMode: "new" })
                            setNewBillModalOpen(false)
                          }}
                          className="flex-1 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs cursor-pointer shadow-sm gap-1.5"
                        >
                          <IconCheck className="size-4 stroke-[3]" />
                          {pendingSubmit ? "Dispatching..." : "Dispatch Now"}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ── EXISTING BILL PICKER MODAL ── */}
            {existingBillModalOpen && (
              <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
                <div
                  className="absolute inset-0 bg-black/60 backdrop-blur-sm"
                  onClick={() => setExistingBillModalOpen(false)}
                />
                <div className="relative w-full sm:max-w-xl bg-white text-zinc-900 rounded-t-3xl sm:rounded-2xl shadow-2xl max-h-[90vh] flex flex-col z-10 overflow-hidden border border-zinc-200">
                  {/* Header (White Background) */}
                  <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-zinc-200 bg-white shrink-0">
                    <div className="flex items-center gap-2.5">
                      <div className="size-9 rounded-lg bg-orange-500 flex items-center justify-center text-white shadow-xs">
                        <IconReceipt className="size-4" />
                      </div>
                      <div>
                        <div className="text-sm font-black text-zinc-900">Select Existing Bill</div>
                        <div className="text-[11px] text-zinc-500 font-medium">
                          {openBills.length} open tab{openBills.length !== 1 ? "s" : ""} available
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setExistingBillModalOpen(false)}
                      className="size-8 rounded-full bg-zinc-100 hover:bg-zinc-200 flex items-center justify-center cursor-pointer text-zinc-600 transition-colors"
                    >
                      <IconX className="size-4" />
                    </button>
                  </div>

                  {/* Scrollable Bill List (Simple White Select with Checkbox) */}
                  <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2 bg-zinc-50/70">
                    {openBills.length === 0 ? (
                      <div className="text-center py-12 text-zinc-400 bg-white rounded-xl border border-dashed border-zinc-200">
                        <IconReceipt className="size-10 mx-auto mb-2 opacity-30 text-zinc-400" />
                        <p className="text-sm font-bold text-zinc-700">No open bills found</p>
                        <p className="text-xs text-zinc-500 mt-1">Switch to "New Bill" to create one</p>
                      </div>
                    ) : (
                      openBills.map((b, idx) => {
                        const isSelected = selectedBillId === b._id
                        const clientTitle =
                          b.customerName ||
                          (b.tableNumber ? `Table ${b.tableNumber}` : "Walk-in Guest")
                        const desc =
                          b.customerNote ||
                          (b.tableNumber
                            ? `Table ${b.tableNumber} (${b.section ?? "Floor"})`
                            : "Walk-in / Bar Tab")

                        return (
                          <button
                            key={b._id}
                            type="button"
                            onClick={() => {
                              handleBillSelect(b._id)
                              setExistingBillModalOpen(false)
                            }}
                            className={cn(
                              "w-full flex items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer text-left bg-white shadow-xs",
                              isSelected
                                ? "border-orange-500 bg-orange-50/80 ring-1 ring-orange-500"
                                : "border-zinc-200 hover:border-orange-300 hover:bg-orange-50/30",
                            )}
                          >
                            {/* Simple Checkbox for select */}
                            <div
                              className={cn(
                                "size-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors",
                                isSelected
                                  ? "border-orange-500 bg-orange-500 text-white"
                                  : "border-zinc-300 bg-white",
                              )}
                            >
                              {isSelected && <IconCheck className="size-3.5 stroke-[3]" />}
                            </div>

                            {/* Table or Bill Badge */}
                            <div
                              className={cn(
                                "size-9 rounded-lg flex flex-col items-center justify-center shrink-0 font-black text-xs",
                                isSelected
                                  ? "bg-orange-500 text-white"
                                  : "bg-zinc-100 text-zinc-700 border border-zinc-200",
                              )}
                            >
                              {b.tableNumber ? (
                                <>
                                  <span className="text-[9px] leading-none text-zinc-500">T</span>
                                  <span className="text-xs leading-none font-black">{b.tableNumber}</span>
                                </>
                              ) : (
                                <IconReceipt className="size-4" />
                              )}
                            </div>

                            {/* Bill Details */}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-black text-zinc-900 truncate">
                                  {clientTitle}
                                </span>
                                {b.tableNumber && b.customerName ? (
                                  <span className="text-[10px] font-bold text-zinc-500">
                                    (T{b.tableNumber})
                                  </span>
                                ) : null}
                                {idx === 0 ? (
                                  <span className="text-[9px] font-bold bg-orange-100 text-orange-700 border border-orange-200 rounded px-1.5 py-0.2 shrink-0">
                                    Latest
                                  </span>
                                ) : null}
                              </div>

                              <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                                {desc}
                              </div>

                              <div className="flex items-center gap-2 text-[10px] text-zinc-400 mt-0.5">
                                <span className="font-mono font-medium text-zinc-500">
                                  #{b.billNumber}
                                </span>
                                {b.waiterName && !isWaiter ? (
                                  <span>· Waiter: {b.waiterName}</span>
                                ) : null}
                                <span>· {b.orderCount} order{b.orderCount !== 1 ? "s" : ""}</span>
                              </div>
                            </div>

                            {/* Bill Total Amount */}
                            <div className="text-right shrink-0">
                              <span className="font-mono font-black text-xs text-emerald-600 block">
                                {formatCents(b.totalCents)}
                              </span>
                              <span className="text-[9px] text-zinc-400 uppercase font-semibold">
                                Total
                              </span>
                            </div>
                          </button>
                        )
                      })
                    )}
                  </div>

                  {/* Footer (White Background - Direct Actions) */}
                  <div className="px-5 py-3 border-t border-zinc-200 bg-white shrink-0 flex items-center gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setExistingBillModalOpen(false)}
                      className="h-10 px-3 rounded-xl font-bold text-xs border-zinc-300 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 cursor-pointer"
                    >
                      Close
                    </Button>

                    {isWaiter ? (
                      <Button
                        disabled={cart.length === 0 || !selectedBillId || pendingSubmit}
                        onClick={async () => {
                          setBillMode("existing")
                          await onSubmit("send", {
                            billMode: "existing",
                            billId: selectedBillId,
                          })
                          setExistingBillModalOpen(false)
                        }}
                        className="flex-1 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs cursor-pointer shadow-sm gap-1.5"
                      >
                        <IconSend className="size-4" />
                        {pendingSubmit ? "Sending..." : "Send to Bar / Counter"}
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="outline"
                          disabled={cart.length === 0 || !selectedBillId || pendingSubmit}
                          onClick={async () => {
                            setBillMode("existing")
                            await onSubmit("send", {
                              billMode: "existing",
                              billId: selectedBillId,
                            })
                            setExistingBillModalOpen(false)
                          }}
                          className="flex-1 h-10 rounded-xl border-zinc-300 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-black text-xs cursor-pointer gap-1.5"
                        >
                          <IconSend className="size-4" />
                          {pendingSubmit ? "Sending..." : "Send to Bar"}
                        </Button>
                        <Button
                          disabled={cart.length === 0 || !selectedBillId || pendingSubmit}
                          onClick={async () => {
                            setBillMode("existing")
                            await onSubmit("dispatch_now", {
                              billMode: "existing",
                              billId: selectedBillId,
                            })
                            setExistingBillModalOpen(false)
                          }}
                          className="flex-1 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs cursor-pointer shadow-sm gap-1.5"
                        >
                          <IconCheck className="size-4 stroke-[3]" />
                          {pendingSubmit ? "Dispatching..." : "Dispatch Now"}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Bar: Back to items — sending happens inside the New Bill
              / Existing Bill modals, each with its own Send / Dispatch buttons */}
          <div className="pt-2 border-t border-zinc-800 shrink-0">
            <Button
              variant="outline"
              onClick={() => setActiveStep("items")}
              className="w-full h-11 rounded-xl border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-black text-xs gap-1.5 cursor-pointer"
            >
              <IconArrowLeft className="size-4" />
              Back to Items
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
