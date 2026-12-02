import { createFileRoute, Link } from "@tanstack/react-router"
import {
  IconArrowRight,
  IconCash,
  IconClipboardList,
  IconGlassCocktail,
  IconLayoutDashboard,
  IconLogin,
  IconReportAnalytics,
  IconShield,
  IconUser,
} from "@tabler/icons-react"

export const Route = createFileRoute("/")({
  component: HomePage,
})

const PORTALS = [
  {
    to: "/admin",
    icon: IconLayoutDashboard,
    title: "Admin",
    desc: "Full back-office — sales, bills, stock, purchases, staff, accounting and audit logs.",
    accent: "text-emerald-400",
    chip: "border-emerald-500/30 bg-emerald-500/10",
  },
  {
    to: "/waiter",
    icon: IconGlassCocktail,
    title: "Waiter",
    desc: "Floor terminal — take orders, manage tables, request payments and track your shifts.",
    accent: "text-sky-400",
    chip: "border-sky-500/30 bg-sky-500/10",
  },
  {
    to: "/counter",
    icon: IconCash,
    title: "Counter",
    desc: "Dispatch orders, confirm payments, issue receipts and reconcile the till.",
    accent: "text-amber-400",
    chip: "border-amber-500/30 bg-amber-500/10",
  },
  {
    to: "/supervisor",
    icon: IconReportAnalytics,
    title: "Supervisor",
    desc: "Live floor oversight — orders, bills, staff activity and shift monitoring.",
    accent: "text-violet-400",
    chip: "border-violet-500/30 bg-violet-500/10",
  },
] as const

const FEATURES = [
  {
    icon: IconClipboardList,
    title: "Orders & dispatch",
    desc: "Waiter orders flow straight to the counter with automatic order slips.",
  },
  {
    icon: IconCash,
    title: "Payments & receipts",
    desc: "Split tenders, M-Pesa, tips and thermal receipts printed on confirmation.",
  },
  {
    icon: IconReportAnalytics,
    title: "Accounting",
    desc: "Gross & net profit, collections and daily breakdowns in real time.",
  },
  {
    icon: IconShield,
    title: "Full audit trail",
    desc: "Every sign-in, order, payment and edit logged — nothing is ever deleted.",
  },
]

function HomePage() {
  return (
    <div className="min-h-dvh bg-zinc-950 text-zinc-100">
      {/* Nav */}
      <header className="sticky top-0 z-40 border-b border-zinc-800/80 bg-zinc-950/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-xl bg-emerald-500 text-lg font-black text-zinc-950">
              P
            </span>
            <span className="text-base font-black tracking-tight">
              Paradise <span className="text-orange-400">XO</span> POS
            </span>
          </Link>
          <nav className="flex items-center gap-1.5 sm:gap-2">
            <div className="hidden items-center gap-1 md:flex">
              {PORTALS.map((p) => (
                <Link
                  key={p.to}
                  to={p.to}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-zinc-400 transition-colors hover:bg-zinc-800/70 hover:text-zinc-100 sm:px-3 sm:text-sm"
                >
                  {p.title}
                </Link>
              ))}
            </div>
            <Link
              to="/login"
              className="ml-1 flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-black text-zinc-950 shadow-lg shadow-emerald-500/20 transition-colors hover:bg-emerald-400 sm:text-sm"
            >
              <IconLogin className="size-4" />
              <span className="hidden sm:inline">Sign in</span>
            </Link>
          </nav>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: "url('/bar.webp')" }}
        />
        <div className="absolute inset-0 bg-zinc-950/80" />
        <div className="relative mx-auto flex w-full max-w-6xl flex-col items-center px-4 pb-14 pt-14 text-center sm:px-6 sm:pb-20 sm:pt-28">
          <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-[11px] font-black uppercase tracking-[0.2em] text-emerald-400">
            <span className="size-1.5 animate-pulse rounded-full bg-orange-400" />
            Point of sale · bars &amp; restaurants
          </span>
          <h1 className="max-w-3xl text-4xl font-black leading-[1.05] tracking-tight sm:text-6xl">
            Run your floor,{" "}
            <span className="text-orange-400">
              end to end.
            </span>
          </h1>
          <p className="mt-5 max-w-xl text-sm leading-relaxed text-zinc-400 sm:text-base">
            Orders, dispatch, payments, stock, accounting and audit — one
            terminal for the bar, one screen for the office.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/waiter"
              className="flex items-center gap-2 rounded-xl bg-orange-500 px-6 py-3 text-sm font-black text-zinc-950 shadow-xl shadow-orange-500/25 transition-colors hover:bg-orange-400"
            >
              Open POS
              <IconArrowRight className="size-4" />
            </Link>
            <Link
              to="/admin"
              className="flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900/70 px-6 py-3 text-sm font-black text-zinc-200 backdrop-blur transition-colors hover:border-zinc-500 hover:bg-zinc-800"
            >
              <IconUser className="size-4" />
              Staff login
            </Link>
          </div>
        </div>
      </section>

      {/* Portals */}
      <section className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-16">
        <div className="mb-8 text-center">
          <h2 className="text-2xl font-black tracking-tight sm:text-3xl">
            Choose your terminal
          </h2>
          <p className="mt-2 text-sm text-zinc-500">
            Each role gets its own PIN-locked workspace.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PORTALS.map((p) => (
            <Link
              key={p.to}
              to={p.to}
              className="group relative flex flex-col rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 transition-all hover:-translate-y-0.5 hover:border-zinc-600 hover:bg-zinc-900"
            >
              <span
                className={`mb-4 flex size-11 items-center justify-center rounded-xl border ${p.chip}`}
              >
                <p.icon className={`size-5 ${p.accent}`} />
              </span>
              <h3 className="text-base font-black">{p.title}</h3>
              <p className="mt-1.5 flex-1 text-xs leading-relaxed text-zinc-500">
                {p.desc}
              </p>
              <span className="mt-4 flex items-center gap-1 text-xs font-black text-zinc-400 transition-colors group-hover:text-orange-400">
                Open
                <IconArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      </section>

      {/* Features */}
      <section className="border-t border-zinc-800/70 bg-zinc-900/30">
        <div className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-8 px-4 py-14 sm:grid-cols-2 lg:grid-cols-4 sm:px-6">
          {FEATURES.map((f) => (
            <div key={f.title} className="flex flex-col gap-2.5">
              <f.icon className="size-5 text-orange-400" />
              <h3 className="text-sm font-black">{f.title}</h3>
              <p className="text-xs leading-relaxed text-zinc-500">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-zinc-800/70">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 px-4 py-6 text-xs text-zinc-600 sm:flex-row sm:px-6">
          <span className="font-bold text-zinc-500">
            Paradise XO POS
          </span>
          <div className="flex items-center gap-4">
            <Link to="/login" className="hover:text-zinc-300">
              Sign in
            </Link>
            <Link to="/signUp" className="hover:text-zinc-300">
              Create account
            </Link>
            <Link to="/password-reset" className="hover:text-zinc-300">
              Reset password
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
