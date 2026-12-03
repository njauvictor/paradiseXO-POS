import * as React from "react"
import { useQuery } from "convex/react"

import { api } from "../../../convex/_generated/api"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import {
  DateHourControls,
  DEFAULT_DATE_HOUR,
  dateHourBounds,
  hasDateHourFilter,
  matchesDateHour,
} from "#/components/pos/DateHourFilter"
import type { DateHourValue } from "#/components/pos/DateHourFilter"
import { formatDateTime } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { IconEye } from "@tabler/icons-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/auditlogs")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.audit.listAuditActions, {}),
      () => { const b = dateHourBounds(DEFAULT_DATE_HOUR); return convex.query(api.audit.listAuditLogs, { from: b.after, to: b.before, limit: 1000 }) },
    ]),
  component: RouteComponent,
})

type AuditEntry = {
  _id: string
  timestamp: number
  action: string
  actorId?: string
  category: string
  tags: string[]
  actorName: string
  actorRole?: string
  summary: string
  resourceType?: string
  resourceId?: string
  severity: "info" | "warning" | "error" | "critical"
  metadata?: Record<string, unknown>
}

type AuditLogDetail = {
  _id: string
  _creationTime: number
  action: string
  actorId?: string
  resourceType?: string
  resourceId?: string
  severity: "info" | "warning" | "error" | "critical"
  timestamp: number
  tags?: string[]
  metadata?: Record<string, unknown>
  ipAddress?: string
  userAgent?: string
  sessionId?: string
  before?: unknown
  after?: unknown
  diff?: string
  retentionCategory?: string
}

type Tab = {
  id: string
  label: string
  // Either a single category tag or action-name prefixes.
  category?: string
  actionPrefixes?: string[]
}

const TABS: Tab[] = [
  { id: "all", label: "All logs" },
  { id: "auth", label: "Login & auth", category: "auth" },
  { id: "payment", label: "Payments", category: "payment" },
  { id: "order", label: "Orders", category: "order" },
  { id: "bill", label: "Bills", category: "bill" },
  { id: "return", label: "Returns", category: "return" },
  { id: "stock", label: "Stock", category: "stock" },
  {
    id: "purchase",
    label: "Purchases",
    actionPrefixes: ["purchase."],
  },
  { id: "staff", label: "Staff & users", category: "staff" },
  { id: "system", label: "System & admin", category: "system" },
]

const SEVERITY_BADGE: Record<string, string> = {
  info: "border-sky-500/40 bg-sky-500/10 text-sky-700",
  warning: "border-amber-500/40 bg-amber-500/10 text-amber-700",
  error: "border-rose-500/40 bg-rose-500/10 text-rose-700",
  critical: "border-rose-600 bg-rose-600/15 text-rose-800",
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const [tab, setTab] = React.useState("all")
  const [severityFilter, setSeverityFilter] = React.useState("all")
  const [dateHour, setDateHour] = React.useState<DateHourValue>(DEFAULT_DATE_HOUR)
  const [detailId, setDetailId] = React.useState<string | null>(null)

  const activeTab = TABS.find((t) => t.id === tab) ?? TABS[0]
  const allActions = useQuery(api.audit.listAuditActions)

  const actionsArg = React.useMemo(() => {
    if (activeTab.actionPrefixes === undefined) return undefined
    if (allActions === undefined) return null // still loading
    return allActions.filter((a) =>
      activeTab.actionPrefixes!.some((p) => a.startsWith(p)),
    )
  }, [activeTab, allActions])

  const canView =
    profile?.role === "admin" || profile?.role === "super-admin"
  const bounds = React.useMemo(() => dateHourBounds(dateHour), [dateHour])
  const result = useQuery(
    api.audit.listAuditLogs,
    canView && actionsArg !== null
      ? {
          category: activeTab.category,
          actions: actionsArg ?? undefined,
          from: bounds.after,
          to: bounds.before,
          limit: 1000,
        }
      : "skip",
  ) as { items: AuditEntry[]; hasMore: boolean } | undefined

  const items = React.useMemo(
    () =>
      (result?.items ?? []).filter((e) => {
        if (severityFilter !== "all" && e.severity !== severityFilter) {
          return false
        }
        if (hasDateHourFilter(dateHour) && !matchesDateHour(e.timestamp, dateHour)) {
          return false
        }
        return true
      }),
    [result, severityFilter, dateHour],
  )

  const columns = React.useMemo<EntityColumnDef<AuditEntry>[]>(
    () => [
      {
        accessorKey: "timestamp",
        header: "Time",
        cell: ({ row }) => formatDateTime(row.original.timestamp),
      },
      {
        accessorKey: "actorName",
        header: "Actor",
      },
      {
        accessorKey: "actorRole",
        header: "Role",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {row.original.actorRole ?? "—"}
          </span>
        ),
      },
      {
        accessorKey: "action",
        header: "Action",
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold">
            {row.original.action}
          </span>
        ),
      },
      {
        accessorKey: "category",
        header: "Category",
        cell: ({ row }) => (
          <Badge variant="outline" className="text-[10px] font-black uppercase">
            {row.original.category}
          </Badge>
        ),
      },
      {
        accessorKey: "summary",
        header: "Summary",
        cell: ({ row }) => (
          <span className="text-sm">{row.original.summary || "—"}</span>
        ),
      },
      {
        accessorKey: "resourceType",
        header: "Resource",
        cell: ({ row }) =>
          row.original.resourceType ? (
            <span className="text-xs text-muted-foreground">
              {row.original.resourceType}
              {row.original.resourceId ? ` · ${row.original.resourceId.slice(-6)}` : ""}
            </span>
          ) : (
            "—"
          ),
      },
      {
        id: "details",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setDetailId(row.original._id)}
          >
            <IconEye /> View
          </Button>
        ),
      },
      {
        accessorKey: "severity",
        header: "Severity",
        cell: ({ row }) => (
          <Badge
            variant="outline"
            className={`text-[10px] font-black uppercase ${SEVERITY_BADGE[row.original.severity] ?? ""}`}
          >
            {row.original.severity}
          </Badge>
        ),
      },
    ],
    [],
  )

  if (profile === undefined || result === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin"].includes(profile.role)) {
    return (
      <p className="p-6 text-muted-foreground">
        Audit logs require admin access.
      </p>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-black">Audit Logs</h1>
        <Select value={tab} onValueChange={setTab}>
          <SelectTrigger className="w-52">
            <SelectValue placeholder="View" />
          </SelectTrigger>
          <SelectContent>
            {TABS.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {result.hasMore ? (
          <span className="text-xs text-muted-foreground">
            Showing the most recent {items.length} entries — narrow by date
            for older records.
          </span>
        ) : null}
      </div>
      <EntityTable
        data={items}
        columns={columns}
        getRowId={(e) => e._id}
        selectable
        pageSize={25}
        defaultHiddenColumns={["actorRole", "resourceType", "severity"]}
        topFilters={
          <DateHourControls
            value={dateHour}
            onChange={(patch) =>
              setDateHour((prev) => ({ ...prev, ...patch }))
            }
            variant="light"
          />
        }
        filters={[
          {
            id: "severity",
            label: "Severity",
            value: severityFilter,
            onChange: setSeverityFilter,
            options: [
              { value: "all", label: "All severities" },
              { value: "info", label: "Info" },
              { value: "warning", label: "Warning" },
              { value: "error", label: "Error" },
              { value: "critical", label: "Critical" },
            ],
          },
        ]}
        emptyMessage="No audit entries match the current filters."
      />
      <AuditDetailDialog
        id={detailId}
        onClose={() => setDetailId(null)}
      />
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-bold tracking-wide text-muted-foreground uppercase">
        {label}
      </span>
      <div className="text-sm break-words">{children}</div>
    </div>
  )
}

function JsonBlock({ value }: { value: unknown }) {
  if (value === undefined || value === null) return <span>—</span>
  return (
    <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">
      {typeof value === "string" ? value : JSON.stringify(value, null, 2)}
    </pre>
  )
}

function AuditDetailDialog({
  id,
  onClose,
}: {
  id: string | null
  onClose: () => void
}) {
  const detail = useQuery(
    api.audit.getAuditLog,
    id !== null ? { id } : "skip",
  ) as AuditLogDetail | null | undefined

  const meta = detail?.metadata as
    | ({ actorName?: string; actorRole?: string; summary?: string } & Record<
        string,
        unknown
      >)
    | undefined

  return (
    <Dialog open={id !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-mono text-sm">
            {detail?.action ?? "Audit entry"}
          </DialogTitle>
          <DialogDescription>
            {detail !== undefined && detail !== null
              ? formatDateTime(detail.timestamp)
              : "Loading…"}
          </DialogDescription>
        </DialogHeader>
        {detail === undefined ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : detail === null ? (
          <p className="text-sm text-muted-foreground">
            Entry not found.
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Actor">
                {meta?.actorName ?? detail.actorId ?? "—"}
              </Field>
              <Field label="Actor role">
                {meta?.actorRole ?? "—"}
              </Field>
              <Field label="Actor ID">
                <span className="font-mono text-xs">{detail.actorId ?? "—"}</span>
              </Field>
              <Field label="Severity">
                <Badge
                  variant="outline"
                  className={`text-[10px] font-black uppercase ${SEVERITY_BADGE[detail.severity] ?? ""}`}
                >
                  {detail.severity}
                </Badge>
              </Field>
              <Field label="Timestamp">
                {formatDateTime(detail.timestamp)}
              </Field>
              <Field label="Created">
                {formatDateTime(detail._creationTime)}
              </Field>
              <Field label="Resource type">
                {detail.resourceType ?? "—"}
              </Field>
              <Field label="Resource ID">
                <span className="font-mono text-xs break-all">
                  {detail.resourceId ?? "—"}
                </span>
              </Field>
              <Field label="IP address">{detail.ipAddress ?? "—"}</Field>
              <Field label="Session ID">
                <span className="font-mono text-xs break-all">
                  {detail.sessionId ?? "—"}
                </span>
              </Field>
              <Field label="Retention">{detail.retentionCategory ?? "—"}</Field>
              <Field label="Entry ID">
                <span className="font-mono text-xs break-all">{detail._id}</span>
              </Field>
            </div>
            <Field label="Summary">{meta?.summary ?? "—"}</Field>
            <Field label="Tags">
              {detail.tags && detail.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {detail.tags.map((t) => (
                    <Badge key={t} variant="secondary" className="text-[10px]">
                      {t}
                    </Badge>
                  ))}
                </div>
              ) : (
                "—"
              )}
            </Field>
            <Field label="User agent">
              <span className="text-xs break-all">
                {detail.userAgent ?? "—"}
              </span>
            </Field>
            <Field label="Metadata">
              <JsonBlock value={meta} />
            </Field>
            {detail.before !== undefined || detail.after !== undefined ? (
              <>
                <Field label="Before">
                  <JsonBlock value={detail.before} />
                </Field>
                <Field label="After">
                  <JsonBlock value={detail.after} />
                </Field>
              </>
            ) : null}
            {detail.diff !== undefined ? (
              <Field label="Diff">
                <JsonBlock value={detail.diff} />
              </Field>
            ) : null}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
