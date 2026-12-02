# Apex Consulting · Client Value Intelligence Portal

A Tableau Embedded industry demo for Consumer & Business Services, focused on professional services (management and technology consulting). Apex Consulting embeds Tableau dashboards and Tableau Pulse into a client portal so that five customer organizations each get a live, row-level-secured view of the value Apex delivers.

**Stack:** React 19 + React Router (`BrowserRouter`) + Vite · Node/Express API · Tableau Embedding API v3 (`<tableau-viz>`, `<tableau-pulse>`) · Connected Apps Direct Trust JWT with the `client name` user attribute.

## Quick start

```bash
npm install
cp .env.example .env          # fill in Tableau + secrets (see below)
npm run generate-data         # optional: reference CSVs in data/
npm run check                 # pre-demo readiness check
npm run dev                   # API :3000 + React :5173 (next free port if taken) → open the URL Vite prints
```

**Production / Heroku:**

```bash
npm run build && npm start
```

`heroku-postbuild` builds automatically. Set the `.env` values as config vars, with `NODE_ENV=production`.

## How it fits together

```
Browser (React)                    Apex server (Express)                         Tableau Cloud
───────────────                    ─────────────────────                         ─────────────
/login ── click a user ──────────▶ users.json → signed HttpOnly session + JWT preview
/  (Value Intelligence) ─ GET /api/me ──▶ tenant, entitlements, nav (no URLs for un-entitled content)
<TableauViz viewKey> ── GET /api/embed/view/:key ─▶ entitlement check → URL + fresh JWT
                                         { sub, "client name": [..], scp, jti, exp≤10m }
<tableau-viz token=JWT> ─────────────────────────────────────────────────────▶ data source filter
                                                                               USERATTRIBUTEINCLUDES('client name',[Client Name])
Switch user ⌥1–5 ─────── POST /api/auth/login ─▶ new session for that customer
```

| Path | Purpose |
|---|---|
| `server/data/users.json` | **User store.** Portal email, name, title, Tableau username (JWT `sub`), and `attributes["client name"]` |
| `server/data/tenants.json` | Customer profiles: industry, tier, engagements, presenter notes (qualitative only, no metric values) |
| `config/tableau-content.json` | Tableau view URLs, Pulse metric URLs, drill-down wiring, view entitlements |
| `server/lib/jwt.cjs` | Direct Trust JWT minting |
| `src/components/TableauViz.jsx` | Embedding API v3 wrapper (fits the dashboard's fixed size, scales to the window) |
| `src/pages/*` | Login, Value Intelligence, Transportation (Vantage), optional Invoice Details |
| `scripts/generate-data.cjs` | Deterministic data for the five customer stories + benchmark + entitlement tables |
| `docs/TABLEAU_SETUP.md` | Step-by-step Tableau Cloud configuration |
| `docs/DEMO_SCRIPT.md` | 5–7 minute talk track |

## Routes

| Route | Who |
|---|---|
| `/guide` | **Presenter demo guide** (public): the scenes, what to say, and color-coded Tableau tech + “If they ask” answers. Linked from the login header and the presenter controls (⌥P) |
| `/login` | Click a user to sign in (JWT is logged to the browser console with a jwt.io link) |
| `/` | Landing page after sign-in: **Ask the agent** or **Open dashboards** |
| `/agent` | **Pulse Agent** (top bar): chat agent powered by the **Tableau Pulse Insight Brief API**, scoped to the user's followed Pulse metrics. Users who follow metrics on more than one data source (Elena: Value Intelligence + Transportation) pick **All / one source**; each source is its own conversation (`?source=` deep-links it) — see `docs/AGENT.md` |
| Chat bubble (every page) | **Data Agent**: an OpenAI model querying Tableau through the **Tableau MCP server** with passthrough auth (the user's own session), so RLS applies. Shows its MCP tool calls. See `docs/MCP_AGENT.md` |
| `/dashboards` | Value Intelligence dashboard (Pulse KPIs, engagement charts, Premium benchmarks) — every customer |
| `/dashboards#benchmarks` | Premium panel: Crestline/Vantage → "view in dashboard"; Standard → locked + upgrade request |
| `/transportation` | Transportation Optimization & Savings — **Vantage only** (drill-down happens inside the workbook; invoice search above it) |
| `/ai-usage` | **AI Usage & Spend** (top bar, every client): token usage, cost, AI budget and hours saved for the AI applications Apex runs in each engagement, collected daily by MuleSoft (demo data). Cards = VizQL Data Service as the user; below them the embedded native dashboard (Tableau Agent works on it). Pulse metrics *AI Token Spend*, *AI Tokens Consumed*, *AI Hours Saved* make it a source in the Pulse Agent and Needs attention; the Data Agent can query it too. See `docs/AI_USAGE.md` |
| `/reports` | Report library: every entitled view in `library.project`, with Tableau favorites (star) |
| `/reports/:viewId` | Any library view, embedded with the same JWT + RLS |
| `/reports/customize/:key` | **Premium** — open an existing Apex template (dashboard or library view) in embedded web authoring and Save As your own version (`/views/` → `/authoring/`, as in the embedding playbook). Reached from **Customize** on each dashboard header |
| `/reports/new` | **Premium** — build your own report (embedded web authoring, `tableau:views:embed_authoring`) |
| `/alerts` | Email subscriptions (Tableau REST) and Pulse metric follows; group follows are read-only. **Premium:** create your own Pulse metric with a goal (Pulse REST `metrics:getOrCreate` → `PATCH goals.target` → follow) — the goal lives on that client’s metric only, and Needs attention uses it as “Expected” |
| `/feeds` | Personal, signed CSV feed (VizQL Data Service as the user, so RLS applies) for Excel / Google Sheets |
| `/activity` | Portal activity log — users with `roles: ["activity"]` only |
| `/l/:token` | Signed share link (keeps dashboard filters); recipient signs in as themselves |
| `/help` | How to use the portal + KPI definitions |
| `/privacy` | How client data is protected |
| Contact Apex (top bar, footer, “Schedule a review”, “Ask about Premium”) | In-portal message to the Apex team → `POST /api/messages`, returns a reference number (demo: logged on the server) |

### On the dashboard pages

- **Refresh data** — refreshes the dashboard's **published data source** in Tableau: REST `POST /datasources/{id}/refresh` (Update Data Source Now) as the data source owner (or `REFRESH_AS_USER`), after an entitlement check; then polls `GET /jobs/{id}` and calls `refreshDataAsync()`. The popover shows each call and Tableau's response. Requires the data source to be an **extract with an upstream connection** — an uploaded .hyper returns Tableau 400 code 403180.
- **Data Details** — data catalog panel for the view (ported from Tab-SE/embedding_playbook): workbook, owner, view count, data sources, certification, data quality warnings, lineage, and every field with its description, type and formula. Embedding API in the browser + Metadata API and REST on the server (`/api/data-details`), as the signed-in user.
- **Views** — save the current filters as a Tableau custom view and make it your default (opens automatically next time).
- **Subscribe** — schedule the dashboard by email (PDF or image); manage in `/alerts`.
- **Export → Share** — signed link + QR code that reopens the page with its filters (`?service-line=…&engagement-type=…`).
- **Select marks → act** — selecting marks raises an action bar: *Ask the Agent* (question built from the selection), *Share to Slack* (demo; recorded, not posted), *Schedule with Apex* (contact form prefilled with the selection) and *Download rows* (CSV of the selected marks).
- **Explain this** (Transportation) — selecting marks asks the Insight Brief about them using only the Transportation metrics the user follows, and shows the answer in a side panel; *Continue in the Agent* keeps the same source.
- **Engagement scorecard** (Value Intelligence) — read from the `scorecard.worksheet` summary data; follows the filters, and clicking a row filters the dashboard.
- **Needs attention** (Home) — a Pulse Insight Brief over the user's followed metrics, cached `attention.cacheMinutes`. A live brief can take ~30–40 s, so the first load after a restart is slow.

- **(i) on every Tableau-powered surface** (hover) — Freshness, Source, Security (with the signed-in user's real JWT attributes) and *Why Tableau helps here*, in Tableau blue. Text lives in `src/lib/provenance.js`.

Hierarchy / multi-scope RLS personas are documented in `docs/RLS_PERSONAS.md`.

## Principles

- **No fake numbers.** If a Tableau URL isn't configured, the portal shows a "not connected" card. It never shows sample figures.
- **Defense in depth.** Entitlements are enforced at three layers: the server (no URL or token is issued), Tableau permissions (groups), and row-level security in the data.
- **Secrets stay server-side.** The browser only receives short-lived, single-use JWTs.

`npm test` runs the JWT unit tests.
