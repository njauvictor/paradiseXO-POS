import type { Id } from "../../../convex/_generated/dataModel"
import { getPosOperator } from "#/lib/posOperator"

export type PosProduct = {
  _id: Id<"products">
  name: string
  brand?: string
  size?: string
  unit?: string
  priceCents: number
  shotPriceCents?: number
  shotsPerUnit?: number
  imageUrl?: string
  trackStock: boolean
  stockQty?: number
}

export type PosCategory = {
  _id: Id<"categories">
  name: string
  sortOrder?: number
  imageUrl?: string
  productCount?: number
}

export type PosTableStatus =
  | "empty"
  | "occupied"
  | "attention"
  | "served"
  | "reserved"

export type PosTable = {
  _id: Id<"tables">
  tableNumber: string
  name?: string
  section: string
  status: PosTableStatus
  customerName?: string
  customerNote?: string
  currentOrderId?: Id<"orders">
  orderNumber?: string
  orderStatus?: string
  orderTotalCents?: number
  currentBillId?: Id<"bills">
  currentBillNumber?: string
}

export type PosOrder = {
  _id: Id<"orders">
  orderNumber: string
  status: "open" | "sent" | "dispatched" | "closed" | "cancelled"
  type: string
  tableNumber?: string
  tableId?: Id<"tables">
  tableName?: string
  section?: string
  customerName?: string
  notes?: string
  billId?: Id<"bills">
  billNumber?: string
  subtotalCents: number
  discountCents?: number
  totalCents: number
  returnedCents?: number
  openedByStaffId: Id<"staffAccounts">
  waiterName: string
  // counterQueue only — total units and a short product preview for the
  // dispatch card.
  itemCount?: number
  itemsPreview?: string
  _creationTime: number
}

export type PosOrderItem = {
  _id: Id<"orderItems">
  productId: Id<"products">
  productName: string
  unitPriceCents: number
  quantity: number
  returnedQty?: number
  soldAsShots?: boolean
  shotsPerUnit?: number
  note?: string
  status: string
}

export type PosOrderDetails = {
  order: PosOrder
  items: PosOrderItem[]
  saleId?: Id<"sales">
}

// counterQueueByWaiter — all sent orders grouped under one waiter.
export type PosWaiterQueueGroup = {
  staffId: Id<"staffAccounts">
  waiterName: string
  orderCount: number
  itemCount: number
  totalCents: number
  oldestAt: number
  orders: Array<PosOrder & { items: PosOrderItem[] }>
}

// A bill groups several orders under one customer/tab.
export type PosBill = {
  _id: Id<"bills">
  billNumber: string
  status: "open" | "closed"
  type: string
  tableId?: Id<"tables">
  tableNumber?: string
  tableName?: string
  section?: string
  customerName?: string
  customerNote?: string
  openedByStaffId: Id<"staffAccounts">
  openedByRole?: string
  waiterName: string
  // Resolution time — set when the bill transitions to closed.
  closedAt?: number
  orderCount: number
  totalCents: number
  paidCents: number
  payableCents?: number
  _creationTime: number
}

export type PosBillOrder = {
  _id: Id<"orders">
  orderNumber: string
  status: string
  type: string
  totalCents: number
  openedByStaffId: Id<"staffAccounts">
  waiterName: string
  _creationTime: number
}

export type PosBillDetails = {
  bill: PosBill
  orders: Array<{
    _id: Id<"orders">
    orderNumber: string
    status: string
    type: string
    totalCents: number
    returnedCents?: number
    itemCount: number
    openedByStaffId: Id<"staffAccounts">
    waiterName: string
    saleId?: Id<"sales">
    pendingReturnId?: Id<"returnRequests">
    sale?: {
      saleNumber: string
      status: string
      paymentStatus: string
      totalCents: number
      returnedCents?: number
      counterName: string
      _creationTime: number
    }
    paidCents: number
    pendingCents: number
    remainingCents: number
    paymentMethods: string[]
    pendingPaymentMethods: string[]
    items: Array<{
      _id: Id<"orderItems">
      productName: string
      unitPriceCents: number
      quantity: number
      returnedQty?: number
      soldAsShots?: boolean
      note?: string
      status: string
    }>
    payments: Array<{
      _id: Id<"payments">
      method: string
      amountCents: number
      status: string
      note?: string
      payerName?: string
      referenceCode?: string
      transactionAt?: string
      receivedByName: string
      confirmedByName?: string
      confirmedAt?: number
      refundedCents?: number
      tenderedCents?: number
      changeCents?: number
      tipCents?: number
      _creationTime: number
    }>
    _creationTime: number
  }>
  returns?: Array<{
    _id: Id<"returnRequests">
    orderNumber: string
    status: string
    reason?: string
    itemCount: number
    returnCents: number
    requestedByName: string
    decidedByName?: string
    decidedAt?: number
    _creationTime: number
  }>
  events?: Array<{
    _id: Id<"billEvents">
    orderId?: Id<"orders">
    orderNumber?: string
    type: string
    actorName: string
    actorRole?: string
    summary: string
    at: number
  }>
}

// A bill with payments recorded but not yet confirmed.
export type PosPendingBill = {
  billId: Id<"bills">
  billNumber: string
  type: string
  tableNumber?: string
  tableName?: string
  section?: string
  customerName?: string
  waiterName: string
  pendingCents: number
  hasCash: boolean
  payments: {
    _id: Id<"payments">
    method: string
    amountCents: number
    requestedByName: string
    payerName?: string
    referenceCode?: string
    transactionAt?: string
    _creationTime: number
  }[]
}

export type PosShift = {
  _id: Id<"shifts">
  staffId: Id<"staffAccounts">
  station: string
  status: string
  shiftDate?: string
  startTime?: string
  endTime?: string
  startedAt?: number
  endedAt?: number
  openingFloatCents?: number
  closingCountedCents?: number
  expectedCashCents?: number
  varianceCents?: number
  notes?: string
  _creationTime: number
}

// The verified POS session token for the unlocked operator. Read on every
// render (not cached) so a lock/re-login always hands components the current
// operator's token — POS screens only mount while unlocked anyway.
export function useSessionToken(): string | undefined {
  return getPosOperator()?.sessionToken
}

// Drop the saved in-progress order draft for the current operator — used
// when navigating to a fresh order form (New Order / Add order to bill) so
// stale cart lines and form selections never carry over.
export function clearPosOrderDraft(station: "waiter" | "counter"): void {
  try {
    window.localStorage.removeItem(
      `pos-order-draft:${station}:${getPosOperator()?.staffAccountId ?? "anon"}`,
    )
  } catch {
    // Storage unavailable — ignore.
  }
}

export const TABLE_STATUS_STYLE: Record<
  PosTableStatus,
  { label: string; className: string }
> = {
  empty: {
    label: "Empty",
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  },
  occupied: {
    label: "Occupied",
    className: "border-primary/50 bg-primary/15 text-primary",
  },
  attention: {
    label: "Attention",
    className: "border-destructive/50 bg-destructive/15 text-destructive",
  },
  served: {
    label: "Served",
    className: "border-sky-500/50 bg-sky-500/15 text-sky-700",
  },
  reserved: {
    label: "Reserved",
    className: "border-violet-500/50 bg-violet-500/15 text-violet-700",
  },
}
