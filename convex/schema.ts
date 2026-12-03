import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { roleValidator, staffStatusValidator } from "./roleValidator";

// ---------------------------------------------------------------------------
// Shared enums
// ---------------------------------------------------------------------------

const money = v.number(); // integer cents (e.g. 1250 = $12.50)

const categoryValidator = v.object({
  name: v.string(),
  sortOrder: v.optional(v.number()),
  isActive: v.boolean(),
});

const productValidator = v.object({
  name: v.string(),
  sku: v.optional(v.string()),
  brand: v.optional(v.string()),
  // Serving size / volume label, e.g. "500ml", "275ml", "1L".
  size: v.optional(v.string()),
  // How many shots this unit contains — e.g. 1L whisky ≈ 25 shots.
  shotsPerUnit: v.optional(v.number()),
  // Price per single shot, when the product is poured by the shot.
  shotPriceCents: v.optional(money),
  categoryId: v.id("categories"),
  priceCents: money,
  costCents: v.optional(money),
  unit: v.optional(v.string()), // e.g. "bottle", "piece", "crate"
  trackStock: v.boolean(),
  // Stock level (units) at or below which the product shows as low/red.
  lowStockThreshold: v.optional(v.number()),
  imageStorageId: v.optional(v.id("_storage")),
  isActive: v.boolean(),
});

const stockLevelValidator = v.object({
  productId: v.id("products"),
  // Derived from stockMovements — never edited directly.
  systemQty: v.number(),
  // Last physically counted quantity (stock take).
  physicalQty: v.optional(v.number()),
  lastCountedAt: v.optional(v.number()),
  countedByStaffId: v.optional(v.id("staffAccounts")),
  countedInShiftId: v.optional(v.id("shifts")),
});

const stockMovementTypeValidator = v.union(
  v.literal("purchase"), // stock in (supplier delivery)
  v.literal("sale"), // stock out (completed sale)
  v.literal("waste"), // breakage/spillage/write-off
  v.literal("adjustment"), // manual correction
  v.literal("count_correction"), // physical count vs system
  v.literal("return"), // goods returned (refund/void)
  v.literal("supplier_return"), // stock sent back to a supplier
);

const stockMovementValidator = v.object({
  productId: v.id("products"),
  type: stockMovementTypeValidator,
  // Signed: positive = in, negative = out.
  quantity: v.number(),
  unitCostCents: v.optional(money),
  reason: v.optional(v.string()),
  // Links the movement to what caused it.
  orderId: v.optional(v.id("orders")),
  saleId: v.optional(v.id("sales")),
  purchaseId: v.optional(v.id("purchases")),
  stockCountId: v.optional(v.id("stockCounts")),
  shiftId: v.optional(v.id("shifts")),
  createdByStaffId: v.id("staffAccounts"),
});

const stockCountValidator = v.object({
  productId: v.id("products"),
  countedQty: v.number(),
  systemQtyAtCount: v.number(),
  variance: v.number(), // countedQty - systemQtyAtCount
  shiftId: v.optional(v.id("shifts")),
  countedByStaffId: v.id("staffAccounts"),
});

const orderStatusValidator = v.union(
  v.literal("open"), // waiter still building the order
  v.literal("sent"), // sent to counter
  v.literal("dispatched"), // counter dispatched — stock debited, sale formed
  v.literal("closed"), // fully paid
  v.literal("cancelled"),
);

const orderValidator = v.object({
  orderNumber: v.string(), // human-friendly, e.g. "A-1024"
  status: orderStatusValidator,
  // dine_in | takeaway | delivery
  type: v.union(
    v.literal("dine_in"),
    v.literal("takeaway"),
    v.literal("delivery"),
  ),
  tableNumber: v.optional(v.string()),
  tableId: v.optional(v.id("tables")),
  section: v.optional(v.string()),
  customerName: v.optional(v.string()),
  notes: v.optional(v.string()),
  // The bill this order belongs to — a bill groups several orders
  // (e.g. multiple rounds at the same table) under one customer/tab.
  billId: v.optional(v.id("bills")),
  billNumber: v.optional(v.string()), // snapshot for display/search
  subtotalCents: money,
  discountCents: v.optional(money),
  totalCents: money,
  returnedCents: v.optional(money), // cumulative value returned post-dispatch
  // The waiter who owns this order.
  openedByStaffId: v.id("staffAccounts"),
  shiftId: v.optional(v.id("shifts")),
});

const orderItemValidator = v.object({
  orderId: v.id("orders"),
  productId: v.id("products"),
  // Snapshots — survive later product edits/deletes.
  productName: v.string(),
  unitPriceCents: money,
  quantity: v.number(), // units, or shots when soldAsShots is true
  // Sold by the shot: quantity counts shots and unitPriceCents is the
  // per-shot price. shotsPerUnit snapshots the product's conversion.
  soldAsShots: v.optional(v.boolean()),
  shotsPerUnit: v.optional(v.number()),
  note: v.optional(v.string()), // e.g. "no ice"
  // Cumulative quantity returned to stock after dispatch (refunds/returns).
  returnedQty: v.optional(v.number()),
  // Per-item kitchen status.
  status: v.union(
    v.literal("pending"),
    v.literal("sent"),
    v.literal("served"),
    v.literal("cancelled"),
  ),
});

const paymentMethodValidator = v.union(
  v.literal("cash"),
  v.literal("card"),
  v.literal("mobile"), // wallet / QR
  v.literal("other"),
);

const paymentStatusValidator = v.union(
  v.literal("pending"),
  v.literal("completed"),
  v.literal("refunded"),
);

// Every Shilling that arrives via M-Pesa — whether pushed to the customer
// (STK) or paid straight into the till/paybill (C2B) — is recorded here
// before it can settle a bill.
const mpesaSourceValidator = v.union(v.literal("stk"), v.literal("c2b"));

const mpesaTxnStatusValidator = v.union(
  v.literal("pending"), // STK push sent, awaiting customer PIN / callback
  v.literal("completed"), // STK succeeded — applied to its bill
  v.literal("failed"), // STK declined, timed out or cancelled
  v.literal("received"), // C2B money in the till, not yet allocated
  v.literal("allocated"), // C2B fully allocated to bill(s)
);

const mpesaTransactionValidator = v.object({
  source: mpesaSourceValidator,
  // STK push identity
  checkoutRequestId: v.optional(v.string()),
  merchantRequestId: v.optional(v.string()),
  // C2B identity (Safaricom TransID is the customer-facing receipt)
  transId: v.optional(v.string()),
  transTime: v.optional(v.string()),
  billRefNumber: v.optional(v.string()),
  thirdPartyTransId: v.optional(v.string()),
  orgAccountBalance: v.optional(v.number()),
  // Shared fields
  phone: v.optional(v.string()), // customer MSISDN, 2547…
  accountRef: v.optional(v.string()), // what we asked for / bill number
  amountCents: money,
  callbackAmountCents: v.optional(money), // amount Safaricom reports back
  currency: v.optional(v.string()),
  status: mpesaTxnStatusValidator,
  resultCode: v.optional(v.number()),
  resultDesc: v.optional(v.string()),
  receiptNumber: v.optional(v.string()), // STK MpesaReceiptNumber
  billId: v.optional(v.id("bills")), // STK target / C2B suggested bill
  allocatedCents: v.optional(money), // C2B cents already applied to bills
  initiatedByStaffId: v.optional(v.id("staffAccounts")),
  allocatedByStaffId: v.optional(v.id("staffAccounts")),
});

const paymentValidator = v.object({
  orderId: v.id("orders"),
  saleId: v.optional(v.id("sales")), // set once the sale is formed
  method: paymentMethodValidator,
  amountCents: money,
  tenderedCents: v.optional(money), // cash handed over
  changeCents: v.optional(money),
  // Cash tip taken on top of the bill amount — not part of amountCents so
  // it never affects sale/bill balances. Drink tips are real order items
  // instead (stock debits normally).
  tipCents: v.optional(money),
  status: paymentStatusValidator,
  // The counter staff member who took the payment.
  receivedByStaffId: v.id("staffAccounts"),
  // Set when a pending payment is confirmed (e.g. counter verifies cash).
  confirmedByStaffId: v.optional(v.id("staffAccounts")),
  confirmedAt: v.optional(v.number()),
  shiftId: v.optional(v.id("shifts")),
  note: v.optional(v.string()),
  // Verification details from the payer's receipt/SMS or card terminal —
  // e.g. M-Pesa customer name + transaction code, or card auth details.
  payerName: v.optional(v.string()),
  referenceCode: v.optional(v.string()),
  transactionAt: v.optional(v.string()),
  // Cents of this payment refunded back to the customer via returns.
  // Negative "refund" payment rows carry the actual ledger entries.
  refundedCents: v.optional(money),
});

// A waiter-requested return on a dispatched order, awaiting counter
// confirmation. Counter can adjust quantities before approving.
const returnRequestValidator = v.object({
  orderId: v.id("orders"),
  saleId: v.id("sales"),
  billId: v.optional(v.id("bills")),
  items: v.array(
    v.object({
      orderItemId: v.id("orderItems"),
      quantity: v.number(),
      productName: v.string(), // snapshot for display
      unitPriceCents: v.number(),
    }),
  ),
  reason: v.optional(v.string()),
  status: v.union(
    v.literal("pending"),
    v.literal("confirmed"),
    v.literal("rejected"),
  ),
  requestedByStaffId: v.id("staffAccounts"),
  decidedByStaffId: v.optional(v.id("staffAccounts")),
  decidedAt: v.optional(v.number()),
});

const saleStatusValidator = v.union(
  v.literal("completed"),
  v.literal("voided"),
  v.literal("refunded"),
);

const saleValidator = v.object({
  saleNumber: v.string(), // human-friendly, e.g. "S-000123"
  orderId: v.id("orders"), // one sale per order
  paymentId: v.optional(v.id("payments")), // primary payment (split payments: see payments.saleId)
  // Who made the sale: the waiter who opened the order, and the counter
  // staff member who reconciled/collected payment.
  waiterStaffId: v.id("staffAccounts"),
  counterStaffId: v.id("staffAccounts"),
  subtotalCents: money,
  discountCents: v.optional(money),
  totalCents: money,
  returnedCents: v.optional(money), // cumulative value returned post-dispatch
  status: saleStatusValidator,
  // Reconciled from payments: unpaid → partially_paid → paid.
  paymentStatus: v.union(
    v.literal("unpaid"),
    v.literal("partially_paid"),
    v.literal("paid"),
  ),
  shiftId: v.optional(v.id("shifts")),
});

const shiftStatusValidator = v.union(
  v.literal("scheduled"),
  v.literal("open"),
  v.literal("closed"),
  v.literal("cancelled"),
);

const shiftValidator = v.object({
  staffId: v.id("staffAccounts"),
  station: roleValidator, // which POS station this shift runs (waiter/counter/...)
  status: shiftStatusValidator,
  shiftDate: v.optional(v.string()), // YYYY-MM-DD roster date
  startTime: v.optional(v.string()), // HH:MM rostered start
  endTime: v.optional(v.string()), // HH:MM rostered end
  assignedByStaffId: v.optional(v.id("staffAccounts")), // admin who rostered it
  startedAt: v.optional(v.number()), // when the staff member actually started
  endedAt: v.optional(v.number()), // when the staff member ended the shift
  openingFloatCents: v.optional(money), // cash drawer float
  closingCountedCents: v.optional(money), // physical cash counted at close
  expectedCashCents: v.optional(money), // system-computed expected cash
  varianceCents: v.optional(money), // counted - expected
  notes: v.optional(v.string()),
});

const expenseCategoryValidator = v.object({
  name: v.string(),
  isActive: v.boolean(),
});

const expenseValidator = v.object({
  categoryId: v.id("expenseCategories"),
  amountCents: money,
  description: v.string(),
  spentByStaffId: v.id("staffAccounts"),
  shiftId: v.optional(v.id("shifts")),
  receiptDocumentId: v.optional(v.id("documents")),
});

const customerValidator = v.object({
  name: v.string(),
  phone: v.optional(v.string()),
  note: v.optional(v.string()),
  isActive: v.boolean(),
});

const invoiceStatusValidator = v.union(
  v.literal("draft"),
  v.literal("sent"),
  v.literal("paid"),
  v.literal("void"),
);

const invoiceValidator = v.object({
  invoiceNumber: v.string(),
  customerId: v.optional(v.id("customers")),
  customerName: v.string(), // snapshot
  saleId: v.optional(v.id("sales")), // set when invoice is raised from a sale
  subtotalCents: money,
  discountCents: v.optional(money),
  totalCents: money,
  status: invoiceStatusValidator,
  issuedByStaffId: v.id("staffAccounts"),
  dueAt: v.optional(v.number()),
  paidAt: v.optional(v.number()),
  note: v.optional(v.string()),
});

const receiptValidator = v.object({
  receiptNumber: v.string(),
  saleId: v.id("sales"),
  issuedByStaffId: v.id("staffAccounts"),
  // Optional rendered/PDF copy in file storage.
  storageId: v.optional(v.id("_storage")),
});

const documentTypeValidator = v.union(
  v.literal("invoice"),
  v.literal("receipt"),
  v.literal("expense_receipt"),
  v.literal("supplier_invoice"),
  v.literal("contract"),
  v.literal("other"),
);

const documentValidator = v.object({
  type: documentTypeValidator,
  title: v.string(),
  storageId: v.id("_storage"),
  // What this document belongs to, when applicable.
  saleId: v.optional(v.id("sales")),
  invoiceId: v.optional(v.id("invoices")),
  expenseId: v.optional(v.id("expenses")),
  uploadedByStaffId: v.id("staffAccounts"),
});

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export default defineSchema({
  // App user record. Username and password live in the Convex Auth
  // components — never store credentials here.
  users: defineTable({
    displayName: v.optional(v.string()),
    role: v.optional(roleValidator),
    isActive: v.boolean(),
  }),

  // Admin-managed staff accounts. Password roles (admin, supervisor,
  // store, shisha) claim the account at sign-up; POS roles (waiter,
  // counter) are PIN-only and never sign up.
  staffAccounts: defineTable({
    username: v.string(),
    profile_image: v.optional(v.id("_storage")),    
    displayName: v.string(),
    role: roleValidator,
    mobile_number: v.optional(v.string()),
    email: v.optional(v.string()),
    next_of_kin: v.optional(v.string()),
    date_of_birth: v.optional(v.string()),
    national_id: v.optional(v.string()),
    date_employed: v.optional(v.string()),
    salary: v.optional(v.number()),        
    status: staffStatusValidator,
    userId: v.optional(v.id("users")),
    claimedAt: v.optional(v.number()),
    employment_document: v.optional(v.id("_storage")),
    // SHA-256(pepper + ":" + pin) for POS PIN access (waiter/counter).
    pinHash: v.optional(v.string()),
  })
    .index("by_username", ["username"])
    .index("by_email", ["email"])
    .index("by_status", ["status"])
    .index("by_userId", ["userId"])
    .index("by_pinHash", ["pinHash"]),

  // Singleton-ish key/value state for the POS terminal (PIN lockout).
  posState: defineTable({
    key: v.string(),
    failedPinAttempts: v.number(),
    pinLockedUntil: v.optional(v.number()),
  }).index("by_key", ["key"]),

  // Template demo table used by myFunctions.ts / /anotherPage.
  numbers: defineTable({
    value: v.number(),
  }),

  // Admin-assisted password resets (no email provider configured).
  passwordResetRequests: defineTable({
    userId: v.id("users"),
    username: v.string(),
    status: v.union(v.literal("pending"), v.literal("completed"), v.literal("cancelled")),
    requestedAt: v.number(),
    completedAt: v.optional(v.number()),
    completedBy: v.optional(v.id("users")),
  })
    .index("by_userId", ["userId"])
    .index("by_status", ["status"]),

  // ------------------------------------------------------------------
  // Catalog
  // ------------------------------------------------------------------

  categories: defineTable(categoryValidator).index("by_name", ["name"]),

  products: defineTable(productValidator)
    .index("by_name", ["name"])
    .index("by_sku", ["sku"])
    .index("by_category", ["categoryId"])
    .index("by_active", ["isActive"]),

  // ------------------------------------------------------------------
  // Stock — system stock is derived from stockMovements; physical stock
  // comes from stockCounts. stockLevels caches both for fast reads.
  // ------------------------------------------------------------------

  stockLevels: defineTable(stockLevelValidator)
    .index("by_product", ["productId"])
    .index("by_lowStock", ["systemQty"]), // pair with product.trackStock in queries

  stockMovements: defineTable(stockMovementValidator)
    .index("by_product", ["productId"])
    .index("by_product_and_type", ["productId", "type"])
    .index("by_order", ["orderId"])
    .index("by_sale", ["saleId"])
    .index("by_shift", ["shiftId"])
    .index("by_createdBy", ["createdByStaffId"]),

  stockCounts: defineTable(stockCountValidator)
    .index("by_product", ["productId"])
    .index("by_shift", ["shiftId"])
    .index("by_countedBy", ["countedByStaffId"]),

  // ------------------------------------------------------------------
  // Service flow: order (waiter) → payment (counter) → sale
  // ------------------------------------------------------------------

  // A bill groups one or more orders under a single customer/tab.
  // The bill owns customer name/note, table and section; orders inherit them.
  bills: defineTable(
    v.object({
      billNumber: v.string(), // e.g. "BIL-0001"
      status: v.union(v.literal("open"), v.literal("closed")),
      type: v.union(
        v.literal("dine_in"),
        v.literal("takeaway"),
        v.literal("delivery"),
      ),
      tableId: v.optional(v.id("tables")),
      tableNumber: v.optional(v.string()),
      section: v.optional(v.string()),
      customerName: v.optional(v.string()),
      customerNote: v.optional(v.string()),
      openedByStaffId: v.id("staffAccounts"),
      shiftId: v.optional(v.id("shifts")),
      // When the bill last transitioned to closed — the resolution time.
      closedAt: v.optional(v.number()),
    }),
  )
    .index("by_status", ["status"])
    .index("by_billNumber", ["billNumber"])
    .index("by_openedBy", ["openedByStaffId"])
    .index("by_table", ["tableId"])
    .index("by_shift", ["shiftId"]),

  // Immutable audit trail for a bill — every meaningful action (opened,
  // order added/sent/dispatched, items adjusted, returns requested and
  // confirmed, payments received/confirmed, resolved) with actor + time.
  billEvents: defineTable({
    billId: v.id("bills"),
    orderId: v.optional(v.id("orders")),
    // e.g. bill_opened, order_added, order_sent, order_dispatched,
    // items_changed, discount_set, order_cancelled, return_requested,
    // return_applied, return_rejected, order_adjusted, refund_issued,
    // sale_voided, payment_requested, payment_received, payment_confirmed,
    // bill_updated, bill_closed, bill_reopened, bill_transfer_requested,
    // bill_transfer_accepted, bill_transfer_rejected, bill_transfer_cancelled
    type: v.string(),
    actorStaffId: v.optional(v.id("staffAccounts")),
    actorName: v.string(), // snapshot — survives staff renames/deletion
    actorRole: v.optional(v.string()),
    summary: v.string(), // human-readable detail, e.g. "KES 500 cash received"
    at: v.number(),
  })
    .index("by_bill", ["billId"])
    .index("by_bill_at", ["billId", "at"]),

  billTransfers: defineTable({
    billId: v.id("bills"),
    fromStaffId: v.id("staffAccounts"),
    fromWaiterName: v.string(),
    toStaffId: v.id("staffAccounts"),
    toWaiterName: v.string(),
    reason: v.optional(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("rejected"),
      v.literal("cancelled"),
    ),
    requestedAt: v.number(),
    respondedAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_bill_status", ["billId", "status"])
    .index("by_to_staff_status", ["toStaffId", "status"]),

  orders: defineTable(orderValidator)
    .index("by_status", ["status"])
    .index("by_orderNumber", ["orderNumber"])
    .index("by_waiter", ["openedByStaffId"])
    .index("by_shift", ["shiftId"])
    .index("by_table", ["tableId"])
    .index("by_bill", ["billId"]),

  // Floor sections (Main Hall, Terrace, VIP…) — managed list used as
  // suggestions when seating orders and creating tables.
  sections: defineTable({
    name: v.string(),
    sortOrder: v.optional(v.number()),
    isActive: v.boolean(),
  })
    .index("by_name", ["name"])
    .index("by_active", ["isActive"]),

  // Floor plan — dine-in tables with live status and current occupant.
  tables: defineTable(
    v.object({
      tableNumber: v.string(), // e.g. "T1", "12", "VIP-2"
      name: v.optional(v.string()), // optional label, e.g. "Terrace corner"
      section: v.string(), // e.g. "Main Hall", "Terrace", "VIP"
      status: v.union(
        v.literal("empty"),
        v.literal("occupied"),
        v.literal("attention"), // needs help / bill requested
        v.literal("served"), // food/drinks delivered, awaiting payment
        v.literal("reserved"),
      ),
      customerName: v.optional(v.string()),
      customerNote: v.optional(v.string()), // e.g. "VIP — window seat"
      currentOrderId: v.optional(v.id("orders")),
    }),
  )
    .index("by_status", ["status"])
    .index("by_section", ["section"])
    .index("by_tableNumber", ["tableNumber"]),

  orderItems: defineTable(orderItemValidator)
    .index("by_order", ["orderId"])
    .index("by_product", ["productId"]),

  payments: defineTable(paymentValidator)
    .index("by_order", ["orderId"])
    .index("by_sale", ["saleId"])
    .index("by_method", ["method"])
    .index("by_receivedBy", ["receivedByStaffId"])
    .index("by_shift", ["shiftId"])
    .index("by_status", ["status"])
    .index("by_referenceCode", ["referenceCode"]),

  sales: defineTable(saleValidator)
    .index("by_order", ["orderId"])
    .index("by_saleNumber", ["saleNumber"])
    .index("by_waiter", ["waiterStaffId"])
    .index("by_counter", ["counterStaffId"])
    .index("by_shift", ["shiftId"])
    .index("by_status", ["status"]),

  // Waiter-initiated returns on dispatched orders awaiting counter approval.
  returnRequests: defineTable(returnRequestValidator)
    .index("by_status", ["status"])
    .index("by_order", ["orderId"]),

  // Wastage requests — floor staff report destroyed stock; the counter
  // confirms it physically, and a manager+ approves before stock/totals move.
  wastageRequests: defineTable({
    orderId: v.id("orders"),
    // Set for single-item wastage; absent = whole order.
    itemId: v.optional(v.id("orderItems")),
    quantity: v.optional(v.number()),
    productName: v.optional(v.string()), // snapshot for display
    explanation: v.string(),
    billId: v.optional(v.id("bills")),
    // pending → confirmed (counter verified) → applied (manager approved)
    // or rejected at either stage.
    status: v.union(
      v.literal("pending"),
      v.literal("confirmed"),
      v.literal("applied"),
      v.literal("rejected"),
    ),
    requestedByStaffId: v.id("staffAccounts"),
    confirmedByStaffId: v.optional(v.id("staffAccounts")),
    decidedByStaffId: v.optional(v.id("staffAccounts")),
    decidedAt: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_order", ["orderId"]),

  // PIN-verified POS session token (hash only — raw token never stored).
  posSessions: defineTable({
    tokenHash: v.string(),
    staffAccountId: v.id("staffAccounts"),
    role: roleValidator,
    expiresAt: v.number(),
  }).index("by_tokenHash", ["tokenHash"]),

  // Atomic sequence counters for order/sale/receipt/invoice/purchase numbers.
  counters: defineTable({
    key: v.string(),
    value: v.number(),
  }).index("by_key", ["key"]),

  // ------------------------------------------------------------------
  // Suppliers & purchasing — the club buys drinks stock from suppliers.
  // ------------------------------------------------------------------

  suppliers: defineTable({
    name: v.string(),
    contactName: v.optional(v.string()),
    phone: v.optional(v.string()),
    note: v.optional(v.string()),
    isActive: v.boolean(),
  }).index("by_name", ["name"]),

  purchases: defineTable({
    purchaseNumber: v.string(), // e.g. "PO-000123"
    supplierId: v.id("suppliers"),
    status: v.union(
      v.literal("pending"), // ordered, nothing received yet
      v.literal("partially_received"), // some items/qty received
      v.literal("received"), // goods in — stock movements written
      v.literal("returned"), // received goods sent back to supplier
      v.literal("cancelled"),
    ),
    paymentStatus: v.union(
      v.literal("unpaid"),
      v.literal("partially_paid"),
      v.literal("paid"),
    ),
    subtotalCents: money,
    totalCents: money,
    orderedByStaffId: v.id("staffAccounts"),
    receivedByStaffId: v.optional(v.id("staffAccounts")),
    shiftId: v.optional(v.id("shifts")),
    note: v.optional(v.string()),
  })
    .index("by_supplier", ["supplierId"])
    .index("by_status", ["status"])
    .index("by_number", ["purchaseNumber"]),

  purchaseItems: defineTable({
    purchaseId: v.id("purchases"),
    productId: v.id("products"),
    productName: v.string(), // snapshot
    quantity: v.number(),
    unitCostCents: money,
    // Cumulative qty received across receive calls (partial receipts allowed).
    receivedQty: v.optional(v.number()),
    // Cumulative qty sent back to the supplier.
    returnedQty: v.optional(v.number()),
    // Cumulative qty written off as never delivered.
    shortQty: v.optional(v.number()),
    // Cumulative qty received but broken/damaged and written off.
    damagedQty: v.optional(v.number()),
    note: v.optional(v.string()), // per-line comment (e.g. "2 bottles broken")
  })
    .index("by_purchase", ["purchaseId"])
    .index("by_product", ["productId"]),

  purchasePayments: defineTable({
    purchaseId: v.id("purchases"),
    amountCents: money,
    method: paymentMethodValidator,
    paidByStaffId: v.id("staffAccounts"),
    shiftId: v.optional(v.id("shifts")),
    note: v.optional(v.string()),
  })
    .index("by_purchase", ["purchaseId"])
    .index("by_paidBy", ["paidByStaffId"]),

  // ------------------------------------------------------------------
  // Shifts, expenses, customers, documents
  // ------------------------------------------------------------------

  shifts: defineTable(shiftValidator)
    .index("by_staff", ["staffId"])
    .index("by_status", ["status"]),

  // Store-day register — admin opens one per trading day, assigns who manned
  // counter vs waiter, and closes it with a cash count. Stock figures are
  // derived from stockMovements inside [openedAt, closedAt]; money and unit
  // totals are snapshotted onto the doc at close.
  registers: defineTable({
    businessDate: v.string(), // YYYY-MM-DD
    status: v.union(v.literal("open"), v.literal("closed")),
    openedByStaffId: v.id("staffAccounts"),
    openedAt: v.number(),
    closedByStaffId: v.optional(v.id("staffAccounts")),
    closedAt: v.optional(v.number()),
    counterStaffIds: v.array(v.id("staffAccounts")),
    waiterStaffIds: v.array(v.id("staffAccounts")),
    openingFloatCents: v.optional(money),
    closingCountedCents: v.optional(money),
    expectedCashCents: v.optional(money),
    varianceCents: v.optional(money),
    note: v.optional(v.string()),
    // Close-of-day snapshot
    revenueCents: v.optional(money),
    collectedCents: v.optional(money),
    cashCents: v.optional(money),
    cardCents: v.optional(money),
    mobileCents: v.optional(money),
    otherCents: v.optional(money),
    tipsCents: v.optional(money),
    pendingCount: v.optional(v.number()),
    pendingCents: v.optional(v.number()),
    unitsSold: v.optional(v.number()),
    unitsReceived: v.optional(v.number()),
    unitsWasted: v.optional(v.number()),
  })
    .index("by_status", ["status"])
    .index("by_date", ["businessDate"]),

  expenseCategories: defineTable(expenseCategoryValidator).index("by_name", [
    "name",
  ]),

  expenses: defineTable(expenseValidator)
    .index("by_category", ["categoryId"])
    .index("by_shift", ["shiftId"])
    .index("by_spentBy", ["spentByStaffId"]),

  customers: defineTable(customerValidator)
    .index("by_name", ["name"])
    .index("by_phone", ["phone"])
    .index("by_active", ["isActive"]),

  invoices: defineTable(invoiceValidator)
    .index("by_invoiceNumber", ["invoiceNumber"])
    .index("by_customer", ["customerId"])
    .index("by_sale", ["saleId"])
    .index("by_status", ["status"]),

  receipts: defineTable(receiptValidator)
    .index("by_sale", ["saleId"])
    .index("by_receiptNumber", ["receiptNumber"])
    .index("by_issuedBy", ["issuedByStaffId"]),

  documents: defineTable(documentValidator)
    .index("by_type", ["type"])
    .index("by_sale", ["saleId"])
    .index("by_invoice", ["invoiceId"])
    .index("by_uploadedBy", ["uploadedByStaffId"]),

  mpesaTransactions: defineTable(mpesaTransactionValidator)
    .index("by_status", ["status"])
    .index("by_source", ["source"])
    .index("by_bill", ["billId"])
    .index("by_checkoutRequestId", ["checkoutRequestId"])
    .index("by_transId", ["transId"])
    .index("by_phone", ["phone"]),

  // Registered POS devices — approve-first access control. The raw secret is
  // never stored; only its SHA-256 hash. allowedRoutes gates which POS
  // prefixes (/waiter, /counter, /admin, /supervisor) the device may open.
  devices: defineTable({
    deviceId: v.string(),
    deviceSecretHash: v.string(),
    deviceName: v.string(),
    deviceType: v.union(
      v.literal("counter_terminal"),
      v.literal("waiter_mobile"),
      v.literal("admin_workstation"),
      v.literal("other"),
    ),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("revoked"),
    ),
    allowedRoutes: v.array(v.string()),
    // When non-empty, only these staff accounts may PIN-in on this device.
    assignedStaffIds: v.optional(v.array(v.id("staffAccounts"))),
    userAgent: v.optional(v.string()),
    approvedByUserId: v.optional(v.id("users")),
    approvedAt: v.optional(v.number()),
    lastSeenAt: v.optional(v.number()),
  })
    .index("by_deviceId", ["deviceId"])
    .index("by_status", ["status"]),
});
