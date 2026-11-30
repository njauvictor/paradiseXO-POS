import { Navigate, createFileRoute } from "@tanstack/react-router"

// Screens the counter can land back on after re-login.
const COUNTER_PATHS = new Set([
  "/counter/dispatch",
  "/counter/orders",
  "/counter/confirm",
  "/counter/confirmed",
  "/counter/bills",
  "/counter/order",
  "/counter/shift",
])

export const Route = createFileRoute("/counter/")({
  component: RouteComponent,
})

function RouteComponent() {
  let target = "/counter/dispatch"
  try {
    const saved = window.localStorage.getItem("pos:last-path:counter")
    if (saved !== null && COUNTER_PATHS.has(saved)) target = saved
  } catch {
    // Storage unavailable — fall back to dispatch
  }
  return <Navigate to={target} replace />
}
