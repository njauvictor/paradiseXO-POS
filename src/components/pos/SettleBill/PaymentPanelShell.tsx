import type * as React from "react"
import { IconPlus, IconX } from "@tabler/icons-react"

import { formatCents, parseCents } from "#/lib/format"
import { cn } from "#/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  type FormKey,
  PANEL_STYLE,
  PANEL_TITLE,
} from "./settleBillShared"

/** Shared KES amount input with a quick "Use due" reset button. */
export function AmountField({
  method,
  amount,
  availCents,
  onAmountChange,
  onResetToDue,
}: {
  method: FormKey
  amount: string
  availCents: number
  onAmountChange: (value: string) => void
  onResetToDue: () => void
}) {
  const dueStr = (availCents / 100).toFixed(2)

  return (
    <div>
      <div className="flex items-center justify-between gap-1">
        <label className="text-[10px] font-black uppercase tracking-wider text-zinc-600">
          Amount (KES)
        </label>
        {amount !== dueStr ? (
          <button
            type="button"
            onClick={onResetToDue}
            className={cn(
              "text-[10px] font-black uppercase hover:underline cursor-pointer",
              method === "cash" && "text-emerald-700",
              method === "card" && "text-sky-700",
              method === "stk" && "text-violet-700",
              method === "mpesa" && "text-amber-700",
            )}
          >
            Use due ({formatCents(availCents)})
          </button>
        ) : null}
      </div>
      <Input
        inputMode="decimal"
        value={amount}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onAmountChange(e.target.value)}
        className="mt-1 h-12 rounded-xl bg-white border-zinc-300 font-mono font-black text-base"
      />
    </div>
  )
}

/**
 * Shared frame for an individual payment method form panel: header, close
 * button, body slot, inline error, live balance coverage indicator, and action
 * button.
 */
export function PaymentPanelShell({
  method,
  title,
  amount,
  availCents,
  error,
  actionLabel,
  actionDisabled,
  onAction,
  onClose,
  children,
}: {
  method: FormKey
  title: string
  amount: string
  availCents: number
  error?: string
  actionLabel: string
  actionDisabled?: boolean
  onAction: () => void
  onClose: () => void
  children: React.ReactNode
}) {
  const parsedAmount = parseCents(amount)

  return (
    <div
      className={cn(
        "rounded-2xl border-2 p-4 space-y-3.5 shadow-sm",
        PANEL_STYLE[method],
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-black/5 pb-2">
        <div className="flex items-center gap-2">
          <p className={cn("text-sm font-black", PANEL_TITLE[method])}>
            {title}
          </p>
          <Badge
            variant="outline"
            className="text-[10px] font-bold border-zinc-300 bg-white/70"
          >
            Auto-filled with due amount
          </Badge>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="size-7 shrink-0 rounded-lg bg-white/80 hover:bg-white text-zinc-500 hover:text-zinc-800 flex items-center justify-center cursor-pointer transition-colors"
          aria-label={`Remove ${title}`}
        >
          <IconX className="size-4" />
        </button>
      </div>

      {children}

      {error ? (
        <p
          role="alert"
          className="text-xs font-black text-rose-600 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2"
        >
          {error}
        </p>
      ) : null}

      {/* Live amount status vs this method's available share */}
      {parsedAmount !== null && parsedAmount > 0 ? (
        <div className="flex items-center justify-between text-xs font-bold px-1 text-zinc-600">
          <span>
            {availCents > 0 && parsedAmount >= availCents ? (
              <span className="text-emerald-700 font-black">
                ✓ Covers the remaining amount
              </span>
            ) : availCents > 0 ? (
              <span>
                Partial tender ·{" "}
                <strong className="text-zinc-900">
                  {formatCents(availCents - parsedAmount)}
                </strong>{" "}
                still due
              </span>
            ) : (
              <span className="text-rose-600 font-black">
                No balance left for this method
              </span>
            )}
          </span>
          {parsedAmount > availCents ? (
            <span className="text-rose-600 font-black">
              Over by {formatCents(parsedAmount - availCents)}
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-center gap-2 pt-1">
        <Button
          size="sm"
          type="button"
          disabled={actionDisabled}
          onClick={onAction}
          className={cn(
            "h-11 flex-1 rounded-xl text-white font-black text-xs cursor-pointer shadow-sm",
            method === "cash" && "bg-emerald-700 hover:bg-emerald-800",
            method === "card" && "bg-sky-700 hover:bg-sky-800",
            method === "stk" && "bg-violet-700 hover:bg-violet-800",
            method === "mpesa" && "bg-amber-600 hover:bg-amber-700",
          )}
        >
          <IconPlus className="size-4 mr-1.5" />
          {actionLabel}
        </Button>
      </div>
    </div>
  )
}
