import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors
  
  
} from "@dnd-kit/core"
import type {DragEndEvent, UniqueIdentifier} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers"
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  IconArrowDown,
  IconArrowUp,
  IconArrowsSort,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronsLeft,
  IconChevronsRight,
  IconColumns3,
  IconDotsVertical,
  IconDownload,
  IconFilter,
  IconGripVertical,
  IconKey,
  IconPencil,
  IconPlus,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react"
import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_equals,
  filterFn_includesString,
  FlexRender,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
  useTable
  
  
  
  
} from "@tanstack/react-table"
import type {ColumnFiltersState, ColumnVisibilityState, Row, SortingState} from "@tanstack/react-table";
import { toast } from "sonner"

import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  firstZodMessage,
  setPinSchema,
  staffAccountSchema,
  staffAccountUpdateSchema,
} from "#/lib/validation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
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
import { Separator } from "@/components/ui/separator"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"

// Register every feature this table uses — anything not registered is
// tree-shaken out of the bundle.
const features = tableFeatures({
  columnFilteringFeature,
  columnVisibilityFeature,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns: {
    equals: filterFn_equals,
    includesString: filterFn_includesString,
  },
})

export type StaffAccount = {
  _id: Id<"staffAccounts">
  username: string
  displayName: string
  email?: string
  role:
    | "super-admin"
    | "admin"
    | "manager"
    | "supervisor"
    | "accountant"
    | "waiter"
    | "counter"
  status: "available" | "claimed" | "disabled"
  userId: Id<"users"> | null
  hasPin: boolean
}

type DialogState =
  | { mode: "create" }
  | { mode: "edit"; account: StaffAccount }
  | { mode: "delete"; account: StaffAccount }
  | { mode: "pin"; account: StaffAccount }
  | null

const ROLE_LABELS: Record<StaffAccount["role"], string> = {
  "super-admin": "Super Admin",
  admin: "Admin",
  manager: "Manager",
  supervisor: "Supervisor",
  accountant: "Accountant",
  waiter: "Waiter",
  counter: "Counter",
}

// Roles the signed-in admin-level user may assign: admins get everything
// except admin/super-admin; the super-admin gets everything except
// super-admin (that role is env-bootstrap only). The row's current role is
// always included so the select can display it.
function roleSelectOptions(
  callerRole: string | undefined,
  current?: StaffAccount["role"],
): [StaffAccount["role"], string][] {
  const isSuperAdmin = callerRole === "super-admin"
  const canManage = isSuperAdmin || callerRole === "admin"
  const entries = (
    Object.entries(ROLE_LABELS) as [StaffAccount["role"], string][]
  ).filter(([value]) => {
    if (value === "super-admin") return false
    if (value === "admin") return isSuperAdmin
    return canManage
  })
  if (current !== undefined && !entries.some(([v]) => v === current)) {
    entries.push([current, ROLE_LABELS[current]])
  }
  return entries
}

const STATUS_LABELS: Record<StaffAccount["status"], string> = {
  available: "Available",
  claimed: "Active",
  disabled: "Disabled",
}

const STATUS_VARIANTS: Record<
  StaffAccount["status"],
  "secondary" | "default" | "destructive" | "outline"
> = {
  available: "secondary",
  claimed: "default",
  disabled: "outline",
}

const EMPTY_FORM = {
  username: "",
  displayName: "",
  email: "",
  role: "waiter" as StaffAccount["role"],
  status: "available" as StaffAccount["status"],
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) {
    return String(cause.data)
  }
  console.error(cause)
  return "Something went wrong. Please try again."
}

function SortableHead({
  title,
  column,
}: {
  title: string
   
  column: any
}) {
  const sorted = column.getIsSorted()
  return (
    <Button
      variant="ghost"
      size="sm"
      className="-ml-3 h-8 data-[state=open]:bg-accent"
      onClick={() => column.toggleSorting(sorted === "asc")}
    >
      <span>{title}</span>
      {sorted === "asc" ? (
        <IconArrowUp className="size-3.5" />
      ) : sorted === "desc" ? (
        <IconArrowDown className="size-3.5" />
      ) : (
        <IconArrowsSort className="size-3.5 opacity-50" />
      )}
    </Button>
  )
}

function DragHandle({ id }: { id: string }) {
  const { attributes, listeners } = useSortable({ id })
  return (
    <Button
      {...attributes}
      {...listeners}
      variant="ghost"
      size="icon"
      className="size-7 text-muted-foreground hover:bg-transparent"
    >
      <IconGripVertical className="size-3 text-muted-foreground" />
      <span className="sr-only">Drag to reorder</span>
    </Button>
  )
}

function DraggableRow({
  row,
}: {
  row: Row<typeof features, StaffAccount>
}) {
  const { transform, transition, setNodeRef, isDragging } = useSortable({
    id: row.original._id,
  })
  return (
    <TableRow
      data-state={row.getIsSelected() && "selected"}
      data-dragging={isDragging}
      ref={setNodeRef}
      className="relative z-0 data-[dragging=true]:z-10 data-[dragging=true]:opacity-80"
      style={{
        transform: CSS.Transform.toString(transform),
        transition: transition,
      }}
    >
      {row.getVisibleCells().map((cell) => (
        <TableCell key={cell.id}>
          <FlexRender cell={cell} />
        </TableCell>
      ))}
    </TableRow>
  )
}

export function DataTable({ data: initialData }: { data: StaffAccount[] }) {
  const [data, setData] = React.useState(() => initialData)
  const [rowSelection, setRowSelection] = React.useState({})
  const [columnVisibility, setColumnVisibility] =
    React.useState<ColumnVisibilityState>({})
  const [columnFilters, setColumnFilters] =
    React.useState<ColumnFiltersState>([])
  const [sorting, setSorting] = React.useState<SortingState>([])
  const [globalFilter, setGlobalFilter] = React.useState("")
  const [pagination, setPagination] = React.useState({
    pageIndex: 0,
    pageSize: 10,
  })
  const [tab, setTab] = React.useState<string>("all")
  const sortableId = React.useId()
  const sensors = useSensors(
    useSensor(MouseSensor, {}),
    useSensor(TouchSensor, {}),
    useSensor(KeyboardSensor, {}),
  )

  const updateStaff = useMutation(api.staff.updateStaffAccount)
  const profile = useQuery(api.staff.myProfile)
  const callerRole = profile?.role

  React.useEffect(() => {
    setData(initialData)
  }, [initialData])

  const dataIds = React.useMemo<UniqueIdentifier[]>(
    () => data.map(({ _id }) => _id),
    [data],
  )

  const statusCounts = React.useMemo(() => {
    const counts = { all: data.length, claimed: 0, available: 0, disabled: 0 }
    for (const row of data) counts[row.status] += 1
    return counts
  }, [data])

  // Tab acts as the status filter.
  const viewData = React.useMemo(
    () => (tab === "all" ? data : data.filter((r) => r.status === tab)),
    [data, tab],
  )

  const [dialog, setDialog] = React.useState<DialogState>(null)
  const [form, setForm] = React.useState(EMPTY_FORM)
  const [formError, setFormError] = React.useState<string | null>(null)
  const [formDone, setFormDone] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const [pin, setPinValue] = React.useState("")
  const [confirmPin, setConfirmPinValue] = React.useState("")
  const [pinError, setPinError] = React.useState<string | null>(null)
  const [pinDone, setPinDone] = React.useState<string | null>(null)

  const createStaff = useMutation(api.staff.createStaffAccount)
  const deleteStaff = useMutation(api.staff.deleteStaffAccount)
  const setStaffPin = useMutation(api.pins.setStaffPin)
  const clearStaffPin = useMutation(api.pins.clearStaffPin)

  const openCreate = () => {
    setForm(EMPTY_FORM)
    setFormError(null)
    setFormDone(null)
    setDialog({ mode: "create" })
  }
  const openEdit = (account: StaffAccount) => {
    setForm({
      username: account.username,
      displayName: account.displayName,
      email: account.email ?? "",
      role: account.role,
      status: account.status,
    })
    setFormError(null)
    setFormDone(null)
    setDialog({ mode: "edit", account })
  }
  const openPin = (account: StaffAccount) => {
    setPinValue("")
    setConfirmPinValue("")
    setPinError(null)
    setPinDone(null)
    setDialog({ mode: "pin", account })
  }

  const columnHelper = React.useMemo(
    () => createColumnHelper<typeof features, StaffAccount>(),
    [],
  )

  const columns = React.useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
          id: "drag",
          header: () => null,
          cell: ({ row }) => <DragHandle id={row.original._id} />,
        }),
        columnHelper.display({
          id: "select",
          header: ({ table }) => (
            <div className="flex items-center justify-center">
              <Checkbox
                checked={
                  table.getIsAllPageRowsSelected() ||
                  (table.getIsSomePageRowsSelected() && "indeterminate")
                }
                onCheckedChange={(value) =>
                  table.toggleAllPageRowsSelected(!!value)
                }
                aria-label="Select all"
              />
            </div>
          ),
          cell: ({ row }) => (
            <div className="flex items-center justify-center">
              <Checkbox
                checked={row.getIsSelected()}
                onCheckedChange={(value) => row.toggleSelected(!!value)}
                aria-label="Select row"
              />
            </div>
          ),
          enableSorting: false,
          enableHiding: false,
        }),
        columnHelper.accessor("username", {
          header: ({ column }) => (
            <SortableHead title="Username" column={column} />
          ),
          cell: ({ row }) => <TableCellViewer item={row.original} />,
          enableHiding: false,
        }),
        columnHelper.accessor("displayName", {
          header: ({ column }) => (
            <SortableHead title="Display name" column={column} />
          ),
        }),
        columnHelper.accessor("role", {
          header: "Role",
          cell: ({ row }) => {
            const account = row.original
            return (
              <Select
                value={account.role}
                onValueChange={async (value) => {
                  try {
                    await updateStaff({
                      _id: account._id,
                      role: value as StaffAccount["role"],
                    })
                    toast.success(`Role updated for ${account.username}`)
                  } catch (cause) {
                    toast.error(errorText(cause))
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-32 **:data-[slot=select-value]:block **:data-[slot=select-value]:truncate"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roleSelectOptions(callerRole, account.role).map(
                    ([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            )
          },
          filterFn: "includesString",
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <SortableHead title="Status" column={column} />
          ),
          cell: ({ row }) => (
            <Badge variant={STATUS_VARIANTS[row.original.status]}>
              {STATUS_LABELS[row.original.status]}
            </Badge>
          ),
          filterFn: "equals",
        }),
        columnHelper.accessor("hasPin", {
          header: "POS PIN",
          cell: ({ row }) =>
            row.original.role !== "waiter" && row.original.role !== "counter" ? (
              <span className="text-xs text-muted-foreground">—</span>
            ) : row.original.hasPin ? (
              <Badge variant="secondary">Set</Badge>
            ) : (
              <Badge variant="outline">None</Badge>
            ),
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => {
            const account = row.original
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
                  <DropdownMenuItem onClick={() => openEdit(account)}>
                    <IconPencil />
                    Edit
                  </DropdownMenuItem>
                  {(account.role === "waiter" || account.role === "counter") && (
                    <DropdownMenuItem onClick={() => openPin(account)}>
                      <IconKey />
                      {account.hasPin ? "Change PIN" : "Set PIN"}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={account.status === "claimed"}
                    onClick={() => setDialog({ mode: "delete", account })}
                  >
                    <IconTrash />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          },
        }),
      ]),
    [columnHelper, updateStaff, callerRole],
  )

  const table = useTable({
    features,
    data: viewData,
    columns,
    state: {
      sorting,
      columnVisibility,
      rowSelection,
      columnFilters,
      globalFilter,
      pagination,
    },
    getRowId: (row) => row._id,
    enableRowSelection: true,
    onRowSelectionChange: setRowSelection,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setGlobalFilter,
    onPaginationChange: setPagination,
    globalFilterFn: "includesString",
  })

  // ------------------------------------------------------------------
  // CSV / Excel export
  // ------------------------------------------------------------------
  const [exportOpen, setExportOpen] = React.useState(false)
  const [filtersOpen, setFiltersOpen] = React.useState(true)
  const [exportScope, setExportScope] = React.useState<
    "selected" | "filtered" | "page"
  >("filtered")
  const [exportCols, setExportCols] = React.useState<Record<string, boolean>>(
    {},
  )

  const exportColumns = React.useMemo(
    () =>
      table
        .getAllColumns()
        .filter(
          (column) =>
            typeof column.accessorFn !== "undefined" && column.getCanHide(),
        )
        .map((column) => ({
          id: column.id,
          label:
            typeof column.columnDef.header === "string"
              ? column.columnDef.header
              : column.id,
        })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns],
  )

  const exportFilteredCount = table.getFilteredRowModel().rows.length
  const exportPageCount = table.getRowModel().rows.length
  const exportSelectedCount =
    table.getFilteredSelectedRowModel().rows.length

  const openExport = () => {
    const visible: Record<string, boolean> = {}
    for (const col of exportColumns) {
      visible[col.id] = table.getColumn(col.id)?.getIsVisible() ?? true
    }
    setExportCols(visible)
    setExportScope(
      exportSelectedCount > 0 && exportSelectedCount < exportFilteredCount
        ? "selected"
        : "filtered",
    )
    setExportOpen(true)
  }

  const exportRows = (): StaffAccount[] => {
    if (exportScope === "selected") {
      return table
        .getFilteredSelectedRowModel()
        .rows.map((r) => r.original)
    }
    if (exportScope === "page") {
      return table.getRowModel().rows.map((r) => r.original)
    }
    return table.getFilteredRowModel().rows.map((r) => r.original)
  }

  const exportCell = (row: StaffAccount, colId: string): string => {
    const column = table.getColumn(colId)
    const accessorKey = (column?.columnDef as { accessorKey?: string })
      .accessorKey
    const raw =
      accessorKey !== undefined
        ? (row as unknown as Record<string, unknown>)[accessorKey]
        : undefined
    if (raw === null || raw === undefined) return ""
    if (raw instanceof Date) return raw.toISOString()
    if (typeof raw === "number") {
      if (raw > 1e12) return new Date(raw).toISOString()
      return String(raw)
    }
    if (typeof raw === "boolean") return raw ? "Yes" : "No"
    if (typeof raw === "object") return JSON.stringify(raw)
    return String(raw)
  }

  const downloadExport = (format: "csv" | "xls") => {
    const cols = exportColumns.filter((c) => exportCols[c.id])
    if (cols.length === 0) return
    const rows = exportRows()
    const header = cols.map((c) => c.label)
    const body = rows.map((r) => cols.map((c) => exportCell(r, c.id)))
    const stamp = new Date().toISOString().slice(0, 10)

    let blob: Blob
    let filename: string
    if (format === "csv") {
      const esc = (v: string) =>
        /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
      const csv =
        "\uFEFF" +
        [header, ...body].map((line) => line.map(esc).join(",")).join("\r\n")
      blob = new Blob([csv], { type: "text/csv;charset=utf-8" })
      filename = `staff-${stamp}.csv`
    } else {
      const cell = (v: string) =>
        v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      const html =
        `<html><head><meta charset="utf-8"></head><body><table border="1">` +
        `<tr>${header.map((h) => `<th>${cell(h)}</th>`).join("")}</tr>` +
        body
          .map(
            (r) =>
              `<tr>${r.map((v) => `<td>${cell(v)}</td>`).join("")}</tr>`,
          )
          .join("") +
        `</table></body></html>`
      blob = new Blob([html], { type: "application/vnd.ms-excel" })
      filename = `staff-${stamp}.xls`
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
    setExportOpen(false)
  }

  const selectAllStaffFiltered = () => {
    const next: Record<string, boolean> = {}
    for (const r of table.getFilteredRowModel().rows) next[r.id] = true
    setRowSelection(next)
  }

  // Horizontal scroll state — the ui Table renders its own overflow-x-auto
  // container; mirror its state to show edge scroll buttons.
  const tableWrapRef = React.useRef<HTMLDivElement>(null)
  const scrollElRef = React.useRef<HTMLElement | null>(null)
  const [hScroll, setHScroll] = React.useState({ left: false, right: false })

  React.useEffect(() => {
    const wrap = tableWrapRef.current
    if (!wrap) return
    const el = wrap.querySelector<HTMLElement>(
      '[data-slot="table-container"]',
    )
    scrollElRef.current = el
    if (!el) return
    const update = () => {
      const left = el.scrollLeft > 4
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
      setHScroll((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      )
    }
    update()
    el.addEventListener("scroll", update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => {
      el.removeEventListener("scroll", update)
      ro.disconnect()
    }
  }, [viewData, columns])

  const scrollTable = (dir: -1 | 1) => {
    const el = scrollElRef.current
    el?.scrollBy({ left: dir * el.clientWidth * 0.6, behavior: "smooth" })
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (over !== null && active.id !== over.id) {
      setData((prev) => {
        const oldIndex = dataIds.indexOf(active.id)
        const newIndex = dataIds.indexOf(over.id)
        return arrayMove(prev, oldIndex, newIndex)
      })
    }
  }

  const submitForm = async () => {
    setFormError(null)
    setFormDone(null)
    setPending(true)
    try {
      if (dialog?.mode === "create") {
        const parsed = staffAccountSchema.safeParse(form)
        if (!parsed.success) {
          setFormError(firstZodMessage(parsed.error))
          return
        }
        await createStaff(parsed.data)
        setFormDone(`Staff account "${parsed.data.username}" created.`)
        toast.success(`Staff account "${parsed.data.username}" created`)
      } else if (dialog?.mode === "edit") {
        const parsed = staffAccountUpdateSchema.safeParse({
          displayName: form.displayName,
          email: form.email,
          role: form.role,
          status: form.status,
        })
        if (!parsed.success) {
          setFormError(firstZodMessage(parsed.error))
          return
        }
        await updateStaff({ _id: dialog.account._id, ...parsed.data })
        setFormDone("Staff account updated.")
        toast.success("Staff account updated")
      }
      setTimeout(() => setDialog(null), 800)
    } catch (cause) {
      const msg = errorText(cause)
      setFormError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const confirmDelete = async () => {
    if (dialog?.mode !== "delete") return
    setPending(true)
    try {
      await deleteStaff({ _id: dialog.account._id })
      setDialog(null)
      toast.success(`Deleted ${dialog.account.username}`)
    } catch (cause) {
      toast.error(errorText(cause))
      setDialog(null)
    } finally {
      setPending(false)
    }
  }

  const deleteSelected = async () => {
    const selected = table
      .getFilteredSelectedRowModel()
      .rows.map((r) => r.original)
      .filter((a) => a.status !== "claimed")
    if (selected.length === 0) {
      toast.error("Selected accounts can't be deleted (already active)")
      return
    }
    setPending(true)
    try {
      await Promise.all(selected.map((a) => deleteStaff({ _id: a._id })))
      setRowSelection({})
      toast.success(`Deleted ${selected.length} account(s)`)
    } catch (cause) {
      toast.error(errorText(cause))
    } finally {
      setPending(false)
    }
  }

  const submitPin = async () => {
    if (dialog?.mode !== "pin") return
    setPinError(null)
    setPinDone(null)
    setPending(true)
    try {
      const parsed = setPinSchema.safeParse({ pin, confirmPin })
      if (!parsed.success) {
        setPinError(firstZodMessage(parsed.error))
        return
      }
      await setStaffPin({
        staffAccountId: dialog.account._id,
        pin: parsed.data.pin,
      })
      setPinValue("")
      setConfirmPinValue("")
      setPinDone("PIN saved.")
      toast.success(`PIN updated for ${dialog.account.username}`)
    } catch (cause) {
      const msg = errorText(cause)
      setPinError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const removePin = async () => {
    if (dialog?.mode !== "pin") return
    setPending(true)
    setPinError(null)
    setPinDone(null)
    try {
      await clearStaffPin({ staffAccountId: dialog.account._id })
      setPinDone("PIN removed.")
      toast.success("PIN removed")
    } catch (cause) {
      const msg = errorText(cause)
      setPinError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const roleFilter =
    (columnFilters.find((f) => f.id === "role")?.value as
      | string
      | undefined) ?? "all"

  const setColumnFilter = (id: string, value: string) => {
    setColumnFilters((prev) => {
      const rest = prev.filter((f) => f.id !== id)
      return value === "all" ? rest : [...rest, { id, value }]
    })
    table.setPageIndex(0)
  }

  return (
    <Tabs
      value={tab}
      onValueChange={setTab}
      className="w-full min-w-0 flex-col justify-start gap-6"
    >
      <div className="flex flex-wrap items-center justify-start gap-x-4 gap-y-2 px-4 lg:px-6">
        <Label htmlFor="view-selector" className="sr-only">
          View
        </Label>
        <Select defaultValue="outline">
          <SelectTrigger
            className="flex w-fit @4xl/main:hidden"
            size="sm"
            id="view-selector"
          >
            <SelectValue placeholder="Select a view" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="outline">Outline</SelectItem>
            <SelectItem value="staff">Staff</SelectItem>
          </SelectContent>
        </Select>
        <TabsList className="hidden **:data-[slot=badge]:size-5 **:data-[slot=badge]:rounded-full **:data-[slot=badge]:bg-muted-foreground/30 **:data-[slot=badge]:px-1 @4xl/main:flex">
          <TabsTrigger value="all">
            All <Badge variant="secondary">{statusCounts.all}</Badge>
          </TabsTrigger>
          <TabsTrigger value="claimed">
            Active <Badge variant="secondary">{statusCounts.claimed}</Badge>
          </TabsTrigger>
          <TabsTrigger value="available">
            Available{" "}
            <Badge variant="secondary">{statusCounts.available}</Badge>
          </TabsTrigger>
          <TabsTrigger value="disabled">
            Disabled <Badge variant="secondary">{statusCounts.disabled}</Badge>
          </TabsTrigger>
        </TabsList>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
          >
            <IconFilter className="size-3.5" />
            <span className="hidden sm:inline">Search &amp; filters</span>
            <IconChevronDown
              className={`size-4 transition-transform duration-200 ${
                filtersOpen ? "" : "-rotate-90"
              }`}
            />
          </button>
          <Button variant="outline" size="sm" onClick={openCreate}>
            <IconPlus />
            <span className="hidden lg:inline">Add User</span>
          </Button>
        </div>
      </div>
      {filtersOpen ? (
        <div className="mx-4 flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 px-3 py-2 lg:mx-6">
          <div className="relative w-full sm:w-56">
            <IconSearch className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search…"
              value={globalFilter}
              onChange={(e) => {
                setGlobalFilter(e.target.value)
                table.setPageIndex(0)
              }}
              className="h-8 pl-8"
            />
          </div>
          <Select
            value={roleFilter}
            onValueChange={(v) => setColumnFilter("role", v)}
          >
            <SelectTrigger size="sm" className="hidden w-32 lg:flex">
              <SelectValue placeholder="Role" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All roles</SelectItem>
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <IconColumns3 />
                <span className="hidden lg:inline">Customize Columns</span>
                <span className="lg:hidden">Columns</span>
                <IconChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {table
                .getAllColumns()
                .filter(
                  (column) =>
                    typeof column.accessorFn !== "undefined" &&
                    column.getCanHide(),
                )
                .map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.id}
                    className="capitalize"
                    checked={column.getIsVisible()}
                    onCheckedChange={(value) =>
                      column.toggleVisibility(!!value)
                    }
                  >
                    {column.id}
                  </DropdownMenuCheckboxItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" size="sm" onClick={openExport}>
            <IconDownload />
            <span className="hidden lg:inline">Export</span>
          </Button>
          {table.getFilteredSelectedRowModel().rows.length > 0 ? (
            <Button
              variant="destructive"
              size="sm"
              disabled={pending}
              onClick={() => void deleteSelected()}
            >
              <IconTrash />
              <span className="hidden lg:inline">
                Delete ({table.getFilteredSelectedRowModel().rows.length})
              </span>
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="relative flex flex-col gap-4 overflow-auto px-4 lg:px-6">
        {exportSelectedCount > 0 ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
            <span className="font-medium">
              {exportSelectedCount} of {exportFilteredCount} row(s) selected.
            </span>
            {exportSelectedCount < exportFilteredCount ? (
              <Button
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={selectAllStaffFiltered}
              >
                Select all {exportFilteredCount}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto h-7"
              onClick={() => setRowSelection({})}
            >
              Clear
            </Button>
          </div>
        ) : null}
        <div
          ref={tableWrapRef}
          className="relative overflow-hidden rounded-lg border"
        >
          <DndContext
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={handleDragEnd}
            sensors={sensors}
            id={sortableId}
          >
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-muted">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      return (
                        <TableHead key={header.id} colSpan={header.colSpan}>
                          {header.isPlaceholder ? null : (
                            <FlexRender header={header} />
                          )}
                        </TableHead>
                      )
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody className="**:data-[slot=table-cell]:first:w-8">
                {table.getRowModel().rows.length ? (
                  <SortableContext
                    items={dataIds}
                    strategy={verticalListSortingStrategy}
                  >
                    {table.getRowModel().rows.map((row) => (
                      <DraggableRow key={row.id} row={row} />
                    ))}
                  </SortableContext>
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={columns.length}
                      className="h-24 text-center"
                    >
                      No results.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </DndContext>
          {hScroll.left ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Scroll table left"
              onClick={() => scrollTable(-1)}
              className="absolute top-1/2 left-2 z-10 size-8 -translate-y-1/2 rounded-full bg-background/90 shadow"
            >
              <IconChevronLeft />
            </Button>
          ) : null}
          {hScroll.right ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Scroll table right"
              onClick={() => scrollTable(1)}
              className="absolute top-1/2 right-2 z-10 size-8 -translate-y-1/2 rounded-full bg-background/90 shadow"
            >
              <IconChevronRight />
            </Button>
          ) : null}
        </div>
        <div className="flex items-center justify-between px-4">
          <div className="hidden flex-1 text-sm text-muted-foreground lg:flex">
            {table.getFilteredSelectedRowModel().rows.length} of{" "}
            {table.getFilteredRowModel().rows.length} row(s) selected.
          </div>
          <div className="flex w-full items-center gap-8 lg:w-fit">
            <div className="hidden items-center gap-2 lg:flex">
              <Label htmlFor="rows-per-page" className="text-sm font-medium">
                Rows per page
              </Label>
              <Select
                value={`${table.state.pagination.pageSize}`}
                onValueChange={(value) => {
                  table.setPageSize(Number(value))
                }}
              >
                <SelectTrigger size="sm" className="w-20" id="rows-per-page">
                  <SelectValue placeholder={table.state.pagination.pageSize} />
                </SelectTrigger>
                <SelectContent side="top">
                  {[10, 20, 30, 50].map((pageSize) => (
                    <SelectItem key={pageSize} value={`${pageSize}`}>
                      {pageSize}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex w-fit items-center justify-center text-sm font-medium">
              Page {table.state.pagination.pageIndex + 1} of{" "}
              {table.getPageCount()}
            </div>
            <div className="ml-auto flex items-center gap-2 lg:ml-0">
              <Button
                variant="outline"
                className="hidden h-8 w-8 p-0 lg:flex"
                onClick={() => table.setPageIndex(0)}
                disabled={!table.getCanPreviousPage()}
              >
                <span className="sr-only">Go to first page</span>
                <IconChevronsLeft />
              </Button>
              <Button
                variant="outline"
                className="size-8"
                size="icon"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                <span className="sr-only">Go to previous page</span>
                <IconChevronLeft />
              </Button>
              <Button
                variant="outline"
                className="size-8"
                size="icon"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                <span className="sr-only">Go to next page</span>
                <IconChevronRight />
              </Button>
              <Button
                variant="outline"
                className="hidden size-8 lg:flex"
                size="icon"
                onClick={() => table.setPageIndex(table.getPageCount() - 1)}
                disabled={!table.getCanNextPage()}
              >
                <span className="sr-only">Go to last page</span>
                <IconChevronsRight />
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Create / Edit dialog */}
      <Dialog
        open={dialog?.mode === "create" || dialog?.mode === "edit"}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialog?.mode === "create"
                ? "Add staff account"
                : "Edit staff account"}
            </DialogTitle>
            <DialogDescription>
              {dialog?.mode === "create"
                ? "Create a username the staff member can claim at sign-up. Waiter/counter accounts are PIN-only."
                : "Update the staff member's details."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitForm()
            }}
          >
            {dialog?.mode === "create" ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="staff-username">Username</Label>
                <Input
                  id="staff-username"
                  className="font-mono"
                  value={form.username}
                  onChange={(e) =>
                    setForm({ ...form, username: e.target.value })
                  }
                  required
                  disabled={pending}
                />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Username{" "}
                <span className="font-mono">{form.username}</span> (can't be
                changed)
              </p>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="staff-display-name">Display name</Label>
              <Input
                id="staff-display-name"
                value={form.displayName}
                onChange={(e) =>
                  setForm({ ...form, displayName: e.target.value })
                }
                required
                disabled={pending}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="staff-email">Email (login)</Label>
              <Input
                id="staff-email"
                type="email"
                value={form.email}
                onChange={(e) =>
                  setForm({ ...form, email: e.target.value })
                }
                placeholder="name@example.com"
                disabled={pending}
              />
              <p className="text-xs text-muted-foreground">
                Staff sign in with this email and their password. Leave blank
                to keep the account username-only.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Role</Label>
              <Select
                value={form.role}
                onValueChange={(v) =>
                  setForm({ ...form, role: v as StaffAccount["role"] })
                }
                disabled={pending}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roleSelectOptions(callerRole, form.role).map(
                    ([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            </div>
            {dialog?.mode === "edit" ? (
              <div className="flex flex-col gap-1.5">
                <Label>Status</Label>
                <Select
                  value={form.status}
                  onValueChange={(v) =>
                    setForm({
                      ...form,
                      status: v as StaffAccount["status"],
                    })
                  }
                  disabled={pending || form.status === "claimed"}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="available">
                      Available (not signed up yet)
                    </SelectItem>
                    <SelectItem value="claimed">Active (signed up)</SelectItem>
                    <SelectItem value="disabled">Disabled</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            {formError ? (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            ) : null}
            {formDone ? (
              <p className="text-sm text-emerald-600">{formDone}</p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialog(null)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending
                  ? "Saving…"
                  : dialog?.mode === "create"
                    ? "Create account"
                    : "Save changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* PIN dialog */}
      <Dialog
        open={dialog?.mode === "pin"}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>POS PIN</DialogTitle>
            <DialogDescription>
              {dialog?.mode === "pin" ? (
                <>
                  <span className="font-mono">{dialog.account.username}</span>{" "}
                  ({dialog.account.displayName}) —{" "}
                  {dialog.account.hasPin
                    ? "a PIN is set. Enter a new one to change it."
                    : "no PIN set yet."}
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitPin()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pos-pin">PIN (4 digits)</Label>
              <Input
                id="pos-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                className="font-mono"
                value={pin}
                onChange={(e) =>
                  setPinValue(e.target.value.replace(/\D/g, "").slice(0, 4))
                }
                required
                disabled={pending}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="pos-pin-confirm">Confirm PIN</Label>
              <Input
                id="pos-pin-confirm"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                className="font-mono"
                value={confirmPin}
                onChange={(e) =>
                  setConfirmPinValue(
                    e.target.value.replace(/\D/g, "").slice(0, 4),
                  )
                }
                required
                disabled={pending}
              />
            </div>
            {pinError ? (
              <p role="alert" className="text-sm text-destructive">
                {pinError}
              </p>
            ) : null}
            {pinDone ? (
              <p className="text-sm text-emerald-600">{pinDone}</p>
            ) : null}
            <DialogFooter className="sm:justify-between">
              <div>
                {dialog?.mode === "pin" && dialog.account.hasPin ? (
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => void removePin()}
                    disabled={pending}
                  >
                    Remove PIN
                  </Button>
                ) : null}
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialog(null)}
                  disabled={pending}
                >
                  Close
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending
                    ? "Saving…"
                    : dialog?.mode === "pin" && dialog.account.hasPin
                      ? "Change PIN"
                      : "Set PIN"}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete dialog */}
      <Dialog
        open={dialog?.mode === "delete"}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete staff account</DialogTitle>
            <DialogDescription>
              Delete{" "}
              <span className="font-mono">
                {dialog?.mode === "delete" ? dialog.account.username : ""}
              </span>
              ? This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDialog(null)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={pending}
            >
              {pending ? "Deleting…" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Export dialog — pick scope + columns, download CSV or Excel */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Export staff</DialogTitle>
            <DialogDescription>
              Choose what to export and which columns to include.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label className="text-xs font-black uppercase tracking-wide text-muted-foreground">
                Rows
              </Label>
              <div className="grid grid-cols-1 gap-1.5">
                {(
                  [
                    ["selected", `Selected rows (${exportSelectedCount})`],
                    ["filtered", `All filtered rows (${exportFilteredCount})`],
                    ["page", `This page only (${exportPageCount})`],
                  ] as const
                ).map(([value, label]) => (
                  <label
                    key={value}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium ${
                      exportScope === value
                        ? "border-primary bg-primary/5"
                        : "border-border hover:bg-muted/50"
                    } ${value === "selected" && exportSelectedCount === 0 ? "opacity-50" : ""}`}
                  >
                    <input
                      type="radio"
                      name="staff-export-scope"
                      className="accent-primary"
                      checked={exportScope === value}
                      disabled={value === "selected" && exportSelectedCount === 0}
                      onChange={() => setExportScope(value)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-black uppercase tracking-wide text-muted-foreground">
                  Columns
                </Label>
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs"
                    onClick={() =>
                      setExportCols(
                        Object.fromEntries(
                          exportColumns.map((c) => [c.id, true]),
                        ),
                      )
                    }
                  >
                    All
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-xs"
                    onClick={() => setExportCols({})}
                  >
                    None
                  </Button>
                </div>
              </div>
              <div className="grid max-h-48 grid-cols-2 gap-1 overflow-y-auto rounded-lg border p-2">
                {exportColumns.map((col) => (
                  <label
                    key={col.id}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted/50"
                  >
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={exportCols[col.id] ?? false}
                      onChange={(e) =>
                        setExportCols((prev) => ({
                          ...prev,
                          [col.id]: e.target.checked,
                        }))
                      }
                    />
                    <span className="truncate">{col.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setExportOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              disabled={!exportColumns.some((c) => exportCols[c.id])}
              onClick={() => downloadExport("xls")}
            >
              Excel (.xls)
            </Button>
            <Button
              disabled={!exportColumns.some((c) => exportCols[c.id])}
              onClick={() => downloadExport("csv")}
            >
              <IconDownload />
              CSV
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  )
}

// Drawer detail view: shows the staff account and lets an admin edit
// display name / role / status inline — the same pattern as the demo's
// TableCellViewer form.
function TableCellViewer({ item }: { item: StaffAccount }) {
  const isMobile = useIsMobile()
  const updateStaff = useMutation(api.staff.updateStaffAccount)
  const profile = useQuery(api.staff.myProfile)
  const [displayName, setDisplayName] = React.useState(item.displayName)
  const [email, setEmail] = React.useState(item.email ?? "")
  const [role, setRole] = React.useState<StaffAccount["role"]>(item.role)
  const [status, setStatus] = React.useState<StaffAccount["status"]>(
    item.status,
  )
  const [saving, setSaving] = React.useState(false)
  const [message, setMessage] = React.useState<string | null>(null)

  const statusLocked = item.status === "claimed"

  return (
    <Drawer direction={isMobile ? "bottom" : "right"}>
      <DrawerTrigger asChild>
        <Button variant="link" className="w-fit px-0 text-left text-foreground">
          {item.username}
        </Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="gap-1">
          <DrawerTitle className="font-mono">{item.username}</DrawerTitle>
          <DrawerDescription>
            {ROLE_LABELS[item.role]} ·{" "}
            {STATUS_LABELS[item.status]}
            {item.hasPin ? " · POS PIN set" : ""}
          </DrawerDescription>
        </DrawerHeader>
        <div className="flex flex-col gap-4 overflow-y-auto px-4 text-sm">
          {!isMobile && (
            <>
              <div className="grid gap-2">
                <div className="flex gap-2 leading-none font-medium">
                  Account details
                </div>
                <div className="text-muted-foreground">
                  {item.userId !== null
                    ? "This account is claimed — the staff member signs in with username + password."
                    : "This account isn't claimed yet. Waiter/counter accounts use a POS PIN set by an admin."}
                </div>
              </div>
              <Separator />
            </>
          )}
          <form
            id="staff-drawer-form"
            className="flex flex-col gap-4"
            onSubmit={async (e) => {
              e.preventDefault()
              setMessage(null)
              setSaving(true)
              try {
                await updateStaff({
                  _id: item._id,
                  displayName,
                  email,
                  role,
                  ...(statusLocked ? {} : { status }),
                })
                setMessage("Saved.")
                toast.success("Staff account updated")
              } catch (cause) {
                setMessage(errorText(cause))
              } finally {
                setSaving(false)
              }
            }}
          >
            <div className="flex flex-col gap-3">
              <Label htmlFor="drawer-display-name">Display name</Label>
              <Input
                id="drawer-display-name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
                disabled={saving}
              />
            </div>
            <div className="flex flex-col gap-3">
              <Label htmlFor="drawer-email">Email (login)</Label>
              <Input
                id="drawer-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                disabled={saving}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-3">
                <Label>Role</Label>
                <Select
                  value={role}
                  onValueChange={(v) =>
                    setRole(v as StaffAccount["role"])
                  }
                  disabled={saving}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roleSelectOptions(profile?.role, role).map(
                      ([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-3">
                <Label>Status</Label>
                <Select
                  value={status}
                  onValueChange={(v) =>
                    setStatus(v as StaffAccount["status"])
                  }
                  disabled={saving || statusLocked}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="available">
                      Available
                    </SelectItem>
                    <SelectItem value="claimed">Active</SelectItem>
                    <SelectItem value="disabled">Disabled</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {statusLocked ? (
              <p className="text-xs text-muted-foreground">
                Active accounts can't be disabled here — use Edit → Status in
                the row menu for other changes.
              </p>
            ) : null}
            {message ? (
              <p
                role="alert"
                className={
                  message === "Saved."
                    ? "text-sm text-emerald-600"
                    : "text-sm text-destructive"
                }
              >
                {message}
              </p>
            ) : null}
          </form>
        </div>
        <DrawerFooter>
          <Button type="submit" form="staff-drawer-form" disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
          <DrawerClose asChild>
            <Button variant="outline">Done</Button>
          </DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  )
}
