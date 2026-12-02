import { PosScreen } from '#/components/PosScreen'
import { DeviceGate } from '#/components/DeviceGate'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/supervisor/')({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <DeviceGate>
      <PosScreen title="Supervisor POS" role="supervisor">
        Supervisor screen coming soon.
      </PosScreen>
    </DeviceGate>
  );
}
