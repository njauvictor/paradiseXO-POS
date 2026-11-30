import { useQuery } from "convex/react"
import {
  IconArmchair,
  IconCash,
  IconClock,
  IconClipboardList,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import { formatCents, formatDateTime } from "#/lib/format"
import type { PosShift } from "#/components/pos/posShared"
import { useSessionToken } from "#/components/pos/posShared"
import { PosScreen } from "#/components/PosScreen"
import { ShiftBar } from "#/components/pos/ShiftBar"
import { ShiftRegister } from "#/components/pos/ShiftRegister"
import { Badge } from "@/components/ui/badge"
import { cn } from "#/lib/utils"

// Station shift page (/waiter/shift, /counter/shift) — the operator's own
// shift status plus their full attendance history with cash reconciliation.
export function MyShiftScreen({ station }: { station: "waiter" | "counter" }) {
  const sessionToken = useSessionToken()

  const shift = useQuery(
    api.shifts.myShift,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosShift | null | undefined

  const history = useQuery(
    api.shifts.myShifts,
    sessionToken !== undefined ? { sessionToken, limit: 100 } : "skip",
  ) as PosShift[] | undefined

  return (
    <PosScreen
      title={station === "counter" ? "Counter Shift" : "Waiter Shift"}
      role={station}
    >
      <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-4 overflow-y-auto">
        {/* Header row: title + shift controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <IconClock className="size-5 text-primary" />
            <div>
              <p className="text-base font-black text-foreground">
                Shift &amp; attendance
              </p>
              <p className="text-xs text-muted-foreground">
                Your current shift and past attendance records.
              </p>
            </div>
          </div>
          <ShiftBar sessionToken={sessionToken} />
        </div>

        {/* Current shift card */}
        {shift === undefined ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : shift === null ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed bg-card/50 p-10 text-center">
            <IconArmchair className="size-10 text-muted-foreground/30" />
            <p className="text-sm font-black text-foreground">
              No open shift
            </p>
            <p className="max-w-xs text-xs text-muted-foreground">
              Start a shift above to open your station — every shift is
              recorded with its cash reconciliation.
            </p>
          </div>
        ) : shift.status === "scheduled" ? (
          <div className="rounded-2xl border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600">
                  <IconClock className="size-5" />
                </div>
                <div>
                  <p className="text-base font-black text-foreground">
                    Shift scheduled
                  </p>
                  <p className="text-xs font-semibold text-muted-foreground">
                    {shift.station.toUpperCase()}
                    {shift.shiftDate ? ` · rostered for ${shift.shiftDate}` : ""}
                    {shift.startTime || shift.endTime
                      ? ` · ${shift.startTime ?? "—"}–${shift.endTime ?? "—"}`
                      : ""}
                  </p>
                </div>
              </div>
              <Badge className="border-sky-500/40 bg-sky-500/10 text-sky-700">
                Scheduled
              </Badge>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Your manager rostered you for this shift. Tap{" "}
              <span className="font-bold">Start scheduled shift</span> above
              when you arrive — your start and end times will be recorded.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600">
                  <IconCash className="size-5" />
                </div>
                <div>
                  <p className="text-base font-black text-foreground">
                    Shift open
                  </p>
                  <p className="text-xs font-semibold text-muted-foreground">
                    {shift.station.toUpperCase()} · started{" "}
                    {formatDateTime(shift.startedAt ?? shift._creationTime)}
                  </p>
                </div>
              </div>
              <Badge className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700">
                Active
              </Badge>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Opening float" value={formatCents(shift.openingFloatCents ?? 0)} />
              <Stat label="Expected cash" value={shift.expectedCashCents !== undefined ? formatCents(shift.expectedCashCents) : "—"} />
              <Stat label="Counted" value={shift.closingCountedCents !== undefined ? formatCents(shift.closingCountedCents) : "—"} />
              <Stat
                label="Variance"
                value={shift.varianceCents !== undefined ? formatCents(shift.varianceCents) : "—"}
                tone={
                  shift.varianceCents === undefined
                    ? "muted"
                    : shift.varianceCents === 0
                      ? "good"
                      : "warn"
                }
              />
            </div>
          </div>
        )}

        {/* Live shift register — everything recorded on this shift */}
        {shift?.status === "open" ? (
          <ShiftRegister sessionToken={sessionToken} shiftId={shift._id} />
        ) : null}

        {/* Attendance history */}
        <div className="rounded-2xl border bg-card shadow-sm">
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <IconClipboardList className="size-4 text-primary" />
            <h3 className="text-sm font-black text-foreground">
              Attendance history
            </h3>
            <span className="text-xs font-bold text-muted-foreground">
              {history?.length ?? 0} shift{(history?.length ?? 0) === 1 ? "" : "s"}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-[11px] font-black uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2.5">Started</th>
                  <th className="px-4 py-2.5">Ended</th>
                  <th className="px-4 py-2.5">Station</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Float</th>
                  <th className="px-4 py-2.5 text-right">Expected</th>
                  <th className="px-4 py-2.5 text-right">Counted</th>
                  <th className="px-4 py-2.5 text-right">Variance</th>
                </tr>
              </thead>
              <tbody>
                {(history ?? []).map((s) => (
                  <tr
                    key={s._id}
                    className="border-b last:border-0 hover:bg-muted/40"
                  >
                    <td className="px-4 py-2.5 font-semibold">
                      {s.startedAt !== undefined
                        ? formatDateTime(s.startedAt)
                        : s.status === "scheduled"
                          ? `Rostered ${s.shiftDate ?? ""}`
                          : formatDateTime(s._creationTime)}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {s.endedAt !== undefined ? formatDateTime(s.endedAt) : "—"}
                    </td>
                    <td className="px-4 py-2.5 uppercase text-muted-foreground">
                      {s.station}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[10px] font-black uppercase",
                          s.status === "open"
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700"
                            : s.status === "scheduled"
                              ? "border-sky-500/40 bg-sky-500/10 text-sky-700"
                              : "border-zinc-400/40 bg-zinc-400/10 text-zinc-600",
                        )}
                      >
                        {s.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      {formatCents(s.openingFloatCents ?? 0)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                      {s.expectedCashCents !== undefined
                        ? formatCents(s.expectedCashCents)
                        : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                      {s.closingCountedCents !== undefined
                        ? formatCents(s.closingCountedCents)
                        : "—"}
                    </td>
                    <td
                      className={cn(
                        "px-4 py-2.5 text-right font-bold tabular-nums",
                        s.varianceCents === undefined
                          ? "text-muted-foreground"
                          : s.varianceCents === 0
                            ? "text-emerald-600"
                            : "text-amber-600",
                      )}
                    >
                      {s.varianceCents !== undefined
                        ? formatCents(s.varianceCents)
                        : "—"}
                    </td>
                  </tr>
                ))}
                {history !== undefined && history.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-8 text-center text-sm text-muted-foreground"
                    >
                      No shifts yet — start your first shift to see it here.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </PosScreen>
  )
}

function Stat({
  label,
  value,
  tone = "muted",
}: {
  label: string
  value: string
  tone?: "muted" | "good" | "warn"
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
            ? "text-emerald-600"
            : tone === "warn"
              ? "text-amber-600"
              : "text-foreground",
        )}
      >
        {value}
      </p>
    </div>
  )
}
