import type { Id } from "../../../convex/_generated/dataModel"
import type { PosOrder, PosTableStatus } from "#/components/pos/posShared"

export type WaiterView = "overview" | "orders" | "bills" | "order-builder"

export interface WaiterState {
  view: WaiterView
  activeOrderId?: Id<"orders">
}

export const TABLE_COLOR_CONFIG: Record<
  PosTableStatus,
  {
    label: string
    badgeClass: string
    cardClass: string
    indicatorClass: string
    borderHoverClass: string
    bgGradient: string
  }
> = {
  empty: {
    label: "Available",
    badgeClass: "bg-emerald-500/15 text-emerald-700 border-emerald-500/50",
    cardClass:
      "bg-white border-emerald-600/70 text-zinc-900 shadow-sm hover:border-emerald-400",
    indicatorClass: "bg-emerald-400",
    borderHoverClass: "hover:border-emerald-400",
    bgGradient: "bg-emerald-500/10",
  },
  occupied: {
    label: "Occupied",
    badgeClass: "bg-blue-500/15 text-blue-700 border-blue-500/50",
    cardClass:
      "bg-white border-blue-600/70 text-zinc-900 shadow-sm hover:border-blue-400",
    indicatorClass: "bg-blue-400",
    borderHoverClass: "hover:border-blue-400",
    bgGradient: "bg-blue-500/10",
  },
  attention: {
    label: "Attention",
    badgeClass: "bg-rose-500/20 text-rose-700 border-rose-500/60 animate-pulse",
    cardClass:
      "bg-white border-rose-600/80 text-zinc-900 shadow-md hover:border-rose-400 ring-1 ring-rose-500/30",
    indicatorClass: "bg-rose-400 animate-pulse",
    borderHoverClass: "hover:border-rose-400",
    bgGradient: "bg-rose-500/10",
  },
  served: {
    label: "Served",
    badgeClass: "bg-amber-500/15 text-amber-700 border-amber-500/50",
    cardClass:
      "bg-white border-amber-600/70 text-zinc-900 shadow-sm hover:border-amber-400",
    indicatorClass: "bg-amber-400",
    borderHoverClass: "hover:border-amber-400",
    bgGradient: "bg-amber-500/10",
  },
  reserved: {
    label: "Reserved",
    badgeClass: "bg-purple-500/15 text-purple-700 border-purple-500/50",
    cardClass:
      "bg-white border-purple-600/70 text-zinc-900 shadow-sm hover:border-purple-400",
    indicatorClass: "bg-purple-400",
    borderHoverClass: "hover:border-purple-400",
    bgGradient: "bg-purple-500/10",
  },
}

export const ORDER_STATUS_CONFIG: Record<
  PosOrder["status"],
  {
    label: string
    badgeClass: string
    dotClass: string
  }
> = {
  open: {
    label: "Open / In Cart",
    badgeClass: "border-transparent bg-amber-500 text-white",
    dotClass: "bg-white/80",
  },
  sent: {
    label: "Sent to Counter",
    badgeClass: "border-transparent bg-sky-600 text-white",
    dotClass: "bg-white/80",
  },
  dispatched: {
    label: "Dispatched",
    badgeClass: "border-transparent bg-violet-600 text-white",
    dotClass: "bg-white/80",
  },
  closed: {
    label: "Completed & Paid",
    badgeClass: "border-transparent bg-emerald-600 text-white",
    dotClass: "bg-white/80",
  },
  cancelled: {
    label: "Cancelled",
    badgeClass: "border-transparent bg-rose-600 text-white",
    dotClass: "bg-white/80",
  },
}
