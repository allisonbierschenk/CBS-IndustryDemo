// Presenter guide: pick a persona, then click the features to show — AI, traditional BI, data monetization and
// platform features, one by one or a whole group at a time. The script below is built from exactly
// those features, written for that persona — features a persona can't do are shown disabled with the reason.
// Each step: what to do, one line to say, the monetization angle, color-coded Tableau tech and "If they ask".
// The selection lives in the URL (?p=dana&f=vi,upgrade,feeds) so a script can be bookmarked or shared.
import { Link, useSearchParams } from 'react-router-dom';
import { Brand } from '../components/TopBar.jsx';
import Icon from '../components/Icon.jsx';
import { SlackLogo } from '../components/SlackConnectButton.jsx';

const TECH = {
  embed: { label: 'Embedding API v3', color: '#2f5fe0', note: 'Tableau dashboards inside the portal; the portal drives filters, reads selections and data, exports.' },
  jwt: { label: 'Connected App JWT', color: '#7a4fd6', note: 'Signed on the server per user and single-use; Tableau validates it, then keeps the user signed in with its own browser cookie (~2 hours).' },
  rls: { label: 'Data security', color: '#1f8a5b', note: 'Row-level security: user attributes in the JWT and a filter on the published data source decide which rows each user sees.' },
  pulse: { label: 'Tableau Pulse', color: '#e0702f', note: 'Governed metrics + insights platform; built-in AI on the Einstein Trust Layer explains them.' },
  pulseApi: { label: 'Pulse REST API', color: '#b8541f', note: 'Creates Pulse metric definitions, metrics, goals and follows programmatically — as the signed-in user, straight from the data source.' },
  rest: { label: 'REST API', color: '#5c6670', note: 'Library, favorites, subscriptions and Pulse follows — run as the signed-in user.' },
  mcp: { label: 'Tableau MCP', color: '#3d6b4f', note: 'Tableau’s Model Context Protocol server: lets any AI agent query governed Tableau data with tools, as the signed-in user (passthrough auth).' },
  meta: { label: 'Metadata API', color: '#6b5b2e', note: 'Tableau Catalog over GraphQL: lineage, field descriptions and formulas, certification and data quality warnings — read as the signed-in user.' },
  vds: { label: 'VizQL Data Service', color: '#0f8a8a', note: 'Governed data as JSON/CSV, queried as the user — same security as the dashboards.' },
  author: { label: 'Web authoring', color: '#c0398a', note: 'Tableau’s editor embedded on the governed data source.' },
  portal: { label: 'Portal entitlements', color: '#2a312e', note: 'Kyndryl’s app decides what a customer’s subscription includes — enforced on the server, not hidden in the UI.' },
  mule: { label: 'MuleSoft', color: '#00a1df', note: 'MuleSoft connectors collect each AI provider’s usage (OpenAI, Anthropic, Google) daily into the governed data source Tableau reads. Demo: sample data, no live connectors.' }
};

const ROLE = {
  exec: { icon: 'users', label: 'Executive' },
  practitioner: { icon: 'grid', label: 'Practitioner' },
  lead: { icon: 'grid', label: 'Service-line lead' },
  owner: { icon: 'target', label: 'Engagement owner' },
  portfolio: { icon: 'people', label: 'Portfolio partner' }
};
const PLAN = { premium: { icon: 'star', label: 'Premium' }, standard: { icon: 'shield', label: 'Standard' } };

const GROUPS = [
  { key: 'ai', label: 'AI', icon: 'agent', note: 'Pulse Agent, Data Agent (MCP) and Pulse insights' },
  { key: 'bi', label: 'Traditional BI', icon: 'dashboard', note: 'Dashboards, drill-down, delivery' },
  { key: 'money', label: 'Data monetization', icon: 'star', note: 'Premium tier and upsell' }
];

// story = what they represent; focus = what to point at on the Home briefing / Infrastructure dashboard.
const PERSONAS = [
  { id: 'priya', name: 'Priya Raman', first: 'Priya', company: 'Crestline Partners', role: 'exec', plan: 'premium', ai: true, story: 'CIO of a Kyndryl-managed retailer heading into the holiday peak. Sees every service tower.', focus: 'The holiday forecast: Hybrid Cloud Compute peaks at ~94% on Dec 21 — 10 more virtual servers keep it under the 75% headroom target.' },
  { id: 'maya', name: 'Maya Chen', first: 'Maya', company: 'Crestline Partners', role: 'practitioner', plan: 'premium', ai: true, story: 'Cloud infrastructure manager — sees only Cloud & Infrastructure and Applications & AI services.', focus: 'Only her four services appear — mainframe, network and security are gone from every chart, tile and Pulse metric.' }
];

// F(id, group, label, build, unavailable?) — one demo feature.
const F = (id, group, label, build, unavailable) => ({ id, group, label, build, unavailable });
const onlyElena = (p) => (p.transport ? null : 'Transportation is hidden in the Kyndryl demo');
const onlyAi = (p) => (p.ai ? null : 'Customers with AI usage');
const onlyStandard = (p) => (p.plan === 'standard' ? null : 'Standard clients');
const onlyPremium = (p) => (p.plan === 'premium' ? null : 'Premium clients');

// Feature library in script order. group: 'core' (in every script, not an option) | 'ai' | 'bi' | 'money'.
// unavailable(p) → null, or the reason this persona can't show it.
const FEATURES = [
  // ── Always ──────────────────────────────────────────────────────────────
  F('signin', 'core', null, (p) => ({
    title: 'Sign in',
    where: 'Login',
    do: `Click ${p.name} (${p.company}).`,
    say: 'One click, no second login — Tableau trusts the portal.',
    money: 'A seamless, branded experience is what makes clients log in — and keep paying.',
    tech: ['jwt', 'rls'],
    ask: [
      ['Do clients need a Tableau login?', 'No. The portal signs a short-lived JWT for the user (email as the username, 10-minute expiry); Tableau trusts it through a Connected App. The secret never leaves the server.'],
      ['What happens to the token after sign-in?', 'Tableau validates it once, then sets its own session cookie in the browser that lasts about 2 hours. The token is single-use — the portal mints a fresh one for every embed.']
    ]
  })),
  F('hood', 'core', null, () => ({
    title: 'Under the hood',
    where: 'Presenter dock → Under the hood',
    do: 'Show the JWT the portal just signed: sub = the user’s email, plus client name, service tower and service. Open it in jwt.io.',
    say: 'This token is all Tableau needs — no passwords, no second login.',
    tech: ['jwt', 'rls'],
    ask: [
      ['Is the secret exposed?', 'No — the token is signed on the server; only the signed token reaches the browser.'],
      ['What is the token allowed to do?', 'Only what its scopes list — e.g. read content, query data (VizQL Data Service), and for Premium goals create, update and delete Pulse metric definitions and metrics through the Pulse REST API. Always as this user, under their permissions and row-level security.']
    ]
  })),
  F('briefing', 'core', null, (p) => ({
    title: 'The personalized briefing',
    where: 'Home',
    do: `Read the banner: “Here’s what’s happening, what needs attention, and what you can do next.” Walk the four tiles — service availability vs the 99.95% SLA, infrastructure capacity, mainframe MIPS, spend vs budget — each with its 12-month trend. Hover the (i) on What’s happening.`,
    say: `${p.first} opens one page and knows how the environment Kyndryl runs for them is doing — no report pack, no status call.`,
    money: 'A briefing customers open every week keeps Kyndryl in the conversation before renewal, not just at it.',
    tech: ['vds', 'rls'],
    ask: [
      ['Where do the tiles come from?', 'VizQL Data Service queries, as the signed-in user, on the “Kyndryl - Infrastructure Operations” published data source — the same one behind the dashboard and the Pulse metrics. Row-level security applies.'],
      ['Is this real Kyndryl data?', 'No — consistent sample data for one customer (Crestline Partners), published to Tableau Cloud. The capacity forecast rows stand in for Kyndryl’s planning model.']
    ]
  })),
  F('holiday', 'core', null, (p) => ({
    title: 'Holiday capacity: 10 more virtual servers',
    where: 'Home → What needs attention',
    do: 'Point at the forecast chart: actual in black, forecast in Kyndryl red, peaking at ~94% on Dec 21 against the 75% headroom target (last year hit 92%). Then the four ways to act: Explore in Tableau Pulse · Open the capacity dashboard · Ask the assistant · Request 10 servers from Kyndryl (prefilled with the forecast). Share to Slack / Teams sends it to the team.',
    say: 'Kyndryl saw the peak coming three weeks out — and the customer can approve the fix in one click.',
    money: 'Proactive capacity is the managed-services value story: the outage that didn’t happen, and a change request with the data attached.',
    beats: [
      ['What’s happening', `“Availability is above SLA, spend is on budget — but ${p.first}’s holiday demand is coming.”`],
      ['What needs attention', '“The forecast puts Hybrid Cloud Compute at 94% on December 21st. Last year it hit 92% and checkout slowed. Fifty servers keep it under 75% — that’s ten more.”'],
      ['What you can do next', '“Explore it in Pulse, open the dashboard, ask the assistant — or send the request to Kyndryl with the numbers already in it.”']
    ],
    tech: ['vds', 'pulse', 'rls', 'portal'],
    ask: [
      ['How is “10 servers” calculated?', 'Virtual Servers Required = provisioned servers × forecast utilization ÷ 75% headroom target, rounded up: 40 × 93.75% ÷ 75% = 50 at the Dec 21 peak, so 10 more. It’s a field in the data source, so the dashboard, the Pulse metric and this card agree.'],
      ['Is the request real?', 'In the demo it’s logged on the server with a reference number (or shared to Slack / Teams). In production it would open a change in Kyndryl’s ITSM tool.']
    ]
  })),
  F('aiUsage', 'core', null, (p) => ({
    title: 'AI usage & spend: snapshots become history',
    where: 'Home → AI spend alert → See AI usage & spend',
    do: 'From the AI spend alert (26% over budget in November), open AI Usage & Spend. Left: today’s snapshot — what each MuleSoft connector reported for one day. Right: the same data as 23 months of history in Tableau. Then compare providers (cost per 1M tokens), see the app driving the increase (Customer Service Copilot on Claude Sonnet), and scroll to the embedded Tableau dashboard. Ask Kyndryl for a spend review.',
    say: 'MuleSoft gets the usage out of every AI provider, every day. Tableau turns those snapshots into the trend, the comparison and the budget conversation.',
    money: 'AI spend governance as a Premium executive view — and a Kyndryl advisory conversation about model routing.',
    tech: ['mule', 'vds', 'embed', 'pulse', 'rls'],
    ask: [
      ['Can’t MuleSoft show trends itself?', 'MuleSoft can report on the data it moves — no argument. The point is where the history lives and who analyzes it: in Tableau it sits next to the infrastructure data, under the same security, with Pulse watching it and the executive dashboards on top.'],
      ['Are the connectors live?', 'No — sample data shaped like MuleSoft-collected usage (provider, model, application, business unit, tokens, requests, cost per day). No prompts or responses are collected.'],
      ['Which models?', 'OpenAI GPT-5.2 and GPT-5 mini, Anthropic Claude Opus / Sonnet / Haiku 5.5, Google Gemini 3 Pro / Flash. Prices are illustrative demo rates.']
    ]
  }), onlyAi),
  // ── AI ──────────────────────────────────────────────────────────────────
  F('attention', 'ai', 'Needs attention', () => ({
    title: 'Needs attention',
    where: 'Home',
    do: 'Point to Needs attention: each off-track row shows the issue, what’s expected and what’s driving it.',
    say: 'Pulse tells you what needs attention before you go looking.',
    tech: ['pulse', 'rls'],
    ask: [
      ['Where does this come from?', 'A Tableau Pulse Insight Brief over the metrics the user follows. The numbers and drivers come from Pulse’s insights platform; the Issue / Expected rows use only those facts.'],
      ['Is there an LLM?', 'Yes — built-in AI on the Einstein Trust Layer. It describes insights Tableau already computed and never analyzes raw data, so insights are deterministic. Included with Tableau+ and unmetered.'],
      ['Can “expected” be a real target?', 'Yes — Premium clients can set a goal on their own Pulse metric (Alerts & subscriptions → Create your own metric), and “Expected” becomes that goal.']
    ]
  })),
  F('attentionAct', 'ai', 'Act on an off-track metric', () => ({
    title: 'Act on an off-track metric',
    where: 'Home → Needs attention',
    do: 'On an off-track row, use the icons: Ask the Pulse Agent, Open dashboard, or Ask Kyndryl to act (prefilled with what Pulse found).',
    say: 'From “something’s wrong” to the next step in one click.',
    money: 'Every off-track metric becomes a conversation with Kyndryl — already filled in with the facts.',
    tech: ['pulse'],
    ask: [['Who wrote the message to Kyndryl?', 'The portal, from Pulse’s facts for that metric — no generated text.']]
  })),
  F('goals', 'money', 'Your own metric with a goal (Premium)', (p) => ({
    title: 'Set your own goal in Pulse',
    where: 'Peer Benchmarks (or Account menu → Alerts & subscriptions)',
    do: `${p.plan === 'standard' ? 'After upgrading, open' : 'Open'} Peer Benchmarks, click a service’s point on the chart → Set a goal, drag to the 75th percentile and click Set goal & follow. A “Your goals” card appears with the live value from Pulse — hover its (i) to show the Pulse REST API calls. (Or: Alerts & subscriptions → Create your own metric, pick any KPI, e.g. Service Availability at 99.97%.) Then show Needs attention: “Expected” is now ${p.first}’s goal. Clean up with the card’s ✕ or Presenter → Reset demo goals.`,
    say: 'Set the target once — Pulse tells you every week whether you’re on track to hit it.',
    money: 'A Premium feature: customer-set goals give Kyndryl a standing reason for the next service review — and a clear way to prove it delivered.',
    tech: ['pulseApi', 'pulse', 'rls'],
    beats: [
      ['The ask', `“${p.first} doesn’t just want to see the number — they want a target, and to know if they’re on track.”`],
      ['The click', '“One click, and it’s a real Tableau Pulse metric with their goal — Pulse tracks it from now on.”'],
      ['Under the hood', '“That was the Pulse REST API: the portal built a new metric definition straight from the data source, scoped it to this client, saved the goal and followed it — no analyst, no new dashboard.”']
    ],
    ask: [
      ['What just happened in Tableau?', 'Four Pulse REST API calls, as the user: POST /pulse/definitions (a new metric definition from the data source field, scoped to this client and service), POST /pulse/metrics:getOrCreate (their metric), PATCH /pulse/metrics/{id} (the goal) and POST /pulse/subscriptions (the follow). The card value is POST /pulse/insights/ban.'],
      ['Does it depend on metrics someone already built in Pulse?', 'No — it’s created from the published data source itself, so any KPI on the data source can become a client’s goal.'],
      ['Does the goal affect other clients?', 'No — the definition and metric are this client’s own, and other clients never see them. Shared metrics are never edited.'],
      ['How do I clean up after a demo?', 'The ✕ on the goal card, Delete in Alerts & subscriptions, or Presenter → Reset demo goals — each deletes only metrics this client created in the portal, in Tableau too.'],
      ['What does Pulse do with the goal?', 'It tracks progress to the goal; Pulse also offers Goal and Threshold Breakdown and Pace to Goal insights (Pace to Goal needs Tableau+ with Forecast on).']
    ]
  })),
  F('agent', 'ai', 'Ask the Pulse Agent', (p) => ({
    title: 'Ask the Pulse Agent',
    where: 'Top bar → Pulse Agent',
    do: 'Ask “How is Hybrid Cloud Compute Utilization trending?”, then click a follow-up chip; point at the insight cards and trend chart. Pick AI usage and ask “What is driving AI Token Spend?”.',
    say: 'Answers in plain language — from the same governed metrics as the dashboard.',
    money: 'Pulse AI is included with Tableau+ and unmetered — no tokens, no usage bill, however many questions clients ask.',
    tech: ['pulse', 'rls'],
    ask: [
      ['Is there an LLM?', 'Yes — built-in AI on the Einstein Trust Layer. It describes insights Tableau already computed; it never analyzes raw data, so insights are deterministic.'],
      ['What can it see?', `Only the Pulse metrics ${p.first} follows, under the same data security as the dashboards.`],
      ['How is it different from the Data Agent?', 'The Pulse Agent answers from the governed Pulse metrics the user follows: unmetered with Tableau+. The Data Agent (chat bubble) uses Tableau MCP and your own LLM to ask anything of the data source.']
    ]
  })),
  F('mcpAgent', 'ai', 'Data Agent (Tableau MCP)', (p) => ({
    title: 'Data, agents and workflows over MCP',
    where: 'Chat bubble, bottom-right of every page',
    do: 'Open the chat bubble (or Ask the assistant on the holiday card) and use the suggested questions: (1) “Which service had the highest capacity utilization last month?” — data over MCP. (2) “How is my Hybrid Cloud Compute Utilization trending?” — the Data Agent calls Tableau Pulse’s own AI agent over MCP. (3) “Which application is driving our AI token spend?” — it proposes a next step; click it to send the request to Kyndryl. Expand the tool calls: each is tagged Data, Agent or Workflow. Then click Share to send the whole conversation to the client’s Slack channel (or preview it in Teams). Switch client and ask again: different numbers.',
    say: 'Any AI agent gets governed Tableau data, Tableau’s own agents, and a path to action — all with each client’s security intact.',
    money: 'Ask-anything AI as a premium portal feature, without copying client data into an AI platform.',
    tech: ['mcp', 'vds', 'pulse', 'rls'],
    ask: [
      ['What is MCP?', 'Model Context Protocol: the open standard for giving AI agents tools. Tableau’s MCP server exposes data tools (metadata, VizQL queries, view images, search) and Pulse’s AI agent.'],
      ['Agent to agent?', 'Yes — for “why” questions the Data Agent calls generate-pulse-insight-brief, Tableau Pulse’s agent, over MCP, and cites the drivers Pulse found.'],
      ['Are the workflows over MCP?', 'The agent proposes the action; the portal runs it when the user clicks (ask Kyndryl to act, a Tableau subscription via REST, or the dashboard filtered). Tableau MCP also has write tools (run flows, extract refresh tasks, publish) — not enabled on this read-only server.'],
      ['Whose data can it see?', `Only ${p.first}’s. The portal passes ${p.first}’s own Tableau session to the MCP server (passthrough auth), so every call runs as ${p.first}. Search results are also limited to ${p.first}’s dashboards and data sources.`],
      ['Which LLM?', 'Any — this demo uses OpenAI. Unlike Pulse AI, it’s metered by the model provider.'],
      ['Can it change anything?', 'Not in Tableau — read-only tools only, and 3 questions per chat.']
    ]
  })),
  F('agentSource', 'ai', 'Pulse Agent data-source picker', () => ({
    title: 'Switch data sources',
    where: 'Pulse Agent',
    do: 'Pick Transportation and ask “What is driving Freight Cost?” — only the Transportation metrics are in play.',
    say: 'One agent, scoped to the data you choose.',
    tech: ['pulse'],
    ask: [['Why separate sources?', 'Each source is its own conversation, so answers never mix metrics from different data.']]
  }), onlyElena),
  F('selectionAgent', 'ai', 'Ask the Pulse Agent about a selection', () => ({
    title: 'Ask about what you selected',
    where: 'Any dashboard',
    do: 'Select marks on a chart, then Ask the Pulse Agent — the question is written from your selection.',
    say: 'Point at the data, ask why.',
    tech: ['embed', 'pulse'],
    ask: [['How is the question built?', 'From the selected marks’ fields and values, read through the Embedding API.']]
  })),
  F('explain', 'ai', 'Explain this', (p) => ({
    title: 'Explain this',
    where: p.transport ? 'Transportation (or Infrastructure)' : 'Infrastructure or AI Usage & Spend',
    do: p.transport
      ? 'Select a few lanes or carriers → Explain this → click a follow-up to act.'
      : 'Select a few services on a chart (e.g. Hybrid Cloud Compute on the capacity forecast) → Explain this → click a follow-up to act.',
    say: 'See something on a dashboard? Get the why — and act on it — without leaving the page.',
    money: 'Every explanation ends in a next step — Continue in the Pulse Agent, or a request to Kyndryl.',
    tech: ['pulse', 'embed'],
    ask: [['What did it just do?', 'Asked Pulse about the selected marks using only the Pulse metrics the user follows on that dashboard’s data source, and showed the answer beside the dashboard.']]
  })),
  F('tableauAgent', 'ai', 'Tableau Agent in the dashboard', () => ({
    title: 'Tableau Agent in the dashboard',
    where: 'Dashboard header → Ask Tableau Agent',
    do: 'Open Ask Tableau Agent inside the embedded dashboard and ask about a chart.',
    say: 'Conversational analytics right inside the viz.',
    tech: ['embed', 'pulse'],
    ask: [['Does it always work?', 'It needs Tableau Agent enabled and licensed for the site — check before demoing; this site reported it as not licensed earlier.']]
  })),
  // ── Traditional BI ──────────────────────────────────────────────────────
  F('dataDetails', 'bi', 'Data Details (data catalog)', (p) => ({
    title: 'Data Details: the catalog behind the dashboard',
    where: 'Dashboard header → Data Details',
    do: 'Open Data Details: workbook, owner and view count, data source (Live/Extract, certified), lineage, then the fields used in this view. Expand a calculated field to show its formula; search the fields.',
    say: 'Every number is traceable: which data, which fields, how it’s calculated, who owns it.',
    money: 'A self-service catalog customers can browse without asking Kyndryl what a field means.',
    tech: ['embed', 'meta', 'rest'],
    ask: [
      ['Where does this come from?', 'Two halves, merged: the Embedding API (the view’s data sources and fields, in the browser) and the Metadata API + REST API (lineage, descriptions, formulas, certification, warnings), queried on the server as the signed-in user.'],
      ['Can clients see other clients’ content?', `No — every call runs with ${p.first}’s own Tableau session, so it only returns content ${p.first} has permission to see.`],
      ['Where do the plain-language definitions come from?', 'Field descriptions set on the published data source in Tableau. They appear here, in Tableau and in Pulse automatically.']
    ]
  })),
  F('vi', 'bi', 'Infrastructure dashboard', (p) => ({
    title: 'The infrastructure dashboard',
    where: 'Infrastructure',
    do: `Open Infrastructure. Point out: ${p.focus}`,
    say: 'The same governed numbers as the briefing — now explorable: forecast, availability, mainframe, spend, peers.',
    money: 'Shared, trusted visibility is what wins renewals and expansions.',
    tech: ['embed', 'pulse', 'rls'],
    ask: [['Where do the charts come from?', 'One published data source, “Kyndryl - Infrastructure Operations”. The Pulse metrics, the home briefing and the feeds use it too, so they agree.']]
  })),
  F('early', 'bi', 'Early-stage notice', () => ({
    title: 'Honest about early data',
    where: 'Infrastructure',
    do: 'Point to the early-stage notice: about four months of history, so no year-over-year comparisons yet.',
    say: 'The portal never overstates what the data can show.',
    tech: ['portal'],
    ask: [['When does it go away?', 'Automatically once the client has more than six months of history.']]
  }), () => 'Not in the Kyndryl demo'),
  F('filters', 'bi', 'Filter bar', () => ({
    title: 'Filter the dashboard',
    where: 'Infrastructure',
    do: 'Use the Service Tower and Service filters; Reset clears them. The URL keeps the filters.',
    say: 'Your filters, your brand — Tableau underneath.',
    tech: ['embed', 'rls'],
    ask: [['Are those filters Tableau’s?', 'Yes — the portal drives the dashboard’s own Tableau filters through the Embedding API, and only lists values the user is allowed to see.']]
  })),
  F('scorecard', 'bi', 'Service scorecard', () => ({
    title: 'Service scorecard',
    where: 'Infrastructure',
    do: 'Click a scorecard row — the dashboard filters to that service.',
    say: 'A portal table built from the dashboard’s own data.',
    tech: ['embed'],
    ask: [['Is it a separate query?', 'No — it reads the summary data Tableau already computed for the dashboard, so it can’t disagree with the charts.']]
  })),
  F('engagements', 'bi', 'Managed services → dashboard', () => ({
    title: 'Jump to a service',
    where: 'Infrastructure → Services Kyndryl manages for you',
    do: 'Click a service card — the dashboard scrolls up, filtered to it.',
    say: 'From the list to the numbers in one click.',
    tech: ['embed'],
    ask: [['Where do the cards come from?', 'The customer’s managed-service list, limited to what the user is allowed to see.']]
  })),
  F('contextNav', 'bi', 'Explore AI usage from a selection', () => ({
    title: 'From a service to the AI spend behind it',
    where: 'Infrastructure → AI Usage & Spend',
    do: 'Select AI Platform Services on a chart and follow Explore AI token usage & spend.',
    say: 'From the platform Kyndryl runs to what the models on it cost.',
    tech: ['embed', 'portal'],
    ask: [['Why only for some customers?', 'The link only appears if the customer’s subscription includes the AI usage page — checked on the server.']]
  }), onlyAi),
  F('transportFilters', 'bi', 'Transportation filters', () => ({
    title: 'Investigate the savings',
    where: 'Transportation',
    do: 'Filter by Carrier or Savings & Optimization Initiative; walk realized savings, freight cost and savings by initiative.',
    say: 'Don’t just report value — let clients explore how it was created.',
    money: 'Savings the client can verify justify extending the program — and its fees.',
    tech: ['embed', 'rls'],
    ask: [['Do these reconcile with the Infrastructure dashboard?', 'Not automatically — they are separate data sources in this demo. Don’t claim they reconcile.']]
  }), onlyElena),
  F('drill', 'bi', 'Invoice drill-down & search', () => ({
    title: 'See the transactions',
    where: 'Transportation',
    do: 'Select Outstanding in Invoice Status Breakdown to see the invoices; or search an invoice number.',
    say: 'Move from an insight to the transactions behind it.',
    tech: ['embed', 'rls'],
    ask: [['How does the drill-down work?', 'With actions built into the Tableau workbook; the invoice search applies a Tableau filter through the Embedding API.']]
  }), onlyElena),
  F('views', 'bi', 'Saved views', () => ({
    title: 'Save a view',
    where: 'Dashboard header → Views',
    do: 'Set a filter, save it as a view and make it the default — it opens that way next time.',
    say: 'Each client sees the dashboard the way they like it.',
    tech: ['embed'],
    ask: [['Where are views stored?', 'In Tableau, as the user’s custom views — so they follow the user, not the browser.']]
  })),
  F('export', 'bi', 'Export (PDF, PowerPoint, data)', () => ({
    title: 'Export',
    where: 'Dashboard header → Export',
    do: 'Export to PDF or PowerPoint, preview a sheet’s data, or download a crosstab.',
    say: 'Board-ready in one click.',
    tech: ['embed', 'rls'],
    ask: [['Is it the same data?', 'Yes — Tableau produces the export from the user’s own view, with the same data security.']]
  })),
  F('share', 'bi', 'Share link + QR', () => ({
    title: 'Share a view',
    where: 'Export → Share',
    do: 'Create a secure link (with filters) and its QR code.',
    say: 'Share exactly what you’re looking at.',
    tech: ['embed'],
    ask: [['Does the link expose data?', 'No — the person opening it signs in as themselves and sees it with their own data access.']]
  })),
  F('subscribe', 'bi', 'Email subscriptions', () => ({
    title: 'Subscribe',
    where: 'Dashboard header → Subscribe',
    do: 'Schedule the dashboard by email (weekly, PDF).',
    say: 'The dashboard comes to them.',
    money: 'A weekly email keeps Kyndryl’s service in front of the customer.',
    tech: ['rest', 'rls'],
    ask: [['Will the email show other clients’ data?', 'No — Tableau renders each email as that user.']]
  })),
  F('actions', 'bi', 'Act on a selection (Slack, schedule, download)', () => ({
    title: 'Act on what you see',
    where: 'Any dashboard',
    do: 'Select marks: Share to Slack / Teams, Ask Kyndryl to act, or Download rows.',
    say: 'Every insight leads somewhere — to a person, a meeting or a spreadsheet.',
    money: 'Ask Kyndryl to act turns a chart into a change request with the data attached.',
    tech: ['embed'],
    ask: [['Is Slack connected?', 'When the server has a Slack bot token, yes — the post goes to the customer’s channel or a DM. Teams is a mocked preview.']]
  })),
  F('reports', 'bi', 'Reports library & favorites', () => ({
    title: 'Reports library',
    where: 'Reports',
    do: 'Show every report the client can open; star one; open it.',
    say: 'New reports appear as soon as Kyndryl publishes them.',
    money: 'Every new report Kyndryl publishes adds value to the subscription — with no portal release.',
    tech: ['rest', 'embed'],
    ask: [['Where do favorites live?', 'In Tableau — so they follow the user into Tableau too.']]
  })),
  F('feeds', 'bi', 'Data feeds → Google Sheets', () => ({
    title: 'Live data in a spreadsheet',
    where: 'Account menu → Data feeds',
    do: 'Click Open in Google Sheets and paste in A1 (use the deployed site — Google can’t reach localhost).',
    say: 'Governed, always-current data where your clients already work.',
    money: 'A live data feed is a natural add-on to sell.',
    tech: ['vds', 'rls'],
    ask: [['Is the spreadsheet a copy?', 'No — it’s a live query against the same governed data source, under the same data security.']]
  })),
  F('alerts', 'bi', 'Alerts & followed metrics', () => ({
    title: 'Alerts & subscriptions',
    where: 'Account menu → Alerts & subscriptions',
    do: 'Show email subscriptions and followed Pulse metrics; follow a new one.',
    say: 'Clients choose what they’re told about.',
    tech: ['rest', 'pulse'],
    ask: [['Where are follows stored?', 'In Tableau Pulse — following a metric also drives the Pulse Agent and Needs attention.']]
  })),
  F('help', 'bi', 'Help & KPI definitions', () => ({
    title: 'KPI definitions',
    where: 'Footer → Help & KPI definitions',
    do: 'Show how each KPI is defined.',
    say: 'Everyone reads the numbers the same way.',
    tech: ['portal'],
    ask: [['Who maintains these?', 'Kyndryl — they mirror the governed definitions in the published data source.']]
  })),
  // ── Data monetization ───────────────────────────────────────────────────
  F('lock', 'money', 'Locked Premium tile', () => ({
    title: 'The Premium moment',
    where: 'Infrastructure',
    do: 'Scroll to the blurred benchmarks tile: “Unlock Peer Benchmarks — $5/month”. Click What’s included.',
    say: 'Clients see what they’re missing — right where they work.',
    money: 'The upsell lives inside the product, not in a sales email.',
    tech: ['portal', 'embed'],
    ask: [['Is the lock security?', 'It’s the upsell moment — the real enforcement is on the server, which gives Standard clients no Premium data.']]
  }), onlyStandard),
  F('upgrade', 'money', 'Live upgrade to Premium', () => ({
    title: 'Upgrade to Premium — live',
    where: 'What’s included → Confirm upgrade',
    do: 'Confirm upgrade: the tile unlocks, the badge turns Premium and Peer Benchmarks opens.',
    say: 'Clients upgrade themselves, right inside the experience.',
    money: 'A Standard client becomes Premium in one click ($5/month in this demo): benchmarks, their own Pulse goals and build-your-own reports. Resets when you sign out.',
    tech: ['portal', 'jwt'],
    ask: [['What changed when they upgraded?', 'The session became Premium on the server; the next Tableau token carries subscription tier = Premium. Sign out to reset.']]
  }), onlyStandard),
  F('benchmarks', 'money', 'Peer Benchmarks page', (p) => ({
    title: 'Peer Infrastructure Benchmarks',
    where: 'Peer Benchmarks',
    do: `${p.plan === 'standard' ? 'After upgrading, open' : 'Open'} Peer Benchmarks: the percentile gauge, the trend over time and where each service stands. Click a service’s point → Explain this, Ask Kyndryl to act, or Set a goal (creates the client’s own Pulse metric through the Pulse REST API — see “Your own metric with a goal”).`,
    say: 'Your dashboard tells you how you did against your SLA. Benchmarks tell you how you did against environments like yours.',
    money: 'Peer comparison only Kyndryl can provide across the estates it runs — sold as a Premium tier.',
    tech: ['vds', 'pulseApi', 'rls', 'portal'],
    beats: benchmarkBeats(p),
    ask: benchmarkAsk
  }), (p) => (p.plan === 'premium' || p.plan === 'standard' ? null : 'Premium')),
  F('build', 'money', 'Build your own report', () => ({
    title: 'Build your own report',
    where: 'Reports → Build your own report',
    do: 'Drag a few fields onto the canvas; close with Tableau’s ✕.',
    say: 'Clients answer their own questions — on governed data.',
    money: 'Self-service authoring as a Premium feature.',
    tech: ['author', 'rls'],
    ask: [['Can they see other clients’ data while authoring?', 'No — the authoring token carries the same user attributes.']]
  }), onlyPremium),
  F('refresh', 'bi', 'Refresh data on demand', () => ({
    title: 'Refresh the data on demand',
    where: 'Dashboard header → Refresh data',
    do: 'Click Refresh data. The panel shows each Tableau REST call: the refresh request is accepted with a job ID, the job runs, and the dashboard reloads the new data.',
    say: 'Users get fresh data when they need it — not only when a schedule says so.',
    tech: ['rest', 'embed'],
    ask: [
      ['What did it just call?', 'Tableau REST “Update Data Source Now” (POST /datasources/{id}/refresh, scope tableau:tasks:run) on the dashboard’s published data source, then “Query Job” (GET /jobs/{id}) until it finishes, then the Embedding API’s refreshDataAsync().'],
      ['Can any user refresh?', 'Tableau only allows the data source owner, a project leader or an admin. The portal checks the user is entitled to the dashboard, then makes the call as the owner — the client never gets those rights.'],
      ['What if a refresh is already running?', 'The portal shows the running job instead of starting another; Tableau also rejects duplicates (“already in queue”).']
    ]
  })),
  F('customize', 'money', 'Customize a template', (p) => ({
    title: 'Customize a Kyndryl template',
    where: 'Dashboard header → Customize',
    do: 'On Infrastructure, click Customize: the same dashboard opens in the Tableau editor. Add a field to a chart or a new sheet, then File → Save As to keep your own version. Close with Tableau’s ✕.',
    say: 'Start from what Kyndryl built, make it yours — without opening a ticket.',
    money: 'Templates for everyone; customization as a Premium feature.',
    tech: ['author', 'rls'],
    ask: [
      ['Does it change the template for everyone?', 'No — Save As writes the customer’s own copy; the Kyndryl template stays as published.'],
      ['Can they see other clients’ data while editing?', `No — the editor’s token carries ${p.first}’s user attributes, so the same row-level security applies.`],
      ['Where does the copy go?', 'Into a Tableau project the user is allowed to publish to; it then appears in Reports like any other view they can see.']
    ]
  }), onlyPremium),
  F('contact', 'money', 'Contact your Kyndryl team', () => ({
    title: 'Talk to Kyndryl',
    where: 'Contact Kyndryl',
    do: 'Open Contact Kyndryl: the customer’s client partner, with a topic (Capacity request, Request a change, AI usage & spend…) and message.',
    say: 'Your Kyndryl team is one click away.',
    money: 'Every insight in the portal can start a change request or an advisory conversation.',
    tech: ['portal'],
    ask: [['Is this sent anywhere?', 'In the demo it’s logged on the server with a reference number.']]
  })),
  F('activity', 'money', 'Activity log', () => ({
    title: 'See how clients use the portal',
    where: 'Account menu → Activity log',
    do: 'Open the Activity log: sign-ins, exports, shares, upgrades and Pulse Agent / Data Agent questions.',
    say: 'Kyndryl sees which customers engage — and which need a call.',
    money: 'Usage signals show who to upsell and who is at risk of churning.',
    tech: ['portal'],
    ask: [['Is this Tableau data?', 'No — the portal’s own log. Tableau-side usage is in Tableau Cloud’s Admin Insights.']]
  }), () => 'Demo owner only (hidden from sign-in)'),
  // ── In every script ─────────────────────────────────────────────────────
  F('info', 'core', null, () => ({
    title: 'Why Tableau, on every surface',
    where: 'Any (i)',
    do: 'Hover an (i): freshness, source, data security — and why Tableau helps there.',
    say: 'Every number has a source you can trust.',
    tech: ['portal'],
    ask: [['Do clients see these?', 'Yes — they’re written for clients; the Why Tableau part is the value story.']]
  })),
  F('security', 'core', null, (p) => ({
    title: 'Secure personalization at scale',
    where: 'Sign-in page (or ⌥1–⌥9)',
    do:
      p.role === 'exec'
        ? 'Switch to Maya Chen (cloud infrastructure manager): same dashboards and briefing, but only her four services — no mainframe, network or security.'
        : `Point out what ${p.first} can’t see (mainframe, network, security), then switch to Priya Raman — same company, every service tower.`,
    say: 'One portal, every role — the CIO and the practitioner each see exactly their scope.',
    money: 'Every new Kyndryl customer is a configuration change on the same app — not a new build.',
    tech: ['rls', 'jwt'],
    ask: [
      ['How is each client isolated?', 'Each user’s JWT carries client name, service tower and service; filters on the published data sources apply them everywhere — dashboards, Pulse, the briefing and feeds.'],
      ['How do you add a new client?', 'Add the users with their attributes to the portal’s user store and create them in Tableau. No new dashboards.']
    ]
  }))
];

function benchmarkBeats(p) {
  return [
    ['Against the SLA', `“${p.first}’s dashboard shows results against SLA. Useful — but is that good, or do environments like theirs do better?”`],
    ['Against peers', '“Benchmarks answer that: the percentile is the share of comparable, anonymized Kyndryl-managed environments they outperform. Read the headline — 30th means behind 70 of every 100.”'],
    ['Why it matters', `“Now ${p.first} knows which service to invest in first, and what to tell the CFO.”`],
    ['Where Kyndryl comes in', '“Only Kyndryl can show what the top performers do differently — that’s the next modernization project.”']
  ];
}
const benchmarkAsk = [
  ['What does “where you stand among peers” mean?', 'Kyndryl compares each service with anonymized environments it manages in the same industry. 70th percentile = better results than 70 out of 100 peers; 50th is the median.'],
  ['Why would the customer care?', 'Hitting SLA doesn’t mean the result is good — 99.95% sounds fine unless peers run at 99.99%. Benchmarks justify the spend to the CFO and show where the next dollar pays off most.'],
  ['Is the Benchmarks page a Tableau dashboard?', 'No — Kyndryl’s own design (d3), fed by the same governed data source through VizQL Data Service, queried as the user.'],
  ['What does Set a goal do in Tableau?', 'It calls the Pulse REST API as the user: creates a new metric definition from the Benchmark Percentile field, scoped to this client and service; creates their metric; saves the goal; and follows it. The “Your goals” card shows Pulse’s live value.']
];

// Plain-English: what the audience will see — for presenters who have never seen the portal.
const ABOUT = {
  "signin": "Pick a person — you’re in. No password, no Tableau login.",
  "hood": "The secure token behind the sign-in.",
  "attention": "Pulse flags the metrics going the wrong way.",
  "attentionAct": "One click to ask why, open the dashboard or ask Kyndryl to act.",
  "briefing": "Home: what’s happening, what needs attention, what to do next.",
  "holiday": "The holiday forecast: 10 more virtual servers, and four ways to act.",
  "aiUsage": "MuleSoft-collected AI token snapshots become history in Tableau.",
  "goals": "Premium: the client sets a goal on any KPI — the portal creates a real Pulse metric for them through the Pulse REST API, sets the goal and follows it.",
  "agent": "Pulse Agent: ask in plain English, answered from the client’s Pulse metrics.",
  "mcpAgent": "Data Agent (chat bubble): data, Pulse’s agent and next-step actions, all over MCP, as the user.",
  "agentSource": "Choose which metrics the Pulse Agent uses.",
  "selectionAgent": "Select data on a chart, ask the Pulse Agent about it.",
  "explain": "Select a data point in a dashboard → Pulse explains it.",
  "tableauAgent": "Tableau’s AI inside the dashboard (needs a license).",
  "vi": "Capacity forecast, availability, mainframe, spend and peers in one dashboard.",
  "dataDetails": "A catalog of the data behind the dashboard: sources, lineage, field definitions.",
  "early": "Banner for a brand-new client with little history.",
  "filters": "Dropdowns that filter every chart at once.",
  "scorecard": "Service summary table; click a row to filter.",
  "engagements": "Click a service to jump to it on the dashboard.",
  "contextNav": "Click AI Platform Services → open AI Usage & Spend.",
  "transportFilters": "Freight cost and savings, filtered by carrier or initiative.",
  "drill": "Click a bar to see the invoices behind it.",
  "views": "Save filters as a view that opens by default.",
  "export": "PDF, PowerPoint, image or the data.",
  "share": "A secure link and QR code to this exact view.",
  "subscribe": "Email the dashboard on a schedule.",
  "actions": "Select data → Slack / Teams, ask Kyndryl to act, or download.",
  "reports": "Every report the client can open, with favorites.",
  "feeds": "Live data in Google Sheets or Excel.",
  "alerts": "Manage email subscriptions and followed metrics.",
  "help": "What each KPI means.",
  "lock": "Premium chart blurred: “Unlock — $5/month”.",
  "upgrade": "Upgrade on the spot; the blur lifts. Sign out to reset.",
  "benchmarks": "How each service compares with similar Kyndryl-managed environments.",
  "build": "Clients build their own charts in Tableau.",
  "customize": "Premium: open a Kyndryl dashboard in the editor and save your own version.",
  "refresh": "Refresh the dashboard’s data now, not on a schedule.",
  "contact": "Message the customer’s Kyndryl client partner.",
  "activity": "Kyndryl sees what customers do in the portal.",
  "info": "Blue (i) icons: where the data comes from, why Tableau.",
  "security": "Switch users: same dashboards, different data."
};
const OPTIONAL = FEATURES.filter((f) => f.group !== 'core');
// The core story, used until the presenter picks their own.
const RECOMMENDED = ['attention', 'attentionAct', 'agent', 'mcpAgent', 'agentSource', 'explain', 'vi', 'filters', 'scorecard', 'contextNav', 'dataDetails', 'actions', 'subscribe', 'benchmarks', 'goals', 'customize', 'contact'];

const Chip = ({ k }) => (
  <span className="tech-chip" style={{ '--c': TECH[k].color }} title={TECH[k].note}>
    <i aria-hidden="true" />
    {TECH[k].label}
  </span>
);

export default function DemoGuide() {
  const [params, setParams] = useSearchParams();
  const persona = PERSONAS.find((x) => x.id === params.get('p')) || PERSONAS[0];
  // Selected features (default: the recommended set). Sign-in, under the hood, the (i) popovers and the data
  // security switch are in every script.
  const selected = new Set(params.has('f') ? params.get('f').split(',').filter(Boolean) : RECOMMENDED);
  const save = (p, set) => setParams({ p, f: [...set].join(',') }, { replace: true });
  const toggle = (id) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    save(persona.id, next);
  };
  const setGroup = (group, on) => {
    const next = new Set(selected);
    for (const f of OPTIONAL.filter((x) => x.group === group)) on ? next.add(f.id) : next.delete(f.id);
    save(persona.id, next);
  };
  const available = (f) => !f.unavailable?.(persona);
  const included = (f) => available(f) && (f.group === 'core' || selected.has(f.id));
  const steps = FEATURES.filter(included).map((f) => ({ ...f.build(persona), group: f.group, id: f.id, about: ABOUT[f.id] }));
  const showMoney = OPTIONAL.some((f) => f.group === 'money' && included(f));
  const minutes = Math.max(3, Math.round(steps.length * 0.75));

  return (
    <div className="frame">
      <div className="page">
        <header className="topbar" style={{ gridTemplateColumns: 'auto 1fr auto' }}>
          <Brand to="/login" />
          <span />
          <div style={{ display: 'flex', gap: 8 }}>
            <Link className="btn btn-ghost btn-sm" to="/guide/slack">
              <SlackLogo size={16} />
              Slack setup
            </Link>
            <Link className="btn btn-dark btn-sm" to="/login">
              Open the portal
              <Icon name="arrowRight" />
            </Link>
          </div>
        </header>
        <main className="container guide">
          <section className="guide-hero">
            <div className="kicker">Presenter guide</div>
            <h1>Proactive, shared visibility into the environment Kyndryl runs</h1>
            <p className="lead">A step-by-step script for demoing the Kyndryl client portal (Crestline Partners) — holiday capacity planning first, AI usage &amp; spend second.</p>
            <ol className="guide-how">
              <li>
                <b>Pick a person.</b> Priya (CIO) sees everything; Maya (practitioner) sees only her services.
              </li>
              <li>
                <b>Tick what you want to show.</b> Each option says what the audience will see.
              </li>
              <li>
                <b>Follow the script.</b> Every step tells you what it is, what to click and what to say.
              </li>
              <li>
                <b>Showing Slack?</b> Do the <Link to="/guide/slack">Slack setup</Link> first for each person you&apos;ll demo.
              </li>
            </ol>
          </section>

          <section className="guide-personas" aria-label="Who to sign in as">
            <div className="kicker">1 · Who you’ll sign in as</div>
            <div className="persona-grid">
              {PERSONAS.map((p) => (
                <button key={p.id} type="button" className={`pcard${p.id === persona.id ? ' is-picked' : ''}`} onClick={() => save(p.id, selected)} aria-pressed={p.id === persona.id}>
                  <div className="pcard-head">
                    <span className={`pcard-role is-${p.role}`} title={ROLE[p.role].label}>
                      <Icon name={ROLE[p.role].icon} />
                    </span>
                    <div>
                      <b>{p.name}</b>
                      <span>{p.company}</span>
                      <span className={`pcard-plan is-${p.plan}`}>
                        <Icon name={PLAN[p.plan].icon} />
                        {PLAN[p.plan].label}
                      </span>
                    </div>
                  </div>
                  <p>
                    <b>{ROLE[p.role].label}.</b> {p.story}
                  </p>
                </button>
              ))}
            </div>
          </section>

          <section className="guide-features" aria-label="Features to show">
            <div className="features-head">
              <div className="kicker">2 · Features to show</div>
              <div className="features-presets">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => save(persona.id, new Set(RECOMMENDED))}>
                  Recommended
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => save(persona.id, new Set(OPTIONAL.map((f) => f.id)))}>
                  Everything
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => save(persona.id, new Set())}>
                  Clear
                </button>
              </div>
            </div>
            <div className="feature-groups">
              {GROUPS.map((g) => {
                const items = FEATURES.filter((f) => f.group === g.key && f.label);
                const opt = items.filter(available);
                const allOn = opt.length > 0 && opt.every((f) => selected.has(f.id));
                return (
                  <div key={g.key} className={`fgroup is-${g.key}`}>
                    <div className="fgroup-head">
                      <Icon name={g.icon} />
                      <span>
                        <b>{g.label}</b>
                        <small>{g.note}</small>
                      </span>
                      <button type="button" className="fgroup-all" onClick={() => setGroup(g.key, !allOn)}>
                        {allOn ? 'None' : 'All'}
                      </button>
                    </div>
                    {items.map((f) => {
                      const reason = f.unavailable?.(persona);
                      const on = !reason && selected.has(f.id);
                      return (
                        <label key={f.id} className={`fopt${reason ? ' is-off' : ''}`}>
                          <input type="checkbox" checked={on} disabled={Boolean(reason)} onChange={() => toggle(f.id)} />
                          <span>
                            {f.label}
                            <em>{ABOUT[f.id]}</em>
                          </span>
                          {reason && <small>{reason}</small>}
                        </label>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </section>

          <section aria-label="Script">
            <div className="script-head">
              <div className="kicker">3 · Your script</div>
              <h2>
                {persona.name} · {steps.length} steps · ~{minutes} min
              </h2>
            </div>
            <ol className="scenes">
              {steps.map((s, i) => (
                <li key={s.id} className="scene">
                  <div className="scene-n">{i + 1}</div>
                  <div className="scene-body">
                    <div className="scene-head">
                      <h2>
                        {s.title}
                        {s.group !== 'core' && <span className={`theme-tag is-${s.group}`}>{GROUPS.find((g) => g.key === s.group).label}</span>}
                      </h2>
                      <span className="scene-where">{s.where}</span>
                    </div>
                    {s.about && <p className="scene-about">{s.about}</p>}
                    <p className="scene-do">
                      <b>Do</b> {s.do}
                    </p>
                    <p className="scene-say">“{s.say}”</p>
                    {showMoney && s.money && (
                      <p className="scene-money">
                        <span>$</span>
                        {s.money}
                      </p>
                    )}
                    {s.beats && (
                      <div className="scene-beats">
                        <div className="kicker">Benchmarking talk track</div>
                        <ol>
                          {s.beats.map(([t, line]) => (
                            <li key={t}>
                              <b>{t}</b>
                              <span>{line}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                    <div className="scene-tech">
                      {s.tech.map((k) => (
                        <Chip key={k} k={k} />
                      ))}
                    </div>
                    <details className="scene-ask">
                      <summary>If they ask…</summary>
                      <dl>
                        {s.ask.map(([q, a]) => (
                          <div key={q}>
                            <dt>{q}</dt>
                            <dd>{a}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <details className="guide-legend guide-legend-fold">
            <summary className="kicker">Tableau tech key — for you, not the script</summary>
            <div className="legend-grid">
              {Object.keys(TECH).map((k) => (
                <div key={k}>
                  <Chip k={k} />
                  <span>{TECH[k].note}</span>
                </div>
              ))}
            </div>
          </details>

          <section className="guide-close">
            <h2>See it coming. Act on it together.</h2>
            <div className="close-grid">
              <div>
                <b>For Kyndryl</b>
                <span>Proactive service customers can see — plus Premium insights, AI spend governance and advisory upsell.</span>
              </div>
              <div>
                <b>For the CIO, CFO and practitioners</b>
                <span>One briefing: what’s happening, what needs attention, and a one-click path to action.</span>
              </div>
              <div>
                <b>For Tableau</b>
                <span>Embedded, secure, multi-tenant analytics with Pulse AI — one governed source of truth.</span>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
