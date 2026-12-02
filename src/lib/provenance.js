// What sits behind each Tableau-powered surface in the portal — shown in its (i) popover:
// freshness, source, security (with the signed-in user's actual JWT attributes) and, in Why Tableau mode,
// a "Why Tableau helps here" paragraph specific to that surface.

const VI_SOURCE = 'Apex Consulting - Client Value Intelligence';
const OPS_SOURCE = 'Apex Consulting - Operational Value & Savings';
const AI_SOURCE = 'Apex - AI Usage & Spend';

/** "client name = Vantage Group · service line = Operations, …" from the user's JWT attributes. */
export function attributeSummary(me, keys) {
  const a = me.user.attributes || {};
  return (keys || Object.keys(a))
    .filter((k) => a[k] && k !== 'subscription tier')
    .map((k) => {
      const v = [].concat(a[k]);
      return `${k} = ${v.length > 3 ? `${v.slice(0, 3).join(', ')} +${v.length - 3}` : v.join(', ')}`;
    })
    .join(' · ');
}

const RLS = (me, keys) =>
  `Row-level security in the published data source, evaluated by Tableau from your sign-in token (${attributeSummary(me, keys)}). The portal never filters data itself.`;

export function provenance(key, me, extra = {}) {
  const ops = key === 'transportation';
  switch (key) {
    case 'valueIntelligence':
    case 'transportation':
      return {
        tag: 'Tableau Embedding API',
        freshness: 'Live: queried from Tableau Cloud each time the dashboard opens, as of the data source’s latest refresh.',
        source: `Published data source “${ops ? OPS_SOURCE : VI_SOURCE}”, embedded with Embedding API v3 and a Connected App token.${ops ? '' : ' The KPI cards are Tableau Pulse metrics.'}`,
        security: RLS(me, ops ? ['client name'] : ['client name', 'service line', 'engagement type']),
        why: ops
          ? 'Freight cost, savings and invoice status all resolve against one governed Operational Value & Savings data source, so the savings on this dashboard and the Transportation Pulse metrics the Pulse Agent explains are the same numbers by construction. Client scoping is a data source filter in Tableau, so this dashboard, Pulse and data feeds are limited to your company by one rule rather than one rule per screen.'
          : 'The Pulse cards at the top and the engagement charts below resolve against the same published data source, so they agree by construction rather than because someone checked. The Service Line and Engagement Type filters above are the dashboard’s own Tableau filters — the portal just drives them — and row-level security narrows each one to your scope without the portal writing a single query.'
      };
    case 'aiUsage':
      return {
        tag: 'Tableau + MuleSoft',
        freshness: 'Daily: MuleSoft collects one usage snapshot per provider each day; the cards and dashboard query Tableau live when you open the page.',
        source: `The AI applications Apex runs in your engagements report usage to OpenAI, Anthropic and Google. MuleSoft connectors call each provider’s usage & billing API and write one row per day × engagement × application × model — tokens, requests, cost and hours saved — to the published data source “${AI_SOURCE}”. The cards are VizQL Data Service queries as you; the dashboard below is the embedded Tableau view on the same data source; the AI Token Spend, AI Tokens Consumed and AI Hours Saved Pulse metrics watch it for you.`,
        security: RLS(me, ['client name', 'service line', 'engagement type']),
        why: 'Each provider only knows its own tokens. Tableau is where the daily snapshots from every provider accumulate into one governed history next to your engagement value data: compare providers on cost per token, track AI spend against each engagement’s budget, see which AI application drives an increase, and weigh the cost against the analyst hours it saved. Pulse flags the month you go over, the Pulse Agent and Data Agent explain why, and Tableau Agent answers questions on the dashboard itself — all with the same row-level security as every other view in the portal.'
      };
    case 'report':
      return {
        tag: 'Tableau Embedding API',
        freshness: 'Live: queried from Tableau Cloud each time the report opens.',
        source: `Tableau view${extra.workbook ? ` in “${extra.workbook}”` : ''}, embedded with the same Connected App token.`,
        security: RLS(me),
        why: 'Every report in the library is a published Tableau view, so it inherits the same certified definitions and row-level security as the main dashboards — opening a new report never means trusting a new copy of the data.'
      };
    case 'attention':
      return {
        tag: 'Tableau Pulse',
        freshness: extra.generatedAt
          ? `Pulse brief generated ${new Date(extra.generatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}; refreshed automatically about every 12 minutes.`
          : 'Pulse brief, refreshed automatically about every 12 minutes.',
        source: 'Tableau Pulse Insight Brief over the Pulse metrics you follow. The numbers, drivers and trends come from Tableau’s insights platform; built-in AI on the Einstein Trust Layer describes them in natural language. The Take action rows use only the insights platform’s facts — no generated text.',
        security: 'Runs as you in Tableau, so Pulse only sees your rows (same row-level security as the dashboards) and only metrics you follow.',
        why: 'Pulse proactively flags the metrics that need attention: its insights platform automatically detects each metric’s change, drivers and outliers on your governed metrics — the single source of truth — so the analysis is deterministic, not probabilistic, and matches the dashboard and the Pulse Agent. Built-in AI on the Einstein Trust Layer describes those insights in natural language without compromising data security or privacy; it never analyzes your raw data, so it can’t invent a number. It’s included with Tableau+ and unmetered — no tokens, no usage bill, no surprise costs, however often you check. Premium clients can set their own Pulse goals, and “Expected” here becomes that goal.'
      };
    case 'agent':
      return {
        tag: 'Tableau Pulse',
        freshness: 'Live: each answer is generated by Pulse when you ask.',
        source: `Tableau Pulse Insight Brief (Enhanced Q&A), limited to the Pulse metrics you follow${extra.source ? ` on ${extra.source}` : ''}. Answers cite Pulse’s pre-calculated statistical insights; Pulse’s generative AI writes the wording, behind the Einstein Trust Layer.`,
        security: 'Runs as you in Tableau: only your followed metrics, filtered by the same row-level security as the dashboards.',
        why: 'Pulse’s metrics layer is a single source of truth: every number in an answer comes from Tableau’s insights platform, which automatically detects drivers, trends, contributors and outliers on your governed metrics — so insights are deterministic, not probabilistic. Built-in AI then describes them in natural language on the Einstein Trust Layer: trusted AI that doesn’t compromise data security or privacy. It never analyzes your raw data, so it can’t invent a figure, and everything it cites matches your dashboard. It’s included with Tableau+ and unmetered — no tokens, no usage bill, no surprise costs, however many questions you ask. Choosing a data source keeps answers to that source’s metrics, under the same security as the rest of the portal. With a Pulse goal on a metric, the Pulse Agent can answer “are we on track to hit our target?” from the same governed metrics.'
      };
    case 'savedViews':
      // Compact (i): just the API behind each action.
      return {
        tag: 'Tableau Embedding API',
        api: [
          ['Save', 'workbook.saveCustomViewAsync(name)'],
          ['List', 'workbook.getCustomViewsAsync()'],
          ['Open', 'workbook.showCustomViewAsync(name)'],
          ['Original view', 'workbook.showCustomViewAsync()'],
          ['Make default', 'workbook.setActiveCustomViewAsDefaultAsync()'],
          ['Delete', 'workbook.removeCustomViewAsync(name)'],
          ['Share', 'Share button → signed portal link that opens this view’s filters']
        ]
      };
    case 'mcpAgent':
      // Compact (i): what runs over MCP, grouped.
      return {
        tag: 'Tableau MCP',
        api: [
          ['Data', 'get-datasource-metadata · query-datasource (VizQL Data Service) · get-view-image · search-content · Pulse metric + follow lookups'],
          ['Agents', 'generate-pulse-insight-brief (Tableau Pulse’s AI agent) · generate-pulse-metric-value-insight-bundle'],
          ['Workflows', 'propose_action → Schedule a review with Apex · Subscribe (REST) · Open dashboard filtered. Portal actions, run only when you click.'],
          ['Auth', 'Passthrough: your own Tableau session (X-Tableau-Auth). Row-level security on every call.'],
          ['Limits', `Read-only Tableau tools · your data sources and dashboards only · ${extra.maxQuestions || 3} questions per chat · model: ${extra.model || 'OpenAI'}`]
        ]
      };
    case 'scorecard':
      return {
        tag: 'Tableau Embedding API',
        freshness: 'Live: read from the embedded dashboard and re-read whenever its filters change.',
        source: `Summary data of the “${extra.worksheet || 'Engagement Performance'}” worksheet, read with the Embedding API (getSummaryDataReaderAsync).`,
        security: 'Exactly the rows the dashboard is allowed to show you — it reads the dashboard, not the database.',
        why: 'This table runs no query of its own and involves no AI: it reads the summary data Tableau already computed for the embedded dashboard, so it can’t disagree with the charts, and it follows the dashboard’s filters and security automatically.'
      };
    case 'reports':
      return {
        tag: 'Tableau REST API',
        freshness: 'Live list from Tableau Cloud; favorites are saved in Tableau, so they follow you into Tableau too.',
        source: 'Tableau REST API: the views in the Apex project that your subscription includes.',
        security: 'Tableau permissions decide what you can open; row-level security applies inside every report.',
        why: 'The list is whatever Apex has published in Tableau for your subscription, and the stars are Tableau favorites — a new report appears here the moment it’s published, with no portal change, and it carries the same certified definitions and security as everything else.'
      };
    case 'feeds':
      return {
        tag: 'VizQL Data Service',
        freshness: 'Live: queried from Tableau every time the link is opened or refreshed in Excel / Sheets.',
        source: `Tableau VizQL Data Service query against “${VI_SOURCE}”, run as you.`,
        security: RLS(me, ['client name', 'service line', 'engagement type']),
        why: 'The spreadsheet gets a live query against the same governed data source as the dashboard, under the same row-level security — not an exported file that goes stale or a second copy someone has to keep in sync.'
      };
    case 'benchmarks':
      return {
        tag: 'VizQL Data Service',
        freshness: 'Live: queried from Tableau each time the page opens.',
        source: `Benchmark Percentile, Benchmark Target and KPI targets from the published data source “${VI_SOURCE}”, queried with VizQL Data Service as you and drawn by the portal (d3). Set a goal creates your own Tableau Pulse metric through the Pulse REST API: a metric definition from the data source field (POST /pulse/definitions), your metric on it (POST /pulse/metrics:getOrCreate), the goal (PATCH /pulse/metrics/{id}) and the follow (POST /pulse/subscriptions); each “Your goals” card is live from POST /pulse/insights/ban.`,
        security: `${RLS(me, ['client name', 'service line', 'engagement type'])} Premium is enforced on the server: clients outside the plan get no data at all, and the subscription tier also travels in the sign-in token.`,
        why: 'This is how Apex makes money with Tableau: it turns its data and expertise into a paid Premium tier. The page isn’t a Tableau dashboard — it’s Apex’s own design, fed by the same governed data source through VizQL Data Service — so a custom, on-brand product still uses the single source of truth and the same row-level security, with no second analytics stack. One portal serves Standard and Premium clients alike, and adding a new paid insight is publishing a view, not a software project. And because Tableau Pulse has a full REST API, a client can turn any benchmark into their own tracked goal in one click — a real Pulse metric, built from the governed data source, with no analyst involved.'
      };
    case 'premium':
      return {
        tag: 'Data monetization',
        freshness: 'Checked on every request, so what a client can open always matches their current plan in Apex’s system.',
        source: 'Premium content — Industry Benchmarks, your own Pulse metrics with goals, and build-your-own reports — uses the same published data source as everything else; clients’ own goal metrics are created on it through the Pulse REST API. Nothing extra to build or copy.',
        security: `Entitlements are enforced on the server: content outside a client’s subscription never gets a token or data. Your subscription tier (${[].concat(me.user.attributes?.['subscription tier'] || []).join(', ') || 'none'}) also travels in your sign-in token, so Tableau can act on it too.`,
        why: 'Tableau turns Apex’s data and expertise into a product it can sell. Premium tiers are just more views and insights on the same governed source of truth — no second analytics stack — and Tableau keeps every client’s data separate, so one portal serves free and paid clients alike. Adding a new paid insight is publishing a view, not a software project.'
      };
    case 'goals':
      return {
        tag: 'Pulse REST API',
        freshness: 'Live: each goal card is the current value from Tableau Pulse, computed when the page opens.',
        source: `A Tableau Pulse metric the client created themselves, on the published data source “${VI_SOURCE}”. Setting a goal calls the Pulse REST API as the user: create a metric definition from the data source field (POST /pulse/definitions), create their metric on it (POST /pulse/metrics:getOrCreate), save the goal (PATCH /pulse/metrics/{id}) and follow it (POST /pulse/subscriptions). The card value comes from POST /pulse/insights/ban.`,
        security: `${RLS(me, ['client name', 'service line', 'engagement type'])} The new definition and metric are scoped to this client, and only metrics this client created here can be changed or deleted from the portal — shared metrics are never touched.`,
        why: 'Tableau Pulse has a full REST API, so “set your own goal” is a product feature, not a services project: the portal creates a real Pulse metric straight from the governed data source in a couple of seconds — no analyst, no new dashboard, no dependency on existing content. The goal lives in Tableau, so Pulse tracks progress to it, “Needs attention” measures against it, and the client follows it like any other metric. Deleting the goal removes the metric from Tableau too. Apex sells it as part of Premium.'
      };
    case 'alerts':
      return {
        tag: 'Tableau Pulse + REST',
        freshness: 'Live from Tableau: subscriptions and follows are stored in Tableau, not in the portal.',
        source: 'Tableau REST API (email subscriptions) and the Pulse REST API (metric follows; Premium clients’ own metrics with goals).',
        security: 'Each email and Pulse digest is rendered as you, so it only ever shows your data.',
        why: 'Email subscriptions and Pulse follows are Tableau features the portal simply manages, so there’s no separate scheduling system to run. Every delivery is rendered as you, so even a forwarded email only ever contains your data. Premium clients can also create their own Pulse metric with a goal here — the portal builds it through the Pulse REST API straight from the data source, stores the goal on their metric only, and follows it for them.'
      };
    default:
      return null;
  }
}
