import { lazy, Suspense } from 'react'
import { createFileRoute } from '@tanstack/react-router'

const AdminPanel = lazy(() =>
  import('#/components/AdminPanel').then((m) => ({ default: m.AdminPanel })),
)

export const Route = createFileRoute('/admin/')({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <Suspense
      fallback={
        <p className="p-6 text-sm text-muted-foreground">Loading…</p>
      }
    >
      <AdminPanel />
    </Suspense>
  )
}
