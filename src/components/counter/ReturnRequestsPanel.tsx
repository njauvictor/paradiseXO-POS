import * as React from "react"
import { useConvex, useMutation, useQuery } from "convex/react"
import { toast } from "sonner"
import { IconArmchair, IconUser } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents } from "#/lib/format"
import { printBillSlipById } from "#/lib/slipPrint"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

function errorText(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  console.error(cause)
  return "Something went wrong. Please try again."
}

type ReturnRequest = {
  _id: Id<"returnRequests">
  orderId: Id<"orders">
  saleId: Id<"sales">
  billId?: Id<"bills">
  orderNumber: string
  billNumber?: string
  tableNumber?: string
  section?: string
  customerName?: string
  items: {
    orderItemId: Id<"orderItems">
    quantity: number
    productName: string
    unitPriceCents: number
  }[]
  reason?: string
  status: string
  requestedByName: string
  decidedByName?: string
  decidedAt?: number
  _creationTime: number
}

// Pending waiter return requests — counter verifies the goods physically came
// back, adjusts quantities if needed, then confirms (stock + bill + refunds
// update) or rejects.
export function ReturnRequestsPanel({
  sessionToken,
  emptyText = "No returns waiting for confirmation.",
}: {
  sessionToken?: string
  emptyText?: string
}) {
  const returnRequests = useQuery(
    api.sales.listReturnRequests,
    sessionToken !== undefined
      ? { sessionToken, status: "pending" as const, limit: 100 }
      : "skip",
  ) as ReturnRequest[] | undefined

  const convex = useConvex()
  const confirmReturn = useMutation(api.sales.confirmReturnRequest)
  const [returnQty, setReturnQty] = React.useState<
    Record<string, Record<string, string | undefined> | undefined>
  >({})
  const [returnBusy, setReturnBusy] = React.useState<string | null>(null)

  const decideReturn = async (req: ReturnRequest, approve: boolean) => {
    setReturnBusy(req._id)
    try {
      let items:
        | { orderItemId: Id<"orderItems">; quantity: number }[]
        | undefined
      if (approve) {
        const qtyMap = returnQty[req._id]
        items = req.items
          .map((i) => {
            const raw = qtyMap?.[i.orderItemId]
            const q =
              raw !== undefined && raw.trim() !== ""
                ? Number(raw)
                : i.quantity
            return { orderItemId: i.orderItemId, quantity: q }
          })
          .filter((l) => Number.isFinite(l.quantity) && l.quantity > 0)
        if (items.length === 0) {
          toast.error("Keep at least one item to confirm the return")
          return
        }
      }
      await confirmReturn({
        sessionToken,
        requestId: req._id,
        approve,
        items,
      })
      toast.success(
        approve
          ? `${req.orderNumber} — return confirmed, bill updated`
          : `${req.orderNumber} — return rejected`,
      )
      if (approve && req.billId !== undefined) {
        void printBillSlipById(convex, req.billId, sessionToken, "receipt").catch(
          () => {},
        )
      }
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setReturnBusy(null)
    }
  }

  if (returnRequests === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  }
  if (returnRequests.length === 0) {
    return (
      <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
        {emptyText}
      </p>
    )
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {returnRequests.map((r) => {
        const busy = returnBusy === r._id
        const qtyMap = returnQty[r._id] ?? {}
        const total = r.items.reduce((s, i) => {
          const raw = qtyMap[i.orderItemId]
          const q =
            raw !== undefined && raw.trim() !== "" ? Number(raw) : i.quantity
          return Number.isFinite(q) && q > 0
            ? s + Math.round(q * i.unitPriceCents)
            : s
        }, 0)
        return (
          <div
            key={r._id}
            className="flex flex-col rounded-xl border-2 border-rose-500/30 bg-card"
          >
            <div className="flex items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="text-lg font-black leading-tight">
                  {r.customerName ?? r.orderNumber}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs font-bold text-muted-foreground">
                  {r.customerName ? (
                    <span className="font-mono text-[11px]">{r.orderNumber}</span>
                  ) : null}
                  {r.billNumber ? <span>· {r.billNumber}</span> : null}
                  {r.tableNumber ? (
                    <span className="flex items-center gap-1">
                      <IconArmchair className="size-3.5" />
                      Table {r.tableNumber}
                      {r.section ? ` (${r.section})` : ""}
                    </span>
                  ) : null}
                  <span className="flex items-center gap-1">
                    <IconUser className="size-3" /> {r.requestedByName}
                  </span>
                </p>
              </div>
              <span className="shrink-0 text-lg font-black tabular-nums text-rose-600">
                −{formatCents(total)}
              </span>
            </div>

            <ul className="space-y-1.5 border-t px-4 py-3">
              {r.items.map((i) => (
                <li
                  key={i.orderItemId}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span className="min-w-0 truncate font-semibold">
                    {i.productName}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      defaultValue={i.quantity}
                      onChange={(e) =>
                        setReturnQty((prev) => ({
                          ...prev,
                          [r._id]: {
                            ...(prev[r._id] ?? {}),
                            [i.orderItemId]: e.target.value,
                          },
                        }))
                      }
                      disabled={busy}
                      className="h-7 w-16 px-1.5 text-right text-xs"
                    />
                    <span className="w-14 text-right font-black tabular-nums">
                      ×{formatCents(i.unitPriceCents)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>

            {r.reason ? (
              <p className="border-t px-4 py-2 text-[11px] italic text-muted-foreground">
                “{r.reason}”
              </p>
            ) : null}

            <div className="mt-auto flex gap-2 p-4 pt-2">
              <Button
                variant="outline"
                className="flex-1 border-rose-300 font-bold text-rose-700 hover:bg-rose-50"
                disabled={busy}
                onClick={() => void decideReturn(r, false)}
              >
                {busy ? "…" : "Reject"}
              </Button>
              <Button
                className="flex-1 bg-destructive font-black hover:bg-destructive/90"
                disabled={busy}
                onClick={() => void decideReturn(r, true)}
              >
                {busy ? "Confirming…" : `Confirm return · ${formatCents(total)}`}
              </Button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
