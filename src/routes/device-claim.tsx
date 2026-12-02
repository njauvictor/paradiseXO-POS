import * as React from "react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useMutation } from "convex/react"
import { IconShieldCheck } from "@tabler/icons-react"

import { api } from "../../convex/_generated/api"
import { setDeviceCredentials } from "#/lib/device"

// One-click device claim: /device-claim?deviceId=…&secret=… verifies the
// pair against the backend and stores it — used to recover a browser whose
// device secret was lost, without needing dev-tools console access.
export const Route = createFileRoute("/device-claim")({
  component: RouteComponent,
  validateSearch: (search: Record<string, unknown>) => ({
    deviceId: typeof search.deviceId === "string" ? search.deviceId : "",
    secret: typeof search.secret === "string" ? search.secret : "",
  }),
})

function RouteComponent() {
  const navigate = useNavigate()
  const { deviceId, secret } = Route.useSearch()
  const verifyDevice = useMutation(api.devices.verifyDevice)
  const [state, setState] = React.useState<
    "working" | "ok" | "invalid" | "missing"
  >("working")

  React.useEffect(() => {
    if (deviceId === "" || secret === "") {
      setState("missing")
      return
    }
    let cancelled = false
    void verifyDevice({ deviceId, secret })
      .then((device) => {
        if (cancelled) return
        if (device === null) {
          setState("invalid")
          return
        }
        setDeviceCredentials({ deviceId, secret })
        setState("ok")
        window.setTimeout(() => void navigate({ to: "/", replace: true }), 800)
      })
      .catch(() => {
        if (!cancelled) setState("invalid")
      })
    return () => {
      cancelled = true
    }
  }, [deviceId, secret, verifyDevice, navigate])

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-zinc-100 p-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border border-zinc-300 bg-white text-emerald-600 shadow-sm">
        <IconShieldCheck className="size-7" />
      </div>
      <h1 className="text-lg font-black text-zinc-900">
        {state === "ok"
          ? "Device linked"
          : state === "invalid"
            ? "Invalid device credentials"
            : state === "missing"
              ? "Missing device credentials"
              : "Linking this device…"}
      </h1>
      <p className="max-w-xs text-sm text-zinc-500">
        {state === "ok"
          ? "This browser is now registered. Redirecting…"
          : state === "invalid"
            ? "These credentials don't match any registered device. Ask an administrator for a fresh claim link."
            : state === "missing"
              ? "The link is incomplete — it needs deviceId and secret parameters."
              : "Verifying with the server…"}
      </p>
      {state === "invalid" || state === "missing" ? (
        <button
          className="text-xs font-bold text-emerald-700 underline"
          onClick={() =>
            void navigate({
              to: "/device-enrollment",
              search: { revoked: undefined },
            })
          }
        >
          Register this device instead
        </button>
      ) : null}
    </div>
  )
}
