import { v } from "convex/values";

export const roleValidator = v.union(
  v.literal("super-admin"),
  v.literal("admin"),
  v.literal("manager"),
  v.literal("supervisor"),
  v.literal("accountant"),
  v.literal("waiter"),
  v.literal("counter"),
);

export const staffStatusValidator = v.union(
  v.literal("available"),
  v.literal("claimed"),
  v.literal("disabled"),
);
