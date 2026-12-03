// Prefetch Convex queries from a TanStack Router loader so the page's
// useQuery subscriptions resolve from the client's query cache on mount —
// the page renders with data instead of a "Loading…" flash.
//
// Client-side only: Convex Auth tokens live in the browser, so there is
// nothing for the server to authenticate against during SSR. Query
// failures are swallowed — the page's own useQuery remains the source of
// truth and will surface any real error.
export async function prefetchQueries(
  queries: (() => Promise<unknown>)[],
): Promise<void> {
  if (typeof window === "undefined" || queries.length === 0) return
  await Promise.allSettled(queries.map((q) => q()))
}
