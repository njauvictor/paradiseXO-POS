import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { Navigate, useLocation } from "@tanstack/react-router"
import { IconDeviceMobileOff, IconShieldLock } from "@tabler/icons-react"

import { api } from "../../convex/_generated/api"
import {
  clearDeviceCredentials,
  deviceAllowsRoute,
  getDeviceCredentials,
  type DeviceCredentials,
} from "#/lib/device"
import { Button } from "@/components/ui/button"

// Paths that must stay reachable before a device is approved — both are
// protected by super-admin Convex Auth, so they double as the bootstrap
// path for approving the first device from an unenrolled terminal.
const DEVICE_GATE_EXEMPT_PREFIXES = [
  "/admin/allowed-devices",
  "/admin/super-admin",
]

function GateShell({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode
  title: string
  children?: React.ReactNode
}) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-zinc-100 p-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border border-zinc-300 bg-white text-zinc-500 shadow-sm">
        {icon}
      </div>
      <h1 className="text-lg font-black text-zinc-900">{title}</h1>
      {children}
    </div>
  )
}

export function DeviceGate({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation()
  const verifyDevice = useMutation(api.devices.verifyDevice)

  // undefined = credentials not read yet (SSR / first client render),
  // null = no credentials stored, object = enrolled device.
  const [creds, setCreds] = React.useState<
    DeviceCredentials | null | undefined
  >(undefined)
  const [secretValid, setSecretValid] = React.useState<boolean | null>(null)
  const [verifyFailed, setVerifyFailed] = React.useState(false)
  const [verifyNonce, setVerifyNonce] = React.useState(0)

  // Read credentials only after mount — keeps SSR and hydration identical.
  React.useEffect(() => {
    setCreds(getDeviceCredentials())
  }, [])

  const live = useQuery(
    api.devices.deviceAccess,
    creds != null ? { deviceId: creds.deviceId } : "skip",
  )

  // Cryptographic secret check + lastSeen heartbeat. Retries via nonce.
  React.useEffect(() => {
    if (creds == null) return
    let cancelled = false
    setSecretValid(null)
    setVerifyFailed(false)
    void verifyDevice({ deviceId: creds.deviceId, secret: creds.secret })
      .then((device) => {
        if (!cancelled) setSecretValid(device !== null)
      })
      .catch(() => {
        if (!cancelled) setVerifyFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [creds, verifyDevice, verifyNonce])

  const retryVerify = () => setVerifyNonce((n) => n + 1)

  if (DEVICE_GATE_EXEMPT_PREFIXES.some((p) => pathname.startsWith(p))) {
    return <>{children}</>
  }

  if (creds === undefined) {
    return (
      <GateShell
        icon={<IconShieldLock className="size-7" />}
        title="Verifying device…"
      />
    )
  }

  if (creds === null) {
    return <Navigate to="/device-enrollment" search={{ revoked: undefined }} replace />
  }

  if (verifyFailed) {
    return (
      <GateShell
        icon={<IconShieldLock className="size-7" />}
        title="Couldn't verify this device"
      >
        <p className="max-w-xs text-sm text-zinc-500">
          The connection to the server failed while checking this device.
          Check your network and try again.
        </p>
        <Button variant="outline" className="mt-2" onClick={retryVerify}>
          Retry
        </Button>
      </GateShell>
    )
  }

  if (secretValid === null || live === undefined) {
    return (
      <GateShell
        icon={<IconShieldLock className="size-7" />}
        title="Verifying device…"
      />
    )
  }

  if (!secretValid || live === null) {
    // Credentials no longer match any device — forget them and re-enroll.
    clearDeviceCredentials()
    return <Navigate to="/device-enrollment" search={{ revoked: undefined }} replace />
  }

  if (live.status === "pending") {
    return <Navigate to="/device-pending" replace />
  }

  if (live.status === "revoked") {
    return (
      <GateShell
        icon={<IconDeviceMobileOff className="size-7" />}
        title="This device has been revoked"
      >
        <p className="max-w-xs text-sm text-zinc-500">
          An administrator revoked access for &quot;{live.deviceName}&quot;.
          Contact your supervisor, or register this device again.
        </p>
        <Button
          variant="outline"
          className="mt-2"
          onClick={() => {
            clearDeviceCredentials()
            window.location.href = "/device-enrollment"
          }}
        >
          Register this device again
        </Button>
      </GateShell>
    )
  }

  if (!deviceAllowsRoute(live.allowedRoutes, pathname)) {
    return (
      <GateShell
        icon={<IconShieldLock className="size-7" />}
        title="Access denied on this device"
      >
        <p className="max-w-xs text-sm text-zinc-500">
          &quot;{live.deviceName}&quot; is not authorized for{" "}
          <span className="font-mono font-bold">{pathname}</span>. Ask an
          administrator to grant this route in Allowed Devices.
        </p>
      </GateShell>
    )
  }

  return <>{children}</>
}
