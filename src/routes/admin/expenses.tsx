import * as React from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconPlus, IconReceipt } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable  } from "#/components/admin/EntityTable"
import type {EntityColumnDef} from "#/components/admin/EntityTable";
import { formatCents, formatDateTime, parseCents } from "#/lib/format"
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
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/expenses")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.ops.listExpenses, { limit: 300 }),
      () => convex.query(api.ops.listExpenseCategories, {}),
    ]),
  component: RouteComponent,
})

type Expense = {
  _id: Id<"expenses">
  categoryName: string
  amountCents: number
  description: string
  spentByName: string
  _creationTime: number
}

type Category = { _id: Id<"expenseCategories">; name: string; isActive: boolean }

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
  const expenses = useQuery(
    api.ops.listExpenses,
    canManage ? { limit: 300 } : "skip",
  ) as Expense[] | undefined
  const categories = useQuery(
    api.ops.listExpenseCategories,
    canManage ? {} : "skip",
  ) as Category[] | undefined

  const [categoryFilter, setCategoryFilter] = React.useState("all")
  const [addOpen, setAddOpen] = React.useState(false)
  const [catOpen, setCatOpen] = React.useState(false)
  const [categoryId, setCategoryId] = React.useState("")
  const [amount, setAmount] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [newCatName, setNewCatName] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const addExpense = useMutation(api.ops.addExpense)
  const createCategory = useMutation(api.ops.createExpenseCategory)

  const filtered = (expenses ?? []).filter(
    (e) => categoryFilter === "all" || e.categoryName === categoryFilter,
  )
  const total = filtered.reduce((s, e) => s + e.amountCents, 0)

  const submitExpense = async () => {
    setError(null)
    setPending(true)
    try {
      const amountCents = parseCents(amount)
      if (categoryId === "") {
        setError("Choose a category")
        return
      }
      if (amountCents === null || amountCents <= 0) {
        setError("Enter a valid amount")
        return
      }
      if (description.trim() === "") {
        setError("Describe the expense")
        return
      }
      await addExpense({
        categoryId: categoryId as Id<"expenseCategories">,
        amountCents,
        description: description.trim(),
      })
      toast.success("Expense recorded")
      setAddOpen(false)
      setAmount("")
      setDescription("")
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const submitCategory = async () => {
    setError(null)
    setPending(true)
    try {
      await createCategory({ name: newCatName.trim() })
      toast.success("Category created")
      setCatOpen(false)
      setNewCatName("")
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Expense>[]>(
    () => [
      {
        accessorKey: "_creationTime",
        header: "Date",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        accessorKey: "categoryName",
        header: "Category",
        cell: ({ row }) => <Badge variant="secondary">{row.original.categoryName}</Badge>,
      },
      {
        accessorKey: "description",
        header: "Description",
      },
      {
        accessorKey: "amountCents",
        header: "Amount",
        cell: ({ row }) => formatCents(row.original.amountCents),
      },
      { accessorKey: "spentByName", header: "Spent by" },
    ],
    [],
  )

  const categoryNames = React.useMemo(
    () =>
      Array.from(new Set((expenses ?? []).map((e) => e.categoryName))).sort(),
    [expenses],
  )

  if (profile === undefined || expenses === undefined || categories === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null || !["admin", "super-admin", "manager", "supervisor", "accountant"].includes(profile.role)) {
    return (
      <p className="p-6 text-muted-foreground">
        Expenses require admin, supervisor or manager or accountant access.
      </p>
    )
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <IconReceipt className="size-4" />
        Total shown: <span className="font-semibold text-foreground">{formatCents(total)}</span>
      </div>
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(e) => e._id}
        selectable
        filters={[
          {
            id: "category",
            label: "Category",
            value: categoryFilter,
            onChange: setCategoryFilter,
            options: [
              { value: "all", label: "All categories" },
              ...categoryNames.map((c) => ({ value: c, label: c })),
            ],
          },
        ]}
        toolbar={
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setNewCatName("")
                setError(null)
                setCatOpen(true)
              }}
            >
              <IconPlus /> Category
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setCategoryId("")
                setAmount("")
                setDescription("")
                setError(null)
                setAddOpen(true)
              }}
            >
              <IconPlus /> Add Expense
            </Button>
          </div>
        }
        emptyMessage="No expenses recorded yet."
      />

      {/* Add expense */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add expense</DialogTitle>
            <DialogDescription>
              Records against your open shift and reduces expected cash.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitExpense()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label>Category</Label>
              <Select value={categoryId} onValueChange={setCategoryId} disabled={pending}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select category" />
                </SelectTrigger>
                <SelectContent>
                  {categories
                    .filter((c) => c.isActive)
                    .map((c) => (
                      <SelectItem key={c._id} value={c._id}>
                        {c.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="exp-amount">Amount (KES)</Label>
              <Input
                id="exp-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                required
                disabled={pending}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="exp-desc">Description</Label>
              <Textarea
                id="exp-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Ice delivery, staff meal…"
                required
                disabled={pending}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Add expense"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* New category */}
      <Dialog open={catOpen} onOpenChange={setCatOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New expense category</DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submitCategory()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cat-name">Name</Label>
              <Input
                id="cat-name"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="e.g. Utilities, Supplies…"
                required
                disabled={pending}
              />
            </div>
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCatOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Creating…" : "Create"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
