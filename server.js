/*
 * Wine Fridge — zero-dependency Node.js server.
 * Serves the web app, stores the wine list in data/wines.json,
 * and proxies Vivino searches so the browser never hits CORS.
 *
 * Run:  node server.js     then open http://<this-pc-ip>:8177 on any device
 * on the same network.
 */
"use strict";

const http = require("http");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const PORT = process.env.PORT ? Number(process.env.PORT) : 8177;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "wines.json");
const TASTINGS_FILE = path.join(DATA_DIR, "tastings.json");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

/* ---------------------------------------------------------------- storage */

let wines = [];

function loadWines() {
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    wines = Array.isArray(parsed.wines) ? parsed.wines : [];
  } catch {
    wines = [];
  }
}

let saveChain = Promise.resolve();
function atomicSave(file, obj) {
  // serialize writes; atomic via temp file + rename
  saveChain = saveChain.then(async () => {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const tmp = file + ".tmp";
    await fsp.writeFile(tmp, JSON.stringify(obj, null, 2), "utf8");
    await fsp.rename(tmp, file).catch(async () => {
      // Windows rename over existing file can fail transiently; retry once
      await fsp.rm(file, { force: true });
      await fsp.rename(tmp, file);
    });
  });
  return saveChain;
}
function saveWines() { return atomicSave(DATA_FILE, { wines }); }
function saveTastings() { return atomicSave(TASTINGS_FILE, { tastings }); }

/* ------------------------------------------------------------- tastings */
/* A "tasting" is one opened bottle: friends comment on it while it's open,
   and finishing it pins it to the Cork Wall (the archive). Wine details are
   snapshotted so the wall survives edits/deletions of the cellar entry. */

let tastings = [];

function loadTastings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(TASTINGS_FILE, "utf8"));
    tastings = Array.isArray(parsed.tastings) ? parsed.tastings : [];
  } catch {
    tastings = [];
  }
}

/* Tastings opened before we recorded the buyer: copy it from the wine entry
   (when that still exists) so per-person drinking history is complete. */
function backfillTastingBuyers() {
  let changed = 0;
  for (const t of tastings) {
    if ("buyer" in t) continue;
    const w = wines.find((x) => x.id === t.wineId);
    t.buyer = w && w.buyer ? w.buyer : null;
    changed++;
  }
  if (changed) {
    console.log("  Backfilled buyer on " + changed + " past tasting(s).");
    saveTastings();
  }
}

/* ------------------------------------------------------- access control */
/*
 * Local-only access control:
 *
 * By default, Wine Fridge only accepts direct requests from localhost or the
 * local network (RFC 1918 private addresses) with no reverse-proxy forwarding
 * headers. If you want to expose this app remotely, place it behind your own
 * VPN or authenticated reverse proxy and configure access control accordingly.
 */

const FORWARD_HEADERS = ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "via"];

function isPrivateHost(h) {
  return (
    h === "localhost" || h === "127.0.0.1" || h === "::1" ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)
  );
}

/**
 * Direct local/LAN request check: no reverse-proxy forwarding headers,
 * local/private socket peer, and local/private Host header.
 */
function isLocalRequest(req) {
  for (const h of FORWARD_HEADERS) if (req.headers[h]) return false;
  const socketIp = String(req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (!isPrivateHost(socketIp)) return false;
  const host = String(req.headers.host || "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return isPrivateHost(host);
}

/* ------------------------------------------------------------- backups */

const BACKUP_DIR = path.join(DATA_DIR, "backups");

function dailyBackup() {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    for (const [file, prefix] of [[DATA_FILE, "wines"], [TASTINGS_FILE, "tastings"]]) {
      if (!fs.existsSync(file)) continue;
      const target = path.join(BACKUP_DIR, `${prefix}-${localDateStr()}.json`);
      if (!fs.existsSync(target)) fs.copyFileSync(file, target);
      const old = fs.readdirSync(BACKUP_DIR)
        .filter((f) => new RegExp(`^${prefix}-\\d{4}-\\d{2}-\\d{2}\\.json$`).test(f))
        .sort().reverse().slice(14);
      for (const f of old) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
    }
  } catch (e) {
    console.error("backup failed:", e.message);
  }
}

/* ---------------------------------------------------------------- vivino */

const searchCache = new Map(); // term -> {at, results}
const CACHE_TTL = 60 * 60 * 1000;

async function vivinoExplore(term) {
  const params = new URLSearchParams({
    search_term: term,
    min_rating: "1",
    per_page: "30",
    page: "1",
    currency_code: "USD",
    country_code: "US",
    language: "en",
  });
  const res = await fetch("https://www.vivino.com/api/explore/explore?" + params, {
    headers: { "User-Agent": UA, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("Vivino explore returned HTTP " + res.status);
  const json = await res.json();
  return json?.explore_vintage?.records || [];
}

async function vivinoAlgolia(term) {
  const res = await fetch("https://9takgwjuxl-dsn.algolia.net/1/indexes/WINES_prod/query", {
    method: "POST",
    headers: {
      "x-algolia-application-id": "9TAKGWJUXL",
      "x-algolia-api-key": "60c11b2f1068885161d95ca068d3a6ae",
      "Content-Type": "application/json",
      "User-Agent": UA,
    },
    body: JSON.stringify({ query: term, hitsPerPage: 10 }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("Vivino search returned HTTP " + res.status);
  const json = await res.json();
  return json?.hits || [];
}

function fixImage(url) {
  if (!url) return null;
  if (url.startsWith("//")) return "https:" + url;
  return url;
}

const STRUCTURE_WORDS = {
  sweetness: (v) =>
    v < 2.5 ? "dry" : v < 3.5 ? "off-dry" : v < 4.2 ? "sweet" : "lusciously sweet",
  intensity: (v) =>
    v < 2 ? "light-bodied" : v < 3 ? "medium-bodied" : v < 4 ? "full-bodied" : "bold",
  tannin: (v) =>
    v < 2 ? "soft tannins" : v < 3 ? "smooth tannins" : v < 4 ? "grippy tannins" : "firm, structured tannins",
  acidity: (v) =>
    v < 2 ? "low acidity" : v < 3 ? "gentle acidity" : v < 4 ? "fresh acidity" : "vibrant acidity",
};

const FLAVOR_GROUP_LABELS = {
  red_fruit: "red fruit",
  black_fruit: "black fruit",
  tree_fruit: "orchard fruit",
  citrus_fruit: "citrus",
  tropical_fruit: "tropical fruit",
  dried_fruit: "dried fruit",
  earth: "earthy notes",
  microbio: "creamy notes",
  floral: "florals",
  oak: "oak",
  spices: "spice",
  vegetal: "herbal notes",
  non_oak: "nutty notes",
};

/** Compose a readable taste-profile sentence from Vivino's review-derived data. */
function composeProfile({ structure, flavors, styleDescription, foods }) {
  const parts = [];
  if (structure) {
    const bits = [];
    if (typeof structure.intensity === "number") bits.push(STRUCTURE_WORDS.intensity(structure.intensity));
    if (typeof structure.sweetness === "number") bits.push(STRUCTURE_WORDS.sweetness(structure.sweetness));
    if (typeof structure.tannin === "number") bits.push(STRUCTURE_WORDS.tannin(structure.tannin));
    if (typeof structure.acidity === "number") bits.push(STRUCTURE_WORDS.acidity(structure.acidity));
    if (typeof structure.fizziness === "number" && structure.fizziness > 0) bits.push("sparkling");
    if (bits.length) {
      const first = bits.shift();
      parts.push(
        bits.length
          ? `${cap(first)} and ${bits.slice(0, 1)}${bits.length > 1 ? ", with " + bits.slice(1).join(" and ") : ""}.`
          : `${cap(first)}.`
      );
    }
  }
  if (flavors && flavors.length) {
    const groups = flavors
      .slice(0, 3)
      .map((f) => {
        const label = FLAVOR_GROUP_LABELS[f.group] || f.group.replace(/_/g, " ");
        const kws = (f.keywords || []).slice(0, 3).join(", ");
        return kws ? `${label} (${kws})` : label;
      });
    parts.push(`Reviewers most often mention ${joinAnd(groups)}.`);
  }
  if (!parts.length && styleDescription) {
    parts.push(styleDescription.split(/\n/)[0].slice(0, 220));
  }
  if (foods && foods.length) {
    parts.push(`Pairs well with ${joinAnd(foods.slice(0, 3).map((f) => f.toLowerCase()))}.`);
  }
  return parts.join(" ");
}

function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function joinAnd(arr) {
  if (arr.length <= 1) return arr.join("");
  return arr.slice(0, -1).join(", ") + " and " + arr[arr.length - 1];
}

function normalizeExploreRecord(rec) {
  const v = rec?.vintage;
  if (!v || !v.wine) return null;
  const w = v.wine;
  const stats = v.statistics || {};
  const taste = w.taste || {};
  const structure = taste.structure
    ? {
        acidity: taste.structure.acidity,
        intensity: taste.structure.intensity,
        sweetness: taste.structure.sweetness,
        tannin: taste.structure.tannin,
        fizziness: taste.structure.fizziness,
      }
    : null;
  const flavors = (taste.flavor || [])
    .slice()
    .sort((a, b) => (b?.stats?.count || 0) - (a?.stats?.count || 0))
    .slice(0, 5)
    .map((f) => ({
      group: f.group,
      keywords: (f.primary_keywords || []).slice(0, 4).map((k) => k.name),
    }));
  const style = w.style || null;
  const foods = style ? (style.food || []).map((f) => f.name) : [];
  const grapes = style
    ? (style.grapes || []).map((g) => g.name)
    : (v.grapes || []).map((g) => g.name);
  const profile = composeProfile({
    structure,
    flavors,
    styleDescription: style?.description,
    foods,
  });
  return {
    source: "explore",
    wineId: w.id,
    fullName: v.name || w.name,
    wineName: w.name,
    winery: w.winery?.name || null,
    year: v.year && /^\d{4}$/.test(String(v.year)) ? Number(v.year) : null,
    wineTypeId: numOrNull(w.type_id),
    rating: numOrNull(stats.ratings_average),
    ratingCount: numOrNull(stats.ratings_count),
    wineRating: numOrNull(stats.wine_ratings_average),
    wineRatingCount: numOrNull(stats.wine_ratings_count),
    region: w.region?.name || null,
    country: w.region?.country?.name || null,
    styleName: style?.name || null,
    grapes,
    foods,
    structure,
    flavors,
    profile,
    image: fixImage(v.image?.variations?.bottle_small || v.image?.location),
    vivinoUrl: `https://www.vivino.com/w/${w.id}` + (v.year ? `?year=${v.year}` : ""),
  };
}

// Algolia hits carry ISO codes for country; the explore API gives full names.
const COUNTRY_NAMES = {
  us: "United States", fr: "France", it: "Italy", es: "Spain", pt: "Portugal",
  de: "Germany", ar: "Argentina", cl: "Chile", au: "Australia", nz: "New Zealand",
  at: "Austria", za: "South Africa", gb: "United Kingdom", gr: "Greece",
  hu: "Hungary", ge: "Georgia", il: "Israel", lb: "Lebanon", ca: "Canada",
  br: "Brazil", uy: "Uruguay", ch: "Switzerland", si: "Slovenia", hr: "Croatia",
  ro: "Romania", bg: "Bulgaria", md: "Moldova", mx: "Mexico", jp: "Japan",
};
function countryName(c) {
  if (!c) return null;
  const key = String(c).toLowerCase();
  return COUNTRY_NAMES[key] || c;
}

function normalizeAlgoliaHit(h) {
  if (!h) return null;
  const stats = h.statistics || {};
  return {
    source: "search",
    wineId: h.id,
    fullName: (h.winery?.name ? h.winery.name + " " : "") + (h.name || ""),
    wineName: h.name || "",
    winery: h.winery?.name || null,
    year: null,
    wineTypeId: numOrNull(h.type_id),
    rating: numOrNull(stats.ratings_average),
    ratingCount: numOrNull(stats.ratings_count),
    wineRating: numOrNull(stats.ratings_average),
    wineRatingCount: numOrNull(stats.ratings_count),
    region: h.region?.name || null,
    country: countryName(h.region?.country),
    styleName: null,
    grapes: [],
    foods: [],
    structure: null,
    flavors: [],
    profile: "",
    image: fixImage(h.image?.variations?.bottle_small || h.image?.location),
    vivinoUrl: `https://www.vivino.com/w/${h.id}`,
  };
}

async function searchVivino(q, year) {
  const cacheKey = q.toLowerCase() + "|" + (year || "");
  const hit = searchCache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.results;

  let results = [];
  const seen = new Set();
  const push = (c) => {
    if (!c) return;
    const key = c.wineId + "|" + (c.year || "");
    if (seen.has(key)) return;
    seen.add(key);
    results.push(c);
  };

  // Pass 1: name (+ year, when given) against the explore API — richest data.
  const terms = [];
  if (year) terms.push(`${q} ${year}`);
  terms.push(q);
  for (const term of terms) {
    try {
      const recs = await vivinoExplore(term);
      recs.map(normalizeExploreRecord).forEach(push);
    } catch (e) {
      console.error("explore failed for", JSON.stringify(term), "-", e.message);
    }
    if (results.length >= 8 && !year) break;
    if (year && results.some((r) => r.year === Number(year))) break;
  }

  // Pass 2: fall back to Vivino's name search if explore found nothing.
  if (!results.length) {
    try {
      const hits = await vivinoAlgolia(q);
      hits.map(normalizeAlgoliaHit).forEach(push);
    } catch (e) {
      console.error("algolia failed:", e.message);
    }
  }

  // Rank: exact requested year, then how well the name matches, then rating count.
  const yr = year ? Number(year) : null;
  const scores = new Map(results.map((r) => [r, tokenScore(q, r)]));
  results.sort((a, b) => {
    if (yr) {
      const am = a.year === yr ? 1 : 0;
      const bm = b.year === yr ? 1 : 0;
      if (am !== bm) return bm - am;
    }
    const ts = scores.get(b) - scores.get(a);
    if (Math.abs(ts) > 0.01) return ts;
    return (b.ratingCount || 0) - (a.ratingCount || 0);
  });
  results = results.slice(0, 25);
  if (searchCache.size >= 500) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey !== undefined) searchCache.delete(oldestKey);
  }
  searchCache.set(cacheKey, { at: Date.now(), results });
  return results;
}

function numOrNull(x) {
  return typeof x === "number" && isFinite(x) ? x : null;
}

function deaccent(s) {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Fraction of query words (3+ chars) that appear in the candidate's winery+name. */
function tokenScore(q, cand) {
  const tokens = deaccent(q).split(/\s+/).filter((t) => t.length > 2);
  if (!tokens.length) return 0;
  const hay = deaccent((cand.winery || "") + " " + (cand.fullName || ""));
  let hit = 0;
  for (const t of tokens) if (hay.includes(t)) hit++;
  return hit / tokens.length;
}

/* Magic-byte allowlist — reject non-images before they reach the decoder. */
const IMG_MAGIC = [
  [0x89, 0x50, 0x4e, 0x47], // PNG
  [0xff, 0xd8, 0xff],       // JPEG
  [0x47, 0x49, 0x46],       // GIF
  [0x42, 0x4d],             // BMP
  [0x49, 0x49, 0x2a, 0x00], // TIFF LE
  [0x4d, 0x4d, 0x00, 0x2a], // TIFF BE
  [0x52, 0x49, 0x46, 0x46], // RIFF (WebP)
];
function looksLikeImage(buf) {
  return IMG_MAGIC.some((sig) => sig.every((b, i) => buf[i] === b));
}

/* ---------------------------------------------------------------- barcode */

let zxingPromise = null;
function getBarcodeReader() {
  if (!zxingPromise) {
    zxingPromise = import("zxing-wasm/reader"); // ESM package, lazy-loaded
    zxingPromise.catch(() => { zxingPromise = null; });
  }
  return zxingPromise;
}

/** Find a retail barcode (EAN/UPC) in the photo; returns the digits or null. */
async function decodeBarcode(buf) {
  const { readBarcodes } = await getBarcodeReader();
  const results = await readBarcodes(new Uint8Array(buf), {
    formats: ["EAN-13", "UPC-A", "EAN-8", "UPC-E"],
    tryHarder: true,
  });
  const hit = (results || []).find((r) => r.isValid && /^\d{8,14}$/.test(r.text));
  return hit ? hit.text : null;
}

const barcodeCache = new Map(); // ean -> {name, source} | null

/** Store-internal code ranges (GS1 200–299, UPC prefix 2/4) mean nothing globally. */
function isStoreInternalCode(code) {
  if (/^\d{13}$/.test(code)) return /^2/.test(code) || /^02/.test(code);
  if (/^\d{12}$/.test(code)) return /^[24]/.test(code);
  return false;
}

/** Resolve a barcode to a product name via free product databases. */
async function lookupBarcode(ean) {
  if (barcodeCache.has(ean)) return barcodeCache.get(ean);
  let product = null;

  try {
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${ean}.json?fields=product_name,brands`,
      { headers: { "User-Agent": "WineFridge/1.0 (personal home app)" }, signal: AbortSignal.timeout(9000) }
    );
    if (res.ok) {
      const j = await res.json();
      const p = j?.product;
      if (p && (p.product_name || p.brands)) {
        product = { name: [p.brands, p.product_name].filter(Boolean).join(" "), source: "Open Food Facts" };
      }
    }
  } catch (e) {
    console.error("Open Food Facts lookup failed:", e.message);
  }

  if (!product) {
    try {
      const res = await fetch(`https://api.upcitemdb.com/prod/trial/lookup?upc=${ean}`, {
        signal: AbortSignal.timeout(9000),
      });
      if (res.ok) {
        const j = await res.json();
        // Trial API fuzzy-matches unknown codes — only trust an exact code match.
        const norm = (s) => String(s || "").replace(/\D/g, "").replace(/^0+/, "");
        const item = (j?.items || []).find(
          (it) => norm(it.ean) === norm(ean) || norm(it.upc) === norm(ean)
        );
        if (item?.title) product = { name: item.title, source: "UPCitemdb" };
      }
    } catch (e) {
      console.error("UPCitemdb lookup failed:", e.message);
    }
  }

  if (barcodeCache.size >= 1000) {
    const oldestKey = barcodeCache.keys().next().value;
    if (oldestKey !== undefined) barcodeCache.delete(oldestKey);
  }
  barcodeCache.set(ean, product);
  return product;
}

/** Shared tail of both scan endpoints: barcode digits → product → Vivino results. */
async function barcodeToResults(code) {
  const product = isStoreInternalCode(code) ? null : await lookupBarcode(code);
  if (!product) return { via: "barcode-miss", barcode: code, query: "", vintage: null, results: [] };
  const { query, vintage } = cleanProductName(product.name);
  const payload = { via: "barcode", barcode: code, product: product.name, productSource: product.source, query, vintage };
  const results = query ? await searchVivino(query, vintage) : [];
  return { ...payload, results };
}

/** Product names carry volume/ABV noise; strip it and pull out a vintage. */
function cleanProductName(name) {
  let s = String(name)
    .replace(/\b\d+([.,]\d+)?\s?(cl|ml|l|litre|liter|litres|liters)\b/gi, " ")
    .replace(/\b\d+([.,]\d+)?\s?%(\s?vol\.?)?/gi, " ")
    .replace(/[|/,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  let vintage = null;
  const ym = s.match(/\b(19[5-9]\d|20[0-4]\d)\b/);
  if (ym) {
    vintage = ym[1];
    s = s.replace(ym[0], " ").replace(/\s+/g, " ").trim();
  }
  const seen = new Set();
  const words = [];
  for (const w of s.split(" ")) {
    const k = w.toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    words.push(w);
  }
  return { query: words.join(" ").slice(0, 80), vintage };
}

function readRawBody(req, cap = 6 * 1024 * 1024) {
  const tooBig = () => Object.assign(new Error("photo too large (max 6 MB)"), { status: 413 });
  return new Promise((resolve, reject) => {
    // Reject on the declared length first, so an oversized upload is refused
    // before a single byte of it is read.
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > cap) {
      req.resume(); // drain, so the 413 we send actually reaches the client
      return reject(tooBig());
    }
    const chunks = [];
    let size = 0;
    let over = false;
    req.on("data", (c) => {
      if (over) return; // past the cap: keep draining but stop buffering
      size += c.length;
      if (size > cap) {
        over = true;
        chunks.length = 0;
        reject(tooBig()); // no socket destroy — the handler still writes its 413
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on("error", reject);
  });
}

/* ---------------------------------------------------------------- http */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

/* ------------------------------------------------------------- validation */

const VALID_COLORS = ["red", "white", "rose", "sparkling"];

/**
 * Server-side validation matching editor rules:
 * - name: required, non-empty, max 300 chars
 * - quantity: non-negative integer (0-999)
 * - rating & wineRating: 0 to 5, never NaN or negative
 * - ratingCount & wineRatingCount: non-negative integer, never NaN or negative
 * - vintage: plausible 4-digit year (1800-2100) or 'NV' or blank
 * - color: one of 'red', 'white', 'rose', 'sparkling' or blank
 * - text length limits: profile <= 4000, comments <= 4000, others <= 300
 */
function validateWineInput(body, existing = null, isNew = false) {
  if (!body || typeof body !== "object") {
    return { error: "invalid JSON body" };
  }

  // Name validation
  if (isNew || "name" in body) {
    if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
      return { error: "name is required" };
    }
    if (body.name.trim().length > 300) {
      return { error: "name cannot exceed 300 characters" };
    }
  }

  // Quantity validation: non-negative integer
  if ("quantity" in body) {
    if (body.quantity === null || body.quantity === "" || typeof body.quantity === "boolean") {
      return { error: "quantity must be a non-negative integer" };
    }
    const q = Number(body.quantity);
    if (!Number.isInteger(q) || !isFinite(q) || isNaN(q) || q < 0 || q > 999) {
      return { error: "quantity must be a non-negative integer" };
    }
  }

  // Rating validation: manual rating between 0 and 5
  if ("rating" in body && body.rating !== null && body.rating !== "" && body.rating !== undefined) {
    if (typeof body.rating === "boolean") {
      return { error: "rating must be between 0 and 5" };
    }
    const r = Number(body.rating);
    if (isNaN(r) || !isFinite(r) || r < 0 || r > 5) {
      return { error: "rating must be between 0 and 5" };
    }
  }

  // Rating count validation: non-negative integer
  if ("ratingCount" in body && body.ratingCount !== null && body.ratingCount !== "" && body.ratingCount !== undefined) {
    if (typeof body.ratingCount === "boolean") {
      return { error: "ratingCount must be a non-negative integer" };
    }
    const rc = Number(body.ratingCount);
    if (isNaN(rc) || !isFinite(rc) || !Number.isInteger(rc) || rc < 0) {
      return { error: "ratingCount must be a non-negative integer" };
    }
  }

  // Vivino community wineRating validation (0 to 5)
  if ("wineRating" in body && body.wineRating !== null && body.wineRating !== "" && body.wineRating !== undefined) {
    if (typeof body.wineRating === "boolean") {
      return { error: "wineRating must be between 0 and 5" };
    }
    const wr = Number(body.wineRating);
    if (isNaN(wr) || !isFinite(wr) || wr < 0 || wr > 5) {
      return { error: "wineRating must be between 0 and 5" };
    }
  }

  // Vivino community wineRatingCount validation (non-negative integer)
  if ("wineRatingCount" in body && body.wineRatingCount !== null && body.wineRatingCount !== "" && body.wineRatingCount !== undefined) {
    if (typeof body.wineRatingCount === "boolean") {
      return { error: "wineRatingCount must be a non-negative integer" };
    }
    const wrc = Number(body.wineRatingCount);
    if (isNaN(wrc) || !isFinite(wrc) || !Number.isInteger(wrc) || wrc < 0) {
      return { error: "wineRatingCount must be a non-negative integer" };
    }
  }

  // Vintage validation: plausible year or NV or blank
  if ("vintage" in body && body.vintage !== null && body.vintage !== "" && body.vintage !== undefined) {
    const v = String(body.vintage).trim().toUpperCase();
    if (!/^(1[89]\d{2}|20\d{2}|2100)$/.test(v) && v !== "NV") {
      return { error: "vintage must be a plausible year (e.g. 2022) or NV or blank" };
    }
  }

  // Color validation: red, white, rose, sparkling, or blank
  if ("color" in body && body.color !== null && body.color !== "" && body.color !== undefined) {
    const c = String(body.color).trim().toLowerCase();
    if (!VALID_COLORS.includes(c)) {
      return { error: "color must be one of: red, white, rose, sparkling, or blank" };
    }
  }

  // Field length limits
  if ("profile" in body && body.profile != null && String(body.profile).length > 4000) {
    return { error: "profile cannot exceed 4000 characters" };
  }
  if ("comments" in body && body.comments != null && String(body.comments).length > 4000) {
    return { error: "comments cannot exceed 4000 characters" };
  }
  if ("winery" in body && body.winery != null && String(body.winery).length > 300) {
    return { error: "winery cannot exceed 300 characters" };
  }
  if ("buyer" in body && body.buyer != null && String(body.buyer).length > 100) {
    return { error: "buyer cannot exceed 100 characters" };
  }
  if ("region" in body && body.region != null && String(body.region).length > 300) {
    return { error: "region cannot exceed 300 characters" };
  }
  if ("country" in body && body.country != null && String(body.country).length > 300) {
    return { error: "country cannot exceed 300 characters" };
  }
  if ("styleName" in body && body.styleName != null && String(body.styleName).length > 300) {
    return { error: "styleName cannot exceed 300 characters" };
  }

  return { ok: true };
}

/**
 * Apply sanitized wine fields onto existing entry or new object.
 *
 * Dual rating architecture:
 * - rating: Manual rating set by the cellar owner (0.0 to 5.0).
 * - ratingCount: Manual rating count (or vintage review count).
 * - wineRating: Vivino community rating across all vintages (0.0 to 5.0).
 * - wineRatingCount: Total reviews across all vintages on Vivino.
 *
 * When updating an existing wine:
 * - If the wine already has a manual rating (existing.rating != null),
 *   a Vivino seed payload (body.fromVivino) MUST NOT overwrite existing.rating.
 */
function sanitizeWineInput(body, existing = null) {
  const out = existing ? { ...existing } : {};
  const strFields = [
    "name", "winery", "vintage", "profile", "region", "country",
    "styleName", "image", "vivinoUrl", "buyer", "comments",
  ];
  for (const f of strFields) {
    if (f in body) {
      out[f] = body[f] == null ? null : String(body[f]).trim().slice(0, f === "profile" || f === "comments" ? 4000 : 300);
      if (f === "vintage" && out[f]) out[f] = out[f].toUpperCase();
    }
  }

  // Color persistence: explicit selection persists; empty/null clears to null for auto-detect fallback
  if ("color" in body) {
    out.color = body.color ? String(body.color).trim().toLowerCase() : null;
  }

  for (const f of ["checkedIn", "checkedOut"]) {
    if (f in body) {
      out[f] = typeof body[f] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body[f]) ? body[f] : null;
    }
  }
  if ("keep" in body) out.keep = !!body.keep;
  if ("vivinoUrl" in body && out.vivinoUrl && !/^https:\/\/(www\.)?vivino\.com\//.test(out.vivinoUrl)) out.vivinoUrl = null;
  if ("image" in body && out.image && !/^https:\/\/images\.vivino\.com\//i.test(out.image)) out.image = null;

  // Dual ratings handling
  const isVivinoSeed = !!(body.fromVivino || body.isSeed);
  if ("rating" in body) {
    if (isVivinoSeed && existing && existing.rating != null) {
      // Do not overwrite manual rating with Vivino seed
    } else {
      out.rating = (body.rating !== null && body.rating !== "" && body.rating !== undefined) ? numOrNull(Number(body.rating)) : null;
    }
  }
  if ("ratingCount" in body) {
    if (isVivinoSeed && existing && existing.rating != null) {
      // Preserve manual rating count
    } else {
      out.ratingCount = (body.ratingCount !== null && body.ratingCount !== "" && body.ratingCount !== undefined) ? numOrNull(Number(body.ratingCount)) : null;
    }
  }
  if ("wineRating" in body) {
    out.wineRating = (body.wineRating !== null && body.wineRating !== "" && body.wineRating !== undefined) ? numOrNull(Number(body.wineRating)) : null;
  }
  if ("wineRatingCount" in body) {
    out.wineRatingCount = (body.wineRatingCount !== null && body.wineRatingCount !== "" && body.wineRatingCount !== undefined) ? numOrNull(Number(body.wineRatingCount)) : null;
  }
  if ("wineTypeId" in body) {
    out.wineTypeId = numOrNull(Number(body.wineTypeId));
  }

  if ("quantity" in body) {
    const q = Math.round(Number(body.quantity));
    out.quantity = isFinite(q) ? Math.max(0, Math.min(999, q)) : 1;
  } else if (!existing) {
    out.quantity = 1;
  }

  if ("grapes" in body) out.grapes = toStrArray(body.grapes);
  if ("foods" in body) out.foods = toStrArray(body.foods);
  if ("flavors" in body && Array.isArray(body.flavors)) {
    out.flavors = body.flavors.slice(0, 6).map((f) => ({
      group: String(f?.group || "").slice(0, 60),
      keywords: toStrArray(f?.keywords),
    }));
  }
  if ("structure" in body) {
    const s = body.structure;
    out.structure = s && typeof s === "object"
      ? {
          acidity: numOrNull(Number(s.acidity)),
          intensity: numOrNull(Number(s.intensity)),
          sweetness: numOrNull(Number(s.sweetness)),
          tannin: numOrNull(Number(s.tannin)),
          fizziness: numOrNull(Number(s.fizziness)),
        }
      : null;
  }
  return out;
}

function toStrArray(a) {
  return Array.isArray(a) ? a.slice(0, 12).map((x) => String(x).slice(0, 80)) : [];
}

function localDateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function lanAddresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === "IPv4" && !a.internal) out.push({ iface: name, address: a.address });
    }
  }
  return out;
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]

  if (url.pathname === "/api/wines" && req.method === "GET") {
    return sendJSON(res, 200, { wines });
  }

    if (url.pathname === "/api/wines" && req.method === "POST") {
    let body;
    try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: "invalid JSON body" }); }
    const validation = validateWineInput(body, null, true);
    if (validation.error) return sendJSON(res, 400, { error: validation.error });
    const wine = sanitizeWineInput(body, null);
    wine.id = crypto.randomUUID();
    if (!wine.checkedIn) wine.checkedIn = localDateStr();
    wine.addedAt = new Date().toISOString();
    wine.updatedAt = wine.addedAt;
    wines.unshift(wine);
    await saveWines();
    return sendJSON(res, 201, { wine });
  }

  if (parts[0] === "api" && parts[1] === "wines" && parts[2]) {
    const id = parts[2];
    const idx = wines.findIndex((w) => w.id === id);
    if (idx === -1) return sendJSON(res, 404, { error: "wine not found" });

        if (req.method === "PUT") {
      let body;
      try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: "invalid JSON body" }); }
      const validation = validateWineInput(body, wines[idx], false);
      if (validation.error) return sendJSON(res, 400, { error: validation.error });
      const updated = sanitizeWineInput(body, wines[idx]);
      updated.updatedAt = new Date().toISOString();
      wines[idx] = updated;
      await saveWines();
      return sendJSON(res, 200, { wine: updated });
    }
    if (req.method === "DELETE") {
      const [removed] = wines.splice(idx, 1);
      await saveWines();
      return sendJSON(res, 200, { removed: removed.id });
    }
    return sendJSON(res, 405, { error: "method not allowed" });
  }

  if (url.pathname === "/api/tastings" && req.method === "GET") {
    return sendJSON(res, 200, { tastings });
  }

  if (url.pathname === "/api/tastings" && req.method === "POST") {
    let body;
    try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: "invalid JSON body" }); }
    const wine = wines.find((w) => w.id === body.wineId);
    if (!wine) return sendJSON(res, 404, { error: "wine not found" });
    const tasting = {
      id: crypto.randomUUID(),
      wineId: wine.id,
      buyer: wine.buyer || null,
      name: wine.name,
      winery: wine.winery || null,
      vintage: wine.vintage || null,
      color: wine.color || null,
      wineTypeId: wine.wineTypeId ?? null,
      image: wine.image || null,
      region: wine.region || null,
      country: wine.country || null,
      rating: wine.rating ?? wine.wineRating ?? null,
      grapes: wine.grapes || [],
      styleName: wine.styleName || null,
      structure: wine.structure || null,
      openedAt: new Date().toISOString(),
      openedBy: body.openedBy ? String(body.openedBy).slice(0, 60) : null,
      status: "open",
      finishedAt: null,
      notes: [],
    };
    tastings.unshift(tasting);
    // Taking a bottle out of the fridge to drink it
    const prevQty = wine.quantity ?? 1;
    if (prevQty > 0) {
      wine.quantity = prevQty - 1;
      if (wine.quantity === 0 && !wine.checkedOut) wine.checkedOut = localDateStr();
      wine.updatedAt = new Date().toISOString();
      await saveWines();
    }
    await saveTastings();
    return sendJSON(res, 201, { tasting, wine });
  }

  if (parts[0] === "api" && parts[1] === "tastings" && parts[2]) {
    const t = tastings.find((x) => x.id === parts[2]);
    if (!t) return sendJSON(res, 404, { error: "tasting not found" });

        if (parts[3] === "notes" && req.method === "POST") {
      let body;
      try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: "invalid JSON body" }); }
      if (!body.author || typeof body.author !== "string" || !body.author.trim()) {
        return sendJSON(res, 400, { error: "who's tasting? add a name" });
      }
      if (body.author.trim().length > 60) {
        return sendJSON(res, 400, { error: "author cannot exceed 60 characters" });
      }
      if (body.text && String(body.text).length > 2000) {
        return sendJSON(res, 400, { error: "text cannot exceed 2000 characters" });
      }
      let stars = null;
      if (body.stars !== null && body.stars !== undefined && body.stars !== "") {
        const s = Number(body.stars);
        if (!Number.isInteger(s) || isNaN(s) || !isFinite(s) || s < 1 || s > 5) {
          return sendJSON(res, 400, { error: "stars must be an integer between 1 and 5" });
        }
        stars = s;
      }
      const author = body.author.trim();
      const text = body.text ? String(body.text).trim() : "";
      if (!text && !stars) return sendJSON(res, 400, { error: "add a note or a star rating" });
      if (t.notes.length >= 500) return sendJSON(res, 400, { error: "this bottle has enough opinions" });
      const note = { id: crypto.randomUUID(), author, text, stars, at: new Date().toISOString() };
      t.notes.push(note);
      await saveTastings();
      return sendJSON(res, 201, { tasting: t });
    }

    if (!parts[3] && req.method === "PUT") {
      let body;
      try { body = await readBody(req); } catch { return sendJSON(res, 400, { error: "invalid JSON body" }); }
      if (body.status === "done" && t.status !== "done") {
        t.status = "done";
        t.finishedAt = new Date().toISOString();
      } else if (body.status === "open") {
        t.status = "open";
        t.finishedAt = null;
      }
      await saveTastings();
      return sendJSON(res, 200, { tasting: t });
    }

    if (!parts[3] && req.method === "DELETE") {
      tastings = tastings.filter((x) => x.id !== t.id);
      await saveTastings();
      return sendJSON(res, 200, { removed: t.id });
    }

    return sendJSON(res, 405, { error: "method not allowed" });
  }

  if (url.pathname === "/api/vivino/search" && req.method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().slice(0, 120);
    const year = (url.searchParams.get("vintage") || "").trim();
    if (!q) return sendJSON(res, 400, { error: "q is required" });
    try {
      const results = await searchVivino(q, /^\d{4}$/.test(year) ? year : null);
      return sendJSON(res, 200, { results });
    } catch (e) {
      console.error("vivino search error:", e);
      return sendJSON(res, 502, { error: "Could not reach Vivino: " + e.message });
    }
  }

  /* ----------------------------------------------------------- photo search
   * Photo privacy guarantees:
   * 1. Photos are processed strictly in-memory (streamed into a Buffer via readRawBody).
   * 2. Photos are NEVER written to disk, filesystem, or database.
   * 3. Photo buffers and image bytes are NEVER logged.
   * 4. Client-side downscaling strips all EXIF metadata (GPS, device info) via canvas re-encoding.
   * 5. Server barcode decoding (zxing-wasm) runs in WebAssembly memory and ignores EXIF segments.
   * 6. Neither the barcode nor errors are logged alongside image data.
   * 7. The memory buffer is scoped to this request handler and immediately discarded/garbage collected.
   */
  if (url.pathname === "/api/photo-search" && req.method === "POST") {
    const ct = String(req.headers["content-type"] || "");
    if (!/^image\//.test(ct) && ct !== "application/octet-stream") {
      return sendJSON(res, 415, { error: "send the photo as raw image bytes" });
    }
    let buf;
    try {
      buf = await readRawBody(req);
    } catch (e) {
      return sendJSON(res, e.status || 400, { error: e.message });
    }
    if (!buf.length) return sendJSON(res, 400, { error: "empty image" });
    if (!looksLikeImage(buf)) return sendJSON(res, 422, { error: "That doesn't look like an image file." });

    let barcode = null;
    try {
      barcode = await decodeBarcode(buf);
    } catch (e) {
      console.error("barcode decoder unavailable:", e.message);
      return sendJSON(res, 503, { error: "Barcode reading isn't available: " + e.message });
    }
    if (!barcode) return sendJSON(res, 200, { via: "none", results: [] });
    try {
      return sendJSON(res, 200, await barcodeToResults(barcode));
    } catch (e) {
      console.error("barcode search error:", e.message || "search failed");
      return sendJSON(res, 502, { via: "barcode", barcode, results: [], error: "Vivino search failed: " + e.message });
    }
  }

  if (url.pathname === "/api/barcode-search" && req.method === "GET") {
    const code = (url.searchParams.get("code") || "").trim();
    if (!/^\d{8,14}$/.test(code)) return sendJSON(res, 400, { error: "code must be the barcode digits" });
    try {
      return sendJSON(res, 200, await barcodeToResults(code));
    } catch (e) {
      console.error("barcode search error:", e.message || "search failed");
      return sendJSON(res, 502, { via: "barcode", barcode: code, results: [], error: "Vivino search failed: " + e.message });
    }
  }

  if (url.pathname === "/api/info" && req.method === "GET") {
    return sendJSON(res, 200, {
      port: PORT,
      addresses: lanAddresses(),
      hostname: os.hostname(),
    });
  }

  if (url.pathname === "/api/export" && req.method === "GET") {
    const filename = `winefridge-export-${localDateStr()}.json`;
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    });
    return res.end(JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      wines,
      tastings,
    }, null, 2));
  }

  return sendJSON(res, 404, { error: "not found" });
}

function serveStatic(req, res, url) {
  let p;
  try {
    p = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    return res.end("bad request");
  }
  if (p.includes("..") || p.includes("\\") || p.includes("\0")) {
    res.writeHead(403);
    return res.end("forbidden");
  }
  if (p === "/") p = "/index.html";
  const resolvedPublic = path.resolve(PUBLIC_DIR);
  const filePath = path.resolve(resolvedPublic, "." + p);
  if (filePath !== resolvedPublic && !filePath.startsWith(resolvedPublic + path.sep)) {
    res.writeHead(403);
    return res.end("forbidden");
  }
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("not found");
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    res.end(buf);
  });
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' https://images.vivino.com data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", CSP);
  let url;
  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" });
    return res.end("bad request");
  }
  try {
    if (!isLocalRequest(req)) {
      if (url.pathname.startsWith("/api/")) {
        return sendJSON(res, 403, { error: "forbidden" });
      }
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      return res.end("Forbidden");
    }

    if (url.pathname.startsWith("/api/")) {
      // Universal CSRF backstop for all mutating requests:
      if (["POST", "PUT", "DELETE"].includes(req.method)) {
        if (req.headers["sec-fetch-site"] === "cross-site") {
          return sendJSON(res, 403, { error: "cross-origin request blocked" });
        }
        if (req.headers.origin) {
          let originHost = "";
          try { originHost = new URL(req.headers.origin).host; } catch {}
          const expected = String(req.headers.host || "");
          if (!originHost || originHost !== expected) {
            return sendJSON(res, 403, { error: "cross-origin request blocked" });
          }
        }
        if (url.pathname !== "/api/photo-search") {
          const ct = String(req.headers["content-type"] || "").toLowerCase();
          if (!ct.startsWith("application/json")) {
            return sendJSON(res, 415, { error: "Content-Type must be application/json" });
          }
        }
      }

      await handleApi(req, res, url);
    } else if (req.method === "GET") {
      serveStatic(req, res, url);
    } else {
      res.writeHead(405);
      res.end();
    }
  } catch (e) {
    // Details stay in the log; clients get nothing that describes our internals.
    console.error("request error:", req.method, url.pathname, "-", e && e.stack ? e.stack : e);
    if (!res.headersSent) sendJSON(res, 500, { error: "server error" });
    else res.end();
  }
});

loadWines();
loadTastings();
backfillTastingBuyers();
dailyBackup();
setInterval(dailyBackup, 6 * 60 * 60 * 1000).unref();
server.requestTimeout = 20000;
server.headersTimeout = 10000;
server.keepAliveTimeout = 5000;
server.maxHeadersCount = 64;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n  Wine Fridge is running (${wines.length} wine${wines.length === 1 ? "" : "s"} loaded)\n`);
  console.log(`  On this computer:  http://localhost:${PORT}`);
  for (const a of lanAddresses()) {
    console.log(`  On your phone:     http://${a.address}:${PORT}   (${a.iface})`);
  }
  console.log(`\n  Ctrl+C stops the server.\n`);
});

/* Graceful shutdown: stop accepting, let any in-flight save finish, then exit.
   Without this the container is SIGKILLed after Docker's 10s grace period. */
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n  ${signal} received — closing the cellar door.`);
  server.close(() => {
    Promise.resolve(saveChain).finally(() => {
      console.log("  Clean shutdown. Data is safe.");
      process.exit(0);
    });
  });
  // Browsers hold keep-alive sockets open; don't wait on them.
  if (server.closeIdleConnections) server.closeIdleConnections();
  const bail = setTimeout(() => process.exit(0), 5000);
  if (bail.unref) bail.unref();
}
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => shutdown(sig));

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.error(`Port ${PORT} is already in use. Close the other Wine Fridge window or set PORT, e.g.:\n  set PORT=8280 && node server.js`);
    process.exit(1);
  }
  throw e;
});
