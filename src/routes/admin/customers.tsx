import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconDotsVertical, IconPencil, IconPlus } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable  } from "#/components/admin/EntityTable"
import type {EntityColumnDef} from "#/components/admin/EntityTable";
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/customers")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.ops.listCustomers, { includeInactive: true }),
    ]),
  component: RouteComponent,
})

type Customer = {
  _id: Id<"customers">
  name: string
  phone?: string
  note?: string
  isActive: boolean
}

type DialogState =
  | { mode: "create" }
  | { mode: "edit"; customer: Customer }
  | null

const EMPTY = { name: "", phone: "", note: "" }

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const canManage =
    profile !== null &&
    profile !== undefined &&
    ["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)
  const customers = useQuery(
    api.ops.listCustomers,
    canManage ? { includeInactive: true } : "skip",
  ) as Customer[] | undefined

  const [dialog, setDialog] = React.useState<DialogState>(null)
  const [form, setForm] = React.useState(EMPTY)
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const createCustomer = useMutation(api.ops.createCustomer)
  const updateCustomer = useMutation(api.ops.updateCustomer)

  const openCreate = () => {
    setForm(EMPTY)
    setError(null)
    setDialog({ mode: "create" })
  }
  const openEdit = (customer: Customer) => {
    setForm({
      name: customer.name,
      phone: customer.phone ?? "",
      note: customer.note ?? "",
    })
    setError(null)
    setDialog({ mode: "edit", customer })
  }

  const submit = async () => {
    setError(null)
    setPending(true)
    try {
      if (dialog?.mode === "create") {
        await createCustomer({
          name: form.name.trim(),
          phone: form.phone.trim() || undefined,
          note: form.note.trim() || undefined,
        })
        toast.success(`Customer "${form.name.trim()}" created`)
      } else if (dialog?.mode === "edit") {
        await updateCustomer({
          _id: dialog.customer._id,
          name: form.name.trim(),
          phone: form.phone.trim() === "" ? null : form.phone.trim(),
          note: form.note.trim() === "" ? null : form.note.trim(),
        })
        toast.success("Customer updated")
      }
      setDialog(null)
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Customer>[]>(
    () => [
      { accessorKey: "name", header: "Name" },
      {
        accessorKey: "phone",
        header: "Phone",
        cell: ({ row }) => row.original.phone ?? "—",
      },
      {
        accessorKey: "note",
        header: "Note",
        cell: ({ row }) => row.original.note ?? "—",
      },
      {
        accessorKey: "isActive",
        header: "Status",
        cell: ({ row }) =>
          row.original.isActive ? (
            <Badge>Active</Badge>
          ) : (
            <Badge variant="outline">Inactive</Badge>
          ),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const customer = row.original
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
                <DropdownMenuItem onClick={() => openEdit(customer)}>
                  <IconPencil /> Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    void updateCustomer({
                      _id: customer._id,
                      isActive: !customer.isActive,
                    })
                  }
                >
                  {customer.isActive ? "Deactivate" : "Activate"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        },
      },
    ],
    [],
  )

  if (profile === undefined || customers === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)) {
    return (
      <p className="p-6 text-muted-foreground">
        Customers require admin, supervisor or manager or accountant access.
      </p>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <EntityTable
        data={customers}
        columns={columns}
        getRowId={(c) => c._id}
        selectable
        toolbar={
          <Button size="sm" onClick={openCreate}>
            <IconPlus /> Add Customer
          </Button>
        }
        emptyMessage="No customers yet."
      />

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog?.mode === "create" ? "Add customer" : "Edit customer"}
            </DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-name">Name</Label>
              <Input
                id="cust-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
                disabled={pending}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-phone">Phone</Label>
              <Input
                id="cust-phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                disabled={pending}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-note">Note (optional)</Label>
              <Textarea
                id="cust-note"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
                disabled={pending}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialog(null)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : dialog?.mode === "create" ? "Create" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
