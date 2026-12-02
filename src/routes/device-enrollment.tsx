import * as React from "react"
import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router"
import { useMutation, useQuery } from "convex/react"
import { IconDeviceDesktop } from "@tabler/icons-react"
import { toast } from "sonner"

import { api } from "../../convex/_generated/api"
import {
  getDeviceCredentials,
  setDeviceCredentials,
} from "#/lib/device"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export const Route = createFileRoute("/device-enrollment")({
  component: RouteComponent,
  validateSearch: (search: Record<string, unknown>) => ({
    revoked: search.revoked === "1" || search.revoked === 1 ? "1" : undefined,
  }),
})

type DeviceType = "waiter_mobile" | "counter_terminal" | "admin_workstation" | "other"

const TYPE_LABELS: Record<DeviceType, string> = {
  waiter_mobile: "Waiter mobile / tablet",
  counter_terminal: "Counter terminal",
  admin_workstation: "Admin workstation",
  other: "Other",
}

function RouteComponent() {
  const navigate = useNavigate()
  const { revoked } = useSearch({ from: "/device-enrollment" })
  const [name, setName] = React.useState("")
  const [type, setType] = React.useState<DeviceType>("waiter_mobile")
  const [pending, setPending] = React.useState(false)
  const registerDevice = useMutation(api.devices.registerDevice)

  // If this browser already holds credentials, skip straight to the gate.
  const existing = React.useMemo(() => getDeviceCredentials(), [])
  const existingAccess = useQuery(
    api.devices.deviceAccess,
    existing !== null ? { deviceId: existing.deviceId } : "skip",
  )
  React.useEffect(() => {
    if (existing !== null && existingAccess?.status === "approved") {
      void navigate({ to: "/", replace: true })
    } else if (existing !== null && existingAccess?.status === "pending") {
      void navigate({ to: "/device-pending", replace: true })
    }
  }, [existing, existingAccess, navigate])

  const submit = async () => {
    if (name.trim().length === 0) {
      toast.error("Enter a device name (e.g. Waiter Phone 03)")
      return
    }
    setPending(true)
    try {
      const res = await registerDevice({
        deviceName: name.trim(),
        deviceType: type,
        userAgent: navigator.userAgent,
      })
      setDeviceCredentials({ deviceId: res.deviceId, secret: res.secret })
      toast.success("Device registered — waiting for admin approval")
      void navigate({ to: "/device-pending", replace: true })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Registration failed")
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-zinc-100 p-6">
      <div className="w-full max-w-sm rounded-2xl border border-zinc-300 bg-white p-6 shadow-xl">
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mb-3 flex size-12 items-center justify-center rounded-xl bg-emerald-600 text-white">
            <IconDeviceDesktop className="size-6" />
          </div>
          <h1 className="text-lg font-black text-zinc-900">Register this device</h1>
          <p className="mt-1 text-xs text-zinc-500">
            PARADISE XO POS requires administrator approval before a device can
            sign in. Name this device so it can be identified.
          </p>
        </div>

        {revoked === "1" ? (
          <p className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
            This device was previously revoked. Registering creates a new
            pending request for an administrator to review.
          </p>
        ) : null}

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs font-bold text-zinc-700">Device name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Waiter Phone 03, Bar Counter 1"
              className="h-10"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs font-bold text-zinc-700">Device type</Label>
            <Select value={type} onValueChange={(v) => setType(v as DeviceType)}>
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
          <Button
            onClick={submit}
            disabled={pending}
            className="h-11 w-full rounded-xl bg-emerald-600 font-black text-white hover:bg-emerald-500"
          >
            {pending ? "Registering…" : "Request access"}
          </Button>
          <p className="text-center text-[11px] text-zinc-400">
            An admin approves devices under Admin → Allowed Devices.
          </p>
        </div>
      </div>
    </div>
  )
}
