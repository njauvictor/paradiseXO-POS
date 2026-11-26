import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";

const http = httpRouter();

const JSON_HEADERS = { "Content-Type": "application/json" };

function darajaResponse(resultCode: number, resultDesc: string) {
  return new Response(JSON.stringify({ ResultCode: resultCode, ResultDesc: resultDesc }), {
    status: 200,
    headers: JSON_HEADERS,
  });
}

// STK push callback — Safaricom posts the PIN-entry result here.
http.route({
  path: "/mpesa/stk/callback",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    try {
      await ctx.runMutation(internal.mpesa.handleStkCallback, {
        payload: body,
      });
    } catch (cause) {
      // Never make Safaricom retry a callback we already consumed — log and
      // acknowledge so the transaction record stays the source of truth.
      console.error("STK callback handling failed", cause);
    }
    return darajaResponse(0, "Accepted");
  }),
});

// C2B validation — runs before the customer's money moves. We only reject
// structurally invalid payloads; allocation decisions happen in the POS.
http.route({
  path: "/mpesa/c2b/validation",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return darajaResponse(1, "Rejected");
    }
    const decision = await ctx.runMutation(internal.mpesa.c2bValidation, {
      payload: body,
    });
    return darajaResponse(decision.resultCode, decision.resultDesc);
  }),
});

// C2B confirmation — the completed payment. Recorded as "received" money in
// the till; staff allocate it to bills in the POS.
http.route({
  path: "/mpesa/c2b/confirmation",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    try {
      await ctx.runMutation(internal.mpesa.c2bConfirmation, {
        payload: body,
      });
    } catch (cause) {
      console.error("C2B confirmation handling failed", cause);
    }
    return darajaResponse(0, "Accepted");
  }),
});

export default http;
