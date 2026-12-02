import * as React from "react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useQuery } from "convex/react"
import { IconHourglass } from "@tabler/icons-react"

import { api } from "../../convex/_generated/api"
import { getDeviceCredentials } from "#/lib/device"
import { Button } from "@/components/ui/button"

export const Route = createFileRoute("/device-pending")({
  component: RouteComponent,
})

function RouteComponent() {
  const navigate = useNavigate()
  const creds = React.useMemo(() => getDeviceCredentials(), [])
  const access = useQuery(
    api.devices.deviceAccess,
    creds !== null ? { deviceId: creds.deviceId } : "skip",
  )

  React.useEffect(() => {
    if (access?.status === "approved") {
      void navigate({ to: "/", replace: true })
    }
  }, [access?.status, navigate])

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-zinc-100 p-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border border-zinc-300 bg-white text-amber-500 shadow-sm">
        <IconHourglass className="size-7" />
      </div>
      <h1 className="text-lg font-black text-zinc-900">Waiting for approval</h1>
      <p className="max-w-xs text-sm text-zinc-500">
        {access?.deviceName !== undefined
          ? `"${access.deviceName}" has been registered and is pending administrator approval.`
          : "This device has been registered and is pending administrator approval."}{" "}
        This page updates automatically once an admin approves it.
      </p>
      {access?.status === "revoked" ? (
        <Button
          variant="outline"
          onClick={() => void navigate({ to: "/device-enrollment", search: { revoked: "1" } })}
        >
          Register again
        </Button>
      ) : null}
      <Button
        variant="ghost"
        className="text-xs text-zinc-400"
        onClick={() => window.location.reload()}
      >
        Refresh
      </Button>
    </div>
  )
}
