import { createFileRoute } from "@tanstack/react-router"
import { MyShiftScreen } from "#/components/pos/MyShiftScreen"

export const Route = createFileRoute("/counter/shift")({
  component: RouteComponent,
})

function RouteComponent() {
  return <MyShiftScreen station="counter" />
}
