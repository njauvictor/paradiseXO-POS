import { createRouter as createTanStackRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: 'intent',
    // Loaders only warm the Convex query cache — useQuery subscriptions stay
    // live regardless — so re-running them on every hover/navigation is
    // wasted bandwidth on slow connections. Keep prefetches fresh for a
    // minute instead of zero.
    defaultPreloadStaleTime: 60_000,
    defaultStaleTime: 60_000,
  })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
