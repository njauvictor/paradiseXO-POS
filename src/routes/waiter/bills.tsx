import * as React from "react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useMutation, useQuery } from "convex/react"
import { toast } from "sonner"
import {
  IconAdjustmentsHorizontal,
  IconArrowsExchange,
  IconCheck,
  IconReceipt,
  IconSearch,
  IconX,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import type { PosBill, PosPendingBill } from "#/components/pos/posShared"
import {
  clearPosOrderDraft,
  useSessionToken,
} from "#/components/pos/posShared"
import { getPosOperator } from "#/lib/posOperator"
import { formatCents } from "#/lib/format"
import { cn } from "#/lib/utils"
import { Button } from "@/components/ui/button"
import { PosBillCard } from "#/components/pos/PosBillCard"
import { BillSettleDialog } from "#/components/pos/SettleBill/BillSettleDialog"
import {
  billMatchesFilters,
  useBillFilters,
} from "#/components/pos/BillFilters"
import { DateHourControls, hasDateHourFilter } from "#/components/pos/DateHourFilter"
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

  const incomingTransfers = useQuery(
    api.bills.listMyPendingBillTransfers,
    sessionToken !== undefined ? { sessionToken } : "skip",
  )
  const pendingTransfers = useQuery(
    api.bills.listPendingBillTransfers,
    sessionToken !== undefined ? { sessionToken } : "skip",
  )
  const respondBillTransfer = useMutation(api.bills.respondBillTransfer)
  const [respondingTransferId, setRespondingTransferId] = React.useState<
    Id<"billTransfers"> | null
  >(null)

  const pendingByBill = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const p of pending ?? []) map.set(p.billId, p.pendingCents)
    return map
  }, [pending])

  const pendingTransferByBill = React.useMemo(() => {
    const map = new Map<
      string,
      { _id: Id<"billTransfers">; toWaiterName: string; fromWaiterName: string }
    >()
    for (const t of pendingTransfers ?? []) map.set(t.billId, t)
    return map
  }, [pendingTransfers])

  const [search, setSearch] = React.useState("")
  const [mobileFiltersOpen, setMobileFiltersOpen] = React.useState(false)
  // Waiters land on unresolved (open) bills by default.
  const { filters, update } = useBillFilters({ status: "open" })
  const activeFilterCount =
    (filters.status !== "open" ? 1 : 0) + (hasDateHourFilter(filters) ? 1 : 0)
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
      {/* Search + Filters */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0 sm:flex-none sm:w-72">
            <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bills by #, table, customer…"
              className="pl-9 h-10 sm:h-9 rounded-lg bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-400 font-semibold text-xs"
            />
          </div>

          <button
            type="button"
            onClick={() => setMobileFiltersOpen((o) => !o)}
            className={cn(
              "sm:hidden flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-black transition-colors",
              mobileFiltersOpen || activeFilterCount > 0
                ? "border-orange-500/50 bg-orange-500/10 text-orange-700"
                : "border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50",
            )}
          >
            <IconAdjustmentsHorizontal className="size-4" />
            <span>Filter</span>
            {activeFilterCount > 0 ? (
              <span className="flex size-4 items-center justify-center rounded-full bg-red-600 text-[9px] font-black text-white!">
                {activeFilterCount}
              </span>
            ) : null}
          </button>

          <div className="hidden sm:flex items-center gap-2">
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
        </div>

        {mobileFiltersOpen ? (
          <div className="sm:hidden flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 bg-white p-2.5 shadow-sm">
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
        ) : null}
      </div>

      {/* Incoming Bill Transfers awaiting this waiter's confirmation */}
      {incomingTransfers && incomingTransfers.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-2xl border-2 border-amber-500/50 bg-amber-50 p-3 shadow-sm">
          <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-800">
            <IconArrowsExchange className="size-4" />
            Incoming Bill Transfer{incomingTransfers.length > 1 ? "s" : ""} (
            {incomingTransfers.length})
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {incomingTransfers.map((t) => {
              const busy = respondingTransferId === t._id
              return (
                <div
                  key={t._id}
                  className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-white p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-black text-zinc-900 truncate">
                        {t.customerName ??
                          (t.tableNumber
                            ? `Table ${t.tableNumber}`
                            : t.billNumber)}
                        <span className="ml-1.5 font-mono text-xs text-zinc-500">
                          {t.billNumber}
                        </span>
                      </div>
                      <p className="text-[11px] font-bold text-zinc-600">
                        From {t.fromWaiterName} · {t.orderCount} order(s)
                        {t.reason ? ` · "${t.reason}"` : ""}
                      </p>
                    </div>
                    <span className="font-mono text-sm font-black text-emerald-700 shrink-0">
                      {formatCents(t.totalCents)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        setRespondingTransferId(t._id)
                        try {
                          await respondBillTransfer({
                            sessionToken,
                            transferId: t._id,
                            accept: true,
                          })
                          toast.success(`Accepted ${t.billNumber}`)
                        } catch (err) {
                          toast.error(
                            err instanceof Error
                              ? err.message
                              : "Could not accept transfer",
                          )
                        } finally {
                          setRespondingTransferId(null)
                        }
                      }}
                      className="h-9 flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs gap-1"
                    >
                      <IconCheck className="size-4" />
                      Confirm &amp; Take Over
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={async () => {
                        setRespondingTransferId(t._id)
                        try {
                          await respondBillTransfer({
                            sessionToken,
                            transferId: t._id,
                            accept: false,
                          })
                          toast.success(`Declined ${t.billNumber}`)
                        } catch (err) {
                          toast.error(
                            err instanceof Error
                              ? err.message
                              : "Could not decline transfer",
                          )
                        } finally {
                          setRespondingTransferId(null)
                        }
                      }}
                      className="h-9 rounded-xl border-rose-300 text-rose-700 hover:bg-rose-50 font-black text-xs gap-1"
                    >
                      <IconX className="size-4" />
                      Decline
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}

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
                pendingTransfer={pendingTransferByBill.get(bill._id)}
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
