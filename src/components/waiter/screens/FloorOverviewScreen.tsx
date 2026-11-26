import * as React from "react"
import {
  IconArmchair,
  IconClock,
  IconFlame,
  IconSearch,
  IconUser,
} from "@tabler/icons-react"
import type { PosTable } from "#/components/pos/posShared"
import { TableCard } from "../components/TableCard"
import { Input } from "@/components/ui/input"
import { cn } from "#/lib/utils"

interface FloorOverviewScreenProps {
  tables: PosTable[]
  onOpenOrder: (orderId: string) => void
  onNewOrder: (tableId?: string) => void
}

export function FloorOverviewScreen({
  tables,
  onOpenOrder,
  onNewOrder,
}: FloorOverviewScreenProps) {
  const [search, setSearch] = React.useState("")
  const [selectedSection, setSelectedSection] = React.useState<string>("all")
  const [statusFilter, setStatusFilter] = React.useState<string>("all")

  // Extract sections with counts
  const sectionStats = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const t of tables) {
      map.set(t.section, (map.get(t.section) ?? 0) + 1)
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b))
  }, [tables])

  // Status metrics
  const metrics = React.useMemo(() => {
    let empty = 0
    let occupied = 0
    let attention = 0
    let served = 0
    let reserved = 0
    for (const t of tables) {
      if (t.status === "empty") empty++
      else if (t.status === "occupied") occupied++
      else if (t.status === "attention") attention++
      else if (t.status === "served") served++
      else reserved++
    }
    return { empty, occupied, attention, served, reserved, total: tables.length }
  }, [tables])

  // Filter tables
  const filteredTables = React.useMemo(() => {
    const q = search.trim().toLowerCase()
    return tables.filter((t) => {
      const matchSearch =
        q === "" ||
        t.tableNumber.toLowerCase().includes(q) ||
        (t.name ?? "").toLowerCase().includes(q) ||
        (t.customerName ?? "").toLowerCase().includes(q) ||
        t.section.toLowerCase().includes(q)

      const matchSection =
        selectedSection === "all" || t.section === selectedSection

      const matchStatus =
        statusFilter === "all" || t.status === statusFilter

      return matchSearch && matchSection && matchStatus
    })
  }, [tables, search, selectedSection, statusFilter])

  // Group by sections for display
  const groupedSections = React.useMemo(() => {
    const map = new Map<string, PosTable[]>()
    for (const t of filteredTables) {
      const list = map.get(t.section) ?? []
      list.push(t)
      map.set(t.section, list)
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b))
  }, [filteredTables])

  const handleTableSelect = (table: PosTable) => {
    if (table.currentOrderId) {
      onOpenOrder(table.currentOrderId)
    } else {
      onNewOrder(table._id)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3.5">
      {/* Top Stat Boxes - Modern POS Touch Tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "empty" ? "all" : "empty")}
          className={cn(
            "flex items-center gap-3 rounded-2xl border-2 p-3 text-left transition-all cursor-pointer active:scale-95 shadow-xs",
            statusFilter === "empty"
              ? "border-emerald-500 bg-emerald-500/20 text-emerald-950 dark:text-emerald-100 ring-2 ring-emerald-500/30"
              : "border-emerald-500/30 bg-emerald-500/10 hover:border-emerald-500/60",
          )}
        >
          <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-500 text-white font-black shadow-sm">
            <IconArmchair className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-black tabular-nums text-foreground">
              {metrics.empty}
            </div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Available Free
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "occupied" ? "all" : "occupied")}
          className={cn(
            "flex items-center gap-3 rounded-2xl border-2 p-3 text-left transition-all cursor-pointer active:scale-95 shadow-xs",
            statusFilter === "occupied"
              ? "border-blue-500 bg-blue-500/20 text-blue-950 dark:text-blue-100 ring-2 ring-blue-500/30"
              : "border-blue-500/30 bg-blue-500/10 hover:border-blue-500/60",
          )}
        >
          <div className="flex size-10 items-center justify-center rounded-xl bg-blue-500 text-white font-black shadow-sm">
            <IconUser className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-black tabular-nums text-foreground">
              {metrics.occupied}
            </div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-400">
              Occupied Tables
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "attention" ? "all" : "attention")}
          className={cn(
            "flex items-center gap-3 rounded-2xl border-2 p-3 text-left transition-all cursor-pointer active:scale-95 shadow-xs",
            statusFilter === "attention"
              ? "border-rose-500 bg-rose-500/20 text-rose-950 dark:text-rose-100 ring-2 ring-rose-500/30"
              : "border-rose-500/30 bg-rose-500/10 hover:border-rose-500/60",
          )}
        >
          <div className="flex size-10 items-center justify-center rounded-xl bg-rose-500 text-white font-black shadow-sm">
            <IconFlame className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-black tabular-nums text-foreground">
              {metrics.attention}
            </div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-400">
              Needs Attention
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "served" ? "all" : "served")}
          className={cn(
            "flex items-center gap-3 rounded-2xl border-2 p-3 text-left transition-all cursor-pointer active:scale-95 shadow-xs",
            statusFilter === "served"
              ? "border-amber-500 bg-amber-500/20 text-amber-950 dark:text-amber-100 ring-2 ring-amber-500/30"
              : "border-amber-500/30 bg-amber-500/10 hover:border-amber-500/60",
          )}
        >
          <div className="flex size-10 items-center justify-center rounded-xl bg-amber-500 text-white font-black shadow-sm">
            <IconClock className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xl font-black tabular-nums text-foreground">
              {metrics.served}
            </div>
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-700 dark:text-amber-400">
              Served / Bill Ready
            </div>
          </div>
        </button>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border bg-card p-3 shadow-2xs">
        <div className="relative w-full sm:w-72">
          <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search table #, customer, section..."
            className="pl-9 rounded-xl font-semibold text-xs"
          />
        </div>

        {/* Section Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-1 sm:pb-0">
          <button
            type="button"
            onClick={() => setSelectedSection("all")}
            className={cn(
              "rounded-xl px-3 py-1.5 text-xs font-black transition-all cursor-pointer whitespace-nowrap",
              selectedSection === "all"
                ? "bg-secondary text-secondary-foreground shadow-2xs"
                : "bg-muted/60 text-muted-foreground hover:text-foreground",
            )}
          >
            All Sections ({tables.length})
          </button>
          {sectionStats.map(([sec, count]) => (
            <button
              key={sec}
              type="button"
              onClick={() => setSelectedSection(sec)}
              className={cn(
                "rounded-xl px-3 py-1.5 text-xs font-black transition-all cursor-pointer whitespace-nowrap",
                selectedSection === sec
                  ? "bg-secondary text-secondary-foreground shadow-2xs"
                  : "bg-muted/60 text-muted-foreground hover:text-foreground",
              )}
            >
              {sec} ({count})
            </button>
          ))}
        </div>
      </div>

      {/* Main Floor Grid: Grouped by section */}
      <div className="min-h-0 flex-1 overflow-y-auto space-y-6 pr-1">
        {groupedSections.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center rounded-2xl border border-dashed bg-card/50">
            <IconArmchair className="size-12 text-muted-foreground/40 mb-3" />
            <p className="text-base font-black text-foreground">No tables found</p>
            <p className="text-xs text-muted-foreground mt-1 max-w-xs">
              No tables match your current filter. Try resetting search or create a new table.
            </p>
          </div>
        ) : (
          groupedSections.map(([sectionName, sectionTables]) => (
            <div key={sectionName} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h3 className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-muted-foreground">
                  <IconArmchair className="size-4 text-primary" />
                  <span>{sectionName}</span>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-bold">
                    {sectionTables.length} tables
                  </span>
                </h3>
              </div>

              {/* Clickable Tables Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                {sectionTables.map((table) => (
                  <TableCard
                    key={table._id}
                    table={table}
                    onSelect={handleTableSelect}
                    onNewOrder={() => onNewOrder(table._id)}
                  />
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
