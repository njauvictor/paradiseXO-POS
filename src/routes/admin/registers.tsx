import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconCash,
  IconCheckbox,
  IconLock,
  IconReportMoney,
  IconUser,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import { DailyStockRegister } from "#/components/admin/DailyStockRegister"
import { formatCents, formatDateTime, parseCents } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"
import { cn } from "#/lib/utils"

export const Route = createFileRoute("/admin/registers")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.registers.listRegisters, {}),
      () => convex.query(api.staff.listAccounts, {}),
    ]),
  component: RouteComponent,
})

type Register = {
  _id: Id<"registers">
  businessDate: string
  status: string
  openedByStaffId: Id<"staffAccounts">
  openedByName: string
  openedAt: number
  closedByStaffId?: Id<"staffAccounts">
  closedByName?: string
  closedAt?: number
  counterStaffIds: Id<"staffAccounts">[]
  counterNames: string[]
  waiterStaffIds: Id<"staffAccounts">[]
  waiterNames: string[]
  openingFloatCents?: number
  closingCountedCents?: number
  expectedCashCents?: number
  varianceCents?: number
  note?: string
  revenueCents?: number
  collectedCents?: number
  cashCents?: number
  cardCents?: number
  mobileCents?: number
  otherCents?: number
  tipsCents?: number
  pendingCount?: number
  pendingCents?: number
  unitsSold?: number
  unitsReceived?: number
  unitsWasted?: number
  _creationTime: number
}

type StaffAccount = {
  _id: Id<"staffAccounts">
  username: string
  displayName: string
  role: string
  status: string
}

const COUNTER_ROLES = new Set([
  "counter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
])
const WAITER_ROLES = new Set([
  "waiter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
])

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10)
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  if (profile === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (
    profile === null ||
    !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(
      profile.role,
    )
  ) {
    return (
      <p className="p-6 text-muted-foreground">
        Registers require admin, supervisor, manager or accountant access.
      </p>
    )
  }
  return <RegistersPanel />
}

function RegistersPanel() {
  const registers = useQuery(api.registers.listRegisters, {}) as
    | Register[]
    | undefined
  const accounts = useQuery(api.staff.listAccounts, {}) as
    | StaffAccount[]
    | undefined

  const [openDialog, setOpenDialog] = React.useState(false)
  const [detail, setDetail] = React.useState<Register | null>(null)

  const openRegister = registers?.find((r) => r.status === "open")

  const columns = React.useMemo<EntityColumnDef<Register>[]>(
    () => [
      {
        accessorKey: "businessDate",
        header: "Date",
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-bold">{row.original.businessDate}</span>
            <span className="text-[11px] text-muted-foreground">
              {formatDateTime(row.original.openedAt)}
              {row.original.closedAt
                ? ` → ${formatDateTime(row.original.closedAt)}`
                : ""}
            </span>
          </div>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge
            variant="outline"
            className={cn(
              "text-[10px] font-black uppercase",
              row.original.status === "open"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700"
                : "border-zinc-400/40 bg-zinc-400/10 text-zinc-600",
            )}
          >
            {row.original.status}
          </Badge>
        ),
      },
      {
        id: "counter",
        header: "Counter",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {row.original.counterNames.join(", ") || "—"}
          </span>
        ),
      },
      {
        id: "waiter",
        header: "Waiter",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {row.original.waiterNames.join(", ") || "—"}
          </span>
        ),
      },
      {
        accessorKey: "revenueCents",
        header: "Revenue",
        cell: ({ row }) =>
          row.original.revenueCents === undefined ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className="font-semibold tabular-nums">
              {formatCents(row.original.revenueCents)}
            </span>
          ),
      },
      {
        accessorKey: "collectedCents",
        header: "Collected",
        cell: ({ row }) =>
          row.original.collectedCents === undefined ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className="font-semibold tabular-nums">
              {formatCents(row.original.collectedCents)}
            </span>
          ),
      },
      {
        accessorKey: "expectedCashCents",
        header: "Cash exp / counted",
        cell: ({ row }) =>
          row.original.expectedCashCents === undefined ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <div className="flex flex-col">
              <span className="tabular-nums">
                {formatCents(row.original.expectedCashCents)} /{" "}
                {formatCents(row.original.closingCountedCents ?? 0)}
              </span>
              {row.original.varianceCents !== undefined &&
              row.original.varianceCents !== 0 ? (
                <span
                  className={cn(
                    "text-[10px] font-black",
                    row.original.varianceCents > 0
                      ? "text-emerald-700"
                      : "text-rose-700",
                  )}
                >
                  variance {formatCents(row.original.varianceCents)}
                </span>
              ) : null}
            </div>
          ),
      },
      {
        id: "units",
        header: "Units",
        cell: ({ row }) =>
          row.original.unitsSold === undefined ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className="text-xs tabular-nums text-muted-foreground">
              sold {row.original.unitsSold} · in {row.original.unitsReceived}{" "}
              · waste {row.original.unitsWasted}
            </span>
          ),
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) => (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-[11px]"
            onClick={() => setDetail(row.original)}
          >
            Details
          </Button>
        ),
      },
    ],
    [],
  )

  return (
    <div className="flex flex-col gap-4 p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-black text-foreground">Trading registers</h1>
          <p className="text-xs text-muted-foreground">
            One register per trading day — roster counter &amp; waiter staff,
            open with the day's stock on hand, close with a cash count.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {openRegister ? (
            <Badge className="border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-emerald-800">
              Open: {openRegister.businessDate}
            </Badge>
          ) : null}
          <Button onClick={() => setOpenDialog(true)} disabled={openRegister !== undefined}>
            <IconCash /> Open register
          </Button>
        </div>
      </div>

      {/* Live strip for the open register */}
      {openRegister ? (
        <OpenRegisterCard
          register={openRegister}
          onClose={() => setDetail(openRegister)}
        />
      ) : null}

      {/* History */}
      <EntityTable
        data={registers ?? []}
        columns={columns}
        getRowId={(r) => String(r._id)}
        pageSize={15}
        emptyMessage="No registers yet — open today's register to start the trading day."
      />

      <OpenRegisterDialog
        open={openDialog}
        onOpenChange={setOpenDialog}
        accounts={accounts ?? []}
      />

      <RegisterDetailDialog
        register={detail}
        onClose={() => setDetail(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Open-register dialog — date, station rosters, opening float
// ---------------------------------------------------------------------------

function OpenRegisterDialog({
  open,
  onOpenChange,
  accounts,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  accounts: StaffAccount[]
}) {
  const openRegister = useMutation(api.registers.openRegister)
  const [date, setDate] = React.useState(todayKey())
  const [floatAmount, setFloatAmount] = React.useState("")
  const [note, setNote] = React.useState("")
  const [counterIds, setCounterIds] = React.useState<Set<string>>(new Set())
  const [waiterIds, setWaiterIds] = React.useState<Set<string>>(new Set())
  const [pending, setPending] = React.useState(false)

  React.useEffect(() => {
    if (open) {
      setDate(todayKey())
      setFloatAmount("")
      setNote("")
      setCounterIds(new Set())
      setWaiterIds(new Set())
    }
  }, [open])

  const counterStaff = accounts.filter(
    (a) => a.status !== "disabled" && COUNTER_ROLES.has(a.role),
  )
  const waiterStaff = accounts.filter(
    (a) => a.status !== "disabled" && WAITER_ROLES.has(a.role),
  )

  const toggle = (set: Set<string>, id: string, apply: (s: Set<string>) => void) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    apply(next)
  }

  const submit = async () => {
    const floatCents =
      floatAmount.trim() === "" ? undefined : parseCents(floatAmount)
    if (floatAmount.trim() !== "" && floatCents === null) {
      toast.error("Enter a valid opening float")
      return
    }
    if (counterIds.size + waiterIds.size === 0) {
      toast.error("Assign at least one staff member")
      return
    }
    setPending(true)
    try {
      await openRegister({
        businessDate: date,
        counterStaffIds: [...counterIds] as Id<"staffAccounts">[],
        waiterStaffIds: [...waiterIds] as Id<"staffAccounts">[],
        openingFloatCents: floatCents ?? 0,
        note: note.trim() || undefined,
      })
      toast.success(`Register opened for ${date}`)
      onOpenChange(false)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Open trading register</DialogTitle>
          <DialogDescription>
            Pick the trading date, roster who manned counter and waiter, and
            declare the opening cash float. Stock on hand is captured from the
            live system at open.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="reg-date">Trading date</Label>
            <Input
              id="reg-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="reg-float">Opening float (KES, optional)</Label>
            <Input
              id="reg-float"
              inputMode="decimal"
              value={floatAmount}
              onChange={(e) => setFloatAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <StaffPicker
            title="Counter staff"
            hint="Dispatch, payments, confirmations"
            staff={counterStaff}
            selected={counterIds}
            onToggle={(id) => toggle(counterIds, id, setCounterIds)}
          />
          <StaffPicker
            title="Waiter staff"
            hint="Floor, orders, bills"
            staff={waiterStaff}
            selected={waiterIds}
            onToggle={(id) => toggle(waiterIds, id, setWaiterIds)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="reg-note">Note (optional)</Label>
          <Input
            id="reg-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Friday night shift, event night…"
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={pending}>
            {pending ? "Opening…" : "Open register"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function StaffPicker({
  title,
  hint,
  staff,
  selected,
  onToggle,
}: {
  title: string
  hint: string
  staff: StaffAccount[]
  selected: Set<string>
  onToggle: (id: string) => void
}) {
  return (
    <div className="flex flex-col rounded-xl border">
      <div className="border-b px-3 py-2">
        <p className="text-xs font-black uppercase tracking-wider">{title}</p>
        <p className="text-[10px] text-muted-foreground">{hint}</p>
      </div>
      <div className="h-44 overflow-y-auto">
        <div className="flex flex-col p-1.5">
          {staff.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">
              No eligible staff
            </p>
          ) : (
            staff.map((s) => {
              const checked = selected.has(String(s._id))
              return (
                <button
                  key={s._id}
                  type="button"
                  onClick={() => onToggle(String(s._id))}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-semibold transition-colors cursor-pointer",
                    checked ? "bg-emerald-500/10 text-emerald-800" : "hover:bg-muted",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-4 items-center justify-center rounded border",
                      checked
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-input",
                    )}
                  >
                    {checked ? <IconCheckbox className="size-3" /> : null}
                  </span>
                  <span className="truncate">{s.displayName}</span>
                  <span className="ml-auto text-[10px] uppercase text-muted-foreground">
                    {s.role}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </div>
      <div className="border-t px-3 py-1.5 text-[10px] font-bold text-muted-foreground">
        {selected.size} selected
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Open-register live card
// ---------------------------------------------------------------------------

function OpenRegisterCard({
  register,
  onClose,
}: {
  register: Register
  onClose: () => void
}) {
  return (
    <Card className="border-emerald-500/40 bg-emerald-500/5">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700">
            <IconCash className="size-5" />
          </div>
          <div>
            <p className="text-sm font-black">
              Register open — {register.businessDate}
            </p>
            <p className="text-xs text-muted-foreground">
              Counter: {register.counterNames.join(", ") || "—"} · Waiter:{" "}
              {register.waiterNames.join(", ") || "—"} · opened{" "}
              {formatDateTime(register.openedAt)} by {register.openedByName}
            </p>
          </div>
        </div>
        <Button size="sm" onClick={onClose}>
          <IconLock className="size-4" /> Review &amp; close
        </Button>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Register detail dialog — roster, money snapshot, live stock window, close
// ---------------------------------------------------------------------------

function RegisterDetailDialog({
  register,
  onClose,
}: {
  register: Register | null
  onClose: () => void
}) {
  const closeRegister = useMutation(api.registers.closeRegister)
  const [counted, setCounted] = React.useState("")
  const [closeNote, setCloseNote] = React.useState("")
  const [pending, setPending] = React.useState(false)

  React.useEffect(() => {
    setCounted("")
    setCloseNote("")
  }, [register?._id])

  if (register === null) return null

  const isOpen = register.status === "open"
  const bounds = {
    startMs: register.openedAt,
    endMs: register.closedAt ?? Date.now(),
  }

  const submitClose = async () => {
    const cents = parseCents(counted)
    if (cents === null) {
      toast.error("Enter the counted cash amount")
      return
    }
    setPending(true)
    try {
      await closeRegister({
        registerId: register._id,
        countedCents: cents,
        note: closeNote.trim() || undefined,
      })
      toast.success("Register closed — day reconciled")
      onClose()
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92vh] w-[min(1100px,96vw)] flex-col overflow-hidden sm:max-w-[min(1100px,96vw)]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            Register — {register.businessDate}
            <Badge
              variant="outline"
              className={cn(
                "text-[10px] font-black uppercase",
                isOpen
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700"
                  : "border-zinc-400/40 bg-zinc-400/10 text-zinc-600",
              )}
            >
              {register.status}
            </Badge>
          </DialogTitle>
          <DialogDescription>
            Opened {formatDateTime(register.openedAt)} by {register.openedByName}
            {register.closedAt
              ? ` · closed ${formatDateTime(register.closedAt)} by ${register.closedByName ?? "?"}`
              : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {/* Roster */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border p-3">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-muted-foreground">
                <IconUser className="size-3.5" /> Counter ({register.counterNames.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {register.counterNames.map((n) => (
                  <Badge key={n} variant="secondary" className="text-[10px]">
                    {n}
                  </Badge>
                ))}
                {register.counterNames.length === 0 ? (
                  <span className="text-xs text-muted-foreground">—</span>
                ) : null}
              </div>
            </div>
            <div className="rounded-xl border p-3">
              <p className="mb-2 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-muted-foreground">
                <IconUser className="size-3.5" /> Waiter ({register.waiterNames.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {register.waiterNames.map((n) => (
                  <Badge key={n} variant="secondary" className="text-[10px]">
                    {n}
                  </Badge>
                ))}
                {register.waiterNames.length === 0 ? (
                  <span className="text-xs text-muted-foreground">—</span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Money snapshot */}
          {isOpen ? (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <IconReportMoney className="size-4" /> Live day totals
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Totals are computed live below — close the register to snapshot
                revenue, collections and stock units onto this record.
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <MiniStat label="Revenue" value={formatCents(register.revenueCents ?? 0)} />
              <MiniStat label="Collected" value={formatCents(register.collectedCents ?? 0)} />
              <MiniStat
                label="Cash / Card / M-Pesa"
                value={`${formatCents(register.cashCents ?? 0)} · ${formatCents(register.cardCents ?? 0)} · ${formatCents(register.mobileCents ?? 0)}`}
              />
              <MiniStat
                label="Units sold / in / waste"
                value={`${register.unitsSold ?? 0} / ${register.unitsReceived ?? 0} / ${register.unitsWasted ?? 0}`}
              />
              <MiniStat label="Opening float" value={formatCents(register.openingFloatCents ?? 0)} />
              <MiniStat label="Expected cash" value={formatCents(register.expectedCashCents ?? 0)} />
              <MiniStat label="Counted" value={formatCents(register.closingCountedCents ?? 0)} />
              <MiniStat
                label="Variance"
                value={formatCents(register.varianceCents ?? 0)}
                tone={
                  (register.varianceCents ?? 0) === 0
                    ? "good"
                    : (register.varianceCents ?? 0) > 0
                      ? "warn"
                      : "bad"
                }
              />
            </div>
          )}

          {/* Stock + money window — same engine as the daily stock register */}
          <DailyStockRegister bounds={bounds} />
        </div>

        {/* Close controls */}
        {isOpen ? (
          <div className="flex flex-wrap items-end gap-3 border-t pt-3">
            <div className="w-44 space-y-1">
              <Label htmlFor="close-counted" className="text-xs">
                Counted cash (KES)
              </Label>
              <Input
                id="close-counted"
                inputMode="decimal"
                value={counted}
                onChange={(e) => setCounted(e.target.value)}
                placeholder="0.00"
              />
            </div>
            <div className="min-w-52 flex-1 space-y-1">
              <Label htmlFor="close-note" className="text-xs">
                Closing note (optional)
              </Label>
              <Input
                id="close-note"
                value={closeNote}
                onChange={(e) => setCloseNote(e.target.value)}
                placeholder="e.g. float left for tomorrow…"
              />
            </div>
            <Button onClick={() => void submitClose()} disabled={pending}>
              <IconLock className="size-4" />
              {pending ? "Closing…" : "Close register"}
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function MiniStat({
  label,
  value,
  tone = "default",
}: {
  label: string
  value: string
  tone?: "default" | "good" | "warn" | "bad"
}) {
  return (
    <div className="rounded-xl border bg-muted/30 px-3 py-2.5">
      <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "mt-0.5 text-sm font-black tabular-nums",
          tone === "good"
            ? "text-emerald-700"
            : tone === "warn"
              ? "text-amber-700"
              : tone === "bad"
                ? "text-rose-700"
                : "text-foreground",
        )}
      >
        {value}
      </p>
    </div>
  )
}
