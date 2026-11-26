import type * as React from "react"
import { IconRefresh } from "@tabler/icons-react"

import type { Id } from "../../../../convex/_generated/dataModel"
import { formatCents } from "#/lib/format"
import { cn } from "#/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { AmountField, PaymentPanelShell } from "./PaymentPanelShell"
import {
  type Draft,
  MPESA_STATUS_BADGE,
  type MpesaTxn,
} from "./settleBillShared"

/**
 * M-Pesa STK Push form panel — prompts the customer's phone for their PIN
 * and displays live status of STK pushes sent for this bill with a manual
 * status-check fallback.
 */
export function MpesaStkPanel({
  draft,
  availCents,
  error,
  sending,
  settling,
  stkTxns,
  checkingTxnId,
  onPatch,
  onSendStk,
  onCheckStatus,
  onClose,
}: {
  draft: Draft
  availCents: number
  error?: string
  sending: boolean
  settling: boolean
  stkTxns?: MpesaTxn[]
  checkingTxnId?: Id<"mpesaTransactions"> | null
  onPatch: (patch: Partial<Draft>) => void
  onSendStk: () => void
  onCheckStatus?: (txnId: Id<"mpesaTransactions">) => void
  onClose: () => void
}) {
  const dueStr = (availCents / 100).toFixed(2)

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter") return
    e.preventDefault()
    if (!sending) onSendStk()
  }

  return (
    <PaymentPanelShell
      method="stk"
      title="M-Pesa STK Push"
      amount={draft.amount}
      availCents={availCents}
      error={error}
      actionLabel={sending ? "Sending push…" : "Send M-Pesa STK Push"}
      actionDisabled={sending || settling}
      onAction={onSendStk}
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-3" onKeyDown={onEnter}>
        <div>
          <label className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
            Customer Phone Number
          </label>
          <Input
            inputMode="tel"
            placeholder="0712 345 678"
            value={draft.phone}
            onChange={(e) => onPatch({ phone: e.target.value })}
            className="mt-1 h-12 rounded-xl bg-white border-zinc-300 font-bold text-base"
          />
        </div>
        <AmountField
          method="stk"
          amount={draft.amount}
          availCents={availCents}
          onAmountChange={(v) => onPatch({ amount: v, amountDirty: true })}
          onResetToDue={() => onPatch({ amount: dueStr, amountDirty: false })}
        />
      </div>

      {/* Live STK push status tracker for this bill */}
      {stkTxns !== undefined && stkTxns.length > 0 ? (
        <div className="rounded-xl border border-violet-200 bg-white/90 p-3 space-y-2">
          <p className="text-[10px] font-black uppercase tracking-widest text-violet-700">
            Live STK Push Status ({stkTxns.length})
          </p>
          <div className="space-y-1.5">
            {stkTxns.map((t) => {
              const isChecking = checkingTxnId === t._id
              return (
                <div
                  key={t._id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50/70 px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-zinc-800 truncate">
                        {t.phone ?? "—"}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[9px] font-black uppercase px-1.5",
                          MPESA_STATUS_BADGE[t.status] ?? "",
                        )}
                      >
                        {t.status}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-zinc-500 font-mono truncate">
                      {t.status === "completed"
                        ? `Receipt: ${t.receiptNumber ?? "confirmed"}`
                        : t.status === "pending"
                          ? "Awaiting customer M-Pesa PIN…"
                          : (t.resultDesc ?? "Push failed")}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-black tabular-nums text-zinc-900">
                      {formatCents(t.amountCents)}
                    </span>
                    {t.status === "pending" && onCheckStatus ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isChecking || settling}
                        onClick={() => onCheckStatus(t._id)}
                        className="h-7 px-2 rounded-lg border-violet-300 text-[10px] font-black text-violet-700 hover:bg-violet-50 cursor-pointer"
                      >
                        <IconRefresh
                          className={cn(
                            "size-3 mr-1",
                            isChecking && "animate-spin",
                          )}
                        />
                        {isChecking ? "Checking…" : "Check"}
                      </Button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </PaymentPanelShell>
  )
}
