import * as React from "react"
import { useConvex, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconArmchair,
  IconCash,
  IconCreditCard,
  IconDeviceMobile,
  IconRotate,
  IconUser,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import { formatCents, formatDateTime } from "#/lib/format"
import { printBillSlipById } from "#/lib/slipPrint"
import type { PosPendingBill } from "#/components/pos/posShared"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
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
    className: "border-transparent bg-zinc-500 text-white",
  },
}

const QUEUES = [
  {
    id: "cash",
    label: "Cash",
    methods: ["cash"],
    icon: IconCash,
    active: "bg-emerald-600 hover:bg-emerald-700",
    needsVerify: false,
  },
  {
    id: "card",
    label: "Card",
    methods: ["card"],
    icon: IconCreditCard,
    active: "bg-sky-600 hover:bg-sky-700",
    needsVerify: true,
  },
  {
    id: "mpesa",
    label: "M-Pesa",
    methods: ["mobile"],
    icon: IconDeviceMobile,
    active: "bg-violet-600 hover:bg-violet-700",
    needsVerify: true,
  },
  {
    id: "returns",
    label: "Returns",
    methods: [],
    icon: IconRotate,
    active: "bg-rose-600 hover:bg-rose-700",
    needsVerify: false,
  },
] as const

type QueueId = (typeof QUEUES)[number]["id"]
type PayMethod = "cash" | "card" | "mobile" | "other"

type VerifyFields = { name: string; code: string; time: string }

// Waiter-recorded payments waiting for the counter to confirm the money
// actually arrived. Cash / Card / M-Pesa queues; card & M-Pesa need the
// payer's receipt details (name, code, time) before confirming.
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
  const [queue, setQueue] = React.useState<QueueId>("cash")
  const [busyId, setBusyId] = React.useState<string | null>(null)
  const [verify, setVerify] = React.useState<
    Record<string, VerifyFields | undefined>
  >({})

  const queueDef = QUEUES.find((q) => q.id === queue) ?? QUEUES[0]
  const methods: PayMethod[] = [...queueDef.methods]

  const bills = React.useMemo(() => {
    if (pending === undefined || queue === "returns") return []
    return pending
      .map((b) => {
        const payments = b.payments.filter((p) =>
          (methods as string[]).includes(p.method),
        )
        if (payments.length === 0) return null
        return {
          ...b,
          queuePayments: payments,
          queueCents: payments.reduce((s, p) => s + p.amountCents, 0),
        }
      })
      .filter((b) => b !== null)
  }, [pending, methods, queue])

  const counts = React.useMemo(() => {
    const map: Record<QueueId, number> = {
      cash: 0,
      card: 0,
      mpesa: 0,
      returns: returnRequests?.length ?? 0,
    }
    if (pending === undefined) return map
    // Count transactions (payment rows), not bills — each pending payment
    // belongs to exactly one queue via its method.
    for (const b of pending) {
      for (const p of b.payments) {
        for (const q of QUEUES) {
          if (q.id === "returns") continue
          if ((q.methods as readonly string[]).includes(p.method)) {
            map[q.id]++
            break
          }
        }
      }
    }
    return map
  }, [pending, returnRequests])

  const verifyKey = (billId: string) => `${billId}:${queue}`

  const fieldsFor = (b: {
    billId: string
    queuePayments: { payerName?: string; referenceCode?: string; transactionAt?: string }[]
  }): VerifyFields => {
    const stored = verify[verifyKey(b.billId)]
    if (stored !== undefined) return stored
    // Prefill from what the waiter captured on the payment.
    const first =
      b.queuePayments.length > 0 ? b.queuePayments[0] : undefined
    return {
      name: first?.payerName ?? "",
      code: first?.referenceCode ?? "",
      time: first?.transactionAt ?? "",
    }
  }

  const setField = (
    billId: string,
    patch: Partial<VerifyFields>,
    base: VerifyFields,
  ) => {
    const key = verifyKey(billId)
    setVerify((prev) => ({
      ...prev,
      [key]: { ...(prev[key] ?? base), ...patch },
    }))
  }

  const confirm = async (
    billId: PosPendingBill["billId"],
    billNumber: string,
    fields: VerifyFields,
  ) => {
    if (queueDef.needsVerify) {
      if (fields.name.trim() === "" || fields.code.trim() === "" || fields.time.trim() === "") {
        toast.error("Enter payer name, code and time to confirm")
        return
      }
    }
    setBusyId(billId)
    try {
      await confirmBillPayment({
        sessionToken,
        billId,
        methods,
        payerName: queueDef.needsVerify ? fields.name.trim() : undefined,
        referenceCode: queueDef.needsVerify ? fields.code.trim() : undefined,
        transactionAt: queueDef.needsVerify ? fields.time.trim() : undefined,
      })
      const key = verifyKey(billId)
      setVerify((prev) => {
        if (prev[key] === undefined) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
      void printBillSlipById(convex, billId, sessionToken, "receipt").catch(
        () => {},
      )
      toast.success(`${billNumber} — ${queueDef.label} payment confirmed`)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setBusyId(null)
    }
  }

  if (pending === undefined || returnRequests === undefined) {
    return <p className="p-6 text-sm text-muted-foreground">Loading…</p>
  }

  const QueueIcon = queueDef.icon

  return (
    <div className="flex flex-col gap-4">
      {/* Queue switcher — one tap per payment channel */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {QUEUES.map((q) => {
          const Icon = q.icon
          const active = queue === q.id
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => setQueue(q.id)}
              className={cn(
                "flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 px-3 py-3 text-sm font-black transition-colors",
                active
                  ? cn(q.active, "border-transparent text-white")
                  : counts[q.id] > 0
                    ? "border-destructive/60 bg-destructive/5 text-foreground hover:border-destructive hover:bg-destructive/10"
                    : "border-border bg-card text-muted-foreground hover:border-foreground/30",
              )}
            >
              <Icon className="size-5" />
              {q.label}
              {counts[q.id] > 0 ? (
                <span className="flex h-5 min-w-5 animate-pulse items-center justify-center rounded-full bg-destructive px-1.5 text-[11px] font-black text-white">
                  {counts[q.id]}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      {queue === "returns" ? (
        <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300">
          Waiters flagged items as returned — confirm you physically received
          the goods. Adjust quantities if needed, then confirm to update stock,
          the bill and any refund.
        </p>
      ) : queueDef.needsVerify ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs font-semibold text-muted-foreground">
          {queue === "card"
            ? "Verify on the card terminal / bank SMS — enter the name, auth code and time from the receipt."
            : "Verify the M-Pesa SMS — enter the customer name, transaction code and time."}
        </p>
      ) : (
        <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300">
          Verify the cash is physically in the drawer before confirming.
        </p>
      )}

      {queue === "returns" ? (
        <ReturnRequestsPanel sessionToken={sessionToken} />
      ) : bills.length === 0 ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          No {queueDef.label.toLowerCase()} payments waiting for confirmation.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {bills.map((b) => {
            const busy = busyId === b.billId
            const fields = fieldsFor(b)
            return (
              <div
                key={b.billId}
                className="flex flex-col rounded-xl border bg-card"
              >
                <div className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <div className="text-lg font-black leading-tight">
                      {b.customerName ?? b.billNumber}
                    </div>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs font-bold text-muted-foreground">
                      {b.customerName ? (
                        <span className="font-mono text-[11px]">
                          {b.billNumber}
                        </span>
                      ) : null}
                      {b.tableNumber ? (
                        <span className="flex items-center gap-1">
                          <IconArmchair className="size-3.5" />
                          Table {b.tableNumber}
                          {b.section ? ` (${b.section})` : ""}
                        </span>
                      ) : (
                        <span className="uppercase">
                          {b.type.replace("_", " ")}
                        </span>
                      )}
                      <span className="flex items-center gap-1">
                        <IconUser className="size-3" /> {b.waiterName}
                      </span>
                    </p>
                  </div>
                  <span className="shrink-0 text-lg font-black tabular-nums">
                    {formatCents(b.queueCents)}
                  </span>
                </div>

                <ul className="space-y-1.5 border-t px-4 py-3">
                  {b.queuePayments.map((p) => {
                    const style = METHOD_STYLE[p.method] ?? METHOD_STYLE.other
                    const refDetails = [
                      p.payerName,
                      p.referenceCode,
                      p.transactionAt,
                    ]
                      .filter((v): v is string => v !== undefined && v !== "")
                      .join(" · ")
                    return (
                      <li key={p._id} className="space-y-0.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <Badge
                              variant="outline"
                              className={cn(
                                "text-[9px] font-black uppercase",
                                style.className,
                              )}
                            >
                              {style.label}
                            </Badge>
                            <span className="truncate font-semibold text-muted-foreground">
                              {p.requestedByName}
                            </span>
                          </span>
                          <span className="flex items-center gap-2">
                            <span className="text-[10px] text-muted-foreground/70">
                              {formatDateTime(p._creationTime)}
                            </span>
                            <span className="font-black tabular-nums">
                              {formatCents(p.amountCents)}
                            </span>
                          </span>
                        </div>
                        {refDetails !== "" ? (
                          <p className="pl-1 font-mono text-[11px] text-muted-foreground">
                            {refDetails}
                          </p>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>

                {queueDef.needsVerify ? (
                  <div className="grid grid-cols-3 gap-2 border-t px-4 py-3">
                    <Input
                      placeholder={queue === "card" ? "Name on card" : "Customer name"}
                      value={fields.name}
                      onChange={(e) =>
                        setField(b.billId, { name: e.target.value }, fields)
                      }
                      className="h-8 text-xs"
                      disabled={busy}
                    />
                    <Input
                      placeholder={queue === "card" ? "Auth code" : "M-Pesa code"}
                      value={fields.code}
                      onChange={(e) =>
                        setField(b.billId, { code: e.target.value }, fields)
                      }
                      className="h-8 font-mono text-xs"
                      disabled={busy}
                    />
                    <Input
                      placeholder="Time"
                      value={fields.time}
                      onChange={(e) =>
                        setField(b.billId, { time: e.target.value }, fields)
                      }
                      className="h-8 text-xs"
                      disabled={busy}
                    />
                  </div>
                ) : null}

                <div className="mt-auto p-4 pt-0">
                  <Button
                    className={cn("w-full font-black text-white", queueDef.active)}
                    disabled={busy}
                    onClick={() => void confirm(b.billId, b.billNumber, fields)}
                  >
                    {busy ? (
                      "Confirming…"
                    ) : (
                      <>
                        <QueueIcon className="size-4" />
                        Confirm {queueDef.label} · {formatCents(b.queueCents)}
                      </>
                    )}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
