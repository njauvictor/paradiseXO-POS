import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconDotsVertical, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable } from "#/components/admin/EntityTable"
import type { EntityColumnDef } from "#/components/admin/EntityTable"
import { formatCents } from "#/lib/format"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/tables")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.tables.listTables, {}),
      () => convex.query(api.sections.listSections, { includeInactive: true }),
    ]),
  component: RouteComponent,
})

type TableStatus = "empty" | "occupied" | "attention" | "served" | "reserved"

type FloorTable = {
  _id: Id<"tables">
  tableNumber: string
  name?: string
  section: string
  status: TableStatus
  customerName?: string
  customerNote?: string
  currentOrderId?: Id<"orders">
  orderNumber?: string
  orderStatus?: string
  orderTotalCents?: number
}

type DialogState =
  | { mode: "create" }
  | { mode: "edit"; table: FloorTable }
  | { mode: "delete"; table: FloorTable }
  | null

type Section = {
  _id: Id<"sections">
  name: string
  sortOrder?: number
  isActive: boolean
}

type SectionDialog =
  | { mode: "create" }
  | { mode: "edit"; section: Section }
  | { mode: "delete"; section: Section }
  | null

const EMPTY = {
  tableNumber: "",
  name: "",
  section: "",
  status: "empty" as TableStatus,
  customerName: "",
  customerNote: "",
}

const STATUS_LABEL: Record<TableStatus, string> = {
  empty: "Empty",
  occupied: "Occupied",
  attention: "Attention",
  served: "Served",
  reserved: "Reserved",
}

const STATUS_VARIANT: Record<
  TableStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  empty: "outline",
  occupied: "default",
  attention: "destructive",
  served: "secondary",
  reserved: "secondary",
}

const ALL_STATUSES = Object.keys(STATUS_LABEL) as TableStatus[]

// Sentinel Select value — picking it reveals a name input and creates the
// section when the table form is saved.
const NEW_SECTION = "__new__"

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const isAdmin = ["admin", "super-admin"].includes(profile?.role ?? "")
  const tables = useQuery(
    api.tables.listTables,
    isAdmin ? {} : "skip",
  ) as FloorTable[] | undefined
  const sections = useQuery(
    api.sections.listSections,
    isAdmin ? { includeInactive: true } : "skip",
  ) as Section[] | undefined

  const [dialog, setDialog] = React.useState<DialogState>(null)
  const [form, setForm] = React.useState(EMPTY)
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const [sectionDialog, setSectionDialog] =
    React.useState<SectionDialog>(null)
  const [sectionForm, setSectionForm] = React.useState({
    name: "",
    sortOrder: "",
  })
  const [sectionError, setSectionError] = React.useState<string | null>(null)
  const [newSectionName, setNewSectionName] = React.useState("")

  const createTable = useMutation(api.tables.createTable)
  const updateTable = useMutation(api.tables.updateTable)
  const deleteTable = useMutation(api.tables.deleteTable)
  const setTableStatus = useMutation(api.tables.setTableStatus)
  const createSection = useMutation(api.sections.createSection)
  const updateSection = useMutation(api.sections.updateSection)
  const deleteSection = useMutation(api.sections.deleteSection)

  const openCreate = () => {
    setForm(EMPTY)
    setNewSectionName("")
    setError(null)
    setDialog({ mode: "create" })
  }
  const openEdit = (table: FloorTable) => {
    setNewSectionName("")
    setForm({
      tableNumber: table.tableNumber,
      name: table.name ?? "",
      section: table.section,
      status: table.status,
      customerName: table.customerName ?? "",
      customerNote: table.customerNote ?? "",
    })
    setError(null)
    setDialog({ mode: "edit", table })
  }

  const submit = async () => {
    setError(null)
    const creatingSection = form.section === NEW_SECTION
    const sectionName = creatingSection
      ? newSectionName.trim()
      : form.section.trim()
    if (sectionName === "") {
      setError("Section name is required")
      return
    }
    setPending(true)
    try {
      if (creatingSection) {
        await createSection({ name: sectionName })
      }
      if (dialog?.mode === "create") {
        await createTable({
          tableNumber: form.tableNumber.trim(),
          name: form.name.trim() || undefined,
          section: sectionName,
          status: form.status,
        })
        toast.success(`Table ${form.tableNumber.trim()} created`)
      } else if (dialog?.mode === "edit") {
        await updateTable({
          _id: dialog.table._id,
          tableNumber: form.tableNumber.trim(),
          name: form.name.trim() === "" ? null : form.name.trim(),
          section: sectionName,
          customerName:
            form.customerName.trim() === "" ? null : form.customerName.trim(),
          customerNote:
            form.customerNote.trim() === "" ? null : form.customerNote.trim(),
        })
        if (form.status !== dialog.table.status) {
          await setTableStatus({
            tableId: dialog.table._id,
            status: form.status,
          })
        }
        toast.success("Table updated")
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
      await deleteTable({ _id: dialog.table._id })
      setDialog(null)
      toast.success(`Deleted table ${dialog.table.tableNumber}`)
    } catch (cause) {
      toast.error(errorText(cause))
      setDialog(null)
    } finally {
      setPending(false)
    }
  }

  const openSectionCreate = () => {
    setSectionForm({ name: "", sortOrder: "" })
    setSectionError(null)
    setSectionDialog({ mode: "create" })
  }
  const openSectionEdit = (section: Section) => {
    setSectionForm({
      name: section.name,
      sortOrder: section.sortOrder?.toString() ?? "",
    })
    setSectionError(null)
    setSectionDialog({ mode: "edit", section })
  }

  const submitSection = async () => {
    setSectionError(null)
    setPending(true)
    try {
      const sortOrder =
        sectionForm.sortOrder.trim() === ""
          ? undefined
          : Number(sectionForm.sortOrder)
      if (sortOrder !== undefined && (!Number.isInteger(sortOrder) || sortOrder < 0)) {
        setSectionError("Order must be a whole number")
        return
      }
      if (sectionDialog?.mode === "create") {
        await createSection({
          name: sectionForm.name.trim(),
          sortOrder,
        })
        toast.success(`Section "${sectionForm.name.trim()}" created`)
      } else if (sectionDialog?.mode === "edit") {
        await updateSection({
          _id: sectionDialog.section._id,
          name: sectionForm.name.trim(),
          sortOrder,
        })
        toast.success("Section updated")
      }
      setSectionDialog(null)
    } catch (cause) {
      const msg = errorText(cause)
      setSectionError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const confirmDeleteSection = async () => {
    if (sectionDialog?.mode !== "delete") return
    setPending(true)
    try {
      await deleteSection({ _id: sectionDialog.section._id })
      setSectionDialog(null)
      toast.success(`Deleted section "${sectionDialog.section.name}"`)
    } catch (cause) {
      toast.error(errorText(cause))
      setSectionDialog(null)
    } finally {
      setPending(false)
    }
  }

  const toggleSection = async (section: Section, isActive: boolean) => {
    try {
      await updateSection({ _id: section._id, isActive })
      toast.success(
        isActive ? `Section "${section.name}" activated` : `Section "${section.name}" deactivated`,
      )
    } catch (cause) {
      toast.error(errorText(cause))
    }
  }

  const sectionColumns = React.useMemo<EntityColumnDef<Section>[]>(
    () => [
      { accessorKey: "name", header: "Section" },
      {
        accessorKey: "sortOrder",
        header: "Order",
        cell: ({ row }) => row.original.sortOrder ?? "—",
      },
      {
        id: "active",
        header: "Active",
        cell: ({ row }) => (
          <Button
            variant={row.original.isActive ? "secondary" : "outline"}
            size="sm"
            className="h-7 text-xs"
            onClick={() => void toggleSection(row.original, !row.original.isActive)}
          >
            {row.original.isActive ? "Active" : "Inactive"}
          </Button>
        ),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const section = row.original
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
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onClick={() => openSectionEdit(section)}>
                  <IconPencil /> Edit
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setSectionDialog({ mode: "delete", section })}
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

  const setStatus = async (table: FloorTable, status: TableStatus) => {
    try {
      await setTableStatus({ tableId: table._id, status })
      toast.success(
        status === "empty"
          ? `Table ${table.tableNumber} cleared`
          : `Table ${table.tableNumber} → ${STATUS_LABEL[status]}`,
      )
    } catch (cause) {
      toast.error(errorText(cause))
    }
  }

  const columns = React.useMemo<EntityColumnDef<FloorTable>[]>(
    () => [
      {
        accessorKey: "tableNumber",
        header: "Table",
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.tableNumber}</span>
            {row.original.name ? (
              <span className="text-xs text-muted-foreground">
                {row.original.name}
              </span>
            ) : null}
          </div>
        ),
      },
      { accessorKey: "section", header: "Section" },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={STATUS_VARIANT[row.original.status]}>
            {STATUS_LABEL[row.original.status]}
          </Badge>
        ),
      },
      {
        accessorKey: "customerName",
        header: "Customer",
        cell: ({ row }) =>
          row.original.customerName ? (
            <div className="flex flex-col">
              <span>{row.original.customerName}</span>
              {row.original.customerNote ? (
                <span className="text-xs text-muted-foreground">
                  {row.original.customerNote}
                </span>
              ) : null}
            </div>
          ) : (
            "—"
          ),
      },
      {
        id: "order",
        header: "Order",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.orderNumber ? (
            <div className="flex flex-col">
              <span>{row.original.orderNumber}</span>
              <span className="text-xs text-muted-foreground">
                {row.original.orderStatus?.replace("_", " ")}
                {row.original.orderTotalCents !== undefined
                  ? ` · ${formatCents(row.original.orderTotalCents)}`
                  : ""}
              </span>
            </div>
          ) : (
            "—"
          ),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const table = row.original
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
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => openEdit(table)}>
                  <IconPencil /> Edit
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {ALL_STATUSES.filter((s) => s !== table.status).map((s) => (
                  <DropdownMenuItem
                    key={s}
                    onClick={() => void setStatus(table, s)}
                  >
                    Mark {STATUS_LABEL[s].toLowerCase()}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setDialog({ mode: "delete", table })}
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

  if (profile === undefined || tables === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin"].includes(profile.role)) {
    return <p className="p-6 text-muted-foreground">Admins only.</p>
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <Tabs defaultValue="tables">
        <TabsList>
          <TabsTrigger value="tables">Tables</TabsTrigger>
          <TabsTrigger value="sections">Sections</TabsTrigger>
        </TabsList>
        <TabsContent value="tables" className="mt-4">
          <EntityTable
            data={tables}
            columns={columns}
            getRowId={(t) => t._id}
            selectable
            toolbar={
              <Button size="sm" onClick={openCreate}>
                <IconPlus /> Add Table
              </Button>
            }
            emptyMessage="No tables yet — add your floor plan (main hall, terrace, VIP…)."
          />
        </TabsContent>
        <TabsContent value="sections" className="mt-4">
          <EntityTable
            data={sections ?? []}
            columns={sectionColumns}
            getRowId={(s) => s._id}
            selectable
            toolbar={
              <Button size="sm" onClick={openSectionCreate}>
                <IconPlus /> Add Section
              </Button>
            }
            emptyMessage="No sections yet — add floor sections like Main Hall, Terrace, VIP."
          />
        </TabsContent>
      </Tabs>

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog?.mode === "create" ? "Add table" : "Edit table"}
            </DialogTitle>
            <DialogDescription>
              {dialog?.mode === "delete"
                ? `Delete table "${dialog.table.tableNumber}"? This can't be undone.`
                : "Floor tables waiters seat customers at."}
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
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="t-num">Table number</Label>
                  <Input
                    id="t-num"
                    value={form.tableNumber}
                    onChange={(e) => setForm({ ...form, tableNumber: e.target.value })}
                    placeholder="T1, 12, VIP-2…"
                    required
                    disabled={pending}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="t-name">Name (optional)</Label>
                  <Input
                    id="t-name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Terrace corner"
                    disabled={pending}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label>Section</Label>
                  <Select
                    value={form.section}
                    onValueChange={(v) =>
                      setForm({ ...form, section: v })
                    }
                    disabled={pending}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select a section" />
                    </SelectTrigger>
                    <SelectContent>
                      {(sections ?? [])
                        .filter((s) => s.isActive || s.name === form.section)
                        .map((s) => (
                          <SelectItem key={s._id} value={s.name}>
                            {s.name}
                            {s.isActive ? "" : " (inactive)"}
                          </SelectItem>
                        ))}
                      <SelectItem value={NEW_SECTION}>
                        + New section…
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {form.section === NEW_SECTION ? (
                    <Input
                      value={newSectionName}
                      onChange={(e) => setNewSectionName(e.target.value)}
                      placeholder="New section name"
                      required
                      disabled={pending}
                      autoFocus
                    />
                  ) : null}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Status</Label>
                  <Select
                    value={form.status}
                    onValueChange={(v) =>
                      setForm({ ...form, status: v as TableStatus })
                    }
                    disabled={pending}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ALL_STATUSES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {STATUS_LABEL[s]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="t-customer">Customer name (optional)</Label>
                  <Input
                    id="t-customer"
                    value={form.customerName}
                    onChange={(e) =>
                      setForm({ ...form, customerName: e.target.value })
                    }
                    disabled={pending}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="t-note">Customer note (optional)</Label>
                  <Input
                    id="t-note"
                    value={form.customerNote}
                    onChange={(e) =>
                      setForm({ ...form, customerNote: e.target.value })
                    }
                    placeholder="VIP, window seat…"
                    disabled={pending}
                  />
                </div>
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

      {/* Section create/edit/delete dialog */}
      <Dialog
        open={sectionDialog !== null}
        onOpenChange={(open) => {
          if (!open) setSectionDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {sectionDialog?.mode === "create"
                ? "Add section"
                : sectionDialog?.mode === "edit"
                  ? "Edit section"
                  : "Delete section"}
            </DialogTitle>
            <DialogDescription>
              {sectionDialog?.mode === "delete"
                ? `Delete section "${sectionDialog.section.name}"? Tables using it must be reassigned first.`
                : "Sections group floor tables and appear as suggestions in orders."}
            </DialogDescription>
          </DialogHeader>
          {sectionDialog?.mode === "delete" ? (
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setSectionDialog(null)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() => void confirmDeleteSection()}
                disabled={pending}
              >
                {pending ? "Deleting…" : "Delete"}
              </Button>
            </DialogFooter>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                void submitSection()
              }}
            >
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="s-name">Section name</Label>
                  <Input
                    id="s-name"
                    value={sectionForm.name}
                    onChange={(e) =>
                      setSectionForm({ ...sectionForm, name: e.target.value })
                    }
                    placeholder="Main Hall, Terrace, VIP…"
                    required
                    disabled={pending}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="s-order">Sort order (optional)</Label>
                  <Input
                    id="s-order"
                    type="number"
                    min={0}
                    value={sectionForm.sortOrder}
                    onChange={(e) =>
                      setSectionForm({
                        ...sectionForm,
                        sortOrder: e.target.value,
                      })
                    }
                    disabled={pending}
                  />
                </div>
              </div>
              {sectionError ? (
                <p role="alert" className="text-sm text-destructive">
                  {sectionError}
                </p>
              ) : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSectionDialog(null)}
                  disabled={pending}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending
                    ? "Saving…"
                    : sectionDialog?.mode === "create"
                      ? "Create"
                      : "Save"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
