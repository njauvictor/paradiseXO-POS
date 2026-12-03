import * as React from "react"
import { useAction, useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { toast } from "sonner"
import { IconExternalLink, IconFileUpload } from "@tabler/icons-react"

import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"
import { EntityTable  } from "#/components/admin/EntityTable"
import type {EntityColumnDef} from "#/components/admin/EntityTable";
import { formatDateTime } from "#/lib/format"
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
import { createFileRoute } from "@tanstack/react-router"
import { convex } from "#/lib/convexClient"
import { prefetchQueries } from "#/lib/prefetch"

export const Route = createFileRoute("/admin/documents")({
  loader: () =>
    prefetchQueries([
      () => convex.query(api.ops.listDocuments, { limit: 300 }),
    ]),
  component: RouteComponent,
})

type Doc = {
  _id: Id<"documents">
  type: string
  title: string
  url: string | null
  uploadedByName: string
  _creationTime: number
}

const DOC_TYPES = [
  { value: "invoice", label: "Invoice" },
  { value: "receipt", label: "Receipt" },
  { value: "expense_receipt", label: "Expense receipt" },
  { value: "supplier_invoice", label: "Supplier invoice" },
  { value: "contract", label: "Contract" },
  { value: "other", label: "Other" },
] as const

function errorText(cause: unknown): string {
  if (cause instanceof ConvexError) return String(cause.data)
  console.error(cause)
  return "Something went wrong. Please try again."
}

function RouteComponent() {
  const profile = useQuery(api.staff.myProfile)
  const [typeFilter, setTypeFilter] = React.useState("all")
  const docs = useQuery(
    api.ops.listDocuments,
    profile !== null && profile !== undefined ? { limit: 300 } : "skip",
  ) as Doc[] | undefined

  const [uploadOpen, setUploadOpen] = React.useState(false)
  const [type, setType] = React.useState<string>("other")
  const [title, setTitle] = React.useState("")
  const [file, setFile] = React.useState<File | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  const generateUploadUrl = useAction(api.ops.generateUploadUrl)
  const registerDocument = useMutation(api.ops.registerDocument)

  const filtered = (docs ?? []).filter(
    (d) => typeFilter === "all" || d.type === typeFilter,
  )

  const submit = async () => {
    setError(null)
    setPending(true)
    try {
      if (file === null) {
        setError("Choose a file")
        return
      }
      if (title.trim() === "") {
        setError("Enter a title")
        return
      }
      const uploadUrl = await generateUploadUrl()
      const res = await fetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": file.type },
        body: file,
      })
      if (!res.ok) throw new Error("Upload failed")
      const { storageId } = (await res.json()) as { storageId: Id<"_storage"> }
      await registerDocument({
        type: type as (typeof DOC_TYPES)[number]["value"],
        title: title.trim(),
        storageId,
      })
      toast.success("Document uploaded")
      setUploadOpen(false)
      setTitle("")
      setFile(null)
    } catch (cause) {
      const msg = errorText(cause)
      setError(msg)
      toast.error(msg)
    } finally {
      setPending(false)
    }
  }

  const columns = React.useMemo<EntityColumnDef<Doc>[]>(
    () => [
      {
        accessorKey: "type",
        header: "Type",
        cell: ({ row }) => (
          <Badge variant="secondary">
            {DOC_TYPES.find((t) => t.value === row.original.type)?.label ??
              row.original.type}
          </Badge>
        ),
      },
      { accessorKey: "title", header: "Title" },
      { accessorKey: "uploadedByName", header: "Uploaded by" },
      {
        accessorKey: "_creationTime",
        header: "Date",
        cell: ({ row }) => formatDateTime(row.original._creationTime),
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) =>
          row.original.url !== null ? (
            <Button variant="ghost" size="icon" asChild>
              <a href={row.original.url} target="_blank" rel="noreferrer">
                <IconExternalLink className="size-4" />
                <span className="sr-only">Open</span>
              </a>
            </Button>
          ) : null,
      },
    ],
    [],
  )

  if (profile === undefined || docs === undefined) {
    return <p className="p-6 text-muted-foreground">Loading…</p>
  }
  if (profile === null) {
    return <p className="p-6 text-muted-foreground">Sign in required.</p>
  }

  return (
    <div className="flex w-full flex-col gap-4 p-4">
      <EntityTable
        data={filtered}
        columns={columns}
        getRowId={(d) => d._id}
        selectable
        filters={[
          {
            id: "type",
            label: "Type",
            value: typeFilter,
            onChange: setTypeFilter,
            options: [
              { value: "all", label: "All types" },
              ...DOC_TYPES.map((t) => ({ value: t.value, label: t.label })),
            ],
          },
        ]}
        toolbar={
          <Button size="sm" onClick={() => {
            setType("other")
            setTitle("")
            setFile(null)
            setError(null)
            setUploadOpen(true)
          }}>
            <IconFileUpload /> Upload Document
          </Button>
        }
        emptyMessage="No documents uploaded yet."
      />

      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Upload document</DialogTitle>
            <DialogDescription>
              Supplier invoices, contracts, receipts — stored in Convex file storage.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label>Type</Label>
              <Select value={type} onValueChange={setType} disabled={pending}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DOC_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="doc-title">Title</Label>
              <Input
                id="doc-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                disabled={pending}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="doc-file">File</Label>
              <Input
                id="doc-file"
                type="file"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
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
              <Button type="button" variant="outline" onClick={() => setUploadOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Uploading…" : "Upload"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
