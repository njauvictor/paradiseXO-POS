import { AuditLog } from "convex-audit-log";
import { v } from "convex/values";

import { components } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { requireAdmin } from "./authz";
import type { Actor } from "./lib";

// Global audit trail — every meaningful staff/system action, kept forever
// (the component's cleanup is never exposed, so entries cannot be deleted
// from the app). Events are tagged by category for the admin tabs.
export const audit = new AuditLog(components.auditLog, {
  defaultRetentionDays: 3650,
  criticalRetentionDays: 3650,
  piiFields: ["pin", "pinHash", "password", "mpesaPin", "secret"],
});

export type AuditSeverity = "info" | "warning" | "error" | "critical";

export type AuditEntry = {
  // Namespaced action, e.g. "order.created", "payment.confirmed".
  action: string;
  // Primary category — drives the admin tabs: auth, order, bill, payment,
  // return, stock, staff, system. Extra tags (e.g. "wastage") can be added.
  category: string;
  tags?: string[];
  summary: string;
  resourceType?: string;
  resourceId?: string;
  severity?: AuditSeverity;
  metadata?: Record<string, unknown>;
};

// Accepts a POS Actor, a staffAccounts doc, a Convex Auth userId wrapper
// (admin mutations), or null for anonymous/system events.
export type AuditActor =
  | Actor
  | Doc<"staffAccounts">
  | { userId: Id<"users"> }
  | null;

async function staffOf(
  ctx: MutationCtx,
  actor: AuditActor,
): Promise<Doc<"staffAccounts"> | undefined> {
  if (actor === null) return undefined;
  if ("staff" in actor) return actor.staff;
  if ("role" in actor) return actor;
  const staff = await ctx.db
    .query("staffAccounts")
    .withIndex("by_userId", (q) => q.eq("userId", actor.userId))
    .unique();
  return staff ?? undefined;
}

export async function logAudit(
  ctx: MutationCtx,
  actor: AuditActor,
  entry: AuditEntry & { actorName?: string },
) {
  const staff = await staffOf(ctx, actor);
  const actorName =
    staff !== undefined
      ? staff.displayName || staff.username
      : (entry.actorName ?? "system");
  await audit.log(ctx, {
    action: entry.action,
    actorId: staff?._id,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    severity: entry.severity ?? "info",
    tags: [entry.category, ...(entry.tags ?? [])],
    metadata: {
      actorName,
      actorRole: staff?.role,
      summary: entry.summary,
      ...entry.metadata,
    },
  });
}

// ---------------------------------------------------------------------------
// Admin query — powers /admin/auditlogs. Read-only; there is intentionally
// no mutation here that can edit or delete audit entries.
// ---------------------------------------------------------------------------

export const listAuditLogs = query({
  args: {
    category: v.optional(v.string()),
    actions: v.optional(v.array(v.string())),
    search: v.optional(v.string()),
    from: v.optional(v.number()),
    to: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const result = (await ctx.runQuery(components.auditLog.lib.search, {
      filters: {
        tags: args.category !== undefined ? [args.category] : undefined,
        actions: args.actions,
        fromTimestamp: args.from,
        toTimestamp: args.to,
      },
      pagination: { limit: args.limit ?? 500 },
    })) as {
      items: Array<{
        _id: string;
        action: string;
        actorId?: string;
        resourceType?: string;
        resourceId?: string;
        severity: "info" | "warning" | "error" | "critical";
        tags?: string[];
        timestamp: number;
        metadata?: { actorName?: string; actorRole?: string; summary?: string } & Record<string, unknown>;
      }>;
      hasMore: boolean;
      cursor: string | null;
    };

    const q = args.search?.trim().toLowerCase() ?? "";
    const items = result.items
      .map((e) => ({
        _id: e._id,
        timestamp: e.timestamp,
        action: e.action,
        actorId: e.actorId,
        category: e.tags?.[0] ?? "system",
        tags: e.tags ?? [],
        actorName: e.metadata?.actorName ?? e.actorId ?? "—",
        actorRole: e.metadata?.actorRole,
        summary: e.metadata?.summary ?? "",
        resourceType: e.resourceType,
        resourceId: e.resourceId,
        severity: e.severity,
        metadata: e.metadata,
      }))
      .filter((e) => {
        if (q === "") return true;
        return [e.action, e.actorName, e.summary, e.resourceType ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(q);
      });
    return { items, hasMore: result.hasMore };
  },
});

// Single-entry detail for the admin "view" dialog — full metadata,
// ip/user-agent/session and diff fields.
export const getAuditLog = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    await requireAdmin(ctx);
    return await ctx.runQuery(components.auditLog.lib.get, { id });
  },
});

// Distinct action names for filter dropdowns.
export const listAuditActions = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return [
      "auth.login",
      "auth.login_failed",
      "auth.logout",
      "auth.password_reset_requested",
      "auth.password_reset_completed",
      "auth.password_reset_cancelled",
      "order.created",
      "order.item_added",
      "order.item_updated",
      "order.item_removed",
      "order.discount_set",
      "order.sent",
      "order.dispatched",
      "order.cancelled",
      "order.wasted",
      "order.transferred",
      "order.items_edited",
      "order.voided",
      "bill.opened",
      "bill.updated",
      "bill.split",
      "bill.combined",
      "bill.closed",
      "bill.reopened",
      "payment.requested",
      "payment.received",
      "payment.confirmed",
      "payment.refunded",
      "payment.voided",
      "return.requested",
      "return.approved",
      "return.rejected",
      "stock.wasted",
      "stock.adjusted",
      "stock.counted",
      "stock.added",
      "purchase.created",
      "purchase.received",
      "purchase.returned",
      "purchase.adjusted",
      "purchase.cancelled",
      "purchase.paid",
      "staff.created",
      "staff.updated",
      "staff.deleted",
      "staff.pin_reset",
      "staff.bootstrap_admin",
      "catalog.category_created",
      "catalog.category_updated",
      "catalog.category_deleted",
      "catalog.product_created",
      "catalog.product_updated",
      "catalog.product_deleted",
      "customer.created",
      "customer.updated",
      "invoice.created",
      "invoice.sent",
      "invoice.paid",
      "invoice.draft",
      "invoice.void",
      "expense.recorded",
      "expense.category_created",
      "document.uploaded",
      "table.created",
      "table.updated",
      "table.deleted",
      "table.status_changed",
      "section.created",
      "section.updated",
      "section.deleted",
      "shift.opened",
      "shift.assigned",
      "shift.closed",
      "shift.cancelled",
    ];
  },
});
