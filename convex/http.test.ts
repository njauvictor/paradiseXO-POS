/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

describe("M-Pesa HTTP Webhooks (convex/http.ts via t.fetch)", () => {
  // -------------------------------------------------------------------------
  // 1. STK Push Callback Tests (/mpesa/stk/callback)
  // -------------------------------------------------------------------------
  describe("STK Push Callback (/mpesa/stk/callback)", () => {
    test("rejects malformed non-JSON body with 400 Bad Request", async () => {
      const t = convexTest(schema, modules);

      const res = await t.fetch("/mpesa/stk/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "malformed-json-payload{",
      });

      expect(res.status).toBe(400);
      const text = await res.text();
      expect(text).toBe("Bad request");
    });

    test("handles successful STK callback (ResultCode: 0), marks transaction completed, and records receipt", async () => {
      const t = convexTest(schema, modules);
      const checkoutId = "ws_CO_25112026_987654321";

      // Seed a pending STK transaction in mpesaTransactions
      const txnId = await t.run(async (ctx) => {
        return await ctx.db.insert("mpesaTransactions", {
          source: "stk",
          status: "pending",
          checkoutRequestId: checkoutId,
          merchantRequestId: "MR_12345",
          phone: "254712345678",
          amountCents: 100000, // KES 1,000.00
          allocatedCents: 0,
        });
      });

      const callbackPayload = {
        Body: {
          stkCallback: {
            MerchantRequestID: "MR_12345",
            CheckoutRequestID: checkoutId,
            ResultCode: 0,
            ResultDesc: "The service request is processed successfully.",
            CallbackMetadata: {
              Item: [
                { Name: "Amount", Value: 1000 },
                { Name: "MpesaReceiptNumber", Value: "QGH7X2KLMN" },
                { Name: "TransactionDate", Value: 20261125120000 },
                { Name: "PhoneNumber", Value: "254712345678" },
              ],
            },
          },
        },
      };

      const res = await t.fetch("/mpesa/stk/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(callbackPayload),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as { ResultCode: number; ResultDesc: string };
      expect(data.ResultCode).toBe(0);
      expect(data.ResultDesc).toBe("Accepted");

      // Verify transaction is marked completed with receipt details
      const txn = await t.run(async (ctx) => ctx.db.get(txnId));
      expect(txn).not.toBeNull();
      expect(txn?.status).toBe("completed");
      expect(txn?.resultCode).toBe(0);
      expect(txn?.receiptNumber).toBe("QGH7X2KLMN");
      expect(txn?.callbackAmountCents).toBe(100000);
      expect(txn?.resultDesc).toBe("The service request is processed successfully.");
    });

    test("handles failed STK callback (user cancel/timeout), marks transaction failed", async () => {
      const t = convexTest(schema, modules);
      const checkoutId = "ws_CO_CANCELLED_112233";

      const txnId = await t.run(async (ctx) => {
        return await ctx.db.insert("mpesaTransactions", {
          source: "stk",
          status: "pending",
          checkoutRequestId: checkoutId,
          phone: "254799887766",
          amountCents: 50000,
          allocatedCents: 0,
        });
      });

      const cancelPayload = {
        Body: {
          stkCallback: {
            MerchantRequestID: "MR_CANCEL",
            CheckoutRequestID: checkoutId,
            ResultCode: 1032,
            ResultDesc: "Request cancelled by user",
          },
        },
      };

      const res = await t.fetch("/mpesa/stk/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cancelPayload),
      });

      // Daraja requires 200 Accepted so it doesn't repeatedly retry
      expect(res.status).toBe(200);
      const data = (await res.json()) as { ResultCode: number; ResultDesc: string };
      expect(data.ResultCode).toBe(0);
      expect(data.ResultDesc).toBe("Accepted");

      const txn = await t.run(async (ctx) => ctx.db.get(txnId));
      expect(txn?.status).toBe("failed");
      expect(txn?.resultCode).toBe(1032);
      expect(txn?.resultDesc).toBe("Request cancelled by user");
    });

    test("returns 200 Accepted when checkoutRequestId is unknown (silent acknowledge)", async () => {
      const t = convexTest(schema, modules);

      const res = await t.fetch("/mpesa/stk/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          Body: {
            stkCallback: {
              CheckoutRequestID: "ws_CO_UNKNOWN_9999",
              ResultCode: 0,
              ResultDesc: "Success",
            },
          },
        }),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as { ResultCode: number; ResultDesc: string };
      expect(data.ResultCode).toBe(0);
      expect(data.ResultDesc).toBe("Accepted");
    });

    test("automatically settles the linked bill and closes orders upon receiving successful STK callback", async () => {
      const t = convexTest(schema, modules);
      const checkoutId = "ws_CO_SETTLE_BILL_777";

      // Seed staff, bill, order, sale, and pending STK transaction
      const { txnId, billId, orderId } = await t.run(async (ctx) => {
        const staff = await ctx.db.insert("staffAccounts", {
          username: "bartender1",
          displayName: "Main Bartender",
          role: "counter",
          status: "available",
        });

        const bill = await ctx.db.insert("bills", {
          billNumber: "BIL-999",
          status: "open",
          type: "dine_in",
          openedByStaffId: staff,
        });

        const order = await ctx.db.insert("orders", {
          orderNumber: "ORD-999",
          status: "sent",
          type: "dine_in",
          billId: bill,
          openedByStaffId: staff,
          subtotalCents: 50000,
          discountCents: 0,
          totalCents: 50000,
        });

        // Ensure sale exists for the order
        await ctx.db.insert("sales", {
          saleNumber: "S-999",
          orderId: order,
          waiterStaffId: staff,
          counterStaffId: staff,
          subtotalCents: 50000,
          discountCents: 0,
          totalCents: 50000,
          status: "completed",
          paymentStatus: "unpaid",
        });

        const txn = await ctx.db.insert("mpesaTransactions", {
          source: "stk",
          status: "pending",
          checkoutRequestId: checkoutId,
          merchantRequestId: "MR_SETTLE_777",
          phone: "254712345678",
          amountCents: 50000, // exact order total KES 500.00
          allocatedCents: 0,
          billId: bill,
          initiatedByStaffId: staff,
        });

        return { txnId: txn, billId: bill, orderId: order };
      });

      const callbackPayload = {
        Body: {
          stkCallback: {
            MerchantRequestID: "MR_SETTLE_777",
            CheckoutRequestID: checkoutId,
            ResultCode: 0,
            ResultDesc: "The service request is processed successfully.",
            CallbackMetadata: {
              Item: [
                { Name: "Amount", Value: 500 },
                { Name: "MpesaReceiptNumber", Value: "STK789RCP" },
                { Name: "PhoneNumber", Value: "254712345678" },
              ],
            },
          },
        },
      };

      const res = await t.fetch("/mpesa/stk/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(callbackPayload),
      });

      expect(res.status).toBe(200);

      // Verify transaction completed
      const txn = await t.run(async (ctx) => ctx.db.get(txnId));
      expect(txn?.status).toBe("completed");
      expect(txn?.receiptNumber).toBe("STK789RCP");

      // Verify payment record was created
      const payments = await t.run(async (ctx) => {
        return await ctx.db
          .query("payments")
          .withIndex("by_order", (q) => q.eq("orderId", orderId))
          .collect();
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].method).toBe("mobile");
      expect(payments[0].amountCents).toBe(50000);
      expect(payments[0].status).toBe("completed");
      expect(payments[0].referenceCode).toBe("STK789RCP");

      // Verify order closed and bill marked closed
      const order = await t.run(async (ctx) => ctx.db.get(orderId));
      expect(order?.status).toBe("closed");

      const bill = await t.run(async (ctx) => ctx.db.get(billId));
      expect(bill?.status).toBe("closed");
    });
  });

  // -------------------------------------------------------------------------
  // 2. C2B Validation Tests (/mpesa/c2b/validation)
  // -------------------------------------------------------------------------
  describe("C2B Validation (/mpesa/c2b/validation)", () => {
    test("accepts valid C2B validation payload with ResultCode 0", async () => {
      const t = convexTest(schema, modules);

      const validPayload = {
        TransactionType: "Pay Bill",
        TransID: "RKTQDM7W6S",
        TransTime: "20261125123000",
        TransAmount: "2500.00",
        BusinessShortCode: "600999",
        BillRefNumber: "B-100",
        MSISDN: "254712345678",
        FirstName: "John",
      };

      const res = await t.fetch("/mpesa/c2b/validation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(validPayload),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as { ResultCode: number; ResultDesc: string };
      expect(data.ResultCode).toBe(0);
      expect(data.ResultDesc).toBe("Accepted");
    });

    test("rejects structurally broken C2B payload with ResultCode 1", async () => {
      const t = convexTest(schema, modules);

      // Missing TransID and TransAmount
      const invalidPayload = {
        TransactionType: "Pay Bill",
        BusinessShortCode: "600999",
      };

      const res = await t.fetch("/mpesa/c2b/validation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(invalidPayload),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as { ResultCode: number; ResultDesc: string };
      expect(data.ResultCode).toBe(1);
      expect(data.ResultDesc).toBe("Rejected");
    });

    test("rejects unparseable non-JSON body with ResultCode 1", async () => {
      const t = convexTest(schema, modules);

      const res = await t.fetch("/mpesa/c2b/validation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "bad-body",
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as { ResultCode: number; ResultDesc: string };
      expect(data.ResultCode).toBe(1);
      expect(data.ResultDesc).toBe("Rejected");
    });
  });

  // -------------------------------------------------------------------------
  // 3. C2B Confirmation Tests (/mpesa/c2b/confirmation)
  // -------------------------------------------------------------------------
  describe("C2B Confirmation (/mpesa/c2b/confirmation)", () => {
    test("rejects malformed non-JSON body with 400 Bad Request", async () => {
      const t = convexTest(schema, modules);

      const res = await t.fetch("/mpesa/c2b/confirmation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "bad-json",
      });

      expect(res.status).toBe(400);
      const text = await res.text();
      expect(text).toBe("Bad request");
    });

    test("records received C2B payment in till and links matching bill", async () => {
      const t = convexTest(schema, modules);

      // Seed a bill with billNumber "B-200"
      const billId = await t.run(async (ctx) => {
        const staff = await ctx.db.insert("staffAccounts", {
          username: "testwaiter",
          displayName: "Test Waiter",
          role: "waiter",
          status: "available",
        });
        return await ctx.db.insert("bills", {
          billNumber: "B-200",
          status: "open",
          type: "dine_in",
          openedByStaffId: staff,
        });
      });

      const confirmationPayload = {
        TransactionType: "Pay Bill",
        TransID: "ABC123XYZ9",
        TransTime: "20261125130000",
        TransAmount: "3500.00",
        BusinessShortCode: "600999",
        BillRefNumber: "B-200",
        OrgAccountBalance: "150000.00",
        MSISDN: "254700112233",
        FirstName: "Alice",
      };

      const res = await t.fetch("/mpesa/c2b/confirmation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmationPayload),
      });

      expect(res.status).toBe(200);
      const data = (await res.json()) as { ResultCode: number; ResultDesc: string };
      expect(data.ResultCode).toBe(0);
      expect(data.ResultDesc).toBe("Accepted");

      // Verify the transaction was inserted into mpesaTransactions
      const txns = await t.run(async (ctx) => {
        return await ctx.db
          .query("mpesaTransactions")
          .withIndex("by_transId", (q) => q.eq("transId", "ABC123XYZ9"))
          .collect();
      });

      expect(txns).toHaveLength(1);
      const txn = txns[0];
      expect(txn.source).toBe("c2b");
      expect(txn.status).toBe("received");
      expect(txn.transId).toBe("ABC123XYZ9");
      expect(txn.amountCents).toBe(350000); // 3500.00 KES = 350000 cents
      expect(txn.allocatedCents).toBe(0);
      expect(txn.phone).toBe("254700112233");
      expect(txn.billRefNumber).toBe("B-200");
      expect(txn.billId).toEqual(billId); // Automatically linked matching bill
    });

    test("is idempotent — duplicate C2B confirmation does not create duplicate transaction", async () => {
      const t = convexTest(schema, modules);

      const confirmationPayload = {
        TransactionType: "Pay Bill",
        TransID: "DUP_TRANS_999",
        TransTime: "20261125131500",
        TransAmount: "1200.00",
        BusinessShortCode: "600999",
        BillRefNumber: "TABLE4",
        MSISDN: "254711223344",
        FirstName: "Bob",
      };

      // First webhook delivery
      const res1 = await t.fetch("/mpesa/c2b/confirmation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmationPayload),
      });
      expect(res1.status).toBe(200);

      // Duplicate webhook delivery from Safaricom retry
      const res2 = await t.fetch("/mpesa/c2b/confirmation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmationPayload),
      });
      expect(res2.status).toBe(200);

      // Assert only 1 record exists
      const txns = await t.run(async (ctx) => {
        return await ctx.db
          .query("mpesaTransactions")
          .withIndex("by_transId", (q) => q.eq("transId", "DUP_TRANS_999"))
          .collect();
      });

      expect(txns).toHaveLength(1);
    });

    test("records unallocated C2B payment when no matching bill number is provided", async () => {
      const t = convexTest(schema, modules);

      const unallocatedPayload = {
        TransactionType: "Pay Bill",
        TransID: "UNALLOCATED_001",
        TransTime: "20261125134500",
        TransAmount: "800.00",
        BusinessShortCode: "600999",
        BillRefNumber: "GENERAL",
        MSISDN: "254722334455",
        FirstName: "Charlie",
      };

      const res = await t.fetch("/mpesa/c2b/confirmation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(unallocatedPayload),
      });

      expect(res.status).toBe(200);

      const txn = await t.run(async (ctx) => {
        return await ctx.db
          .query("mpesaTransactions")
          .withIndex("by_transId", (q) => q.eq("transId", "UNALLOCATED_001"))
          .first();
      });

      expect(txn).not.toBeNull();
      expect(txn?.status).toBe("received");
      expect(txn?.billId).toBeUndefined();
      expect(txn?.amountCents).toBe(80000);
      expect(txn?.allocatedCents).toBe(0);
    });
  });
});
