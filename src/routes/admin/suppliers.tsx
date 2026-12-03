import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconDotsVertical, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable  } from "#/components/admin/EntityTable"
import type {EntityColumnDef} from "#/components/admin/EntityTable";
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
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/suppliers")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.purchases.listSuppliers, { includeInactive: true }),
    ]),
  component: RouteComponent,
})

type Supplier = {
  _id: Id<"suppliers">
  name: string
  contactName?: string
  phone?: string
  note?: string
  isActive: boolean
}

type DialogState =
  | { mode: "create" }
  | { mode: "edit"; supplier: Supplier }
  | { mode: "delete"; supplier: Supplier }
  | null

const EMPTY = { name: "", contactName: "", phone: "", note: "" }

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const suppliers = useQuery(
    api.purchases.listSuppliers,
    ["admin", "super-admin"].includes(profile?.role ?? "") ? { includeInactive: true } : "skip",
  ) as Supplier[] | undefined

  const [dialog, setDialog] = React.useState<DialogState>(null)
  const [form, setForm] = React.useState(EMPTY)
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const createSupplier = useMutation(api.purchases.createSupplier)
  const updateSupplier = useMutation(api.purchases.updateSupplier)
  const deleteSupplier = useMutation(api.purchases.deleteSupplier)

  const openCreate = () => {
    setForm(EMPTY)
    setError(null)
    setDialog({ mode: "create" })
  }
  const openEdit = (supplier: Supplier) => {
    setForm({
      name: supplier.name,
      contactName: supplier.contactName ?? "",
      phone: supplier.phone ?? "",
      note: supplier.note ?? "",
    })
    setError(null)
    setDialog({ mode: "edit", supplier })
  }

  const submit = async () => {
    setError(null)
    setPending(true)
    try {
      if (dialog?.mode === "create") {
        await createSupplier({
          name: form.name.trim(),
          contactName: form.contactName.trim() || undefined,
          phone: form.phone.trim() || undefined,
          note: form.note.trim() || undefined,
        })
        toast.success(`Supplier "${form.name.trim()}" created`)
      } else if (dialog?.mode === "edit") {
        await updateSupplier({
          _id: dialog.supplier._id,
          name: form.name.trim(),
          contactName: form.contactName.trim() === "" ? null : form.contactName.trim(),
          phone: form.phone.trim() === "" ? null : form.phone.trim(),
          note: form.note.trim() === "" ? null : form.note.trim(),
        })
        toast.success("Supplier updated")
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

  const confirmDelete = async () => {
    if (dialog?.mode !== "delete") return
    setPending(true)
    try {
      await deleteSupplier({ _id: dialog.supplier._id })
      setDialog(null)
      toast.success(`Deleted ${dialog.supplier.name}`)
    } catch (cause) {
      toast.error(errorText(cause))
      setDialog(null)
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Supplier>[]>(
    () => [
      { accessorKey: "name", header: "Name" },
      {
        accessorKey: "contactName",
        header: "Contact",
        cell: ({ row }) => row.original.contactName ?? "—",
      },
      {
        accessorKey: "phone",
        header: "Phone",
        cell: ({ row }) => row.original.phone ?? "—",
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
          const supplier = row.original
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
                <DropdownMenuItem onClick={() => openEdit(supplier)}>
                  <IconPencil /> Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    void updateSupplier({
                      _id: supplier._id,
                      isActive: !supplier.isActive,
                    })
                  }
                >
                  {supplier.isActive ? "Deactivate" : "Activate"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setDialog({ mode: "delete", supplier })}
                >
                  <IconTrash /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        },
      },
    ],
    [],
  )

  if (profile === undefined || suppliers === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin"].includes(profile.role)) {
    return <p className="p-6 text-muted-foreground">Admins only.</p>
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <EntityTable
        data={suppliers}
        columns={columns}
        getRowId={(s) => s._id}
        selectable
        toolbar={
          <Button size="sm" onClick={openCreate}>
            <IconPlus /> Add Supplier
          </Button>
        }
        emptyMessage="No suppliers yet — add the companies you buy drinks from."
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
              {dialog?.mode === "create" ? "Add supplier" : "Edit supplier"}
            </DialogTitle>
            <DialogDescription>
              {dialog?.mode === "delete"
                ? `Delete "${dialog.supplier.name}"? This can't be undone.`
                : "Beverage distributors you purchase stock from."}
            </DialogDescription>
          </DialogHeader>
          {dialog?.mode === "delete" ? (
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialog(null)} disabled={pending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => void confirmDelete()} disabled={pending}>
                {pending ? "Deleting…" : "Delete"}
              </Button>
            </DialogFooter>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sup-name">Company name</Label>
                <Input
                  id="sup-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  disabled={pending}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sup-contact">Contact person</Label>
                  <Input
                    id="sup-contact"
                    value={form.contactName}
                    onChange={(e) => setForm({ ...form, contactName: e.target.value })}
                    disabled={pending}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="sup-phone">Phone</Label>
                  <Input
                    id="sup-phone"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    disabled={pending}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="sup-note">Note (optional)</Label>
                <Input
                  id="sup-note"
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
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
