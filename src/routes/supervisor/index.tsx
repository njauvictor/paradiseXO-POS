import { PosScreen } from '#/components/PosScreen'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/supervisor/')({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <PosScreen title="Supervisor POS" role="supervisor">
      Supervisor screen coming soon.
    </PosScreen>
  );
}
