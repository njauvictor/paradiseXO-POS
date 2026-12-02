import * as React from "react"
import { useConvex, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconArmchair,
  IconCash,
  IconCreditCard,
  IconDeviceMobile,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import { formatCents, formatDateTime } from "#/lib/format"
import { printBillSlipById } from "#/lib/slipPrint"
import type { PosPendingBill } from "#/components/pos/posShared"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "#/lib/utils"
import { ReturnRequestsPanel } from "#/components/counter/ReturnRequestsPanel"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

const METHOD_STYLE: Record<string, { label: string; className: string }> = {
  cash: {
    label: "Cash",
    className: "border-transparent bg-emerald-600 text-white",
  },
  card: {
    label: "Card",
    className: "border-transparent bg-sky-600 text-white",
  },
  mobile: {
    label: "M-Pesa",
    className: "border-transparent bg-violet-600 text-white",
  },
  other: {
    label: "Other",
    className: "border-transparent bg-zinc-400 text-white",
  },
}

const METHOD_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  cash: IconCash,
  card: IconCreditCard,
  mobile: IconDeviceMobile,
}

type PendingPayment = PosPendingBill["payments"][number] & {
  billId: PosPendingBill["billId"]
  billNumber: string
  customerName?: string
  tableNumber?: string
  tableName?: string
  section?: string
  type: string
  waiterName: string
}

// Waiter-sent payments waiting for the counter to confirm the money
// actually arrived — one flat list, one Confirm per payment.
export function ConfirmBills({ sessionToken }: { sessionToken?: string }) {
  const pending = useQuery(
    api.sales.pendingBillPayments,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosPendingBill[] | undefined

  const returnRequests = useQuery(
    api.sales.listReturnRequests,
    sessionToken !== undefined
      ? { sessionToken, status: "pending" as const, limit: 100 }
      : "skip",
  ) as unknown[] | undefined

  const convex = useConvex()
  const confirmBillPayment = useMutation(api.sales.confirmBillPayment)
  const [busyKey, setBusyKey] = React.useState<string | null>(null)

  // Flatten to one row per pending payment.
  const rows = React.useMemo<PendingPayment[]>(() => {
    if (pending === undefined) return []
    const out: PendingPayment[] = []
    for (const b of pending) {
      for (const p of b.payments) {
        out.push({
          ...p,
          billId: b.billId,
          billNumber: b.billNumber,
          customerName: b.customerName,
          tableNumber: b.tableNumber,
          tableName: b.tableName,
          section: b.section,
          type: b.type,
          waiterName: b.waiterName,
        })
      }
    }
    return out
  }, [pending])

  const confirm = async (row: PendingPayment) => {
    const key = `${row.billId}:${row._id}`
    setBusyKey(key)
    try {
      await confirmBillPayment({
        sessionToken,
        billId: row.billId,
        paymentId: row._id,
      })
      void printBillSlipById(convex, row.billId, sessionToken, "receipt").catch(
        () => {},
      )
      toast.success(`${row.billNumber} — payment confirmed`)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setBusyKey(null)
    }
  }

  if (pending === undefined || returnRequests === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700">
        Verify the money actually arrived (drawer, card terminal, M-Pesa SMS),
        then tap Confirm.
      </p>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No payments waiting for confirmation.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((p) => {
            const style = METHOD_STYLE[p.method] ?? METHOD_STYLE.other
            const Icon = METHOD_ICON[p.method]
            const busy = busyKey === `${p.billId}:${p._id}`
            const who =
              p.customerName ??
              (p.tableNumber
                ? `Table ${p.tableNumber}${p.tableName ? ` · ${p.tableName}` : ""}${p.section ? ` · ${p.section}` : ""}`
                : p.type.replace("_", " ").toUpperCase())
            return (
              <div
                key={`${p.billId}:${p._id}`}
                className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3"
              >
                {Icon ? <Icon className="size-5 shrink-0 text-muted-foreground" /> : null}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-black">{who}</span>
                    <Badge
                      variant="outline"
                      className={cn("text-[9px] font-black uppercase", style.className)}
                    >
                      {style.label}
                    </Badge>
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-bold text-muted-foreground">
                    <span className="font-mono">{p.billNumber}</span>
                    {p.tableNumber ? (
                      <span className="flex items-center gap-1">
                        <IconArmchair className="size-3" />
                        T{p.tableNumber}
                        {p.section ? ` (${p.section})` : ""}
                      </span>
                    ) : null}
                    <span>{p.waiterName}</span>
                    <span>{formatDateTime(p._creationTime)}</span>
                  </p>
                </div>
                <span className="shrink-0 text-base font-black tabular-nums">
                  {formatCents(p.amountCents)}
                </span>
                <Button
                  className={cn("shrink-0 font-black text-white", style.className)}
                  disabled={busy}
                  onClick={() => void confirm(p)}
                >
                  {busy ? "…" : "Confirm"}
                </Button>
              </div>
            )
          })}
        </div>
      )}

      {(returnRequests?.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-[11px] font-black uppercase tracking-widest text-rose-600">
            Return requests ({returnRequests?.length})
          </p>
          <ReturnRequestsPanel sessionToken={sessionToken} />
        </div>
      ) : null}
    </div>
  )
}
