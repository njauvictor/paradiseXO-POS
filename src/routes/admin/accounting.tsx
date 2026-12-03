import * as React from "react"
import { useQuery } from "convex/react"
import {
  Area,
  AreaChart,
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

import { api } from "../../../convex/_generated/api"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import {
  DateHourControls,
  DEFAULT_DATE_HOUR,
  dateHourBounds,
  hasDateHourFilter,
  localDateKey,
} from "#/components/pos/DateHourFilter"
import type { DateHourValue } from "#/components/pos/DateHourFilter"
import { formatCents } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  IconAlertTriangle,
  IconArrowDownRight,
  IconArrowUpRight,
  IconCash,
  IconPackage,
  IconPercentage,
  IconReceipt,
  IconReceiptRefund,
  IconTrendingDown,
  IconTrendingUp,
  IconWallet,
} from "@tabler/icons-react"
import type { Icon } from "@tabler/icons-react"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/accounting")({
  loader: () =>
    prefetchQueries([
      () => { const b = dateHourBounds(DEFAULT_DATE_HOUR); return convex.query(api.accounting.accountingReport, { from: b.after, to: b.before }) },
    ]),
  component: RouteComponent,
})

type Report = {
  truncated: boolean
  totals: {
    salesCount: number
    billedCents: number
    returnedCents: number
    netRevenueCents: number
    collectedCents: number
    tipsCents: number
    outstandingCents: number
    cogsCents: number
    grossProfitCents: number
    expensesCents: number
    writeOffCents: number
    netProfitCents: number
    paid: { paid: number; partial: number; unpaid: number }
    paidCount: { paid: number; partial: number; unpaid: number }
  }
  byMethod: { method: string; amountCents: number; count: number }[]
  daily: {
    date: string
    salesCount: number
    billedCents: number
    returnedCents: number
    collectedCents: number
    tipsCents: number
    cogsCents: number
    expensesCents: number
    writeOffCents: number
    netRevenueCents: number
    grossProfitCents: number
    netProfitCents: number
  }[]
}

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  mobile: "M-Pesa",
  other: "Other",
}
const METHOD_COLOR: Record<string, string> = {
  cash: "#10b981",
  card: "#0ea5e9",
  mobile: "#8b5cf6",
  other: "#71717a",
}

const DAY = 24 * 60 * 60 * 1000

function kes(cents: number): string {
  return formatCents(cents)
}

type Tone = "neutral" | "good" | "bad" | "warn"

const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-foreground",
  good: "text-emerald-600",
  bad: "text-rose-600",
  warn: "text-amber-600",
}
const TONE_ICON: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  good: "bg-emerald-500/10 text-emerald-600",
  bad: "bg-rose-500/10 text-rose-600",
  warn: "bg-amber-500/10 text-amber-600",
}

function StatCard({
  label,
  value,
  hint,
  icon: IconCmp,
  tone = "neutral",
}: {
  label: string
  value: string
  hint?: string
  icon: Icon
  tone?: Tone
}) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="flex items-start justify-between gap-3 p-4 pb-3">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
            {label}
          </p>
          <p className={`mt-1.5 text-[26px] leading-none font-black tracking-tight ${TONE_TEXT[tone]}`}>
            {value}
          </p>
        </div>
        <div
          className={`grid size-10 shrink-0 place-items-center rounded-xl ${TONE_ICON[tone]}`}
        >
          <IconCmp className="size-5" stroke={1.8} />
        </div>
      </div>
      {hint !== undefined ? (
        <div className="border-t bg-muted/40 px-4 py-2">
          <p className="truncate text-[11px] text-muted-foreground">{hint}</p>
        </div>
      ) : null}
    </Card>
  )
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const [view, setView] = React.useState("profit")
  const [preset, setPreset] = React.useState("all")
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)

  const applyPreset = (p: string) => {
    setPreset(p)
    const today = localDateKey(Date.now())
    if (p === "all") {
      setDateHour(DEFAULT_DATE_HOUR)
    } else if (p === "today") {
      setDateHour({ ...DEFAULT_DATE_HOUR, customDateFrom: today, customDateTo: today })
    } else if (p === "7d") {
      setDateHour({
        ...DEFAULT_DATE_HOUR,
        customDateFrom: localDateKey(Date.now() - 6 * DAY),
        customDateTo: today,
      })
    } else if (p === "30d") {
      setDateHour({
        ...DEFAULT_DATE_HOUR,
        customDateFrom: localDateKey(Date.now() - 29 * DAY),
        customDateTo: today,
      })
    } else if (p === "month") {
      const d = new Date()
      const first = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`
      setDateHour({ ...DEFAULT_DATE_HOUR, customDateFrom: first, customDateTo: today })
    }
  }

  const bounds = React.useMemo(() => dateHourBounds(dateHour), [dateHour])
  const canView =
    profile !== null &&
    profile !== undefined &&
    ["supervisor", "manager", "accountant", "admin", "super-admin"].includes(
      profile.role,
    )

  const report = useQuery(
    api.accounting.accountingReport,
    canView ? { from: bounds.after, to: bounds.before } : "skip",
  ) as Report | undefined

  const t = report?.totals
  const showProfit = view === "profit" || view === "all"
  const showSales = view === "sales" || view === "all"

  const chartData = React.useMemo(
    () =>
      (report?.daily ?? []).map((d) => ({
        date: d.date.slice(5),
        Billed: d.billedCents / 100,
        Collected: d.collectedCents / 100,
        "Gross profit": d.grossProfitCents / 100,
        "Net profit": d.netProfitCents / 100,
        COGS: d.cogsCents / 100,
      })),
    [report],
  )

  const methodData = React.useMemo(
    () =>
      (report?.byMethod ?? []).map((m) => ({
        name: METHOD_LABEL[m.method] ?? m.method,
        value: m.amountCents / 100,
        method: m.method,
      })),
    [report],
  )

  const columns = React.useMemo<EntityColumnDef<Report["daily"][number]>[]>(
    () => [
      { accessorKey: "date", header: "Date" },
      {
        accessorKey: "salesCount",
        header: "Sales",
        cell: ({ row }) => row.original.salesCount,
      },
      {
        accessorKey: "billedCents",
        header: "Billed",
        cell: ({ row }) => kes(row.original.billedCents),
      },
      {
        accessorKey: "returnedCents",
        header: "Returns",
        cell: ({ row }) => kes(row.original.returnedCents),
      },
      {
        accessorKey: "netRevenueCents",
        header: "Net revenue",
        cell: ({ row }) => kes(row.original.netRevenueCents),
      },
      {
        accessorKey: "collectedCents",
        header: "Collected",
        cell: ({ row }) => kes(row.original.collectedCents),
      },
      {
        accessorKey: "tipsCents",
        header: "Tips",
        cell: ({ row }) => kes(row.original.tipsCents),
      },
      {
        accessorKey: "cogsCents",
        header: "COGS",
        cell: ({ row }) => kes(row.original.cogsCents),
      },
      {
        accessorKey: "grossProfitCents",
        header: "Gross profit",
        cell: ({ row }) => (
          <span
            className={
              row.original.grossProfitCents >= 0
                ? "text-emerald-600"
                : "text-rose-600"
            }
          >
            {kes(row.original.grossProfitCents)}
          </span>
        ),
      },
      {
        accessorKey: "expensesCents",
        header: "Expenses",
        cell: ({ row }) => kes(row.original.expensesCents),
      },
      {
        accessorKey: "writeOffCents",
        header: "Write-offs",
        cell: ({ row }) => kes(row.original.writeOffCents),
      },
      {
        accessorKey: "netProfitCents",
        header: "Net profit",
        cell: ({ row }) => (
          <span
            className={
              row.original.netProfitCents >= 0
                ? "font-bold text-emerald-600"
                : "font-bold text-rose-600"
            }
          >
            {kes(row.original.netProfitCents)}
          </span>
        ),
      },
    ],
    [],
  )

  if (profile === undefined || (canView && report === undefined)) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !canView) {
    return (
      <p className="p-6 text-muted-foreground">
        Accounting requires manager or accountant access.
      </p>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-black">Accounting</h1>
        <Select value={view} onValueChange={setView}>
          <SelectTrigger className="w-52">
            <SelectValue placeholder="View" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="profit">Profit &amp; loss</SelectItem>
            <SelectItem value="sales">Sales &amp; collections</SelectItem>
            <SelectItem value="all">Everything</SelectItem>
          </SelectContent>
        </Select>
        <Select value={preset} onValueChange={applyPreset}>
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Period" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All time</SelectItem>
            <SelectItem value="today">Today</SelectItem>
            <SelectItem value="7d">Last 7 days</SelectItem>
            <SelectItem value="30d">Last 30 days</SelectItem>
            <SelectItem value="month">This month</SelectItem>
          </SelectContent>
        </Select>
        {report?.truncated ? (
          <Badge variant="outline" className="border-amber-500/40 text-amber-700">
            Large dataset — narrow the date range for complete figures
          </Badge>
        ) : null}
      </div>

      {/* Filter row */}
      <div className="flex flex-wrap items-center gap-2">
        <DateHourControls
          value={dateHour}
          onChange={(patch) => {
            setPreset("custom")
            setDateHour((prev) => ({ ...prev, ...patch }))
          }}
          variant="light"
        />
        {hasDateHourFilter(dateHour) ? (
          <Badge variant="secondary">Custom range</Badge>
        ) : null}
      </div>

      {t === undefined ? null : (
        <>
          {/* ---- Profit & loss cards ---- */}
          {showProfit ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <StatCard
                  label="Billed sales"
                  value={kes(t.billedCents)}
                  hint={`${t.salesCount} sales · before returns`}
                  icon={IconReceipt}
                />
                <StatCard
                  label="Net revenue"
                  value={kes(t.netRevenueCents)}
                  hint={`returns ${kes(t.returnedCents)} deducted`}
                  icon={IconReceiptRefund}
                  tone="good"
                />
                <StatCard
                  label="Cost of goods"
                  value={kes(t.cogsCents)}
                  hint="stock cost at time of sale"
                  icon={IconPackage}
                />
                <StatCard
                  label="Gross profit"
                  value={kes(t.grossProfitCents)}
                  hint={`${t.netRevenueCents !== 0 ? Math.round((t.grossProfitCents / t.netRevenueCents) * 100) : 0}% margin`}
                  icon={IconTrendingUp}
                  tone={t.grossProfitCents >= 0 ? "good" : "bad"}
                />
                <StatCard
                  label="Operating costs"
                  value={kes(t.expensesCents + t.writeOffCents)}
                  hint={`expenses ${kes(t.expensesCents)} · write-offs ${kes(t.writeOffCents)}`}
                  icon={IconWallet}
                  tone="warn"
                />
                <StatCard
                  label="Net profit"
                  value={kes(t.netProfitCents)}
                  hint="gross − costs"
                  icon={t.netProfitCents >= 0 ? IconTrendingUp : IconTrendingDown}
                  tone={t.netProfitCents >= 0 ? "good" : "bad"}
                />
              </div>

              {/* Daily profit chart */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Daily profit</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="date" tickLine={false} axisLine={false} fontSize={11} />
                        <YAxis
                          tickLine={false}
                          axisLine={false}
                          fontSize={11}
                          tickFormatter={(v: number) => `K${v.toLocaleString()}`}
                        />
                        <Tooltip
                          formatter={(v) => `KES ${Number(v ?? 0).toLocaleString()}`}
                        />
                        <Legend />
                        <Area type="monotone" dataKey="Billed" stroke="#0ea5e9" fill="#0ea5e9" fillOpacity={0.08} strokeWidth={2} />
                        <Area type="monotone" dataKey="COGS" stroke="#f97316" fill="#f97316" fillOpacity={0.08} strokeWidth={2} />
                        <Area type="monotone" dataKey="Gross profit" stroke="#10b981" fill="#10b981" fillOpacity={0.15} strokeWidth={2} />
                        <Area type="monotone" dataKey="Net profit" stroke="#8b5cf6" fill="#8b5cf6" fillOpacity={0.15} strokeWidth={2} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>
            </>
          ) : null}

          {/* ---- Sales & collections ---- */}
          {showSales ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <StatCard
                  label="Billed sales"
                  value={kes(t.billedCents)}
                  hint={`${t.salesCount} sales`}
                  icon={IconReceipt}
                />
                <StatCard
                  label="Collected"
                  value={kes(t.collectedCents)}
                  hint={
                    t.tipsCents > 0
                      ? `confirmed payments · incl. ${kes(t.tipsCents)} tips`
                      : "confirmed payments received"
                  }
                  icon={IconCash}
                  tone="good"
                />
                <StatCard
                  label="Outstanding"
                  value={kes(t.outstandingCents)}
                  hint="billed − collected"
                  icon={IconAlertTriangle}
                  tone={t.outstandingCents > 0 ? "warn" : "neutral"}
                />
                <StatCard
                  label="Fully paid"
                  value={kes(t.paid.paid)}
                  hint={`${t.paidCount.paid} sales settled`}
                  icon={IconArrowUpRight}
                  tone="good"
                />
                <StatCard
                  label="Partially paid"
                  value={kes(t.paid.partial)}
                  hint={`${t.paidCount.partial} sales awaiting balance`}
                  icon={IconPercentage}
                  tone="warn"
                />
                <StatCard
                  label="Unpaid"
                  value={kes(t.paid.unpaid)}
                  hint={`${t.paidCount.unpaid} sales not started`}
                  icon={IconArrowDownRight}
                  tone={t.paid.unpaid > 0 ? "bad" : "neutral"}
                />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-sm">Collections by method</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {methodData.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No payments in range.</p>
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
                            <Tooltip formatter={(v) => `KES ${Number(v ?? 0).toLocaleString()}`} />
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
                        <BarChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} />
                          <XAxis dataKey="date" tickLine={false} axisLine={false} fontSize={11} />
                          <YAxis
                            tickLine={false}
                            axisLine={false}
                            fontSize={11}
                            tickFormatter={(v: number) => `K${v.toLocaleString()}`}
                          />
                          <Tooltip
                            formatter={(v) => `KES ${Number(v ?? 0).toLocaleString()}`}
                          />
                          <Legend />
                          <Bar dataKey="Billed" fill="#0ea5e9" radius={[3, 3, 0, 0]} />
                          <Bar dataKey="Collected" fill="#10b981" radius={[3, 3, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </>
          ) : null}

          {/* ---- Daily breakdown table ---- */}
          <EntityTable
            data={report?.daily ?? []}
            columns={columns}
            getRowId={(d) => d.date}
            selectable
            pageSize={15}
            defaultHiddenColumns={[
              "returnedCents",
              "expensesCents",
              "writeOffCents",
            ]}
            emptyMessage="No accounting activity in this period."
          />
        </>
      )}
    </div>
  )
}
