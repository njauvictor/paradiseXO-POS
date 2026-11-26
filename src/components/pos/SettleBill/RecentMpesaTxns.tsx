import { formatCents } from "#/lib/format"
import { cn } from "#/lib/utils"
import { Badge } from "@/components/ui/badge"
import { MPESA_STATUS_BADGE, type MpesaTxn } from "./settleBillShared"

/** Displays recent STK/C2B M-Pesa transactions already linked to the bill. */
export function RecentMpesaTxns({ billTxns }: { billTxns?: MpesaTxn[] }) {
  if (billTxns === undefined || billTxns.length === 0) return null

  return (
    <div className="rounded-2xl border-2 border-zinc-200 bg-zinc-50 p-3.5">
      <p className="text-[10px] font-black uppercase tracking-widest text-zinc-500 mb-2">
        Recent M-Pesa On This Bill
      </p>
      <div className="space-y-1.5">
        {billTxns.map((t) => (
          <div
            key={t._id}
            className="flex items-center justify-between gap-2 text-xs"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Badge
                variant="outline"
                className={cn(
                  "text-[9px] font-black uppercase px-1.5 shrink-0",
                  MPESA_STATUS_BADGE[t.status] ?? "",
                )}
              >
                {t.source === "stk" ? "STK" : "C2B"} · {t.status}
              </Badge>
              <span className="font-mono text-zinc-600 truncate">
                {t.receiptNumber ?? t.transId ?? "—"}
              </span>
            </span>
            <span className="font-mono font-black tabular-nums text-zinc-800 shrink-0">
              {formatCents(t.amountCents)}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
