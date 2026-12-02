// One-off generator: parses the PARADISE XO product CSV and emits
// convex/seedCatalogData.ts. Safe to delete after running.
const fs = require("fs");
const path = require("path");

const CSV = "C:\\Users\\Admin\\Downloads\\Products - PARADISE XO LOUNGE.csv";
const OUT = path.join(__dirname, "..", "convex", "seedCatalogData.ts");

const raw = fs.readFileSync(CSV, "utf8");
// Parse quoted CSV rows.
const rows = [];
let cur = [], field = "", inQ = false;
for (let i = 0; i < raw.length; i++) {
  const c = raw[i];
  if (inQ) {
    if (c === '"') {
      if (raw[i + 1] === '"') { field += '"'; i++; }
      else inQ = false;
    } else field += c;
  } else if (c === '"') inQ = true;
  else if (c === ",") { cur.push(field); field = ""; }
  else if (c === "\n" || c === "\r") {
    if (c === "\r" && raw[i + 1] === "\n") i++;
    cur.push(field); field = "";
    if (cur.some((f) => f.trim() !== "")) rows.push(cur);
    cur = [];
  } else field += c;
}
if (field !== "" || cur.length) { cur.push(field); if (cur.some((f) => f.trim() !== "")) rows.push(cur); }

const money = (s) => {
  const n = parseFloat(String(s).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const qty = (s) => {
  const n = parseFloat(String(s).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

const name = (s) => String(s || "").replace(/\s+/g, " ").trim();

function classify(n) {
  const u = n.toUpperCase();
  if (u.includes("SHISHA") || u.includes("HOOKAH") || u.includes("WATERPIPE")) return "Shisha";
  if (
    /WINE|SANGRIA|ROBERTSON|DROUSTY|CHAMDOR|CRAZY CORK|MARA WINE|NYEKUNDU|NYEUPE|DASARANO/.test(u)
  ) return "Wine";
  if (
    /BEER|LAGER|ALE\b|STOUT|CIDER|TUSKER|WHITE HOUSE|PILSNER|HEINEKEN|CORONA|GUINESS|GUINNESS|SNOW|BALOZI|WINDHOCK|HUNTERS BEER|MANYATTA|WHITE CUP|FAXE|SAVANNAH|KINGFISHER|SNAPP|TUBORG|K\.O |JUST RIGHT|BLACK ICE|CAPRISE|ALLSOPS|ALL SOAPS|33 ?EXPORT|EAGLE|SMIRNOFF.*(COCKTAIL|TAMARIND|ICE)/.test(u)
  ) return "Beer";
  if (
    /WHISKY|WHISKEY|VODKA|RUM\b|GIN\b|BRANDY|COGNAC|TEQUILA|TAQUILA|MEZCAL|LIQUEUR|SOJU|KONYAGI|RICHOT|WHISK|TOT\b|BOURBON|SCOTCH|SINGLE MALT|XO\b|GORDONS|BALLENTINE|JACK|JIM BEAM|JAMESON|SMIRNOFF(?!.*(ICE|COCKTAIL|TAMARIND))|JAGER|BULLET|BULLEIT|GRANTS|RED LABEL|BLACK LABEL|HENNESSY|HENNESY|MARTEL|MARTELL|AMARULA|BAILEYS|CAPTAIN|4TH STREET|8 ?PM|ALL SEASONS|ASCON|ASTRA|BOND|BUMBU|CAMINO|CELLAR|CINZANO|COINTREAU|COUNTY|DON MONTEGO|DOUBLE BLACK|FAMOUS|FOUR COUSINS|FRONTELA|GENTLEMAN JACK|GILBEYS|GLENFIDDICH|GLENLIVET|GORDON|GRAYSON|HAMPTON|HUNTERS(?! BEER)|IMPERIAL BLUE|INDRI|J&B|JABALI|JACK DANIEL|KING ROBERTS|METTUS|MONKEY|NAPOLEON|NOBILE|OLD MONK|Q1|RESERVE|ROYAL CIRCLE|ROYAL STAG|SIR EDWARDS|SINGLETON|SOUTHERN COMFORT|TEACHERS|THREE BARRES|TIA MARIA|UPRISE|V&A|VAT 69|VICEROY|WILLIAM LAWSON|WILSHIRE|X\.O|BEST (DRY )?GIN|BEST CREAM|BEST WHISKEY|BLACK & ?WHITE|BLACK LABEL|BOMBAY|CASABUENA|CASSABUENA|CELLA/.test(u)
  ) return "Spirits";
  if (
    /SODA|WATER|JUICE|PEPSI|ENERGY|DRINK|LEMONADE|TONIC|MINUTE MAID|DELMONTE|JABA|DASANI|MADINA|OXYRICH|PARADISE|PLANET|K\.C|KERINGET|GUARANA|RED BULL|MONSTER|VELO|AZAM|SIMBA|BRAVADO|BRAVIVA|PREDATOR|TROPICAL|KAHAWA|COFFEE|TEA\b|OJ\b|O J\b|X-TREME|XTREME|CLUB|PINEAPPLE PUNCH|RASPBERRY|SNAPP|LIME|CHASELIME/.test(u)
  ) return "Beverage";
  if (/FOOD|SYRUP|HONEY|SNACK|MEAL|NSHIMA|UGALI|CHAPATI|RIICE|RICE|POSHO/.test(u)) return "Food";
  return "Other";
}

const SIZE_RE = /(\d+(?:\.\d+)?)\s*(ML|LTR|L|CL)\b/i;
const TOT_RE = /\bTOT\b/i;
const CAN_RE = /\bCAN\b/i;
const BOTTLE_RE = /\b(BOTTLE|BTL|PET)\b/i;

function parseSize(n) {
  const m = n.match(SIZE_RE);
  if (m) {
    const v = parseFloat(m[1]);
    const unit = m[2].toUpperCase();
    const num = (x) => (Number.isInteger(x) ? String(x) : String(x).replace(/0+$/, "").replace(/\.$/, ""));
    if (unit === "L" || unit === "LTR") return `${num(v)}L`;
    if (unit === "CL") return `${num(v * 10)}ml`;
    // ML
    if (v >= 1000) return `${num(v / 1000)}L`;
    return `${num(v)}ml`;
  }
  if (TOT_RE.test(n)) return "tot";
  if (CAN_RE.test(n)) return "can";
  return undefined;
}

function unitFor(n, size) {
  if (/\bTOT\b/i.test(n)) return "tot";
  if (/\bCAN\b/i.test(n)) return "can";
  if (size && /ml|L$/.test(size)) return "bottle";
  return "piece";
}

function shotsFor(category, size) {
  if (category !== "Spirits" || !size) return undefined;
  const m = size.match(/(\d+(?:\.\d+)?)(ml|L)/i);
  if (!m) return undefined;
  let ml = parseFloat(m[1]);
  if (m[2].toUpperCase() === "L") ml *= 1000;
  if (ml < 200) return undefined;
  return Math.max(1, Math.round(ml / 30));
}

const out = [];
const seen = new Set();
const skipped = [];
for (const r of rows.slice(1)) {
  // Footer / junk rows: need at least 4 cols and a plausible name.
  if (r.length < 4) continue;
  const n = name(r[1]);
  if (!n) continue;
  if (/WooCommerce|Add to location/i.test(n)) continue;
  const cost = money(r[2]);
  const price = money(r[3]);
  const stock = Math.max(0, qty(r[4] || "0"));
  const cat = classify(n);
  const size = parseSize(n);
  const key = n.toUpperCase();
  if (seen.has(key)) { skipped.push(n); continue; }
  seen.add(key);
  const shots = shotsFor(cat, size);
  out.push({
    name: n,
    category: cat,
    size: size ?? null,
    unit: unitFor(n, size),
    costCents: cost,
    priceCents: price,
    stockQty: stock,
    trackStock: !(cat === "Other"),
    shotsPerUnit: shots ?? null,
  });
}

const cats = [...new Set(out.map((p) => p.category))].sort();
const ts = `// AUTO-GENERATED from "Products - PARADISE XO LOUNGE.csv" — do not edit by hand.
// Regenerate with scripts/gen-seed-data.js.
export const SEED_CATEGORIES = ${JSON.stringify(cats, null, 2)} as const;

export type SeedCategory = (typeof SEED_CATEGORIES)[number];

export interface SeedProduct {
  name: string;
  category: SeedCategory;
  size: string | null;
  unit: string;
  costCents: number;
  priceCents: number;
  stockQty: number;
  trackStock: boolean;
  shotsPerUnit: number | null;
}

export const SEED_PRODUCTS: SeedProduct[] = ${JSON.stringify(out, null, 2)};
`;
fs.writeFileSync(OUT, ts);
console.log(`Wrote ${out.length} products, ${cats.length} categories to ${OUT}`);
console.log("Categories:", cats.join(", "));
const byCat = {};
for (const p of out) byCat[p.category] = (byCat[p.category] || 0) + 1;
console.log(byCat);
console.log("Skipped dupes:", skipped);
