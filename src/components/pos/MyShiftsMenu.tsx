import { useQuery } from "convex/react"
import { Link } from "@tanstack/react-router"
import { History } from "lucide-react"

import { api } from "../../../convex/_generated/api"
import { formatCents, formatDateTime } from "#/lib/format"
import type { PosShift } from "#/components/pos/posShared"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "#/lib/utils"

// Clock dropdown next to the operator name — shows the staff member's own
// shift records (attendance): when they started/ended, float, expected
// cash and variance.
export function MyShiftsMenu({
  sessionToken,
  shiftPath,
}: {
  sessionToken?: string
  shiftPath: string
}) {
  const shifts = useQuery(
    api.shifts.myShifts,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosShift[] | undefined

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title="My shifts"
          className="flex size-8 cursor-pointer items-center justify-center rounded-full border border-zinc-800 bg-zinc-800/70 text-zinc-400 transition-colors hover:bg-zinc-700 hover:text-zinc-100"
        >
          <History className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-80 border-zinc-800 bg-zinc-900 text-zinc-100"
      >
        <DropdownMenuLabel className="text-xs font-black uppercase tracking-wider text-zinc-400">
          My shifts
        </DropdownMenuLabel>
        <DropdownMenuSeparator className="bg-zinc-800" />
        <div className="max-h-80 overflow-y-auto">
          {shifts === undefined ? (
            <p className="px-3 py-4 text-center text-xs text-zinc-500">
              Loading…
            </p>
          ) : shifts.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-zinc-500">
              No shifts recorded yet
            </p>
          ) : (
            <ul className="flex flex-col gap-1 p-1">
              {shifts.map((s) => (
                <li
                  key={s._id}
                  className="rounded-lg border border-zinc-800/80 bg-zinc-800/40 px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-zinc-200">
                      {formatDateTime(s._creationTime)}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-black uppercase",
                        s.status === "open"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-zinc-700/60 text-zinc-400",
                      )}
                    >
                      {s.status}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-400">
                    <span className="font-semibold uppercase text-zinc-500">
                      {s.station}
                    </span>
                    {s.openingFloatCents !== undefined ? (
                      <span>float {formatCents(s.openingFloatCents)}</span>
                    ) : null}
                    {s.expectedCashCents !== undefined ? (
                      <span>
                        expected {formatCents(s.expectedCashCents)}
                      </span>
                    ) : null}
                    {s.varianceCents !== undefined ? (
                      <span
                        className={cn(
                          "font-bold",
                          s.varianceCents === 0
                            ? "text-emerald-400"
                            : "text-amber-400",
                        )}
                      >
                        variance {formatCents(s.varianceCents)}
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <DropdownMenuSeparator className="bg-zinc-800" />
        <DropdownMenuItem
          asChild
          className="cursor-pointer justify-center text-xs font-bold text-primary focus:bg-zinc-800 focus:text-primary"
        >
          <Link to={shiftPath}>Open my shift page →</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
