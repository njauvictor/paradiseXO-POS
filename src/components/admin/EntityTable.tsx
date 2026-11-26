import * as React from "react"
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChevronsLeft,
  IconChevronsRight,
  IconColumns3,
  IconDownload,
  IconFilter,
  IconSearch,
} from "@tabler/icons-react"
import {
  columnFilteringFeature,
  columnVisibilityFeature,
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
import type {ColumnDef, ColumnFiltersState, ColumnVisibilityState, RowData, SortingState, Table} from "@tanstack/react-table";

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table as UITable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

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

export type EntityColumnDef<TData extends RowData> = ColumnDef<
  typeof features,
  TData
>

export type EntityFilter = {
  id: string
  label: string
  options: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
}

type Props<TData extends RowData> = {
  data: TData[]
  columns: EntityColumnDef<TData>[]
  getRowId: (row: TData) => string
  toolbar?: React.ReactNode
  // Extra filter dropdowns rendered in the toolbar.
  filters?: EntityFilter[]
  // Optional second row above the toolbar — typically date/time filters
  // that sit beside the search box. When set, the toolbar splits into
  // two rows: search + topFilters on top, filters + Columns below.
  topFilters?: React.ReactNode
  // Rendered inside the toolbar when rows are selected.
  renderBulkActions?: (
    selected: TData[],
    table: Table<typeof features, TData>,
  ) => React.ReactNode
  emptyMessage?: string
  pageSize?: number
  selectable?: boolean
  // Column ids (accessorKey or id) hidden until the user ticks them in the
  // Columns menu.
  defaultHiddenColumns?: string[]
  // Show the CSV/Excel export button + dialog. On by default.
  exportable?: boolean
  // Base filename for downloads (date is appended automatically).
  exportFileName?: string
}

export function EntityTable<TData extends RowData>({
  data,
  columns,
  getRowId,
  toolbar,
  filters = [],
  topFilters,
  renderBulkActions,
  emptyMessage = "No results.",
  pageSize = 10,
  selectable = true,
  defaultHiddenColumns = [],
  exportable = true,
  exportFileName = "export",
}: Props<TData>) {
  const [rowSelection, setRowSelection] = React.useState({})
  const [columnVisibility, setColumnVisibility] =
    React.useState<ColumnVisibilityState>(() =>
      Object.fromEntries(defaultHiddenColumns.map((id) => [id, false])),
    )
  const [columnFilters, setColumnFilters] =
    React.useState<ColumnFiltersState>([])
  const [sorting, setSorting] = React.useState<SortingState>([])
  const [globalFilter, setGlobalFilter] = React.useState("")
  const [filtersOpen, setFiltersOpen] = React.useState(true)
  const [pagination, setPagination] = React.useState({
    pageIndex: 0,
    pageSize,
  })

  const allColumns = React.useMemo(() => {
    if (!selectable) return columns
    const selectCol: EntityColumnDef<TData> = {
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
    }
    return [selectCol, ...columns]
  }, [columns, selectable])

  const table = useTable({
    features,
    data,
    columns: allColumns,
    state: {
      sorting,
      columnVisibility,
      rowSelection,
      columnFilters,
      globalFilter,
      pagination,
    },
    getRowId,
    enableRowSelection: selectable,
    onRowSelectionChange: setRowSelection,
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setGlobalFilter,
    onPaginationChange: setPagination,
    globalFilterFn: "includesString",
  })

  const selectedRows = table
    .getFilteredSelectedRowModel()
    .rows.map((r) => r.original)

  // ------------------------------------------------------------------
  // CSV / Excel export
  // ------------------------------------------------------------------
  const [exportOpen, setExportOpen] = React.useState(false)
  const [exportScope, setExportScope] = React.useState<
    "selected" | "filtered" | "page"
  >("filtered")
  const [exportCols, setExportCols] = React.useState<Record<string, boolean>>(
    {},
  )

  // Columns that carry real row data (same set the Columns menu offers).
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
    [columns, allColumns],
  )

  const filteredCount = table.getFilteredRowModel().rows.length
  const pageCount = table.getRowModel().rows.length
  const selectedCount = table.getFilteredSelectedRowModel().rows.length

  const openExport = () => {
    // Default the picker to what's currently visible on screen.
    const visible: Record<string, boolean> = {}
    for (const col of exportColumns) {
      visible[col.id] = table.getColumn(col.id)?.getIsVisible() ?? true
    }
    setExportCols(visible)
    setExportScope(
      selectedCount > 0 && selectedCount < filteredCount
        ? "selected"
        : "filtered",
    )
    setExportOpen(true)
  }

  const exportRows = (): TData[] => {
    if (exportScope === "selected") {
      return table.getFilteredSelectedRowModel().rows.map((r) => r.original)
    }
    if (exportScope === "page") {
      return table.getRowModel().rows.map((r) => r.original)
    }
    return table.getFilteredRowModel().rows.map((r) => r.original)
  }

  const exportCell = (row: TData, colId: string): string => {
    const column = table.getColumn(colId)
    const accessorKey = (column?.columnDef as { accessorKey?: string })
      .accessorKey
    const raw =
      accessorKey !== undefined
        ? (row as Record<string, unknown>)[accessorKey]
        : undefined
    if (raw === null || raw === undefined) return ""
    if (raw instanceof Date) return raw.toISOString()
    if (typeof raw === "number") {
      // Epoch-millis timestamps (>= ~2001) export as ISO datetimes.
      if (raw > 1e12) return new Date(raw).toISOString()
      return String(raw)
    }
    if (typeof raw === "boolean") return raw ? "Yes" : "No"
    if (typeof raw === "object") return JSON.stringify(raw)
    return String(raw)
  }

  const download = (format: "csv" | "xls") => {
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
      filename = `${exportFileName}-${stamp}.csv`
    } else {
      // Excel opens HTML-table .xls files natively — no library needed.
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
      filename = `${exportFileName}-${stamp}.xls`
    }
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
    setExportOpen(false)
  }

  const selectAllFiltered = () => {
    const next: Record<string, boolean> = {}
    for (const r of table.getFilteredRowModel().rows) next[r.id] = true
    setRowSelection(next)
  }

  // Horizontal scroll state for the table body — the ui Table renders its
  // own overflow-x-auto container, so we locate it and mirror its state.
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
  }, [data, allColumns])

  const scrollTable = (dir: -1 | 1) => {
    const el = scrollElRef.current
    el?.scrollBy({ left: dir * el.clientWidth * 0.6, behavior: "smooth" })
  }

  const searchBox = (
    <div className="relative w-full sm:w-48">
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
  )

  const controls = (
    <>
      {filters.map((f) => (
        <Select key={f.id} value={f.value} onValueChange={f.onChange}>
          <SelectTrigger size="sm" className="w-[7.5rem] min-w-0 max-w-full">
            <SelectValue placeholder={f.label} />
          </SelectTrigger>
          <SelectContent>
            {f.options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ))}
      {renderBulkActions && selectedRows.length > 0
        ? renderBulkActions(selectedRows, table)
        : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            <IconColumns3 />
            <span className="hidden lg:inline">Columns</span>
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
                onCheckedChange={(value) => column.toggleVisibility(!!value)}
              >
                {column.id}
              </DropdownMenuCheckboxItem>
            ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {exportable ? (
        <Button variant="outline" size="sm" onClick={openExport}>
          <IconDownload />
          <span className="hidden lg:inline">Export</span>
        </Button>
      ) : null}
    </>
  )

  const activeFilterCount =
    columnFilters.length + (globalFilter.trim() !== "" ? 1 : 0)

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      {/* Collapsible search / filters / export bar */}
      <div className="overflow-hidden rounded-xl border bg-muted/30">
        <div className="flex items-center gap-2 px-3 py-1.5">
          <button
            type="button"
            onClick={() => setFiltersOpen((o) => !o)}
            className="flex min-w-0 items-center gap-1.5 text-xs font-black uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
          >
            <IconFilter className="size-3.5 shrink-0" />
            <span className="shrink-0">Search &amp; filters</span>
            {activeFilterCount > 0 ? (
              <span className="rounded-full bg-primary/15 px-1.5 py-px text-[10px] font-black normal-case tracking-normal text-primary">
                {activeFilterCount} active
              </span>
            ) : null}
            <IconChevronDown
              className={`size-4 shrink-0 transition-transform duration-200 ${
                filtersOpen ? "" : "-rotate-90"
              }`}
            />
          </button>
          {!filtersOpen ? (
            <span className="ml-2 hidden truncate text-xs text-muted-foreground sm:block">
              {filteredCount} row(s){globalFilter !== "" ? " matching search" : ""}
            </span>
          ) : null}
          {toolbar ? <div className="ml-auto flex items-center gap-1.5">{toolbar}</div> : null}
        </div>
        {filtersOpen ? (
          <div className="flex flex-col gap-2 border-t px-3 pb-3 pt-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {searchBox}
              {topFilters !== undefined ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {topFilters}
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-start gap-1.5">
              {controls}
            </div>
          </div>
        ) : null}
      </div>

      {selectable && selectedCount > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          <span className="font-medium">
            {selectedCount} of {filteredCount} row(s) selected
            {globalFilter !== "" || filters.length > 0
              ? " matching current filters"
              : ""}
            .
          </span>
          {selectedCount < filteredCount ? (
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={selectAllFiltered}
            >
              Select all {filteredCount}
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
        <UITable>
          <TableHeader className="bg-muted">
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    colSpan={header.colSpan}
                    className="px-4 py-3"
                  >
                    {header.isPlaceholder ? null : typeof header.column.columnDef.header === "string" ? (
                      header.column.getCanSort() ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                          onClick={() => header.column.toggleSorting()}
                        >
                          {header.column.columnDef.header}
                          {header.column.getIsSorted() === "asc"
                            ? " ↑"
                            : header.column.getIsSorted() === "desc"
                              ? " ↓"
                              : " ↕"}
                        </button>
                      ) : (
                        header.column.columnDef.header
                      )
                    ) : (
                      <FlexRender header={header} />
                    )}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.length ? (
              table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  data-state={row.getIsSelected() && "selected"}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id} className="px-4 py-3">
                      <FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={allColumns.length}
                  className="h-24 text-center"
                >
                  {emptyMessage}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </UITable>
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

      <div className="flex items-center justify-between">
        <div className="hidden flex-1 text-sm text-muted-foreground lg:flex">
          {selectable
            ? `${table.getFilteredSelectedRowModel().rows.length} of ${table.getFilteredRowModel().rows.length} row(s) selected.`
            : `${table.getFilteredRowModel().rows.length} row(s).`}
        </div>
        <div className="flex w-full items-center gap-8 lg:w-fit">
          <div className="hidden items-center gap-2 lg:flex">
            <Label htmlFor="entity-rows-per-page" className="text-sm font-medium">
              Rows per page
            </Label>
            <Select
              value={`${table.state.pagination.pageSize}`}
              onValueChange={(value) => table.setPageSize(Number(value))}
            >
              <SelectTrigger size="sm" className="w-20" id="entity-rows-per-page">
                <SelectValue placeholder={table.state.pagination.pageSize} />
              </SelectTrigger>
              <SelectContent side="top">
                {[10, 20, 30, 50].map((size) => (
                  <SelectItem key={size} value={`${size}`}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex w-fit items-center justify-center text-sm font-medium">
            Page {table.state.pagination.pageIndex + 1} of {table.getPageCount()}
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

      {/* Export dialog — pick scope + columns, download CSV or Excel */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Export data</DialogTitle>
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
                    ["selected", `Selected rows (${selectedCount})`],
                    ["filtered", `All filtered rows (${filteredCount})`],
                    ["page", `This page only (${pageCount})`],
                  ] as const
                ).map(([value, label]) => (
                  <label
                    key={value}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium ${
                      exportScope === value
                        ? "border-primary bg-primary/5"
                        : "border-border hover:bg-muted/50"
                    } ${value === "selected" && selectedCount === 0 ? "opacity-50" : ""}`}
                  >
                    <input
                      type="radio"
                      name="export-scope"
                      className="accent-primary"
                      checked={exportScope === value}
                      disabled={value === "selected" && selectedCount === 0}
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
              onClick={() => download("xls")}
            >
              Excel (.xls)
            </Button>
            <Button
              disabled={!exportColumns.some((c) => exportCols[c.id])}
              onClick={() => download("csv")}
            >
              <IconDownload />
              CSV
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// Shared sortable header button.
export function SortableHead({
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
      {sorted === "asc" ? "↑" : sorted === "desc" ? "↓" : "↕"}
    </Button>
  )
}
