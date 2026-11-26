import type * as React from "react"

import { Input } from "@/components/ui/input"
import { AmountField, PaymentPanelShell } from "./PaymentPanelShell"
import type { Draft } from "./settleBillShared"

/** Manual M-Pesa confirmation panel for keying in details from a customer SMS. */
export function MpesaManualPanel({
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
      method="mpesa"
      title="Manual M-Pesa Confirmation"
      amount={draft.amount}
      availCents={availCents}
      error={error}
      actionLabel="Stage M-Pesa Leg (Needs Confirm)"
      actionDisabled={settling}
      onAction={onAdd}
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-3" onKeyDown={onEnter}>
        <div>
          <label className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
            Customer Name on M-Pesa
          </label>
          <Input
            placeholder="e.g. Jane W."
            value={draft.name}
            onChange={(e) => onPatch({ name: e.target.value })}
            className="mt-1 h-11 rounded-xl bg-white border-zinc-300 font-bold"
          />
        </div>
        <div>
          <label className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
            M-Pesa Txn Code
          </label>
          <Input
            placeholder="e.g. QGH7X2KLMN"
            className="mt-1 h-11 rounded-xl bg-white border-zinc-300 font-mono font-bold uppercase"
            value={draft.code}
            onChange={(e) => onPatch({ code: e.target.value.toUpperCase() })}
          />
        </div>
        <div>
          <label className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
            Time from SMS
          </label>
          <Input
            placeholder="e.g. 21:48"
            value={draft.time}
            onChange={(e) => onPatch({ time: e.target.value })}
            className="mt-1 h-11 rounded-xl bg-white border-zinc-300 font-bold"
          />
        </div>
        <AmountField
          method="mpesa"
          amount={draft.amount}
          availCents={availCents}
          onAmountChange={(v) => onPatch({ amount: v, amountDirty: true })}
          onResetToDue={() => onPatch({ amount: dueStr, amountDirty: false })}
        />
      </div>
    </PaymentPanelShell>
  )
}
