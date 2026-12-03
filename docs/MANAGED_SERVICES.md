# Apex Managed Services demo — what was built and how to rebuild it

**Apex Managed Services** is a fictional managed-infrastructure provider: it runs data centers, mainframe, hybrid cloud, network and the AI platform for its customers. It uses the Apex brand (logo, palette, sign-in). The customer is **Crestline Partners**, an Apex-managed retailer. Every portal feature is kept and rewritten for the managed-services use case. Only Transportation is hidden.

## Personas (`server/data/users.json`)

The emails are unchanged, so the Tableau users, Slack mappings and Pulse follows still work. Every other persona has `"hidden": true`: it stays in the store but is left off the sign-in page and the presenter switcher.

| User | Title | JWT scope |
|---|---|---|
| Priya Raman · priya.raman@crestline.com | Chief Information Officer | `service tower` = all 4 · `service` = all 7 |
| Maya Chen · maya.chen@crestline.com | Cloud Infrastructure Manager (Practitioner) | Cloud & Infrastructure + Applications & AI · 4 services |

## Tableau content (cbsconnectors → Industry Demo: Professional Services)

| Item | Name | Notes |
|---|---|---|
| Published data source | **Apex Managed Services - Infrastructure Operations** | One row per day × service (Jan-2025 → Dec-1-2026 actuals, Dec-2-2026 → Jan-15-2027 forecast) |
| Published data source | **Apex Managed Services - AI Token Usage** | One row per day × provider × model × application × business unit, shaped like MuleSoft-collected snapshots |
| Workbook | **Apex Managed Services - Infrastructure & AI Insights** | Dashboards: *Infrastructure Overview* (1366×1200) and *AI Token Usage & Spend* (1366×1100) |
| Pulse definitions | Service Availability, Hybrid Cloud Compute Utilization, Infrastructure Capacity Utilization, Mainframe MIPS Consumed, Mainframe Batch On-Time Rate, Infrastructure Spend, Service Incidents, AI Token Spend, AI Tokens Consumed | Priya follows all 9. Maya follows the 7 within her scope |

**Row-level security.** Both data sources have the data-source filter `ISMEMBEROF("admin") OR USERATTRIBUTEINCLUDES("client name", [Client Name])`. Infrastructure also has `… USERATTRIBUTEINCLUDES("service tower", [Service Tower]) AND USERATTRIBUTEINCLUDES("service", [Service])`. Verified with VizQL Data Service:
- Priya sees 7 services.
- Maya sees 4.
- A user from another client sees none.

**Date shift.** `[Adjusted Date] = [Date] + DATEDIFF(day, 2026-12-02, TODAY())`. The dashboards, the briefing and the Data Agent prompt all treat Dec 2, 2026 as "today", so "last month" and the "next 6 weeks" forecast stay current.

**Pulse uses `[Date]`.** It doesn't use the Adjusted Date calc, because Pulse's metric service returns 404 for that calc as a time dimension.

## The story in the data (`npm run generate-managed-services-data` prints a check)

- Hybrid Cloud Compute (40 virtual servers) is forecast to peak at **93.75% on Dec 21**. Required servers = ⌈40 × 0.9375 ÷ 0.75⌉ = **50**, so **10 more**. Last year's peak was 92%.
- Availability is 99.98% (SLA 99.95%). Infrastructure spend is 99.8% of budget YTD. Mainframe runs at ~4,000 of 5,200 MIPS, with batch on time 99.1%.
- AI token spend in Nov-2026 was **$125K against a $100K budget (126%)**, up 36% month over month. The driver is **Customer Service Copilot on Claude Sonnet 5.5**, up $30K.

## Rebuilding the Tableau side (`tableau/managed-services/`)

1. `node scripts/generate-managed-services-data.cjs` writes the two CSVs to `data/`.
2. `python build_hyper.py <csv> <out.hyper> infra|tokens` builds the extracts. It needs `pip install tableauhyperapi`.
3. Publish each `.hyper` as a data source (`node publish_datasource.cjs <repo> <owner email> <file> "<name>" <projectId>`).
4. Download each data source's `.tds` from Tableau, then run `python augment_tds.py <tds> <out.tdsx> <hyper> infra|tokens` to add the calcs and RLS filters. Republish the `.tdsx`.
   - Pulse only accepts fields on a data source that Tableau itself built from a `.hyper`. Hand-written `.tds` files publish fine, but Pulse returns 404 for every field.
5. Regenerate the workbook with `python make_workbook.py out.twb`, then publish it with `node publish_workbook.cjs <repo> <owner email> <out.twb> "Apex Managed Services - Infrastructure & AI Insights" <projectId>` (REST).
   - Tableau MCP's `publish-workbook` validator rejects the `period-type-v2` attribute used by the relative-date filters. Tableau Cloud accepts it.
   - **Tableau Agent (Dashboard Q&A) rule:** worksheets may not filter on calculated fields that use TODAY() or similar user-dependent functions. With them, Tableau Agent fails with “Dashboard Q&A isn't available because there are user filters in the workbook” (console: `WorkbookRlsBlocked: Workbook blocked by view-level user filters`).
   - Use Tableau relative-date filters and measure-level IFs instead. Row-level security on the published data sources is fine, as verified on 2026-12-02: Agent answered “50 virtual servers” and “Customer Service Copilot, $82,519” as Priya.
6. `node pulse_setup.cjs <repo> <owner email> priya.raman@crestline.com maya.chen@crestline.com` creates the Pulse definitions and follows.
   - Follow each definition's *default* metric, or Alerts lists duplicates.

## Demo-only, simulated parts

- **MuleSoft:** no live connectors. The AI token data is sample data shaped like daily connector snapshots.
- **Capacity forecast:** the forecast rows stand in for Apex's planning model.
- **Contact / "Request 10 servers":** logged on the server with a reference number (APX-…).
- **Slack:** posts for real when the bot token is set.
- **Teams:** a mocked preview.
- **Model prices:** illustrative demo rates, not provider list prices.
