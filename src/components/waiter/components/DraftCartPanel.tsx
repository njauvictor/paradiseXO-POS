import * as React from "react"
import { useConvex, useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconArrowLeft,
  IconArrowRight,
  IconCircleCheck,
  IconPackage,
  IconReceipt,
  IconRefresh,
  IconSend,
  IconShoppingBag,
} from "@tabler/icons-react"

import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import type { PosBill, PosProduct, PosTable } from "#/components/pos/posShared"
import { formatCents } from "#/lib/format"
import { printOrderSlipById } from "#/lib/slipPrint"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "#/lib/utils"

export type DraftLine = {
  product: PosProduct
  quantity: number
  soldAsShots: boolean
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

interface DraftCartPanelProps {
  lines: DraftLine[]
  tables: PosTable[]
  openBills: PosBill[] | undefined
  sessionToken?: string
  defaultTableId?: Id<"tables">
  defaultBillId?: Id<"bills">
  isModal?: boolean
  onClose?: () => void
  onChangeQty: (index: number, delta: number) => void
  onToggleServe: (index: number) => void
  onRemoveLine: (index: number) => void
  onCreated: (orderId: Id<"orders">) => void
  // Clears the cart lines + persisted wizard so the form starts fresh.
  onReset?: () => void
}

const STEPS = [
  { n: 1, label: "Products", icon: IconPackage },
  { n: 2, label: "Bill", icon: IconReceipt },
  { n: 3, label: "Submit", icon: IconSend },
] as const

// Checkout panel for a not-yet-created order — a 3-step wizard:
// 1) review the local cart, 2) attach to a new or existing bill,
// 3) review & submit (creates order + items in one go).
export function DraftCartPanel({
  lines,
  tables,
  openBills,
  sessionToken,
  defaultTableId,
  defaultBillId,
  isModal = false,
  onClose,
  onChangeQty,
  onToggleServe,
  onRemoveLine,
  onCreated,
  onReset,
}: DraftCartPanelProps) {
  const convex = useConvex()
  const createOrder = useMutation(api.orders.createOrder)
  const addOrderItem = useMutation(api.orders.addOrderItem)
  const sendToCounter = useMutation(api.orders.sendToCounter)

  // Persist the whole checkout wizard so an in-progress order survives
  // PIN lock / logout. Keyed per station (waiter vs counter).
  const draftKey = `pos-draft-bill:${
    typeof window !== "undefined" &&
    window.location.pathname.startsWith("/counter")
      ? "counter"
      : "waiter"
  }`
  const saved = React.useMemo(() => {
    if (typeof window === "undefined") return null
    try {
      const raw = window.localStorage.getItem(draftKey)
      return raw === null ? null : (JSON.parse(raw) as Record<string, unknown>)
    } catch {
      return null
    }
  }, [])

  const [step, setStep] = React.useState<1 | 2 | 3>(
    saved?.step === 2 || saved?.step === 3 ? saved.step : 1,
  )
  const [type, setType] = React.useState<"dine_in" | "takeaway" | "delivery">(
    saved?.type === "takeaway" || saved?.type === "delivery"
      ? saved.type
      : "dine_in",
  )
  const [billMode, setBillMode] = React.useState<"new" | "existing">(
    defaultBillId !== undefined
      ? "existing"
      : ((saved?.billMode as "new" | "existing" | undefined) ?? "new"),
  )
  const [billId, setBillId] = React.useState(
    defaultBillId ?? (saved?.billId as string | undefined) ?? "",
  )
  const [tableId, setTableId] = React.useState(
    defaultTableId ??
      (defaultBillId !== undefined
        ? ""
        : ((saved?.tableId as string | undefined) ?? "")),
  )
  const [customerName, setCustomerName] = React.useState(
    (saved?.customerName as string | undefined) ?? "",
  )
  const [note, setNote] = React.useState(
    (saved?.note as string | undefined) ?? "",
  )
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (typeof window === "undefined") return
    window.localStorage.setItem(
      draftKey,
      JSON.stringify({
        step,
        type,
        billMode,
        billId,
        tableId,
        customerName,
        note,
      }),
    )
  }, [step, type, billMode, billId, tableId, customerName, note])

  const selectedBill = (openBills ?? []).find((b) => b._id === billId)
  const selectedTable = tables.find((t) => t._id === tableId)

  // Picking a table that already has an open bill automatically attaches
  // this order to that bill — no need to find it in the bill dropdown.
  React.useEffect(() => {
    if (billMode !== "new" || tableId === "") return
    const t = tables.find((tbl) => tbl._id === tableId)
    if (t?.currentBillId !== undefined) {
      setBillMode("existing")
      setBillId(t.currentBillId)
    }
  }, [tableId, tables, billMode])

  const lineTotal = (l: DraftLine) =>
    (l.soldAsShots ? (l.product.shotPriceCents ?? 0) : l.product.priceCents) *
    l.quantity

  const totalCents = lines.reduce((sum, l) => sum + lineTotal(l), 0)
  const itemCount = lines.reduce((s, l) => s + l.quantity, 0)

  const billStepValid = billMode === "existing" ? selectedBill !== undefined : true

  const goNext = () => {
    setError(null)
    if (step === 1 && lines.length === 0) {
      setError("Add at least one product first")
      return
    }
    if (step === 2 && !billStepValid) {
      setError("Select a bill to add this order to")
      return
    }
    setStep((s) => (s < 3 ? ((s + 1) as 1 | 2 | 3) : s))
  }

  const submit = async () => {
    setError(null)
    if (lines.length === 0) {
      setError("Add at least one product first")
      setStep(1)
      return
    }
    if (!billStepValid) {
      setError("Select a bill to add this order to")
      setStep(2)
      return
    }
    setPending(true)
    try {
      const orderId = await createOrder({
        sessionToken,
        type:
          billMode === "existing"
            ? (selectedBill?.type as "dine_in" | "takeaway" | "delivery")
            : type,
        tableId:
          billMode === "new" && type === "dine_in" && tableId !== ""
            ? (tableId as Id<"tables">)
            : undefined,
        notes: billMode === "new" ? note.trim() || undefined : undefined,
        customerName:
          billMode === "new" ? customerName.trim() || undefined : undefined,
        billId:
          billMode === "existing" ? (billId as Id<"bills">) : undefined,
      })
      for (const line of lines) {
        await addOrderItem({
          sessionToken,
          orderId,
          productId: line.product._id,
          quantity: line.quantity,
          soldAsShots: line.soldAsShots || undefined,
        })
      }
      await sendToCounter({ sessionToken, orderId })
      void printOrderSlipById(convex, orderId, sessionToken, "ORDER").catch(
        () => {},
      )
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(draftKey)
      }
      toast.success("Order created and sent to counter!")
      onCreated(orderId)
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  // Full reset — wipes the wizard fields, the persisted draft and (via
  // onReset) the cart lines, so the next order starts completely fresh.
  const handleReset = () => {
    if (pending) return
    setStep(1)
    setType("dine_in")
    setBillMode(defaultBillId !== undefined ? "existing" : "new")
    setBillId(defaultBillId ?? "")
    setTableId(defaultTableId ?? "")
    setCustomerName("")
    setNote("")
    setError(null)
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(draftKey)
    }
    onReset?.()
    toast.success("Order form cleared")
  }

  const billSummary =
    billMode === "existing" && selectedBill
      ? `${selectedBill.billNumber}${selectedBill.customerName ? ` · ${selectedBill.customerName}` : ""}${selectedBill.tableNumber ? ` · Table ${selectedBill.tableNumber}` : ""}${selectedBill.section ? ` · ${selectedBill.section}` : ""}`
      : billMode === "new"
        ? `${type === "dine_in" ? "Dine in" : type === "takeaway" ? "Takeaway" : "Delivery"}${selectedTable ? ` · Table ${selectedTable.tableNumber} (${selectedTable.section})` : ""}${customerName.trim() !== "" ? ` · ${customerName.trim()}` : ""}`
        : "—"

  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col bg-card",
        isModal
          ? "w-full max-w-md rounded-l-3xl border-l shadow-2xl"
          : "rounded-2xl border shadow-sm",
      )}
    >
      {/* Header + step tabs */}
      <div className="border-b bg-muted/20 px-4 pb-0 pt-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <IconShoppingBag className="size-5 text-primary" />
            <span className="text-base font-black text-foreground">
              New Order
            </span>
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-black text-primary">
              {itemCount} items
            </span>
          </div>
          <div className="flex items-center gap-1">
            {onReset ? (
              <Button
                variant="ghost"
                size="icon"
                onClick={handleReset}
                disabled={pending}
                className="size-8 rounded-full text-muted-foreground hover:text-destructive"
                title="Clear order and start fresh"
              >
                <IconRefresh className="size-4" />
              </Button>
            ) : null}
            {onClose ? (
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="size-8 rounded-full"
            >
              ✕
            </Button>
          ) : null}
          </div>
        </div>

        {/* Step tabs */}
        <div className="mt-3 grid grid-cols-3 gap-1">
          {STEPS.map((s) => {
            const Icon = s.icon
            const active = step === s.n
            const done = step > s.n
            return (
              <button
                key={s.n}
                type="button"
                onClick={() => {
                  if (s.n < step) setStep(s.n)
                }}
                disabled={s.n > step}
                className={cn(
                  "flex cursor-pointer items-center justify-center gap-1.5 rounded-t-lg border-b-2 px-2 py-2 text-[11px] font-black transition-colors",
                  active
                    ? "border-primary bg-primary/10 text-primary"
                    : done
                      ? "border-transparent text-emerald-600 hover:text-emerald-500"
                      : "cursor-not-allowed border-transparent text-muted-foreground/50",
                )}
              >
                {done ? (
                  <IconCircleCheck className="size-3.5" />
                ) : (
                  <Icon className="size-3.5" />
                )}
                <span className="hidden sm:inline">{s.label}</span>
                <span className="text-[9px] opacity-70">{s.n}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Step body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {step === 1 ? (
          <div className="flex h-full flex-col">
            <div className="min-h-0 flex-1 divide-y divide-border/60 p-1">
              {lines.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center p-8 text-center text-muted-foreground">
                  <IconReceipt className="mb-3 size-10 opacity-40" />
                  <p className="text-sm font-bold text-foreground">
                    Nothing added yet
                  </p>
                  <p className="mt-1 max-w-[220px] text-xs">
                    Tap product pictures on the left to build this order.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-border/50">
                  {lines.map((line, i) => (
                    <li
                      key={`${line.product._id}-${line.soldAsShots}`}
                      className="flex flex-col gap-2 p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-start gap-2.5">
                          {line.product.imageUrl ? (
                            <img
                              src={line.product.imageUrl}
                              alt={line.product.name}
                              className="size-10 shrink-0 rounded-lg border object-cover"
                            />
                          ) : (
                            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                              <IconShoppingBag className="size-4" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="truncate text-sm font-extrabold text-foreground">
                              {line.product.name}
                            </p>
                            <p className="text-xs font-semibold text-muted-foreground">
                              {formatCents(
                                line.soldAsShots
                                  ? (line.product.shotPriceCents ?? 0)
                                  : line.product.priceCents,
                              )}
                              {line.soldAsShots ? "/serve" : ""}
                            </p>
                          </div>
                        </div>
                        <span className="text-sm font-black tabular-nums">
                          {formatCents(lineTotal(line))}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center rounded-xl border bg-muted/20">
                          <button
                            type="button"
                            className="flex size-7 cursor-pointer items-center justify-center rounded-l-xl hover:bg-muted"
                            disabled={pending}
                            onClick={() => onChangeQty(i, -1)}
                          >
                            −
                          </button>
                          <span className="w-8 text-center text-xs font-black tabular-nums">
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            className="flex size-7 cursor-pointer items-center justify-center rounded-r-xl hover:bg-muted"
                            disabled={pending}
                            onClick={() => onChangeQty(i, 1)}
                          >
                            +
                          </button>
                        </div>
                        {line.product.shotsPerUnit !== undefined &&
                        line.product.shotPriceCents !== undefined ? (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => onToggleServe(i)}
                            className={cn(
                              "cursor-pointer rounded-lg border px-2 py-1 text-[11px] font-bold",
                              line.soldAsShots
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-card text-muted-foreground",
                            )}
                          >
                            {line.soldAsShots ? "serve" : "unit"}
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="ml-auto cursor-pointer text-xs font-bold text-destructive"
                          disabled={pending}
                          onClick={() => onRemoveLine(i)}
                        >
                          Remove
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t bg-muted/10 p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-muted-foreground">
                  Order total
                </span>
                <span className="text-xl font-black tabular-nums text-primary">
                  {formatCents(totalCents)}
                </span>
              </div>
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="flex flex-col gap-4 p-4">
            <p className="text-xs font-bold text-muted-foreground">
              Where should this order go?
            </p>

            {/* Bill mode */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => setBillMode("new")}
                className={cn(
                  "cursor-pointer rounded-lg border px-2 py-1.5 text-[11px] font-black",
                  billMode === "new"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-muted-foreground",
                )}
              >
                New Bill
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => setBillMode("existing")}
                className={cn(
                  "cursor-pointer rounded-lg border px-2 py-1.5 text-[11px] font-black",
                  billMode === "existing"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-muted-foreground",
                )}
              >
                Add to Bill ({openBills?.length ?? 0})
              </button>
            </div>

            {billMode === "existing" ? (
              <div className="flex flex-col gap-1.5">
                <Label className="text-[11px] font-extrabold uppercase text-muted-foreground">
                  Existing bill
                </Label>
                <Select
                  value={billId}
                  onValueChange={setBillId}
                  disabled={pending}
                >
                  <SelectTrigger className="w-full rounded-xl font-bold">
                    <SelectValue placeholder="Choose a bill…" />
                  </SelectTrigger>
                  <SelectContent>
                    {(openBills ?? []).map((b) => (
                      <SelectItem key={b._id} value={b._id}>
                        {b.billNumber}
                        {b.customerName ? ` · ${b.customerName}` : ""}
                        {b.tableNumber ? ` · Table ${b.tableNumber}` : ""}
                        {b.section ? ` · ${b.section}` : ""}
                        {` · ${formatCents(b.totalCents)}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedBill ? (
                  <p className="rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 text-[11px] font-bold text-foreground">
                    {selectedBill.billNumber} —{" "}
                    {selectedBill.type.replace("_", " ")}
                    {selectedBill.customerName
                      ? ` · ${selectedBill.customerName}`
                      : ""}
                    {selectedBill.tableNumber
                      ? ` · Table ${selectedBill.tableNumber}`
                      : ""}
                    {selectedBill.section ? ` · ${selectedBill.section}` : ""}
                    {" · "}
                    {formatCents(selectedBill.totalCents)} so far
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-1">
                  {(["dine_in", "takeaway", "delivery"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={pending}
                      onClick={() => setType(t)}
                      className={cn(
                        "cursor-pointer rounded-md px-2 py-1 text-[10px] font-black uppercase tracking-wide transition-colors",
                        type === t
                          ? "bg-foreground text-background"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t === "dine_in" ? "Dine in" : t}
                    </button>
                  ))}
                </div>
                {type === "dine_in" ? (
                  <div className="flex flex-col gap-1.5">
                    <Label className="text-[11px] font-extrabold uppercase text-muted-foreground">
                      Table (optional)
                    </Label>
                    <Select
                      value={tableId === "" ? "__none" : tableId}
                      onValueChange={(v) => setTableId(v === "__none" ? "" : v)}
                      disabled={pending}
                    >
                      <SelectTrigger className="w-full rounded-xl font-bold">
                        <SelectValue placeholder="Select table…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">— No table —</SelectItem>
                        {tables.map((t) => (
                          <SelectItem key={t._id} value={t._id}>
                            {t.tableNumber} — {t.section}
                            {t.currentBillId !== undefined
                              ? ` · ${t.currentBillNumber ?? "bill open"} (adds to bill)`
                              : t.status !== "empty"
                                ? ` · ${t.status}`
                                : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
                {selectedTable ? (
                  <p className="rounded-lg border bg-muted/20 px-2.5 py-1.5 text-[11px] font-bold text-muted-foreground">
                    Section: {selectedTable.section}
                  </p>
                ) : null}
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label className="text-[11px] font-extrabold uppercase text-muted-foreground">
                      Client (optional)
                    </Label>
                    <Input
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g. John"
                      disabled={pending}
                      className="h-9 rounded-xl font-bold"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label className="text-[11px] font-extrabold uppercase text-muted-foreground">
                      Note (optional)
                    </Label>
                    <Input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="e.g. no ice, allergies…"
                      disabled={pending}
                      className="h-9 rounded-xl font-bold"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {step === 3 ? (
          <div className="flex flex-col gap-3 p-4">
            <p className="text-xs font-bold text-muted-foreground">
              Review and submit
            </p>

            {/* Compact order summary */}
            <div className="rounded-xl border bg-muted/10 p-3">
              <div className="flex items-center justify-between text-[11px] font-black uppercase tracking-wider text-muted-foreground">
                <span>Items ({itemCount})</span>
                <span>{formatCents(totalCents)}</span>
              </div>
              <ul className="mt-2 space-y-1">
                {lines.map((l) => (
                  <li
                    key={`${l.product._id}-${l.soldAsShots}`}
                    className="flex items-center justify-between text-xs font-bold"
                  >
                    <span className="truncate text-foreground">
                      {l.quantity}× {l.product.name}
                      {l.soldAsShots ? " (serve)" : ""}
                    </span>
                    <span className="tabular-nums text-muted-foreground">
                      {formatCents(lineTotal(l))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Bill summary */}
            <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
              <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-primary">
                <IconReceipt className="size-3.5" />
                <span>{billMode === "new" ? "New bill" : "Existing bill"}</span>
              </div>
              <p className="mt-1 text-sm font-extrabold text-foreground">
                {billSummary}
              </p>
              {billMode === "new" && note.trim() !== "" ? (
                <p className="mt-0.5 text-xs font-semibold text-muted-foreground">
                  Note: {note.trim()}
                </p>
              ) : null}
            </div>

          </div>
        ) : null}
      </div>

      {/* Footer: back / next / submit */}
      <div className="flex flex-col gap-2 border-t bg-muted/10 p-4">
        {error ? (
          <p role="alert" className="text-xs font-bold text-destructive">
            {error}
          </p>
        ) : null}

        {step < 3 ? (
          <div className="flex gap-2">
            {step === 2 ? (
              <Button
                variant="outline"
                className="h-11 flex-1 gap-1.5 rounded-xl font-black"
                disabled={pending}
                onClick={() => setStep(1)}
              >
                <IconArrowLeft className="size-4" />
                Back
              </Button>
            ) : null}
            <Button
              className={cn(
                "h-11 flex-1 gap-1.5 rounded-xl font-black shadow-lg shadow-primary/20",
                step === 1 && "w-full",
              )}
              disabled={pending || (step === 1 && lines.length === 0)}
              onClick={goNext}
            >
              Next: {step === 1 ? "Bill" : "Submit"}
              <IconArrowRight className="size-4" />
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="h-12 flex-1 gap-1.5 rounded-xl font-black"
              disabled={pending}
              onClick={() => setStep(2)}
            >
              <IconArrowLeft className="size-4" />
              Back
            </Button>
            <Button
              className="h-12 flex-[2] gap-2 rounded-xl text-sm font-black shadow-lg shadow-primary/20"
              disabled={pending || lines.length === 0}
              onClick={() => void submit()}
            >
              <IconSend className="size-4" />
              {pending ? "Creating…" : "Create & send to counter"}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
