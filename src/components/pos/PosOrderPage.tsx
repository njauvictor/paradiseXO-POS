import * as React from "react"
import { useNavigate } from "@tanstack/react-router"
import { useConvex, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconArmchair,
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconGlassFull,
  IconLock,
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
import { ShiftBar } from "#/components/pos/ShiftBar"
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

  // Shift gate — POS operators must have an open shift to create orders.
  const myShift = useQuery(
    api.shifts.myShift,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as { status: string } | null | undefined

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

  // Persist in-progress order (cart + bill details) per operator so it
  // survives PIN lock / logout on shared terminals without leaking the
  // cart to the next staff member.
  const draftKey = `pos-order-draft:${station}:${operator?.staffAccountId ?? "anon"}`
  const draftRestoredFor = React.useRef<string | null>(null)

  React.useEffect(() => {
    if (draftRestoredFor.current === draftKey) return
    draftRestoredFor.current = draftKey
    try {
      const raw = window.localStorage.getItem(draftKey)
      if (!raw) return
      const d = JSON.parse(raw) as {
        cart?: CartLine[]
        orderType?: "dine_in" | "takeaway" | "delivery"
        customerName?: string
        orderNotes?: string
        billMode?: "new" | "existing"
        selectedTableId?: Id<"tables">
        selectedBillId?: Id<"bills">
      }
      if (Array.isArray(d.cart) && d.cart.length > 0) setCart(d.cart)
      if (d.orderType) setOrderType(d.orderType)
      if (d.customerName) setCustomerName(d.customerName)
      if (d.orderNotes) setOrderNotes(d.orderNotes)
      if (d.billMode) setBillMode(d.billMode)
      if (d.selectedTableId) setSelectedTableId(d.selectedTableId)
      if (d.selectedBillId) setSelectedBillId(d.selectedBillId)
    } catch {
      // Corrupt draft — ignore.
    }
  }, [draftKey])

  React.useEffect(() => {
    if (draftRestoredFor.current !== draftKey) return
    if (!operator?.staffAccountId) return
    try {
      const empty =
        cart.length === 0 &&
        !customerName &&
        !orderNotes &&
        selectedTableId === undefined &&
        selectedBillId === undefined
      if (empty) {
        window.localStorage.removeItem(draftKey)
        return
      }
      window.localStorage.setItem(
        draftKey,
        JSON.stringify({
          cart,
          orderType,
          customerName,
          orderNotes,
          billMode,
          selectedTableId,
          selectedBillId,
        }),
      )
    } catch {
      // Storage unavailable — ignore.
    }
  }, [
    cart,
    orderType,
    customerName,
    orderNotes,
    billMode,
    selectedTableId,
    selectedBillId,
    draftKey,
  ])

  // Prefill bill details once per attached bill — covers "Add order" from a
  // bill card (initialBillId) as well as manual selection. Runs only once
  // per bill so reactive bill refetches can't clobber user edits.
  const prefilledBillRef = React.useRef<Id<"bills"> | null>(null)
  React.useEffect(() => {
    if (billMode !== "existing" || !selectedBillId) return
    if (prefilledBillRef.current === selectedBillId) return
    const bill = accessibleOpenBills.find((b) => b._id === selectedBillId)
    if (!bill) return
    prefilledBillRef.current = selectedBillId
    if (bill.tableId) setSelectedTableId(bill.tableId)
    if (bill.customerName) setCustomerName(bill.customerName)
    if (bill.customerNote && !orderNotes) setOrderNotes(bill.customerNote)
    if (
      bill.type === "dine_in" ||
      bill.type === "takeaway" ||
      bill.type === "delivery"
    ) {
      setOrderType(bill.type)
    }
  }, [billMode, selectedBillId, accessibleOpenBills, orderNotes])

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

  // Full reset after a successful submit — next order starts completely
  // clean (no leftover table/client/bill from the previous order).
  const resetOrder = () => {
    setCart([])
    setActiveStep("items")
    setOrderType("dine_in")
    setBillMode("new")
    setSelectedTableId(undefined)
    setSelectedBillId(undefined)
    setCustomerName("")
    setOrderNotes("")
    try {
      window.localStorage.removeItem(draftKey)
    } catch {}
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
        resetOrder()
        navigate({ to: "/counter/bills" })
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
      resetOrder()
      navigate({ to: isWaiter ? "/waiter/bills" : "/counter/bills" })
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

  // No open shift → the order form is locked; everything else stays usable.
  if (sessionToken !== undefined && myShift !== undefined && myShift?.status !== "open") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-zinc-300 bg-white/60 p-10 text-center">
        <IconLock className="size-10 text-zinc-400" />
        <div>
          <p className="text-lg font-black text-zinc-900">Shift required</p>
          <p className="mt-1 max-w-sm text-sm text-zinc-500">
            {myShift?.status === "scheduled"
              ? "You have a rostered shift — start it to create orders."
              : "Start your shift to create orders. All sales are recorded on your shift register."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ShiftBar sessionToken={sessionToken} />
          <Button
            variant="outline"
            onClick={() =>
              navigate({ to: isWaiter ? "/waiter/bills" : "/counter/bills" })
            }
          >
            Back to bills
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col lg:flex-row gap-3">
      {/* Left Area: Catalog with Portrait Pictures */}
      <div className="flex min-w-0 flex-1 flex-col gap-3 min-h-0">
        {/* Search with Live Dropdown Suggestions */}
        <div ref={searchContainerRef} className="relative w-full shrink-0 z-30">
          <div className="relative w-full">
            <IconSearch className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-600" />
            <Input
              value={search}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => {
                setSearch(e.target.value)
                setSearchFocused(true)
              }}
              placeholder="Search drinks, beers, spirits, cocktails, soft drinks..."
              className="pl-10 h-11 rounded-xl bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-200 font-medium text-sm focus-visible:ring-orange-500 shadow-md"
            />
            {search ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("")
                  setSearchFocused(false)
                }}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-800"
              >
                <IconX className="size-4" />
              </button>
            ) : null}
          </div>

          {/* Autocomplete Dropdown Matches */}
          {showSuggestions ? (
            <div className="absolute left-0 right-0 top-12 mt-1 max-h-80 overflow-y-auto rounded-2xl border border-zinc-300 bg-zinc-50 p-2 shadow-2xl">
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
                        className="flex items-center justify-between gap-3 rounded-xl border border-zinc-300 bg-white/60 p-2 hover:bg-white hover:border-zinc-300 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {p.imageUrl ? (
                            <img
                              src={p.imageUrl}
                              alt={p.name}
                              className="size-11 rounded-lg object-cover bg-zinc-100 border border-zinc-300 shrink-0"
                            />
                          ) : (
                            <div className="flex size-11 items-center justify-center rounded-lg bg-zinc-100 border border-zinc-300 text-orange-700 shrink-0 font-black text-xs">
                              XO
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-black text-zinc-900 truncate">
                              {p.name}
                              {suggOut ? (
                                <span className="ml-1.5 rounded bg-rose-600/90 px-1 py-0.5 text-[9px] font-black uppercase text-white align-middle">
                                  Out of stock
                                </span>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-1.5 text-[10px] text-zinc-600">
                              {p.brand ? <span>{p.brand}</span> : null}
                              {p.size ? <span>· {p.size}</span> : null}
                              <span className="font-mono text-orange-700 font-extrabold">
                                {formatCents(p.priceCents)}
                              </span>
                              {hasShots ? (
                                <span className="font-mono text-emerald-700 font-extrabold">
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

        {/* Category Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5 pb-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setCategoryId("all")}
            className={cn(
              "h-8 px-3 rounded-lg text-[11px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer",
              categoryId === "all"
                ? "bg-orange-500 text-white shadow-md shadow-orange-500/20"
                : "bg-white text-zinc-600 border border-zinc-300 hover:text-zinc-800 hover:bg-zinc-100",
            )}
          >
            All
          </button>
          {(categories ?? []).map((cat) => {
            const active = categoryId === cat._id
            return (
              <button
                key={cat._id}
                type="button"
                onClick={() => setCategoryId(cat._id)}
                className={cn(
                  "h-8 px-3 rounded-lg text-[11px] font-black uppercase tracking-wider whitespace-nowrap transition-all cursor-pointer",
                  active
                    ? "bg-orange-500 text-white shadow-md shadow-orange-500/20"
                    : "bg-white text-zinc-600 border border-zinc-300 hover:text-zinc-800 hover:bg-zinc-100",
                )}
              >
                {cat.name}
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
            <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 p-8 text-center">
              <IconShoppingBag className="size-10 text-zinc-600 mb-2" />
              <p className="text-sm font-bold text-zinc-700">No products found</p>
              <p className="text-xs text-zinc-500 mt-1">Try another search or category filter.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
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
                      "group flex flex-col justify-between rounded-2xl border border-zinc-300/90 bg-white p-2 shadow-xl hover:border-orange-500/60 hover:-translate-y-0.5 hover:shadow-2xl transition-all overflow-hidden",
                      outOfStock
                        ? "opacity-50 cursor-not-allowed"
                        : "cursor-pointer active:scale-[0.98]",
                    )}
                  >
                    {/* Product Picture Container */}
                    <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-zinc-50 border border-zinc-300/80 mb-2">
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
                          "flex h-full w-full flex-col items-center justify-center bg-white p-3 text-center",
                          p.imageUrl ? "hidden" : "flex",
                        )}
                      >
                        <span className="text-xl font-black text-orange-700/80">
                          {p.name.slice(0, 2).toUpperCase()}
                        </span>
                        <span className="text-[10px] text-zinc-500 font-bold mt-1 line-clamp-1">
                          {p.brand ?? "Club XO"}
                        </span>
                      </div>

                      {/* Top Badges */}
                      <div className="absolute top-2 left-2 flex flex-wrap gap-1">
                        {p.size ? (
                          <span className="rounded-md bg-zinc-50 px-2 py-0.5 text-[10px] font-black uppercase text-zinc-800 border border-zinc-300">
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
                        <div className="absolute inset-0 flex items-center justify-center bg-zinc-50">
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
                      <h3 className="text-xs font-black text-zinc-900 line-clamp-1 leading-snug">
                        {p.name}
                      </h3>
                      <p className="text-[10px] font-bold text-zinc-600 truncate mt-0.5">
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
                          "flex items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-black transition-all",
                          outOfStock
                            ? "bg-zinc-100 text-zinc-500 cursor-not-allowed"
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
                            "flex items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-black transition-all",
                            outOfStock
                              ? "bg-zinc-100 text-zinc-500 cursor-not-allowed"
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
      <div className="hidden lg:flex w-96 shrink-0 flex-col rounded-2xl border-2 border-zinc-300 bg-white shadow-2xl overflow-hidden min-h-0">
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
      <div className="lg:hidden flex items-center justify-between rounded-2xl border border-zinc-300 bg-white p-3 shadow-xl">
        <div>
          <span className="text-xs text-zinc-600 font-bold">
            {totalItemsCount} item(s) in cart
          </span>
          <div className="text-base font-black text-emerald-700 font-mono">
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
        <div className="lg:hidden fixed inset-0 z-50 flex flex-col bg-zinc-50">
          <div className="flex-1" onClick={() => setMobileCartOpen(false)} />
          <div className="flex max-h-[85vh] w-full flex-col rounded-t-3xl border-t border-zinc-300 bg-white p-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-300">
              <h2 className="text-base font-black text-zinc-900">Order Cart</h2>
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                className="text-zinc-600 hover:text-zinc-900"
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
  const [tableSearch, setTableSearch] = React.useState("")
  const [tablePickerOpen, setTablePickerOpen] = React.useState(false)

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

  // Subtle autocomplete — names/notes already used on bills and occupied
  // tables, offered via native <datalist> (no custom dropdown UI).
  const nameSuggestions = React.useMemo(() => {
    const set = new Set<string>()
    for (const b of openBills) {
      if (b.customerName) set.add(b.customerName)
    }
    for (const t of tables) {
      if (t.customerName) set.add(t.customerName)
    }
    return [...set].sort()
  }, [openBills, tables])

  const noteSuggestions = React.useMemo(() => {
    const set = new Set<string>()
    for (const b of openBills) {
      if (b.customerNote) set.add(b.customerNote)
    }
    for (const t of tables) {
      if (t.customerNote) set.add(t.customerNote)
    }
    return [...set].sort()
  }, [openBills, tables])

  return (
    <div className="flex h-full flex-col p-3.5 gap-3 min-h-0">
      {/* 2-Step Tabs Header: Step 1 (Items) -> Step 2 (Table & Bill) */}
      <div className="flex rounded-lg bg-zinc-100 p-1 border border-zinc-300 shrink-0">
        <button
          type="button"
          onClick={() => setActiveStep("items")}
          className={cn(
            "flex-1 py-1.5 text-[11px] font-black uppercase tracking-wider rounded-md transition-all cursor-pointer flex items-center justify-center gap-1",
            activeStep === "items"
              ? "bg-white text-zinc-900 shadow-sm border border-zinc-300"
              : "text-zinc-500 hover:text-zinc-700",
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
            "flex-1 py-1.5 text-[11px] font-black uppercase tracking-wider rounded-md transition-all cursor-pointer flex items-center justify-center gap-1",
            activeStep === "bill"
              ? "bg-emerald-600 text-white! shadow-lg shadow-emerald-600/40 ring-2 ring-emerald-400/60 scale-[1.03] z-10"
              : "bg-white/70 text-zinc-600 border border-zinc-300 hover:bg-white hover:text-zinc-800 shadow-sm disabled:opacity-40 disabled:cursor-not-allowed",
          )}
        >
          <IconReceipt className="size-3.5" />
          <span>2. Bill & Seating</span>
        </button>
      </div>

      {/* STEP 1: All Items & Quantities List */}
      {activeStep === "items" ? (
        <div className="flex flex-1 flex-col min-h-0 gap-3">
          <div className="flex items-center justify-between pb-1 border-b border-zinc-300 shrink-0">
            <span className="text-xs font-black uppercase text-zinc-600">
              Selected Products ({totalItemsCount})
            </span>
            {cart.length > 0 ? (
              <button
                type="button"
                onClick={clearCart}
                className="text-[11px] font-bold text-rose-700 hover:text-rose-700 cursor-pointer"
              >
                Clear Cart
              </button>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto space-y-2 pr-1">
            {cart.length === 0 ? (
              <div className="flex h-48 flex-col items-center justify-center text-center text-zinc-500 text-xs">
                <IconShoppingBag className="size-8 text-zinc-600 mb-2" />
                <p className="font-bold text-zinc-600">Cart is empty</p>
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
                    className="flex flex-col gap-1.5 rounded-xl border border-zinc-300/80 bg-zinc-50/70 p-2.5"
                  >
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-zinc-800 line-clamp-1">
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
                                  : "bg-white text-zinc-600 hover:text-zinc-800 border border-zinc-300",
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
                                  : "bg-white text-zinc-600 hover:text-zinc-800 border border-zinc-300",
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
                          <span className="text-[10px] text-zinc-600 flex items-center gap-1 font-mono mt-0.5">
                            <span className="text-orange-700 font-bold">
                              {line.product.unit ? line.product.unit : "Unit"}
                            </span>
                            · {formatCents(unitPrice)}
                          </span>
                        )}
                      </div>
                      <span className="text-xs font-black tabular-nums text-zinc-900 font-mono">
                        {formatCents(lineTotal)}
                      </span>
                    </div>

                    {/* Stepper with Add / Minus buttons */}
                    <div className="flex items-center justify-between pt-1">
                      <div className="flex items-center gap-1.5 rounded-lg bg-white border border-zinc-300 p-0.5">
                        <button
                          type="button"
                          onClick={() => changeQty(idx, -1)}
                          className="size-7 flex items-center justify-center rounded-md text-zinc-700 hover:text-zinc-900 hover:bg-zinc-100 transition-colors cursor-pointer"
                        >
                          <IconMinus className="size-3.5" />
                        </button>
                        <span className="w-7 text-center text-xs font-black tabular-nums text-zinc-900 font-mono">
                          {line.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => changeQty(idx, 1)}
                          className="size-7 flex items-center justify-center rounded-md text-zinc-700 hover:text-zinc-900 hover:bg-zinc-100 transition-colors cursor-pointer"
                        >
                          <IconPlus className="size-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => removeFromCart(idx)}
                        className="size-7 flex items-center justify-center text-zinc-500 hover:text-rose-700 cursor-pointer"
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

          {/* Bottom Bar: Total and Next Step / Direct Send when bill attached */}
          <div className="pt-2 border-t border-zinc-300 shrink-0 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black uppercase text-zinc-600">Total</span>
              <span className="text-xl font-black text-emerald-700 font-mono tabular-nums">
                {formatCents(totalCents)}
              </span>
            </div>

            {billMode === "existing" && selectedBillId ? (
              <>
                {/* Attached-bill confirmation strip */}
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5">
                  <IconReceipt className="size-3.5 shrink-0 text-emerald-700" />
                  <span className="min-w-0 flex-1 truncate text-[11px] font-black text-emerald-800">
                    Adding to {selectedBill?.customerName || (selectedBill?.tableNumber ? `Table ${selectedBill.tableNumber}` : "existing bill")}
                    {selectedBill ? (
                      <span className="font-mono font-bold text-emerald-700/80">
                        {" "}· #{selectedBill.billNumber}
                      </span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveStep("bill")}
                    className="shrink-0 cursor-pointer text-[10px] font-black uppercase tracking-wide text-emerald-700 underline underline-offset-2 hover:text-emerald-900"
                  >
                    Details
                  </button>
                </div>

                {isWaiter ? (
                  <Button
                    disabled={cart.length === 0 || pendingSubmit}
                    onClick={() =>
                      onSubmit("send", {
                        billMode: "existing",
                        billId: selectedBillId,
                      })
                    }
                    className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white! font-black text-xs gap-1.5 cursor-pointer shadow-lg shadow-emerald-950"
                  >
                    <IconSend className="size-4" />
                    {pendingSubmit ? "Sending..." : "Send to Bar / Counter"}
                  </Button>
                ) : (
                  <Button
                    disabled={cart.length === 0 || pendingSubmit}
                    onClick={() =>
                      onSubmit("dispatch_now", {
                        billMode: "existing",
                        billId: selectedBillId,
                      })
                    }
                    className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white! font-black text-xs gap-1.5 cursor-pointer shadow-lg shadow-emerald-950"
                  >
                    <IconCheck className="size-4 stroke-[3]" />
                    {pendingSubmit ? "Dispatching..." : "Dispatch Now"}
                  </Button>
                )}
              </>
            ) : (
              <Button
                disabled={cart.length === 0}
                onClick={() => setActiveStep("bill")}
                className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white! font-black text-xs gap-1.5 cursor-pointer shadow-lg shadow-emerald-950"
              >
                <span>Next: Attach Bill & Seating</span>
                <IconArrowRight className="size-4" />
              </Button>
            )}
          </div>
        </div>
      ) : (
        /* STEP 2: Seating & Attach Bill Step */
        <div className="flex flex-1 flex-col min-h-0 gap-3 justify-between">
          <div className="space-y-5 overflow-y-auto pr-1">
            {/* Ultra-compact Dine In / Takeaway / Delivery Buttons */}
            <div>
              <label className="text-[10px] font-black uppercase tracking-wider text-zinc-600 mb-1 block">
                Order Type
              </label>
              <div className="flex rounded-lg bg-zinc-50 p-0.5 border border-zinc-300">
                {(["dine_in", "takeaway", "delivery"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setOrderType(t)}
                    className={cn(
                      "flex-1 h-6 py-0 px-1 text-[9px] font-black uppercase tracking-wider rounded transition-all cursor-pointer",
                      orderType === t
                        ? "bg-orange-500 text-white shadow-xs"
                        : "text-zinc-600 hover:text-zinc-800",
                    )}
                  >
                    {t.replace("_", " ")}
                  </button>
                ))}
              </div>
            </div>

            {/* Bill details — attached existing bill strip, otherwise the new-bill form */}
            {billMode === "existing" && selectedBill ? (
              <div className="flex items-center gap-3 rounded-xl border-2 border-emerald-500 bg-emerald-50 p-3.5 shadow-sm">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-white!">
                  <IconReceipt className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-black text-emerald-900">
                    {selectedBill.customerName ||
                      (selectedBill.tableNumber
                        ? `Table ${selectedBill.tableNumber}`
                        : "Existing bill")}
                    <span className="ml-1.5 font-mono text-[10px] font-bold text-emerald-700">
                      #{selectedBill.billNumber}
                    </span>
                  </div>
                  <div className="text-[11px] font-bold text-emerald-700">
                    {selectedBill.orderCount} order
                    {selectedBill.orderCount !== 1 ? "s" : ""} ·{" "}
                    {formatCents(selectedBill.totalCents)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setBillMode("new")
                    handleBillSelect("new")
                  }}
                  className="shrink-0 cursor-pointer rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[10px] font-black uppercase tracking-wide text-emerald-800 hover:bg-emerald-100"
                >
                  New bill instead
                </button>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-zinc-300 bg-white p-3.5 shadow-sm">
                {/* Table Number — type to filter, pick from list */}
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 block">
                    Table Number
                  </label>
                  <div className="relative">
                    <IconSearch className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-zinc-500 pointer-events-none" />
                    <Input
                      value={tableSearch}
                      onChange={(e) => {
                        setTableSearch(e.target.value)
                        setTablePickerOpen(true)
                      }}
                      onFocus={() => setTablePickerOpen(true)}
                      onBlur={() =>
                        setTimeout(() => setTablePickerOpen(false), 150)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && filteredTables.length > 0) {
                          e.preventDefault()
                          const first = filteredTables[0]
                          setSelectedTableId(first._id)
                          if (first.customerName && !customerName) {
                            setCustomerName(first.customerName)
                          }
                          setTableSearch("")
                          setTablePickerOpen(false)
                        }
                        if (e.key === "Escape") setTablePickerOpen(false)
                      }}
                      placeholder="Type table # or section…"
                      className={cn(
                        "h-10 pl-10 pr-16 rounded-xl border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-200 text-sm font-semibold focus-visible:ring-emerald-500 shadow-sm",
                        selectedTableId &&
                          "border-emerald-500 ring-1 ring-emerald-500/40",
                      )}
                    />
                    {selectedTableId && !tableSearch ? (
                      <span className="pointer-events-none absolute right-9 top-1/2 -translate-y-1/2 rounded-md bg-emerald-500 px-1.5 py-0.5 text-[10px] font-black text-white!">
                        {tables.find((t) => t._id === selectedTableId)
                          ?.tableNumber ?? ""}
                      </span>
                    ) : null}
                    {selectedTableId || tableSearch ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => {
                          e.preventDefault()
                          setSelectedTableId(undefined)
                          setTableSearch("")
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-800 size-6 flex items-center justify-center cursor-pointer"
                        title="Clear — use walk-in"
                      >
                        <IconX className="size-4" />
                      </button>
                    ) : tableSearch ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        onMouseDown={(e) => {
                          e.preventDefault()
                          setTableSearch("")
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-800 size-6 flex items-center justify-center cursor-pointer"
                      >
                        <IconX className="size-4" />
                      </button>
                    ) : null}

                    {/* Dropdown options */}
                    {tablePickerOpen ? (
                      <div className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-white shadow-lg">
                        {/* Walk-in */}
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault()
                            setSelectedTableId(undefined)
                            setTableSearch("")
                            setTablePickerOpen(false)
                          }}
                          className={cn(
                            "flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] font-semibold transition-colors cursor-pointer",
                            !selectedTableId
                              ? "bg-emerald-500 text-white!"
                              : "text-zinc-800 hover:bg-zinc-100",
                          )}
                        >
                          <IconArmchair className="size-4 shrink-0" />
                          <span>Walk-in / Bar</span>
                          {!selectedTableId ? (
                            <IconCheck className="size-4 ml-auto" />
                          ) : null}
                        </button>
                        <div className="border-t border-zinc-200" />
                        {filteredTables.map((tbl) => {
                          const isSel = selectedTableId === tbl._id
                          return (
                            <button
                              key={tbl._id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault()
                                setSelectedTableId(tbl._id)
                                if (tbl.customerName && !customerName) {
                                  setCustomerName(tbl.customerName)
                                }
                                setTableSearch("")
                                setTablePickerOpen(false)
                              }}
                              className={cn(
                                "flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13px] font-semibold transition-colors cursor-pointer",
                                isSel
                                  ? "bg-emerald-500 text-white!"
                                  : "text-zinc-800 hover:bg-zinc-100",
                              )}
                            >
                              <span
                                className={cn(
                                  "flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-black",
                                  isSel
                                    ? "bg-white/20 text-white!"
                                    : "bg-zinc-100 text-zinc-700",
                                )}
                              >
                                {tbl.tableNumber}
                              </span>
                              <span className="truncate">
                                Table {tbl.tableNumber}
                                {tbl.section ? ` · ${tbl.section}` : ""}
                                {tbl.name ? ` · ${tbl.name}` : ""}
                              </span>
                              {isSel ? (
                                <IconCheck className="size-4 ml-auto shrink-0" />
                              ) : null}
                            </button>
                          )
                        })}
                        {filteredTables.length === 0 ? (
                          <div className="px-4 py-4 text-center text-xs font-semibold text-zinc-500">
                            No tables matching "{tableSearch}"
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {/* Client / Guest Name */}
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 block placeholder:text-zinc-200">
                      Client / Guest Name
                    </label>
                    <SuggestInput
                      value={customerName}
                      onChange={setCustomerName} 
                      suggestions={nameSuggestions}
                    />
                  </div>

                  {/* Description / Note */}
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 block placeholder:text-zinc-200">
                      Description / Note
                    </label>
                    <SuggestInput
                      value={orderNotes}
                      onChange={setOrderNotes}
                      suggestions={noteSuggestions}
                    />
                  </div>
                </div>
              </div>
            )}

          </div>

          {/* Bottom Bar: Back to items + Send/Dispatch once bill details are set */}
          <div className="pt-2 border-t border-zinc-300 shrink-0">
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setActiveStep("items")}
                className="h-11 px-4 rounded-xl border-zinc-300 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-black text-xs gap-1.5 cursor-pointer"
              >
                <IconArrowLeft className="size-4" />
                Items
              </Button>
              {billMode === "new" ||
              (billMode === "existing" && selectedBillId !== undefined) ? (
                isWaiter ? (
                  <Button
                    disabled={cart.length === 0 || pendingSubmit}
                    onClick={() =>
                      onSubmit("send", {
                        billMode,
                        billId: selectedBillId,
                      })
                    }
                    className="flex-1 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white! font-black text-xs gap-1.5 cursor-pointer shadow-lg shadow-emerald-950"
                  >
                    <IconSend className="size-4" />
                    {pendingSubmit ? "Sending..." : "Send to Bar / Counter"}
                  </Button>
                ) : (
                  <Button
                    disabled={cart.length === 0 || pendingSubmit}
                    onClick={() =>
                      onSubmit("dispatch_now", {
                        billMode,
                        billId: selectedBillId,
                      })
                    }
                    className="flex-1 h-11 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white! font-black text-xs gap-1.5 cursor-pointer shadow-lg shadow-emerald-950"
                  >
                    <IconCheck className="size-4 stroke-[3]" />
                    {pendingSubmit ? "Dispatching..." : "Dispatch Now"}
                  </Button>
                )
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// Text input with whisper-quiet autocomplete — matches render as tiny muted
// rows under the field, only while typing. The input stays visually dominant.
function SuggestInput({
  value,
  onChange,
  placeholder,
  suggestions,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  suggestions: string[]
}) {
  const [focused, setFocused] = React.useState(false)
  const wrapRef = React.useRef<HTMLDivElement>(null)

  const matches = React.useMemo(() => {
    if (!focused) return []
    const q = value.trim().toLowerCase()
    if (q.length === 0) return []
    return suggestions
      .filter((s) => s.toLowerCase().includes(q) && s !== value)
      .slice(0, 6)
  }, [focused, value, suggestions])

  React.useEffect(() => {
    if (!focused) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setFocused(false)
      }
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [focused])

  return (
    <div ref={wrapRef} className="relative">
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 120)}
        placeholder={placeholder}
        className="h-10 rounded-xl border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-600 text-sm focus-visible:ring-emerald-500 shadow-xs"
      />
      {matches.length > 0 ? (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-lg border border-zinc-200/80 bg-white/95 py-1 shadow-sm backdrop-blur-sm">
          {matches.map((s) => (
            <button
              key={s}
              type="button"
              // onMouseDown so the pick lands before blur closes the list
              onMouseDown={(e) => {
                e.preventDefault()
                onChange(s)
                setFocused(false)
              }}
              className="block w-full cursor-pointer truncate px-3 py-1 text-left text-[11px] font-medium text-zinc-400 transition-colors hover:bg-zinc-50 hover:text-zinc-700"
            >
              {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
