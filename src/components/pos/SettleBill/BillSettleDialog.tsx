import * as React from "react"
import { useConvex, useMutation } from "convex/react"
import { toast } from "sonner"
import {
  IconCash,
  IconCheck,
  IconCreditCard,
  IconDeviceMobile,
  IconPlus,
  IconX,
} from "@tabler/icons-react"

import { api } from "../../../../convex/_generated/api"
import type { PosBill } from "#/components/pos/posShared"
import { formatCents, parseCents } from "#/lib/format"
import { printBillSlipById } from "#/lib/slipPrint"
import { cn } from "#/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { errorText, uid } from "./settleBillShared"

type MethodKey = "cash" | "card" | "mpesa"

const METHODS: {
  key: MethodKey
  label: string
  icon: React.ComponentType<{ className?: string }>
  active: string
  idle: string
}[] = [
  {
    key: "cash",
    label: "Cash",
    icon: IconCash,
    active: "border-emerald-600 bg-emerald-600 text-white",
    idle: "border-zinc-300 bg-white text-zinc-600 hover:border-emerald-400",
  },
  {
    key: "card",
    label: "Card",
    icon: IconCreditCard,
    active: "border-sky-600 bg-sky-600 text-white",
    idle: "border-zinc-300 bg-white text-zinc-600 hover:border-sky-400",
  },
  {
    key: "mpesa",
    label: "M-Pesa",
    icon: IconDeviceMobile,
    active: "border-cyan-600 bg-cyan-600 text-white",
    idle: "border-zinc-300 bg-white text-zinc-600 hover:border-cyan-400",
  },
]

const METHOD_MAP = { cash: "cash", card: "card", mpesa: "mobile" } as const

type ExtraLeg = { id: string; method: MethodKey; amount: string }

/**
 * Settle a bill — pick a method, amount is pre-filled with the balance,
 * hit Settle. Tick "split" to add more payment rows for mixed tenders.
 */
export function BillSettleDialog({
  bill,
  pendingCents = 0,
  sessionToken,
  canSettleDirectly = false,
  open,
  onOpenChange,
}: {
  bill: PosBill | null
  pendingCents?: number
  sessionToken?: string
  canSettleDirectly?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const convex = useConvex()
  const requestBillPayment = useMutation(api.sales.requestBillPayment)
  const takeBillPayment = useMutation(api.sales.takeBillPayment)
  const takeBillPayments = useMutation(api.sales.takeBillPayments)
  const requestBillPayments = useMutation(api.sales.requestBillPayments)

  const billTotal = bill?.totalCents ?? 0
  const billPaid = bill?.paidCents ?? 0
  const totalDue = Math.max(0, billTotal - billPaid - pendingCents)
  const remaining =
    bill && typeof bill.payableCents === "number" && bill.payableCents > 0
      ? bill.payableCents
      : totalDue

  const [method, setMethod] = React.useState<MethodKey>("cash")
  const [amount, setAmount] = React.useState("")
  const [split, setSplit] = React.useState(false)
  const [extraLegs, setExtraLegs] = React.useState<ExtraLeg[]>([])
  const [settling, setSettling] = React.useState(false)

  // Reset + pre-fill with the balance whenever the dialog opens.
  React.useEffect(() => {
    if (open && bill !== null) {
      setMethod("cash")
      setAmount((remaining / 100).toFixed(2))
      setSplit(false)
      setExtraLegs([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bill?._id])

  const mainCents = parseCents(amount) ?? 0
  const extraCents = extraLegs.map((l) => parseCents(l.amount) ?? 0)
  const totalCents = mainCents + extraCents.reduce((s, c) => s + c, 0)
  const overBy = totalCents - remaining
  const isFull = totalCents >= remaining && remaining > 0

  // Amount to suggest for a new split row: whatever is left after the
  // main payment and existing rows.
  const suggestedExtra = () =>
    Math.max(0, remaining - mainCents - extraCents.reduce((s, c) => s + c, 0))

  const addExtraLeg = () => {
    setExtraLegs((prev) => [
      ...prev,
      {
        id: uid(),
        method: "mpesa",
        amount: (suggestedExtra() / 100).toFixed(2),
      },
    ])
  }

  const patchExtra = (id: string, patch: Partial<ExtraLeg>) =>
    setExtraLegs((prev) =>
      prev.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    )

  const settle = async () => {
    if (bill === null || totalCents <= 0) return
    if (overBy > 0) {
      toast.error(`Total exceeds the balance by ${formatCents(overBy)}`)
      return
    }
    // Rows with an empty/zero amount are ignored; invalid text blocks.
    const legs: { method: "cash" | "card" | "mobile"; amountCents: number }[] =
      []
    if (mainCents > 0) {
      legs.push({ method: METHOD_MAP[method], amountCents: mainCents })
    }
    for (const l of extraLegs) {
      if (l.amount.trim() === "") continue
      const c = parseCents(l.amount)
      if (c === null) {
        toast.error("Enter a valid amount on every payment row")
        return
      }
      if (c > 0) legs.push({ method: METHOD_MAP[l.method], amountCents: c })
    }
    if (legs.length === 0) {
      toast.error("Enter an amount first")
      return
    }

    setSettling(true)
    try {
      const shared = { sessionToken, billId: bill._id }
      if (legs.length > 1) {
        if (canSettleDirectly) {
          await takeBillPayments({ ...shared, legs })
        } else {
          await requestBillPayments({ ...shared, legs })
        }
      } else {
        const leg = legs[0]
        if (canSettleDirectly) {
          await takeBillPayment({ ...shared, ...leg })
        } else {
          await requestBillPayment({ ...shared, ...leg })
        }
      }
      if (canSettleDirectly) {
        void printBillSlipById(convex, bill._id, sessionToken, "receipt").catch(
          () => {},
        )
      }
      toast.success(
        canSettleDirectly
          ? isFull
            ? `${bill.billNumber} — bill settled in full`
            : `${bill.billNumber} — ${formatCents(totalCents)} paid, ${formatCents(remaining - totalCents)} left`
          : isFull
            ? `${bill.billNumber} — sent for counter confirmation`
            : `${bill.billNumber} — payment sent for confirmation`,
      )
      onOpenChange(false)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setSettling(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[440px] max-w-[94vw] max-h-[92dvh] overflow-y-auto p-0 bg-white border-zinc-200 text-zinc-900 shadow-2xl">
        <DialogHeader className="px-4 sm:px-5 pt-4 pb-3 border-b border-zinc-200">
          <DialogTitle className="text-base sm:text-lg font-black text-zinc-900 tracking-tight truncate">
            {bill?.billNumber}
            <span className="ml-2 text-xs sm:text-sm font-bold text-zinc-500">
              {bill?.tableNumber
                ? `Table ${bill.tableNumber}${bill.tableName ? ` · ${bill.tableName}` : ""}${bill.section ? ` · ${bill.section}` : ""}`
                : (bill?.customerName ?? bill?.type.replace("_", " "))}
            </span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            Take payment for this bill.
          </DialogDescription>
        </DialogHeader>

        <div className="px-4 sm:px-5 py-4 flex flex-col gap-3.5 sm:gap-4">
          {/* Amount due */}
          <div className="text-center">
            <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
              Amount due
            </p>
            <p className="font-mono text-3xl sm:text-4xl font-black text-emerald-700 tabular-nums leading-tight">
              {formatCents(remaining)}
            </p>
            {billPaid > 0 ? (
              <p className="text-[11px] font-bold text-zinc-400">
                Total {formatCents(billTotal)} · Paid {formatCents(billPaid)}
              </p>
            ) : null}
          </div>

          {/* Main payment — method + amount */}
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            {METHODS.map((m) => {
              const Icon = m.icon
              const isSelected = method === m.key
              return (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setMethod(m.key)}
                  aria-pressed={isSelected}
                  className={cn(
                    "flex h-12 cursor-pointer items-center justify-center gap-1.5 sm:gap-2 rounded-xl border-2 text-xs sm:text-sm font-black transition-all active:scale-95",
                    isSelected ? m.active : m.idle,
                  )}
                >
                  <Icon className="size-4 sm:size-5 shrink-0" />
                  <span className="truncate">{m.label}</span>
                </button>
              )
            })}
          </div>
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className="h-14 rounded-xl border-2 border-zinc-300 text-center font-mono text-2xl font-black"
          />

          {/* Split toggle */}
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-bold text-zinc-600">
            <input
              type="checkbox"
              checked={split}
              onChange={(e) => {
                setSplit(e.target.checked)
                if (!e.target.checked) setExtraLegs([])
              }}
              className="size-4 accent-emerald-600"
            />
            Split into more payment types
          </label>

          {/* Extra payment rows */}
          {split ? (
            <div className="flex flex-col gap-2">
              {extraLegs.map((leg) => (
                <div key={leg.id} className="flex items-center gap-2">
                  <select
                    value={leg.method}
                    onChange={(e) =>
                      patchExtra(leg.id, {
                        method: e.target.value as MethodKey,
                      })
                    }
                    className="h-11 w-24 sm:w-32 shrink-0 rounded-lg border-2 border-zinc-300 bg-white px-2 text-xs sm:text-sm font-black text-zinc-700"
                  >
                    {METHODS.map((m) => (
                      <option key={m.key} value={m.key}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <Input
                    inputMode="decimal"
                    value={leg.amount}
                    onChange={(e) =>
                      patchExtra(leg.id, { amount: e.target.value })
                    }
                    placeholder="0.00"
                    className="h-11 min-w-0 flex-1 rounded-lg border-2 border-zinc-300 text-center font-mono text-lg font-black"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setExtraLegs((prev) => prev.filter((l) => l.id !== leg.id))
                    }
                    className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Remove"
                  >
                    <IconX className="size-4" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={addExtraLeg}
                className="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-zinc-300 text-sm font-black text-zinc-500 hover:border-emerald-400 hover:text-emerald-600"
              >
                <IconPlus className="size-4" />
                Add payment
              </button>
            </div>
          ) : null}

          {overBy > 0 ? (
            <p className="text-center text-xs font-black text-rose-600">
              Total exceeds balance by {formatCents(overBy)}
            </p>
          ) : null}

          {/* Settle */}
          <Button
            type="button"
            onClick={() => void settle()}
            disabled={settling || remaining <= 0 || totalCents <= 0 || overBy > 0}
            className={cn(
              "h-14 w-full rounded-xl text-white font-black text-base gap-2 cursor-pointer shadow-lg transition-all",
              isFull
                ? "bg-emerald-600 hover:bg-emerald-700"
                : "bg-amber-600 hover:bg-amber-700",
            )}
          >
            <IconCheck className="size-5 shrink-0" />
            {settling
              ? "Settling…"
              : totalCents > 0 && totalCents < remaining
                ? canSettleDirectly
                  ? `Charge ${formatCents(totalCents)} — ${formatCents(remaining - totalCents)} bal`
                  : `Send for approval`
                : canSettleDirectly
                  ? "Settle Bill"
                  : "Send for approval"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
