import * as React from "react"
import {
  IconDashboard,
  IconPackage,
  IconReceipt,
  IconShoppingCart,
  IconTruck,
  IconUsers,
  IconWallet,
  IconBuildingWarehouse,
  IconCashRegister,
  IconInnerShadowTop,
  IconClipboardList,
  IconReceipt2,
  IconDeviceMobile,
  IconCash,
  IconTable,
  IconFileInvoice,
  IconHistory,
  IconCalculator,
  IconReportMoney,
  IconDevices,
  IconShieldLock,
} from "@tabler/icons-react"
import type { Icon } from "@tabler/icons-react"

import { useQuery } from "convex/react"
import { api } from "../../convex/_generated/api"
import { NavMain } from "@/components/nav-main"
import { NavUser } from "@/components/nav-user"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"

const data: { navMain: { title: string; url: string; icon: Icon }[] } = {
  navMain: [
    { title: "Dashboard", url: "/admin", icon: IconDashboard },
    { title: "Users", url: "/admin/users", icon: IconUsers },
    { title: "Products", url: "/admin/products", icon: IconPackage },
    { title: "Stock", url: "/admin/stock", icon: IconBuildingWarehouse },
    { title: "Suppliers", url: "/admin/suppliers", icon: IconTruck },
    { title: "Purchases", url: "/admin/purchases", icon: IconShoppingCart },
    { title: "Sales", url: "/admin/sales", icon: IconReceipt },
    { title: "Orders", url: "/admin/orders", icon: IconClipboardList },
    { title: "Bills", url: "/admin/bills", icon: IconReceipt2 },
    { title: "Payments", url: "/admin/payments", icon: IconCash },
    { title: "M-Pesa", url: "/admin/mpesa", icon: IconDeviceMobile },
    { title: "Tables", url: "/admin/tables", icon: IconTable },
    { title: "Shifts", url: "/admin/shifts", icon: IconCashRegister },
    { title: "Registers", url: "/admin/registers", icon: IconReportMoney },
    { title: "Expenses", url: "/admin/expenses", icon: IconWallet },
    { title: "Invoices", url: "/admin/invoices", icon: IconFileInvoice },
    { title: "Accounting", url: "/admin/accounting", icon: IconCalculator },
    { title: "Audit Logs", url: "/admin/auditlogs", icon: IconHistory }
  ],
}

// Super-admin-only entries — hidden from regular admin accounts.
const superAdminNav: { title: string; url: string; icon: Icon }[] = [
  { title: "Super Admin", url: "/admin/super-admin", icon: IconShieldLock },
  { title: "Allowed Devices", url: "/admin/allowed-devices", icon: IconDevices },
]

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const profile = useQuery(api.staff.myProfile)
  const user = {
    name: profile?.displayName ?? "Admin",
    email: profile?.username ?? "",
    avatar: "",
  }
  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              className="data-[slot=sidebar-menu-button]:p-1.5!"
            >
              <a href="/admin">
                <IconInnerShadowTop className="size-5!" />
                <span className="text-base font-semibold">Paradise XO</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain
          items={
            profile?.role === "super-admin"
              ? [...data.navMain, ...superAdminNav]
              : data.navMain
          }
        />
      </SidebarContent>
      <SidebarFooter>
        <NavUser user={user} />
      </SidebarFooter>
    </Sidebar>
  )
}
