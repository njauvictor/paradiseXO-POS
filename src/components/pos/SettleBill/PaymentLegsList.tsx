import {
  IconCash,
  IconCreditCard,
  IconDeviceMobile,
  IconSend,
  IconStack2,
  IconX,
} from "@tabler/icons-react"

import type { Id } from "../../../../convex/_generated/dataModel"
import { ScrollList } from "#/components/pos/ScrollList"
import { formatCents } from "#/lib/format"
import { cn } from "#/lib/utils"
import type { ManualLeg, StkLeg } from "./settleBillShared"

/** Displays staged manual, STK, and C2B payment legs with removal controls. */
export function PaymentLegsList({
  manualLegs,
  stkLegs,
  c2bAllocations,
  c2bTotal,
  legsTotal,
  leftover,
  overBy,
  settling,
  onRemoveManualLeg,
  onRemoveStkLeg,
}: {
  manualLegs: ManualLeg[]
  stkLegs: StkLeg[]
  c2bAllocations: { txnId: Id<"mpesaTransactions">; amountCents: number }[]
  c2bTotal: number
  legsTotal: number
  leftover: number
  overBy: number
  settling: boolean
  onRemoveManualLeg: (id: string) => void
  onRemoveStkLeg: (id: string) => void
}) {
  const legCount = manualLegs.length + stkLegs.length + c2bAllocations.length
  if (legCount === 0) return null

  return (
    <div className="rounded-2xl border-2 border-zinc-200 bg-white shadow-sm overflow-hidden">
      <div className="px-4 py-2.5 border-b border-zinc-200 bg-zinc-50 flex items-center justify-between">
        <span className="text-[10px] font-black uppercase tracking-widest text-zinc-500">
          Payment Legs ({legCount})
        </span>
        <span className="text-xs font-black text-zinc-800 tabular-nums">
          {formatCents(legsTotal)}
          {leftover > 0 ? (
            <span className="text-zinc-500 font-bold">
              {" "}
              · {formatCents(leftover)} remaining
            </span>
          ) : (
            <span className="text-emerald-600 font-black">
              {" "}
              · 100% covered
            </span>
          )}
        </span>
      </div>
      <ScrollList viewportClassName="max-h-52 divide-y divide-zinc-100">
        {manualLegs.map((leg) => {
          const Icon =
            leg.method === "cash"
              ? IconCash
              : leg.method === "card"
                ? IconCreditCard
                : IconDeviceMobile
          const label =
            leg.method === "cash"
              ? "Cash"
              : leg.method === "card"
                ? "Card"
                : "M-Pesa (SMS)"
          const iconColor =
            leg.method === "cash"
              ? "text-emerald-600"
              : leg.method === "card"
                ? "text-sky-600"
                : "text-amber-600"
          return (
            <div key={leg.id} className="flex items-center gap-3 px-4 py-2.5">
              <Icon className={cn("size-5 shrink-0", iconColor)} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black text-zinc-800">
                  {label}
                  {leg.method === "mobile" && leg.payerName
                    ? ` · ${leg.payerName}`
                    : ""}
                </p>
                <p className="text-[11px] text-zinc-500 font-mono truncate">
                  {leg.method === "mobile" && leg.referenceCode
                    ? `${leg.referenceCode} · ${leg.transactionAt ?? ""}`
                    : leg.method === "card"
                      ? [
                          leg.referenceCode
                            ? `auth ${leg.referenceCode}`
                            : null,
                          leg.payerName ?? null,
                          leg.transactionAt ?? null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "manual entry"
                      : leg.tenderedCents != null
                        ? `tendered ${formatCents(leg.tenderedCents)}`
                        : "exact amount"}
                </p>
              </div>
              <span className="font-mono text-base font-black tabular-nums text-zinc-900">
                {formatCents(leg.amountCents)}
              </span>
              <button
                type="button"
                onClick={() => onRemoveManualLeg(leg.id)}
                disabled={settling}
                className="size-7 rounded-lg bg-zinc-100 hover:bg-rose-500 text-zinc-500 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                aria-label="Remove payment"
              >
                <IconX className="size-4" />
              </button>
            </div>
          )
        })}

        {stkLegs.map((leg) => (
          <div key={leg.id} className="flex items-center gap-3 px-4 py-2.5">
            <IconSend className="size-5 text-violet-600 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black text-zinc-800">
                M-Pesa STK · {leg.phone}
              </p>
              <p
                className={cn(
                  "text-[11px] font-bold",
                  leg.status === "sent" && "text-violet-600",
                  leg.status === "sending" && "text-amber-600",
                  leg.status === "failed" && "text-rose-600",
                )}
              >
                {leg.status === "sent" && "awaiting customer PIN"}
                {leg.status === "sending" && "sending push…"}
                {leg.status === "failed" && (leg.message ?? "failed")}
              </p>
            </div>
            <span className="font-mono text-base font-black tabular-nums text-zinc-900">
              {formatCents(leg.amountCents)}
            </span>
            {leg.status !== "sent" ? (
              <button
                type="button"
                onClick={() => onRemoveStkLeg(leg.id)}
                disabled={settling}
                className="size-7 rounded-lg bg-zinc-100 hover:bg-rose-500 text-zinc-500 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                aria-label="Remove STK push"
              >
                <IconX className="size-4" />
              </button>
            ) : null}
          </div>
        ))}

        {c2bAllocations.length > 0 ? (
          <div className="flex items-center gap-3 px-4 py-2.5">
            <IconStack2 className="size-5 text-cyan-600 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black text-zinc-800">
                Till payments (C2B)
              </p>
              <p className="text-[11px] text-zinc-500 font-bold">
                {c2bAllocations.length} transaction(s) selected
              </p>
            </div>
            <span className="font-mono text-base font-black tabular-nums text-zinc-900">
              {formatCents(c2bTotal)}
            </span>
          </div>
        ) : null}
      </ScrollList>
      {overBy > 0 ? (
        <p className="px-4 py-2 text-xs font-black text-rose-600 bg-rose-50 border-t border-rose-200">
          Over by {formatCents(overBy)} — reduce a payment amount or remove a
          method
        </p>
      ) : null}
    </div>
  )
}
