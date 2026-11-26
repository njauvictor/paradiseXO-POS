import { ConvexError, v } from "convex/values";
import { action, mutation, query } from "./_generated/server";
import { requireAdmin } from "./authz";
import {
  formatNumber,
  getOpenShift,
  nextNumber,
  requireRole,
  resolveActor
  
} from "./lib";
import type {Role} from "./lib";
import { logAudit } from "./audit";

const STAFF_ROLES: Role[] = [
  "waiter",
  "counter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];
const MANAGE_ROLES: Role[] = [
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

// ---------------------------------------------------------------------------
// Expense categories
// ---------------------------------------------------------------------------

export const listExpenseCategories = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(
    v.object({
      _id: v.id("expenseCategories"),
      _creationTime: v.number(),
      name: v.string(),
      isActive: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    return await ctx.db.query("expenseCategories").take(200);
  },
});

export const createExpenseCategory = mutation({
  args: { name: v.string() },
  returns: v.id("expenseCategories"),
  handler: async (ctx, { name }) => {
    const userId = await requireAdmin(ctx);
    const trimmed = name.trim();
    if (trimmed.length === 0) throw new ConvexError("Name is required");
    const id = await ctx.db.insert("expenseCategories", {
      name: trimmed,
      isActive: true,
    });
    await logAudit(ctx, { userId }, {
      action: "expense.category_created",
      category: "system",
      summary: `Expense category created — ${trimmed}`,
      resourceType: "expenseCategories",
      resourceId: id,
    });
    return id;
  },
});

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

export const addExpense = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    categoryId: v.id("expenseCategories"),
    amountCents: v.number(),
    description: v.string(),
    receiptDocumentId: v.optional(v.id("documents")),
  },
  returns: v.id("expenses"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, STAFF_ROLES);
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new ConvexError("Amount must be a positive whole number of cents");
    }
    const category = await ctx.db.get("expenseCategories", args.categoryId);
    if (category === null || !category.isActive) {
      throw new ConvexError("Expense category not found");
    }
    const shift = await getOpenShift(ctx, actor.staff._id);
    const id = await ctx.db.insert("expenses", {
      categoryId: args.categoryId,
      amountCents: args.amountCents,
      description: args.description.trim(),
      spentByStaffId: actor.staff._id,
      shiftId: shift?._id,
      receiptDocumentId: args.receiptDocumentId,
    });
    await logAudit(ctx, actor, {
      action: "expense.recorded",
      category: "system",
      summary: `Expense — ${category.name}: KES ${(args.amountCents / 100).toFixed(2)} · ${args.description.trim()}`,
      resourceType: "expenses",
      resourceId: id,
      metadata: {
        amountCents: args.amountCents,
        categoryId: args.categoryId,
        categoryName: category.name,
        description: args.description.trim(),
        shiftId: shift?._id,
      },
    });
    return id;
  },
});

export const listExpenses = query({
  args: {
    sessionToken: v.optional(v.string()),
    categoryId: v.optional(v.id("expenseCategories")),
    limit: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id("expenses"),
      categoryName: v.string(),
      amountCents: v.number(),
      description: v.string(),
      spentByName: v.string(),
      shiftId: v.optional(v.id("shifts")),
      _creationTime: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, MANAGE_ROLES);
    const limit = Math.min(args.limit ?? 200, 500);
    const expenses =
      args.categoryId !== undefined
        ? await ctx.db
            .query("expenses")
            .withIndex("by_category", (q) => q.eq("categoryId", args.categoryId!))
            .order("desc")
            .take(limit)
        : await ctx.db.query("expenses").order("desc").take(limit);
    const result = [];
    for (const e of expenses) {
      const category = await ctx.db.get("expenseCategories", e.categoryId);
      const who = await ctx.db.get("staffAccounts", e.spentByStaffId);
      result.push({
        _id: e._id,
        _creationTime: e._creationTime,
        categoryName: category?.name ?? "?",
        amountCents: e.amountCents,
        description: e.description,
        spentByName: who?.displayName ?? who?.username ?? "?",
        shiftId: e.shiftId,
      });
    }
    return result;
  },
});

// ---------------------------------------------------------------------------
// Customers (for invoices / tabs)
// ---------------------------------------------------------------------------

export const listCustomers = query({
  args: {
    sessionToken: v.optional(v.string()),
    includeInactive: v.optional(v.boolean()),
  },
  returns: v.array(
    v.object({
      _id: v.id("customers"),
      _creationTime: v.number(),
      name: v.string(),
      phone: v.optional(v.string()),
      note: v.optional(v.string()),
      isActive: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const customers = await ctx.db.query("customers").withIndex("by_name").take(500);
    return customers.filter((c) => args.includeInactive === true || c.isActive);
  },
});

export const createCustomer = mutation({
  args: {
    name: v.string(),
    phone: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  returns: v.id("customers"),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const name = args.name.trim();
    if (name.length === 0) throw new ConvexError("Customer name is required");
    const id = await ctx.db.insert("customers", {
      name,
      phone: args.phone?.trim() || undefined,
      note: args.note?.trim() || undefined,
      isActive: true,
    });
    await logAudit(ctx, { userId }, {
      action: "customer.created",
      category: "system",
      summary: `Customer created — ${name}`,
      resourceType: "customers",
      resourceId: id,
    });
    return id;
  },
});

export const updateCustomer = mutation({
  args: {
    _id: v.id("customers"),
    name: v.optional(v.string()),
    phone: v.optional(v.union(v.string(), v.null())),
    note: v.optional(v.union(v.string(), v.null())),
    isActive: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const { _id, ...rest } = args;
    const patch: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(rest) as [string, unknown][]) {
      if (val === undefined) continue;
      patch[k] = val === null ? undefined : val;
    }
    if (typeof patch.name === "string") {
      patch.name = patch.name.trim();
      if (patch.name === "") throw new ConvexError("Customer name is required");
    }
    await ctx.db.patch("customers", _id, patch);
    await logAudit(ctx, { userId }, {
      action: "customer.updated",
      category: "system",
      summary: `Customer updated — ${typeof patch.name === "string" ? patch.name : _id}`,
      resourceType: "customers",
      resourceId: _id,
      metadata: { patch },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Invoices — raise from a sale or standalone for a customer.
// ---------------------------------------------------------------------------

export const createInvoice = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    customerName: v.string(),
    saleId: v.optional(v.id("sales")),
    totalCents: v.number(),
    note: v.optional(v.string()),
    dueAt: v.optional(v.number()),
  },
  returns: v.id("invoices"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, MANAGE_ROLES);
    if (!Number.isInteger(args.totalCents) || args.totalCents < 0) {
      throw new ConvexError("Total must be a non-negative amount");
    }
    const customerName = args.customerName.trim();
    if (customerName.length === 0) throw new ConvexError("Customer name is required");
    if (args.saleId !== undefined) {
      const sale = await ctx.db.get("sales", args.saleId);
      if (sale === null) throw new ConvexError("Sale not found");
      const existing = await ctx.db
        .query("invoices")
        .withIndex("by_sale", (q) => q.eq("saleId", args.saleId))
        .first();
      if (existing !== null) throw new ConvexError("This sale already has an invoice");
    }
    const n = await nextNumber(ctx, "invoice");
    const invoiceNumber = formatNumber("INV", n);
    const id = await ctx.db.insert("invoices", {
      invoiceNumber,
      customerId: args.customerId,
      customerName,
      saleId: args.saleId,
      subtotalCents: args.totalCents,
      totalCents: args.totalCents,
      status: "sent",
      issuedByStaffId: actor.staff._id,
      dueAt: args.dueAt,
      note: args.note,
    });
    await logAudit(ctx, actor, {
      action: "invoice.created",
      category: "system",
      summary: `Invoice ${invoiceNumber} — ${customerName}: KES ${(args.totalCents / 100).toFixed(2)}`,
      resourceType: "invoices",
      resourceId: id,
      metadata: {
        invoiceNumber,
        customerName,
        totalCents: args.totalCents,
        saleId: args.saleId,
        dueAt: args.dueAt,
      },
    });
    return id;
  },
});

export const setInvoiceStatus = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    invoiceId: v.id("invoices"),
    status: v.union(
      v.literal("draft"),
      v.literal("sent"),
      v.literal("paid"),
      v.literal("void"),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, MANAGE_ROLES);
    const invoice = await ctx.db.get("invoices", args.invoiceId);
    if (invoice === null) throw new ConvexError("Invoice not found");
    await ctx.db.patch("invoices", args.invoiceId, {
      status: args.status,
      paidAt: args.status === "paid" ? Date.now() : undefined,
    });
    await logAudit(ctx, actor, {
      action: `invoice.${args.status}`,
      category: "system",
      severity: args.status === "paid" || args.status === "void" ? "warning" : "info",
      summary: `Invoice ${invoice.invoiceNumber} (${invoice.customerName}) → ${args.status}`,
      resourceType: "invoices",
      resourceId: args.invoiceId,
      metadata: {
        invoiceNumber: invoice.invoiceNumber,
        from: invoice.status,
        to: args.status,
        totalCents: invoice.totalCents,
      },
    });
    return null;
  },
});

export const listInvoices = query({
  args: {
    sessionToken: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("draft"),
        v.literal("sent"),
        v.literal("paid"),
        v.literal("void"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id("invoices"),
      invoiceNumber: v.string(),
      customerName: v.string(),
      saleId: v.optional(v.id("sales")),
      totalCents: v.number(),
      status: v.string(),
      issuedByName: v.string(),
      dueAt: v.optional(v.number()),
      paidAt: v.optional(v.number()),
      note: v.optional(v.string()),
      _creationTime: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, MANAGE_ROLES);
    const limit = Math.min(args.limit ?? 200, 500);
    const invoices =
      args.status !== undefined
        ? await ctx.db
            .query("invoices")
            .withIndex("by_status", (q) => q.eq("status", args.status!))
            .order("desc")
            .take(limit)
        : await ctx.db.query("invoices").order("desc").take(limit);
    const result = [];
    for (const inv of invoices) {
      const who = await ctx.db.get("staffAccounts", inv.issuedByStaffId);
      result.push({
        _id: inv._id,
        _creationTime: inv._creationTime,
        invoiceNumber: inv.invoiceNumber,
        customerName: inv.customerName,
        saleId: inv.saleId,
        totalCents: inv.totalCents,
        status: inv.status,
        issuedByName: who?.displayName ?? who?.username ?? "?",
        dueAt: inv.dueAt,
        paidAt: inv.paidAt,
        note: inv.note,
      });
    }
    return result;
  },
});

// ---------------------------------------------------------------------------
// Documents — uploaded files (contracts, supplier invoices, etc.)
// ---------------------------------------------------------------------------

export const generateUploadUrl = action({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    return await ctx.storage.generateUploadUrl();
  },
});

export const registerDocument = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    type: v.union(
      v.literal("invoice"),
      v.literal("receipt"),
      v.literal("expense_receipt"),
      v.literal("supplier_invoice"),
      v.literal("contract"),
      v.literal("other"),
    ),
    title: v.string(),
    storageId: v.id("_storage"),
    saleId: v.optional(v.id("sales")),
    invoiceId: v.optional(v.id("invoices")),
    expenseId: v.optional(v.id("expenses")),
  },
  returns: v.id("documents"),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, STAFF_ROLES);
    const title = args.title.trim();
    if (title.length === 0) throw new ConvexError("Document title is required");
    const id = await ctx.db.insert("documents", {
      type: args.type,
      title,
      storageId: args.storageId,
      saleId: args.saleId,
      invoiceId: args.invoiceId,
      expenseId: args.expenseId,
      uploadedByStaffId: actor.staff._id,
    });
    await logAudit(ctx, actor, {
      action: "document.uploaded",
      category: "system",
      summary: `Document uploaded — ${title} (${args.type})`,
      resourceType: "documents",
      resourceId: id,
      metadata: { type: args.type, title, saleId: args.saleId, invoiceId: args.invoiceId, expenseId: args.expenseId },
    });
    return id;
  },
});

export const listDocuments = query({
  args: {
    sessionToken: v.optional(v.string()),
    type: v.optional(
      v.union(
        v.literal("invoice"),
        v.literal("receipt"),
        v.literal("expense_receipt"),
        v.literal("supplier_invoice"),
        v.literal("contract"),
        v.literal("other"),
      ),
    ),
    limit: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id("documents"),
      type: v.string(),
      title: v.string(),
      url: v.union(v.string(), v.null()),
      uploadedByName: v.string(),
      saleId: v.optional(v.id("sales")),
      invoiceId: v.optional(v.id("invoices")),
      _creationTime: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const limit = Math.min(args.limit ?? 200, 500);
    const docs =
      args.type !== undefined
        ? await ctx.db
            .query("documents")
            .withIndex("by_type", (q) => q.eq("type", args.type!))
            .order("desc")
            .take(limit)
        : await ctx.db.query("documents").order("desc").take(limit);
    const result = [];
    for (const d of docs) {
      const who = await ctx.db.get("staffAccounts", d.uploadedByStaffId);
      result.push({
        _id: d._id,
        _creationTime: d._creationTime,
        type: d.type,
        title: d.title,
        url: await ctx.storage.getUrl(d.storageId),
        uploadedByName: who?.displayName ?? who?.username ?? "?",
        saleId: d.saleId,
        invoiceId: d.invoiceId,
      });
    }
    return result;
  },
});

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

export const listReceipts = query({
  args: {
    sessionToken: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.array(
    v.object({
      _id: v.id("receipts"),
      receiptNumber: v.string(),
      saleId: v.id("sales"),
      saleNumber: v.string(),
      issuedByName: v.string(),
      _creationTime: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const receipts = await ctx.db
      .query("receipts")
      .order("desc")
      .take(Math.min(args.limit ?? 200, 500));
    const result = [];
    for (const r of receipts) {
      const sale = await ctx.db.get("sales", r.saleId);
      const who = await ctx.db.get("staffAccounts", r.issuedByStaffId);
      result.push({
        _id: r._id,
        _creationTime: r._creationTime,
        receiptNumber: r.receiptNumber,
        saleId: r.saleId,
        saleNumber: sale?.saleNumber ?? "?",
        issuedByName: who?.displayName ?? who?.username ?? "?",
      });
    }
    return result;
  },
});
