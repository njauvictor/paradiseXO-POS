import type * as React from "react"

import { formatCents, parseCents } from "#/lib/format"
import { cn } from "#/lib/utils"
import { Input } from "@/components/ui/input"
import { AmountField, PaymentPanelShell } from "./PaymentPanelShell"
import type { Draft } from "./settleBillShared"

const QUICK_TENDER_NOTES = [500, 1000, 2000, 5000]

/** Cash payment form panel with tendered amount, quick-tender chips, and change display. */
export function CashPaymentPanel({
  draft,
  availCents,
  error,
  settling,
  onPatch,
  onAdd,
  onClose,
}: {
  draft: Draft
  availCents: number
  error?: string
  settling: boolean
  onPatch: (patch: Partial<Draft>) => void
  onAdd: () => void
  onClose: () => void
}) {
  const dueStr = (availCents / 100).toFixed(2)
  const parsedAmount = parseCents(draft.amount)
  const parsedTendered =
    draft.tendered.trim() !== "" ? parseCents(draft.tendered) : null
  const cashDelta =
    parsedAmount !== null && parsedTendered !== null
      ? parsedTendered - parsedAmount
      : null

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return
    e.preventDefault()
    onAdd()
  }

  return (
    <PaymentPanelShell
      method="cash"
      title="Cash Payment"
      amount={draft.amount}
      availCents={availCents}
      error={error}
      actionLabel="Add cash Payment"
      actionDisabled={settling}
      onAction={onAdd}
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-3" onKeyDown={onEnter}>
        <AmountField
          method="cash"
          amount={draft.amount}
          availCents={availCents}
          onAmountChange={(v) =>
            onPatch({
              amount: v,
              amountDirty: true,
              ...(!draft.tenderedDirty ? { tendered: v } : {}),
            })
          }
          onResetToDue={() =>
            onPatch({
              amount: dueStr,
              amountDirty: false,
              tendered: dueStr,
              tenderedDirty: false,
            })
          }
        />
        <div>
          <label className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
            Tendered / Received (KES)
          </label>
          <Input
            inputMode="decimal"
            value={draft.tendered}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) =>
              onPatch({ tendered: e.target.value, tenderedDirty: true })
            }
            placeholder="exact"
            className="mt-1 h-12 rounded-xl bg-white border-zinc-300 font-mono font-black text-base"
          />
        </div>
      </div>

      {/* Quick tender chips & change display */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[10px] font-black uppercase tracking-wider text-zinc-500 mr-1">
            Quick Tender:
          </span>
          <button
            type="button"
            onClick={() =>
              onPatch({ tendered: draft.amount, tenderedDirty: true })
            }
            className="px-2 py-1 text-xs font-bold rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 cursor-pointer transition-colors"
          >
            Exact
          </button>
          {QUICK_TENDER_NOTES.map((noteVal) => (
            <button
              key={noteVal}
              type="button"
              onClick={() =>
                onPatch({
                  tendered: noteVal.toFixed(2),
                  tenderedDirty: true,
                })
              }
              className="px-2 py-1 text-xs font-mono font-bold rounded-lg bg-white border border-zinc-300 text-zinc-700 hover:bg-zinc-100 cursor-pointer transition-colors"
            >
              {noteVal}
            </button>
          ))}
        </div>

        {cashDelta !== null && cashDelta !== 0 ? (
          <div
            className={cn(
              "flex items-center justify-between rounded-xl px-3.5 py-2 text-xs font-black border",
              cashDelta >= 0
                ? "bg-emerald-100 text-emerald-900 border-emerald-300"
                : "bg-rose-100 text-rose-900 border-rose-300",
            )}
          >
            <span>{cashDelta >= 0 ? "Change to return:" : "Short by:"}</span>
            <span className="font-mono text-base tabular-nums">
              {formatCents(Math.abs(cashDelta))}
            </span>
          </div>
        ) : null}
      </div>
    </PaymentPanelShell>
  )
}
