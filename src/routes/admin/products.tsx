import * as React from "react"
import { useAction, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconPlus, IconTrash, IconPencil, IconDotsVertical, IconPhoto } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable  } from "#/components/admin/EntityTable"
import type {EntityColumnDef} from "#/components/admin/EntityTable";
import { formatCents, formatDateTime, parseCents } from "#/lib/format"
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

export const Route = createFileRoute("/admin/products")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.catalog.listProducts, { includeInactive: true }),
      () => convex.query(api.catalog.listCategories, { includeInactive: true }),
    ]),
  component: RouteComponent,
})

type Product = {
  _id: Id<"products">
  _creationTime: number
  name: string
  sku?: string
  brand?: string
  size?: string
  shotsPerUnit?: number
  shotPriceCents?: number
  categoryId: Id<"categories">
  priceCents: number
  costCents?: number
  unit?: string
  imageStorageId?: Id<"_storage">
  imageUrl?: string
  trackStock: boolean
  stockQty?: number
  lowStockThreshold?: number
  isActive: boolean
}
type Category = {
  _id: Id<"categories">
  name: string
  sortOrder?: number
  isActive: boolean
}

type DialogState =
  | { mode: "create" }
  | { mode: "edit"; product: Product }
  | { mode: "delete"; product: Product }
  | null

const EMPTY_PRODUCT = {
  name: "",
  sku: "",
  brand: "",
  size: "",
  shots: "",
  shotPrice: "",
  sellByShots: false,
  categoryId: "" as string,
  price: "",
  cost: "",
  unit: "",
  trackStock: true,
  lowStock: "",
  isActive: true,
}

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  if (profile === undefined) return <p className="p-6 text-muted-foreground">Loading…</p>
  if (profile === null || !["admin", "super-admin"].includes(profile.role)) {
    return <p className="p-6 text-muted-foreground">Admins only.</p>
  }
  return (
    <Tabs defaultValue="products" className="w-full flex-col gap-4">
      <TabsList className="mx-4 mt-4">
        <TabsTrigger value="products">Products</TabsTrigger>
        <TabsTrigger value="categories">Categories</TabsTrigger>
      </TabsList>
      <TabsContent value="products" className="p-4">
        <ProductsTable />
      </TabsContent>
      <TabsContent value="categories" className="p-4">
        <CategoriesTable />
      </TabsContent>
    </Tabs>
  )
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

function ProductsTable() {
  const products = useQuery(api.catalog.listProducts, { includeInactive: true })
  const categories = useQuery(api.catalog.listCategories, {
    includeInactive: true,
  })
  const [categoryFilter, setCategoryFilter] = React.useState("all")
  const [brandFilter, setBrandFilter] = React.useState("all")
  const [statusFilter, setStatusFilter] = React.useState("all")
  const [stockFilter, setStockFilter] = React.useState("all")
  const [dialog, setDialog] = React.useState<DialogState>(null)
  const [form, setForm] = React.useState(EMPTY_PRODUCT)
  const [formError, setFormError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)
  const [imageFile, setImageFile] = React.useState<File | null>(null)
  const [imagePreview, setImagePreview] = React.useState<string | null>(null)

  const createProduct = useMutation(api.catalog.createProduct)
  const updateProduct = useMutation(api.catalog.updateProduct)
  const deleteProduct = useMutation(api.catalog.deleteProduct)
  const generateUploadUrl = useAction(api.ops.generateUploadUrl)

  const catName = React.useCallback(
    (id: Id<"categories">) =>
      categories?.find((c) => c._id === id)?.name ?? "—",
    [categories],
  )

  const brands = React.useMemo(() => {
    const set = new Set<string>()
    for (const p of products ?? []) {
      if (p.brand !== undefined && p.brand.trim() !== "") set.add(p.brand)
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [products])

  const filtered = React.useMemo(() => {
    return ((products ?? []) as Product[]).filter((p) => {
      if (categoryFilter !== "all" && p.categoryId !== categoryFilter) {
        return false
      }
      if (brandFilter !== "all" && (p.brand ?? "") !== brandFilter) {
        return false
      }
      if (
        statusFilter !== "all" &&
        (p.isActive ? "active" : "inactive") !== statusFilter
      ) {
        return false
      }
      if (stockFilter === "tracked" && !p.trackStock) return false
      if (stockFilter === "untracked" && p.trackStock) return false
      if (stockFilter === "low") {
        const low =
          p.trackStock &&
          p.stockQty !== undefined &&
          p.lowStockThreshold !== undefined &&
          p.stockQty <= p.lowStockThreshold
        if (!low) return false
      }
      return true
    })
  }, [products, categoryFilter, brandFilter, statusFilter, stockFilter])

  const openCreate = () => {
    setForm(EMPTY_PRODUCT)
    setFormError(null)
    setImageFile(null)
    setImagePreview(null)
    setDialog({ mode: "create" })
  }
  const openEdit = (product: Product) => {
    setForm({
      name: product.name,
      sku: product.sku ?? "",
      brand: product.brand ?? "",
      size: product.size ?? "",
      shots:
        product.shotsPerUnit !== undefined ? String(product.shotsPerUnit) : "",
      shotPrice:
        product.shotPriceCents !== undefined
          ? (product.shotPriceCents / 100).toFixed(2)
          : "",
      sellByShots: product.shotsPerUnit !== undefined,
      categoryId: product.categoryId,
      price: (product.priceCents / 100).toFixed(2),
      cost:
        product.costCents !== undefined
          ? (product.costCents / 100).toFixed(2)
          : "",
      unit: product.unit ?? "",
      trackStock: product.trackStock,
      lowStock:
        product.lowStockThreshold !== undefined
          ? String(product.lowStockThreshold)
          : "",
      isActive: product.isActive,
    })
    setFormError(null)
    setImageFile(null)
    setImagePreview(null)
    setDialog({ mode: "edit", product })
  }

  const uploadImageIfAny = async (): Promise<Id<"_storage"> | undefined> => {
    if (imageFile === null) return undefined
    const uploadUrl = await generateUploadUrl({})
    const res = await fetch(uploadUrl, {
      method: "POST",
      headers: { "Content-Type": imageFile.type },
      body: imageFile,
    })
    const json = (await res.json()) as { storageId?: Id<"_storage"> }
    if (!res.ok || json.storageId === undefined) {
      throw new Error("Image upload failed")
    }
    return json.storageId
  }

  const submit = async () => {
    setFormError(null)
    setPending(true)
    try {
      const priceCents = parseCents(form.price)
      if (priceCents === null) {
        setFormError("Enter a valid price")
        return
      }
      const costCents =
        form.cost.trim() === "" ? undefined : parseCents(form.cost)
      if (form.cost.trim() !== "" && costCents === null) {
        setFormError("Enter a valid cost price")
        return
      }
      if (form.categoryId === "") {
        setFormError("Choose a category")
        return
      }
      const shotsPerUnit = form.sellByShots
        ? form.shots.trim() === ""
          ? undefined
          : Number(form.shots)
        : undefined
      if (form.sellByShots && form.shots.trim() === "") {
        setFormError("Enter how many shots/glasses per unit")
        return
      }
      if (shotsPerUnit !== undefined && (!Number.isInteger(shotsPerUnit) || shotsPerUnit <= 0)) {
        setFormError("Shots per unit must be a positive whole number")
        return
      }
      let shotPriceCents: number | null | undefined
      if (shotsPerUnit !== undefined) {
        if (form.shotPrice.trim() === "") {
          setFormError("Enter a price per shot/glass")
          return
        }
        shotPriceCents = parseCents(form.shotPrice)
        if (shotPriceCents === null) {
          setFormError("Enter a valid shot/glass price")
          return
        }
      }
      const lowStockThreshold =
        form.lowStock.trim() === "" ? undefined : Number(form.lowStock)
      if (
        lowStockThreshold !== undefined &&
        (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0)
      ) {
        setFormError("Low stock alert must be a non-negative whole number")
        return
      }
      const imageStorageId = await uploadImageIfAny()
      if (dialog?.mode === "create") {
        await createProduct({
          name: form.name.trim(),
          sku: form.sku.trim() || undefined,
          brand: form.brand.trim() || undefined,
          size: form.size.trim() || undefined,
          shotsPerUnit,
          shotPriceCents: shotPriceCents ?? undefined,
          categoryId: form.categoryId as Id<"categories">,
          priceCents,
          costCents: costCents ?? undefined,
          unit: form.unit.trim() || undefined,
          imageStorageId,
          trackStock: form.trackStock,
          lowStockThreshold,
        })
        toast.success(`Product "${form.name}" created`)
      } else if (dialog?.mode === "edit") {
        await updateProduct({
          _id: dialog.product._id,
          name: form.name.trim(),
          sku: form.sku.trim() === "" ? null : form.sku.trim(),
          brand: form.brand.trim() === "" ? null : form.brand.trim(),
          size: form.size.trim() === "" ? null : form.size.trim(),
          shotsPerUnit: shotsPerUnit ?? null,
          shotPriceCents: shotPriceCents ?? null,
          categoryId: form.categoryId as Id<"categories">,
          priceCents,
          costCents: costCents ?? null,
          unit: form.unit.trim() === "" ? null : form.unit.trim(),
          imageStorageId: imageStorageId ?? null,
          trackStock: form.trackStock,
          lowStockThreshold: lowStockThreshold ?? null,
          isActive: form.isActive,
        })
        toast.success("Product updated")
      }
      setDialog(null)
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
      await deleteProduct({ _id: dialog.product._id })
      setDialog(null)
      toast.success(`Deleted ${dialog.product.name}`)
    } catch (cause) {
      toast.error(errorText(cause))
      setDialog(null)
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Product>[]>(
    () => [
      {
        id: "image",
        header: "Photo",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.imageUrl ? (
            <img
              src={row.original.imageUrl}
              alt={row.original.name}
              className="size-10 rounded-md border object-cover"
            />
          ) : (
            <div className="flex size-10 items-center justify-center rounded-md border bg-muted text-muted-foreground">
              <IconPhoto className="size-4" />
            </div>
          ),
      },
      {
        accessorKey: "name",
        header: "Name",
      },
      {
        accessorKey: "sku",
        header: "SKU",
        cell: ({ row }) => row.original.sku ?? "—",
      },
      {
        accessorKey: "brand",
        header: "Brand",
        cell: ({ row }) => row.original.brand ?? "—",
      },
      {
        accessorKey: "size",
        header: "Size",
        cell: ({ row }) => row.original.size ?? "—",
      },
      {
        accessorKey: "shotsPerUnit",
        header: "Servings",
        cell: ({ row }) =>
          row.original.shotsPerUnit !== undefined
            ? `${row.original.shotsPerUnit}${
                row.original.shotPriceCents !== undefined
                  ? ` · ${formatCents(row.original.shotPriceCents)}/serve`
                  : ""
              }`
            : "—",
      },
      {
        id: "category",
        header: "Category",
        accessorFn: (row) => catName(row.categoryId),
        cell: ({ row }) => catName(row.original.categoryId),
      },
      {
        accessorKey: "priceCents",
        header: "Price",
        cell: ({ row }) => formatCents(row.original.priceCents),
      },
      {
        accessorKey: "costCents",
        header: "Cost",
        cell: ({ row }) => formatCents(row.original.costCents),
      },
      {
        accessorKey: "trackStock",
        header: "Stock",
        cell: ({ row }) =>
          row.original.trackStock ? (
            <span className="flex items-center gap-1.5">
              <Badge variant="secondary">Tracked</Badge>
              <span className="text-xs font-bold tabular-nums">
                {row.original.stockQty ?? 0}
              </span>
              {row.original.lowStockThreshold !== undefined ? (
                <span className="text-xs text-muted-foreground">
                  alert ≤{row.original.lowStockThreshold}
                </span>
              ) : null}
            </span>
          ) : (
            <Badge variant="outline">Untracked</Badge>
          ),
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
        accessorKey: "_creationTime",
        header: "Added",
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {formatDateTime(row.original._creationTime)}
          </span>
        ),
      },
      {
        id: "actions",
        cell: ({ row }) => {
          const product = row.original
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
                <DropdownMenuItem onClick={() => openEdit(product)}>
                  <IconPencil /> Edit
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setDialog({ mode: "delete", product })}
                >
                  <IconTrash /> Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        },
      },
    ],
    [catName],
  )

  if (products === undefined || categories === undefined) {
    return <p className="text-muted-foreground">Loading…</p>
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(p) => p._id}
        selectable
        defaultHiddenColumns={[
          "sku",
          "brand",
          "size",
          "shotsPerUnit",
          "costCents",
          "_creationTime",
        ]}
        filters={[
          {
            id: "category",
            label: "Category",
            value: categoryFilter,
            onChange: setCategoryFilter,
            options: [
              { value: "all", label: "All categories" },
              ...categories.map((c) => ({
                value: c._id,
                label: c.name,
              })),
            ],
          },
          {
            id: "brand",
            label: "Brand",
            value: brandFilter,
            onChange: setBrandFilter,
            options: [
              { value: "all", label: "All brands" },
              ...brands.map((b) => ({ value: b, label: b })),
            ],
          },
          {
            id: "status",
            label: "Status",
            value: statusFilter,
            onChange: setStatusFilter,
            options: [
              { value: "all", label: "All statuses" },
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ],
          },
          {
            id: "stock",
            label: "Stock",
            value: stockFilter,
            onChange: setStockFilter,
            options: [
              { value: "all", label: "All stock" },
              { value: "tracked", label: "Tracked" },
              { value: "untracked", label: "Untracked" },
              { value: "low", label: "Low stock" },
            ],
          },
        ]}
        toolbar={
          <Button size="sm" onClick={openCreate}>
            <IconPlus /> Add Product
          </Button>
        }
        emptyMessage="No products yet — add your first product."
      />

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {dialog?.mode === "create" ? "Add product" : "Edit product"}
            </DialogTitle>
            <DialogDescription>
              {dialog?.mode === "create"
                ? "Create a sellable product."
                : `Editing ${dialog?.mode === "edit" ? dialog.product.name : ""}`}
            </DialogDescription>
          </DialogHeader>

          {dialog?.mode === "delete" ? (
            <>
              <p className="text-sm text-muted-foreground">
                Delete <span className="font-medium">{dialog.product.name}</span>?
                This can't be undone.
              </p>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDialog(null)} disabled={pending}>
                  Cancel
                </Button>
                <Button variant="destructive" onClick={() => void confirmDelete()} disabled={pending}>
                  {pending ? "Deleting…" : "Delete"}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                void submit()
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="p-name">Name</Label>
                <Input
                  id="p-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  disabled={pending}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="p-sku">SKU / Barcode</Label>
                  <Input
                    id="p-sku"
                    value={form.sku}
                    onChange={(e) => setForm({ ...form, sku: e.target.value })}
                    disabled={pending}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Category</Label>
                  <Select
                    value={form.categoryId}
                    onValueChange={(v) => setForm({ ...form, categoryId: v })}
                    disabled={pending}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select category" />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((c) => (
                        <SelectItem key={c._id} value={c._id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="p-brand">Brand</Label>
                  <Input
                    id="p-brand"
                    value={form.brand}
                    onChange={(e) => setForm({ ...form, brand: e.target.value })}
                    placeholder="e.g. Tusker, Jack Daniel's"
                    disabled={pending}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="p-size">Size / Volume</Label>
                  <Input
                    id="p-size"
                    value={form.size}
                    onChange={(e) => setForm({ ...form, size: e.target.value })}
                    placeholder="1L, 500ml, 275ml, bottle…"
                    disabled={pending}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={form.sellByShots}
                  onCheckedChange={(v) =>
                    setForm({ ...form, sellByShots: v === true })
                  }
                  disabled={pending}
                />
                Sold by shots / glasses (wine by glass, whisky by shot)
              </label>
              {form.sellByShots ? (
                <div className="grid grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="p-shots">Shots / glasses per unit</Label>
                    <Input
                      id="p-shots"
                      inputMode="numeric"
                      value={form.shots}
                      onChange={(e) =>
                        setForm({ ...form, shots: e.target.value.replace(/\D/g, "") })
                      }
                      placeholder="e.g. 25"
                      disabled={pending}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="p-shotprice">Price per shot / glass (KES)</Label>
                    <Input
                      id="p-shotprice"
                      inputMode="decimal"
                      value={form.shotPrice}
                      onChange={(e) =>
                        setForm({ ...form, shotPrice: e.target.value })
                      }
                      placeholder="0.00"
                      required
                      disabled={pending}
                    />
                  </div>
                </div>
              ) : null}
              <div className="grid grid-cols-3 gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="p-price">Price (KES)</Label>
                  <Input
                    id="p-price"
                    inputMode="decimal"
                    value={form.price}
                    onChange={(e) => setForm({ ...form, price: e.target.value })}
                    placeholder="0.00"
                    required
                    disabled={pending}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="p-cost">Cost (KES)</Label>
                  <Input
                    id="p-cost"
                    inputMode="decimal"
                    value={form.cost}
                    onChange={(e) => setForm({ ...form, cost: e.target.value })}
                    placeholder="0.00"
                    disabled={pending}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="p-unit">Unit</Label>
                  <Input
                    id="p-unit"
                    value={form.unit}
                    onChange={(e) => setForm({ ...form, unit: e.target.value })}
                    placeholder="bottle"
                    disabled={pending}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="p-image">Photo</Label>
                <Input
                  id="p-image"
                  type="file"
                  accept="image/*"
                  disabled={pending}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null
                    setImageFile(file)
                    setImagePreview(file ? URL.createObjectURL(file) : null)
                  }}
                />
                {imagePreview ? (
                  <img
                    src={imagePreview}
                    alt="Preview"
                    className="h-24 w-24 rounded-md border object-cover"
                  />
                ) : dialog?.mode === "edit" && dialog.product.imageStorageId ? (
                  <p className="text-xs text-muted-foreground">
                    <IconPhoto className="mr-1 inline size-3" />
                    A photo is already set — choose a new file to replace it.
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-6">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={form.trackStock}
                    onCheckedChange={(v) =>
                      setForm({ ...form, trackStock: v === true })
                    }
                    disabled={pending}
                  />
                  Track stock
                </label>
                {form.trackStock ? (
                  <div className="flex items-center gap-2 text-sm">
                    <Label htmlFor="p-lowstock" className="text-xs">
                      Low stock alert at
                    </Label>
                    <Input
                      id="p-lowstock"
                      inputMode="numeric"
                      className="h-8 w-24"
                      placeholder="e.g. 6"
                      value={form.lowStock}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          lowStock: e.target.value.replace(/\D/g, ""),
                        })
                      }
                      disabled={pending}
                    />
                    <span className="text-xs text-muted-foreground">units</span>
                  </div>
                ) : null}
                {dialog?.mode === "edit" ? (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={form.isActive}
                      onCheckedChange={(v) =>
                        setForm({ ...form, isActive: v === true })
                      }
                      disabled={pending}
                    />
                    Active
                  </label>
                ) : null}
              </div>
              {formError ? (
                <p role="alert" className="text-sm text-destructive">
                  {formError}
                </p>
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
                      ? "Create product"
                      : "Save changes"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

type CatDialog =
  | { mode: "create" }
  | { mode: "edit"; category: Category }
  | { mode: "delete"; category: Category }
  | null

function CategoriesTable() {
  const categories = useQuery(api.catalog.listCategories, {
    includeInactive: true,
  })
  const [dialog, setDialog] = React.useState<CatDialog>(null)
  const [name, setName] = React.useState("")
  const [sortOrder, setSortOrder] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const createCategory = useMutation(api.catalog.createCategory)
  const updateCategory = useMutation(api.catalog.updateCategory)
  const deleteCategory = useMutation(api.catalog.deleteCategory)

  const openCreate = () => {
    setName("")
    setSortOrder("")
    setError(null)
    setDialog({ mode: "create" })
  }
  const openEdit = (category: Category) => {
    setName(category.name)
    setSortOrder(category.sortOrder?.toString() ?? "")
    setError(null)
    setDialog({ mode: "edit", category })
  }

  const submit = async () => {
    setError(null)
    setPending(true)
    try {
      const order = sortOrder.trim() === "" ? undefined : Number(sortOrder)
      if (dialog?.mode === "create") {
        await createCategory({ name: name.trim(), sortOrder: order })
        toast.success(`Category "${name.trim()}" created`)
      } else if (dialog?.mode === "edit") {
        await updateCategory({
          _id: dialog.category._id,
          name: name.trim(),
          sortOrder: order,
        })
        toast.success("Category updated")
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
      await deleteCategory({ _id: dialog.category._id })
      setDialog(null)
      toast.success(`Deleted ${dialog.category.name}`)
    } catch (cause) {
      toast.error(errorText(cause))
      setDialog(null)
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Category>[]>(
    () => [
      { accessorKey: "name", header: "Name" },
      {
        accessorKey: "sortOrder",
        header: "Sort order",
        cell: ({ row }) => row.original.sortOrder ?? "—",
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
          const category = row.original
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
                <DropdownMenuItem onClick={() => openEdit(category)}>
                  <IconPencil /> Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    void updateCategory({
                      _id: category._id,
                      isActive: !category.isActive,
                    })
                  }
                >
                  {category.isActive ? "Deactivate" : "Activate"}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setDialog({ mode: "delete", category })}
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

  if (categories === undefined) {
    return <p className="text-muted-foreground">Loading…</p>
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <EntityTable
        data={categories}
        columns={columns}
        getRowId={(c) => c._id}
        selectable
        toolbar={
          <Button size="sm" onClick={openCreate}>
            <IconPlus /> Add Category
          </Button>
        }
        emptyMessage="No categories yet — e.g. Beer, Beverage, Wine, Shisha."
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
              {dialog?.mode === "create" ? "Add category" : "Edit category"}
            </DialogTitle>
            <DialogDescription>
              {dialog?.mode === "delete"
                ? `Delete "${dialog.category.name}"? This can't be undone.`
                : "Categories group products on the POS and in reports."}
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
                <Label htmlFor="c-name">Name</Label>
                <Input
                  id="c-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Beer, Beverage, Wine…"
                  required
                  disabled={pending}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="c-order">Sort order (optional)</Label>
                <Input
                  id="c-order"
                  inputMode="numeric"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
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
