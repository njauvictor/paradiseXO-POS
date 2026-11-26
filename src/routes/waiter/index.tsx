import { Navigate, createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/waiter/")({
  component: RouteComponent,
})

function RouteComponent() {
  return <Navigate to="/waiter/floor" replace />
}
