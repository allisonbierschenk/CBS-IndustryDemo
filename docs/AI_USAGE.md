# AI Usage & Spend (AI observability)

Ported from the Kyndryl branch and reshaped for Apex. The data is **the AI applications Apex built and runs inside each client engagement**. Every row carries the same Client Name / Service Line / Engagement Type as the Value Intelligence data, so the same row-level security applies and every persona sees only their own AI usage. It's purely additive: no existing page, dashboard or metric changed.

## Tableau content (cbsconnectors → Industry Demo: Professional Services)

| Item | Name | Notes |
|---|---|---|
| Published data source | **Apex - AI Usage & Spend** | One row per day × client × engagement × AI application × model (Jan-2025 → Dec-1-2026), shaped like daily MuleSoft snapshots of each provider's usage API |
| Workbook | **Apex Consulting - AI Usage & Spend** | One native dashboard, *AI Usage & Spend* (1366×1250), seven sheets |
| Pulse definitions | AI Token Spend, AI Tokens Consumed, AI Hours Saved | Every persona follows all three, on the definition's default metric |

**RLS** (data-source filters, same rules as Value Intelligence): `ISMEMBEROF("admin") OR USERATTRIBUTEINCLUDES("client name", [Client Name])` and `… USERATTRIBUTEINCLUDES("service line", …) AND USERATTRIBUTEINCLUDES("engagement type", …)`. Verified with VizQL Data Service as all 8 personas on 2026-12-02. Sam sees 2 Northstar engagements, Maya sees only Digital Transformation, and Alex sees Crestline + Helix.

**Dates.** `[Adjusted Date] = [Date] + DATEDIFF(day, 2026-12-02, TODAY())`. The dashboard uses relative-date filters on it. Pulse uses `[Date]`. The portal cards shift months the same way (`server/routes/aiUsage.cjs`).

## The story (`node scripts/generate-ai-usage-data.cjs` prints the check)

| Client | Nov-2026 AI spend vs budget | Story |
|---|---|---|
| Northstar | $10.9K / $8.7K (126%) | Route Optimization Agent (Operational Transformation) is 144% of its budget while that engagement's value collapses |
| Crestline | $8.4K / $10.0K (84%) | Engineering Copilot moved routine traffic from Claude Opus 5.5 to Claude Haiku 5.5 in Aug-2026: $10.00 → $4.79 per 1M tokens |
| Meridian | $5.9K / $4.9K (121%) | ERP Document Extraction pushes ERP Implementation to 132% |
| Vantage | $9.5K / $9.1K (104%) | Freight Forecasting Agent holiday spike: Supply Chain Optimization 111%, +58% MoM |
| Helix | $2.2K / $2.9K (77%) | New client (since Jun-2026), ramping |

## Where it shows up in the portal

- **Top bar → AI Usage** (`/ai-usage`, `src/pages/AiUsage.jsx`): the MuleSoft flow, KPI cards, today's snapshot → history, spend vs budget by engagement, what's driving spend, provider comparison, then the embedded dashboard.
- **Pulse Agent**: a new **AI usage** source (`config/tableau-content.json → agent.datasources`). Needs attention includes the three metrics too.
- **Data Agent**: the data source is in scope. `server/lib/mcpAgent.cjs` describes its fields. For this source the agent defaults to the last complete month (`defaultPeriod: "LAST_MONTH"`, enforced in code) and appends portal-computed dollars and over/within-budget verdicts to query results. Without that, the model mislabeled $8.6K as "$8.6M" and called 84% of budget "over".
- **Tableau Agent**: works on the embedded dashboard (confirmed in the portal on 2026-12-02). The worksheets only use relative-date filters. Don't add worksheet filters on TODAY()-based calcs: they block Tableau Agent ("user filters in the workbook"). Row-level security on the published data source is fine.

## Rebuilding (`tableau/ai-usage/`)

1. `node scripts/generate-ai-usage-data.cjs` writes `data/apex_ai_token_usage.csv`.
2. `python build_hyper.py data/apex_ai_token_usage.csv out.hyper tokens` (needs `pip install tableauhyperapi`).
3. **Pulse first:** publish the plain `.hyper` (`node publish_datasource.cjs <repo> <owner> out.hyper "Apex - AI Usage & Spend" <projectId>`), then run `node pulse_setup.cjs <repo> <owner> <follower emails…>`.
   - Observed 2026-12-02: `POST /pulse/definitions` returned 404 (validation 400913) on a fresh data source first published as the augmented `.tdsx`. It succeeded on the plain `.hyper`, and the definitions kept working after the `.tdsx` overwrite.
4. `node download_tds.cjs <repo> <owner> "Apex - AI Usage & Spend" base.tds`, unzip, then `python augment_tds.py "<downloaded>.tds" out.tdsx out.hyper` (calcs + RLS) and republish the `.tdsx` with `publish_datasource.cjs`.
5. `python make_workbook.py out.twb` and `node publish_workbook.cjs <repo> <owner> out.twb "Apex Consulting - AI Usage & Spend" <projectId>`.

## Demo-only

MuleSoft connectors aren't live: the snapshots are sample data. Model prices are illustrative, not list prices. "Hours saved" is modeled.
