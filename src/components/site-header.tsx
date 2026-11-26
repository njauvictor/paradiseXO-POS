import { useQuery } from "convex/react"
import { useRouterState } from "@tanstack/react-router"

import { api } from "../../convex/_generated/api"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"

export function SiteHeader() {
  const pathname = useRouterState({
    select: (s) => s.location.pathname,
  })
  const profile = useQuery(api.staff.myProfile)
  const segment = pathname.split("/").filter(Boolean).pop() ?? ""
  const title =
    segment === ""
      ? "Dashboard"
      : segment
          .split("-")
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(" ")
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  })
  return (
    <header className="flex min-h-(--header-height) shrink-0 items-center gap-2 border-b py-3 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:min-h-(--header-height)">
      <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator
          orientation="vertical"
          className="mx-2 data-[orientation=vertical]:h-4"
        />
        <h1 className="text-base font-medium">{title}</h1>
        <div className="ml-auto flex items-center gap-3">
          <span className="hidden text-sm text-muted-foreground sm:inline">
            {today}
          </span>
          <div className="flex items-center gap-2">
            <Avatar className="size-7">
              <AvatarFallback className="text-[10px] font-bold">
                {(profile?.displayName ?? profile?.username ?? "A")
                  .slice(0, 2)
                  .toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <span className="text-sm font-semibold">
              {profile?.displayName ?? profile?.username ?? "Admin"}
            </span>
          </div>
        </div>
      </div>
    </header>
  )
}
