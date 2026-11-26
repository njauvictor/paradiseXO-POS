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
    badgeClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
    cardClass:
      "bg-gradient-to-br from-emerald-950/40 via-zinc-900/90 to-zinc-950/90 border-emerald-500/40 text-emerald-100 shadow-md hover:shadow-[0_0_20px_rgba(16,185,129,0.25)]",
    indicatorClass: "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]",
    borderHoverClass: "hover:border-emerald-400",
    bgGradient: "from-emerald-500/20 to-transparent",
  },
  occupied: {
    label: "Occupied",
    badgeClass: "bg-blue-500/20 text-blue-300 border-blue-500/40",
    cardClass:
      "bg-gradient-to-br from-blue-950/50 via-zinc-900/90 to-zinc-950/90 border-blue-500/50 text-blue-100 shadow-md hover:shadow-[0_0_20px_rgba(59,130,246,0.3)]",
    indicatorClass: "bg-blue-400 shadow-[0_0_10px_rgba(96,165,250,0.9)]",
    borderHoverClass: "hover:border-blue-400",
    bgGradient: "from-blue-500/25 to-transparent",
  },
  attention: {
    label: "Attention",
    badgeClass: "bg-rose-500/25 text-rose-300 border-rose-500/50 animate-pulse",
    cardClass:
      "bg-gradient-to-br from-rose-950/60 via-zinc-900/90 to-zinc-950/90 border-rose-500/70 text-rose-100 shadow-lg hover:shadow-[0_0_25px_rgba(244,63,94,0.4)] ring-1 ring-rose-500/40",
    indicatorClass: "bg-rose-400 shadow-[0_0_12px_rgba(251,113,133,1)] animate-ping",
    borderHoverClass: "hover:border-rose-400",
    bgGradient: "from-rose-500/30 to-transparent",
  },
  served: {
    label: "Served",
    badgeClass: "bg-amber-500/20 text-amber-300 border-amber-500/40",
    cardClass:
      "bg-gradient-to-br from-amber-950/45 via-zinc-900/90 to-zinc-950/90 border-amber-500/50 text-amber-100 shadow-md hover:shadow-[0_0_20px_rgba(245,158,11,0.25)]",
    indicatorClass: "bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.9)]",
    borderHoverClass: "hover:border-amber-400",
    bgGradient: "from-amber-500/20 to-transparent",
  },
  reserved: {
    label: "Reserved",
    badgeClass: "bg-purple-500/20 text-purple-300 border-purple-500/40",
    cardClass:
      "bg-gradient-to-br from-purple-950/45 via-zinc-900/90 to-zinc-950/90 border-purple-500/50 text-purple-100 shadow-md hover:shadow-[0_0_20px_rgba(168,85,247,0.25)]",
    indicatorClass: "bg-purple-400 shadow-[0_0_10px_rgba(192,132,252,0.9)]",
    borderHoverClass: "hover:border-purple-400",
    bgGradient: "from-purple-500/20 to-transparent",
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
