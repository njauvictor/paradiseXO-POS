import * as React from "react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useQuery } from "convex/react"
import { IconReceipt, IconSearch } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosBill, PosPendingBill } from "#/components/pos/posShared"
import { useSessionToken } from "#/components/pos/posShared"
import { getPosOperator } from "#/lib/posOperator"
import { PosBillCard } from "#/components/pos/PosBillCard"
import { BillSettleDialog } from "#/components/pos/SettleBill/BillSettleDialog"
import {
  BillFilterBar,
  billMatchesFilters,
  useBillFilters,
} from "#/components/pos/BillFilters"
import { Input } from "@/components/ui/input"

export const Route = createFileRoute("/counter/bills")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()
  const navigate = useNavigate()
  const operator = getPosOperator()
  const operatorStaffId = operator?.staffAccountId

  // Counter sees every bill — open and resolved — opened by anyone.
  const bills = useQuery(
    api.bills.listPosBills,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosBill[] | undefined

  const pending = useQuery(
    api.sales.pendingBillPayments,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosPendingBill[] | undefined

  const pendingByBill = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const p of pending ?? []) map.set(p.billId, p.pendingCents)
    return map
  }, [pending])

  const [search, setSearch] = React.useState("")
  const { filters, update } = useBillFilters()
  const [expandedBillId, setExpandedBillId] = React.useState<Id<"bills"> | null>(null)
  const [payingBill, setPayingBill] = React.useState<{
    bill: PosBill
    pendingCents: number
  } | null>(null)

  const q = search.trim().toLowerCase()
  const openBills = React.useMemo(
    () => (bills ?? []).filter((b) => b.status === "open"),
    [bills],
  )
  const filteredBills = (bills ?? []).filter((b) => {
    const matchesSearch =
      q === "" ||
      b.billNumber.toLowerCase().includes(q) ||
      (b.tableNumber ?? "").toLowerCase().includes(q) ||
      (b.section ?? "").toLowerCase().includes(q) ||
      (b.customerName ?? "").toLowerCase().includes(q) ||
      (b.customerNote ?? "").toLowerCase().includes(q) ||
      b.waiterName.toLowerCase().includes(q)
    return (
      matchesSearch &&
      billMatchesFilters(
        b,
        filters,
        pendingByBill.get(b._id) ?? 0,
        operatorStaffId,
      )
    )
  })

  const filtersActive =
    search !== "" ||
    filters.status !== "all" ||
    filters.scope !== "all" ||
    filters.dateRange !== "all" ||
    filters.customDateFrom !== "" ||
    filters.customDateTo !== "" ||
    filters.fromHour !== "all" ||
    filters.toHour !== "all" ||
    filters.payState !== "all"

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Search + Filters Header */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <IconSearch className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search all club bills by #, customer, table, waiter…"
              className="pl-10 h-10 rounded-xl bg-zinc-900 border-zinc-800 text-zinc-100 placeholder:text-zinc-500 font-medium text-xs"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 rounded-full bg-amber-500/10 border border-amber-500/20 px-3 py-1 text-xs font-black text-amber-400">
              <span className="size-1.5 animate-pulse rounded-full bg-amber-400" />
              {filteredBills.length} of {(bills ?? []).length} Bill
              {(bills ?? []).length === 1 ? "" : "s"}
            </span>
          </div>
        </div>

        <BillFilterBar
          filters={filters}
          onChange={update}
          showScope
        />
      </div>

      {/* Bills Cards Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {bills === undefined ? (
          <div className="flex h-64 items-center justify-center text-sm text-zinc-500">
            Loading bills…
          </div>
        ) : filteredBills.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 p-8 text-center">
            <IconReceipt className="size-12 text-zinc-600 mb-2" />
            <p className="text-sm font-bold text-zinc-300">
              {filtersActive ? "No bills match your filters" : "No bills found"}
            </p>
            <p className="text-xs text-zinc-500 mt-1 max-w-xs">
              Every order in the club is grouped under its bill with full audit trail history — resolved bills stay here too.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {filteredBills.map((bill) => (
              <PosBillCard
                key={bill._id}
                bill={bill}
                sessionToken={sessionToken}
                expanded={expandedBillId === bill._id}
                onToggle={() =>
                  setExpandedBillId((cur) => (cur === bill._id ? null : bill._id))
                }
                pendingCents={pendingByBill.get(bill._id) ?? 0}
                // Split/combine/transfer dialogs must only target open bills.
                allBills={openBills}
                onOpenOrder={() => {
                  navigate({ to: "/counter/orders" })
                }}
                onNewOrderToBill={(billId) => {
                  navigate({
                    to: "/counter/order",
                    search: { billId } as never,
                  })
                }}
                onRequestPayment={() => {
                  setPayingBill({
                    bill,
                    pendingCents: pendingByBill.get(bill._id) ?? 0,
                  })
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Bill Settlement Dialog (Counter can settle directly without awaiting approval!) */}
      <BillSettleDialog
        bill={payingBill?.bill ?? null}
        pendingCents={payingBill?.pendingCents ?? 0}
        sessionToken={sessionToken}
        canSettleDirectly={true}
        open={payingBill !== null}
        onOpenChange={(o) => {
          if (!o) setPayingBill(null)
        }}
      />
    </div>
  )
}
