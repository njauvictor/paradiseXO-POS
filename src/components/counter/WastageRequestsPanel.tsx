import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { toast } from "sonner"
import { IconArmchair, IconUser, IconTrash } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { Button } from "@/components/ui/button"

function errorText(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  console.error(cause)
  return "Something went wrong. Please try again."
}

type WastageRequest = {
  _id: Id<"wastageRequests">
  orderId: Id<"orders">
  itemId?: Id<"orderItems">
  quantity?: number
  productName?: string
  explanation: string
  billId?: Id<"bills">
  status: "pending" | "confirmed" | "applied" | "rejected"
  orderNumber: string
  tableNumber?: string
  customerName?: string
  billNumber?: string
  requestedByName: string
  confirmedByName?: string
  _creationTime: number
}

const APPROVE_ROLES = new Set(["manager", "admin", "super-admin"])

// Two-stage wastage approval: the counter confirms the goods are physically
// gone, then a manager+ approves — only then does stock/totals move.
export function WastageRequestsPanel({
  sessionToken,
}: {
  sessionToken?: string
}) {
  const data = useQuery(
    api.orders.listWastageRequests,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as { viewerRole: string; requests: WastageRequest[] } | undefined

  const confirmWastage = useMutation(api.orders.confirmWastageRequest)
  const decideWastage = useMutation(api.orders.decideWastageRequest)
  const [busyId, setBusyId] = React.useState<string | null>(null)

  const requests = data?.requests ?? []
  const canApprove = APPROVE_ROLES.has(data?.viewerRole ?? "")

  const act = async (req: WastageRequest, kind: "confirm" | "approve" | "reject") => {
    setBusyId(req._id)
    try {
      if (kind === "confirm") {
        await confirmWastage({ sessionToken, requestId: req._id })
        toast.success(`${req.orderNumber} — wastage confirmed, awaiting manager approval`)
      } else {
        await decideWastage({
          sessionToken,
          requestId: req._id,
          approve: kind === "approve",
        })
        toast.success(
          kind === "approve"
            ? `${req.orderNumber} — wastage approved and applied`
            : `${req.orderNumber} — wastage rejected`,
        )
      }
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setBusyId(null)
    }
  }

  if (data === undefined || requests.length === 0) return null

  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {requests.map((r) => {
        const busy = busyId === r._id
        const pending = r.status === "pending"
        return (
          <div
            key={r._id}
            className="flex flex-col rounded-xl border-2 border-amber-500/40 bg-card"
          >
            <div className="flex items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-base font-black leading-tight">
                  <IconTrash className="size-4 shrink-0 text-amber-600" />
                  {r.productName ?? "Whole order"}
                </div>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs font-bold text-muted-foreground">
                  <span className="font-mono text-[11px]">{r.orderNumber}</span>
                  {r.billNumber ? <span>· {r.billNumber}</span> : null}
                  {r.tableNumber ? (
                    <span className="flex items-center gap-1">
                      <IconArmchair className="size-3.5" />
                      Table {r.tableNumber}
                    </span>
                  ) : null}
                  {r.customerName ? <span>· {r.customerName}</span> : null}
                  <span className="flex items-center gap-1">
                    <IconUser className="size-3" /> {r.requestedByName}
                  </span>
                </p>
              </div>
              <span
                className={
                  pending
                    ? "shrink-0 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-amber-800"
                    : "shrink-0 rounded-md bg-sky-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-sky-800"
                }
              >
                {pending ? "Awaiting counter" : "Awaiting manager"}
              </span>
            </div>

            <div className="border-t px-4 py-3">
              <p className="text-sm font-bold">
                {r.quantity !== undefined ? `${r.quantity} × ` : ""}
                {r.productName ?? r.orderNumber}
              </p>
              <p className="mt-1 text-[11px] italic text-muted-foreground">
                “{r.explanation}”
              </p>
              {r.confirmedByName ? (
                <p className="mt-1 text-[10px] font-bold text-sky-700">
                  Confirmed by {r.confirmedByName}
                </p>
              ) : null}
            </div>

            <div className="mt-auto flex gap-2 p-4 pt-2">
              {pending ? (
                <Button
                  className="w-full bg-amber-600 font-black text-white hover:bg-amber-500"
                  disabled={busy}
                  onClick={() => void act(r, "confirm")}
                >
                  {busy ? "…" : "Confirm wastage"}
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    className="flex-1 border-rose-300 font-bold text-rose-700 hover:bg-rose-50"
                    disabled={busy || !canApprove}
                    title={
                      canApprove
                        ? undefined
                        : "Only a manager or above can reject"
                    }
                    onClick={() => void act(r, "reject")}
                  >
                    {busy ? "…" : "Reject"}
                  </Button>
                  <Button
                    className="flex-1 bg-emerald-600 font-black text-white hover:bg-emerald-500"
                    disabled={busy || !canApprove}
                    title={
                      canApprove
                        ? undefined
                        : "Only a manager or above can approve"
                    }
                    onClick={() => void act(r, "approve")}
                  >
                    {busy ? "…" : "Approve wastage"}
                  </Button>
                </>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
