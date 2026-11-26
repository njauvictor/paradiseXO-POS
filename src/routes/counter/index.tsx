import { Navigate, createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/counter/")({
  component: RouteComponent,
})

function RouteComponent() {
  return <Navigate to="/counter/dispatch" replace />
}
