import * as React from "react"
import { IconFlask, IconSearch, IconX } from "@tabler/icons-react"

import type { Id } from "../../../../convex/_generated/dataModel"
import { ScrollList } from "#/components/pos/ScrollList"
import { formatCents, parseCents } from "#/lib/format"
import { cn } from "#/lib/utils"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  type C2bSelectionMap,
  MPESA_STATUS_BADGE,
  type MpesaTxn,
} from "./settleBillShared"

/**
 * C2B Till Payments panel — lets staff search and tick unallocated M-Pesa
 * receipts to apply to the bill, with bill-reference match highlighting and an
 * optional sandbox simulator.
 */
export function MpesaC2bPanel({
  received,
  c2bSel,
  billId,
  billNumber,
  isSandbox = false,
  settling = false,
  simulating = false,
  onToggleC2b,
  onChangeAmount,
  onApplyNow,
  onSimulateC2b,
  onClose,
}: {
  received?: MpesaTxn[]
  c2bSel: C2bSelectionMap
  billId?: Id<"bills">
  billNumber?: string
  isSandbox?: boolean
  settling?: boolean
  simulating?: boolean
  onToggleC2b: (txn: MpesaTxn) => void
  onChangeAmount: (txnId: string, text: string, amountCents: number) => void
  onApplyNow?: () => void
  onSimulateC2b?: (args: {
    phone: string
    amountCents: number
    billRefNumber?: string
  }) => Promise<boolean>
  onClose: () => void
}) {
  const [search, setSearch] = React.useState("")
  const [showSim, setShowSim] = React.useState(false)
  const [simPhone, setSimPhone] = React.useState("0708374149")
  const [simAmount, setSimAmount] = React.useState("100.00")

  const selectedEntries = React.useMemo(
    () =>
      Object.values(c2bSel).filter(
        (s): s is NonNullable<typeof s> => s?.on === true && s.amountCents > 0,
      ),
    [c2bSel],
  )
  const selectedTotal = selectedEntries.reduce((s, a) => s + a.amountCents, 0)

  const filtered = React.useMemo(() => {
    if (!received) return undefined
    const q = search.trim().toLowerCase()
    const isMatch = (t: MpesaTxn) =>
      (billId !== undefined && t.billId === billId) ||
      (billNumber !== undefined &&
        (t.billRefNumber === billNumber || t.accountRef === billNumber))

    const list = q
      ? received.filter((t) => {
          const hay = [
            t.phone,
            t.transId,
            t.receiptNumber,
            t.billRefNumber,
            t.accountRef,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
          return hay.includes(q)
        })
      : received

    // Float receipts whose BillRefNumber matches this bill to the top.
    return [...list].sort((a, b) => Number(isMatch(b)) - Number(isMatch(a)))
  }, [received, search, billId, billNumber])

  const handleSimulate = async () => {
    if (!onSimulateC2b) return
    const cents = parseCents(simAmount)
    if (cents === null || cents <= 0 || simPhone.trim() === "") return
    const ok = await onSimulateC2b({
      phone: simPhone.trim(),
      amountCents: cents,
      billRefNumber: billNumber,
    })
    if (ok) setShowSim(false)
  }

  return (
    <div className="rounded-2xl border-2 border-cyan-500 bg-cyan-50 p-4 space-y-3 shadow-sm">
      <div className="flex items-start justify-between gap-2 border-b border-cyan-200 pb-2">
        <div>
          <p className="text-sm font-black text-cyan-800">
            Till Payments (C2B)
          </p>
          <p className="text-[11px] text-cyan-600 font-bold">
            Tick received M-Pesa payment to apply to this bill
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {isSandbox && onSimulateC2b ? (
            <button
              type="button"
              onClick={() => setShowSim((v) => !v)}
              className="h-7 px-2 rounded-lg bg-white/80 hover:bg-white border border-cyan-300 text-[10px] font-black text-cyan-700 flex items-center gap-1 cursor-pointer transition-colors"
              title="Simulate a sandbox C2B payment"
            >
              <IconFlask className="size-3.5" />
              Simulate
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="size-7 shrink-0 rounded-lg bg-white/80 hover:bg-white text-zinc-500 hover:text-zinc-800 flex items-center justify-center cursor-pointer transition-colors"
            aria-label="Close C2B panel"
          >
            <IconX className="size-4" />
          </button>
        </div>
      </div>

      {/* Sandbox C2B Simulator */}
      {isSandbox && showSim && onSimulateC2b ? (
        <div className="rounded-xl border border-cyan-300 bg-white p-3 space-y-2">
          <p className="text-[10px] font-black uppercase tracking-wider text-cyan-700">
            Sandbox C2B Simulator
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Input
              inputMode="tel"
              placeholder="0708 374 149"
              value={simPhone}
              onChange={(e) => setSimPhone(e.target.value)}
              className="h-9 rounded-lg text-xs font-bold"
            />
            <Input
              inputMode="decimal"
              placeholder="100.00"
              value={simAmount}
              onChange={(e) => setSimAmount(e.target.value)}
              className="h-9 rounded-lg text-xs font-mono font-bold"
            />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={simulating}
            onClick={() => void handleSimulate()}
            className="w-full h-8 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-black cursor-pointer"
          >
            {simulating
              ? "Simulating…"
              : `Simulate C2B${billNumber ? ` · Ref ${billNumber}` : ""}`}
          </Button>
        </div>
      ) : null}

      {/* Search filter when receipts exist */}
      {received !== undefined && received.length > 0 ? (
        <div className="relative">
          <IconSearch className="size-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by phone, M-Pesa code, or bill ref…"
            className="h-9 pl-8 rounded-xl bg-white border-cyan-200 text-xs font-bold"
          />
        </div>
      ) : null}

      {filtered === undefined ? (
        <p className="text-xs text-zinc-500 py-4 text-center font-bold">
          Loading unallocated payments…
        </p>
      ) : filtered.length === 0 ? (
        <p className="rounded-xl border-2 border-dashed border-cyan-300 px-4 py-6 text-center text-xs text-zinc-500 font-bold bg-white">
          {search.trim()
            ? "No till payments match your search."
            : "No unallocated M-Pesa payments found."}
        </p>
      ) : (
        <ScrollList viewportClassName="max-h-60 space-y-2 pr-4">
          {filtered.map((t) => {
            const sel = c2bSel[t._id]
            const ref = t.billRefNumber ?? t.accountRef
            const matchesBill =
              (billId !== undefined && t.billId === billId) ||
              (billNumber !== undefined && ref === billNumber)
            return (
              <div
                key={t._id}
                className={cn(
                  "flex items-center gap-3 rounded-xl border-2 px-3 py-2.5 bg-white transition-all",
                  sel?.on === true
                    ? "border-cyan-500 shadow-sm ring-1 ring-cyan-400"
                    : matchesBill
                      ? "border-emerald-400"
                      : "border-zinc-200",
                )}
              >
                <Checkbox
                  checked={sel?.on ?? false}
                  onCheckedChange={() => onToggleC2b(t)}
                  className="size-5 border-zinc-400 data-[state=checked]:bg-cyan-600 data-[state=checked]:border-cyan-600 cursor-pointer"
                  aria-label={`Select ${t.transId ?? "payment"}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="truncate text-sm font-black text-zinc-800">
                      {t.phone ?? "—"}
                    </span>
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[9px] font-black uppercase px-1.5",
                        MPESA_STATUS_BADGE[t.status] ?? "",
                      )}
                    >
                      {t.status}
                    </Badge>
                    {matchesBill ? (
                      <Badge
                        variant="outline"
                        className="text-[9px] font-black uppercase px-1.5 border-emerald-400 bg-emerald-50 text-emerald-700"
                      >
                        Matches Bill
                      </Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-[11px] text-zinc-500 font-mono">
                    {t.transId ?? t.receiptNumber ?? "—"}
                    {ref ? ` · ${ref}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-mono text-sm font-black tabular-nums text-zinc-800">
                    {formatCents(t.remainingCents)}
                  </span>
                  {sel?.on === true ? (
                    <Input
                      inputMode="decimal"
                      className="h-8 w-24 rounded-lg bg-white border-zinc-300 text-right font-mono text-xs font-bold"
                      value={sel.text}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => {
                        const text = e.target.value
                        onChangeAmount(t._id, text, parseCents(text) ?? 0)
                      }}
                    />
                  ) : null}
                </div>
              </div>
            )
          })}
        </ScrollList>
      )}

      {/* Selection summary & optional immediate apply */}
      {selectedEntries.length > 0 ? (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-white border border-cyan-300 px-3 py-2">
          <span className="text-xs font-bold text-cyan-900">
            {selectedEntries.length} selected ·{" "}
            <span className="font-mono font-black">
              {formatCents(selectedTotal)}
            </span>
          </span>
          {onApplyNow ? (
            <Button
              type="button"
              size="sm"
              disabled={settling}
              onClick={onApplyNow}
              className="h-8 px-3 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-black cursor-pointer"
            >
              Apply Now
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
