import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconCalendarPlus, IconX } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import { formatCents, formatDateTime } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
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
import { cn } from "#/lib/utils"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/shifts")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.shifts.listShifts, { limit: 1000 }),
      () => convex.query(api.staff.listAccounts, {}),
    ]),
  component: RouteComponent,
})

type Shift = {
  _id: Id<"shifts">
  staffId: Id<"staffAccounts">
  staffName: string
  station: string
  status: string
  shiftDate?: string
  startTime?: string
  endTime?: string
  startedAt?: number
  endedAt?: number
  openingFloatCents?: number
  closingCountedCents?: number
  expectedCashCents?: number
  varianceCents?: number
  notes?: string
  _creationTime: number
}

type StaffAccount = {
  _id: Id<"staffAccounts">
  username: string
  displayName: string
  role: string
  status: string
}

const STATUS_STYLE: Record<string, string> = {
  scheduled: "border-sky-500/40 bg-sky-500/10 text-sky-700",
  open: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700",
  closed: "border-zinc-500/40 bg-zinc-500/10 text-zinc-600",
  cancelled: "border-rose-500/40 bg-rose-500/10 text-rose-700",
}

const DAY_MS = 86_400_000

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

function nextDays(count: number): { iso: string; label: string; dow: string }[] {
  const out: { iso: string; label: string; dow: string }[] = []
  const now = new Date()
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getTime() + i * DAY_MS)
    out.push({
      iso: toISODate(d),
      label: d.toLocaleDateString(undefined, { day: "numeric", month: "short" }),
      dow: d.toLocaleDateString(undefined, { weekday: "short" }),
    })
  }
  return out
}

function duration(start?: number, end?: number): string {
  if (start === undefined) return "—"
  const ms = (end ?? Date.now()) - start
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  return `${h}h ${String(m).padStart(2, "0")}m`
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)
  const shifts = useQuery(
    api.shifts.listShifts,
    canManage ? { limit: 1000 } : "skip",
  ) as Shift[] | undefined
  const staff = useQuery(
    api.staff.listAccounts,
    canManage ? {} : "skip",
  ) as StaffAccount[] | undefined

  const [statusFilter, setStatusFilter] = React.useState("all")
  const [stationFilter, setStationFilter] = React.useState("all")
  const [assignOpen, setAssignOpen] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  // Create-shift form state
  const days = React.useMemo(() => nextDays(14), [])
  const [selectedDates, setSelectedDates] = React.useState<Set<string>>(
    () => new Set([toISODate(new Date())]),
  )
  const [startTime, setStartTime] = React.useState("")
  const [endTime, setEndTime] = React.useState("")
  const [float, setFloat] = React.useState("")
  const [notes, setNotes] = React.useState("")
  const [selectedStaff, setSelectedStaff] = React.useState<Set<string>>(new Set())

  const createAssignment = useMutation(api.shifts.createShiftAssignment)
  const cancelShift = useMutation(api.shifts.cancelShift)

  const canSeeAll = ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile?.role ?? "")

  const rosterable = React.useMemo(
    () =>
      (staff ?? []).filter(
        (s) =>
          s.status !== "disabled" &&
          ["waiter", "counter", "supervisor", "manager", "accountant"].includes(s.role),
      ),
    [staff],
  )

  const filtered = (shifts ?? []).filter(
    (s) =>
      (statusFilter === "all" || s.status === statusFilter) &&
      (stationFilter === "all" || s.station === stationFilter),
  )

  const toggleDate = (iso: string) => {
    setSelectedDates((prev) => {
      const next = new Set(prev)
      if (next.has(iso)) next.delete(iso)
      else next.add(iso)
      return next
    })
  }

  const selectRange = (from: number, to: number) => {
    setSelectedDates(new Set(days.slice(from, to).map((d) => d.iso)))
  }

  const toggleStaff = (id: string) => {
    setSelectedStaff((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const submit = async () => {
    setError(null)
    setPending(true)
    try {
      if (selectedStaff.size === 0) {
        setError("Select at least one staff member")
        return
      }
      if (selectedDates.size === 0) {
        setError("Select at least one date")
        return
      }
      const floatCents =
        float.trim() === "" ? undefined : Math.round(Number(float) * 100)
      if (floatCents !== undefined && (!Number.isFinite(floatCents) || floatCents < 0)) {
        setError("Enter a valid opening float")
        return
      }
      const result = await createAssignment({
        staffIds: [...selectedStaff] as Id<"staffAccounts">[],
        dates: [...selectedDates].sort(),
        startTime: startTime || undefined,
        endTime: endTime || undefined,
        openingFloatCents: floatCents,
        notes: notes.trim() || undefined,
      })
      toast.success(
        `${result.created} shift${result.created === 1 ? "" : "s"} scheduled` +
          (result.skipped.length > 0
            ? ` — skipped ${result.skipped.join(", ")} (already rostered)`
            : ""),
      )
      setAssignOpen(false)
      setNotes("")
      setFloat("")
      setStartTime("")
      setEndTime("")
      setSelectedStaff(new Set())
      setSelectedDates(new Set([toISODate(new Date())]))
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const cancel = async (shiftId: Id<"shifts">) => {
    try {
      await cancelShift({ shiftId })
      toast.success("Shift cancelled")
    } catch (cause) {
      toast.error(errorText(cause))
    }
  }

  const columns = React.useMemo<EntityColumnDef<Shift>[]>(
    () => [
      {
        accessorKey: "shiftDate",
        header: "Date",
        cell: ({ row }) =>
          row.original.shiftDate ?? (
            <span className="text-muted-foreground">
              {new Date(row.original._creationTime).toLocaleDateString()}
            </span>
          ),
      },
      {
        id: "time",
        header: "Shift time",
        cell: ({ row }) =>
          row.original.startTime || row.original.endTime ? (
            <span className="font-mono text-xs">
              {row.original.startTime ?? "—"}–{row.original.endTime ?? "—"}
            </span>
          ) : (
            "—"
          ),
      },
      { accessorKey: "staffName", header: "Staff" },
      {
        accessorKey: "station",
        header: "Station",
        cell: ({ row }) => (
          <Badge variant="secondary" className="uppercase">
            {row.original.station}
          </Badge>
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
              STATUS_STYLE[row.original.status],
            )}
          >
            {row.original.status}
          </Badge>
        ),
      },
      {
        accessorKey: "startedAt",
        header: "Started",
        cell: ({ row }) =>
          row.original.startedAt !== undefined
            ? formatDateTime(row.original.startedAt)
            : row.original.status === "scheduled"
              ? "Not started"
              : "—",
      },
      {
        accessorKey: "endedAt",
        header: "Ended",
        cell: ({ row }) =>
          row.original.endedAt !== undefined
            ? formatDateTime(row.original.endedAt)
            : "—",
      },
      {
        id: "duration",
        header: "Duration",
        cell: ({ row }) => duration(row.original.startedAt, row.original.endedAt),
      },
      {
        accessorKey: "openingFloatCents",
        header: "Float",
        cell: ({ row }) => formatCents(row.original.openingFloatCents),
      },
      {
        accessorKey: "expectedCashCents",
        header: "Expected cash",
        cell: ({ row }) => formatCents(row.original.expectedCashCents),
      },
      {
        accessorKey: "closingCountedCents",
        header: "Counted",
        cell: ({ row }) => formatCents(row.original.closingCountedCents),
      },
      {
        accessorKey: "varianceCents",
        header: "Variance",
        cell: ({ row }) => {
          const v = row.original.varianceCents
          if (v === undefined) return "—"
          return (
            <Badge variant={v === 0 ? "secondary" : v > 0 ? "default" : "destructive"}>
              {v > 0 ? `+${formatCents(v)}` : formatCents(v)}
            </Badge>
          )
        },
      },
      {
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.status === "scheduled" ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700"
              onClick={() => void cancel(row.original._id)}
            >
              <IconX className="size-3.5" /> Cancel
            </Button>
          ) : null,
      },
    ],
    [cancel],
  )

  if (profile === undefined || shifts === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null) {
    return <p className="p-6 text-muted-foreground">Sign in required.</p>
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Roster staff onto shifts — each person starts and ends their own
          shift from their POS for attendance tracking.
        </p>
        {canManage ? (
          <Button
            size="sm"
            onClick={() => {
              setError(null)
              setAssignOpen(true)
            }}
          >
            <IconCalendarPlus /> Create shift
          </Button>
        ) : null}
      </div>

      {canSeeAll ? (
        <EntityTable
          data={filtered}
          columns={columns}
          getRowId={(s) => s._id}
          selectable
          pageSize={15}
          filters={[
            {
              id: "status",
              label: "Status",
              value: statusFilter,
              onChange: setStatusFilter,
              options: [
                { value: "all", label: "All" },
                { value: "scheduled", label: "Scheduled" },
                { value: "open", label: "Open" },
                { value: "closed", label: "Closed" },
                { value: "cancelled", label: "Cancelled" },
              ],
            },
            {
              id: "station",
              label: "Station",
              value: stationFilter,
              onChange: setStationFilter,
              options: [
                { value: "all", label: "All" },
                { value: "waiter", label: "Waiter" },
                { value: "counter", label: "Counter" },
                { value: "supervisor", label: "Supervisor" },
                { value: "manager", label: "Manager" },
                { value: "accountant", label: "Accountant" },
                
              ],
            },
          ]}
          defaultHiddenColumns={[
            "time",
            "expectedCashCents",
            "closingCountedCents",
            "duration",
          ]}
          emptyMessage="No shifts yet."
        />
      ) : null}

      <Dialog open={assignOpen} onOpenChange={setAssignOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Create shift</DialogTitle>
            <DialogDescription>
              Pick the days and shift time, then assign staff. Each person gets
              a scheduled shift per day and starts it themselves from their
              POS — start/end times are recorded for attendance.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex max-h-[75vh] flex-col gap-4 overflow-y-auto pr-1"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            {/* Dates */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <Label>Days ({selectedDates.size} selected)</Label>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => selectRange(0, 1)}
                  >
                    Today
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => selectRange(0, 7)}
                  >
                    This week
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => selectRange(7, 14)}
                  >
                    Next week
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {days.map((d, i) => {
                  const selected = selectedDates.has(d.iso)
                  return (
                    <button
                      key={d.iso}
                      type="button"
                      onClick={() => toggleDate(d.iso)}
                      className={cn(
                        "flex cursor-pointer flex-col items-center rounded-lg border px-2 py-1.5 text-xs transition-colors",
                        selected
                          ? "border-foreground bg-foreground text-background"
                          : "border-border bg-card hover:border-foreground/40",
                      )}
                    >
                      <span className={cn("text-[10px] font-bold uppercase", selected ? "text-background/70" : "text-muted-foreground")}>
                        {i === 0 ? "Today · " : ""}
                        {d.dow}
                      </span>
                      <span className="font-black">{d.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Times */}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="shift-start">Start time</Label>
                <Input
                  id="shift-start"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  disabled={pending}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="shift-end">End time</Label>
                <Input
                  id="shift-end"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  disabled={pending}
                />
              </div>
            </div>

            {/* Staff */}
            <div className="flex flex-col gap-1.5">
              <Label>Assign staff ({selectedStaff.size} selected)</Label>
              <div className="grid max-h-44 grid-cols-1 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
                {rosterable.map((s) => (
                  <label
                    key={s._id}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted",
                      selectedStaff.has(s._id) && "bg-muted",
                    )}
                  >
                    <Checkbox
                      checked={selectedStaff.has(s._id)}
                      onCheckedChange={() => toggleStaff(s._id)}
                      disabled={pending}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {s.displayName}
                    </span>
                    <Badge variant="outline" className="text-[9px] font-black uppercase">
                      {s.role}
                    </Badge>
                  </label>
                ))}
                {rosterable.length === 0 ? (
                  <p className="col-span-full p-2 text-xs text-muted-foreground">
                    No active staff accounts.
                  </p>
                ) : null}
              </div>
            </div>

            {/* Float + notes */}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="shift-float">Opening float (KES)</Label>
                <Input
                  id="shift-float"
                  inputMode="decimal"
                  value={float}
                  onChange={(e) => setFloat(e.target.value)}
                  placeholder="0.00"
                  disabled={pending}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="shift-notes">Notes</Label>
                <Input
                  id="shift-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional"
                  disabled={pending}
                />
              </div>
            </div>

            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAssignOpen(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending
                  ? "Scheduling…"
                  : `Schedule ${selectedStaff.size * selectedDates.size} shift${selectedStaff.size * selectedDates.size === 1 ? "" : "s"}`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
