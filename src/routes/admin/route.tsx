import type { CSSProperties } from 'react'
import {
  Authenticated,
  AuthLoading,
  Unauthenticated,
  useQuery,
} from 'convex/react'
import { Navigate, createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { api } from '../../../convex/_generated/api'
import { AppSidebar } from '#/components/app-sidebar'
import { SiteHeader } from '#/components/site-header'
import { Toaster } from '@/components/ui/sonner'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { requireAdmin } from '#/lib/server/admin-auth'
import { DeviceGate } from '#/components/DeviceGate'
import { convex } from '#/lib/convexClient'
import { prefetchQueries } from '#/lib/prefetch'

export const Route = createFileRoute('/admin')({
  loader: () =>
    // Warm the staff profile — every admin page gates its data queries on
    // this role, so resolving it up front removes a serial round-trip.
    prefetchQueries([() => convex.query(api.staff.myProfile, {})]),
  beforeLoad: async () => {
    try {
      const admin = await requireAdmin()
      return { admin }
    } catch (error) {
      if (error instanceof Error && error.message === 'UNAUTHORIZED') {
        throw redirect({ to: '/login' })
      }
      if (error instanceof Error && error.message === 'FORBIDDEN') {
        throw redirect({ to: '/' })
      }
      throw error
    }
  },
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <>
      <AuthLoading>
        <div className="flex-1 grid place-items-center">
          <p className="text-sm text-muted-foreground">Loading…</p>
        </div>
      </AuthLoading>
      <Unauthenticated>
        <Navigate to="/login" />
      </Unauthenticated>
      <Authenticated>
        <AdminGuard>
          <DeviceGate>
            <AdminShell />
          </DeviceGate>
        </AdminGuard>
      </Authenticated>
    </>
  )
}

// Render-time enforcement: /admin requires an authenticated admin or
// super-admin. beforeLoad covers client-side navigations; this covers
// direct loads where beforeLoad may have been skipped on the server.
function AdminGuard({ children }: { children: React.ReactNode }) {
  const profile = useQuery(api.staff.myProfile)
  if (profile === undefined) {
    return (
      <div className="flex-1 grid place-items-center">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    )
  }
  if (profile === null || !['admin', 'super-admin'].includes(profile.role)) {
    return <Navigate to="/" />
  }
  return <>{children}</>
}

function AdminShell() {
  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "calc(var(--spacing) * 56)",
          "--header-height": "calc(var(--spacing) * 10)",
        } as CSSProperties
      }
    >
      <AppSidebar variant="inset" />
      <SidebarInset>
        <SiteHeader />
        <main className="min-w-0 flex-1 overflow-auto py-4 h-[calc(100dvh-4rem)] lg:h-[calc(100dvh-5rem)]">
          <div className="flex h-full w-full min-w-0 [&>*]:min-w-0">
            <Outlet />
          </div>
          <Toaster />
        </main>
      </SidebarInset>
    </SidebarProvider>
  )
}
