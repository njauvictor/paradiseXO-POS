import * as React from "react"
import { useQuery } from "convex/react"
import {
  IconSearch,
  IconUser,
} from "@tabler/icons-react"
import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import type {
  PosBill,
  PosPendingBill,
} from "#/components/pos/posShared"
import { PosBillCard } from "#/components/pos/PosBillCard"
import { BillSettleDialog } from "#/components/pos/SettleBill/BillSettleDialog"
import { Input } from "@/components/ui/input"

interface OrderListScreenProps {
  bills: PosBill[]
  sessionToken?: string
  onNewOrderToBill: (billId: Id<"bills">) => void
}

// Client lookup — type a client name and matching bill cards appear
// directly, same cards as the Bills screen.
export function OrderListScreen({
  bills,
  sessionToken,
  onNewOrderToBill,
}: OrderListScreenProps) {
  const [search, setSearch] = React.useState("")
  const [expandedBillId, setExpandedBillId] =
    React.useState<Id<"bills"> | null>(null)
  const [payingBill, setPayingBill] = React.useState<{
    bill: PosBill
    pendingCents: number
  } | null>(null)

  const pending = useQuery(
    api.sales.pendingBillPayments,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosPendingBill[] | undefined
  const pendingByBill = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const p of pending ?? []) map.set(p.billId, p.pendingCents)
    return map
  }, [pending])

  const q = search.trim().toLowerCase()

  const matches = React.useMemo(() => {
    if (q === "") return []
    return bills
      .filter((b) => (b.customerName ?? "").toLowerCase().includes(q))
      .sort((a, b) => b._creationTime - a._creationTime)
  }, [bills, q])
  const openMatches = matches.filter((b) => b.status === "open")

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Client search */}
      <div className="relative">
        <IconSearch className="absolute left-4 top-1/2 size-5 -translate-y-1/2 text-zinc-500" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setSearch("")
          }}
          placeholder="Search client name…"
          autoFocus
          className="h-14 rounded-2xl border-zinc-300 bg-white pl-12 pr-4 text-lg font-bold text-zinc-900 placeholder:text-zinc-500 shadow-sm"
        />
      </div>

      {/* Results — bill cards directly */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {q === "" ? (
          <div className="flex h-full flex-col items-center justify-center p-12 text-center">
            <div className="mb-3 flex size-14 items-center justify-center rounded-2xl bg-emerald-500/10">
              <IconUser className="size-7 text-emerald-600" />
            </div>
            <p className="text-base font-black text-zinc-800">
              Find a client
            </p>
            <p className="mt-1 max-w-xs text-xs text-zinc-500">
              Type a client name above to see their bills.
            </p>
          </div>
        ) : matches.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <IconSearch className="mb-2 size-10 text-zinc-400" />
            <p className="text-sm font-black text-zinc-700">
              No bills for "{search}"
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {matches.map((bill) => (
              <PosBillCard
                key={bill._id}
                bill={bill}
                sessionToken={sessionToken}
                expanded={expandedBillId === bill._id}
                onToggle={() =>
                  setExpandedBillId((cur) =>
                    cur === bill._id ? null : bill._id,
                  )
                }
                pendingCents={pendingByBill.get(bill._id) ?? 0}
                allBills={openMatches}
                onNewOrderToBill={onNewOrderToBill}
                onRequestPayment={() =>
                  setPayingBill({
                    bill,
                    pendingCents: pendingByBill.get(bill._id) ?? 0,
                  })
                }
              />
            ))}
          </div>
        )}
      </div>

      {/* Bill Settlement Dialog */}
      <BillSettleDialog
        bill={payingBill?.bill ?? null}
        pendingCents={payingBill?.pendingCents ?? 0}
        sessionToken={sessionToken}
        canSettleDirectly={false}
        open={payingBill !== null}
        onOpenChange={(o) => {
          if (!o) setPayingBill(null)
        }}
      />
    </div>
  )
}
