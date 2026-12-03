import { useQuery } from 'convex/react'
import { DataTable } from '#/components/data-table'
import { api } from '../../../convex/_generated/api'
import { createFileRoute } from '@tanstack/react-router'
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute('/admin/users')({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.staff.listAccounts, {}),
    ]),
  component: RouteComponent,
})

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const accounts = useQuery(api.staff.listAccounts)

  if (profile === undefined || accounts === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin"].includes(profile.role)) {
    return <p className="p-6 text-muted-foreground">Admins only.</p>
  }
  return <DataTable data={accounts} />
}
