import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Doc, Id } from "./_generated/dataModel";
import { requireSuperAdmin } from "./authz";
import { logAudit } from "./audit";

const deviceTypeValidator = v.union(
  v.literal("counter_terminal"),
  v.literal("waiter_mobile"),
  v.literal("admin_workstation"),
  v.literal("other"),
);

const deviceStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("revoked"),
);

function newDeviceId(): string {
  return crypto.randomUUID();
}

function newDeviceSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function hashDeviceSecret(secret: string): string {
  return bytesToHex(
    sha256(new TextEncoder().encode(`pos-device:${secret}`)),
  );
}

async function findDeviceByCredentials(
  ctx: MutationCtx,
  deviceId: string,
  secret: string,
) {
  const device = await ctx.db
    .query("devices")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", deviceId))
    .unique();
  if (device === null) return null;
  if (device.deviceSecretHash !== hashDeviceSecret(secret)) return null;
  return device;
}

const deviceView = v.object({
  _id: v.id("devices"),
  deviceId: v.string(),
  deviceName: v.string(),
  deviceType: deviceTypeValidator,
  status: deviceStatusValidator,
  allowedRoutes: v.array(v.string()),
  assignedStaffIds: v.optional(v.array(v.id("staffAccounts"))),
  userAgent: v.optional(v.string()),
  approvedAt: v.optional(v.number()),
  lastSeenAt: v.optional(v.number()),
  _creationTime: v.number(),
});

// ---------------------------------------------------------------------------
// Public device lifecycle
// ---------------------------------------------------------------------------

// Public: a new browser/device enrolls itself. Returns the raw secret ONCE —
// the client stores {deviceId, secret} and only the hash is persisted.
export const registerDevice = mutation({
  args: {
    deviceName: v.string(),
    deviceType: v.optional(deviceTypeValidator),
    userAgent: v.optional(v.string()),
  },
  returns: v.object({
    deviceId: v.string(),
    secret: v.string(),
    status: v.literal("pending"),
  }),
  handler: async (ctx, args) => {
    const deviceName = args.deviceName.trim();
    if (deviceName.length === 0 || deviceName.length > 80) {
      throw new ConvexError("Device name is required (max 80 chars)");
    }
    const deviceId = newDeviceId();
    const secret = newDeviceSecret();
    await ctx.db.insert("devices", {
      deviceId,
      deviceSecretHash: hashDeviceSecret(secret),
      deviceName,
      deviceType: args.deviceType ?? "other",
      status: "pending",
      allowedRoutes: [],
      userAgent: args.userAgent,
      lastSeenAt: Date.now(),
    });
    await logAudit(ctx, null, {
      action: "device.enrolled",
      category: "device",
      summary: `Device "${deviceName}" enrolled — awaiting approval`,
      resourceType: "devices",
    });
    return { deviceId, secret, status: "pending" as const };
  },
});

// Public: verify stored device credentials. Returns the device's access
// profile so the client-side route guard can enforce allowedRoutes.
// Also refreshes lastSeenAt for the admin dashboard.
export const verifyDevice = mutation({
  args: {
    deviceId: v.string(),
    secret: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      status: deviceStatusValidator,
      deviceName: v.string(),
      deviceType: deviceTypeValidator,
      allowedRoutes: v.array(v.string()),
      assignedStaffIds: v.optional(v.array(v.id("staffAccounts"))),
    }),
  ),
  handler: async (ctx, args) => {
    const device = await findDeviceByCredentials(
      ctx,
      args.deviceId,
      args.secret,
    );
    if (device === null) return null;
    await ctx.db.patch("devices", device._id, { lastSeenAt: Date.now() });
    return {
      status: device.status,
      deviceName: device.deviceName,
      deviceType: device.deviceType,
      allowedRoutes: device.allowedRoutes,
      assignedStaffIds: device.assignedStaffIds,
    };
  },
});

// Public: lightweight status check used by the route guard — does NOT
// require the secret, only reports whether this deviceId is approved and
// which routes it may use. Safe because allowedRoutes alone grants nothing
// without staff PIN auth.
export const deviceAccess = query({
  args: { deviceId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      status: deviceStatusValidator,
      deviceName: v.string(),
      deviceType: deviceTypeValidator,
      allowedRoutes: v.array(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const device = await ctx.db
      .query("devices")
      .withIndex("by_deviceId", (q) => q.eq("deviceId", args.deviceId))
      .unique();
    if (device === null) return null;
    return {
      status: device.status,
      deviceName: device.deviceName,
      deviceType: device.deviceType,
      allowedRoutes: device.allowedRoutes,
    };
  },
});

// ---------------------------------------------------------------------------
// Admin (super-admin only)
// ---------------------------------------------------------------------------

export const listDevices = query({
  args: {},
  returns: v.array(deviceView),
  handler: async (ctx) => {
    await requireSuperAdmin(ctx);
    const devices = await ctx.db.query("devices").collect();
    // Project explicitly — raw docs carry deviceSecretHash, which must
    // never leave the backend, and extra fields fail the returns validator.
    return devices
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((d) => ({
        _id: d._id,
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        deviceType: d.deviceType,
        status: d.status,
        allowedRoutes: d.allowedRoutes,
        assignedStaffIds: d.assignedStaffIds,
        userAgent: d.userAgent,
        approvedAt: d.approvedAt,
        lastSeenAt: d.lastSeenAt,
        _creationTime: d._creationTime,
      }));
  },
});

// Staff options for the device-binding picker (waiter/counter accounts).
export const listAssignableStaff = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("staffAccounts"),
      displayName: v.string(),
      username: v.string(),
      role: v.string(),
    }),
  ),
  handler: async (ctx) => {
    await requireSuperAdmin(ctx);
    const staff = await ctx.db.query("staffAccounts").collect();
    return staff
      .filter(
        (s) =>
          s.status !== "disabled" &&
          (s.role === "waiter" || s.role === "counter"),
      )
      .map((s) => ({
        _id: s._id,
        displayName: s.displayName,
        username: s.username,
        role: s.role,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  },
});

// Approve a pending device (or re-approve a revoked one) with its route
// permissions and optional staff binding.
export const approveDevice = mutation({
  args: {
    deviceRecordId: v.id("devices"),
    deviceType: deviceTypeValidator,
    allowedRoutes: v.array(v.string()),
    assignedStaffIds: v.optional(v.array(v.id("staffAccounts"))),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireSuperAdmin(ctx);
    const device = await ctx.db.get("devices", args.deviceRecordId);
    if (device === null) throw new ConvexError("Device not found");
    const routes = normalizeRoutes(args.allowedRoutes);
    await ctx.db.patch("devices", args.deviceRecordId, {
      status: "approved",
      deviceType: args.deviceType,
      allowedRoutes: routes,
      assignedStaffIds:
        args.assignedStaffIds !== undefined && args.assignedStaffIds.length > 0
          ? args.assignedStaffIds
          : undefined,
      approvedByUserId: userId,
      approvedAt: Date.now(),
    });
    await logAudit(ctx, { userId: userId as Id<"users"> }, {
      action: "device.approved",
      category: "device",
      summary: `Device "${device.deviceName}" approved · routes: ${routes.join(", ") || "none"}`,
      resourceType: "devices",
      resourceId: args.deviceRecordId,
    });
    return null;
  },
});

// Update an approved device's name, type, routes, or staff binding.
export const updateDevice = mutation({
  args: {
    deviceRecordId: v.id("devices"),
    deviceName: v.optional(v.string()),
    deviceType: v.optional(deviceTypeValidator),
    allowedRoutes: v.optional(v.array(v.string())),
    assignedStaffIds: v.optional(v.array(v.id("staffAccounts"))),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireSuperAdmin(ctx);
    const device = await ctx.db.get("devices", args.deviceRecordId);
    if (device === null) throw new ConvexError("Device not found");
    const patch: Partial<Doc<"devices">> = {};
    if (args.deviceName !== undefined) {
      const name = args.deviceName.trim();
      if (name.length === 0 || name.length > 80) {
        throw new ConvexError("Device name is required (max 80 chars)");
      }
      patch.deviceName = name;
    }
    if (args.deviceType !== undefined) patch.deviceType = args.deviceType;
    if (args.allowedRoutes !== undefined) {
      patch.allowedRoutes = normalizeRoutes(args.allowedRoutes);
    }
    if (args.assignedStaffIds !== undefined) {
      patch.assignedStaffIds =
        args.assignedStaffIds.length > 0 ? args.assignedStaffIds : undefined;
    }
    await ctx.db.patch("devices", args.deviceRecordId, patch);
    await logAudit(ctx, { userId: userId as Id<"users"> }, {
      action: "device.updated",
      category: "device",
      summary: `Device "${device.deviceName}" updated`,
      resourceType: "devices",
      resourceId: args.deviceRecordId,
    });
    return null;
  },
});

// Revoke takes effect on the device's very next verification.
export const revokeDevice = mutation({
  args: { deviceRecordId: v.id("devices") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireSuperAdmin(ctx);
    const device = await ctx.db.get("devices", args.deviceRecordId);
    if (device === null) throw new ConvexError("Device not found");
    await ctx.db.patch("devices", args.deviceRecordId, {
      status: "revoked",
      allowedRoutes: [],
    });
    await logAudit(ctx, { userId: userId as Id<"users"> }, {
      action: "device.revoked",
      category: "device",
      severity: "warning",
      summary: `Device "${device.deviceName}" revoked`,
      resourceType: "devices",
      resourceId: args.deviceRecordId,
    });
    return null;
  },
});

// Permanently remove an enrollment record (e.g. stale test devices).
export const deleteDevice = mutation({
  args: { deviceRecordId: v.id("devices") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireSuperAdmin(ctx);
    const device = await ctx.db.get("devices", args.deviceRecordId);
    if (device === null) throw new ConvexError("Device not found");
    await ctx.db.delete("devices", args.deviceRecordId);
    await logAudit(ctx, { userId: userId as Id<"users"> }, {
      action: "device.deleted",
      category: "device",
      severity: "warning",
      summary: `Device "${device.deviceName}" deleted`,
      resourceType: "devices",
      resourceId: args.deviceRecordId,
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Helpers shared with other modules
// ---------------------------------------------------------------------------

// Route prefixes this deployment protects. Keep in sync with DeviceGate.
export const PROTECTED_ROUTE_PREFIXES = [
  "/waiter",
  "/counter",
  "/admin",
  "/supervisor",
] as const;

export function normalizeRoutes(routes: string[]): string[] {
  const allowed = new Set<string>();
  for (const raw of routes) {
    const r = raw.trim();
    if (r.length === 0) continue;
    const prefix = r.startsWith("/") ? r : `/${r}`;
    // Only known POS prefixes may be granted — prevents typos creating
    // meaningless allowlist entries.
    if (
      PROTECTED_ROUTE_PREFIXES.some(
        (p) => prefix === p || prefix.startsWith(`${p}/`),
      )
    ) {
      // Store the station root, not deep links.
      const root = PROTECTED_ROUTE_PREFIXES.find(
        (p) => prefix === p || prefix.startsWith(`${p}/`),
      )!;
      allowed.add(root);
    }
  }
  return [...allowed];
}

export function deviceAllowsRoute(
  allowedRoutes: string[],
  pathname: string,
): boolean {
  return allowedRoutes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

// Verify device credentials server-side (used by PIN login binding).
// Returns the device doc or null when credentials are invalid.
export async function requireValidDevice(
  ctx: MutationCtx,
  deviceId: string,
  secret: string,
): Promise<Doc<"devices"> | null> {
  return await findDeviceByCredentials(ctx, deviceId, secret);
}
