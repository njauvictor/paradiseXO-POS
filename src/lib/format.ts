// Money is stored as integer cents everywhere in Convex. Displayed in KES.
export function formatCents(cents: number | undefined | null): string {
  if (cents === undefined || cents === null) return "—"
  return `KSh ${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

// Parse a user-entered KES amount ("1,250.50", "KSh 300") into integer cents.
export function parseCents(input: string): number | null {
  const n = Number(input.replace(/[^\d.-]/g, ""))
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

export function formatDateTime(ts: number | undefined | null): string {
  if (ts === undefined || ts === null) return "—"
  return new Date(ts).toLocaleString()
}

export function formatDate(ts: number | undefined | null): string {
  if (ts === undefined || ts === null) return "—"
  return new Date(ts).toLocaleDateString()
}
