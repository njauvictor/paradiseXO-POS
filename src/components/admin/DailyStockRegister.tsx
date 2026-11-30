import * as React from "react"
import { useQuery } from "convex/react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { IconAlertTriangle, IconPackages, IconReportMoney, IconScale } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import { formatCents, formatDateTime } from "#/lib/format"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

type RegRow = {
  productId: Id<"products">
  productName: string
  categoryName: string
  costCents?: number
  openingQty: number
  purchasedQty: number
  soldQty: number
  wasteQty: number
  returnedQty: number
  adjustedQty: number
  countCorrectionQty: number
  expectedQty: number
  systemQty: number
  physicalQty?: number
  physicalAt?: number
  varianceSystem?: number
  varianceExpected?: number
  stockValueCents?: number
}

type Register = {
  startMs: number
  endMs: number
  rows: RegRow[]
  totals: {
    openingQty: number
    purchasedQty: number
    soldQty: number
    wasteQty: number
    returnedQty: number
    adjustedQty: number
    expectedQty: number
    systemQty: number
    physicalQty: number
    physicalCounted: number
    varianceUnits: number
    stockValueCents: number
  }
  sales: { count: number; revenueCents: number }
  payments: {
    completedCount: number
    completedCents: number
    pendingCount: number
    pendingCents: number
    cashCents: number
    cardCents: number
    mobileCents: number
    otherCents: number
    tipsCents: number
  }
  counts: number
}

const METHOD_COLOR: Record<string, string> = {
  cash: "#10b981",
  card: "#0ea5e9",
  mobile: "#8b5cf6",
  other: "#71717a",
}

function qty(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

function todayKey(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const dd = String(d.getDate()).padStart(2, "0")
  return `${d.getFullYear()}-${mm}-${dd}`
}

function dayBounds(key: string): { startMs: number; endMs: number } {
  const [y, m, d] = key.split("-").map(Number)
  return {
    startMs: new Date(y, m - 1, d).getTime(),
    endMs: new Date(y, m - 1, d + 1).getTime(),
  }
}

function Kpi({
  label,
  value,
  hint,
  icon: Icon,
  tone = "neutral",
}: {
  label: string
  value: string
  hint?: string
  icon: React.ComponentType<{ className?: string }>
  tone?: "neutral" | "good" | "warn" | "bad"
}) {
  const toneClass =
    tone === "good"
      ? "text-emerald-600"
      : tone === "warn"
        ? "text-amber-600"
        : tone === "bad"
          ? "text-rose-600"
          : "text-foreground"
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <p className="text-[11px] font-black uppercase tracking-wider text-muted-foreground">
            {label}
          </p>
          <p className={`mt-1 truncate text-xl font-black tabular-nums ${toneClass}`}>
            {value}
          </p>
          {hint ? (
            <p className="mt-0.5 truncate text-[11px] font-semibold text-muted-foreground">
              {hint}
            </p>
          ) : null}
        </div>
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <Icon className="size-4" />
        </div>
      </CardContent>
    </Card>
  )
}

// Daily stock register — one day's stock in/out vs physical counts, sales
// revenue and money collected. System stock must reconcile with the shelf.
export function DailyStockRegister({
  bounds,
}: {
  // When provided (e.g. a trading register's open→close window) the date
  // picker is hidden and these bounds drive the register instead.
  bounds?: { startMs: number; endMs: number }
} = {}) {
  const [dateKey, setDateKey] = React.useState(todayKey)
  const { startMs, endMs } = React.useMemo(
    () => bounds ?? dayBounds(dateKey),
    [bounds, dateKey],
  )

  const reg = useQuery(api.stock.dailyRegister, { startMs, endMs }) as
    | Register
    | undefined

  const columns = React.useMemo<EntityColumnDef<RegRow>[]>(
    () => [
      {
        accessorKey: "productName",
        header: "Product",
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col">
            <span className="font-semibold">{row.original.productName}</span>
            <span className="text-[11px] text-muted-foreground">
              {row.original.categoryName}
            </span>
          </div>
        ),
      },
      {
        accessorKey: "openingQty",
        header: "Opening",
        cell: ({ row }) => <span className="tabular-nums">{qty(row.original.openingQty)}</span>,
      },
      {
        accessorKey: "purchasedQty",
        header: "Purchased",
        cell: ({ row }) => (
          <span className="tabular-nums text-emerald-700">
            {row.original.purchasedQty > 0 ? `+${qty(row.original.purchasedQty)}` : "—"}
          </span>
        ),
      },
      {
        accessorKey: "soldQty",
        header: "Sold",
        cell: ({ row }) => (
          <span className="font-bold tabular-nums text-rose-700">
            {row.original.soldQty > 0 ? `-${qty(row.original.soldQty)}` : "—"}
          </span>
        ),
      },
      {
        accessorKey: "wasteQty",
        header: "Waste",
        cell: ({ row }) => (
          <span className="tabular-nums text-amber-700">
            {row.original.wasteQty > 0 ? `-${qty(row.original.wasteQty)}` : "—"}
          </span>
        ),
      },
      {
        accessorKey: "returnedQty",
        header: "Returned",
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.returnedQty !== 0 ? qty(row.original.returnedQty) : "—"}
          </span>
        ),
      },
      {
        accessorKey: "adjustedQty",
        header: "Adjusted",
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.adjustedQty !== 0 ? qty(row.original.adjustedQty) : "—"}
          </span>
        ),
      },
      {
        accessorKey: "expectedQty",
        header: "Expected",
        cell: ({ row }) => <span className="font-semibold tabular-nums">{qty(row.original.expectedQty)}</span>,
      },
      {
        accessorKey: "systemQty",
        header: "System",
        cell: ({ row }) => <span className="font-semibold tabular-nums">{qty(row.original.systemQty)}</span>,
      },
      {
        accessorKey: "physicalQty",
        header: "Physical",
        cell: ({ row }) =>
          row.original.physicalQty === undefined ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className="tabular-nums">{qty(row.original.physicalQty)}</span>
          ),
      },
      {
        accessorKey: "varianceSystem",
        header: "Var vs system",
        cell: ({ row }) => {
          const v = row.original.varianceSystem
          if (v === undefined) return <span className="text-muted-foreground">—</span>
          return (
            <span
              className={`font-bold tabular-nums ${
                v === 0 ? "text-emerald-700" : v > 0 ? "text-sky-700" : "text-rose-700"
              }`}
            >
              {v > 0 ? `+${qty(v)}` : qty(v)}
            </span>
          )
        },
      },
      {
        accessorKey: "varianceExpected",
        header: "Var vs expected",
        cell: ({ row }) => {
          const v = row.original.varianceExpected
          if (v === undefined) return <span className="text-muted-foreground">—</span>
          return (
            <span
              className={`font-bold tabular-nums ${
                v === 0 ? "text-emerald-700" : v > 0 ? "text-sky-700" : "text-rose-700"
              }`}
            >
              {v > 0 ? `+${qty(v)}` : qty(v)}
            </span>
          )
        },
      },
      {
        accessorKey: "stockValueCents",
        header: "Stock value",
        cell: ({ row }) =>
          row.original.stockValueCents === undefined ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <span className="tabular-nums">{formatCents(row.original.stockValueCents)}</span>
          ),
      },
    ],
    [],
  )

  if (reg === undefined) {
    return <p className="text-sm text-muted-foreground">Loading daily register…</p>
  }

  const t = reg.totals
  const p = reg.payments
  const collectedCents = p.completedCents + p.tipsCents

  // Charts
  const flowData = reg.rows
    .filter((r) => r.soldQty + r.purchasedQty + r.wasteQty > 0)
    .slice(0, 10)
    .map((r) => ({
      name: r.productName.length > 18 ? `${r.productName.slice(0, 18)}…` : r.productName,
      Sold: r.soldQty,
      Purchased: r.purchasedQty,
      Waste: r.wasteQty,
    }))

  const reconRows = reg.rows
    .filter((r) => r.physicalQty !== undefined)
    .sort(
      (a, b) =>
        Math.abs(b.varianceSystem ?? 0) - Math.abs(a.varianceSystem ?? 0),
    )
    .slice(0, 12)
    .map((r) => ({
      name: r.productName.length > 16 ? `${r.productName.slice(0, 16)}…` : r.productName,
      System: r.systemQty,
      Physical: r.physicalQty ?? 0,
      Expected: r.expectedQty,
    }))

  const methodData = (
    [
      ["cash", "Cash", p.cashCents],
      ["card", "Card", p.cardCents],
      ["mobile", "M-Pesa", p.mobileCents],
      ["other", "Other", p.otherCents],
    ] as const
  )
    .filter(([, , v]) => v > 0)
    .map(([method, name, value]) => ({ method, name, value }))

  const moneyData = [
    { name: "Billed", value: reg.sales.revenueCents },
    { name: "Collected", value: collectedCents },
    { name: "Pending", value: p.pendingCents },
  ]

  return (
    <div className="flex flex-col gap-4">
      {/* Header: title + day picker */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black text-foreground">Daily stock register</h2>
          <p className="text-xs text-muted-foreground">
            Stock in/out vs physical counts · sales vs money collected —{" "}
            {formatDateTime(reg.startMs)} → {formatDateTime(reg.endMs - 1)}
          </p>
        </div>
        {bounds === undefined ? (
          <Input
            type="date"
            value={dateKey}
            onChange={(e) => setDateKey(e.target.value || todayKey())}
            className="h-9 w-44"
          />
        ) : null}
      </div>

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Kpi
          label="Units sold"
          value={qty(t.soldQty)}
          hint={`${reg.sales.count} sale${reg.sales.count === 1 ? "" : "s"}`}
          icon={IconPackages}
        />
        <Kpi
          label="Revenue billed"
          value={formatCents(reg.sales.revenueCents)}
          hint={`${reg.sales.count} completed sales`}
          icon={IconReportMoney}
        />
        <Kpi
          label="Money collected"
          value={formatCents(collectedCents)}
          hint={`${p.completedCount} payments${p.tipsCents > 0 ? ` · ${formatCents(p.tipsCents)} tips` : ""}`}
          icon={IconReportMoney}
          tone={collectedCents >= reg.sales.revenueCents ? "good" : "warn"}
        />
        <Kpi
          label="Pending payments"
          value={`${p.pendingCount} · ${formatCents(p.pendingCents)}`}
          hint="awaiting confirmation"
          icon={IconAlertTriangle}
          tone={p.pendingCount > 0 ? "warn" : "neutral"}
        />
        <Kpi
          label="System vs physical"
          value={`${qty(t.varianceUnits)}`}
          hint={`${t.physicalCounted} product${t.physicalCounted === 1 ? "" : "s"} counted · phys ${qty(t.physicalQty)}`}
          icon={IconScale}
          tone={t.varianceUnits === 0 ? "good" : "bad"}
        />
        <Kpi
          label="Stock value (system)"
          value={formatCents(t.stockValueCents)}
          hint={`${qty(t.systemQty)} units on hand`}
          icon={IconPackages}
        />
      </div>

      {/* Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Stock movement — top products</CardTitle>
          </CardHeader>
          <CardContent>
            {flowData.length === 0 ? (
              <p className="text-sm text-muted-foreground">No stock movement this day.</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={flowData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tickLine={false} axisLine={false} fontSize={10} interval={0} angle={-20} textAnchor="end" height={60} />
                    <YAxis tickLine={false} axisLine={false} fontSize={11} allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="Sold" fill="#f43f5e" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="Purchased" fill="#10b981" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="Waste" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">System vs physical vs expected</CardTitle>
          </CardHeader>
          <CardContent>
            {reconRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No physical counts on record — count stock to reconcile.
              </p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={reconRows}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tickLine={false} axisLine={false} fontSize={10} interval={0} angle={-20} textAnchor="end" height={60} />
                    <YAxis tickLine={false} axisLine={false} fontSize={11} allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="Expected" fill="#a1a1aa" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="System" fill="#0ea5e9" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="Physical" fill="#10b981" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Collections by method</CardTitle>
          </CardHeader>
          <CardContent>
            {methodData.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payments this day.</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={methodData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={50}
                      outerRadius={90}
                      paddingAngle={2}
                    >
                      {methodData.map((m) => (
                        <Cell key={m.method} fill={METHOD_COLOR[m.method] ?? "#71717a"} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => formatCents(Number(v ?? 0))} />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Billed vs collected</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={moneyData}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tickLine={false} axisLine={false} fontSize={11} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    fontSize={11}
                    tickFormatter={(v: number) => `K${(v / 1000).toLocaleString()}`}
                  />
                  <Tooltip formatter={(v) => formatCents(Number(v ?? 0))} />
                  <Legend />
                  <Bar dataKey="Billed" fill="#0ea5e9" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Collected" fill="#10b981" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Pending" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Per-product register table */}
      <EntityTable
        data={reg.rows}
        columns={columns}
        getRowId={(r) => String(r.productId)}
        pageSize={15}
        emptyMessage="No stock-tracked products with activity."
      />

      <p className="text-[11px] text-muted-foreground">
        Expected = opening + purchases − sales − waste + returns/adjustments for
        the day. Variance vs system = physical count − system stock; variance vs
        expected exposes unrecorded sales or waste. Counts taken this day are
        highlighted in the Physical column.
      </p>
    </div>
  )
}
