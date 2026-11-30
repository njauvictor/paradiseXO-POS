import * as React from "react"
import { useConvex, useMutation } from "convex/react"
import { toast } from "sonner"
import {
  IconCash,
  IconCheck,
  IconCreditCard,
  IconDeviceMobile,
  IconPlus,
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
import { PaymentLegsList } from "./PaymentLegsList"
import {
  type Draft,
  type ManualLeg,
  blankDraft,
  errorText,
  posCents,
  uid,
} from "./settleBillShared"

type MethodKey = "cash" | "card" | "mpesa"

const METHODS: {
  key: MethodKey
  label: string
  icon: React.ComponentType<{ className?: string }>
  activeText: string
  dotActive: string
  dotIdle: string
  addBtn: string
}[] = [
  {
    key: "cash",
    label: "Cash",
    icon: IconCash,
    activeText: "text-emerald-700",
    dotActive: "border-emerald-600 bg-emerald-600",
    dotIdle: "border-zinc-400",
    addBtn: "bg-emerald-600 hover:bg-emerald-700",
  },
  {
    key: "card",
    label: "Card",
    icon: IconCreditCard,
    activeText: "text-sky-700",
    dotActive: "border-sky-600 bg-sky-600",
    dotIdle: "border-zinc-400",
    addBtn: "bg-sky-600 hover:bg-sky-700",
  },
  {
    key: "mpesa",
    label: "M-Pesa",
    icon: IconDeviceMobile,
    activeText: "text-cyan-700",
    dotActive: "border-cyan-600 bg-cyan-600",
    dotIdle: "border-zinc-400",
    addBtn: "bg-cyan-600 hover:bg-cyan-700",
  },
]

const nowTime = () => new Date().toTimeString().slice(0, 5)

/**
 * Settle a bill — one payment method at a time. Left column enters the
 * payment (amount + optional details on one row), right column lists every
 * payment added so far.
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

  const [legs, setLegs] = React.useState<ManualLeg[]>([])
  const [method, setMethod] = React.useState<MethodKey>("cash")
  const [draft, setDraft] = React.useState<Draft>(blankDraft())
  const [formError, setFormError] = React.useState<string | null>(null)
  const [settling, setSettling] = React.useState(false)

  // Reset whenever dialog opens for a bill
  React.useEffect(() => {
    if (open && bill !== null) {
      setLegs([])
      setMethod("cash")
      setDraft(blankDraft())
      setFormError(null)
    }
  }, [open, bill?._id])

  const legsTotal = legs.reduce((s, l) => s + l.amountCents, 0)
  const leftover = Math.max(0, remaining - legsTotal)

  const patchDraft = (patch: Partial<Draft>) =>
    setDraft((prev) => ({ ...prev, ...patch }))

  // Untouched draft auto-fills whatever balance is still due.
  React.useEffect(() => {
    if (draft.amountDirty) return
    const s = (leftover / 100).toFixed(2)
    setDraft((prev) =>
      prev.amount === s && prev.tendered === s && !prev.tenderedDirty
        ? prev
        : {
            ...prev,
            amount: s,
            tendered: prev.tenderedDirty ? prev.tendered : s,
          },
    )
  }, [leftover, draft.amountDirty, draft.tenderedDirty])

  const draftCents = draft.amountDirty
    ? posCents(draft.amount)
    : leftover
  const coveredCents = legsTotal + draftCents
  const finalLeftover = Math.max(0, remaining - coveredCents)
  const isFullSettlement = coveredCents >= remaining && remaining > 0
  const overBy = coveredCents - remaining

  const buildLeg = (): { leg?: ManualLeg; error?: string } => {
    const cents = parseCents(draft.amount)
    if (cents === null || cents <= 0) {
      return { error: "Enter a valid amount" }
    }
    if (method === "cash") {
      const tendered =
        draft.tendered.trim() !== "" ? parseCents(draft.tendered) : undefined
      if (tendered !== undefined && tendered !== null && tendered < cents) {
        return { error: "Tendered is less than the amount" }
      }
      return {
        leg: {
          id: uid(),
          method: "cash",
          amountCents: cents,
          tenderedCents: tendered ?? undefined,
        },
      }
    }
    if (method === "card") {
      return {
        leg: {
          id: uid(),
          method: "card",
          amountCents: cents,
          payerName: draft.cardName.trim() !== "" ? draft.cardName.trim() : undefined,
          referenceCode:
            draft.cardCode.trim() !== "" ? draft.cardCode.trim() : undefined,
          transactionAt: draft.time.trim() !== "" ? draft.time.trim() : nowTime(),
        },
      }
    }
    return {
      leg: {
        id: uid(),
        method: "mobile",
        amountCents: cents,
        payerName: draft.name.trim() !== "" ? draft.name.trim() : undefined,
        referenceCode: draft.code.trim() !== "" ? draft.code.trim() : undefined,
        transactionAt: draft.time.trim() !== "" ? draft.time.trim() : undefined,
      },
    }
  }

  const addPayment = () => {
    if (bill === null) return
    const { leg, error } = buildLeg()
    if (error) {
      setFormError(error)
      return
    }
    if (!leg) return

    const projected = legsTotal + leg.amountCents
    if (projected > remaining) {
      setFormError(
        `Exceeds bill balance by ${formatCents(projected - remaining)}`,
      )
      return
    }

    const change =
      leg.method === "cash" && leg.tenderedCents != null
        ? leg.tenderedCents - leg.amountCents
        : 0

    setLegs((prev) => [...prev, leg])
    setDraft((prev) => ({ ...prev, amount: "", amountDirty: false }))
    setFormError(null)
    if (change > 0) toast.info(`Change due: ${formatCents(change)}`)

    const remainingAfter = Math.max(0, remaining - projected)
    if (remainingAfter === 0) {
      toast.success("Bill fully covered — hit Settle to complete.")
    } else {
      toast.info(
        `Added ${formatCents(leg.amountCents)} · ${formatCents(remainingAfter)} left`,
      )
    }
  }

  const removeLeg = (id: string) =>
    setLegs((prev) => prev.filter((l) => l.id !== id))

  const settle = async () => {
    if (bill === null) return

    // Include the in-progress draft as a final leg when it has an amount.
    const draftLegs: ManualLeg[] = []
    if (draft.amount.trim() !== "") {
      const cents = parseCents(draft.amount)
      if (cents === null) {
        setFormError("Enter a valid amount")
        return
      }
      if (cents > 0) {
        const { leg, error } = buildLeg()
        if (error) {
          setFormError(error)
          return
        }
        if (leg) draftLegs.push(leg)
      }
    }

    const legsToSettle = [...legs, ...draftLegs]
    const settleNowTotal = legsToSettle.reduce((s, l) => s + l.amountCents, 0)

    if (settleNowTotal <= 0) {
      toast.error("Enter an amount and add a payment first")
      return
    }
    if (settleNowTotal > remaining) {
      toast.error(
        `Total exceeds the bill balance by ${formatCents(settleNowTotal - remaining)}`,
      )
      return
    }

    setDraft((prev) => ({ ...prev, amount: "", amountDirty: false }))
    setFormError(null)
    setSettling(true)
    const failures: string[] = []

    try {
      if (legsToSettle.length > 0) {
        let atomicSuccess = false
        if (legsToSettle.length > 1) {
          try {
            const shared = {
              sessionToken,
              billId: bill._id,
            }
            if (canSettleDirectly) {
              await takeBillPayments({
                ...shared,
                legs: legsToSettle.map((leg) => ({
                  method: leg.method,
                  amountCents: leg.amountCents,
                  tenderedCents:
                    leg.method === "cash" ? leg.tenderedCents : undefined,
                })),
              })
            } else {
              await requestBillPayments({
                ...shared,
                legs: legsToSettle.map((leg) => ({
                  method: leg.method,
                  amountCents: leg.amountCents,
                  tenderedCents:
                    leg.method === "cash" ? leg.tenderedCents : undefined,
                  payerName: leg.payerName,
                  referenceCode: leg.referenceCode,
                  transactionAt: leg.transactionAt,
                })),
              })
            }
            atomicSuccess = true
          } catch {
            atomicSuccess = false
          }
        }

        if (!atomicSuccess) {
          const settledIds = new Set<string>()
          for (const leg of legsToSettle) {
            try {
              const base = {
                sessionToken,
                billId: bill._id,
                method: leg.method,
                amountCents: leg.amountCents,
                tenderedCents:
                  leg.method === "cash" ? leg.tenderedCents : undefined,
              }
              if (canSettleDirectly) {
                await takeBillPayment(base)
              } else {
                await requestBillPayment({
                  ...base,
                  payerName: leg.payerName,
                  referenceCode: leg.referenceCode,
                  transactionAt: leg.transactionAt,
                })
              }
              settledIds.add(leg.id)
            } catch (cause) {
              failures.push(`${leg.method}: ${errorText(cause)}`)
            }
          }
          if (settledIds.size > 0) {
            setLegs((prev) => prev.filter((l) => !settledIds.has(l.id)))
          }
        } else {
          setLegs([])
        }
      }

      if (failures.length === 0) {
        const isPaidFull = settleNowTotal >= remaining
        if (canSettleDirectly && settleNowTotal > 0) {
          void printBillSlipById(convex, bill._id, sessionToken, "receipt").catch(
            () => {},
          )
        }
        toast.success(
          canSettleDirectly
            ? isPaidFull
              ? `${bill.billNumber} — bill settled in full`
              : `${bill.billNumber} — partial payment of ${formatCents(settleNowTotal)} completed`
            : isPaidFull
              ? `${bill.billNumber} — sent for counter confirmation`
              : `${bill.billNumber} — partial payment sent for confirmation`,
        )
        onOpenChange(false)
      } else {
        toast.error(`Partially applied — ${failures.join("; ")}`)
      }
    } finally {
      setSettling(false)
    }
  }

  const activeMethod = METHODS.find((m) => m.key === method)!
  const ActiveIcon = activeMethod.icon

  const field = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    placeholder: string,
    extra?: string,
  ) => (
    <div className={cn("min-w-0", extra)}>
      <label className="text-[9px] font-black uppercase tracking-wider text-zinc-400">
        {label}
      </label>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-0.5 h-9 rounded-lg border-zinc-300 text-xs font-bold"
      />
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[80vw] h-[90vh] max-h-[90vh] sm:max-w-[80vw] flex flex-col p-0 overflow-hidden bg-white border-zinc-200 text-zinc-900 shadow-2xl">
        <DialogHeader className="px-6 pt-4 pb-3 border-b-2 border-emerald-600 bg-white">
          <div className="flex items-center justify-between gap-4">
            <DialogTitle className="text-xl font-black text-zinc-900 tracking-tight flex items-baseline gap-2 min-w-0">
              <span className="truncate">
                {bill?.billNumber}
                <span className="ml-2 text-sm font-bold text-zinc-500">
                  {bill?.tableNumber
                    ? `Table ${bill.tableNumber}${bill.section ? ` · ${bill.section}` : ""}`
                    : (bill?.customerName ?? bill?.type.replace("_", " "))}
                </span>
              </span>
            </DialogTitle>
            <div className="flex items-baseline gap-4 shrink-0">
              <span className="text-[11px] font-black uppercase tracking-wider text-zinc-500">
                Total {formatCents(billTotal)}
              </span>
              <span className="text-[11px] font-black uppercase tracking-wider text-emerald-600">
                Paid {formatCents(billPaid)}
              </span>
              <span className="font-mono text-2xl font-black text-emerald-700 tabular-nums leading-none">
                {formatCents(remaining)}
              </span>
            </div>
          </div>
          <DialogDescription className="sr-only">
            Take payment for this bill using one or more tender methods.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="mx-auto grid h-full w-full max-w-6xl grid-cols-1 gap-5 lg:grid-cols-[3fr_2fr]">
            {/* LEFT — payment entry */}
            <div className="flex flex-col gap-4">
              {/* Method radios */}
              <div className="flex items-center gap-1 rounded-xl border-2 border-zinc-200 bg-zinc-50 p-1.5 w-fit">
                {METHODS.map((m) => {
                  const Icon = m.icon
                  const isSelected = method === m.key
                  return (
                    <button
                      key={m.key}
                      type="button"
                      onClick={() => {
                        setMethod(m.key)
                        setFormError(null)
                      }}
                      aria-pressed={isSelected}
                      className={cn(
                        "flex h-9 cursor-pointer items-center gap-2 rounded-lg px-4 text-sm font-black transition-colors",
                        isSelected ? "bg-white shadow-sm" : "hover:bg-white/60",
                        isSelected ? m.activeText : "text-zinc-500",
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-4 items-center justify-center rounded-full border-2 transition-colors",
                          isSelected ? m.dotActive : m.dotIdle,
                        )}
                      >
                        {isSelected ? (
                          <span className="size-1.5 rounded-full bg-white" />
                        ) : null}
                      </span>
                      <Icon className="size-4" />
                      {m.label}
                    </button>
                  )
                })}
              </div>

              {/* Entry row — everything on one line, no card chrome */}
              <div>
                <div className="flex items-end gap-2">
                  <span
                    className={cn(
                      "flex h-9 w-20 shrink-0 items-center gap-1.5 text-sm font-black",
                      activeMethod.activeText,
                    )}
                  >
                    <ActiveIcon className="size-5" />
                    {activeMethod.label}
                  </span>

                  {method === "cash" ? (
                    <div className="min-w-0 flex-1">
                      <label className="text-[9px] font-black uppercase tracking-wider text-zinc-400">
                        Amount (KES)
                      </label>
                      <Input
                        inputMode="decimal"
                        value={draft.amount}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) =>
                          patchDraft({ amount: e.target.value, amountDirty: true })
                        }
                        placeholder="0.00"
                        className="mt-0.5 h-10 rounded-lg border-zinc-300 font-mono text-lg font-black"
                      />
                    </div>
                  ) : method === "card" ? (
                    <>
                      {field("Name", draft.cardName, (v) => patchDraft({ cardName: v }), "Cardholder", "flex-1")}
                      {field("Code", draft.cardCode, (v) => patchDraft({ cardCode: v }), "Auth", "w-28 shrink-0")}
                      <div className="w-20 shrink-0">
                        {field("Time", draft.time, (v) => patchDraft({ time: v }), "14:30", "")}
                      </div>
                      <div className="min-w-0 flex-1">
                        <label className="text-[9px] font-black uppercase tracking-wider text-zinc-400">
                          Amount (KES)
                        </label>
                        <Input
                          inputMode="decimal"
                          value={draft.amount}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            patchDraft({ amount: e.target.value, amountDirty: true })
                          }
                          placeholder="0.00"
                          className="mt-0.5 h-10 rounded-lg border-zinc-300 font-mono text-lg font-black"
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      {field("Name", draft.name, (v) => patchDraft({ name: v }), "Payer", "flex-1")}
                      {field("Code", draft.code, (v) => patchDraft({ code: v }), "M-Pesa code", "w-28 shrink-0")}
                      <div className="w-20 shrink-0">
                        {field("Time", draft.time, (v) => patchDraft({ time: v }), "14:30", "")}
                      </div>
                      <div className="min-w-0 flex-1">
                        <label className="text-[9px] font-black uppercase tracking-wider text-zinc-400">
                          Amount (KES)
                        </label>
                        <Input
                          inputMode="decimal"
                          value={draft.amount}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) =>
                            patchDraft({ amount: e.target.value, amountDirty: true })
                          }
                          placeholder="0.00"
                          className="mt-0.5 h-10 rounded-lg border-zinc-300 font-mono text-lg font-black"
                        />
                      </div>
                    </>
                  )}

                  <Button
                    type="button"
                    onClick={addPayment}
                    disabled={settling}
                    className={cn(
                      "h-10 shrink-0 rounded-lg px-5 text-sm font-black text-white gap-1.5 cursor-pointer",
                      activeMethod.addBtn,
                    )}
                  >
                    <IconPlus className="size-4" />
                    Add
                  </Button>
                </div>

                {formError ? (
                  <p className="pt-2 text-xs font-black text-rose-600">
                    {formError}
                  </p>
                ) : null}
              </div>
            </div>

            {/* RIGHT — payments display */}
            <div className="flex min-h-0 flex-col gap-3">
              <p className="text-[11px] font-black uppercase tracking-widest text-zinc-500">
                Payments on this bill
              </p>
              {legs.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-xl border-2 border-dashed border-zinc-300">
                  <p className="text-sm font-bold text-zinc-400">
                    No payments added yet — enter an amount on the left and hit Add
                  </p>
                </div>
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <PaymentLegsList
                    manualLegs={legs}
                    stkLegs={[]}
                    c2bAllocations={[]}
                    c2bTotal={0}
                    legsTotal={legsTotal}
                    leftover={leftover}
                    overBy={overBy}
                    settling={settling}
                    onRemoveManualLeg={removeLeg}
                    onRemoveStkLeg={() => {}}
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer with primary action */}
        <div className="p-4 border-t-2 border-emerald-600 bg-white flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={settling}
            className="h-12 px-5 rounded-xl text-sm font-black border-zinc-300 text-zinc-600 hover:bg-zinc-100 cursor-pointer"
          >
            Cancel
          </Button>

          <Button
            type="button"
            onClick={() => void settle()}
            disabled={
              settling || remaining <= 0 || overBy > 0 || coveredCents <= 0
            }
            className={cn(
              "h-12 px-6 flex-1 rounded-xl text-white font-black text-sm gap-2 cursor-pointer shadow-lg transition-all border-2",
              isFullSettlement
                ? "bg-emerald-600 hover:bg-emerald-700 border-emerald-700 shadow-emerald-600/30"
                : "bg-amber-600 hover:bg-amber-700 border-amber-700 shadow-amber-600/30",
            )}
          >
            <IconCheck className="size-5 shrink-0" />
            <span className="truncate">
              {settling
                ? "Settling…"
                : coveredCents > 0
                  ? canSettleDirectly
                    ? isFullSettlement
                      ? `Settle Bill · ${formatCents(coveredCents)} (Full)`
                      : `Charge ${formatCents(coveredCents)} (${formatCents(finalLeftover)} left)`
                    : isFullSettlement
                      ? `Send ${formatCents(coveredCents)} for Full Approval`
                      : `Send ${formatCents(coveredCents)} for Approval`
                  : "Add a Payment First"}
            </span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
