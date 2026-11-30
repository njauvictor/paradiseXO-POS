import * as React from "react"
import { IconChevronDown, IconChevronUp } from "@tabler/icons-react"

import { cn } from "#/lib/utils"

interface ScrollListProps {
  children: React.ReactNode
  className?: string
  viewportClassName?: string
}

export function ScrollList({
  children,
  className,
  viewportClassName,
}: ScrollListProps) {
  const ref = React.useRef<HTMLDivElement>(null)

  const scroll = (direction: 1 | -1) => {
    ref.current?.scrollBy({ top: direction * 180, behavior: "smooth" })
  }

  return (
    <div className={cn("relative", className)}>
      <div
        ref={ref}
        className={cn(
          "overflow-y-auto overscroll-contain [scrollbar-width:thin]",
          viewportClassName,
        )}
      >
        {children}
      </div>
      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 z-10 flex flex-col gap-1">
        <button
          type="button"
          onClick={() => scroll(-1)}
          aria-label="Scroll up"
          className="size-6 rounded-md bg-zinc-100/95 border border-zinc-400 text-zinc-800 hover:bg-zinc-300 hover:text-zinc-900 flex items-center justify-center cursor-pointer shadow-md transition-colors"
        >
          <IconChevronUp className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => scroll(1)}
          aria-label="Scroll down"
          className="size-6 rounded-md bg-zinc-100/95 border border-zinc-400 text-zinc-800 hover:bg-zinc-300 hover:text-zinc-900 flex items-center justify-center cursor-pointer shadow-md transition-colors"
        >
          <IconChevronDown className="size-4" />
        </button>
      </div>
    </div>
  )
}
