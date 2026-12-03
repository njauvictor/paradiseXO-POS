import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconDeviceDesktop,
  IconShieldLock,
  IconTrash,
  IconUserCheck,
} from "@tabler/icons-react"

import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import { formatDateTime } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
import { cn } from "#/lib/utils"

export const Route = createFileRoute("/admin/allowed-devices/")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.devices.listDevices, {}),
      () => convex.query(api.devices.listAssignableStaff, {}),
    ]),
  component: RouteComponent,
})

type Device = {
  _id: Id<"devices">
  deviceId: string
  deviceName: string
  deviceType: "counter_terminal" | "waiter_mobile" | "admin_workstation" | "other"
  status: "pending" | "approved" | "revoked"
  allowedRoutes: string[]
  assignedStaffIds?: Id<"staffAccounts">[]
  userAgent?: string
  approvedAt?: number
  lastSeenAt?: number
  _creationTime: number
}

type StaffOption = {
  _id: Id<"staffAccounts">
  displayName: string
  username: string
  role: string
}

type DeviceType = Device["deviceType"]

const TYPE_LABELS: Record<DeviceType, string> = {
  counter_terminal: "Counter terminal",
  waiter_mobile: "Waiter mobile",
  admin_workstation: "Admin workstation",
  other: "Other",
}

const ROUTE_OPTIONS: { prefix: string; label: string; hint: string }[] = [
  { prefix: "/waiter", label: "Waiter POS", hint: "Tables, bills, orders" },
  { prefix: "/counter", label: "Counter POS", hint: "Dispatch, confirm, bills" },
  {
    prefix: "/admin",
    label: "Admin panel",
    hint: "All admin pages — Super Admin still requires super-admin login",
  },
  { prefix: "/supervisor", label: "Supervisor", hint: "Supervisor screen" },
]

const STATUS_STYLE: Record<Device["status"], string> = {
  pending: "border-amber-500/50 bg-amber-500/15 text-amber-800",
  approved: "border-emerald-500/50 bg-emerald-500/15 text-emerald-800",
  revoked: "border-rose-500/50 bg-rose-500/15 text-rose-800",
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const isSuperAdmin = profile?.role === "super-admin"
  // These queries throw for non-super-admins — skip them until the profile
  // confirms the role so the notice below can render instead of crashing.
  const devices = useQuery(
    api.devices.listDevices,
    isSuperAdmin ? {} : "skip",
  ) as Device[] | undefined
  const staff = useQuery(
    api.devices.listAssignableStaff,
    isSuperAdmin ? {} : "skip",
  ) as StaffOption[] | undefined

  const [editDevice, setEditDevice] = React.useState<Device | null>(null)
  const [saving, setSaving] = React.useState(false)

  const approveDevice = useMutation(api.devices.approveDevice)
  const updateDevice = useMutation(api.devices.updateDevice)
  const revokeDevice = useMutation(api.devices.revokeDevice)
  const deleteDevice = useMutation(api.devices.deleteDevice)

  if (profile === undefined || (isSuperAdmin && devices === undefined)) {
    return (
      <div className="flex flex-1 items-center justify-center p-12 text-sm text-zinc-500">
        Loading…
      </div>
    )
  }

  if (profile === null || profile.role !== "super-admin") {
    return (
      <div className="flex flex-1 items-center justify-center p-12">
        <Card className="max-w-md">
          <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
            <IconShieldLock className="size-10 text-zinc-400" />
            <h2 className="text-lg font-black text-zinc-900">
              Super admin only
            </h2>
            <p className="text-sm text-zinc-500">
              Device access control can only be managed by the super-admin
              account.
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  const deviceRows = devices ?? []
  const pending = deviceRows.filter((d) => d.status === "pending")
  const approved = deviceRows.filter((d) => d.status === "approved")
  const revoked = deviceRows.filter((d) => d.status === "revoked")
  const staffName = (id: Id<"staffAccounts">) =>
    staff?.find((s) => s._id === id)?.displayName ?? "?"

  const handleRevoke = async (d: Device) => {
    try {
      await revokeDevice({ deviceRecordId: d._id })
      toast.success(`"${d.deviceName}" revoked`)
    } catch (err) {
      toast.error(errorText(err))
    }
  }

  const handleDelete = async (d: Device) => {
    try {
      await deleteDevice({ deviceRecordId: d._id })
      toast.success(`"${d.deviceName}" deleted`)
    } catch (err) {
      toast.error(errorText(err))
    }
  }

  const openEditor = (d: Device) => setEditDevice(d)

  const renderCard = (d: Device) => (
    <Card key={d._id} className="border-zinc-200">
      <CardHeader className="flex-row items-start justify-between space-y-0 pb-3">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-500">
            <IconDeviceDesktop className="size-5" />
          </div>
          <div>
            <CardTitle className="text-sm font-black text-zinc-900">
              {d.deviceName}
            </CardTitle>
            <p className="text-[11px] text-zinc-500">
              {TYPE_LABELS[d.deviceType]}
              {d.lastSeenAt !== undefined
                ? ` · seen ${formatDateTime(d.lastSeenAt)}`
                : " · never seen"}
            </p>
          </div>
        </div>
        <Badge
          variant="outline"
          className={cn("text-[10px] font-black uppercase", STATUS_STYLE[d.status])}
        >
          {d.status}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {d.allowedRoutes.length === 0 ? (
            <span className="text-[11px] italic text-zinc-400">
              No routes granted
            </span>
          ) : (
            d.allowedRoutes.map((r) => (
              <Badge
                key={r}
                variant="outline"
                className="border-zinc-300 text-[10px] font-bold text-zinc-600"
              >
                {r}
              </Badge>
            ))
          )}
        </div>
        {d.assignedStaffIds !== undefined && d.assignedStaffIds.length > 0 ? (
          <p className="flex items-center gap-1.5 text-[11px] font-bold text-zinc-600">
            <IconUserCheck className="size-3.5 text-emerald-600" />
            Bound to: {d.assignedStaffIds.map(staffName).join(", ")}
          </p>
        ) : null}
        {d.userAgent !== undefined ? (
          <p className="truncate text-[10px] text-zinc-400" title={d.userAgent}>
            {d.userAgent}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2 pt-1">
          {d.status !== "approved" ? (
            <Button
              size="sm"
              onClick={() => openEditor(d)}
              className="h-8 rounded-lg bg-emerald-600 px-3 text-xs font-black text-white hover:bg-emerald-500"
            >
              {d.status === "pending" ? "Approve…" : "Re-approve…"}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => openEditor(d)}
              className="h-8 rounded-lg border-zinc-300 px-3 text-xs font-bold"
            >
              Edit access
            </Button>
          )}
          {d.status === "approved" ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleRevoke(d)}
              className="h-8 rounded-lg border-rose-300 px-3 text-xs font-bold text-rose-700 hover:bg-rose-50"
            >
              Revoke
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void handleDelete(d)}
            className="h-8 rounded-lg px-3 text-xs font-bold text-zinc-500 hover:text-rose-700"
          >
            <IconTrash className="mr-1 size-3.5" />
            Delete
          </Button>
        </div>
      </CardContent>
    </Card>
  )

  return (
    <div className="flex w-full min-w-0 flex-col gap-6 p-4 sm:p-6">
      <div>
        <h1 className="text-xl font-black text-zinc-900">Allowed Devices</h1>
        <p className="mt-1 text-sm text-zinc-500">
          Devices must be approved before they can open the POS. Approved
          devices are restricted to the routes granted here; binding a device
          to staff limits which PINs it accepts.
        </p>
      </div>

      {pending.length > 0 ? (
        <section>
          <h2 className="mb-3 text-sm font-black uppercase tracking-wide text-amber-700">
            Pending approval ({pending.length})
          </h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {pending.map(renderCard)}
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="mb-3 text-sm font-black uppercase tracking-wide text-zinc-600">
          Approved ({approved.length})
        </h2>
        {approved.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-300 p-6 text-center text-sm text-zinc-400">
            No approved devices yet — approve a pending device above.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {approved.map(renderCard)}
          </div>
        )}
      </section>

      {revoked.length > 0 ? (
        <section>
          <h2 className="mb-3 text-sm font-black uppercase tracking-wide text-rose-700">
            Revoked ({revoked.length})
          </h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {revoked.map(renderCard)}
          </div>
        </section>
      ) : null}

      {editDevice !== null ? (
        <DeviceAccessDialog
          device={editDevice}
          staff={staff ?? []}
          saving={saving}
          onClose={() => setEditDevice(null)}
          onSave={async (values) => {
            setSaving(true)
            try {
              if (editDevice.status === "approved") {
                await updateDevice({
                  deviceRecordId: editDevice._id,
                  deviceName: values.deviceName,
                  deviceType: values.deviceType,
                  allowedRoutes: values.allowedRoutes,
                  assignedStaffIds:
                    values.assignedStaffIds.length > 0
                      ? values.assignedStaffIds
                      : undefined,
                })
              } else {
                await approveDevice({
                  deviceRecordId: editDevice._id,
                  deviceType: values.deviceType,
                  allowedRoutes: values.allowedRoutes,
                  assignedStaffIds:
                    values.assignedStaffIds.length > 0
                      ? values.assignedStaffIds
                      : undefined,
                })
              }
              toast.success(`"${editDevice.deviceName}" access saved`)
              setEditDevice(null)
            } catch (err) {
              toast.error(errorText(err))
            } finally {
              setSaving(false)
            }
          }}
        />
      ) : null}
    </div>
  )
}

function DeviceAccessDialog({
  device,
  staff,
  saving,
  onClose,
  onSave,
}: {
  device: Device
  staff: StaffOption[]
  saving: boolean
  onClose: () => void
  onSave: (values: {
    deviceName: string
    deviceType: DeviceType
    allowedRoutes: string[]
    assignedStaffIds: Id<"staffAccounts">[]
  }) => void
}) {
  const [deviceName, setDeviceName] = React.useState(device.deviceName)
  const [deviceType, setDeviceType] = React.useState<DeviceType>(device.deviceType)
  const [routes, setRoutes] = React.useState<string[]>(device.allowedRoutes)
  const [staffIds, setStaffIds] = React.useState<Id<"staffAccounts">[]>(
    device.assignedStaffIds ?? [],
  )

  const toggleRoute = (prefix: string) =>
    setRoutes((prev) =>
      prev.includes(prefix) ? prev.filter((r) => r !== prefix) : [...prev, prefix],
    )

  const toggleStaff = (id: Id<"staffAccounts">) =>
    setStaffIds((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id],
    )

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {device.status === "approved" ? "Edit device access" : "Approve device"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Device name</Label>
            <Input
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              className="h-10"
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Device type</Label>
            <Select
              value={deviceType}
              onValueChange={(v) => setDeviceType(v as DeviceType)}
            >
              <SelectTrigger className="h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(TYPE_LABELS) as DeviceType[]).map((t) => (
                  <SelectItem key={t} value={t}>
                    {TYPE_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">Allowed routes</Label>
            <div className="space-y-1 rounded-xl border border-zinc-200 p-3">
              {ROUTE_OPTIONS.map((r) => (
                <label
                  key={r.prefix}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-zinc-50"
                >
                  <Checkbox
                    checked={routes.includes(r.prefix)}
                    onCheckedChange={() => toggleRoute(r.prefix)}
                  />
                  <span className="text-sm font-bold text-zinc-800">{r.label}</span>
                  <span className="ml-auto font-mono text-[10px] text-zinc-400">
                    {r.prefix} · {r.hint}
                  </span>
                </label>
              ))}
            </div>
            {routes.length === 0 ? (
              <p className="text-[11px] font-bold text-amber-600">
                No routes selected — the device will not be able to open any POS screen.
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-bold">
              Bind to staff (optional)
            </Label>
            <p className="text-[11px] text-zinc-400">
              Leave empty to allow any waiter/counter PIN on this device.
            </p>
            <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-zinc-200 p-3">
              {staff.length === 0 ? (
                <p className="px-2 py-1 text-xs text-zinc-400">
                  No waiter/counter staff accounts.
                </p>
              ) : (
                staff.map((s) => (
                  <label
                    key={s._id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-zinc-50"
                  >
                    <Checkbox
                      checked={staffIds.includes(s._id)}
                      onCheckedChange={() => toggleStaff(s._id)}
                    />
                    <span className="text-sm font-bold text-zinc-800">
                      {s.displayName}
                    </span>
                    <span className="ml-auto text-[10px] font-bold uppercase text-zinc-400">
                      {s.role}
                    </span>
                  </label>
                ))
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={onClose}
            className="h-10 rounded-xl"
          >
            Cancel
          </Button>
          <Button
            onClick={() =>
              onSave({
                deviceName: deviceName.trim(),
                deviceType,
                allowedRoutes: routes,
                assignedStaffIds: staffIds,
              })
            }
            disabled={saving || deviceName.trim().length === 0}
            className="h-10 rounded-xl bg-emerald-600 font-black text-white hover:bg-emerald-500"
          >
            {saving
              ? "Saving…"
              : device.status === "approved"
                ? "Save changes"
                : "Approve device"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
