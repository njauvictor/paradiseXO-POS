import { useQuery } from "convex/react"
import { Link, createFileRoute, Navigate } from "@tanstack/react-router"
import {
  IconDevices,
  IconShieldLock,
  IconUsers,
} from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

export const Route = createFileRoute("/admin/super-admin")({
  component: RouteComponent,
})

const SECTIONS = [
  {
    to: "/admin/allowed-devices",
    icon: IconDevices,
    title: "Allowed Devices",
    desc: "Approve, restrict and revoke POS devices. Grant route access per device and bind devices to specific staff PINs.",
  },
  {
    to: "/admin/users",
    icon: IconUsers,
    title: "Users & Roles",
    desc: "Manage staff accounts and assign roles — including the admin and super-admin roles.",
  },
] as const

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)

  if (profile === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center p-12 text-sm text-zinc-500">
        Loading…
      </div>
    )
  }

  if (profile === null || profile.role !== "super-admin") {
    return <Navigate to="/admin" replace />
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-6 p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <div className="flex size-11 items-center justify-center rounded-xl bg-zinc-900 text-white">
          <IconShieldLock className="size-5" />
        </div>
        <div>
          <h1 className="text-xl font-black text-zinc-900">Super Admin</h1>
          <p className="text-sm text-zinc-500">
            Root-level controls — device access, staff roles and security.
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SECTIONS.map((s) => (
          <Link key={s.to} to={s.to} className="group">
            <Card className="h-full border-zinc-200 transition-colors group-hover:border-emerald-400 group-hover:bg-emerald-50/40">
              <CardHeader className="pb-2">
                <div className="flex items-center gap-3">
                  <div className="flex size-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600 group-hover:bg-emerald-600 group-hover:text-white">
                    <s.icon className="size-5" />
                  </div>
                  <CardTitle className="text-sm font-black text-zinc-900">
                    {s.title}
                  </CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-xs leading-relaxed text-zinc-500">{s.desc}</p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  )
}
