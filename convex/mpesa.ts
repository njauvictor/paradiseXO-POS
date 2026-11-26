import { ConvexError, v } from "convex/values";
import {
  action,
  env,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { internal, api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  formatNumber,
  getOpenShift,
  kes,
  logBillEvent,
  nextNumber,
  recomputeSalePayment,
  requireBillAccess,
  requireRole,
  resolveActor,
} from "./lib";
import type { Role } from "./lib";
import { releaseTableForOrder } from "./tables";
import { syncBillStatus } from "./bills";
import { billPayableSales } from "./sales";
import { logAudit } from "./audit";

const PAY_ROLES: Role[] = [
  "waiter",
  "counter",
  "supervisor",
  "manager",
  "admin",
  "super-admin",
];
const ADMIN_ROLES: Role[] = [
  "supervisor",
  "manager",
  "accountant",
  "admin",
  "super-admin",
];

// ---------------------------------------------------------------------------
// Daraja configuration — all secrets live in Convex env vars, never in code.
//   npx convex env set MPESA_ENV=production            # or "sandbox"
//   npx convex env set MPESA_CONSUMER_KEY=…
//   npx convex env set MPESA_CONSUMER_SECRET=…
//   npx convex env set MPESA_SHORTCODE=<paybill/till>
//   npx convex env set MPESA_PASSKEY=<lipa-na-mpesa passkey>
// ---------------------------------------------------------------------------

function mpesaConfig() {
  const consumerKey = env.MPESA_CONSUMER_KEY;
  const consumerSecret = env.MPESA_CONSUMER_SECRET;
  const shortcode = env.MPESA_SHORTCODE;
  const passkey = env.MPESA_PASSKEY;
  if (!consumerKey || !consumerSecret || !shortcode || !passkey) {
    throw new ConvexError(
      "M-Pesa is not configured — set MPESA_* env vars on the deployment",
    );
  }
  const isProd = env.MPESA_ENV === "production";
  return {
    base: isProd
      ? "https://api.safaricom.co.ke"
      : "https://sandbox.safaricom.co.ke",
    consumerKey,
    consumerSecret,
    shortcode,
    passkey,
  };
}

function siteUrl(): string {
  const url = env.MPESA_CALLBACK_URL ?? env.CONVEX_SITE_URL;
  if (url === "") {
    throw new ConvexError("CONVEX_SITE_URL is not available for callbacks");
  }
  return url.replace(/\/$/, "");
}

async function darajaToken(cfg: ReturnType<typeof mpesaConfig>) {
  const res = await fetch(
    `${cfg.base}/oauth/v1/generate?grant_type=client_credentials`,
    {
      headers: {
        Authorization: `Basic ${btoa(`${cfg.consumerKey}:${cfg.consumerSecret}`)}`,
      },
    },
  );
  const data = (await res.json()) as { access_token?: string };
  if (data.access_token === undefined) {
    throw new ConvexError("M-Pesa auth failed — check consumer key/secret");
  }
  return data.access_token;
}

// Safaricom timestamps are East Africa Time (UTC+3, no DST).
function stkTimestamp(): string {
  const eat = new Date(Date.now() + 3 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${eat.getUTCFullYear()}${p(eat.getUTCMonth() + 1)}${p(eat.getUTCDate())}` +
    `${p(eat.getUTCHours())}${p(eat.getUTCMinutes())}${p(eat.getUTCSeconds())}`
  );
}

function normalizeKenyanPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (/^254[17]\d{8}$/.test(digits)) return digits;
  if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
  throw new ConvexError(
    "Enter a valid Kenyan phone number (e.g. 0712 345 678)",
  );
}

function kesToCents(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100);
}

// ---------------------------------------------------------------------------
// Shared: apply money that is already received (STK success / allocated C2B)
// to a bill's unpaid sales — same distribution rules as takeBillPayment.
// ---------------------------------------------------------------------------

async function applyBillMpesaPayment(
  ctx: MutationCtx,
  args: {
    billId: Id<"bills">;
    amountCents: number;
    receivedByStaffId: Id<"staffAccounts">;
    note?: string;
    payerName?: string;
    referenceCode?: string;
    transactionAt?: string;
  },
): Promise<number> {
  const bill = await ctx.db.get("bills", args.billId);
  if (bill === null || bill.status !== "open") return 0;
  const payable = await billPayableSales(ctx, args.billId);
  const shift = await getOpenShift(ctx, args.receivedByStaffId);
  let left = args.amountCents;
  let applied = 0;
  for (const p of payable) {
    if (left <= 0) break;
    const portion = Math.min(left, p.remaining);
    await ctx.db.insert("payments", {
      orderId: p.order._id,
      saleId: p.sale._id,
      method: "mobile",
      amountCents: portion,
      status: "completed",
      receivedByStaffId: args.receivedByStaffId,
      confirmedByStaffId: args.receivedByStaffId,
      confirmedAt: Date.now(),
      shiftId: shift?._id,
      note: args.note,
      payerName: args.payerName,
      referenceCode: args.referenceCode,
      transactionAt: args.transactionAt,
    });
    applied += portion;
    left -= portion;
    await logBillEvent(ctx, {
      billId: args.billId,
      orderId: p.order._id,
      type: "payment_received",
      staffId: args.receivedByStaffId,
      summary: `${kes(portion)} M-Pesa received${args.referenceCode ? ` · ${args.referenceCode}` : ""}`,
    });
    const paymentStatus = await recomputeSalePayment(ctx, p.sale);
    if (paymentStatus === "paid") {
      await ctx.db.patch("orders", p.order._id, { status: "closed" });
      await releaseTableForOrder(ctx, p.order);
      const rn = await nextNumber(ctx, "receipt");
      await ctx.db.insert("receipts", {
        receiptNumber: formatNumber("RCP", rn),
        saleId: p.sale._id,
        issuedByStaffId: args.receivedByStaffId,
      });
    }
  }
  await syncBillStatus(ctx, args.billId, args.receivedByStaffId);
  return applied;
}

// ---------------------------------------------------------------------------
// STK push — waiter/counter/admin sends the customer an M-Pesa prompt.
// ---------------------------------------------------------------------------

// Step 1 (public mutation so both PIN sessions and admin logins authorize):
// validate the actor + bill and record a pending transaction.
export const createStkPush = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    phone: v.string(),
    amountCents: v.number(),
  },
  returns: v.object({
    txnId: v.id("mpesaTransactions"),
    accountRef: v.string(),
    phone: v.string(),
  }),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    requireBillAccess(actor, bill);
    if (bill.status !== "open") throw new ConvexError("Bill is closed");
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new ConvexError("Amount must be a positive whole number of cents");
    }
    const payable = await billPayableSales(ctx, args.billId);
    const remaining = payable.reduce((s, p) => s + p.remaining, 0);
    if (remaining <= 0) throw new ConvexError("Nothing left to pay on this bill");
    // Pending STK pushes don't appear in billPayableSales until the customer
    // pays, so reserve them here — otherwise stacked pushes (split tender)
    // could each claim the full balance.
    const billTxns = await ctx.db
      .query("mpesaTransactions")
      .withIndex("by_bill", (q) => q.eq("billId", args.billId))
      .collect();
    const stkPending = billTxns
      .filter((t) => t.source === "stk" && t.status === "pending")
      .reduce((s, t) => s + t.amountCents, 0);
    const available = remaining - stkPending;
    if (args.amountCents > available) {
      throw new ConvexError(
        `Amount exceeds the bill balance (KES ${(available / 100).toFixed(2)} available)`,
      );
    }
    const phone = normalizeKenyanPhone(args.phone);
    const txnId = await ctx.db.insert("mpesaTransactions", {
      source: "stk",
      status: "pending",
      billId: args.billId,
      accountRef: bill.billNumber,
      phone,
      amountCents: args.amountCents,
      initiatedByStaffId: actor.staff._id,
    });
    await logBillEvent(ctx, {
      billId: args.billId,
      type: "payment_requested",
      staffId: actor.staff._id,
      summary: `M-Pesa STK push sent · ${kes(args.amountCents)} → ${phone}`,
    });
    return { txnId, accountRef: bill.billNumber, phone };
  },
});

// Step 2 (internal): store Daraja's response ids on the pending transaction.
export const recordStkResponse = internalMutation({
  args: {
    txnId: v.id("mpesaTransactions"),
    merchantRequestId: v.optional(v.string()),
    checkoutRequestId: v.optional(v.string()),
    responseCode: v.optional(v.string()),
    resultDesc: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const txn = await ctx.db.get("mpesaTransactions", args.txnId);
    if (txn === null || txn.status !== "pending") return null;
    const ok = args.responseCode === "0";
    await ctx.db.patch("mpesaTransactions", args.txnId, {
      merchantRequestId: args.merchantRequestId,
      checkoutRequestId: args.checkoutRequestId,
      resultCode: args.responseCode === undefined ? undefined : Number(args.responseCode),
      resultDesc: args.resultDesc,
      status: ok ? "pending" : "failed",
    });
    return null;
  },
});

// Step 3 — public action: calls Safaricom between the two mutations.
export const stkPush = action({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    phone: v.string(),
    amountCents: v.number(),
  },
  returns: v.object({ ok: v.boolean(), message: v.string() }),
  handler: async (ctx, args) => {
    const prep = await ctx.runMutation(api.mpesa.createStkPush, {
      sessionToken: args.sessionToken,
      billId: args.billId,
      phone: args.phone,
      amountCents: args.amountCents,
    });
    const cfg = mpesaConfig();
    const timestamp = stkTimestamp();
    const password = btoa(`${cfg.shortcode}${cfg.passkey}${timestamp}`);
    const token = await darajaToken(cfg);
    let data: {
      MerchantRequestID?: string;
      CheckoutRequestID?: string;
      ResponseCode?: string;
      ResponseDescription?: string;
      errorCode?: string;
      errorMessage?: string;
    };
    try {
      const res = await fetch(
        `${cfg.base}/mpesa/stkpush/v1/processrequest`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            BusinessShortCode: cfg.shortcode,
            Password: password,
            Timestamp: timestamp,
            TransactionType: "CustomerPayBillOnline",
            Amount: String(Math.round(args.amountCents / 100)),
            PartyA: prep.phone,
            PartyB: cfg.shortcode,
            PhoneNumber: prep.phone,
            CallBackURL: `${siteUrl()}/mpesa/stk/callback`,
            AccountReference: prep.accountRef,
            TransactionDesc: `Bill ${prep.accountRef}`,
          }),
        },
      );
      data = (await res.json()) as typeof data;
    } catch (cause) {
      await ctx.runMutation(internal.mpesa.recordStkResponse, {
        txnId: prep.txnId,
        resultDesc: "Network error contacting M-Pesa",
        responseCode: "-1",
      });
      console.error("STK push request failed", cause);
      return { ok: false, message: "Could not reach M-Pesa — try again" };
    }
    await ctx.runMutation(internal.mpesa.recordStkResponse, {
      txnId: prep.txnId,
      merchantRequestId: data.MerchantRequestID,
      checkoutRequestId: data.CheckoutRequestID,
      responseCode: data.ResponseCode,
      resultDesc: data.ResponseDescription ?? data.errorMessage,
    });
    const ok = data.ResponseCode === "0";
    return {
      ok,
      message: ok
        ? "STK push sent — the customer enters their M-Pesa PIN to pay"
        : (data.ResponseDescription ?? data.errorMessage ?? "STK push failed"),
    };
  },
});

// STK callback from Safaricom — resolves the pending push and, on success,
// applies the money to the bill immediately.
export const handleStkCallback = internalMutation({
  args: { payload: v.any() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const body = args.payload as {
      Body?: {
        stkCallback?: {
          CheckoutRequestID?: unknown;
          ResultCode?: unknown;
          ResultDesc?: unknown;
          CallbackMetadata?: { Item?: unknown };
        };
      };
    } | null;
    const cb = body?.Body?.stkCallback;
    const checkoutRequestId =
      typeof cb?.CheckoutRequestID === "string" ? cb.CheckoutRequestID : "";
    if (checkoutRequestId === "") return null;
    const txn = await ctx.db
      .query("mpesaTransactions")
      .withIndex("by_checkoutRequestId", (q) =>
        q.eq("checkoutRequestId", checkoutRequestId),
      )
      .first();
    if (txn === null || txn.status !== "pending") return null;

    const resultCode = typeof cb?.ResultCode === "number" ? cb.ResultCode : -1;
    const resultDesc =
      typeof cb?.ResultDesc === "string" ? cb.ResultDesc : undefined;

    if (resultCode !== 0) {
      await ctx.db.patch("mpesaTransactions", txn._id, {
        status: "failed",
        resultCode,
        resultDesc,
      });
      if (txn.billId !== undefined) {
        await logBillEvent(ctx, {
          billId: txn.billId,
          type: "payment_failed",
          staffId: txn.initiatedByStaffId,
          summary: `M-Pesa payment failed${resultDesc ? ` — ${resultDesc}` : ` (code ${resultCode})`}`,
        });
      }
      return null;
    }

    // Pull Amount / MpesaReceiptNumber / PhoneNumber out of CallbackMetadata.
    const items = Array.isArray(cb?.CallbackMetadata?.Item)
      ? (cb.CallbackMetadata.Item as (
          | { Name?: unknown; Value?: unknown }
          | null
        )[])
      : [];
    const meta = new Map<string, unknown>();
    for (const item of items) {
      if (typeof item?.Name === "string") meta.set(item.Name, item.Value);
    }
    const callbackAmountCents = kesToCents(meta.get("Amount"));
    const receiptNumber =
      typeof meta.get("MpesaReceiptNumber") === "string"
        ? (meta.get("MpesaReceiptNumber") as string)
        : undefined;
    const rawPhone = meta.get("PhoneNumber");
    const callbackPhone =
      typeof rawPhone === "string" || typeof rawPhone === "number"
        ? String(rawPhone)
        : undefined;
    const rawTransDate = meta.get("TransactionDate");
    const callbackTransTime =
      typeof rawTransDate === "string" || typeof rawTransDate === "number"
        ? String(rawTransDate)
        : undefined;

    await ctx.db.patch("mpesaTransactions", txn._id, {
      status: "completed",
      resultCode,
      resultDesc,
      receiptNumber,
      callbackAmountCents: callbackAmountCents ?? undefined,
      phone: callbackPhone ?? txn.phone,
      transTime: callbackTransTime ?? txn.transTime,
    });

    // Money received — settle the bill it was pushed for.
    if (txn.billId !== undefined && txn.initiatedByStaffId !== undefined) {
      await applyBillMpesaPayment(ctx, {
        billId: txn.billId,
        amountCents: txn.amountCents,
        receivedByStaffId: txn.initiatedByStaffId,
        note: `M-Pesa STK ${receiptNumber ?? checkoutRequestId}`,
        payerName: txn.phone ?? callbackPhone,
        referenceCode: receiptNumber ?? txn.transId,
        transactionAt: callbackTransTime ?? txn.transTime,
      });
    }
    return null;
  },
});

// ---------------------------------------------------------------------------
// STK Push status query — fallback when Safaricom's callback is delayed.
// ---------------------------------------------------------------------------

export const getStkTxnForQuery = internalQuery({
  args: { txnId: v.id("mpesaTransactions") },
  returns: v.union(
    v.null(),
    v.object({
      status: v.string(),
      checkoutRequestId: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const txn = await ctx.db.get("mpesaTransactions", args.txnId);
    if (txn === null || txn.source !== "stk") return null;
    return {
      status: txn.status,
      checkoutRequestId: txn.checkoutRequestId,
    };
  },
});

export const assertPayRole = mutation({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    return null;
  },
});

export const resolveStkQuery = internalMutation({
  args: {
    txnId: v.id("mpesaTransactions"),
    resultCode: v.number(),
    resultDesc: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const txn = await ctx.db.get("mpesaTransactions", args.txnId);
    if (txn === null || txn.status !== "pending") return null;

    if (args.resultCode !== 0) {
      await ctx.db.patch("mpesaTransactions", txn._id, {
        status: "failed",
        resultCode: args.resultCode,
        resultDesc: args.resultDesc,
      });
      if (txn.billId !== undefined) {
        await logBillEvent(ctx, {
          billId: txn.billId,
          type: "payment_failed",
          staffId: txn.initiatedByStaffId,
          summary: `M-Pesa payment failed${args.resultDesc ? ` — ${args.resultDesc}` : ` (code ${args.resultCode})`}`,
        });
      }
      return null;
    }

    await ctx.db.patch("mpesaTransactions", txn._id, {
      status: "completed",
      resultCode: 0,
      resultDesc: args.resultDesc,
    });

    if (txn.billId !== undefined && txn.initiatedByStaffId !== undefined) {
      await applyBillMpesaPayment(ctx, {
        billId: txn.billId,
        amountCents: txn.amountCents,
        receivedByStaffId: txn.initiatedByStaffId,
        note: `M-Pesa STK ${txn.checkoutRequestId ?? txn._id}`,
        payerName: txn.phone,
        referenceCode: txn.receiptNumber ?? txn.checkoutRequestId,
        transactionAt: txn.transTime,
      });
    }
    return null;
  },
});

export const queryStkStatus = action({
  args: {
    sessionToken: v.optional(v.string()),
    txnId: v.id("mpesaTransactions"),
  },
  returns: v.object({
    ok: v.boolean(),
    status: v.string(),
    message: v.string(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: boolean; status: string; message: string }> => {
    await ctx.runMutation(api.mpesa.assertPayRole, {
      sessionToken: args.sessionToken,
    });
    const txn: { status: string; checkoutRequestId?: string } | null =
      await ctx.runQuery(internal.mpesa.getStkTxnForQuery, {
        txnId: args.txnId,
      });
    if (txn === null) {
      throw new ConvexError("STK transaction not found");
    }
    if (txn.status !== "pending") {
      return {
        ok: txn.status === "completed",
        status: txn.status,
        message:
          txn.status === "completed"
            ? "Payment already confirmed"
            : "Transaction already failed",
      };
    }
    if (!txn.checkoutRequestId) {
      return {
        ok: false,
        status: "pending",
        message: "Missing CheckoutRequestID for this push",
      };
    }

    const cfg = mpesaConfig();
    const timestamp = stkTimestamp();
    const password = btoa(`${cfg.shortcode}${cfg.passkey}${timestamp}`);
    const token = await darajaToken(cfg);

    const res = await fetch(`${cfg.base}/mpesa/stkpushquery/v1/query`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        BusinessShortCode: cfg.shortcode,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: txn.checkoutRequestId,
      }),
    });

    const data = (await res.json()) as {
      ResultCode?: string | number;
      ResultDesc?: string;
      errorCode?: string;
      errorMessage?: string;
    };

    // Daraja returns errorCode 500.001.1001 while the customer is still entering their PIN.
    if (data.ResultCode === undefined) {
      return {
        ok: true,
        status: "pending",
        message: data.errorMessage ?? "Still awaiting customer M-Pesa PIN",
      };
    }

    const code = Number(data.ResultCode);
    const desc = data.ResultDesc ?? data.errorMessage;
    await ctx.runMutation(internal.mpesa.resolveStkQuery, {
      txnId: args.txnId,
      resultCode: Number.isFinite(code) ? code : -1,
      resultDesc: desc,
    });

    const ok = code === 0;
    return {
      ok,
      status: ok ? "completed" : "failed",
      message: ok
        ? "M-Pesa payment confirmed and applied to bill"
        : (desc ?? "M-Pesa payment failed"),
    };
  },
});

// ---------------------------------------------------------------------------
// C2B — customer pays the till/paybill number directly; Safaricom calls our
// validation + confirmation URLs. Every payment lands as "received" money
// that staff allocate to bills (one or several combined, full or partial).
// ---------------------------------------------------------------------------

// One-time setup (admin): point the shortcode's C2B URLs at this deployment.
export const registerC2bUrls = action({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.object({ ok: v.boolean(), message: v.string() }),
  handler: async (ctx, args) => {
    await ctx.runMutation(api.mpesa.assertMpesaAdmin, {
      sessionToken: args.sessionToken,
    });
    const cfg = mpesaConfig();
    const token = await darajaToken(cfg);
    const res = await fetch(`${cfg.base}/mpesa/c2b/v1/registerurl`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ShortCode: cfg.shortcode,
        ResponseType: "Completed",
        ConfirmationURL: `${siteUrl()}/mpesa/c2b/confirmation`,
        ValidationURL: `${siteUrl()}/mpesa/c2b/validation`,
      }),
    });
    const data = (await res.json()) as {
      ResponseCode?: string;
      ResponseDescription?: string;
      errorMessage?: string;
    };
    const ok = data.ResponseCode === "0";
    return {
      ok,
      message: ok
        ? "C2B URLs registered — direct paybill payments now flow in"
        : (data.ResponseDescription ?? data.errorMessage ?? "Registration failed"),
    };
  },
});

export const assertMpesaAdmin = mutation({
  args: { sessionToken: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, ADMIN_ROLES);
    return null;
  },
});

// Sandbox-only helper: simulate a C2B payment to the till/paybill so staff
// can test the C2B validation/confirmation flow end-to-end.
export const simulateC2bPayment = action({
  args: {
    sessionToken: v.optional(v.string()),
    phone: v.string(),
    amountCents: v.number(),
    billRefNumber: v.optional(v.string()),
  },
  returns: v.object({ ok: v.boolean(), message: v.string() }),
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: boolean; message: string }> => {
    await ctx.runMutation(api.mpesa.assertPayRole, {
      sessionToken: args.sessionToken,
    });
    if (env.MPESA_ENV === "production") {
      throw new ConvexError("C2B simulation is only available in sandbox mode");
    }
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      throw new ConvexError("Amount must be a positive whole number of cents");
    }
    const cfg = mpesaConfig();
    const token = await darajaToken(cfg);
    const msisdn = normalizeKenyanPhone(args.phone);

    const res = await fetch(`${cfg.base}/mpesa/c2b/v1/simulate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ShortCode: cfg.shortcode,
        CommandID: "CustomerPayBillOnline",
        Amount: String(Math.round(args.amountCents / 100)),
        Msisdn: msisdn,
        BillRefNumber: args.billRefNumber?.trim() || "POS",
      }),
    });

    const data = (await res.json()) as {
      ResponseCode?: string;
      ResponseDescription?: string;
      errorMessage?: string;
    };
    const ok = data.ResponseCode === "0";
    return {
      ok,
      message: ok
        ? "Sandbox C2B payment simulated — it will appear in Till Payments momentarily"
        : (data.ResponseDescription ?? data.errorMessage ?? "Simulation failed"),
    };
  },
});

export const getMpesaMode = query({
  args: {},
  returns: v.object({
    isSandbox: v.boolean(),
    configured: v.boolean(),
  }),
  handler: async () => {
    const configured = Boolean(
      env.MPESA_CONSUMER_KEY &&
        env.MPESA_CONSUMER_SECRET &&
        env.MPESA_SHORTCODE &&
        env.MPESA_PASSKEY,
    );
    return {
      isSandbox: env.MPESA_ENV !== "production",
      configured,
    };
  },
});

function c2bFields(payload: unknown) {
  const p = payload as Record<string, unknown> | null;
  const str = (k: string) =>
    typeof p?.[k] === "string" && p[k] !== "" ? p[k] : undefined;
  return {
    transactionType: str("TransactionType"),
    transId: str("TransID"),
    transTime: str("TransTime"),
    transAmount: p?.TransAmount,
    businessShortCode: str("BusinessShortCode"),
    billRefNumber: str("BillRefNumber"),
    invoiceNumber: str("InvoiceNumber"),
    orgAccountBalance: p?.OrgAccountBalance,
    thirdPartyTransId: str("ThirdPartyTransID"),
    msisdn: str("MSISDN"),
    firstName: str("FirstName"),
  };
}

export const c2bValidation = internalMutation({
  args: { payload: v.any() },
  returns: v.object({ resultCode: v.number(), resultDesc: v.string() }),
  handler: async (_ctx, args) => {
    const f = c2bFields(args.payload);
    // Reject only structurally broken payloads — real payments are always
    // accepted into the till and allocated by staff afterwards.
    if (f.transId === undefined || kesToCents(f.transAmount) === null) {
      return { resultCode: 1, resultDesc: "Rejected" };
    }
    return { resultCode: 0, resultDesc: "Accepted" };
  },
});

export const c2bConfirmation = internalMutation({
  args: { payload: v.any() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const f = c2bFields(args.payload);
    if (f.transId === undefined) return null;
    const amountCents = kesToCents(f.transAmount);
    if (amountCents === null) return null;

    // Idempotent — Safaricom may retry confirmations.
    const existing = await ctx.db
      .query("mpesaTransactions")
      .withIndex("by_transId", (q) => q.eq("transId", f.transId))
      .first();
    if (existing !== null) return null;

    // If the customer typed a bill number as the account reference, link it
    // as a suggestion — staff still choose how to allocate the money.
    let billId: Id<"bills"> | undefined;
    const ref = f.billRefNumber ?? f.invoiceNumber;
    if (ref !== undefined) {
      const bill = await ctx.db
        .query("bills")
        .withIndex("by_billNumber", (q) => q.eq("billNumber", ref))
        .first();
      if (bill !== null) billId = bill._id;
    }

    await ctx.db.insert("mpesaTransactions", {
      source: "c2b",
      status: "received",
      transId: f.transId,
      transTime: f.transTime,
      billRefNumber: f.billRefNumber ?? f.invoiceNumber,
      thirdPartyTransId: f.thirdPartyTransId,
      phone: f.msisdn,
      accountRef: f.billRefNumber ?? f.invoiceNumber,
      amountCents,
      orgAccountBalance:
        typeof f.orgAccountBalance === "string"
          ? Number(f.orgAccountBalance)
          : undefined,
      billId,
      allocatedCents: 0,
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Allocate received C2B money to a bill — one transaction or several
// combined, full or partial amounts.
// ---------------------------------------------------------------------------

export const allocateC2bToBill = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    billId: v.id("bills"),
    allocations: v.array(
      v.object({
        txnId: v.id("mpesaTransactions"),
        amountCents: v.number(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const bill = await ctx.db.get("bills", args.billId);
    if (bill === null) throw new ConvexError("Bill not found");
    requireBillAccess(actor, bill);
    if (bill.status !== "open") throw new ConvexError("Bill is closed");
    if (args.allocations.length === 0) {
      throw new ConvexError("Select at least one M-Pesa payment");
    }

    const payable = await billPayableSales(ctx, args.billId);
    const billRemaining = payable.reduce((s, p) => s + p.remaining, 0);
    const total = args.allocations.reduce((s, a) => s + a.amountCents, 0);
    if (!Number.isInteger(total) || total <= 0) {
      throw new ConvexError("Allocation amount must be positive");
    }
    if (total > billRemaining) {
      throw new ConvexError("Allocation exceeds the bill balance");
    }

    for (const a of args.allocations) {
      if (!Number.isInteger(a.amountCents) || a.amountCents <= 0) {
        throw new ConvexError("Each allocation must be a positive amount");
      }
      const txn = await ctx.db.get("mpesaTransactions", a.txnId);
      if (txn === null || txn.source !== "c2b") {
        throw new ConvexError("Not an M-Pesa till payment");
      }
      if (txn.status !== "received") {
        throw new ConvexError("This payment was already allocated");
      }
      const txnRemaining = txn.amountCents - (txn.allocatedCents ?? 0);
      if (a.amountCents > txnRemaining) {
        throw new ConvexError("Amount exceeds the unallocated balance");
      }
    }

    for (const a of args.allocations) {
      const txn = (await ctx.db.get(
        "mpesaTransactions",
        a.txnId,
      )) as Doc<"mpesaTransactions">;
      await applyBillMpesaPayment(ctx, {
        billId: args.billId,
        amountCents: a.amountCents,
        receivedByStaffId: actor.staff._id,
        note: `M-Pesa ${txn.transId ?? txn._id}`,
        payerName: txn.phone,
        referenceCode: txn.receiptNumber ?? txn.transId,
        transactionAt: txn.transTime,
      });
      const allocated = (txn.allocatedCents ?? 0) + a.amountCents;
      const fully = allocated >= txn.amountCents;
      await ctx.db.patch("mpesaTransactions", a.txnId, {
        allocatedCents: allocated,
        allocatedByStaffId: actor.staff._id,
        status: fully ? "allocated" : "received",
      });
    }
    await logAudit(ctx, actor, {
      action: "payment.received",
      category: "payment",
      summary: `${bill.billNumber}: KES ${(total / 100).toFixed(2)} M-Pesa (till/C2B) allocated${args.allocations.length > 1 ? ` · ${args.allocations.length} transactions` : ""}`,
      resourceType: "bills",
      resourceId: args.billId,
      metadata: {
        billId: args.billId,
        billNumber: bill.billNumber,
        method: "mpesa",
        amountCents: total,
        txnIds: args.allocations.map((a) => a.txnId),
      },
    });
    return null;
  },
});

// ---------------------------------------------------------------------------
// Queries — the M-Pesa ledger for POS and admin.
// ---------------------------------------------------------------------------

const mpesaStatusView = v.union(
  v.literal("pending"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("received"),
  v.literal("allocated"),
);

const mpesaTxnView = v.object({
  _id: v.id("mpesaTransactions"),
  source: v.union(v.literal("stk"), v.literal("c2b")),
  status: mpesaStatusView,
  phone: v.optional(v.string()),
  accountRef: v.optional(v.string()),
  billRefNumber: v.optional(v.string()),
  transId: v.optional(v.string()),
  receiptNumber: v.optional(v.string()),
  transTime: v.optional(v.string()),
  amountCents: v.number(),
  allocatedCents: v.number(),
  remainingCents: v.number(),
  resultCode: v.optional(v.number()),
  resultDesc: v.optional(v.string()),
  billId: v.optional(v.id("bills")),
  billNumber: v.optional(v.string()),
  initiatedByName: v.optional(v.string()),
  allocatedByName: v.optional(v.string()),
  _creationTime: v.number(),
});

export const listMpesaTransactions = query({
  args: {
    sessionToken: v.optional(v.string()),
    source: v.optional(v.union(v.literal("stk"), v.literal("c2b"))),
    status: v.optional(mpesaStatusView),
    billId: v.optional(v.id("bills")),
    unallocated: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  returns: v.array(mpesaTxnView),
  handler: async (ctx, args) => {
    const actor = await resolveActor(ctx, args.sessionToken);
    requireRole(actor, PAY_ROLES);
    const limit = Math.min(args.limit ?? 200, 400);
    const txns = await ctx.db
      .query("mpesaTransactions")
      .order("desc")
      .take(limit);
    const result = [];
    for (const t of txns) {
      if (args.source !== undefined && t.source !== args.source) continue;
      if (args.status !== undefined && t.status !== args.status) continue;
      if (args.billId !== undefined && t.billId !== args.billId) continue;
      const allocated = t.allocatedCents ?? 0;
      const remaining = t.amountCents - allocated;
      if (args.unallocated === true && !(t.source === "c2b" && t.status === "received" && remaining > 0)) {
        continue;
      }
      const initiatedBy =
        t.initiatedByStaffId !== undefined
          ? await ctx.db.get("staffAccounts", t.initiatedByStaffId)
          : null;
      const allocatedBy =
        t.allocatedByStaffId !== undefined
          ? await ctx.db.get("staffAccounts", t.allocatedByStaffId)
          : null;
      const bill =
        t.billId !== undefined ? await ctx.db.get("bills", t.billId) : null;
      result.push({
        _id: t._id,
        _creationTime: t._creationTime,
        source: t.source,
        status: t.status,
        phone: t.phone,
        accountRef: t.accountRef,
        billRefNumber: t.billRefNumber,
        transId: t.transId,
        receiptNumber: t.receiptNumber,
        transTime: t.transTime,
        amountCents: t.amountCents,
        allocatedCents: allocated,
        remainingCents: remaining,
        resultCode: t.resultCode,
        resultDesc: t.resultDesc,
        billId: t.billId,
        billNumber: bill?.billNumber,
        initiatedByName: initiatedBy?.displayName,
        allocatedByName: allocatedBy?.displayName,
      });
    }
    return result;
  },
});
