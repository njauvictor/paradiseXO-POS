import { defineApp } from "convex/server";
import { v } from "convex/values";
import auth from "@convex-dev/auth/convex.config.js";
import authPassword from "@convex-dev/auth/components/password/convex.config.js";
import authUsername from "@convex-dev/auth/components/username/convex.config.js";
import auditLog from "convex-audit-log/convex.config.js";

const app = defineApp({
  env: {
    // Server-side pepper for cashier PIN hashing. Set a strong random
    // value on every deployment: npx convex env set POS_PIN_PEPPER=...
    POS_PIN_PEPPER: v.optional(v.string()),
    // Daraja / M-Pesa credentials — see docs in convex/mpesa.ts.
    // MPESA_ENV=production switches api.safaricom.co.ke on.
    MPESA_ENV: v.optional(v.string()),
    MPESA_CONSUMER_KEY: v.optional(v.string()),
    MPESA_CONSUMER_SECRET: v.optional(v.string()),
    MPESA_SHORTCODE: v.optional(v.string()),
    MPESA_PASSKEY: v.optional(v.string()),
    // Optional override for the public callback base URL; defaults to
    // CONVEX_SITE_URL (https://<deployment>.convex.site).
    MPESA_CALLBACK_URL: v.optional(v.string()),
    // Super-admin bootstrap credentials — consumed once by
    // auth.bootstrapSuperAdmin (npx convex run auth:bootstrapSuperAdmin).
    SUPER_ADMIN_EMAIL: v.optional(v.string()),
    SUPER_ADMIN_PASSWORD: v.optional(v.string()),
  },
});

app.use(auth);
app.use(authPassword);
app.use(authUsername);
app.use(auditLog);

export default app;