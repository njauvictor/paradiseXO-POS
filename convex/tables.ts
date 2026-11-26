import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireRole, resolveActor } from "./lib";
import type { Role } from "./lib";
import { requireAdmin } from "./authz";
import { logAudit } from "./audit";

const TABLE_ROLES: Role[] = [
  "waiter",
  "counter",
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

export const tableStatusValidator = v.union(
  v.literal("empty"),
  v.literal("occupied"),
  v.literal("attention"),
  v.literal("served"),
  v.literal("reserved"),
);

const tableView = v.object({
  _id: v.id("tables"),
  tableNumber: v.string(),
  name: v.optional(v.string()),
  section: v.string(),
  status: tableStatusValidator,
  customerName: v.optional(v.string()),
  customerNote: v.optional(v.string()),
  currentOrderId: v.optional(v.id("orders")),
  orderNumber: v.optional(v.string()),
  orderStatus: v.optional(v.string()),
  orderTotalCents: v.optional(v.number()),
  currentBillId: v.optional(v.id("bills")),
  currentBillNumber: v.optional(v.string()),
  _creationTime: v.number(),
});

// ---------------------------------------------------------------------------
// Helpers used by orders/sales to keep table status in sync.
// ---------------------------------------------------------------------------

export async function occupyTable(
  ctx: MutationCtx,
  tableId: Id<"tables">,
  orderId: Id<"orders">,
  customerName: string | undefined,
  customerNote: string | undefined,
) {
  await ctx.db.patch("tables", tableId, {
    status: "occupied",
    currentOrderId: orderId,
    customerName,
    customerNote,
  });
}

// Release whichever table is linked to an order (order closed/cancelled).
// When the order belongs to a bill, the table only frees once every order
// on that bill has reached a terminal state.
export async function releaseTableForOrder(
  ctx: MutationCtx,
  order: Doc<"orders">,
) {
  if (order.tableId === undefined) return;
  if (order.billId !== undefined) {
    const siblings = await ctx.db
      .query("orders")
      .withIndex("by_bill", (q) => q.eq("billId", order.billId))
      .collect();
    const stillActive = siblings.some(
      (s) => s._id !== order._id && s.status !== "closed" && s.status !== "cancelled",
    );
    if (stillActive) return;
    const table = await ctx.db.get("tables", order.tableId);
    if (table === null || table.currentOrderId === undefined) return;
    // The table may point at any order on this bill — release it.
    const cur = await ctx.db.get("orders", table.currentOrderId);
    if (cur?.billId !== order.billId) return;
    await ctx.db.patch("tables", table._id, {
      status: "empty",
      currentOrderId: undefined,
      customerName: undefined,
      customerNote: undefined,
    });
    return;
  }
  const table = await ctx.db.get("tables", order.tableId);
  if (table === null) return;
  if (table.currentOrderId !== order._id) return;
  await ctx.db.patch("tables", table._id, {
    status: "empty",
    currentOrderId: undefined,
    customerName: undefined,
    customerNote: undefined,
  });
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export const listTables = query({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.array(tableView),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const tables = await ctx.db.query("tables").take(500);
    const result = [];
    for (const t of tables) {
      let orderNumber: string | undefined;
      let orderStatus: string | undefined;
      let orderTotalCents: number | undefined;
      let currentBillId: Id<"bills"> | undefined;
      let currentBillNumber: string | undefined;
      if (t.currentOrderId !== undefined) {
        const order = await ctx.db.get("orders", t.currentOrderId);
        if (order !== null) {
          orderNumber = order.orderNumber;
          orderStatus = order.status;
          orderTotalCents = order.totalCents;
          currentBillId = order.billId;
          currentBillNumber = order.billNumber;
        }
      }
      result.push({ ...t, orderNumber, orderStatus, orderTotalCents, currentBillId, currentBillNumber });
    }
    return result;
  },
});

// ---------------------------------------------------------------------------
// Mutations — admin manages the floor plan; staff update live status.
// ---------------------------------------------------------------------------

export const createTable = mutation({
  args: {
    tableNumber: v.string(),
    name: v.optional(v.string()),
    section: v.string(),
    status: v.optional(tableStatusValidator),
  },
  returns: v.id("tables"),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const tableNumber = args.tableNumber.trim();
    const section = args.section.trim();
    if (tableNumber === "") throw new ConvexError("Table number is required");
    if (section === "") throw new ConvexError("Section is required");
    const dupe = await ctx.db
      .query("tables")
      .withIndex("by_tableNumber", (q) => q.eq("tableNumber", tableNumber))
      .first();
    if (dupe !== null) throw new ConvexError("A table with that number exists");
    const id = await ctx.db.insert("tables", {
      tableNumber,
      name: args.name?.trim() || undefined,
      section,
      status: args.status ?? "empty",
    });
    await logAudit(ctx, { userId }, {
      action: "table.created",
      category: "system",
      summary: `Table created — ${tableNumber} (${section})`,
      resourceType: "tables",
      resourceId: id,
    });
    return id;
  },
});

export const updateTable = mutation({
  args: {
    _id: v.id("tables"),
    tableNumber: v.optional(v.string()),
    name: v.optional(v.union(v.string(), v.null())),
    section: v.optional(v.string()),
    customerName: v.optional(v.union(v.string(), v.null())),
    customerNote: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const { _id, ...rest } = args;
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest) as [string, unknown][]) {
      if (value === undefined) continue;
      patch[key] = value === null ? undefined : value;
    }
    if (typeof patch.tableNumber === "string") {
      patch.tableNumber = patch.tableNumber.trim();
      if (patch.tableNumber === "") {
        throw new ConvexError("Table number is required");
      }
    }
    if (typeof patch.section === "string") {
      patch.section = patch.section.trim();
      if (patch.section === "") throw new ConvexError("Section is required");
    }
    if (patch.tableNumber !== undefined) {
      const dupe = await ctx.db
        .query("tables")
        .withIndex("by_tableNumber", (q) =>
          q.eq("tableNumber", patch.tableNumber as string),
        )
        .first();
      if (dupe !== null && dupe._id !== _id) {
        throw new ConvexError("A table with that number exists");
      }
    }
    await ctx.db.patch("tables", _id, patch);
    await logAudit(ctx, { userId }, {
      action: "table.updated",
      category: "system",
      summary: `Table updated — ${patch.tableNumber ?? _id}`,
      resourceType: "tables",
      resourceId: _id,
      metadata: { patch },
    });
    return null;
  },
});

// Live status + occupant info — waiters/counter can flag attention etc.
export const setTableStatus = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    tableId: v.id("tables"),
    status: tableStatusValidator,
    customerName: v.optional(v.union(v.string(), v.null())),
    customerNote: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, TABLE_ROLES);
    const table = await ctx.db.get("tables", args.tableId);
    if (table === null) throw new ConvexError("Table not found");
    const patch: Record<string, unknown> = { status: args.status };
    if (args.customerName !== undefined) {
      patch.customerName =
        args.customerName === null ? undefined : args.customerName.trim() || undefined;
    }
    if (args.customerNote !== undefined) {
      patch.customerNote =
        args.customerNote === null ? undefined : args.customerNote.trim() || undefined;
    }
    // Freeing a table manually clears its occupant.
    if (args.status === "empty") {
      patch.currentOrderId = undefined;
      patch.customerName = undefined;
      patch.customerNote = undefined;
    }
    await ctx.db.patch("tables", args.tableId, patch);
    if (args.status !== table.status) {
      await logAudit(ctx, actor, {
        action: "table.status_changed",
        category: "system",
        summary: `Table ${table.tableNumber}: ${table.status} → ${args.status}`,
        resourceType: "tables",
        resourceId: args.tableId,
        metadata: { from: table.status, to: args.status, customerName: args.customerName },
      });
    }
    return null;
  },
});

export const deleteTable = mutation({
  args: { _id: v.id("tables") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const table = await ctx.db.get("tables", args._id);
    if (table === null) throw new ConvexError("Table not found");
    if (table.currentOrderId !== undefined) {
      throw new ConvexError("Table has an active order — close it first");
    }
    await ctx.db.delete("tables", args._id);
    await logAudit(ctx, { userId }, {
      action: "table.deleted",
      category: "system",
      severity: "warning",
      summary: `Table deleted — ${table.tableNumber} (${table.section})`,
      resourceType: "tables",
      resourceId: args._id,
    });
    return null;
  },
});

