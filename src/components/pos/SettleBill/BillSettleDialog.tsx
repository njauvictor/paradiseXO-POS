import * as React from "react"
import { useAction, useConvex, useMutation, useQuery } from "convex/react"
import { toast } from "sonner"
import {
  IconCash,
  IconCheck,
  IconChevronDown,
  IconCoin,
  IconGlassCocktail,
  IconReceipt,
} from "@tabler/icons-react"

import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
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
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { CardPaymentPanel } from "./cardPayments"
import { CashPaymentPanel } from "./cashPayments"
import { MpesaC2bPanel } from "./mpesaC2B"
import { MpesaManualPanel } from "./mpesaManual"
import { MpesaStkPanel } from "./mpesaSTK"
import { PaymentLegsList } from "./PaymentLegsList"
import { RecentMpesaTxns } from "./RecentMpesaTxns"
import {
  type C2bSelectionMap,
  type Draft,
  FORM_KEYS,
  type FormKey,
  METHOD_BUTTONS,
  type ManualLeg,
  type MpesaTxn,
  PANEL_ORDER,
  type Panel,
  type StkLeg,
  blankDraft,
  errorText,
  posCents,
  uid,
} from "./settleBillShared"

/**
 * Settle a bill with any combination of tender legs — cash, card, M-Pesa STK
 * push, manual M-Pesa (SMS details), and C2B till payments — in one go.
 * Supports single full settlement, single partial payment, or multi-leg split payment.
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
  const stkPush = useAction(api.mpesa.stkPush)
  const queryStkStatus = useAction(api.mpesa.queryStkStatus)
  const simulateC2bPayment = useAction(api.mpesa.simulateC2bPayment)
  const allocate = useMutation(api.mpesa.allocateC2bToBill)
  const addBillTipItem = useMutation(api.sales.addBillTipItem)
  const mpesaMode = useQuery(api.mpesa.getMpesaMode)
  const tipProducts = useQuery(
    api.catalog.posProducts,
    open && bill !== null
      ? sessionToken !== undefined
        ? { sessionToken }
        : {}
      : "skip",
  )

  // Calculate bill totals accurately
  const billTotal = bill?.totalCents ?? 0
  const billPaid = bill?.paidCents ?? 0
  const totalDue = Math.max(0, billTotal - billPaid - pendingCents)

  // If payableCents is greater than 0, respect it; otherwise fallback to totalDue
  const remaining =
    bill && typeof bill.payableCents === "number" && bill.payableCents > 0
      ? bill.payableCents
      : totalDue

  const [manualLegs, setManualLegs] = React.useState<ManualLeg[]>([])
  const [stkLegs, setStkLegs] = React.useState<StkLeg[]>([])
  const [c2bSel, setC2bSel] = React.useState<C2bSelectionMap>({})

  // Payment methods the customer is using — checkbox multi-select. Each
  // checked method gets its own form panel with an amount that auto-fills
  // the amount still due.
  const [selected, setSelected] = React.useState<Set<Panel>>(new Set())
  const [drafts, setDrafts] = React.useState<Record<FormKey, Draft>>({
    cash: blankDraft(),
    card: blankDraft(),
    stk: blankDraft(),
    mpesa: blankDraft(),
  })
  const [panelErrors, setPanelErrors] = React.useState<
    Partial<Record<FormKey, string>>
  >({})
  const [note, setNote] = React.useState("")
  // Tip: cash amount rides on the payment as tipCents; a drink tip is a real
  // order item added to the bill (stock debits normally).
  const [tipMode, setTipMode] = React.useState<"none" | "cash" | "drink">("none")
  const [tipCash, setTipCash] = React.useState("")
  const [tipProductId, setTipProductId] = React.useState("")
  const [tipQty, setTipQty] = React.useState("1")
  const [addingTip, setAddingTip] = React.useState(false)
  const [settling, setSettling] = React.useState(false)
  const [stkSending, setStkSending] = React.useState(false)
  const [checkingTxnId, setCheckingTxnId] =
    React.useState<Id<"mpesaTransactions"> | null>(null)
  const [simulatingC2b, setSimulatingC2b] = React.useState(false)

  const mpesaArgs =
    open && bill !== null
      ? sessionToken !== undefined
        ? { sessionToken, unallocated: true, limit: 50 }
        : { unallocated: true, limit: 50 }
      : "skip"
  const received = useQuery(api.mpesa.listMpesaTransactions, mpesaArgs) as
    | MpesaTxn[]
    | undefined

  const billTxns = useQuery(
    api.mpesa.listMpesaTransactions,
    open && bill !== null
      ? sessionToken !== undefined
        ? { sessionToken, billId: bill._id, limit: 10 }
        : { billId: bill._id, limit: 10 }
      : "skip",
  ) as MpesaTxn[] | undefined

  // Reset whenever dialog opens for a bill
  React.useEffect(() => {
    if (open && bill !== null) {
      setManualLegs([])
      setStkLegs([])
      setC2bSel({})
      setSelected(new Set())
      setDrafts({
        cash: blankDraft(),
        card: blankDraft(),
        stk: blankDraft(),
        mpesa: blankDraft(),
      })
      setPanelErrors({})
      setNote("")
      setTipMode("none")
      setTipCash("")
      setTipProductId("")
      setTipQty("1")
    }
  }, [open, bill?._id])

  const cashTipCents =
    tipMode === "cash" ? (parseCents(tipCash) ?? 0) : 0
  const tipProduct = (tipProducts ?? []).find((p) => p._id === tipProductId)

  const addDrinkTip = async () => {
    if (bill === null || tipProduct === undefined) return
    const qty = Math.floor(Number(tipQty))
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error("Enter a valid tip quantity")
      return
    }
    setAddingTip(true)
    try {
      await addBillTipItem({
        sessionToken,
        billId: bill._id,
        productId: tipProduct._id,
        quantity: qty,
      })
      toast.success(
        `Tip added — ${qty}× ${tipProduct.name}`,
      )
      setTipProductId("")
      setTipQty("1")
      setTipMode("none")
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setAddingTip(false)
    }
  }

  const c2bAllocations = React.useMemo(
    () =>
      Object.entries(c2bSel)
        .filter(([, s]) => s?.on === true && s.amountCents > 0)
        .map(([txnId, s]) => ({
          txnId: txnId as Id<"mpesaTransactions">,
          amountCents: s!.amountCents,
        })),
    [c2bSel],
  )
  const c2bTotal = c2bAllocations.reduce((s, a) => s + a.amountCents, 0)
  const manualTotal = manualLegs.reduce((s, l) => s + l.amountCents, 0)
  const stkTotal = stkLegs
    .filter((l) => l.status !== "failed")
    .reduce((s, l) => s + l.amountCents, 0)
  const legsTotal = manualTotal + stkTotal + c2bTotal
  const leftover = Math.max(0, remaining - legsTotal)
  const legCount = manualLegs.length + stkLegs.length + c2bAllocations.length

  const patchDraft = (key: FormKey, patch: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }))

  const setPanelError = (key: FormKey, msg: string | null) =>
    setPanelErrors((prev) => {
      const next = { ...prev }
      if (msg === null) delete next[key]
      else next[key] = msg
      return next
    })

  // Toggle a payment method on/off. Checking opens its form panel; the
  // amount auto-fills the amount still due (see the sync effect below).
  const toggleMethod = (key: Panel) => {
    const was = selected.has(key)
    setSelected((prev) => {
      const next = new Set(prev)
      if (was) next.delete(key)
      else next.add(key)
      return next
    })
    if (was) {
      if (key === "c2b") setC2bSel({})
      else {
        setDrafts((prev) => ({ ...prev, [key]: blankDraft() }))
        setPanelError(key, null)
      }
    }
  }

  const dirtyDraftCents = (k: FormKey) =>
    drafts[k].amountDirty ? posCents(drafts[k].amount) : 0

  // Amount available to a method = leftover minus every other checked
  // method's effective amount. Typed (dirty) drafts always reserve their
  // amount; untouched drafts claim in panel order — the first untouched
  // method gets the remaining balance, later ones get what's left.
  const availFor = (k: FormKey) => {
    let reserved = 0
    for (const j of FORM_KEYS) {
      if (j === k || !selected.has(j) || !drafts[j].amountDirty) continue
      reserved += posCents(drafts[j].amount)
    }
    for (const j of FORM_KEYS) {
      if (j === k) break
      if (!selected.has(j) || drafts[j].amountDirty) continue
      reserved += Math.max(0, leftover - reserved)
    }
    return Math.max(0, leftover - reserved)
  }

  // Total manually typed into checked methods — reserved against C2B picks.
  const draftReservedCents = FORM_KEYS.filter((k) => selected.has(k)).reduce(
    (s, k) => s + dirtyDraftCents(k),
    0,
  )

  // Keep every untouched draft's amount synced to what's still available —
  // same order-aware claim logic as availFor.
  React.useEffect(() => {
    setDrafts((prev) => {
      let reserved = 0
      for (const k of FORM_KEYS) {
        if (selected.has(k) && prev[k].amountDirty) {
          reserved += posCents(prev[k].amount)
        }
      }
      let claimed = 0
      let changed = false
      const next = { ...prev }
      for (const k of FORM_KEYS) {
        if (!selected.has(k) || prev[k].amountDirty) continue
        const avail = Math.max(0, leftover - reserved - claimed)
        claimed += avail
        const s = (avail / 100).toFixed(2)
        let d = prev[k]
        if (d.amount !== s) {
          d = { ...d, amount: s }
          changed = true
        }
        if (k === "cash" && !d.tenderedDirty && d.tendered !== s) {
          d = { ...d, tendered: s }
          changed = true
        }
        if (d !== prev[k]) next[k] = d
      }
      return changed ? next : prev
    })
  }, [leftover, selected, drafts])

  // Build a payment leg from a method's draft.
  const buildLeg = (key: FormKey): { leg?: ManualLeg; error?: string } => {
    const d = drafts[key]
    const cents = parseCents(d.amount)
    if (cents === null || cents <= 0) {
      return { error: "Enter a valid amount" }
    }
    if (key === "cash" || key === "card") {
      const tendered =
        key === "cash" && d.tendered.trim() !== ""
          ? parseCents(d.tendered)
          : undefined
      if (tendered !== undefined && tendered !== null && tendered < cents) {
        return { error: "Tendered amount is less than the payment amount" }
      }
      return {
        leg: {
          id: uid(),
          method: key,
          amountCents: cents,
          tenderedCents: tendered ?? undefined,
          payerName:
            key === "card" && d.cardName.trim() !== ""
              ? d.cardName.trim()
              : undefined,
          referenceCode:
            key === "card" && d.cardCode.trim() !== ""
              ? d.cardCode.trim()
              : undefined,
          transactionAt:
            key === "card" ? new Date().toTimeString().slice(0, 5) : undefined,
        },
      }
    }
    if (key === "mpesa") {
      if (
        d.name.trim() === "" ||
        d.code.trim() === "" ||
        d.time.trim() === ""
      ) {
        return { error: "Enter name, M-Pesa code and time from the SMS" }
      }
      return {
        leg: {
          id: uid(),
          method: "mobile",
          amountCents: cents,
          payerName: d.name.trim(),
          referenceCode: d.code.trim(),
          transactionAt: d.time.trim(),
        },
      }
    }
    return {}
  }

  const addManualLeg = (key: Exclude<FormKey, "stk">) => {
    if (bill === null) return
    const { leg, error } = buildLeg(key)
    if (error) {
      setPanelError(key, error)
      return
    }
    if (!leg) return

    // Other checked methods' typed amounts still reserve balance.
    const projected =
      legsTotal +
      leg.amountCents +
      FORM_KEYS.filter((j) => j !== key && selected.has(j)).reduce(
        (s, j) => s + dirtyDraftCents(j),
        0,
      )
    if (projected > remaining) {
      const diff = projected - remaining
      setPanelError(
        key,
        `Amount exceeds remaining bill balance by ${formatCents(diff)}`,
      )
      return
    }

    const change =
      leg.method === "cash" && leg.tenderedCents != null
        ? leg.tenderedCents - leg.amountCents
        : 0

    setManualLegs((prev) => [...prev, leg])
    setDrafts((prev) => ({ ...prev, [key]: blankDraft() }))
    setPanelError(key, null)
    if (change > 0) toast.info(`Change due: ${formatCents(change)}`)

    // Toast progress
    const newLegsTotal = legsTotal + leg.amountCents
    const remainingAfter = Math.max(0, remaining - newLegsTotal)
    if (remainingAfter === 0) {
      toast.success(
        `Bill fully covered with this ${leg.method} payment! Click Settle to complete.`,
      )
    } else {
      toast.info(
        `Added ${formatCents(leg.amountCents)} ${leg.method} · ${formatCents(remainingAfter)} left`,
      )
    }
  }

  const sendStk = async () => {
    if (bill === null) return
    const d = drafts.stk
    const cents = parseCents(d.amount)
    if (cents === null || cents <= 0) {
      setPanelError("stk", "Enter a valid amount")
      return
    }
    if (d.phone.trim() === "") {
      setPanelError("stk", "Enter the customer's M-Pesa number")
      return
    }
    const projected =
      legsTotal +
      cents +
      FORM_KEYS.filter((j) => j !== "stk" && selected.has(j)).reduce(
        (s, j) => s + dirtyDraftCents(j),
        0,
      )
    if (projected > remaining) {
      setPanelError(
        "stk",
        `Amount exceeds remaining bill balance by ${formatCents(projected - remaining)}`,
      )
      return
    }
    const leg: StkLeg = {
      id: uid(),
      phone: d.phone.trim(),
      amountCents: cents,
      status: "sending",
    }
    setStkLegs((prev) => [...prev, leg])
    setStkSending(true)
    setPanelError("stk", null)
    try {
      const res = await stkPush({
        sessionToken,
        billId: bill._id,
        phone: d.phone.trim(),
        amountCents: cents,
      })
      setStkLegs((prev) =>
        prev.map((l) =>
          l.id === leg.id
            ? { ...l, status: res.ok ? "sent" : "failed", message: res.message }
            : l,
        ),
      )
      if (res.ok) {
        toast.success(res.message)
        setDrafts((prev) => ({
          ...prev,
          stk: { ...prev.stk, amount: "", amountDirty: false },
        }))
      } else {
        toast.error(res.message)
      }
    } catch (cause) {
      const msg = errorText(cause)
      setStkLegs((prev) =>
        prev.map((l) =>
          l.id === leg.id ? { ...l, status: "failed", message: msg } : l,
        ),
      )
      toast.error(msg)
    } finally {
      setStkSending(false)
    }
  }

  const removeManualLeg = (id: string) =>
    setManualLegs((prev) => prev.filter((l) => l.id !== id))
  const removeStkLeg = (id: string) =>
    setStkLegs((prev) => prev.filter((l) => l.id !== id || l.status === "sent"))

  const checkStkStatus = async (txnId: Id<"mpesaTransactions">) => {
    setCheckingTxnId(txnId)
    try {
      const res = await queryStkStatus({ sessionToken, txnId })
      if (res.status === "completed") toast.success(res.message)
      else if (res.status === "failed") toast.error(res.message)
      else toast.info(res.message)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setCheckingTxnId(null)
    }
  }

  const applyC2bNow = async () => {
    if (bill === null || c2bAllocations.length === 0) return
    if (c2bTotal > remaining) {
      toast.error(
        `Selected till payments exceed remaining balance by ${formatCents(c2bTotal - remaining)}`,
      )
      return
    }
    setSettling(true)
    try {
      await allocate({
        sessionToken,
        billId: bill._id,
        allocations: c2bAllocations,
      })
      setC2bSel({})
      toast.success(`Applied ${formatCents(c2bTotal)} from till payments`)
      if (c2bTotal >= remaining) onOpenChange(false)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setSettling(false)
    }
  }

  const simulateC2b = async (args: {
    phone: string
    amountCents: number
    billRefNumber?: string
  }): Promise<boolean> => {
    setSimulatingC2b(true)
    try {
      const res = await simulateC2bPayment({ sessionToken, ...args })
      if (res.ok) toast.success(res.message)
      else toast.error(res.message)
      return res.ok
    } catch (cause) {
      toast.error(errorText(cause))
      return false
    } finally {
      setSimulatingC2b(false)
    }
  }

  const toggleC2b = (t: MpesaTxn) => {
    setC2bSel((prev) => {
      const cur = prev[t._id]
      if (cur?.on === true) {
        const next = { ...prev }
        delete next[t._id]
        return next
      }
      const defaultCents = Math.min(
        t.remainingCents,
        Math.max(0, leftover - draftReservedCents),
      )
      return {
        ...prev,
        [t._id]: {
          on: true,
          amountCents: defaultCents,
          text: (defaultCents / 100).toFixed(2),
        },
      }
    })
  }

  // Cents each checked method will contribute when settled. Untouched
  // drafts count at their auto-filled availability; typed drafts count as
  // typed. STK drafts are excluded — pushes are sent explicitly.
  const effectiveDraftCents = (k: FormKey): number => {
    const d = drafts[k]
    return d.amountDirty ? posCents(d.amount) : availFor(k)
  }
  let draftChargeCents = 0
  for (const k of ["cash", "card", "mpesa"] as const) {
    if (!selected.has(k)) continue
    if (k === "mpesa") {
      const d = drafts.mpesa
      const allFields =
        d.name.trim() !== "" && d.code.trim() !== "" && d.time.trim() !== ""
      if (!allFields) continue
    }
    draftChargeCents += effectiveDraftCents(k)
  }

  // A filled-in STK draft (phone + amount) is sent on settle.
  let pendingStkDraftCents = 0
  if (selected.has("stk")) {
    const d = drafts.stk
    if (d.phone.trim() !== "" && d.amount.trim() !== "") {
      const c = parseCents(d.amount)
      if (c !== null && c > 0) pendingStkDraftCents = c
    }
  }

  const totalSettlingCents = manualTotal + c2bTotal + draftChargeCents
  const coveredCents = totalSettlingCents + stkTotal + pendingStkDraftCents
  const finalLeftover = Math.max(0, remaining - coveredCents)
  const isFullSettlement = coveredCents >= remaining && remaining > 0
  const overBy = coveredCents - remaining

  const settle = async () => {
    if (bill === null) return
    const tipCentsArg = cashTipCents > 0 ? cashTipCents : undefined

    // Stage every checked method's draft as a payment leg. Methods with an
    // empty amount are skipped; M-Pesa manual needs its SMS details or is
    // skipped when completely blank.
    const draftLegs: { key: FormKey; leg: ManualLeg }[] = []
    for (const k of ["cash", "card", "mpesa"] as const) {
      if (!selected.has(k)) continue
      const d = drafts[k]
      if (d.amount.trim() === "") continue
      const cents = parseCents(d.amount)
      if (cents === null) {
        setPanelError(k, "Enter a valid amount")
        return
      }
      if (cents <= 0) continue // auto-filled 0.00 — nothing left to pay
      if (k === "mpesa") {
        const anyField =
          d.name.trim() !== "" || d.code.trim() !== "" || d.time.trim() !== ""
        const allFields =
          d.name.trim() !== "" && d.code.trim() !== "" && d.time.trim() !== ""
        if (!allFields) {
          if (anyField) {
            setPanelError(
              "mpesa",
              "Complete the M-Pesa SMS details or clear the amount",
            )
            return
          }
          continue
        }
      }
      const { leg, error } = buildLeg(k)
      if (error) {
        setPanelError(k, error)
        return
      }
      if (leg) draftLegs.push({ key: k, leg })
    }

    const legsToSettle: ManualLeg[] = [
      ...manualLegs,
      ...draftLegs.map((x) => x.leg),
    ]

    // A filled-in STK draft is sent as part of settling.
    const stkDraft = selected.has("stk") ? drafts.stk : null
    let pendingStkCents = 0
    if (
      stkDraft !== null &&
      stkDraft.phone.trim() !== "" &&
      stkDraft.amount.trim() !== ""
    ) {
      const c = parseCents(stkDraft.amount)
      if (c === null || c <= 0) {
        setPanelError("stk", "Enter a valid STK amount")
        return
      }
      pendingStkCents = c
    }

    const settleNowTotal =
      legsToSettle.reduce((s, l) => s + l.amountCents, 0) + c2bTotal

    if (settleNowTotal <= 0 && pendingStkCents === 0) {
      if (stkTotal > 0) {
        onOpenChange(false)
        return
      }
      toast.error("Select a payment method and enter an amount first")
      return
    }

    const grandTotal = settleNowTotal + stkTotal + pendingStkCents
    if (grandTotal > remaining) {
      const over = grandTotal - remaining
      toast.error(`Total exceeds the bill balance by ${formatCents(over)}`)
      return
    }

    // Commit staged drafts into the legs list so partial failures stay
    // visible and removable, then clear the draft forms.
    if (draftLegs.length > 0) {
      setManualLegs((prev) => [...prev, ...draftLegs.map((x) => x.leg)])
      setDrafts((prev) => {
        const next = { ...prev }
        for (const { key } of draftLegs) next[key] = blankDraft()
        return next
      })
    }

    setSettling(true)
    const failures: string[] = []

    try {
      // 0. STK push draft — fire it now so the customer can enter their PIN
      if (pendingStkCents > 0 && stkDraft !== null) {
        const leg: StkLeg = {
          id: uid(),
          phone: stkDraft.phone.trim(),
          amountCents: pendingStkCents,
          status: "sending",
        }
        setStkLegs((prev) => [...prev, leg])
        setStkSending(true)
        try {
          const res = await stkPush({
            sessionToken,
            billId: bill._id,
            phone: leg.phone,
            amountCents: leg.amountCents,
          })
          setStkLegs((prev) =>
            prev.map((l) =>
              l.id === leg.id
                ? {
                    ...l,
                    status: res.ok ? "sent" : "failed",
                    message: res.message,
                  }
                : l,
            ),
          )
          if (res.ok) {
            setDrafts((prev) => ({
              ...prev,
              stk: { ...prev.stk, amount: "", amountDirty: false },
            }))
          } else {
            failures.push(`STK push: ${res.message}`)
          }
        } catch (cause) {
          const msg = errorText(cause)
          setStkLegs((prev) =>
            prev.map((l) =>
              l.id === leg.id ? { ...l, status: "failed", message: msg } : l,
            ),
          )
          failures.push(`STK push: ${msg}`)
        } finally {
          setStkSending(false)
        }
      }

      // 1. C2B till payments
      if (c2bAllocations.length > 0) {
        try {
          await allocate({
            sessionToken,
            billId: bill._id,
            allocations: c2bAllocations,
          })
          setC2bSel({})
        } catch (cause) {
          failures.push(`Till payments: ${errorText(cause)}`)
        }
      }

      // 2. Manual legs (Cash, Card, Manual M-Pesa)
      if (legsToSettle.length > 0) {
        // Try atomic multi-leg mutation first if multiple legs
        let atomicSuccess = false
        if (legsToSettle.length > 1) {
          try {
            if (canSettleDirectly) {
              await takeBillPayments({
                sessionToken,
                billId: bill._id,
                tipCents: tipCentsArg,
                legs: legsToSettle.map((leg) => ({
                  method: leg.method,
                  amountCents: leg.amountCents,
                  tenderedCents:
                    leg.method === "cash" ? leg.tenderedCents : undefined,
                  note: note.trim() || undefined,
                })),
              })
              atomicSuccess = true
            } else {
              await requestBillPayments({
                sessionToken,
                billId: bill._id,
                tipCents: tipCentsArg,
                legs: legsToSettle.map((leg) => ({
                  method: leg.method,
                  amountCents: leg.amountCents,
                  tenderedCents:
                    leg.method === "cash" ? leg.tenderedCents : undefined,
                  note: note.trim() || undefined,
                  payerName: leg.payerName,
                  referenceCode: leg.referenceCode,
                  transactionAt: leg.transactionAt,
                })),
              })
              atomicSuccess = true
            }
          } catch {
            // Fall back to sequential execution below
            atomicSuccess = false
          }
        }

        if (!atomicSuccess) {
          const settledIds = new Set<string>()
          // The cash tip rides on the first leg only — later legs pass
          // undefined so it isn't recorded once per payment.
          let tipPending = tipCentsArg
          for (const leg of legsToSettle) {
            try {
              const base = {
                sessionToken,
                billId: bill._id,
                method: leg.method,
                amountCents: leg.amountCents,
                tenderedCents:
                  leg.method === "cash" ? leg.tenderedCents : undefined,
                tipCents: tipPending,
                note: note.trim() || undefined,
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
              tipPending = undefined
              settledIds.add(leg.id)
            } catch (cause) {
              failures.push(`${leg.method}: ${errorText(cause)}`)
            }
          }
          if (settledIds.size > 0) {
            setManualLegs((prev) => prev.filter((l) => !settledIds.has(l.id)))
          }
        } else {
          setManualLegs([])
        }
      }

      if (failures.length === 0) {
        const isPaidFull = grandTotal >= remaining
        // Counter-collected payments are confirmed immediately — print the
        // customer receipt. Waiter requests stay pending until the counter
        // confirms them (receipt prints there instead).
        if (canSettleDirectly && settleNowTotal > 0) {
          void printBillSlipById(convex, bill._id, sessionToken, "receipt").catch(
            () => {},
          )
        }
        if (settleNowTotal <= 0) {
          toast.success(
            `${bill.billNumber} — M-Pesa push sent, awaiting customer PIN`,
          )
        } else {
          toast.success(
            canSettleDirectly
              ? isPaidFull
                ? `${bill.billNumber} — bill settled in full`
                : `${bill.billNumber} — partial payment of ${formatCents(settleNowTotal)} completed`
              : isPaidFull
                ? `${bill.billNumber} — sent for counter confirmation`
                : `${bill.billNumber} — partial payment sent for confirmation`,
          )
        }
        onOpenChange(false)
      } else {
        toast.error(`Partially applied — ${failures.join("; ")}`)
      }
    } finally {
      setSettling(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] flex flex-col p-0 overflow-hidden bg-white border-zinc-200 text-zinc-900 shadow-2xl">
        <DialogHeader className="px-5 pt-5 pb-4 border-b-4 border-emerald-600 bg-white">
          <div className="flex items-center gap-2 text-emerald-700 text-xs font-black uppercase tracking-widest">
            <IconReceipt className="size-4" />
            <span>Settle Bill</span>
          </div>
          <DialogTitle className="text-xl font-black text-zinc-900 tracking-tight flex items-baseline justify-between">
            <span>
              {bill?.billNumber}
              <span className="ml-2 text-sm font-bold text-zinc-500">
                {bill?.tableNumber
                  ? `Table ${bill.tableNumber}${bill.section ? ` · ${bill.section}` : ""}`
                  : (bill?.customerName ?? bill?.type.replace("_", " "))}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            Take payment for this bill using one or more tender methods.
          </DialogDescription>

          {/* Amount strip */}
          <div className="mt-3 grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-xl bg-zinc-100 border border-zinc-200 py-2.5">
              <p className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
                Total Bill
              </p>
              <p className="font-mono text-sm font-black text-zinc-700 tabular-nums">
                {formatCents(billTotal)}
              </p>
            </div>
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 py-2.5">
              <p className="text-[10px] font-black uppercase tracking-wider text-emerald-600">
                Paid So Far
              </p>
              <p className="font-mono text-sm font-black text-emerald-700 tabular-nums">
                {formatCents(billPaid)}
              </p>
            </div>
            <div className="rounded-xl bg-emerald-600 border-2 border-emerald-700 py-2.5 shadow-sm">
              <p className="text-[10px] font-black uppercase tracking-wider text-emerald-100">
                Amount Due
              </p>
              <p className="font-mono text-xl font-black text-white tabular-nums leading-tight">
                {formatCents(remaining)}
              </p>
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4">
          {/* Payment legs already added / staged */}
          <PaymentLegsList
            manualLegs={manualLegs}
            stkLegs={stkLegs}
            c2bAllocations={c2bAllocations}
            c2bTotal={c2bTotal}
            legsTotal={legsTotal}
            leftover={leftover}
            overBy={overBy}
            settling={settling}
            onRemoveManualLeg={removeManualLeg}
            onRemoveStkLeg={removeStkLeg}
          />

          {/* Tip — cash (rides on the payment) or a drink (real order item) */}
          <div className="rounded-xl border-2 border-dashed border-zinc-300 bg-zinc-50 p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-zinc-500">
              <IconCoin className="size-3.5 text-amber-500" />
              Add a tip (optional)
            </div>
            <div className="flex gap-1.5">
              {(
                [
                  ["none", "None"],
                  ["cash", "Cash"],
                  ["drink", "Drink"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setTipMode(mode)}
                  className={cn(
                    "h-8 flex-1 rounded-lg border text-xs font-black transition-colors cursor-pointer",
                    tipMode === mode
                      ? "border-amber-500 bg-amber-100 text-amber-800"
                      : "border-zinc-300 bg-white text-zinc-500 hover:border-zinc-400",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {tipMode === "cash" ? (
              <div className="mt-2 flex items-center gap-2">
                <Input
                  value={tipCash}
                  onChange={(e) => setTipCash(e.target.value)}
                  placeholder="Tip amount e.g. 100"
                  inputMode="decimal"
                  className="h-9 rounded-lg bg-white border-zinc-300 text-sm font-bold"
                />
                {cashTipCents > 0 ? (
                  <span className="shrink-0 text-xs font-black text-amber-700">
                    +{formatCents(cashTipCents)}
                  </span>
                ) : null}
              </div>
            ) : null}
            {tipMode === "drink" ? (
              <div className="mt-2 flex items-center gap-2">
                <Input
                  value={tipQty}
                  onChange={(e) => setTipQty(e.target.value)}
                  placeholder="Qty"
                  inputMode="numeric"
                  className="h-9 w-16 shrink-0 rounded-lg bg-white border-zinc-300 text-center text-sm font-black"
                />
                <select
                  value={tipProductId}
                  onChange={(e) => setTipProductId(e.target.value)}
                  className="h-9 min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-2 text-sm font-bold text-zinc-800"
                >
                  <option value="">Pick a drink…</option>
                  {(tipProducts ?? [])
                    .filter((p) => p.trackStock || p.priceCents > 0)
                    .map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} — {formatCents(p.priceCents)}
                        {p.trackStock && p.stockQty !== undefined
                          ? ` (${p.stockQty} left)`
                          : ""}
                      </option>
                    ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  disabled={tipProduct === undefined || addingTip}
                  onClick={() => void addDrinkTip()}
                  className="h-9 shrink-0 gap-1.5 rounded-lg bg-amber-500 font-black text-white hover:bg-amber-600"
                >
                  <IconGlassCocktail className="size-4" />
                  {addingTip ? "Adding…" : "Add"}
                </Button>
              </div>
            ) : null}
            {tipMode === "drink" ? (
              <p className="mt-1.5 text-[10px] font-bold text-zinc-500">
                Adds the drink(s) to the bill as normal items — stock is
                deducted and they're paid with the rest of the bill.
              </p>
            ) : null}
          </div>

          {/* Payment method dropdown — tick one or more methods */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-[11px] font-black uppercase tracking-widest text-zinc-500">
                {selected.size > 0
                  ? "Payment Methods — tick all the customer is using"
                  : "How is the customer paying?"}
              </label>
              {leftover > 0 && legCount > 0 ? (
                <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                  {formatCents(leftover)} remaining due
                </span>
              ) : null}
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="flex h-12 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border-2 border-zinc-300 bg-white px-4 text-left text-sm font-bold text-zinc-800 transition-colors hover:border-zinc-400"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <IconCash className="size-4 shrink-0 text-emerald-600" />
                    <span className="truncate">
                      {selected.size === 0
                        ? "Select payment methods…"
                        : METHOD_BUTTONS.filter((m) => selected.has(m.panel))
                            .map((m) => m.label)
                            .join(", ")}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {selected.size > 0 ? (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-700">
                        {selected.size}
                      </span>
                    ) : null}
                    <IconChevronDown className="size-4 text-zinc-500" />
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-80 rounded-xl border-2 border-zinc-200 bg-white p-1.5"
              >
                <DropdownMenuLabel className="px-2 py-1.5 text-[10px] font-black uppercase tracking-widest text-zinc-500">
                  Payment methods
                </DropdownMenuLabel>
                {METHOD_BUTTONS.map((m) => {
                  const Icon = m.icon
                  const isSelected = selected.has(m.panel)
                  return (
                    <DropdownMenuCheckboxItem
                      key={m.panel}
                      checked={isSelected}
                      onCheckedChange={() => toggleMethod(m.panel)}
                      onSelect={(e) => e.preventDefault()}
                      className="cursor-pointer rounded-lg px-2 py-2.5 text-sm font-bold text-zinc-800"
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon
                          className={cn(
                            "size-4",
                            isSelected ? m.iconColor : "text-zinc-400",
                          )}
                        />
                        <span className="flex flex-col">
                          <span>{m.label}</span>
                          <span className="text-[10px] font-bold text-zinc-500">
                            {m.sub}
                          </span>
                        </span>
                      </span>
                    </DropdownMenuCheckboxItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* One payment form per checked method */}
          {PANEL_ORDER.filter(
            (k): k is FormKey => k !== "c2b" && selected.has(k),
          ).map((key) => {
            if (key === "cash") {
              return (
                <CashPaymentPanel
                  key={key}
                  draft={drafts.cash}
                  availCents={availFor("cash")}
                  error={panelErrors.cash}
                  settling={settling}
                  onPatch={(p) => patchDraft("cash", p)}
                  onAdd={() => addManualLeg("cash")}
                  onClose={() => toggleMethod("cash")}
                />
              )
            }
            if (key === "card") {
              return (
                <CardPaymentPanel
                  key={key}
                  draft={drafts.card}
                  availCents={availFor("card")}
                  error={panelErrors.card}
                  settling={settling}
                  onPatch={(p) => patchDraft("card", p)}
                  onAdd={() => addManualLeg("card")}
                  onClose={() => toggleMethod("card")}
                />
              )
            }
            if (key === "stk") {
              return (
                <MpesaStkPanel
                  key={key}
                  draft={drafts.stk}
                  availCents={availFor("stk")}
                  error={panelErrors.stk}
                  sending={stkSending}
                  settling={settling}
                  stkTxns={billTxns?.filter((t) => t.source === "stk")}
                  checkingTxnId={checkingTxnId}
                  onPatch={(p) => patchDraft("stk", p)}
                  onSendStk={() => void sendStk()}
                  onCheckStatus={(txnId) => void checkStkStatus(txnId)}
                  onClose={() => toggleMethod("stk")}
                />
              )
            }
            return (
              <MpesaManualPanel
                key={key}
                draft={drafts.mpesa}
                availCents={availFor("mpesa")}
                error={panelErrors.mpesa}
                settling={settling}
                onPatch={(p) => patchDraft("mpesa", p)}
                onAdd={() => addManualLeg("mpesa")}
                onClose={() => toggleMethod("mpesa")}
              />
            )
          })}

          {/* C2B Till Payments Panel */}
          {selected.has("c2b") ? (
            <MpesaC2bPanel
              received={received}
              c2bSel={c2bSel}
              billId={bill?._id}
              billNumber={bill?.billNumber}
              isSandbox={mpesaMode?.isSandbox ?? false}
              settling={settling}
              simulating={simulatingC2b}
              onToggleC2b={toggleC2b}
              onChangeAmount={(txnId, text, amountCents) =>
                setC2bSel((prev) => ({
                  ...prev,
                  [txnId]: { on: true, amountCents, text },
                }))
              }
              onApplyNow={() => void applyC2bNow()}
              onSimulateC2b={simulateC2b}
              onClose={() => toggleMethod("c2b")}
            />
          ) : null}

          {Object.values(panelErrors).some(Boolean) ? (
            <div className="space-y-1.5">
              {Object.entries(panelErrors).map(([k, msg]) =>
                msg ? (
                  <p
                    key={k}
                    role="alert"
                    className="text-xs font-black text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2"
                  >
                    {msg}
                  </p>
                ) : null,
              )}
            </div>
          ) : null}

          {/* Shared settlement note */}
          <div>
            <label className="text-[11px] font-black uppercase tracking-wider text-zinc-500">
              Settlement Note (Optional)
            </label>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Split tender, customer tip, discount applied"
              className="mt-1 h-10 rounded-xl bg-white border-zinc-300 text-sm font-bold"
            />
          </div>

          {/* Recent M-Pesa on this bill */}
          <RecentMpesaTxns billTxns={billTxns} />

          <p className="text-xs font-bold text-zinc-500 bg-zinc-100 rounded-xl px-3.5 py-2">
            {canSettleDirectly
              ? "Counter payment completes immediately and closes the bill when fully paid."
              : "Payments will be recorded and sent for counter confirmation."}
          </p>
        </div>

        {/* Footer with primary action */}
        <div className="p-4 border-t-4 border-emerald-600 bg-white flex items-center justify-between gap-3 shadow-lg">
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
              settling ||
              remaining <= 0 ||
              overBy > 0 ||
              (totalSettlingCents <= 0 &&
                stkTotal <= 0 &&
                pendingStkDraftCents <= 0)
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
                : totalSettlingCents > 0
                  ? canSettleDirectly
                    ? isFullSettlement
                      ? `Settle Bill · ${formatCents(totalSettlingCents)} (Full)`
                      : `Charge ${formatCents(totalSettlingCents)} (${formatCents(finalLeftover)} left)`
                    : isFullSettlement
                      ? `Send ${formatCents(totalSettlingCents)} for Full Approval`
                      : `Send ${formatCents(totalSettlingCents)} for Approval`
                  : pendingStkDraftCents > 0
                    ? "Send M-Pesa STK Push"
                    : stkTotal > 0
                      ? "Done — Awaiting M-Pesa PIN"
                      : "Select Payment to Settle"}
            </span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
