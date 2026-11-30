import * as React from "react"

import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

// "all" or an hour-of-day string "0".."23".
export type HourFilter = "all" | string

export type DateHourValue = {
  // Picked days ("YYYY-MM-DD", local) for the From / To endpoints.
  customDateFrom: string
  customDateTo: string
  // Optional hour bounds for each endpoint. With no dates picked they
  // act as a daily time window instead.
  fromHour: HourFilter
  toHour: HourFilter
}

export const DEFAULT_DATE_HOUR: DateHourValue = {
  customDateFrom: "",
  customDateTo: "",
  fromHour: "all",
  toHour: "all",
}

const HOURS = Array.from({ length: 24 }, (_, h) => h)

function hourLabel(h: number): string {
  return `${String(h).padStart(2, "0")}:00`
}

// Local "YYYY-MM-DD" for an epoch-ms timestamp.
export function localDateKey(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const dd = String(d.getDate()).padStart(2, "0")
  return `${d.getFullYear()}-${mm}-${dd}`
}

function parseLocalDate(key: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (m === null) return undefined
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

function formatLocalDate(key: string): string {
  const d = parseLocalDate(key)
  if (d === undefined) return ""
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "2-digit",
  })
}

function dayAtHour(key: string, hour: HourFilter, endOfHour: boolean) {
  const d = parseLocalDate(key)
  if (d === undefined) return undefined
  if (endOfHour) {
    const h = hour === "all" ? 23 : Number(hour)
    d.setHours(h, 59, 59, 999)
  } else {
    const h = hour === "all" ? 0 : Number(hour)
    d.setHours(h, 0, 0, 0)
  }
  return d.getTime()
}

// True when `ts` falls inside the picked range. Semantics:
//  - both dates set  → ts between from-date(+fromHour) and to-date(+toHour)
//  - from date only  → ts on/after that date at fromHour
//  - to date only    → ts on/before that date at toHour
//  - no dates        → daily hour window between fromHour and toHour
//    (supports overnight windows like 22:00 → 06:00)
export function matchesDateHour(ts: number, v: DateHourValue): boolean {
  const hasFromDay = v.customDateFrom !== ""
  const hasToDay = v.customDateTo !== ""

  if (hasFromDay) {
    const lower = dayAtHour(v.customDateFrom, v.fromHour, false)
    if (lower !== undefined && ts < lower) return false
  }
  if (hasToDay) {
    const upper = dayAtHour(v.customDateTo, v.toHour, true)
    if (upper !== undefined && ts > upper) return false
  }

  if (!hasFromDay && !hasToDay) {
    const fromH = v.fromHour === "all" ? 0 : Number(v.fromHour)
    const toH = v.toHour === "all" ? 23 : Number(v.toHour)
    if (fromH !== 0 || toH !== 23) {
      const h = new Date(ts).getHours()
      const ok =
        fromH <= toH ? h >= fromH && h <= toH : h >= fromH || h <= toH
      if (!ok) return false
    }
  }
  return true
}

export function hasDateHourFilter(v: DateHourValue): boolean {
  return (
    v.customDateFrom !== "" ||
    v.customDateTo !== "" ||
    v.fromHour !== "all" ||
    v.toHour !== "all"
  )
}

// Epoch-ms bounds for server-side queries. Only date endpoints produce
// bounds — a bare hour window is a daily filter and can't be a range.
export function dateHourBounds(v: DateHourValue): {
  after?: number
  before?: number
} {
  return {
    after:
      v.customDateFrom !== ""
        ? dayAtHour(v.customDateFrom, v.fromHour, false)
        : undefined,
    before:
      v.customDateTo !== ""
        ? dayAtHour(v.customDateTo, v.toHour, true)
        : undefined,
  }
}

// "dark" matches the POS screens; "light" matches the admin theme.
export type DateHourVariant = "dark" | "light"

const triggerClassFor = (variant: DateHourVariant) =>
  variant === "dark"
    ? "h-9 rounded-xl bg-white border-zinc-300 text-xs font-bold text-zinc-800"
    : "h-8 rounded-lg border-input bg-background text-xs font-medium text-foreground"
const contentClassFor = (variant: DateHourVariant) =>
  variant === "dark"
    ? "bg-white border-zinc-300 text-zinc-900"
    : "border-border bg-popover text-popover-foreground"
const labelClassFor = (variant: DateHourVariant) =>
  variant === "dark" ? "text-zinc-500" : "text-muted-foreground"

function endpointLabel(dateKey: string, hour: HourFilter): string {
  const d = formatLocalDate(dateKey)
  const t = hour !== "all" ? ` ${hourLabel(Number(hour))}` : ""
  return `${d === "" ? "…" : d}${t}`
}

// One endpoint picker: a button showing "From 25 Nov · 14:00" style label
// that opens a single-day calendar + that endpoint's hour selector.
function EndpointPicker({
  label,
  placeholder,
  dateKey,
  hour,
  variant,
  compact = false,
  onDate,
  onHour,
  onClear,
}: {
  label: string
  placeholder: string
  dateKey: string
  hour: HourFilter
  variant: DateHourVariant
  compact?: boolean
  onDate: (key: string) => void
  onHour: (v: HourFilter) => void
  onClear: () => void
}) {
  const [open, setOpen] = React.useState(false)
  const selected = parseLocalDate(dateKey)
  const hasValue = dateKey !== "" || hour !== "all"
  const display =
    dateKey !== "" || hour !== "all"
      ? `${endpointLabel(dateKey, hour)}`
      : placeholder
  const triggerClass = triggerClassFor(variant)
  const contentClass = contentClassFor(variant)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className={`${
            compact
              ? "h-8 rounded-lg bg-white border-zinc-300 text-[11px] font-bold text-zinc-800"
              : triggerClass
          } w-full justify-start gap-1.5 font-normal ${compact ? "sm:w-36" : "sm:w-44"}`}
        >
          <span
            className={`shrink-0 text-[10px] font-black uppercase tracking-wide ${labelClassFor(variant)}`}
          >
            {label}
          </span>
          <span className="truncate">{display}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className={`max-h-[var(--radix-popover-content-available-height)] w-auto overflow-y-auto border p-3 ${contentClass}`}
      >
        <Calendar
          mode="single"
          captionLayout="dropdown"
          selected={selected}
          onSelect={(d) => onDate(d === undefined ? "" : localDateKey(d.getTime()))}
          className={variant === "dark" ? "rounded-lg text-zinc-900" : "rounded-lg"}
        />

        <div
          className={`mt-3 flex items-center gap-2 border-t pt-3 ${
            variant === "dark" ? "border-zinc-300" : "border-border"
          }`}
        >
          <span
            className={`w-8 shrink-0 text-[11px] font-black uppercase tracking-wide ${labelClassFor(variant)}`}
          >
            Time
          </span>
          <Select value={hour} onValueChange={onHour}>
            <SelectTrigger className={`${triggerClass} w-full`}>
              <SelectValue placeholder="Any time" />
            </SelectTrigger>
            <SelectContent className={contentClass}>
              <SelectItem value="all">Any time</SelectItem>
              {HOURS.map((h) => (
                <SelectItem key={h} value={String(h)}>
                  {hourLabel(h)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hasValue ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={`h-8 shrink-0 px-2 text-[11px] font-black ${
                variant === "dark"
                  ? "text-zinc-600 hover:text-zinc-900"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              onClick={onClear}
            >
              Clear
            </Button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}

// Two side-by-side pickers — From and To — each with its own calendar and
// hour selector, shared by the bill and order filter bars.
export function DateHourControls({
  value,
  onChange,
  variant = "dark",
  label,
  compact = false,
}: {
  value: DateHourValue
  onChange: (patch: Partial<DateHourValue>) => void
  variant?: DateHourVariant
  // Optional group caption rendered before the From picker (e.g. "Ordered").
  label?: string
  compact?: boolean
}) {
  const hasAny = hasDateHourFilter(value)
  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      {label !== undefined ? (
        <span
          className={`text-[10px] font-black uppercase tracking-wide ${labelClassFor(variant)}`}
        >
          {label}
        </span>
      ) : null}
      <EndpointPicker
        label="From"
        placeholder="Any start"
        dateKey={value.customDateFrom}
        hour={value.fromHour}
        variant={variant}
        compact={compact}
        onDate={(customDateFrom) => onChange({ customDateFrom })}
        onHour={(fromHour) => onChange({ fromHour })}
        onClear={() =>
          onChange({ customDateFrom: "", fromHour: "all" })
        }
      />
      <EndpointPicker
        label="To"
        placeholder="Any end"
        dateKey={value.customDateTo}
        hour={value.toHour}
        variant={variant}
        compact={compact}
        onDate={(customDateTo) => onChange({ customDateTo })}
        onHour={(toHour) => onChange({ toHour })}
        onClear={() => onChange({ customDateTo: "", toHour: "all" })}
      />
      {hasAny ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={`h-8 px-2 text-[11px] font-black ${
            variant === "dark"
              ? "text-zinc-600 hover:text-zinc-900"
              : "text-muted-foreground hover:text-foreground"
          }`}
          onClick={() => onChange(DEFAULT_DATE_HOUR)}
        >
          Reset
        </Button>
      ) : null}
    </div>
  )
}
