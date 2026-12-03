import type { ConvexReactClient } from "convex/react"

import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import type { PosBillDetails, PosOrderDetails } from "#/components/pos/posShared"
import { formatCents, formatDateTime } from "#/lib/format"

// Thermal till slips — 80mm roll, monospace, printed through a hidden iframe
// so no popup blockers or print CSS on the app itself are involved.

export type SlipMark = "ORDER" | "DISPATCH" | "BILL" | "RECEIPT"

type SlipRow = { left: string; right?: string; bold?: boolean }
type SlipSection = { title?: string; rows: SlipRow[] }
type SlipMeta = string | { text: string; bold?: boolean }

type SlipDoc = {
  mark: SlipMark
  heading: string
  meta: SlipMeta[]
  sections: SlipSection[]
  footer?: string[]
}

const STORE_NAME = "PARADISE XO"

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function money(cents: number): string {
  return formatCents(cents)
}

function slipBodyHtml(doc: SlipDoc): string {
  const sectionHtml = doc.sections
    .map((s) => {
      const title = s.title
        ? `<div class="sec-title">${esc(s.title)}</div>`
        : ""
      const rows = s.rows
        .map(
          (r) =>
            `<div class="row${r.bold ? " bold" : ""}"><span class="l">${esc(r.left)}</span>${
              r.right !== undefined
                ? `<span class="r">${esc(r.right)}</span>`
                : ""
            }</div>`,
        )
        .join("")
      return `${title}${rows}<div class="sep"></div>`
    })
    .join("")

  const meta = doc.meta
    .map((m) => {
      const text = typeof m === "string" ? m : m.text
      const bold = typeof m !== "string" && m.bold === true
      return `<div class="meta${bold ? " bold" : ""}">${esc(text)}</div>`
    })
    .join("")
  const footer = (doc.footer ?? ["Thank you — come again!"])
    .map((f) => `<div class="foot">${esc(f)}</div>`)
    .join("")

  return `<div class="slip">
<div class="mark">${esc(doc.mark)}</div>
<div class="store">${esc(STORE_NAME)}</div>
<div class="head">${esc(doc.heading)}</div>
${meta}
${sectionHtml}
${footer}
<div class="cut">* * *</div>
</div>`
}

function slipsToHtml(docs: SlipDoc[]): string {
  const first = docs[0]
  const titleText = first
    ? `${STORE_NAME} ${first.heading}`.replace(/[^\w\- ]+/g, "-").replace(/\s+/g, "-")
    : STORE_NAME
  const bodies = docs
    .map((d) => slipBodyHtml(d))
    .join(`<div class="page-break"></div>`)

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(
    titleText,
  )}</title><style>
@page { size: 80mm auto; margin: 2mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { width: 72mm; margin: 0 auto; font-family: "Consolas", "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace; font-size: 13px; font-weight: 700; line-height: 1.4; color: #000; background: #fff; }
.page-break { page-break-after: always; break-after: page; height: 6mm; }
.mark { text-align: center; font-size: 20px; font-weight: 900; letter-spacing: 2px; border: 2.5px solid #000; padding: 3px 0; margin-bottom: 5px; }
.store { text-align: center; font-size: 15px; font-weight: 900; letter-spacing: 0.5px; }
.head { text-align: center; font-size: 14px; font-weight: 900; margin-top: 2px; margin-bottom: 3px; }
.meta { text-align: center; font-size: 12px; font-weight: 700; }
.meta.bold { font-size: 13px; font-weight: 900; }
.sec-title { font-size: 13px; font-weight: 900; text-decoration: underline; margin-top: 5px; margin-bottom: 2px; }
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 1.5px 0; font-size: 13px; font-weight: 700; }
.row .l { flex: 1; word-break: break-word; }
.row .r { white-space: nowrap; font-weight: 800; }
.row.bold { font-size: 14px; font-weight: 900; padding-top: 3px; }
.sep { border-top: 1.5px dashed #000; margin: 5px 0; height: 0; }
.foot { text-align: center; font-size: 12px; font-weight: 700; margin-top: 5px; }
.cut { text-align: center; font-size: 12px; font-weight: 900; margin-top: 6px; letter-spacing: 3px; }
</style></head><body>
${bodies}
</body></html>`
}

function printHtml(html: string) {
  if (typeof document === "undefined") return
  const iframe = document.createElement("iframe")
  iframe.style.position = "fixed"
  iframe.style.right = "0"
  iframe.style.bottom = "0"
  iframe.style.width = "0"
  iframe.style.height = "0"
  iframe.style.border = "0"
  document.body.appendChild(iframe)
  const doc = iframe.contentDocument
  if (doc === null) {
    document.body.removeChild(iframe)
    return
  }
  doc.open()
  doc.write(html)
  doc.close()
  const win = iframe.contentWindow
  const fire = () => {
    try {
      win?.focus()
      win?.print()
    } catch {
      // print blocked — nothing else we can do from the page
    }
  }
  if (win?.document?.readyState === "complete") {
    window.setTimeout(fire, 50)
  } else {
    iframe.addEventListener("load", () => window.setTimeout(fire, 50), {
      once: true,
    })
    window.setTimeout(fire, 1500)
  }
  const cleanup = () => {
    window.setTimeout(() => {
      document.body.removeChild(iframe)
    }, 1000)
  }
  iframe.contentWindow?.addEventListener("afterprint", cleanup)
  window.setTimeout(cleanup, 60_000)
}

function printDoc(doc: SlipDoc) {
  printHtml(slipsToHtml([doc]))
}

function printDocs(docs: SlipDoc[]) {
  if (docs.length === 0) return
  printHtml(slipsToHtml(docs))
}

// Table number + name + section — always bold on slips so the floor can
// spot the seating at a glance.
function seatingLine(
  tableNumber: string | undefined,
  tableName: string | undefined,
  section: string | undefined,
): SlipMeta | null {
  if (!tableNumber) return null
  const parts = [`Table ${tableNumber}`]
  if (tableName) parts.push(tableName)
  if (section) parts.push(section)
  return { text: parts.join(" · "), bold: true }
}

function orderContextLines(details: PosOrderDetails): SlipMeta[] {
  const o = details.order
  const lines: SlipMeta[] = [
    `${formatDateTime(o._creationTime)} · ${o.type.replace(/_/g, " ").toUpperCase()}`,
  ]
  const seating = seatingLine(o.tableNumber, o.tableName, o.section)
  if (seating !== null) lines.push(seating)
  if (o.customerName) {
    lines.push({ text: `Customer: ${o.customerName}`, bold: true })
  }
  lines.push(`Waiter: ${o.waiterName}`)
  if (o.billNumber) lines.push(`Bill: ${o.billNumber}`)
  return lines
}

function orderItemsSection(details: PosOrderDetails): SlipSection {
  const rows: SlipRow[] = []
  for (const i of details.items) {
    if (i.status === "cancelled") continue
    const qty = i.soldAsShots === true ? `${i.quantity} serve` : `${i.quantity}`
    rows.push({
      left: `${qty} x ${i.productName}`,
      right: money(i.unitPriceCents * i.quantity),
    })
    if (i.note) rows.push({ left: `  note: ${i.note}` })
  }
  const o = details.order
  if (o.discountCents && o.discountCents > 0) {
    rows.push({ left: "Discount", right: `-${money(o.discountCents)}` })
  }
  rows.push({
    left: "TOTAL",
    right: money(o.totalCents),
    bold: true,
  })
  if (o.notes) rows.push({ left: `Note: ${o.notes}` })
  return { rows }
}

function buildOrderSlipDoc(
  details: PosOrderDetails,
  mark: SlipMark = "ORDER",
): SlipDoc {
  const o = details.order
  return {
    mark,
    heading: `${mark} ${o.orderNumber}`,
    meta: orderContextLines(details),
    sections: [orderItemsSection(details)],
  }
}

export function printOrderSlip(
  details: PosOrderDetails,
  mark: SlipMark = "ORDER",
) {
  printDoc(buildOrderSlipDoc(details, mark))
}

export function printDispatchAndOrderSlips(details: PosOrderDetails) {
  printDocs([
    buildOrderSlipDoc(details, "DISPATCH"),
    buildOrderSlipDoc(details, "ORDER"),
  ])
}

// One DISPATCH docket covering a whole batch — every dispatched order's
// items grouped under its order number/table, with a grand total.
function buildDispatchBatchDoc(detailsList: PosOrderDetails[]): SlipDoc {
  const waiterNames = [
    ...new Set(detailsList.map((d) => d.order.waiterName)),
  ].join(", ")
  const sections: SlipSection[] = detailsList.map((d) => {
    const o = d.order
    const rows: SlipRow[] = []
    for (const i of d.items) {
      if (i.status === "cancelled") continue
      rows.push({
        left: `${i.quantity}${i.soldAsShots === true ? " serve" : ""} x ${i.productName}`,
        right: money(i.unitPriceCents * i.quantity),
      })
      if (i.note) rows.push({ left: `  note: ${i.note}` })
    }
    if (o.discountCents && o.discountCents > 0) {
      rows.push({ left: "Discount", right: `-${money(o.discountCents)}` })
    }
    rows.push({ left: "Order total", right: money(o.totalCents), bold: true })
    const seat = [
      o.tableNumber ? `T${o.tableNumber}` : "",
      o.tableName ?? "",
      o.section ?? "",
    ]
      .filter((s) => s !== "")
      .join(" · ")
    return {
      title: `${o.orderNumber}${seat !== "" ? ` · ${seat}` : ""}`,
      rows,
    }
  })
  const grand = detailsList.reduce((s, d) => s + d.order.totalCents, 0)
  sections.push({
    title: "DISPATCH TOTAL",
    rows: [
      {
        left: `${detailsList.length} order(s)`,
        right: money(grand),
        bold: true,
      },
    ],
  })
  return {
    mark: "DISPATCH",
    heading: `DISPATCH ${detailsList.length} ORDER${detailsList.length === 1 ? "" : "S"}`,
    meta: [
      `${formatDateTime(Date.now())} · batch dispatch`,
      { text: `Waiter: ${waiterNames}`, bold: true },
    ],
    sections,
  }
}

// Every order gets its ORDER slip, then ONE final DISPATCH docket for the
// whole batch — a single print job, no per-order dockets.
export function printDispatchBatch(detailsList: PosOrderDetails[]) {
  if (detailsList.length === 0) return
  printDocs([
    ...detailsList.map((d) => buildOrderSlipDoc(d, "ORDER")),
    buildDispatchBatchDoc(detailsList),
  ])
}

export function printBillSlip(details: PosBillDetails) {
  const b = details.bill
  const sections: SlipSection[] = details.orders.map((o) => ({
    title: `${o.orderNumber} — ${o.waiterName}`,
    rows: [
      ...o.items
        .filter((i) => i.status !== "cancelled")
        .map((i) => ({
          left: `${i.quantity}${i.soldAsShots === true ? " serve" : ""} x ${i.productName}`,
          right: money(i.unitPriceCents * i.quantity),
        })),
      { left: "Order total", right: money(o.totalCents), bold: true },
    ],
  }))
  sections.push({
    title: "SUMMARY",
    rows: [
      { left: "Bill total", right: money(b.totalCents), bold: true },
      ...(b.paidCents > 0
        ? [{ left: "Paid", right: money(b.paidCents) }]
        : []),
      {
        left: "BALANCE DUE",
        right: money(Math.max(0, b.totalCents - b.paidCents)),
        bold: true,
      },
    ],
  })
  const meta: SlipMeta[] = [
    `${formatDateTime(b._creationTime)} · ${b.type.replace(/_/g, " ").toUpperCase()}`,
  ]
  const seating = seatingLine(b.tableNumber, b.tableName, b.section)
  if (seating !== null) meta.push(seating)
  if (b.customerName) {
    meta.push({ text: `Customer: ${b.customerName}`, bold: true })
  }
  meta.push(`Opened by: ${b.waiterName}`)
  if (b.customerNote) meta.push(`Note: ${b.customerNote}`)
  printDoc({ mark: "BILL", heading: `BILL ${b.billNumber}`, meta, sections })
}

export function printReceiptSlip(details: PosBillDetails) {
  const b = details.bill
  const payments = details.orders.flatMap((o) =>
    o.payments
      .filter((p) => p.status === "completed")
      .map((p) => ({ ...p, orderNumber: o.orderNumber })),
  )
  const paidCents = payments.reduce((s, p) => s + p.amountCents, 0)
  const tipCents = payments.reduce((s, p) => s + (p.tipCents ?? 0), 0)

  // Item summary across every order on the bill.
  const itemRows: SlipRow[] = []
  for (const o of details.orders) {
    itemRows.push({
      left: `-- ${o.orderNumber} --`,
      right: money(o.totalCents),
      bold: true,
    })
    for (const i of o.items) {
      if (i.status === "cancelled") continue
      itemRows.push({
        left: `${i.quantity}${i.soldAsShots === true ? " serve" : ""} x ${i.productName}`,
        right: money(i.unitPriceCents * i.quantity),
      })
    }
  }

  // One block per confirmed payment leg — method, amount, tender/change and
  // the verification details captured at the till.
  const paymentSections: SlipSection[] = payments.map((p) => {
    const rows: SlipRow[] = [
      { left: p.method.toUpperCase(), right: money(p.amountCents), bold: true },
    ]
    if (p.payerName) rows.push({ left: `Payer: ${p.payerName}` })
    if (p.referenceCode) rows.push({ left: `Ref: ${p.referenceCode}` })
    if (p.transactionAt) rows.push({ left: `Txn time: ${p.transactionAt}` })
    if (p.tenderedCents !== undefined) {
      rows.push({ left: "Tendered", right: money(p.tenderedCents) })
    }
    if (p.changeCents !== undefined && p.changeCents > 0) {
      rows.push({ left: "Change", right: money(p.changeCents) })
    }
    if (p.tipCents !== undefined && p.tipCents > 0) {
      rows.push({ left: "Tip", right: money(p.tipCents) })
    }
    const by = [p.receivedByName, p.confirmedByName]
      .filter((n): n is string => n !== undefined && n !== "")
      .join(" / ")
    if (by !== "") rows.push({ left: `By: ${by}` })
    if (p.note) rows.push({ left: `Note: ${p.note}` })
    return { title: `PAYMENT · ${p.orderNumber}`, rows }
  })

  const sections: SlipSection[] = [
    { title: "ITEMS", rows: itemRows },
    ...paymentSections,
    {
      title: "TOTALS",
      rows: [
        { left: "Bill total", right: money(b.totalCents) },
        { left: "Amount paid", right: money(paidCents), bold: true },
        ...(tipCents > 0
          ? [
              { left: "Tips", right: money(tipCents) },
              {
                left: "TOTAL RECEIVED",
                right: money(paidCents + tipCents),
                bold: true,
              } as SlipRow,
            ]
          : []),
        {
          left: "BALANCE",
          right: money(Math.max(0, b.totalCents - paidCents)),
          bold: true,
        },
      ],
    },
  ]
  const meta: SlipMeta[] = [
    `${formatDateTime(Date.now())} · RECEIPT`,
    `Bill: ${b.billNumber} · ${b.type.replace(/_/g, " ").toUpperCase()}`,
  ]
  const seating = seatingLine(b.tableNumber, b.tableName, b.section)
  if (seating !== null) meta.push(seating)
  if (b.customerName) {
    meta.push({ text: `Customer: ${b.customerName}`, bold: true })
  }
  printDoc({ mark: "RECEIPT", heading: `RECEIPT ${b.billNumber}`, meta, sections })
}

// Fetch-then-print helpers for mutation call sites, where the reactive query
// may not have caught up yet.
export async function printOrderSlipById(
  convex: ConvexReactClient,
  orderId: Id<"orders">,
  sessionToken: string | undefined,
  mark: SlipMark = "ORDER",
) {
  const details = (await convex.query(api.orders.orderDetails, {
    orderId,
    sessionToken,
  })) as PosOrderDetails | null
  if (details !== null) printOrderSlip(details, mark)
}

export async function printDispatchAndOrderSlipsById(
  convex: ConvexReactClient,
  orderId: Id<"orders">,
  sessionToken: string | undefined,
) {
  const details = (await convex.query(api.orders.orderDetails, {
    orderId,
    sessionToken,
  })) as PosOrderDetails | null
  if (details !== null) printDispatchAndOrderSlips(details)
}

// Fetch all order details, then print ORDER slips + one DISPATCH docket.
export async function printDispatchBatchByIds(
  convex: ConvexReactClient,
  orderIds: Id<"orders">[],
  sessionToken: string | undefined,
) {
  const details = (
    await Promise.all(
      orderIds.map(
        (orderId) =>
          convex.query(api.orders.orderDetails, {
            orderId,
            sessionToken,
          }) as Promise<PosOrderDetails | null>,
      ),
    )
  ).filter((d): d is PosOrderDetails => d !== null)
  printDispatchBatch(details)
}

export async function printBillSlipById(
  convex: ConvexReactClient,
  billId: Id<"bills">,
  sessionToken: string | undefined,
  kind: "bill" | "receipt" = "bill",
) {
  const details = (await convex.query(api.bills.billDetails, {
    billId,
    sessionToken,
  })) as PosBillDetails | null
  if (details === null) return
  if (kind === "receipt") printReceiptSlip(details)
  else printBillSlip(details)
}
