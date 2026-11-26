import { ConvexReactClient } from "convex/react";

// Single shared Convex client — used by the root provider and by TanStack
// Router loaders that prefetch POS catalog data into the client's query
// cache before the screen mounts.
export const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL);
