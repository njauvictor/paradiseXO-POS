import type * as React from "react"
import { ConvexError } from "convex/values"
import {
  IconCash,
  IconCreditCard,
  IconDeviceMobile,
  IconSend,
  IconStack2,
} from "@tabler/icons-react"

import type { Id } from "../../../../convex/_generated/dataModel"
import { parseCents } from "#/lib/format"

export type MpesaTxn = {
  _id: Id<"mpesaTransactions">
  source: "stk" | "c2b"
  status: string
  phone?: string
  accountRef?: string
  billRefNumber?: string
  transId?: string
  receiptNumber?: string
  transTime?: string
  amountCents: number
  allocatedCents: number
  remainingCents: number
  resultDesc?: string
  billId?: Id<"bills">
  billNumber?: string
  _creationTime: number
}

/** A manual payment leg — cash, card, or M-Pesa keyed in from an SMS. */
export type ManualLeg = {
  id: string
  method: "cash" | "card" | "mobile"
  amountCents: number
  tenderedCents?: number
  payerName?: string
  referenceCode?: string
  transactionAt?: string
}

/**
 * An STK push leg — sent to the customer immediately; resolves async via
 * the Safaricom callback. Counted toward the total but applied later.
 */
export type StkLeg = {
  id: string
  phone: string
  amountCents: number
  status: "sending" | "sent" | "failed"
  message?: string
}

export type Panel = "cash" | "card" | "stk" | "mpesa" | "c2b"
export type FormKey = "cash" | "card" | "stk" | "mpesa"

export const FORM_KEYS: FormKey[] = ["cash", "card", "stk", "mpesa"]
export const PANEL_ORDER: Panel[] = ["cash", "card", "stk", "mpesa", "c2b"]

/**
 * Per-method draft — each checked payment method keeps its own fields so
 * several tenders can be composed at once.
 */
export type Draft = {
  amount: string
  amountDirty: boolean
  tendered: string
  tenderedDirty: boolean
  phone: string
  name: string
  code: string
  time: string
  cardName: string
  cardCode: string
}

export type C2bSelection = {
  on: boolean
  amountCents: number
  text: string
}

export type C2bSelectionMap = Record<string, C2bSelection | undefined>

export const blankDraft = (): Draft => ({
  amount: "",
  amountDirty: false,
  tendered: "",
  tenderedDirty: false,
  phone: "",
  name: "",
  code: "",
  time: "",
  cardName: "",
  cardCode: "",
})

export const uid = () => Math.random().toString(36).slice(2, 10)

export function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

export const posCents = (s: string): number => {
  const c = parseCents(s)
  return c !== null && c > 0 ? c : 0
}

export const MPESA_STATUS_BADGE: Record<string, string> = {
  pending: "border-amber-400 bg-amber-100 text-amber-700",
  completed: "border-emerald-400 bg-emerald-100 text-emerald-700",
  failed: "border-rose-400 bg-rose-100 text-rose-700",
  received: "border-sky-400 bg-sky-100 text-sky-700",
  allocated: "border-emerald-400 bg-emerald-100 text-emerald-700",
}

export const METHOD_BUTTONS: {
  panel: Panel
  label: string
  sub: string
  icon: React.ComponentType<{ className?: string }>
  activeBorder: string
  activeBg: string
  iconColor: string
}[] = [
  {
    panel: "cash",
    label: "Cash",
    sub: "Notes & coins",
    icon: IconCash,
    activeBorder:
      "border-emerald-600 bg-emerald-50 text-emerald-900 ring-2 ring-emerald-600",
    activeBg: "bg-emerald-600 text-white",
    iconColor: "text-emerald-600",
  },
  {
    panel: "card",
    label: "Card",
    sub: "POS / bank card",
    icon: IconCreditCard,
    activeBorder:
      "border-sky-600 bg-sky-50 text-sky-900 ring-2 ring-sky-600",
    activeBg: "bg-sky-600 text-white",
    iconColor: "text-sky-600",
  },
  {
    panel: "stk",
    label: "M-Pesa STK",
    sub: "Customer PIN prompt",
    icon: IconSend,
    activeBorder:
      "border-violet-600 bg-violet-50 text-violet-900 ring-2 ring-violet-600",
    activeBg: "bg-violet-600 text-white",
    iconColor: "text-violet-600",
  },
  {
    panel: "mpesa",
    label: "M-Pesa Manual",
    sub: "Enter customer SMS code",
    icon: IconDeviceMobile,
    activeBorder:
      "border-amber-500 bg-amber-50 text-amber-900 ring-2 ring-amber-500",
    activeBg: "bg-amber-500 text-white",
    iconColor: "text-amber-600",
  },
  {
    panel: "c2b",
    label: "Till payments",
    sub: "Apply received M-Pesa",
    icon: IconStack2,
    activeBorder:
      "border-cyan-600 bg-cyan-50 text-cyan-900 ring-2 ring-cyan-600",
    activeBg: "bg-cyan-600 text-white",
    iconColor: "text-cyan-600",
  },
]

export const PANEL_STYLE: Record<Panel, string> = {
  cash: "border-emerald-500 bg-emerald-50/70",
  card: "border-sky-500 bg-sky-50/70",
  stk: "border-violet-500 bg-violet-50/70",
  mpesa: "border-amber-500 bg-amber-50/70",
  c2b: "border-cyan-500 bg-cyan-50/70",
}

export const PANEL_TITLE: Record<Panel, string> = {
  cash: "text-emerald-800",
  card: "text-sky-800",
  stk: "text-violet-800",
  mpesa: "text-amber-800",
  c2b: "text-cyan-800",
}
