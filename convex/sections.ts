import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { resolveActor } from "./lib";
import { requireAdmin } from "./authz";
import { logAudit } from "./audit";

// ---------------------------------------------------------------------------
// Sections — managed list of floor sections.
// ---------------------------------------------------------------------------

const sectionView = v.object({
  _id: v.id("sections"),
  _creationTime: v.number(),
  name: v.string(),
  sortOrder: v.optional(v.number()),
  isActive: v.boolean(),
});

export const listSections = query({
  args: {
    sessionToken: v.optional(v.string()),
    includeInactive: v.optional(v.boolean()),
  },
  returns: v.array(sectionView),
  handler: async (ctx, args) => {
    await resolveActor(ctx, args.sessionToken);
    const sections = await ctx.db.query("sections").withIndex("by_name").take(200);
    return sections
      .filter((s) => args.includeInactive === true || s.isActive)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
  },
});

export const createSection = mutation({
  args: { name: v.string(), sortOrder: v.optional(v.number()) },
  returns: v.id("sections"),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const name = args.name.trim();
    if (name === "") throw new ConvexError("Section name is required");
    const dupe = await ctx.db
      .query("sections")
      .withIndex("by_name", (q) => q.eq("name", name))
      .first();
    if (dupe !== null) throw new ConvexError("A section with that name exists");
    const id = await ctx.db.insert("sections", {
      name,
      sortOrder: args.sortOrder,
      isActive: true,
    });
    await logAudit(ctx, { userId }, {
      action: "section.created",
      category: "system",
      summary: `Section created — ${name}`,
      resourceType: "sections",
      resourceId: id,
    });
    return id;
  },
});

export const updateSection = mutation({
  args: {
    _id: v.id("sections"),
    name: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const { _id, ...rest } = args;
    const patch: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest) as [string, unknown][]) {
      if (value === undefined) continue;
      patch[key] = value;
    }
    if (typeof patch.name === "string") {
      patch.name = patch.name.trim();
      if (patch.name === "") throw new ConvexError("Section name is required");
      const dupe = await ctx.db
        .query("sections")
        .withIndex("by_name", (q) => q.eq("name", patch.name as string))
        .first();
      if (dupe !== null && dupe._id !== _id) {
        throw new ConvexError("A section with that name exists");
      }
    }
    await ctx.db.patch("sections", _id, patch);
    await logAudit(ctx, { userId }, {
      action: "section.updated",
      category: "system",
      summary: `Section updated — ${patch.name ?? _id}`,
      resourceType: "sections",
      resourceId: _id,
      metadata: { patch },
    });
    return null;
  },
});

export const deleteSection = mutation({
  args: { _id: v.id("sections") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAdmin(ctx);
    const section = await ctx.db.get("sections", args._id);
    if (section === null) throw new ConvexError("Section not found");
    const used = await ctx.db
      .query("tables")
      .withIndex("by_section", (q) => q.eq("section", section.name))
      .take(1);
    if (used.length > 0) {
      throw new ConvexError("Section still has tables — reassign them first");
    }
    await ctx.db.delete("sections", args._id);
    await logAudit(ctx, { userId }, {
      action: "section.deleted",
      category: "system",
      severity: "warning",
      summary: `Section deleted — ${section.name}`,
      resourceType: "sections",
      resourceId: args._id,
    });
    return null;
  },
});
