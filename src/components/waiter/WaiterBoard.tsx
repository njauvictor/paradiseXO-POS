import * as React from "react"
import { useQuery } from "convex/react"
import { IconPlus, IconSearch, IconArmchair } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { formatCents, formatDateTime } from "#/lib/format"
import type { PosOrder, PosTable } from "#/components/pos/posShared"
import { TABLE_STATUS_STYLE } from "#/components/pos/posShared"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "#/lib/utils"

const ORDER_STATUS_STYLE: Record<string, string> = {
  open: "border-amber-500/50 bg-amber-500/15 text-amber-700",
  sent: "border-sky-500/50 bg-sky-500/15 text-sky-700",
  dispatched: "border-primary/50 bg-primary/15 text-primary",
  closed: "border-emerald-500/50 bg-emerald-500/15 text-emerald-700",
  cancelled: "border-destructive/50 bg-destructive/15 text-destructive",
}

// Overview: floor table cards grouped by section + searchable order list.
export function WaiterBoard({
  sessionToken,
  onOpenOrder,
  onNewOrder,
}: {
  sessionToken?: string
  onOpenOrder: (orderId: Id<"orders">) => void
  onNewOrder: (tableId?: Id<"tables">) => void
}) {
  const tables = useQuery(
    api.tables.listTables,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosTable[] | undefined
  const orders = useQuery(
    api.orders.myOrders,
    sessionToken !== undefined ? { sessionToken } : "skip",
  ) as PosOrder[] | undefined

  const [search, setSearch] = React.useState("")

  const q = search.trim().toLowerCase()
  const matches = (o: PosOrder) =>
    q === "" ||
    o.orderNumber.toLowerCase().includes(q) ||
    (o.tableNumber ?? "").toLowerCase().includes(q) ||
    (o.section ?? "").toLowerCase().includes(q) ||
    (o.customerName ?? "").toLowerCase().includes(q) ||
    o.waiterName.toLowerCase().includes(q)

  const filteredOrders = (orders ?? []).filter(matches)

  const sections = React.useMemo(() => {
    const map = new Map<string, PosTable[]>()
    for (const t of tables ?? []) {
      const list = map.get(t.section) ?? []
      list.push(t)
      map.set(t.section, list)
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [tables])

  const openTableOrder = (t: PosTable) => {
    if (t.currentOrderId !== undefined) {
      onOpenOrder(t.currentOrderId)
    } else {
      onNewOrder(t._id)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-80">
          <IconSearch className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search table, section, customer, order #…"
            className="pl-9"
          />
        </div>
        <Button className="ml-auto" onClick={() => onNewOrder()}>
          <IconPlus /> New order
        </Button>
      </div>

      {/* Floor plan */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
        {sections.length === 0 ? (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            No tables yet — ask an admin to set up the floor plan.
          </p>
        ) : (
          sections.map(([section, list]) => (
            <div key={section}>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-muted-foreground">
                <IconArmchair className="size-4" /> {section}
              </h3>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8">
                {list.map((t) => {
                  const style = TABLE_STATUS_STYLE[t.status]
                  return (
                    <button
                      key={t._id}
                      type="button"
                      onClick={() => openTableOrder(t)}
                      className={cn(
                        "flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 p-3 text-center transition-transform hover:scale-[1.03] active:scale-[0.98]",
                        style.className,
                      )}
                    >
                      <span className="text-xl font-extrabold">
                        {t.tableNumber}
                      </span>
                      {t.name ? (
                        <span className="text-[11px] opacity-80">{t.name}</span>
                      ) : null}
                      <span className="text-[11px] font-semibold uppercase tracking-wide">
                        {style.label}
                      </span>
                      {t.customerName ? (
                        <span className="max-w-full truncate text-[11px] opacity-90">
                          {t.customerName}
                        </span>
                      ) : null}
                      {t.orderTotalCents !== undefined ? (
                        <span className="text-[11px] font-bold tabular-nums">
                          {formatCents(t.orderTotalCents)}
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* My orders */}
      <div className="max-h-64 shrink-0 overflow-y-auto rounded-xl border bg-card">
        <div className="border-b px-4 py-2.5">
          <h3 className="text-sm font-bold uppercase tracking-wide text-muted-foreground">
            My orders
          </h3>
        </div>
        {filteredOrders.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            {q === "" ? "No orders yet." : "No orders match your search."}
          </p>
        ) : (
          <ul className="divide-y">
            {filteredOrders.map((o) => (
              <li key={o._id}>
                <button
                  type="button"
                  onClick={() => onOpenOrder(o._id)}
                  className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {o.orderNumber}
                      {o.tableNumber ? ` · Table ${o.tableNumber}` : ""}
                      {o.section ? ` · ${o.section}` : ""}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {o.customerName ?? o.type.replace("_", " ")}
                      {" · "}
                      {formatDateTime(o._creationTime)}
                    </p>
                  </div>
                  <Badge
                    variant="outline"
                    className={ORDER_STATUS_STYLE[o.status]}
                  >
                    {o.status}
                  </Badge>
                  <span className="text-sm font-bold tabular-nums">
                    {formatCents(o.totalCents)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
