// Device enrollment credentials for the approve-first device gate.
// The pair {deviceId, secret} identifies this browser to the POS backend.
// NOTE: stored in localStorage (not an HttpOnly cookie) because Convex
// functions cannot read cookies — the device secret is a device identifier,
// not a staff credential; staff still authenticate with their PIN.

export type DeviceCredentials = {
  deviceId: string
  secret: string
}

const STORAGE_KEY = "pos-device"

export function getDeviceCredentials(): DeviceCredentials | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === null) return null
    const parsed = JSON.parse(raw) as Partial<DeviceCredentials>
    if (
      typeof parsed.deviceId === "string" &&
      typeof parsed.secret === "string" &&
      parsed.deviceId.length > 0 &&
      parsed.secret.length > 0
    ) {
      return { deviceId: parsed.deviceId, secret: parsed.secret }
    }
    return null
  } catch {
    return null
  }
}

export function setDeviceCredentials(creds: DeviceCredentials): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(creds))
  } catch {
    // Storage unavailable — device gate will treat as unenrolled
  }
}

export function clearDeviceCredentials(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}

// Mirrors convex/devices.ts deviceAllowsRoute — kept client-side so the
// route guard doesn't import server code.
export function deviceAllowsRoute(
  allowedRoutes: string[],
  pathname: string,
): boolean {
  return allowedRoutes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}
