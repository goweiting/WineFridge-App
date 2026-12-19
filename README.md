# 🍷 Wine Fridge

A lightweight self-hosted web app that tracks the wines in your fridge. It runs
locally (or in a Docker container) and works from your computer or phone on your
home Wi-Fi.

For every wine it stores:

1. **Name & vintage**
2. **Vivino community rating** (pulled live from the web when you add the wine)
3. **Taste profile** — auto-suggested from Vivino's aggregated community reviews
   (body, sweetness, tannin, acidity + the flavors reviewers mention most, and
   food pairings). Fully editable.
4. **Who bought it**
5. **Checked-in date** (defaults to the day you add it)
6. **Checked-out date** — set automatically when the bottle counter hits zero,
   cleared if you bring one back; editable by hand too
7. **Comments** — plus a **"🚫 Do not drink — keep"** flag that shows a loud
   warning banner on the card, for bottles that are meant to be kept

Plus a bottle counter (+ / −), filtering (text match, by buyer, and
**🍷 Can drink vs 🚫 Do not drink** — "can drink" also hides empties), and sorting.

## 🥂 Tonight & The Cork Wall

Tap **🍾 Open** on any wine card and the bottle moves to the **Tonight** tab
(the count drops by one). While it's open, everyone adds their own verdict —
name (tap a chip, it remembers you), 1–5 stars, and tasting notes. Tap
**Finish → Cork Wall** when it's empty. Opened one by mistake? The ↩︎ button
puts it back in the fridge and restores the count.

### 🍾 History — The Cork Wall

Its own tab: everything this cellar has ever drunk, newest first, grouped by
month. Up top are the headline numbers — bottles drunk, how many this year,
the **house average** (your table's own stars, not Vivino's), and the colour
you pour most. Below that, **⭐ Worth buying again** lists the bottles your
group scored 4+, which is the answer to "what do we restock?". Filter chips
appear once there's more than one year of history. Tap any bottle to read
every verdict; ↩︎ inside puts a prematurely-corked bottle back on Tonight.

On the **Stats** tab, **🥂 Drunk so far, by person** groups every opened bottle
under whoever bought it, with a count, how many of theirs are still in the
fridge, and each wine drunk (with the group’s star rating once there is one).
The bought-by chips at the top of Stats narrow it to one person. The buyer is
recorded on the tasting when the bottle is opened, so the history stays right
even if the wine is later edited or deleted.

The "Worth buying again" card and the house average only appear once people
leave **star ratings** — notes alone won't populate them. Tastings live in
`data/tastings.json` (backed up daily alongside the wine list) and survive
even if the cellar entry is later deleted.

## How it runs: Docker

The server runs in a **Docker container** with a read-only filesystem (except
the mounted `data/` folder), a non-root user, dropped Linux capabilities, and
resource caps (1 GB RAM / 1.5 CPUs).

Everyday operations (run in this folder):

| Command | What it does |
| --- | --- |
| `docker compose up -d` | Start (or restart) the app container |
| `docker compose down` | Stop it |
| `docker compose up -d --build` | Rebuild after changing the code |
| `docker compose logs --tail 50` | See what the server is doing |

The container restarts itself after crashes and reboots (`restart: always`)
as long as Docker Desktop starts at sign-in. It shuts down gracefully (~1s,
exit 0) instead of being force-killed, so a stop cannot catch a half-written
`wines.json`.

### Troubleshooting

If the app is unreachable on port 8177, check that the container is running:

```
docker ps -a --filter name=winefridge
```

If stopped, start it again:

```
docker compose up -d
```

The Windows `.cmd` helper scripts wrap Docker Compose (`Start Wine Fridge.cmd` /
`Run in background.cmd` run `docker compose up -d`; `Stop Wine Fridge.cmd` runs
`docker compose down`).

Addresses:

```
On this computer:  http://localhost:8177
On your phone:     http://<your-lan-ip>:8177   (when port 8177 is bound on LAN)
```

## Network access & security

By default, Wine Fridge is **local-network only**:
- `docker-compose.yml` binds `127.0.0.1:8177:8177` (localhost only). To access
  the app from phones on your home Wi-Fi, change the port mapping to
  `"8177:8177"`.
- The server only accepts direct connections from localhost or private LAN
  addresses (`192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`) with **no
  reverse-proxy forwarding headers** (`X-Forwarded-*`, `Forwarded`, `Via`).
  Proxied requests are rejected with HTTP 403 by default.
- **Remote access**: If you want to share your cellar over the internet, place
  it behind your own VPN or authenticated reverse proxy and configure access
  control for your deployment.
- **Backups**: The wine list and tasting history are snapshotted daily to
  `data/backups/` (last 14 days kept).

## Use it from your phone

1. Make sure the phone is on the same Wi-Fi as this computer.
2. Open the `http://…:8177` address shown at startup in the phone's browser.
3. Optional: use the browser's **"Add to Home Screen"** so it opens like an app.

If the phone can't connect:

- The PC must be awake (a sleeping PC serves no wine).
- Windows Firewall must allow Node.js inbound connections — if Windows shows an
  "Allow access" prompt when you start the server, accept it.
- Some routers/guest networks have *AP isolation* that blocks devices from
  seeing each other; use the normal (non-guest) network.

## Adding wines

Tap **+ Add a wine**, type the name (year optional), and hit **Search Vivino**.
Pick the right match — the exact vintage you asked for is starred and listed
first — and the rating, ratings count, region, grapes, and a suggested taste
profile are filled in for you. Everything is editable before and after saving.
No match, or no internet? **Add manually** works offline.

### 📷 Scan the barcode

Tap **Scan the barcode**:

- On browsers with the Barcode Detection API over HTTPS, a **live viewfinder**
  opens — aim at the barcode on the back label and the wine is identified the
  moment it's recognised.
- Everywhere else (iPhones, home-Wi-Fi HTTP), the camera takes a **photo** and
  the server decodes the barcode from it.

Either way the EAN/UPC digits are resolved through free product databases
(Open Food Facts, UPCitemdb) into an exact product identity, then run through
the Vivino search. No barcode readable, or a store-internal code (starting
with 2)? You get a clear message — type the name instead. (Label-text OCR was
removed: it guessed too wildly to be useful.)

### 🎨 The design

The UI is the "Claude design" light theme: Cellar / Stats tabs with a bottom
nav, per-wine taste radar + flavor tags (when Vivino has the data), colour
detection (red / white / rosé / sparkling — override it per wine in the
editor), "bought by" filter chips, and a Stats tab with bottle trends, a
by-colour donut, a world heat map, top regions, rating distribution and a
wine rack. The world map and fonts load from CDNs and quietly degrade when
offline. The previous dark UI is kept in `backup-pre-redesign/`.

The editor uses **tap-to-pick** everywhere it can: bottle count (1 / 2 / 3 /
More…), vintage (recent years / NV / Other…), and who-bought-it as chips built
from everyone who has checked in bottles before — typing is the fallback, not
the default.

The Stats tab can be **filtered by buyer**, and its **"What to open tonight"**
picker recommends up to three drinkable bottles (keepers and empties excluded)
for red meat, white meat, seafood, cheese, pasta, poolside, spicy food,
dessert, or a veggie table — using Vivino's food pairings when the wine has
them, style/colour reasoning when it doesn't. If a wine's colour is guessed
wrong (it can be, when Vivino lacked data), set it in the editor and the
recommendations follow.

## Where the data lives

`data/wines.json` and `data/tastings.json` — plain JSON files holding your cellar inventory
and tasting history. Back them up by copying them or using the JSON export;
nothing else holds cellar state. The Vivino search runs only when you add or search for a wine;
viewing your list never touches the internet.

### Dual Rating Fields

Wine Fridge distinguishes between your own personal rating and Vivino's aggregate community rating:
- **`rating` & `ratingCount` (Manual Rating)**: The rating (0.0–5.0) entered or edited by the
  cellar owner in the wine editor. Represents your personal score for this specific bottle/vintage.
- **`wineRating` & `wineRatingCount` (Vivino Community Rating)**: The aggregate rating (0.0–5.0)
  and review count fetched from Vivino across all vintages when the wine was matched.
- **Consistent Display, Sorting & Stats**: The app consistently prioritizes the manual rating,
  falling back to the Vivino community rating if no manual rating is set (`w.rating ?? w.wineRating`).
  When falling back, the card badge indicates "all vintages".
- **Protection on Edit**: If a wine already has a manual rating, re-seeding or updating Vivino
  data preserves the manual rating without overwriting it.

### Colour Selection & Auto-Detect

- **Manual Choice**: Select Red, White, Rosé, or Sparkling in the editor. This choice is saved
  as `color` and persists across reloads and server restarts.
- **Auto-Detect Fallback**: Leaving Colour set to "Auto-detect" stores `null` and automatically
  infers the colour from Vivino's `wineTypeId` (red, white, sparkling, rosé) or from grape and
  style keywords in the name.

### Server Validation

All wine inputs and tasting notes are validated server-side on both `POST` and `PUT`:
- `name`: Required, non-empty, max 300 characters.
- `quantity`: Must be a non-negative integer (0–999).
- `rating` & `wineRating`: Must be a number between 0.0 and 5.0 (never NaN, Infinity, or negative).
- `ratingCount` & `wineRatingCount`: Must be a non-negative integer.
- `vintage`: Must be a plausible 4-digit year (1800–2100), `"NV"`, or blank.
- `color`: Must be one of `red`, `white`, `rose`, `sparkling`, or blank.
- `tasting notes`: Author is required (max 60 chars), text max 2000 chars, stars 1–5.
Validation errors are returned as HTTP 400 and displayed directly in the editor sheet.

### Export & Restore

- **Export**: Download a full backup at `GET /api/export` or by clicking
  **"📦 Backup & Export Cellar (JSON)"** in the footer. The export JSON contains
  `{ version: 1, exportedAt, wines, tastings }`.
- **Restore from Export**:
  1. Open the exported JSON file.
  2. Write `{ "wines": [...] }` into `data/wines.json`.
  3. Write `{ "tastings": [...] }` into `data/tastings.json`.
  4. Restart the server container: `docker compose restart`.
- **Automated Rolling Backups**: The server automatically writes daily snapshots to
  `data/backups/wines-YYYY-MM-DD.json` and `data/backups/tastings-YYYY-MM-DD.json` (retaining the last 14).

## Privacy, Photos & External Requests

### Photo Handling & Barcode Privacy
- **Client-Side EXIF Stripping**: Photos picked or captured in the browser are always drawn to an HTML `<canvas>` before upload, which completely re-encodes the image to a fresh JPEG blob and strips all EXIF metadata (GPS coordinates, camera make/model, orientation tags, timestamps).
- **In-Memory Processing Only**: Photos uploaded to `POST /api/photo-search` are read as raw byte streams directly into memory (`Buffer`). They are never written to disk, filesystem, or database.
- **Immediate Discard**: The buffer is scoped strictly to the request handler. Once decoded by `zxing-wasm` (which runs in WebAssembly memory and ignores EXIF segments), the buffer is immediately dereferenced for garbage collection.
- **Zero Logging**: Image buffers, photo content, and raw barcode values are never logged alongside images. Error messages log only high-level status descriptions.
- **No Stored Photos**: Wine Fridge stores zero user photos. (The only images in the repository are static test files in legacy backup folders).

### Third-Party Requests Audit

| Endpoint / Service | Initiator | Timing | Data Sent | Privacy & Fallback |
| --- | --- | --- | --- | --- |
| **D3.js** (`d3.min.js`) | Browser | Page load | *None (Self-hosted)* | Served locally from `/vendor/d3.min.js`. Zero external requests. |
| **TopoJSON Client** (`topojson-client.min.js`) | Browser | Page load | *None (Self-hosted)* | Served locally from `/vendor/topojson-client.min.js`. Zero external requests. |
| **World Map Atlas** (`countries-110m.json`) | Browser | Page load | *None (Self-hosted)* | Served locally from `/vendor/countries-110m.json`. Degrades gracefully by hiding map card if offline. |
| **Google Fonts** (`fonts.googleapis.com`, `gstatic.com`) | Browser | Page load | Client IP, User-Agent | Referrer stripped (`Referrer-Policy: no-referrer`). CDN retained for variable font unicode subsetting. Gracefully falls back to modern system font stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`). |
| **Vivino Bottle Thumbnails** (`images.vivino.com`) | Browser | On display | Client IP, User-Agent, image path | Referrer stripped (`no-referrer`). Broken or offline images gracefully fall back to colored CSS chips and emojis (`onerror` fallback). |
| **Vivino Search** (`algolia.net`, `vivino.com/api/explore`) | Server | On search | Server IP, search query words, vintage | Client IP and user identities are never forwarded. |
| **Barcode Lookup** (`openfoodfacts.org`, `upcitemdb.com`) | Server | On scan | Server IP, barcode digits (`ean`/`upc`) | Client IP, images, and user identities are never forwarded. |

Wine Fridge includes zero telemetry, trackers, or analytics.

### Author Identity Model
- **Self-Declared Authorship**: Wine Fridge does not require or store user accounts or passwords for tasting note authors. Author names are self-declared.
- **Device / Session Binding**: When an author posts a verdict, their name is saved in their browser's `localStorage` (`wf_author`). The UI clearly badges this author as `<name> (this device)` on author chips.
- **Impersonation Protection**: To prevent silent impersonation across devices, if a browser session attempts to post under a name that differs from the device's current author, or selects an author name already used in past tastings from a new device, the UI requires explicit user confirmation before posting.
- **Clear UI Notices**: The note composer explicitly informs users: *"Author names are self-declared, not verified accounts."*

## Files

| File | Purpose |
| --- | --- |
| `server.js` | Node server: static files, wine-list API, Vivino proxy, barcode decoding |
| `public/` | The web app (vanilla HTML/CSS/JS) |
| `Dockerfile` / `docker-compose.yml` | The container the app runs in |
| `data/wines.json` | Your wine list (gitignored) |
| `data/tastings.json` | Your tasting history (gitignored) |
| `data/backups/` | Daily wine-list snapshots, last 14 days (gitignored) |
| `*.cmd`, `*.vbs` | Windows Docker Compose helper scripts |

npm dependency: `zxing-wasm` (barcode decoding), baked into the Docker image at build time.

Port is `8177` by default; set the `PORT` environment variable to change it.
