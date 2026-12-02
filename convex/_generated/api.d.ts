/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accounting from "../accounting.js";
import type * as admin from "../admin.js";
import type * as audit from "../audit.js";
import type * as auth from "../auth.js";
import type * as authz from "../authz.js";
import type * as bills from "../bills.js";
import type * as catalog from "../catalog.js";
import type * as currentUser from "../currentUser.js";
import type * as devices from "../devices.js";
import type * as http from "../http.js";
import type * as lib from "../lib.js";
import type * as mpesa from "../mpesa.js";
import type * as myFunctions from "../myFunctions.js";
import type * as ops from "../ops.js";
import type * as orders from "../orders.js";
import type * as passwordResets from "../passwordResets.js";
import type * as pins from "../pins.js";
import type * as purchases from "../purchases.js";
import type * as registers from "../registers.js";
import type * as roleValidator from "../roleValidator.js";
import type * as sales from "../sales.js";
import type * as sections from "../sections.js";
import type * as seed from "../seed.js";
import type * as seedCatalogData from "../seedCatalogData.js";
import type * as shifts from "../shifts.js";
import type * as staff from "../staff.js";
import type * as stock from "../stock.js";
import type * as tables from "../tables.js";
import type * as users from "../users.js";
import type * as wipe from "../wipe.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accounting: typeof accounting;
  admin: typeof admin;
  audit: typeof audit;
  auth: typeof auth;
  authz: typeof authz;
  bills: typeof bills;
  catalog: typeof catalog;
  currentUser: typeof currentUser;
  devices: typeof devices;
  http: typeof http;
  lib: typeof lib;
  mpesa: typeof mpesa;
  myFunctions: typeof myFunctions;
  ops: typeof ops;
  orders: typeof orders;
  passwordResets: typeof passwordResets;
  pins: typeof pins;
  purchases: typeof purchases;
  registers: typeof registers;
  roleValidator: typeof roleValidator;
  sales: typeof sales;
  sections: typeof sections;
  seed: typeof seed;
  seedCatalogData: typeof seedCatalogData;
  shifts: typeof shifts;
  staff: typeof staff;
  stock: typeof stock;
  tables: typeof tables;
  users: typeof users;
  wipe: typeof wipe;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
  auditLog: import("convex-audit-log/_generated/component.js").ComponentApi<"auditLog">;
};
