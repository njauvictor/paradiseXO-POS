import { createFileRoute, Link } from "@tanstack/react-router"
import {
  IconArrowRight,
  IconCash,
  IconGlassCocktail,
  IconLogin,
  IconReportAnalytics,
  IconUser,
} from "@tabler/icons-react"

export const Route = createFileRoute("/")({
  component: HomePage,
})

const PORTALS = [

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
       
          <h1 className="max-w-3xl text-4xl font-black leading-[1.05] tracking-tight sm:text-6xl">
           
            <span className="text-orange-400 mr-2">
            ParadiseXO 
            </span>
            POS 
          </h1>
          
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/waiter"
              className="flex items-center gap-2 rounded-xl bg-orange-500 px-6 py-3 text-sm font-black text-zinc-950 shadow-xl shadow-orange-500/25 transition-colors hover:bg-orange-400"
            >
             Waiter POS
              <IconArrowRight className="size-4" />
            </Link>
            <Link
              to="/counter"
              className="flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900/70 px-6 py-3 text-sm font-black text-zinc-200 backdrop-blur transition-colors hover:border-zinc-500 hover:bg-zinc-800"
            >
              
              Counter POS
              <IconArrowRight className="size-4" />
            </Link>
       
          </div>
        </div>
      </section>

 
      {/* Footer */}
      <footer className="text-center mx-auto w-full border-t border-zinc-800/70 ">
        <div className="text-center mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 px-4 py-6 text-xs text-zinc-600 sm:flex-row sm:px-6">
          <span className="font-bold text-zinc-500  ">
            Paradise XO POS © 2026
          </span>

        </div>
      </footer>
    </div>
  )
}
