import { createFileRoute } from '@tanstack/react-router'
import { api } from '../../../convex/_generated/api'
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"
import { AdminPanel } from '#/components/AdminPanel'

export const Route = createFileRoute('/admin/')({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.admin.dashboard, {}),
    ]),
  component: RouteComponent,
})

function RouteComponent() {
  return <AdminPanel />
}
