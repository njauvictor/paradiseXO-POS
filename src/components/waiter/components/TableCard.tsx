import { IconArmchair, IconPlus, IconReceipt, IconUser } from "@tabler/icons-react"
import type { PosTable } from "#/components/pos/posShared"
import { TABLE_COLOR_CONFIG } from "../waiterTypes"
import { formatCents } from "#/lib/format"
import { cn } from "#/lib/utils"

interface TableCardProps {
  table: PosTable
  onSelect: (table: PosTable) => void
  onNewOrder: (table: PosTable) => void
}

export function TableCard({ table, onSelect, onNewOrder }: TableCardProps) {
  const config = TABLE_COLOR_CONFIG[table.status]
  const hasOrder = table.currentOrderId !== undefined

  const handleClick = () => {
    if (hasOrder) {
      onSelect(table)
    } else {
      onNewOrder(table)
    }
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn(
        "group relative flex min-h-[148px] w-full cursor-pointer flex-col justify-between overflow-hidden rounded-2xl border-2 p-3.5 text-left transition-all duration-150 hover:-translate-y-0.5 hover:shadow-lg active:scale-[0.98]",
        config.cardClass,
        config.borderHoverClass,
      )}
    >
      {/* Top Header: Table number & Status Indicator */}
      <div className="flex items-start justify-between gap-1.5">
        <div className="flex flex-col">
          <div className="flex items-center gap-1.5">
            <span className="text-2xl font-black tracking-tight leading-none">
              {table.tableNumber}
            </span>
            {table.name ? (
              <span className="max-w-[80px] truncate text-xs font-semibold opacity-75">
                ({table.name})
              </span>
            ) : null}
          </div>
          <span className="mt-0.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground/90">
            {table.section}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider",
              config.badgeClass,
            )}
          >
            <span className={cn("size-1.5 rounded-full", config.indicatorClass)} />
            {config.label}
          </span>
        </div>
      </div>

      {/* Middle Body: Customer Name / Notes */}
      <div className="my-1.5 min-h-[28px] flex flex-col justify-center">
        {table.customerName ? (
          <div className="flex items-center gap-1 text-xs font-bold truncate">
            <IconUser className="size-3.5 shrink-0 opacity-70" />
            <span className="truncate">{table.customerName}</span>
          </div>
        ) : hasOrder ? (
          <div className="flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
            <IconReceipt className="size-3.5 shrink-0 opacity-60" />
            <span>Order #{table.orderNumber ?? "..."}</span>
          </div>
        ) : (
          <span className="text-xs font-medium text-muted-foreground/80 italic">
            Tap to seat &amp; order
          </span>
        )}

        {table.customerNote ? (
          <p className="line-clamp-1 text-[10px] text-muted-foreground/80 mt-0.5">
            "{table.customerNote}"
          </p>
        ) : null}
      </div>

      {/* Bottom Footer: Price or CTA */}
      <div className="flex items-center justify-between border-t border-border/40 pt-2 mt-auto">
        {hasOrder && table.orderTotalCents !== undefined ? (
          <div className="flex w-full items-center justify-between">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground">
              Total
            </span>
            <span className="text-sm font-black tabular-nums">
              {formatCents(table.orderTotalCents)}
            </span>
          </div>
        ) : (
          <div className="flex w-full items-center justify-between text-xs font-bold text-primary">
            <span className="flex items-center gap-1 text-[11px]">
              <IconPlus className="size-3.5" /> Start Order
            </span>
            <IconArmchair className="size-4 opacity-50 transition-transform group-hover:scale-110" />
          </div>
        )}
      </div>
    </button>
  )
}
