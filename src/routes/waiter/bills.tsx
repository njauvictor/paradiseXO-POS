import * as React from "react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useQuery } from "convex/react"
import { IconReceipt, IconSearch } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosBill, PosPendingBill } from "#/components/pos/posShared"
import {
  clearPosOrderDraft,
  useSessionToken,
} from "#/components/pos/posShared"
import { getPosOperator } from "#/lib/posOperator"
import { PosBillCard } from "#/components/pos/PosBillCard"
import { BillSettleDialog } from "#/components/pos/SettleBill/BillSettleDialog"
import {
  billMatchesFilters,
  useBillFilters,
} from "#/components/pos/BillFilters"
import { DateHourControls } from "#/components/pos/DateHourFilter"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export const Route = createFileRoute("/waiter/bills")({
  component: RouteComponent,
})

function RouteComponent() {
  const sessionToken = useSessionToken()
  const navigate = useNavigate()
  const operatorStaffId = getPosOperator()?.staffAccountId

  // Waiters only ever receive their own bills (server-enforced) — this
  // query returns them all, resolved and unresolved.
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
  // Waiters land on unresolved (open) bills by default.
  const { filters, update } = useBillFilters({ status: "open" })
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

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Search + Filters — single line */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-72">
          <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bills by #, table, customer…"
            className="pl-9 h-9 rounded-lg bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-300 font-semibold text-xs"
          />
        </div>

        <Select
          value={filters.status}
          onValueChange={(v) =>
            update({ status: v as "all" | "open" | "closed" })
          }
        >
          <SelectTrigger className="h-9 w-32 rounded-lg bg-white border-zinc-300 text-[11px] font-bold text-zinc-800">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="bg-white border-zinc-300 text-zinc-900">
            <SelectItem value="open">Unresolved</SelectItem>
            <SelectItem value="closed">Resolved</SelectItem>
            <SelectItem value="all">All</SelectItem>
          </SelectContent>
        </Select>

        <DateHourControls
          value={filters}
          onChange={update}
          compact
        />
      </div>

      {/* Bills Cards Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {bills === undefined ? (
          <div className="flex h-64 items-center justify-center text-sm text-zinc-500">
            Loading bills…
          </div>
        ) : filteredBills.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 p-8 text-center">
            <IconReceipt className="size-12 text-zinc-600 mb-2" />
            <p className="text-sm font-bold text-zinc-700">
              {search || filters.status !== "all" || filters.dateRange !== "all" || filters.customDateFrom !== "" || filters.customDateTo !== "" || filters.fromHour !== "all" || filters.toHour !== "all" || filters.payState !== "all"
                ? "No bills match your filters"
                : "No bills found"}
            </p>
            <p className="text-xs text-zinc-500 mt-1 max-w-xs">
              Every table or round you open creates a bill with a full history timeline — resolved bills stay here too.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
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
                  navigate({ to: "/waiter/orders" })
                }}
                onNewOrderToBill={(billId) => {
                  clearPosOrderDraft("waiter")
                  navigate({
                    to: "/waiter/order",
                    search: { billId, nonce: Date.now() } as never,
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
