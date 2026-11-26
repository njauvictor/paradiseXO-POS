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

type SlipDoc = {
  mark: SlipMark
  heading: string
  meta: string[]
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

function slipToHtml(doc: SlipDoc): string {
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
      return `${title}${rows}<div class="sep">--------------------------------</div>`
    })
    .join("")

  const meta = doc.meta
    .map((m) => `<div class="meta">${esc(m)}</div>`)
    .join("")
  const footer = (doc.footer ?? ["Thank you — come again!"])
    .map((f) => `<div class="foot">${esc(f)}</div>`)
    .join("")

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(
    doc.mark,
  )} ${esc(doc.heading)}</title><style>
@page { size: 80mm auto; margin: 2mm; }
* { box-sizing: border-box; }
body { width: 72mm; margin: 0 auto; font-family: "Courier New", Courier, monospace; font-size: 12px; line-height: 1.35; color: #000; }
.mark { text-align: center; font-size: 20px; font-weight: 900; letter-spacing: 2px; border: 2px solid #000; padding: 2px 0; margin-bottom: 4px; }
.store { text-align: center; font-size: 13px; font-weight: 900; }
.head { text-align: center; font-size: 13px; font-weight: 700; margin-top: 2px; }
.meta { text-align: center; font-size: 11px; }
.sec-title { font-weight: 900; text-decoration: underline; margin-top: 4px; }
.row { display: flex; justify-content: space-between; gap: 6px; }
.row .l { flex: 1; }
.row .r { white-space: nowrap; }
.row.bold { font-weight: 900; }
.sep { border-top: 1px dashed #000; margin: 3px 0; }
.foot { text-align: center; font-size: 11px; margin-top: 4px; }
.cut { text-align: center; margin-top: 6px; letter-spacing: 2px; }
</style></head><body>
<div class="mark">${esc(doc.mark)}</div>
<div class="store">${esc(STORE_NAME)}</div>
<div class="head">${esc(doc.heading)}</div>
${meta}
${sectionHtml}
${footer}
<div class="cut">* * *</div>
<script>window.onload = function () { window.print(); }<\/script>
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
  const cleanup = () => {
    window.setTimeout(() => {
      document.body.removeChild(iframe)
    }, 1000)
  }
  iframe.contentWindow?.addEventListener("afterprint", cleanup)
  window.setTimeout(cleanup, 60_000)
}

function slipFileName(doc: SlipDoc): string {
  const safe = doc.heading.replace(/[^a-zA-Z0-9-_]+/g, "-").replace(/^-+|-+$/g, "")
  return `${doc.mark}-${safe === "" ? "slip" : safe}.html`
}

// Save a copy of the slip alongside printing — a self-contained HTML file
// that opens in any browser and can be printed to PDF from there.
function downloadSlip(doc: SlipDoc) {
  if (typeof document === "undefined") return
  try {
    const blob = new Blob([slipToHtml(doc)], { type: "text/html" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = slipFileName(doc)
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  } catch {
    // Downloads can be blocked (e.g. iframe/print contexts) — printing still works.
  }
}

function printDoc(doc: SlipDoc) {
  printHtml(slipToHtml(doc))
  downloadSlip(doc)
}

function orderContextLines(details: PosOrderDetails): string[] {
  const o = details.order
  const lines = [
    `${formatDateTime(o._creationTime)} · ${o.type.replace(/_/g, " ").toUpperCase()}`,
  ]
  if (o.tableNumber) {
    lines.push(`Table ${o.tableNumber}${o.section ? ` · ${o.section}` : ""}`)
  }
  if (o.customerName) lines.push(`Customer: ${o.customerName}`)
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

export function printOrderSlip(
  details: PosOrderDetails,
  mark: SlipMark = "ORDER",
) {
  const o = details.order
  printDoc({
    mark,
    heading: `${mark} ${o.orderNumber}`,
    meta: orderContextLines(details),
    sections: [orderItemsSection(details)],
  })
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
  const meta = [
    `${formatDateTime(b._creationTime)} · ${b.type.replace(/_/g, " ").toUpperCase()}`,
  ]
  if (b.tableNumber) {
    meta.push(`Table ${b.tableNumber}${b.section ? ` · ${b.section}` : ""}`)
  }
  if (b.customerName) meta.push(`Customer: ${b.customerName}`)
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
  const meta = [
    `${formatDateTime(Date.now())} · RECEIPT`,
    `Bill: ${b.billNumber} · ${b.type.replace(/_/g, " ").toUpperCase()}`,
  ]
  if (b.tableNumber) {
    meta.push(`Table ${b.tableNumber}${b.section ? ` · ${b.section}` : ""}`)
  }
  if (b.customerName) meta.push(`Customer: ${b.customerName}`)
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
