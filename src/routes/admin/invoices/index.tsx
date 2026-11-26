import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import {
  IconDotsVertical,
  IconPlus,
  IconTrash,
  IconSend,
  IconCurrencyDollar,
  IconFileInvoice,
} from "@tabler/icons-react"
import { createFileRoute } from "@tanstack/react-router"

import { api } from "../../../../convex/_generated/api"
import type { Id } from "../../../../convex/_generated/dataModel"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import { formatCents, formatDateTime } from "#/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"

// ── Types ─────────────────────────────────────────────────────────────────────
type Invoice = {
  _id: Id<"invoices">
  invoiceNumber: string
  customerName: string
  saleId?: Id<"sales">
  totalCents: number
  status: "draft" | "sent" | "paid" | "void"
  issuedByName: string
  dueAt?: number
  paidAt?: number
  note?: string
  _creationTime: number
}

type Customer = {
  _id: Id<"customers">
  name: string
  phone?: string
  isActive: boolean
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const STATUS_LABEL: Record<Invoice["status"], string> = {
  draft: "Draft",
  sent: "Sent",
  paid: "Paid",
  void: "Void",
}

const STATUS_VARIANT: Record<
  Invoice["status"],
  "default" | "secondary" | "destructive" | "outline"
> = {
  draft: "outline",
  sent: "secondary",
  paid: "default",
  void: "destructive",
}

function StatusBadge({ status }: { status: Invoice["status"] }) {
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

// ── Route ─────────────────────────────────────────────────────────────────────
export const Route = createFileRoute("/admin/invoices/")({
  component: RouteComponent,
})

// ── Component ─────────────────────────────────────────────────────────────────
function RouteComponent() {
  // ── Data ──────────────────────────────────────────────────────────────────
  const profile = useQuery(api.staff.myProfile)
  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)

  const invoices = useQuery(
    api.ops.listInvoices,
    canManage ? { limit: 300 } : "skip",
  )

  const customers = useQuery(
    api.ops.listCustomers,
    canManage ? {} : "skip",
  )

  // ── Loading / access guard ─────────────────────────────────────────────────
  if (profile === undefined || (canManage && invoices === undefined)) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (
    profile === null ||
    !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)
  ) {
    return (
      <p className="p-6 text-muted-foreground">
        Invoices require admin, supervisor or store access.
      </p>
    )
  }

  return (
    <InvoicesView invoices={invoices ?? []} customers={customers ?? []} />
  )
}

// ── Inner view (extracted so hooks are not conditional) ───────────────────────
function InvoicesView({
  invoices,
  customers,
}: {
  invoices: Invoice[]
  customers: Customer[]
}) {
  // ── Mutations ──────────────────────────────────────────────────────────────
  const createInvoice = useMutation(api.ops.createInvoice)
  const setInvoiceStatus = useMutation(api.ops.setInvoiceStatus)

  // ── UI State ───────────────────────────────────────────────────────────────
  const [statusFilter, setStatusFilter] = React.useState("all")
  const [searchQuery, setSearchQuery] = React.useState("")

  // Create dialog
  const [createOpen, setCreateOpen] = React.useState(false)
  const [customerMode, setCustomerMode] = React.useState<"existing" | "new">("existing")
  const [customerId, setCustomerId] = React.useState("")
  const [customerName, setCustomerName] = React.useState("")
  const [amount, setAmount] = React.useState("")
  const [note, setNote] = React.useState("")
  const [dueAt, setDueAt] = React.useState("")
  const [createError, setCreateError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  // ── Derived data ──────────────────────────────────────────────────────────
  const filtered = invoices.filter((inv) => {
    if (statusFilter !== "all" && inv.status !== statusFilter) return false
    if (searchQuery.trim() !== "") {
      const q = searchQuery.trim().toLowerCase()
      if (
        !inv.customerName.toLowerCase().includes(q) &&
        !inv.invoiceNumber.toLowerCase().includes(q)
      )
        return false
    }
    return true
  })

  // ── Handlers ──────────────────────────────────────────────────────────────
  const openCreate = () => {
    setCustomerMode("existing")
    setCustomerId("")
    setCustomerName("")
    setAmount("")
    setNote("")
    setDueAt("")
    setCreateError(null)
    setCreateOpen(true)
  }

  const submitCreate = async () => {
    setCreateError(null)
    setPending(true)
    try {
      const totalCents = Math.round(Number(amount) * 100)
      if (!Number.isFinite(totalCents) || totalCents <= 0) {
        setCreateError("Enter a valid total greater than 0")
        return
      }

      let resolvedName = customerName.trim()
      let resolvedCustomerId: Id<"customers"> | undefined

      if (customerMode === "existing") {
        const c = customers.find((x) => x._id === customerId)
        if (c === undefined) {
          setCreateError("Choose a customer from the list")
          return
        }
        resolvedName = c.name
        resolvedCustomerId = c._id
      } else {
        if (resolvedName === "") {
          setCreateError("Enter the customer name")
          return
        }
      }

      await createInvoice({
        customerId: resolvedCustomerId,
        customerName: resolvedName,
        totalCents,
        note: note.trim() || undefined,
        dueAt: dueAt === "" ? undefined : new Date(dueAt).getTime(),
      })
      toast.success("Invoice created")
      setCreateOpen(false)
    } catch (cause) {
      const msg = errorText(cause)
      setCreateError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const handleSetStatus = (
    inv: Invoice,
    status: Invoice["status"],
    label: string,
  ) => {
    void setInvoiceStatus({ invoiceId: inv._id, status })
      .then(() => toast.success(`${inv.invoiceNumber} ${label}`))
      .catch((c) => toast.error(errorText(c)))
  }

  // ── Columns ───────────────────────────────────────────────────────────────
  const columns = React.useMemo<EntityColumnDef<Invoice>[]>(
    () => [
      {
        accessorKey: "invoiceNumber",
        header: "Invoice #",
        cell: ({ row }) => (
          <span className="font-mono text-xs">{row.original.invoiceNumber}</span>
        ),
      },
      { accessorKey: "customerName", header: "Customer" },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: "totalCents",
        header: "Total",
        cell: ({ row }) => (
          <span className="font-medium">{formatCents(row.original.totalCents)}</span>
        ),
      },
      { accessorKey: "issuedByName", header: "Issued by" },
      {
        accessorKey: "dueAt",
        header: "Due date",
        cell: ({ row }) =>
          row.original.dueAt !== undefined
            ? new Date(row.original.dueAt).toLocaleDateString("en-KE")
            : "—",
      },
      {
        accessorKey: "paidAt",
        header: "Paid on",
        cell: ({ row }) =>
          row.original.paidAt !== undefined
            ? new Date(row.original.paidAt).toLocaleDateString("en-KE")
            : "—",
      },
      {
        accessorKey: "_creationTime",
        header: "Created",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const inv = row.original
          const isDraft = inv.status === "draft"
          const isSent = inv.status === "sent"
          const isVoid = inv.status === "void"
          const isPaid = inv.status === "paid"

          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="flex size-8 text-muted-foreground data-[state=open]:bg-muted"
                  size="icon"
                >
                  <IconDotsVertical />
                  <span className="sr-only">Open menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {/* Draft → Sent */}
                {isDraft ? (
                  <DropdownMenuItem
                    onClick={() =>
                      handleSetStatus(inv, "sent", "marked as sent")
                    }
                  >
                    <IconSend className="size-4" /> Mark sent
                  </DropdownMenuItem>
                ) : null}

                {/* Draft or Sent → Paid */}
                {(isDraft || isSent) ? (
                  <DropdownMenuItem
                    onClick={() =>
                      handleSetStatus(inv, "paid", "marked as paid")
                    }
                  >
                    <IconCurrencyDollar className="size-4" /> Mark paid
                  </DropdownMenuItem>
                ) : null}

                {/* Paid → reopen as sent */}
                {isPaid ? (
                  <DropdownMenuItem
                    onClick={() => handleSetStatus(inv, "sent", "reopened")}
                  >
                    <IconFileInvoice className="size-4" /> Reopen (unpay)
                  </DropdownMenuItem>
                ) : null}

                {/* Void — only for non-void invoices */}
                {!isVoid ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => handleSetStatus(inv, "void", "voided")}
                    >
                      <IconTrash className="size-4" /> Void
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        },
      },
    ],
    [],
  )

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex w-full flex-col gap-4 p-4">
      {/* Search bar */}
      <div className="flex items-center gap-2">
        <Input
          placeholder="Search customer or invoice #…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="max-w-xs"
        />
      </div>

      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(i) => i._id}
        selectable
        filters={[
          {
            id: "status",
            label: "Status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "all", label: "All statuses" },
              { value: "draft", label: "Draft" },
              { value: "sent", label: "Sent" },
              { value: "paid", label: "Paid" },
              { value: "void", label: "Void" },
            ],
          },
        ]}
        toolbar={
          <Button size="sm" onClick={openCreate}>
            <IconPlus /> New Invoice
          </Button>
        }
        emptyMessage={
          statusFilter !== "all" || searchQuery.trim() !== ""
            ? "No invoices match your filters."
            : "No invoices yet."
        }
      />

      {/* ── Create Invoice Dialog ───────────────────────────────────────── */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New invoice</DialogTitle>
            <DialogDescription>
              Bill a customer for an amount due.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitCreate()
            }}
          >
            {/* Customer type */}
            <div className="flex flex-col gap-1.5">
              <Label>Customer</Label>
              <Select
                value={customerMode}
                onValueChange={(v) => setCustomerMode(v as "existing" | "new")}
                disabled={pending}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="existing">Existing customer</SelectItem>
                  <SelectItem value="new">New / walk-in</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Customer selection */}
            {customerMode === "existing" ? (
              <div className="flex flex-col gap-1.5">
                <Label>Select customer</Label>
                <Select
                  value={customerId}
                  onValueChange={setCustomerId}
                  disabled={pending}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Choose customer" />
                  </SelectTrigger>
                  <SelectContent>
                    {customers
                      .filter((c) => c.isActive)
                      .map((c) => (
                        <SelectItem key={c._id} value={c._id}>
                          {c.name}
                          {c.phone ? ` · ${c.phone}` : ""}
                        </SelectItem>
                      ))}
                    {customers.filter((c) => c.isActive).length === 0 && (
                      <SelectItem value="__none" disabled>
                        No active customers
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="inv-name">Customer name</Label>
                <Input
                  id="inv-name"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="e.g. John Doe"
                  required
                  disabled={pending}
                />
              </div>
            )}

            {/* Amount + due date */}
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="inv-amount">Total (KES)</Label>
                <Input
                  id="inv-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  required
                  disabled={pending}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="inv-due">Due date</Label>
                <Input
                  id="inv-due"
                  type="date"
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                  disabled={pending}
                />
              </div>
            </div>

            {/* Note */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="inv-note">Note (optional)</Label>
              <Textarea
                id="inv-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Description, reference, or terms…"
                disabled={pending}
              />
            </div>

            {createError ? (
              <p role="alert" className="text-sm text-destructive">
                {createError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Creating…" : "Create invoice"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
