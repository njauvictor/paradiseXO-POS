import type * as React from "react"

import { Input } from "@/components/ui/input"
import { AmountField, PaymentPanelShell } from "./PaymentPanelShell"
import type { Draft } from "./settleBillShared"

/** Card payment form panel with amount and optional cardholder/auth details. */
export function CardPaymentPanel({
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

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return
    e.preventDefault()
    onAdd()
  }

  return (
    <PaymentPanelShell
      method="card"
      title="Card Payment"
      amount={draft.amount}
      availCents={availCents}
      error={error}
      actionLabel="Add card Payment"
      actionDisabled={settling}
      onAction={onAdd}
      onClose={onClose}
    >
      <div className="grid grid-cols-1 gap-3" onKeyDown={onEnter}>
        <AmountField
          method="card"
          amount={draft.amount}
          availCents={availCents}
          onAmountChange={(v) => onPatch({ amount: v, amountDirty: true })}
          onResetToDue={() => onPatch({ amount: dueStr, amountDirty: false })}
        />
      </div>

      {/* Optional card verification details */}
      <div className="grid grid-cols-2 gap-3" onKeyDown={onEnter}>
        <div>
          <label className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
            Cardholder Name{" "}
            <span className="normal-case font-bold text-zinc-600">
              (optional)
            </span>
          </label>
          <Input
            placeholder="e.g. Jane W."
            value={draft.cardName}
            onChange={(e) => onPatch({ cardName: e.target.value })}
            className="mt-1 h-10 rounded-xl bg-white border-zinc-300 font-bold"
          />
        </div>
        <div>
          <label className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
            POS Auth Code{" "}
            <span className="normal-case font-bold text-zinc-600">
              (optional)
            </span>
          </label>
          <Input
            placeholder="e.g. 483920"
            className="mt-1 h-10 rounded-xl bg-white border-zinc-300 font-mono font-bold"
            value={draft.cardCode}
            onChange={(e) => onPatch({ cardCode: e.target.value })}
          />
        </div>
      </div>
    </PaymentPanelShell>
  )
}
