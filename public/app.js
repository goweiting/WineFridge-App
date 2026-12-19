/* Wine Fridge frontend — vanilla JS, talks to /api on the same origin. */
"use strict";

const $ = (id) => document.getElementById(id);

const state = {
  wines: [],
  filter: "",
  sort: "added",
  buyer: "",
  drinkFilter: "",
  statsBuyer: "",
  historyYear: "",
  pairing: "redmeat",
  tab: "cellar",
  results: [],
  tastings: [],
  editor: null, // {mode:"add"|"edit", id?, seed?}
};

/* ---------------- utilities ---------------- */

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function fmtCount(n) {
  if (n == null) return "";
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n);
}

function fmtDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return iso || "";
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(undefined, {
    day: "numeric", month: "short", year: "numeric",
  });
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function stars(avg) {
  if (avg == null) return "";
  const full = Math.floor(avg);
  const half = avg - full >= 0.5 ? 1 : 0;
  return "★".repeat(full) + (half ? "½" : "") + "☆".repeat(Math.max(0, 5 - full - half));
}

let toastTimer;
function toast(msg, isError) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast" + (isError ? " error" : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 5000 : 2600);
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* Image fallbacks via one delegated listener (CSP forbids inline handlers). */
document.addEventListener("error", (e) => {
  const t = e.target;
  if (!(t instanceof HTMLImageElement)) return;
  const div = document.createElement("div");
  if (t.classList.contains("type-photo")) {
    div.className = "type-chip";
    div.style.background = t.dataset.tint || "#f1e8df";
    div.textContent = t.dataset.emoji || "🍷";
    t.replaceWith(div);
  } else if (t.classList.contains("result-thumb")) {
    div.className = "result-thumb placeholder";
    div.textContent = "🍾";
    t.replaceWith(div);
  } else {
    t.style.visibility = "hidden";
  }
}, true);

/* ---------------- wine colour ---------------- */

const COLOR_META = {
  red:       { hex: "#a12c43", dark: "#6e1c2d", tint: "#fbeef0", label: "Red",       emoji: "🍷" },
  white:     { hex: "#d8a23a", dark: "#a06f18", tint: "#fbf3e2", label: "White",     emoji: "🥂" },
  rose:      { hex: "#e08aa0", dark: "#b95f78", tint: "#fdeef2", label: "Rosé",      emoji: "🌸" },
  sparkling: { hex: "#d9b73c", dark: "#a3841c", tint: "#fbf6df", label: "Sparkling", emoji: "🍾" },
};
const WHITE_GRAPES = /chardonnay|sauvignon blanc|riesling|pinot gri|gewurztraminer|gewürztraminer|chenin|viognier|albari|verdejo|godello|viura|macabeo|grillo|falanghina|arneis|furmint|garganega|trebbiano|muscat|moscato|semillon|sémillon|gruner|grüner|torrontes|torrontés|vermentino|cortese|melon de bourgogne|picpoul|assyrtiko|fiano|greco|verdicchio|glera/i;
// Vivino type_id: 1 red, 2 white, 3 sparkling, 4 rosé
const TYPE_ID_COLOR = { 1: "red", 2: "white", 3: "sparkling", 4: "rose" };

/** Explicit w.color wins, then Vivino's wine type, then guess from style/grapes/name. */
function wineColor(w) {
  if (w.color && COLOR_META[w.color]) return w.color;
  if (TYPE_ID_COLOR[w.wineTypeId]) return TYPE_ID_COLOR[w.wineTypeId];
  const hay = [w.styleName, w.name, w.wineName, (w.grapes || []).join(" ")].filter(Boolean).join(" ");
  if ((w.structure && w.structure.fizziness > 0) || /champagne|sparkling|prosecco|cava|cremant|crémant|lambrusco|franciacorta|sekt|spumante|brut/i.test(hay)) return "sparkling";
  if (/rosé|rose[ é]|rosado|rosato|provence rosé/i.test(hay)) return "rose";
  if (/\bwhite\b|blanc\b|bianco|blanco|weiss/i.test(hay) || WHITE_GRAPES.test(hay)) return "white";
  return "red";
}

/* ---------------- flags ---------------- */

const FLAGS = {
  "United States": "🇺🇸", USA: "🇺🇸", Italy: "🇮🇹", France: "🇫🇷", Spain: "🇪🇸",
  Portugal: "🇵🇹", Germany: "🇩🇪", Argentina: "🇦🇷", Chile: "🇨🇱", Australia: "🇦🇺",
  "New Zealand": "🇳🇿", Austria: "🇦🇹", "South Africa": "🇿🇦", "United Kingdom": "🇬🇧",
  Greece: "🇬🇷", Hungary: "🇭🇺", Georgia: "🇬🇪", Israel: "🇮🇱", Lebanon: "🇱🇧",
  Canada: "🇨🇦", Brazil: "🇧🇷", Uruguay: "🇺🇾", Switzerland: "🇨🇭", Slovenia: "🇸🇮",
  Croatia: "🇭🇷", Romania: "🇷🇴", Bulgaria: "🇧🇬", Moldova: "🇲🇩", Mexico: "🇲🇽", Japan: "🇯🇵",
};
const FLAG_CODES = { it: "Italy", es: "Spain", fr: "France", us: "United States", ar: "Argentina", cl: "Chile", pt: "Portugal", de: "Germany", au: "Australia", nz: "New Zealand", at: "Austria", za: "South Africa" };
const flag = (c) => FLAGS[c] || FLAGS[FLAG_CODES[String(c).toLowerCase()]] || "🌍";

/* ---------------- radar chart (per-card taste profile) ---------------- */

function radarSVG(st, size = 108) {
  const c = size / 2, R = size / 2 - 17;
  // Vivino structure: intensity=body; values roughly 1–5
  const axes = [
    ["Body", st.intensity, -90], ["Acid", st.acidity, 0],
    ["Tannin", st.tannin, 90], ["Sweet", st.sweetness, 180],
  ].filter(([, v]) => typeof v === "number");
  if (axes.length < 3) return "";
  const pt = (val, ang) => {
    const a = (ang * Math.PI) / 180, rr = R * Math.min(1, Math.max(0.08, val / 5));
    return [c + Math.cos(a) * rr, c + Math.sin(a) * rr];
  };
  const lp = (ang) => {
    const a = (ang * Math.PI) / 180, rr = R + 10;
    return [c + Math.cos(a) * rr, c + Math.sin(a) * rr];
  };
  const poly = axes.map(([, v, a]) => pt(v, a).join(",")).join(" ");
  const rings = [1, 2, 3].map((i) => `<circle cx="${c}" cy="${c}" r="${(R * i) / 3}" fill="none" stroke="#eaddd1"/>`).join("");
  const spokes = axes.map(([, , a]) => { const [x, y] = pt(5, a); return `<line x1="${c}" y1="${c}" x2="${x}" y2="${y}" stroke="#eaddd1"/>`; }).join("");
  const dots = axes.map(([, v, a]) => { const [x, y] = pt(v, a); return `<circle cx="${x}" cy="${y}" r="2.6" fill="#a12c43"/>`; }).join("");
  const labels = axes.map(([n, , a]) => { const [x, y] = lp(a); return `<text x="${x}" y="${y}" font-size="8.5" font-weight="700" fill="#8c7f85" text-anchor="middle" dominant-baseline="middle">${n}</text>`; }).join("");
  return `<svg class="radar" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${rings}${spokes}<polygon points="${poly}" fill="rgba(161,44,67,.16)" stroke="#a12c43" stroke-width="2" stroke-linejoin="round"/>${dots}${labels}</svg>`;
}

function flavorKeywords(w, max = 4) {
  const out = [];
  for (const f of w.flavors || []) for (const k of f.keywords || []) {
    if (out.length >= max) return out;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/* ---------------- wine list ---------------- */

function visibleWines() {
  const f = state.filter.trim().toLowerCase();
  let list = state.wines;
  if (f) {
    list = list.filter((w) =>
      [w.name, w.winery, w.region, w.country, w.styleName, w.vintage, w.buyer, w.comments, ...(w.grapes || [])]
        .filter(Boolean).join(" ").toLowerCase().includes(f)
    );
  }
  if (state.buyer) list = list.filter((w) => w.buyer === state.buyer);
  if (state.drinkFilter === "drink") list = list.filter((w) => !w.keep && (w.quantity ?? 1) > 0);
  else if (state.drinkFilter === "keep") list = list.filter((w) => w.keep);
  list = [...list];
  const byRating = (w) => w.rating ?? w.wineRating ?? -1;
  switch (state.sort) {
    case "rating": list.sort((a, b) => byRating(b) - byRating(a)); break;
    case "name": list.sort((a, b) => (a.name || "").localeCompare(b.name || "")); break;
    case "vintage": list.sort((a, b) => (parseInt(a.vintage) || 9999) - (parseInt(b.vintage) || 9999)); break;
    default: break; // "added" — server order (newest first)
  }
  return list;
}

function ratingBlock(w) {
  const avg = w.rating ?? w.wineRating;
  if (avg == null) return `<span class="badge na">unrated</span>`;
  const count = w.rating != null ? w.ratingCount : w.wineRatingCount;
  const scope = w.rating == null && w.wineRating != null ? "all vintages" : "";
  return `
    <span class="badge"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="m12 3 2.7 5.9 6.3.6-4.7 4.3 1.3 6.2L12 17.8 6.1 20l1.3-6.2L2.7 9.5l6.3-.6L12 3Z"/></svg>${esc(avg.toFixed(1))}</span>
    <span class="stars">${stars(avg)}</span>
    ${count ? `<span class="rating-count">${esc(fmtCount(count))} ratings</span>` : ""}
    ${scope ? `<span class="rating-scope">${scope}</span>` : ""}`;
}

function renderBuyerChips() {
  const buyers = [...new Set(state.wines.map((w) => w.buyer).filter(Boolean))];
  $("buyerRow").hidden = buyers.length === 0;
  if (!buyers.length) { state.buyer = ""; return; }
  if (state.buyer && !buyers.includes(state.buyer)) state.buyer = "";
  const chips = [{ label: "Everyone", key: "" }, ...buyers.map((b) => ({ label: "🛒 " + b, key: b }))];
  $("buyerChips").innerHTML = chips.map((c) =>
    `<button class="buyer-chip${state.buyer === c.key ? " active" : ""}" data-buyer="${esc(c.key)}">${esc(c.label)}</button>`
  ).join("");
}

$("buyerChips").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-buyer]");
  if (!btn) return;
  state.buyer = btn.dataset.buyer;
  renderBuyerChips();
  renderList();
});

/* Can-drink vs do-not-drink (keep flag) filter. */
function renderDrinkChips() {
  const anyKeep = state.wines.some((w) => w.keep);
  $("drinkRow").hidden = !anyKeep && !state.drinkFilter;
  const chips = [
    { label: "All", key: "" },
    { label: "🍷 Can drink", key: "drink" },
    { label: "🚫 Do not drink", key: "keep" },
  ];
  $("drinkChips").innerHTML = chips.map((c) =>
    `<button class="buyer-chip${state.drinkFilter === c.key ? " active" : ""}" data-drink="${c.key}">${c.label}</button>`
  ).join("");
}

$("drinkChips").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-drink]");
  if (!btn) return;
  state.drinkFilter = btn.dataset.drink;
  renderList();
});

function renderList() {
  const list = visibleWines();
  const total = state.wines.reduce((n, w) => n + (w.quantity ?? 1), 0);
  $("bottleCount").textContent = state.wines.length
    ? `${state.wines.length} wine${state.wines.length === 1 ? "" : "s"} · ${total} bottle${total === 1 ? "" : "s"}`
    : "";
  $("listControls").hidden = state.wines.length < 2;
  $("emptyState").hidden = state.wines.length > 0;

  $("wineList").innerHTML = list.map((w) => {
    const cm = COLOR_META[wineColor(w)];
    const img = w.image
      ? `<img class="type-photo" src="${esc(w.image)}" alt="" loading="lazy" data-tint="${esc(cm.tint)}" data-emoji="${esc(cm.emoji)}">`
      : `<div class="type-chip" style="background:${cm.tint}">${cm.emoji}</div>`;
    const meta = [
      w.vintage ? `<span class="chip vintage">${esc(w.vintage)}</span>` : "",
      w.region || w.country ? `<span class="chip">${esc([w.region, w.country].filter(Boolean).join(", "))}</span>` : "",
      w.styleName ? `<span class="chip">${esc(w.styleName)}</span>` : "",
      (w.grapes || []).length ? `<span class="chip">${esc(w.grapes.slice(0, 2).join(" · "))}</span>` : "",
    ].join("");
    const qty = w.quantity ?? 1;
    const radar = w.structure ? radarSVG(w.structure) : "";
    const flavors = flavorKeywords(w);
    const taste = radar
      ? `<div class="taste-row">${radar}<div class="taste-main"><div class="taste-title">Tasting notes</div>
           <div class="flavor-tags">${flavors.map((k) => `<span>${esc(k)}</span>`).join("") || `<span style="border:0;background:none;color:#8c7f85">see profile below</span>`}</div></div></div>`
      : "";
    const prov = [
      w.checkedIn ? `In: ${esc(fmtDate(w.checkedIn))}` : "",
      w.checkedOut ? `Out: ${esc(fmtDate(w.checkedOut))}` : "",
    ].filter(Boolean).join(" · ");
    return `
    <li>
      <article class="wine-card${qty === 0 ? " gone" : ""}" data-id="${esc(w.id)}">
        <div class="wine-top">
          <div class="type-col">${img}<span class="type-label" style="color:${cm.hex}">${cm.label}</span></div>
          <div class="wine-main">
            <div class="wine-headrow">
              <div style="min-width:0">
                <div class="wine-name">${esc(w.name)}</div>
                ${w.winery ? `<div class="wine-winery">${esc(w.winery)}</div>` : ""}
              </div>
              <div class="wine-rating-box">${ratingBlock(w)}</div>
            </div>
            <div class="wine-meta">${meta}</div>
          </div>
        </div>
        ${taste}
        ${w.keep ? `<div class="keep-banner"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/></svg>Do not drink — keeping this one 💛</div>` : ""}
        ${w.profile ? `<div class="wine-profile clamp" data-act="expand">${esc(w.profile)}</div>` : ""}
        ${prov ? `<div class="wine-prov">${prov}</div>` : ""}
        ${w.comments ? `<div class="wine-notes"><span>💬</span><span>${esc(w.comments)}</span></div>` : ""}
        <div class="wine-bottom">
          <div class="qty">
            <button data-act="dec" aria-label="One bottle fewer">−</button>
            <span class="qty-mid"><span class="qty-num"${qty === 0 ? ' style="color:#b3a6ab"' : ""}>${qty}</span><span class="qty-label">${qty === 0 ? "none left" : qty === 1 ? "bottle" : "bottles"}</span></span>
            <button data-act="inc" aria-label="One bottle more">+</button>
            <button class="open-btn" data-act="open" ${qty === 0 ? "disabled" : ""} title="Open a bottle tonight">🍾 Open</button>
          </div>
          <div class="card-actions">
            ${w.buyer ? `<span class="buyer-tag">🛒 ${esc(w.buyer)}</span>` : ""}
            ${w.vivinoUrl ? `<a class="icon-btn" href="${esc(w.vivinoUrl)}" target="_blank" rel="noopener" title="Open on Vivino"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14 21 3"/><path d="M15 3h6v6"/><path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6"/></svg></a>` : ""}
            <button class="icon-btn" data-act="edit" title="Edit"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
            <button class="icon-btn danger" data-act="del" title="Remove"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-14"/></svg></button>
          </div>
        </div>
      </article>
    </li>`;
  }).join("");

  renderBuyerChips();
  renderDrinkChips();
  if (state.tab === "stats") renderStats();
}

$("wineList").addEventListener("click", async (e) => {
  const actEl = e.target.closest("[data-act]");
  if (!actEl) return;
  const card = e.target.closest(".wine-card");
  const wine = state.wines.find((w) => w.id === card?.dataset.id);
  if (!wine) return;
  const act = actEl.dataset.act;

  if (act === "expand") { actEl.classList.toggle("clamp"); return; }
  if (act === "edit") { openEditor({ mode: "edit", id: wine.id }); return; }
  if (act === "open") {
    if (wine.keep && !confirm(`“${wine.name}” is marked 🚫 DO NOT DRINK. Open it anyway?`)) return;
    try {
      const { tasting, wine: updated } = await api("/api/tastings", { method: "POST", body: { wineId: wine.id } });
      Object.assign(wine, updated);
      state.tastings.unshift(tasting);
      renderList();
      toast("🍾 Popped! Verdicts go in the Tonight tab.");
    } catch (err) { toast(err.message, true); }
    return;
  }
  if (act === "del") {
    if (!confirm(`Remove “${wine.name}” from your fridge?`)) return;
    try {
      await api(`/api/wines/${wine.id}`, { method: "DELETE" });
      state.wines = state.wines.filter((w) => w.id !== wine.id);
      renderList();
      toast("Removed.");
    } catch (err) { toast(err.message, true); }
    return;
  }
  if (act === "inc" || act === "dec") {
    const prev = wine.quantity ?? 1;
    const q = Math.max(0, prev + (act === "inc" ? 1 : -1));
    if (q === prev) return;
    const body = { quantity: q };
    let note = "";
    if (q === 0 && !wine.checkedOut) {
      body.checkedOut = todayStr();
      note = "Last bottle gone — checked out today.";
    } else if (act === "inc" && prev === 0 && wine.checkedOut) {
      body.checkedOut = null;
      note = "Back in the fridge — check-out date cleared.";
    }
    try {
      const { wine: updated } = await api(`/api/wines/${wine.id}`, { method: "PUT", body });
      Object.assign(wine, updated);
      renderList();
      if (note) toast(note);
    } catch (err) { toast(err.message, true); }
  }
});

/* ---------------- tonight: open bottles & the cork wall ---------------- */

function fmtWhen(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) +
    " · " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function starRow(n) {
  return "★".repeat(n) + "☆".repeat(5 - n);
}

function houseVerdict(t) {
  const rated = (t.notes || []).filter((n) => n.stars);
  if (!rated.length) return null;
  return rated.reduce((s, n) => s + n.stars, 0) / rated.length;
}

async function refreshTastings() {
  try {
    const { tastings } = await api("/api/tastings");
    state.tastings = tastings;
  } catch (err) {
    toast("Couldn't load tastings: " + err.message, true);
  }
  renderTonight();
  if (state.tab === "stats") renderStats(); // chart depends on tastings
}

function tastingHead(t) {
  const cm = COLOR_META[wineColor(t)];
  const img = t.image
    ? `<img class="type-photo" src="${esc(t.image)}" alt="" loading="lazy" data-tint="${esc(cm.tint)}" data-emoji="${esc(cm.emoji)}">`
    : `<div class="type-chip" style="background:${cm.tint}">${cm.emoji}</div>`;
  return `
    <div class="tasting-head">
      ${img}
      <div class="tasting-id">
        <b>${esc(t.name)}</b>
        <small>${[t.vintage, t.winery, t.region].filter(Boolean).map((x) => esc(String(x))).join(" · ")}</small>
      </div>
      ${t.rating != null ? `<span class="badge">${esc(Number(t.rating).toFixed(1))}</span>` : ""}
    </div>`;
}

function notesHTML(t) {
  if (!(t.notes || []).length) return `<div class="no-notes">No verdicts yet — be the first 🥂</div>`;
  return `<div class="notes">` + t.notes.map((n) => `
    <div class="note">
      <div class="note-head"><b>${esc(n.author)}</b>${n.stars ? `<span class="note-stars">${starRow(n.stars)}</span>` : ""}<small>${esc(fmtWhen(n.at))}</small></div>
      ${n.text ? `<div class="note-text">${esc(n.text)}</div>` : ""}
    </div>`).join("") + `</div>`;
}

/**
 * All names known to the cellar from wine buyer fields and past tasting notes.
 * Author names are self-declared; this list seeds quick-select chips.
 */
function knownAuthors() {
  const set = new Set();
  for (const w of state.wines || []) if (w.buyer) set.add(w.buyer.trim());
  for (const t of state.tastings || []) {
    if (t.buyer) set.add(t.buyer.trim());
    for (const n of t.notes || []) if (n.author) set.add(n.author.trim());
  }
  return [...set].filter(Boolean).slice(0, 10);
}

function composerHTML(t) {
  const me = (localStorage.getItem("wf_author") || "").trim();
  const authors = knownAuthors();
  if (me && !authors.some((a) => a.toLowerCase() === me.toLowerCase())) authors.unshift(me);
  const chips = authors.map((a) => {
    const isMe = me && a.toLowerCase() === me.toLowerCase();
    const label = isMe ? `${esc(a)} (this device)` : esc(a);
    return `<button type="button" class="qchip nc-author-chip${isMe ? " active" : ""}" data-a="${esc(a)}" title="${isMe ? "Author tied to this device" : "Self-declared author"}">${label}</button>`;
  }).join("") + `<button type="button" class="qchip nc-author-chip" data-a="__new">＋ New…</button>`;
  return `
    <div class="note-composer" data-tid="${esc(t.id)}" data-stars="0" data-author="${esc(me)}">
      <div class="quick-row">${chips}</div>
      <p class="nc-author-hint" style="font-size:0.75rem;color:var(--dim);margin:3px 2px 8px;">Author names are self-declared, not verified accounts.</p>
      <input class="nc-author-input" type="text" maxlength="60" placeholder="Your name" hidden>
      <div class="nc-stars">${[1, 2, 3, 4, 5].map((i) => `<button type="button" class="nc-star" data-s="${i}">☆</button>`).join("")}<span class="nc-stars-hint">tap to rate</span></div>
      <textarea class="nc-text" rows="2" maxlength="2000" placeholder="Your verdict — nose, palate, would you buy it again?"></textarea>
      <div class="tasting-actions">
        <button type="button" class="btn btn-primary nc-send">Add my verdict</button>
        <button type="button" class="btn btn-ghost" data-tact="finish">Finish → Cork Wall</button>
        <button type="button" class="icon-btn danger" data-tact="remove" title="Opened by mistake — put it back">↩︎</button>
      </div>
    </div>`;
}

function renderTonight() {
  const open = state.tastings.filter((t) => t.status === "open");
  $("openEmpty").hidden = open.length > 0;
  $("openList").innerHTML = open.map((t) => `
    <article class="tasting-card">
      ${tastingHead(t)}
      <div class="tasting-when">Opened ${esc(fmtWhen(t.openedAt))}</div>
      ${notesHTML(t)}
      ${composerHTML(t)}
    </article>`).join("");
  renderHistory(); // finished bottles live on their own tab
}

/* ---------------- history: the Cork Wall ---------------- */

/** When a bottle was finished (falling back to when it was opened). */
function corkDate(t) {
  const d = new Date(t.finishedAt || t.openedAt || 0);
  return isNaN(d) ? new Date(0) : d;
}

function corkItemHTML(t) {
  const avg = houseVerdict(t);
  const notes = t.notes || [];
  const tasters = [...new Set(notes.map((n) => n.author).filter(Boolean))];
  return `
    <article class="cork-item" data-tid="${esc(t.id)}">
      <div class="cork-row" data-cact="toggle">
        ${tastingHead(t)}
        <div class="cork-meta">
          ${avg ? `<span class="cork-house">House ${starRow(Math.round(avg))} ${esc(avg.toFixed(1))}</span>` : `<span class="cork-house dim">no house rating</span>`}
          <small>${notes.length} verdict${notes.length === 1 ? "" : "s"}${tasters.length ? " · " + esc(tasters.join(", ")) : ""} · finished ${esc(fmtWhen(t.finishedAt))}</small>
        </div>
      </div>
      <div class="cork-notes" hidden>
        ${notesHTML(t)}
        <button type="button" class="linkish" data-cact="reopen">↩︎ Back to Open (poured too soon)</button>
      </div>
    </article>`;
}

function renderHistoryYearChips(all) {
  const years = [...new Set(all.map((t) => corkDate(t).getFullYear()))]
    .filter((y) => y > 1970).sort((a, b) => b - a);
  $("historyYearRow").hidden = years.length < 2;
  if (state.historyYear && !years.includes(Number(state.historyYear))) state.historyYear = "";
  const chips = [{ label: "All time", key: "" }, ...years.map((y) => ({ label: String(y), key: String(y) }))];
  $("historyYearChips").innerHTML = chips.map((c) =>
    `<button class="buyer-chip${state.historyYear === c.key ? " active" : ""}" data-hyear="${esc(c.key)}">${esc(c.label)}</button>`
  ).join("");
}

function renderHistory() {
  const all = state.tastings.filter((t) => t.status === "done").sort((a, b) => corkDate(b) - corkDate(a));
  $("historyEmpty").hidden = all.length > 0;
  $("historyBody").hidden = all.length === 0;
  if (!all.length) return;

  renderHistoryYearChips(all);
  const list = state.historyYear
    ? all.filter((t) => String(corkDate(t).getFullYear()) === state.historyYear)
    : all;

  /* --- headline numbers --- */
  const thisYear = new Date().getFullYear();
  const drunkThisYear = all.filter((t) => corkDate(t).getFullYear() === thisYear).length;
  const scores = all.map(houseVerdict).filter((v) => v != null);
  const houseAvg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  const colours = {};
  for (const t of all) { const c = wineColor(t); colours[c] = (colours[c] || 0) + 1; }
  const topColour = Object.entries(colours).sort((a, b) => b[1] - a[1])[0];
  const cm = topColour ? COLOR_META[topColour[0]] : null;

  $("historyTiles").innerHTML = `
    <div class="stat-tile"><div class="stat-icon" style="background:#fdeef0;color:#a12c43">${TILE_ICONS.bottle}</div><div class="stat-value">${all.length}</div><div class="stat-label">bottle${all.length === 1 ? "" : "s"} drunk</div></div>
    <div class="stat-tile"><div class="stat-icon" style="background:#fbf3e2;color:#a06f18">${TILE_ICONS.wine}</div><div class="stat-value">${drunkThisYear}</div><div class="stat-label">opened in ${thisYear}</div></div>
    <div class="stat-tile hero"><div class="stat-icon" style="background:rgba(255,255,255,.18);color:#fff">${TILE_ICONS.star}</div><div class="stat-value">${houseAvg ? houseAvg.toFixed(1) : "—"}</div><div class="stat-label">${houseAvg ? "house average" : "no ratings yet"}</div></div>
    <div class="stat-tile"><div class="stat-icon" style="background:${cm ? cm.tint : "#eef5ee"};color:${cm ? cm.hex : "#4e8256"}">${TILE_ICONS.globe}</div><div class="stat-value" style="font-size:1.25rem">${cm ? esc(cm.emoji + " " + cm.label) : "—"}</div><div class="stat-label">most poured</div></div>`;

  /* --- worth buying again: best-rated finished bottles --- */
  const loved = all
    .map((t) => ({ t, score: houseVerdict(t) }))
    .filter((x) => x.score != null && x.score >= 4)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  $("buyAgainCard").hidden = loved.length === 0;
  if (loved.length) {
    $("buyAgainList").innerHTML = loved.map(({ t, score }) => {
      const c = COLOR_META[wineColor(t)];
      return `<div class="pair-item">
        <span class="pair-dot" style="background:${c.hex}"></span>
        <div class="pair-main">
          <b>${esc(t.name)}</b>
          <small>${[t.vintage, t.region].filter(Boolean).map((x) => esc(String(x))).join(" · ")}</small>
        </div>
        <span class="cork-house">${starRow(Math.round(score))} ${esc(score.toFixed(1))}</span>
      </div>`;
    }).join("");
  }

  /* --- the timeline, newest month first --- */
  const groups = [];
  for (const t of list) {
    const d = corkDate(t);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, label: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }), items: [] };
      groups.push(g);
    }
    g.items.push(t);
  }
  $("historyTimeline").innerHTML = groups.map((g) => `
    <div class="cork-month">
      <h3>${esc(g.label)}</h3>
      <span>${g.items.length} bottle${g.items.length === 1 ? "" : "s"}</span>
    </div>
    ${g.items.map(corkItemHTML).join("")}`).join("");
}

/* Cork-wall interactions (expand a verdict, or put a bottle back on tap). */
$("historyTab").addEventListener("click", async (e) => {
  const year = e.target.closest("[data-hyear]");
  if (year) {
    state.historyYear = year.dataset.hyear;
    renderHistory();
    return;
  }
  const cact = e.target.closest("[data-cact]");
  if (!cact) return;
  const item = e.target.closest(".cork-item");
  if (cact.dataset.cact === "toggle") {
    const panel = item.querySelector(".cork-notes");
    panel.hidden = !panel.hidden;
  } else if (cact.dataset.cact === "reopen") {
    try {
      const { tasting } = await api(`/api/tastings/${item.dataset.tid}`, { method: "PUT", body: { status: "open" } });
      const i = state.tastings.findIndex((t) => t.id === item.dataset.tid);
      if (i !== -1) state.tastings[i] = tasting;
      renderTonight();
      showTab("tonight");
      toast("Back on the Tonight tab.");
    } catch (err) { toast(err.message, true); }
  }
});

/* One delegated handler for everything inside the Tonight tab. */
$("tonightTab").addEventListener("click", async (e) => {
  const comp = e.target.closest(".note-composer");

  const authorChip = e.target.closest(".nc-author-chip");
  if (authorChip && comp) {
    const input = comp.querySelector(".nc-author-input");
    if (authorChip.dataset.a === "__new") {
      comp.dataset.author = "";
      input.hidden = false;
      input.focus();
    } else {
      comp.dataset.author = authorChip.dataset.a;
      input.hidden = true;
    }
    comp.querySelectorAll(".nc-author-chip").forEach((c) => c.classList.toggle("active", c === authorChip));
    return;
  }

  const star = e.target.closest(".nc-star");
  if (star && comp) {
    const n = Number(star.dataset.s);
    comp.dataset.stars = comp.dataset.stars === String(n) ? "0" : String(n);
    const sel = Number(comp.dataset.stars);
    comp.querySelectorAll(".nc-star").forEach((b, i) => (b.textContent = i < sel ? "★" : "☆"));
    return;
  }

  if (e.target.closest(".nc-send") && comp) {
    const input = comp.querySelector(".nc-author-input");
    const author = (comp.dataset.author || input.value).trim();
    const text = comp.querySelector(".nc-text").value.trim();
    const stars = Number(comp.dataset.stars) || null;
    if (!author) { toast("Pick or type your name first.", true); return; }

    // Author identity confirmation:
    // Author names are self-declared (no user accounts or passwords are stored).
    // To prevent silent impersonation across devices, require confirmation if
    // posting under a name that differs from this device's current author,
    // especially if that name has already been used in tasting notes.
    const currentDeviceAuthor = (localStorage.getItem("wf_author") || "").trim();
    const isNewAuthorForDevice = !currentDeviceAuthor || currentDeviceAuthor.toLowerCase() !== author.toLowerCase();
    if (isNewAuthorForDevice) {
      const alreadyUsedInTastings = (state.tastings || []).some((t) =>
        (t.notes || []).some((n) => n.author && n.author.trim().toLowerCase() === author.toLowerCase())
      );
      if (currentDeviceAuthor) {
        if (!confirm(`You previously posted as "${currentDeviceAuthor}" on this device. Post as "${author}" instead?\n\n(Author names are self-declared and not verified accounts.)`)) {
          return;
        }
      } else if (alreadyUsedInTastings) {
        if (!confirm(`"${author}" has already posted reviews in this cellar. Confirm you are ${author} posting from this device?\n\n(Author names are self-declared and not verified accounts.)`)) {
          return;
        }
      }
    }

    try {
      const { tasting } = await api(`/api/tastings/${comp.dataset.tid}/notes`, { method: "POST", body: { author, text, stars } });
      localStorage.setItem("wf_author", author);
      const i = state.tastings.findIndex((t) => t.id === tasting.id);
      if (i !== -1) state.tastings[i] = tasting;
      renderTonight();
      toast("Verdict in 🍷");
    } catch (err) { toast(err.message, true); }
    return;
  }

  const tact = e.target.closest("[data-tact]");
  if (tact && comp) {
    const tid = comp.dataset.tid;
    if (tact.dataset.tact === "finish") {
      try {
        const { tasting } = await api(`/api/tastings/${tid}`, { method: "PUT", body: { status: "done" } });
        const i = state.tastings.findIndex((t) => t.id === tid);
        if (i !== -1) state.tastings[i] = tasting;
        renderTonight();
        toast("Pinned to the Cork Wall 🍾");
      } catch (err) { toast(err.message, true); }
    } else if (tact.dataset.tact === "remove") {
      if (!confirm("Put this bottle back in the fridge? (Removes it from Tonight and restores the count.)")) return;
      try {
        const t = state.tastings.find((x) => x.id === tid);
        await api(`/api/tastings/${tid}`, { method: "DELETE" });
        state.tastings = state.tastings.filter((x) => x.id !== tid);
        const wine = state.wines.find((w) => w.id === t?.wineId);
        if (wine) {
          const { wine: updated } = await api(`/api/wines/${wine.id}`, {
            method: "PUT",
            body: { quantity: (wine.quantity ?? 0) + 1, checkedOut: null },
          });
          Object.assign(wine, updated);
          renderList();
        }
        renderTonight();
        toast("Back in the fridge.");
      } catch (err) { toast(err.message, true); }
    }
    return;
  }

});

/* ---------------- tabs ---------------- */

const TABS = ["cellar", "tonight", "history", "stats"];

function showTab(tab) {
  state.tab = tab;
  for (const name of TABS) {
    $(name + "Tab").hidden = tab !== name;
    $("nav" + name[0].toUpperCase() + name.slice(1)).classList.toggle("active", tab === name);
  }
  if (tab === "stats") renderStats();
  // Both of these show other people's verdicts, so re-fetch on arrival.
  if (tab === "tonight" || tab === "history" || tab === "stats") refreshTastings();
  window.scrollTo(0, 0);
}
for (const name of TABS) {
  $("nav" + name[0].toUpperCase() + name.slice(1)).addEventListener("click", () => showTab(name));
}
$("toHistory").addEventListener("click", () => showTab("history"));

/* ---------------- add / search / scan ---------------- */

function openAddPanel() {
  showTab("cellar");
  const p = $("addPanel");
  p.hidden = false;
  $("searchName").focus();
}
$("navAdd").addEventListener("click", openAddPanel);
$("addToggleTop").addEventListener("click", () => {
  const p = $("addPanel");
  p.hidden = !p.hidden;
  if (!p.hidden) openAddPanel();
});

async function runSearch() {
  const q = $("searchName").value.trim();
  const vintage = $("searchVintage").value.trim();
  if (!q) { $("searchName").focus(); return; }
  const status = $("searchStatus");
  status.hidden = false;
  status.className = "search-status";
  status.innerHTML = `<span class="spin"></span>Searching Vivino…`;
  $("searchResults").innerHTML = "";
  $("searchBtn").disabled = true;
  try {
    const { results } = await api(`/api/vivino/search?q=${encodeURIComponent(q)}&vintage=${encodeURIComponent(vintage)}`);
    state.results = results;
    if (!results.length) {
      status.innerHTML = `No matches on Vivino. You can still <b>add it manually</b>.`;
    } else {
      status.hidden = true;
      renderResults(vintage);
    }
  } catch (err) {
    status.className = "search-status error";
    status.textContent = err.message + " — you can still add the wine manually.";
  } finally {
    $("searchBtn").disabled = false;
  }
}

$("searchBtn").addEventListener("click", runSearch);
for (const id of ["searchName", "searchVintage"]) {
  $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runSearch(); } });
}

/* ---------------- barcode scanning ---------------- */

/** Shrink the photo before upload; fixes EXIF rotation, strips EXIF metadata via canvas re-encoding, keeps barcodes sharp. */
async function downscale(file, max = 2200, quality = 0.9) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    // Always render through canvas so EXIF metadata (GPS, camera make/model, timestamps)
    // is completely stripped before the image leaves the client.
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // JPEG has no alpha; keep transparent PNGs readable
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", quality));
    return blob || file;
  } catch {
    return file; // fall back to the original bytes
  }
}

/** Common rendering for both scan paths (live camera + uploaded photo). */
function renderScanResponse(data, thumbImg = "") {
  const status = $("searchStatus");
  status.hidden = false;
  status.className = "search-status";
  if (data.query) {
    $("searchName").value = data.query;
    if (data.vintage) $("searchVintage").value = data.vintage;
  }
  state.results = data.results || [];
  const via = data.via || "none";
  if (state.results.length) {
    status.innerHTML = `${thumbImg}✓ Barcode <b>${esc(data.barcode)}</b> → ${esc(data.product)} — pick the right match:`;
    renderResults(data.vintage || "");
  } else if (via === "barcode") {
    status.innerHTML = `Barcode <b>${esc(data.barcode)}</b> is “${esc(data.product)}”, but Vivino found no match — tweak the name above and search.`;
  } else if (via === "barcode-miss") {
    status.innerHTML = `Barcode <b>${esc(data.barcode)}</b> isn't in the product databases — type the wine's name and hit <b>Search Vivino</b>.`;
  } else {
    status.innerHTML = `No barcode found — get it sharp and filling the frame, or type the name instead.`;
  }
}

async function runBarcodeSearch(code) {
  const status = $("searchStatus");
  status.hidden = false;
  status.className = "search-status";
  status.innerHTML = `<span class="spin"></span>Barcode ${esc(code)} — looking it up…`;
  $("searchResults").innerHTML = "";
  try {
    renderScanResponse(await api(`/api/barcode-search?code=${encodeURIComponent(code)}`));
  } catch (err) {
    status.className = "search-status error";
    status.textContent = err.message;
  }
}

/* Live viewfinder via the browser's Barcode Detection API.
   Needs HTTPS + a camera; phones without support fall back to a photo. */
let scanStream = null;
let scanLoopId = 0;

function canLiveScan() {
  return !!(window.BarcodeDetector && window.isSecureContext &&
    navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

function stopLiveScan() {
  scanLoopId++;
  $("scanOverlay").hidden = true;
  const v = $("scanVideo");
  try { v.pause(); } catch {}
  v.srcObject = null;
  if (scanStream) {
    for (const t of scanStream.getTracks()) t.stop();
    scanStream = null;
  }
}

async function startLiveScan() {
  let detector;
  try {
    detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
  } catch {
    $("scanFile").click();
    return;
  }
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment" },
      audio: false,
    });
  } catch {
    $("scanFile").click(); // camera denied or unavailable — photo picker instead
    return;
  }
  const overlay = $("scanOverlay");
  const video = $("scanVideo");
  overlay.hidden = false;
  video.srcObject = scanStream;
  await video.play().catch(() => {});
  const myLoop = ++scanLoopId;
  const tick = async () => {
    if (scanLoopId !== myLoop || overlay.hidden) return;
    try {
      const codes = await detector.detect(video);
      const hit = (codes || []).find((c) => /^\d{8,14}$/.test(c.rawValue));
      if (hit) {
        stopLiveScan();
        await runBarcodeSearch(hit.rawValue);
        return;
      }
    } catch {}
    setTimeout(tick, 250);
  };
  tick();
}

$("scanCta").addEventListener("click", () => {
  if (canLiveScan()) startLiveScan();
  else $("scanFile").click();
});
$("scanCancel").addEventListener("click", stopLiveScan);
$("scanUsePhoto").addEventListener("click", () => { stopLiveScan(); $("scanFile").click(); });

$("scanFile").addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = ""; // allow re-picking the same photo
  if (!file) return;
  const status = $("searchStatus");
  const thumb = URL.createObjectURL(file);
  const thumbImg = `<img class="scan-thumb" src="${thumb}" alt="">`;
  status.hidden = false;
  status.className = "search-status";
  status.innerHTML = `${thumbImg}<span class="spin"></span>Reading the barcode…`;
  $("searchResults").innerHTML = "";
  try {
    const blob = await downscale(file);
    const res = await fetch("/api/photo-search", {
      method: "POST",
      headers: { "Content-Type": blob.type || "application/octet-stream" },
      body: blob,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    renderScanResponse(data, thumbImg);
  } catch (err) {
    status.className = "search-status error";
    status.textContent = err.message;
  }
});

function renderResults(requestedVintage) {
  $("searchResults").innerHTML = state.results.map((r, i) => {
    const img = r.image
      ? `<img class="result-thumb" src="${esc(r.image)}" alt="" loading="lazy">`
      : `<div class="result-thumb placeholder">🍾</div>`;
    const sub = [r.region && r.country ? `${r.region}, ${r.country}` : r.region || r.country, r.styleName]
      .filter(Boolean).join(" · ");
    const exact = requestedVintage && r.year === Number(requestedVintage);
    const ratingHtml = r.rating != null
      ? `<span class="badge">${r.rating.toFixed(1)}</span><span class="rating-count">${esc(fmtCount(r.ratingCount))} ratings${r.year ? ` · ${r.year}` : ""}</span>`
      : `<span class="badge na">unrated</span>`;
    return `
    <li><button type="button" class="result-card" data-i="${i}">
      ${img}
      <div class="result-main">
        <div class="result-name">${exact ? "⭐ " : ""}${esc(r.fullName)}</div>
        <div class="result-sub">${esc(sub)}</div>
      </div>
      <div class="result-rating">${ratingHtml}</div>
    </button></li>`;
  }).join("");
}

$("searchResults").addEventListener("click", (e) => {
  const btn = e.target.closest(".result-card");
  if (!btn) return;
  const r = state.results[Number(btn.dataset.i)];
  if (!r) return;
  const typedVintage = $("searchVintage").value.trim();
  openEditor({
    mode: "add",
    seed: {
      name: r.fullName.replace(/\s+\d{4}$/, ""),
      winery: r.winery,
      vintage: r.year ? String(r.year) : typedVintage,
      quantity: 1,
      rating: r.rating,
      ratingCount: r.ratingCount,
      wineRating: r.wineRating,
      wineRatingCount: r.wineRatingCount,
      profile: r.profile,
      region: r.region,
      country: r.country,
      styleName: r.styleName,
      grapes: r.grapes,
      foods: r.foods,
      structure: r.structure,
      flavors: r.flavors,
      image: r.image,
      vivinoUrl: r.vivinoUrl,
      wineTypeId: r.wineTypeId,
      fromVivino: true,
    },
  });
});

$("manualBtn").addEventListener("click", () => {
  openEditor({
    mode: "add",
    seed: {
      name: $("searchName").value.trim(),
      vintage: $("searchVintage").value.trim(),
      quantity: 1,
    },
  });
});

/* ---------------- editor quick-selects ---------------- */

const QTY_PRESETS = ["1", "2", "3"];

function vintagePresets() {
  const y = new Date().getFullYear();
  return [String(y), String(y - 1), String(y - 2), String(y - 3), String(y - 4), "NV"];
}

function knownBuyers() {
  return [...new Set(state.wines.map((w) => w.buyer).filter(Boolean))].slice(0, 8);
}

function qsChips(el, defs, active) {
  el.innerHTML = defs.map((d) =>
    `<button type="button" class="qchip${d.value === active ? " active" : ""}" data-v="${esc(d.value)}">${esc(d.label)}</button>`
  ).join("");
}

/** Rebuild the three quick-select rows to mirror the form's current values. */
function refreshEditorQuick(f) {
  const ed = state.editor || {};

  const q = String(Math.max(0, Math.round(Number(f.quantity.value || 1))));
  const qPreset = QTY_PRESETS.includes(q) && !ed.qtyCustom;
  qsChips($("qtyQuick"),
    [...QTY_PRESETS.map((v) => ({ label: v, value: v })), { label: "More…", value: "__more" }],
    qPreset ? q : "__more");
  f.quantity.hidden = qPreset;

  const vDefs = [...vintagePresets().map((v) => ({ label: v, value: v })), { label: "Other…", value: "__more" }];
  const v = f.vintage.value.trim().toUpperCase();
  const vPreset = vintagePresets().includes(v) && !ed.vintageCustom;
  qsChips($("vintageQuick"), vDefs, vPreset ? v : (v || ed.vintageCustom ? "__more" : ""));
  f.vintage.hidden = vPreset || (!v && !ed.vintageCustom);

  const buyers = knownBuyers();
  const bDefs = [...buyers.map((b) => ({ label: "🛒 " + b, value: b })), { label: "＋ New…", value: "__more" }];
  const b = f.buyer.value.trim();
  const bPreset = buyers.includes(b) && !ed.buyerCustom;
  qsChips($("buyerQuick"), bDefs, bPreset ? b : (b || ed.buyerCustom ? "__more" : ""));
  f.buyer.hidden = bPreset || (!b && !ed.buyerCustom);
}

function quickRowHandler(rowId, inputName, customFlag) {
  $(rowId).addEventListener("click", (e) => {
    const chip = e.target.closest(".qchip");
    if (!chip || !state.editor) return;
    const f = $("editorForm");
    const input = f[inputName];
    if (chip.dataset.v === "__more") {
      state.editor[customFlag] = true;
      if (inputName === "buyer") input.value = "";
      refreshEditorQuick(f);
      input.focus();
      if (input.select) input.select();
    } else {
      state.editor[customFlag] = false;
      input.value = chip.dataset.v;
      refreshEditorQuick(f);
    }
  });
}
quickRowHandler("qtyQuick", "quantity", "qtyCustom");
quickRowHandler("vintageQuick", "vintage", "vintageCustom");
quickRowHandler("buyerQuick", "buyer", "buyerCustom");

/* ---------------- editor ---------------- */

function openEditor(cfg) {
  state.editor = cfg;
  const f = $("editorForm");
  const src = cfg.mode === "edit" ? state.wines.find((w) => w.id === cfg.id) : cfg.seed;
  if (!src) return;
  $("editorTitle").textContent = cfg.mode === "edit" ? "Edit wine" : "Add to fridge";
  f.name.value = src.name || "";
  f.winery.value = src.winery || "";
  f.vintage.value = src.vintage || "";
  f.quantity.value = src.quantity ?? 1;
  f.color.value = src.color || "";
  f.rating.value = src.rating != null ? src.rating : "";
  f.ratingCount.value = src.ratingCount != null ? src.ratingCount : "";
  if (src.wineRating != null && src.rating == null) {
    f.rating.placeholder = `${src.wineRating} (Vivino)`;
  } else {
    f.rating.placeholder = "–";
  }
  if (src.wineRatingCount != null && src.ratingCount == null) {
    f.ratingCount.placeholder = `${src.wineRatingCount} (Vivino)`;
  } else {
    f.ratingCount.placeholder = "–";
  }
  f.profile.value = src.profile || "";
  f.buyer.value = src.buyer || "";
  f.checkedIn.value = src.checkedIn || (cfg.mode === "add" ? todayStr() : "");
  f.checkedOut.value = src.checkedOut || "";
  f.keep.checked = !!src.keep;
  f.comments.value = src.comments || "";
  $("profileHint").textContent = src.fromVivino && src.profile ? "— suggested from Vivino reviews, edit freely" : "";
  const errEl = $("editorErr");
  if (errEl) { errEl.hidden = true; errEl.textContent = ""; }
  const head = $("editorHead");
  head.innerHTML = "";
  if (cfg.mode === "add" && src.fromVivino) {
    head.innerHTML = `
      ${src.image ? `<img src="${esc(src.image)}" alt="">` : ""}
      <div class="eh-text">Matched on Vivino${src.rating != null ? ` — community rating <b>${esc(src.rating.toFixed(1))}★</b>` : ""}${src.region ? ` · ${esc(src.region)}` : ""}</div>`;
  }
  cfg.qtyCustom = !QTY_PRESETS.includes(String(src.quantity ?? 1));
  const vv = String(src.vintage || "").toUpperCase();
  cfg.vintageCustom = !!vv && !vintagePresets().includes(vv);
  cfg.buyerCustom = !!src.buyer && !knownBuyers().includes(src.buyer);
  refreshEditorQuick(f);
  $("editorOverlay").hidden = false;
  if (cfg.mode === "add" && !f.name.value) setTimeout(() => f.name.focus(), 50);
}

function closeEditor() {
  $("editorOverlay").hidden = true;
  state.editor = null;
  const errEl = $("editorErr");
  if (errEl) { errEl.hidden = true; errEl.textContent = ""; }
}

$("editorCancel").addEventListener("click", closeEditor);
$("editorOverlay").addEventListener("click", (e) => { if (e.target === $("editorOverlay")) closeEditor(); });

$("editorForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const cfg = state.editor;
  if (!cfg) return;
  const errEl = $("editorErr");
  if (errEl) { errEl.hidden = true; errEl.textContent = ""; }
  const payload = {
    name: f.name.value.trim(),
    winery: f.winery.value.trim() || null,
    vintage: f.vintage.value.trim().toUpperCase() || null,
    quantity: Number(f.quantity.value || 1),
    color: f.color.value || null,
    rating: f.rating.value === "" ? null : Number(f.rating.value),
    ratingCount: f.ratingCount.value === "" ? null : Number(f.ratingCount.value),
    profile: f.profile.value.trim() || null,
    buyer: f.buyer.value.trim() || null,
    checkedIn: f.checkedIn.value || null,
    checkedOut: f.checkedOut.value || null,
    keep: f.keep.checked,
    comments: f.comments.value.trim() || null,
  };
  if (cfg.mode === "add" && cfg.seed) {
    const s = cfg.seed;
    Object.assign(payload, {
      wineRating: s.wineRating ?? null,
      wineRatingCount: s.wineRatingCount ?? null,
      region: s.region ?? null,
      country: s.country ?? null,
      styleName: s.styleName ?? null,
      grapes: s.grapes ?? [],
      foods: s.foods ?? [],
      structure: s.structure ?? null,
      flavors: s.flavors ?? [],
      image: s.image ?? null,
      vivinoUrl: s.vivinoUrl ?? null,
      wineTypeId: s.wineTypeId ?? null,
    });
  }
  try {
    if (cfg.mode === "edit") {
      const { wine } = await api(`/api/wines/${cfg.id}`, { method: "PUT", body: payload });
      const i = state.wines.findIndex((w) => w.id === cfg.id);
      if (i !== -1) state.wines[i] = wine;
      toast("Saved.");
    } else {
      const { wine } = await api("/api/wines", { method: "POST", body: payload });
      state.wines.unshift(wine);
      $("addPanel").hidden = true;
      $("searchResults").innerHTML = "";
      $("searchStatus").hidden = true;
      $("searchName").value = "";
      $("searchVintage").value = "";
      toast(`Added ${wine.name}${wine.vintage ? " " + wine.vintage : ""} 🍷`);
    }
    closeEditor();
    renderList();
  } catch (err) {
    if (errEl) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    }
    toast(err.message, true);
  }
});

/* ---------------- filter & sort ---------------- */

$("filterInput").addEventListener("input", (e) => { state.filter = e.target.value; renderList(); });
$("sortSelect").addEventListener("change", (e) => { state.sort = e.target.value; renderList(); });

/* ---------------- stats ---------------- */

const TILE_ICONS = {
  wine: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h8l-1 7a3 3 0 0 1-6 0L8 3Z"/><path d="M12 13v6"/><path d="M8.5 21h7"/></svg>`,
  bottle: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="9" width="12" height="12" rx="2"/><path d="M10 9V4h4v5"/></svg>`,
  star: `<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="m12 3 2.7 5.9 6.3.6-4.7 4.3 1.3 6.2L12 17.8 6.1 20l1.3-6.2L2.7 9.5l6.3-.6L12 3Z"/></svg>`,
  globe: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg>`,
};

function renderStatsBuyerChips() {
  const buyers = [...new Set(state.wines.map((w) => w.buyer).filter(Boolean))];
  $("statsBuyerRow").hidden = buyers.length === 0;
  if (state.statsBuyer && !buyers.includes(state.statsBuyer)) state.statsBuyer = "";
  const chips = [{ label: "Everyone", key: "" }, ...buyers.map((b) => ({ label: "🛒 " + b, key: b }))];
  $("statsBuyerChips").innerHTML = chips.map((c) =>
    `<button class="buyer-chip${state.statsBuyer === c.key ? " active" : ""}" data-buyer="${esc(c.key)}">${esc(c.label)}</button>`
  ).join("");
}

$("statsBuyerChips").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-buyer]");
  if (!btn) return;
  state.statsBuyer = btn.dataset.buyer;
  renderStats();
});

/* Who bought what the table has already drunk. Tastings snapshot the buyer;
   older ones fall back to looking the wine up by id. */
function tastingBuyer(t) {
  if (t.buyer) return t.buyer;
  const w = state.wines.find((x) => x.id === t.wineId);
  return (w && w.buyer) || "";
}

function renderDrunkByBuyer() {
  const el = $("drunkByBuyer");
  const all = state.tastings.slice().sort((a, b) => corkDate(b) - corkDate(a));
  const groups = new Map();
  for (const t of all) {
    const who = tastingBuyer(t) || "Unassigned";
    if (state.statsBuyer && who !== state.statsBuyer) continue;
    if (!groups.has(who)) groups.set(who, []);
    groups.get(who).push(t);
  }
  if (!groups.size) {
    const msg = state.statsBuyer
      ? `${esc(state.statsBuyer)} hasn’t had a bottle opened yet.`
      : "Nothing drunk yet — open a bottle from the Cellar and it’ll be tallied here.";
    el.innerHTML = `<div class="pair-empty">${msg}</div>`;
    return;
  }
  const left = (who) => state.wines
    .filter((w) => (w.buyer || "Unassigned") === who)
    .reduce((n, w) => n + (w.quantity ?? 1), 0);
  const people = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const max = people[0][1].length;
  const rowHTML = (t) => {
    const avg = houseVerdict(t);
    const c = COLOR_META[wineColor(t)];
    const day = fmtWhen(t.finishedAt || t.openedAt).split(" · ")[0];
    const sub = [t.vintage, day, t.status === "open" ? "pouring now" : ""].filter(Boolean).map((x) => esc(String(x))).join(" · ");
    return `<div class="drunk-row">
      <span class="pair-dot" style="background:${c.hex}"></span>
      <div class="pair-main"><b>${esc(t.name)}</b><small>${sub}</small></div>
      ${avg ? `<span class="cork-house">${esc(avg.toFixed(1))}★</span>` : ""}
    </div>`;
  };
  el.innerHTML = people.map(([who, list]) => `
    <div class="drunk-person">
      <div class="drunk-head"><b>🛒 ${esc(who)}</b><span>${list.length} drunk · ${left(who)} left</span></div>
      <div class="r-track"><div class="r-fill" style="width:${Math.round((list.length / max) * 100)}%"></div></div>
      <div class="drunk-list">${list.map(rowHTML).join("")}</div>
    </div>`).join("");
}

function renderStats() {
  renderStatsBuyerChips();
  const ws = state.statsBuyer ? state.wines.filter((w) => w.buyer === state.statsBuyer) : state.wines;
  const totalBottles = ws.reduce((n, w) => n + (w.quantity ?? 1), 0);
  const rated = ws.filter((w) => (w.rating ?? w.wineRating) != null);
  const avg = rated.length ? rated.reduce((s, w) => s + (w.rating ?? w.wineRating), 0) / rated.length : null;
  const countries = new Set(ws.map((w) => w.country).filter(Boolean));

  $("statTiles").innerHTML = `
    <div class="stat-tile"><div class="stat-icon" style="background:#fdeef0;color:#a12c43">${TILE_ICONS.wine}</div><div class="stat-value">${ws.length}</div><div class="stat-label">wines tracked</div></div>
    <div class="stat-tile"><div class="stat-icon" style="background:#fbf3e2;color:#a06f18">${TILE_ICONS.bottle}</div><div class="stat-value">${totalBottles}</div><div class="stat-label">bottles in the fridge</div></div>
    <div class="stat-tile hero"><div class="stat-icon" style="background:rgba(255,255,255,.18);color:#fff">${TILE_ICONS.star}</div><div class="stat-value">${avg ? avg.toFixed(1) : "—"}</div><div class="stat-label">average rating</div></div>
    <div class="stat-tile"><div class="stat-icon" style="background:#eef5ee;color:#4e8256">${TILE_ICONS.globe}</div><div class="stat-value">${countries.size}</div><div class="stat-label">countries</div></div>`;

  renderDrunkByBuyer();
  renderPairings(ws);
  renderInvChart(ws, state.tastings);
  renderDonut(ws);
  renderRegions(ws);
  renderRatingBars(rated);
  renderRack(ws);
  drawWorldMap(ws);
}

/* ---------------- food pairing picks ---------------- */

const PAIRINGS = [
  { key: "redmeat", label: "🥩 Red meat", rx: /beef|lamb|veal|game|venison|cured/i, fallback: (c) => c === "red" },
  { key: "whitemeat", label: "🍗 White meat", rx: /poultry|pork|chicken/i, fallback: (c) => c === "white" || c === "rose" },
  { key: "seafood", label: "🐟 Seafood", rx: /fish|shellfish|seafood/i, fallback: (c) => c === "white" || c === "sparkling" },
  { key: "cheese", label: "🧀 Cheese board", rx: /cheese/i, fallback: (c) => c === "red" },
  { key: "pasta", label: "🍝 Pasta night", rx: /pasta|pizza|risotto/i, fallback: (c) => c === "red" },
  { key: "poolside", label: "🏖️ Poolside", rx: /aperitif/i,
    rule: (w, c) => c === "sparkling" || c === "rose" || (c === "white" && (!w.structure || (w.structure.intensity ?? 3) <= 3.2)) },
  { key: "spicy", label: "🌶️ Spicy food", rx: /spicy/i,
    rule: (w, c) => (c === "white" || c === "rose") && (w.structure?.sweetness ?? 0) >= 2.2 },
  { key: "dessert", label: "🍰 Dessert", rx: /dessert/i, rule: (w) => (w.structure?.sweetness ?? 0) >= 3.4 },
  { key: "veggie", label: "🌱 Veggie table", rx: /vegetarian|vegetable|mushroom/i, fallback: (c) => c === "rose" },
];

/** Drinkable bottles only (some left, not flagged keep), best matches first. */
function pairingPicks(ws, cat) {
  const scored = [];
  for (const w of ws) {
    if ((w.quantity ?? 1) === 0 || w.keep) continue;
    const c = wineColor(w);
    const foods = (w.foods || []).join(" ");
    let score = 0, why = "";
    if (foods && cat.rx.test(foods)) { score = 3; why = "Vivino pairing"; }
    else if (cat.rule && cat.rule(w, c)) { score = 2; why = "style match"; }
    else if (!foods && cat.fallback && cat.fallback(c)) { score = 1; why = "colour guess"; }
    if (score) scored.push({ w, score, why });
  }
  scored.sort((a, b) =>
    b.score - a.score ||
    ((b.w.rating ?? b.w.wineRating ?? 0) - (a.w.rating ?? a.w.wineRating ?? 0)));
  return scored.slice(0, 3);
}

function renderPairings(ws) {
  $("pairChips").innerHTML = PAIRINGS.map((p) =>
    `<button class="qchip${state.pairing === p.key ? " active" : ""}" data-pair="${p.key}">${p.label}</button>`
  ).join("");
  const cat = PAIRINGS.find((p) => p.key === state.pairing) || PAIRINGS[0];
  const picks = pairingPicks(ws, cat);
  if (!picks.length) {
    $("pairList").innerHTML = `<div class="pair-empty">Nothing ideal in the fridge for this — a fine excuse to go shopping 🛒</div>`;
    return;
  }
  $("pairList").innerHTML = picks.map(({ w, why }) => {
    const cm = COLOR_META[wineColor(w)];
    const r = w.rating ?? w.wineRating;
    return `<div class="pair-item">
      <span class="pair-dot" style="background:${cm.hex}"></span>
      <div class="pair-main">
        <b>${esc(w.name)}</b>
        <small>${[w.vintage, w.region, why].filter(Boolean).map((x) => esc(String(x))).join(" · ")}</small>
      </div>
      ${r != null ? `<span class="badge">${esc(r.toFixed(1))}</span>` : ""}
      <span class="pair-qty">×${w.quantity ?? 1}</span>
    </div>`;
  }).join("");
}

$("pairChips").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-pair]");
  if (!btn) return;
  state.pairing = btn.dataset.pair;
  renderStats();
});

/* Cumulative bottles by check-in month (current holdings). */
/*
 * A real inventory timeline. Bottles arrive when a wine is checked in and
 * leave when one is opened (each tasting == one bottle), so the line can
 * actually fall. Because a wine's stored quantity is what's left *now*, the
 * arrival amount is quantity + bottles already opened from it — which makes
 * the series land exactly on the current bottle count.
 */
const DAY_MS = 86400000;

function inventoryEvents(ws, tastings) {
  const ids = new Set(ws.map((w) => w.id));
  const openedPerWine = {};
  const events = [];
  for (const t of tastings || []) {
    // Ignore tastings whose wine isn't in this view, so arrivals and
    // departures stay balanced (buyer filter, or a since-deleted wine).
    if (!ids.has(t.wineId)) continue;
    const at = new Date(t.openedAt);
    if (isNaN(at)) continue;
    openedPerWine[t.wineId] = (openedPerWine[t.wineId] || 0) + 1;
    events.push({ at, delta: -1 });
  }
  for (const w of ws) {
    const arrived = (w.quantity ?? 1) + (openedPerWine[w.id] || 0);
    if (arrived <= 0) continue;
    const at = new Date(w.checkedIn || w.addedAt || Date.now());
    events.push({ at: isNaN(at) ? new Date() : at, delta: arrived });
  }
  events.sort((a, b) => a.at - b.at);
  return events;
}

function renderInvChart(ws, tastings) {
  const events = inventoryEvents(ws, tastings);
  const now = Date.now();
  const POINTS = 10;
  // Fit the window to the cellar's own history instead of a fixed 8 months,
  // so a three-week-old fridge doesn't render as six empty buckets.
  const firstAt = events.length ? events[0].at.getTime() : now - 7 * DAY_MS;
  const span = Math.max(now - firstAt, DAY_MS);
  const step = span / (POINTS - 2); // keep one slot before the first arrival
  const stamps = Array.from({ length: POINTS }, (_, i) => firstAt - step + i * step);

  let cursor = 0, running = 0;
  const series = stamps.map((ts) => {
    while (cursor < events.length && events[cursor].at.getTime() <= ts) running += events[cursor++].delta;
    return { ts, v: Math.max(0, running) };
  });

  const spanDays = span / DAY_MS;
  const dateOpts = spanDays <= 120 ? { day: "numeric", month: "short" } : { month: "short" };
  const label = (ts) => new Date(ts).toLocaleDateString(undefined, dateOpts);

  const opened = events.reduce((n, e) => n + (e.delta < 0 ? 1 : 0), 0);
  const last = series[series.length - 1].v;
  $("invTrend").textContent = opened
    ? `${last} left · ${opened} opened`
    : `${last} in the fridge`;

  const W = 366, H = 110, pad = 6;
  const max = Math.max(1, ...series.map((s) => s.v));
  const x = (i) => pad + (i * (W - 2 * pad)) / (series.length - 1);
  const y = (v) => H - 22 - (v / max) * (H - 38) + 6;
  const line = series.map((s, i) => `${x(i)},${y(s.v)}`).join(" ");
  const area = `${x(0)},${H - 16} ${line} ${x(series.length - 1)},${H - 16}`;
  $("invChart").innerHTML = `
  <svg viewBox="0 0 ${W} ${H}">
    <defs><linearGradient id="invg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#a12c43" stop-opacity=".28"/><stop offset="100%" stop-color="#a12c43" stop-opacity="0"/>
    </linearGradient></defs>
    <polygon points="${area}" fill="url(#invg)"/>
    <polyline points="${line}" fill="none" stroke="#a12c43" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    ${series.map((s, i) => `<circle cx="${x(i)}" cy="${y(s.v)}" r="${i === series.length - 1 ? 4 : 2.5}" fill="#a12c43" ${i === series.length - 1 ? 'stroke="#fff" stroke-width="2"' : ""}/>`).join("")}
    ${series.map((s, i) => (i % 3 === 0 || i === series.length - 1)
      ? `<text x="${x(i)}" y="${H - 3}" font-size="8.5" fill="#b3a6ab" text-anchor="middle" font-weight="600">${esc(label(s.ts))}</text>`
      : "").join("")}
  </svg>`;
}

function renderDonut(ws) {
  const agg = {};
  for (const w of ws) { const c = wineColor(w); agg[c] = (agg[c] || 0) + (w.quantity ?? 1); }
  const data = Object.keys(COLOR_META).map((k) => ({ ...COLOR_META[k], value: agg[k] || 0 })).filter((d) => d.value > 0);
  const size = 120, c = size / 2, r = size * 0.35, sw = size * 0.15;
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const circ = 2 * Math.PI * r;
  let acc = 0;
  const segs = data.map((d) => {
    const len = (circ * d.value) / total;
    const s = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${d.hex}" stroke-width="${sw}" stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-acc}" transform="rotate(-90 ${c} ${c})"/>`;
    acc += len;
    return s;
  }).join("");
  $("colorDonut").innerHTML = `
  <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="#f1e8df" stroke-width="${sw}"/>${segs}
    <text x="${c}" y="${c - 2}" font-size="${size * 0.22}" font-weight="800" fill="#2b2126" text-anchor="middle" font-family="Bricolage Grotesque">${total}</text>
    <text x="${c}" y="${c + 15}" font-size="${size * 0.1}" fill="#8c7f85" text-anchor="middle" font-weight="600">bottles</text>
  </svg>`;
  $("colorLegend").innerHTML = data.map((d) =>
    `<div class="legend-item"><span class="dot" style="background:${d.hex}"></span><span class="lbl">${d.label}</span><span class="val">${d.value}</span></div>`
  ).join("");
}

function renderRegions(ws) {
  const agg = {};
  for (const w of ws) {
    const key = w.region || "Unknown";
    if (!agg[key]) agg[key] = { label: (w.country ? flag(w.country) + " " : "") + key, value: 0 };
    agg[key].value += w.quantity ?? 1;
  }
  const rows = Object.values(agg).sort((a, b) => b.value - a.value).slice(0, 5);
  const max = Math.max(1, ...rows.map((r) => r.value));
  $("regionRows").innerHTML = rows.map((r) => `
    <div class="region-row">
      <div class="r-head"><b>${esc(r.label)}</b><span>${r.value}</span></div>
      <div class="r-track"><div class="r-fill" style="width:${Math.round((r.value / max) * 100)}%"></div></div>
    </div>`).join("");
}

function renderRatingBars(rated) {
  const buckets = [
    { label: "<4.0", min: 0, max: 3.99, c1: "#e0b93c", c2: "#c69a20" },
    { label: "4.0–4.2", min: 4.0, max: 4.29, c1: "#e08aa0", c2: "#c96b84" },
    { label: "4.3–4.4", min: 4.3, max: 4.49, c1: "#c85a6e", c2: "#a83e52" },
    { label: "4.5+", min: 4.5, max: 9, c1: "#a12c43", c2: "#7d1f34" },
  ];
  for (const b of buckets) b.count = rated.filter((w) => { const r = w.rating ?? w.wineRating; return r >= b.min && r <= b.max; }).length;
  const max = Math.max(1, ...buckets.map((b) => b.count));
  $("ratingBars").innerHTML = buckets.map((b) => `
    <div class="rating-bar"><b>${b.count}</b>
      <div class="bar" style="height:${20 + (b.count / max) * 80}%;background:linear-gradient(180deg,${b.c1},${b.c2})"></div>
      <small>${b.label}</small>
    </div>`).join("");
}

function renderRack(ws) {
  const bottles = [];
  for (const w of ws) {
    const cm = COLOR_META[wineColor(w)];
    for (let i = 0; i < (w.quantity ?? 1); i++) bottles.push({ hex: cm.hex, name: w.name });
  }
  $("rackCount").textContent = `${bottles.length} bottle${bottles.length === 1 ? "" : "s"} chilling`;
  const per = Math.ceil(bottles.length / 3) || 1;
  $("rackShelves").innerHTML = [0, 1, 2].map((i) => `
    <div class="rack-shelf">${bottles.slice(i * per, (i + 1) * per).map((b) =>
      `<div class="rack-bottle" title="${esc(b.name)}" style="background:linear-gradient(180deg,${b.hex},${b.hex}cc)"></div>`).join("")}
    </div>`).join("");
}

/* ---------------- world heat map (d3 + world-atlas) ---------------- */

const MAP_ALIASES = { "United States": "United States of America", USA: "United States of America", UK: "United Kingdom" };
let mapTopoPromise = null;

async function drawWorldMap(ws) {
  const counts = {};
  for (const w of ws) if (w.country) counts[w.country] = (counts[w.country] || 0) + (w.quantity ?? 1);
  const card = $("mapCard");
  if (!Object.keys(counts).length || !window.d3 || !window.topojson) { card.hidden = true; return; }
  if (!mapTopoPromise) {
    mapTopoPromise = fetch("/vendor/countries-110m.json")
      .then((r) => {
        if (!r.ok) throw new Error("Local map file failed");
        return r.json();
      })
      .catch(() => { mapTopoPromise = null; return null; });
  }
  const topo = await mapTopoPromise;
  if (!topo) { card.hidden = true; return; } // offline — quietly skip the map
  card.hidden = false;

  const norm = {};
  for (const k in counts) norm[MAP_ALIASES[k] || k] = counts[k];
  const feats = topojson.feature(topo, topo.objects.countries);
  feats.features = feats.features.filter((f) => f.properties.name !== "Antarctica");
  const W = 740, H = 360;
  const proj = d3.geoNaturalEarth1().fitSize([W, H], feats);
  const path = d3.geoPath(proj);
  const max = Math.max(1, ...Object.values(norm));
  const color = d3.interpolateRgb("#f0cdd4", "#8d2038");
  $("worldMap").innerHTML = `<svg viewBox="0 0 ${W} ${H}">${feats.features.map((f) => {
    const v = norm[f.properties.name];
    const fill = v ? color(0.2 + (0.8 * v) / max) : "#efe3d7";
    const t = v ? `<title>${esc(f.properties.name)}: ${v} bottle${v === 1 ? "" : "s"}</title>` : "";
    return `<path d="${path(f)}" fill="${fill}" stroke="#ffffff" stroke-width="0.6">${t}</path>`;
  }).join("")}</svg>`;

  $("mapLegend").innerHTML = Object.entries(counts).sort((a, b) => b[1] - a[1])
    .map(([c, v]) => `<span>${flag(c)} ${esc(c)} <b>${v}</b></span>`).join("");
}

/* ---------------- footer: share links & backup ---------------- */

async function showPhoneHint() {
  try {
    const info = await api("/api/info");
    const bits = [];
    const lan = (info.addresses || []).find((a) => /^(192\.168\.|10\.)/.test(a.address));
    if (lan) bits.push(`📱 Home Wi-Fi: <code>http://${esc(lan.address)}:${esc(info.port)}</code>`);
    bits.push(`<a href="/api/export" download class="linkish">📦 Backup & Export Cellar (JSON)</a>`);
    if (bits.length) {
      $("phoneHint").hidden = false;
      $("phoneHint").innerHTML = bits.join("<br>");
    }
  } catch {}
}

/* ---------------- init ---------------- */

(async function init() {
  try {
    const { wines } = await api("/api/wines");
    state.wines = wines;
  } catch (err) {
    toast("Could not load your wine list: " + err.message, true);
  }
  renderList();
  refreshTastings();
  showPhoneHint();
})();
