<div align="center">

<img src="docs/images/hero-mockup.png" alt="Wine Fridge — Self-hosted cellar tracker, tasting notes, and analytics" width="100%" />

<br />

# 🍷 Wine Fridge

**Know every bottle in your fridge — before you pull the cork.**

A lightweight, self-hosted wine cellar tracker built for real dinner tables. Scan a barcode to pull Vivino ratings and taste radars in seconds, open bottles together on **Tonight**, archive your favorites on **The Cork Wall**, and explore your cellar with interactive maps and food-pairing picks.

**Self-Hosted** · **Docker Hardened** · **Mobile-First** · **Plain JSON Storage** · **Zero Telemetry**

[Visual Tour](#-visual-tour) · [Key Features](#-key-features) · [Quick Start](#-quick-start) · [Privacy & Security](#-network-access--security) · [Project Files](#-files)

</div>

---

## ✨ Visual Tour

<table>
  <tr>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/images/mockup-cellar.png" alt="Smart Cellar — Ratings, taste radars, and keeper alerts" width="100%" />
      <br />
      <strong>Smart Cellar</strong><br />
      <sub>Vivino ratings, body/acid/tannin radars, buyer chips, and <em>Do not drink</em> keeper alerts.</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/images/mockup-tonight.png" alt="Tonight — Open bottles and collect group tasting verdicts" width="100%" />
      <br />
      <strong>Tonight</strong><br />
      <sub>Pop a bottle open and let everyone at the table drop star ratings and tasting notes from their phone.</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/images/mockup-cork-wall.png" alt="The Cork Wall — Drinking history and restock leaderboard" width="100%" />
      <br />
      <strong>The Cork Wall</strong><br />
      <sub>Every finished bottle archived by month, with house averages and a 4+ star restock leaderboard.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/mockup-stats.png" alt="Cellar Analytics — Colour breakdown, world heat map, and food pairings" width="100%" />
</p>

---

## 🎯 Key Features

### 🍾 Effortless Cellar Tracking
- **Barcode scanning & Vivino lookup** — point your phone at the back-label barcode (or type the name/vintage) to auto-fill ratings, region, grapes, food pairings, flavor tags, and a 4-axis taste radar (`Body`, `Acid`, `Tannin`, `Sweet`). Works offline too via manual entry.
- **Tap-to-pick editing** — quick chips for bottle counts (`+` / `−`), vintages, colour overrides (`Red`, `White`, `Rosé`, `Sparkling`), and who bought the bottle.
- **Keeper protection** — flag special bottles with **🚫 Do not drink — keep** so they display a clear warning banner and stay excluded from pairing recommendations.
- **Instant filtering & sorting** — search across names, regions, grapes, and comments; filter by buyer or **Can drink vs. Do not drink**.

### 🥂 Tonight & The Cork Wall
- **Open together** — tap **🍾 Open** on any wine card to decrement stock and move the bottle to **Tonight**, where friends pick their name chip, rate 1–5 stars, and add tasting notes.
- **Archive what you loved** — tap **Finish → Cork Wall** when the bottle is empty (or `↩︎` if opened by mistake).
- **Know what to restock** — **⭐ Worth buying again** surfaces every bottle your table rated 4+ stars, alongside headline totals, your house average, most-poured colour, and per-person drinking history.

### 📊 Cellar Analytics & Food-Pairing Picker
- **"What to open tonight"** — pick what's on the menu (*red meat, white meat, seafood, cheese, pasta, poolside, spicy food, dessert, or veggie*) and get up to three ready-to-drink recommendations from bottles actually in your fridge.
- **Visual breakdown** — interactive D3 world heat map, by-the-glass colour donut, inventory-over-time trend, top regions, rating distribution, and visual wine rack — all filterable by buyer.

---

## 🚀 Quick Start

### Option 1: Docker Compose (Recommended)

The container runs hardened out of the box with a read-only root filesystem (except `./data`), non-root user, dropped Linux capabilities, and 1 GB RAM / 1.5 CPU limits.

```bash
docker compose up -d
```

Then open **`http://localhost:8177`** in your browser.

| Command | What it does |
| --- | --- |
| `docker compose up -d` | Start (or restart) the app container |
| `docker compose down` | Stop and remove the container |
| `docker compose up -d --build` | Rebuild after code changes |
| `docker compose logs --tail 50` | Inspect server logs |

> **Windows shortcut scripts:** `Start Wine Fridge.cmd`, `Run in background.cmd`, and `Stop Wine Fridge.cmd` wrap Docker Compose directly.

### Option 2: Run directly with Node.js

Requires **Node.js 20+**:

```bash
npm install
npm start
```

Set `PORT` to change the port (default `8177`) or `DATA_DIR` to store JSON files elsewhere.

### Use from your phone on home Wi-Fi

1. In `docker-compose.yml`, change `"127.0.0.1:8177:8177"` to `"8177:8177"` and run `docker compose up -d`.
2. Open `http://<your-lan-ip>:8177` (printed in the startup logs and footer) on your phone.
3. Optional: tap **"Add to Home Screen"** to install it like a native app.

---

## 📷 How Barcode Scanning Works

- On browsers with the **Barcode Detection API** over HTTPS, a **live viewfinder** opens and identifies the barcode automatically.
- Everywhere else (iOS Safari, HTTP on home Wi-Fi), the camera takes a photo and the server decodes the barcode in memory with `zxing-wasm`.
- EAN/UPC digits are resolved via Open Food Facts and UPCitemdb, then matched on Vivino.

---

## 🔒 Network Access & Security

By default, Wine Fridge is **local-network only**:

- `docker-compose.yml` binds `127.0.0.1:8177:8177` (loopback only).
- The server only accepts direct connections from localhost or private RFC 1918 LAN addresses (`192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`) with **no reverse-proxy forwarding headers** (`X-Forwarded-*`, `Forwarded`, `Via`). Proxied requests return HTTP `403` by default.
- **Remote access:** To share your cellar over the internet, place it behind your own VPN or authenticated reverse proxy and configure access control for your deployment.
- **CSRF & input validation:** Mutating API requests enforce same-origin checks, JSON content types, and strict server-side validation on wine fields and tasting notes.

---

## 🗄️ Data Ownership, Backups & Privacy

### Plain JSON storage
All cellar state lives in two human-readable files inside `data/` (gitignored):
- `data/wines.json` — your cellar inventory
- `data/tastings.json` — open bottles & Cork Wall history (snapshots wine details so history survives edits or deletions)

### Export, Restore & Rolling Backups
- **One-click export:** Click **📦 Backup & Export Cellar (JSON)** in the footer (or `GET /api/export`) to download `{ version: 1, exportedAt, wines, tastings }`.
- **Restore:** Place `{ "wines": [...] }` in `data/wines.json` and `{ "tastings": [...] }` in `data/tastings.json`, then restart (`docker compose restart`).
- **Automated daily snapshots:** Written automatically to `data/backups/` (last 14 days retained).

### Photo Privacy & External Requests
- **Client-side EXIF stripping:** Uploaded barcode photos are re-encoded onto an HTML `<canvas>` in the browser before upload, stripping GPS coordinates, camera metadata, and timestamps.
- **In-memory only:** Barcode photos are decoded directly in memory (`Buffer`) via `zxing-wasm` and immediately discarded — never written to disk or logged.
- **Zero telemetry:** No trackers, analytics, or user accounts.

<details>
<summary><strong>Third-Party Requests Audit</strong></summary>

| Service | Initiator | Timing | Data Sent | Privacy & Fallback |
| --- | --- | --- | --- | --- |
| **D3.js & TopoJSON** | Browser | Page load | *None (Self-hosted)* | Served locally from `/vendor/`. Zero external requests. |
| **World Map Atlas** | Browser | Page load | *None (Self-hosted)* | Served locally from `/vendor/countries-110m.json`. Hides map gracefully if offline. |
| **Google Fonts** | Browser | Page load | Client IP, User-Agent | `Referrer-Policy: no-referrer`. Falls back cleanly to system UI fonts. |
| **Vivino Thumbnails** | Browser | On display | Client IP, User-Agent, image path | Referrer stripped. Falls back to coloured bottle icons when offline. |
| **Vivino Search** | Server | On search | Server IP, query, vintage | Client IP and user identities are never forwarded. |
| **Barcode Lookup** (`openfoodfacts.org`, `upcitemdb.com`) | Server | On scan | Server IP, EAN/UPC digits | Client IP and photos are never forwarded. |

</details>

<details>
<summary><strong>Data Model Details (Dual Ratings, Colours, Validation & Author Identity)</strong></summary>

- **Dual Ratings:** `rating` / `ratingCount` store your manual cellar score (0.0–5.0), while `wineRating` / `wineRatingCount` store Vivino's aggregate community rating. Display, sorting, and stats prefer your manual rating and fall back to Vivino's when unset.
- **Colour Detection:** Choose `Red`, `White`, `Rosé`, or `Sparkling` explicitly, or leave on *Auto-detect* to infer from Vivino metadata, grape varieties, and style keywords.
- **Server Validation:** Enforces required `name` (≤ 300 chars), integer `quantity` (0–999), valid ratings (0.0–5.0), plausible `vintage` (1800–2100 or `NV`), valid `color`, and tasting note bounds (author ≤ 60 chars, text ≤ 2000 chars, stars 1–5).
- **Author Identity:** Tasting note author names are self-declared (no accounts or passwords). The device remembers your last name in `localStorage` (`wf_author`) and asks for confirmation before posting under a different or previously used name.

</details>

---

## 📁 Files

| File | Purpose |
| --- | --- |
| `server.js` | Zero-framework Node.js server: static files, cellar/tasting API, Vivino proxy, barcode decoding |
| `public/` | Mobile-first web app (vanilla HTML, CSS, JS, and self-hosted D3/TopoJSON vendor assets) |
| `docs/images/` | Marketing mockups and UI screenshots for this README |
| `Dockerfile` / `docker-compose.yml` | Hardened container definition |
| `data/` | Runtime JSON data & rolling daily backups *(gitignored)* |
| `*.cmd`, `*.vbs` | Windows Docker Compose helper scripts |

Runtime npm dependency: `zxing-wasm` (barcode decoding), bundled into the Docker image at build time.
