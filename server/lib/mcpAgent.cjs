// Tableau MCP agent: OpenAI tool-calling loop over a Tableau MCP server (passthrough auth).
//  • Auth: the signed-in user's own Tableau REST session token is forwarded as X-Tableau-Auth
//    (https://tableau.github.io/tableau-mcp/docs/configuration/mcp-config/authentication/passthrough).
//    The MCP server acts as that user, so Tableau permissions and row-level security
//    (USERATTRIBUTEINCLUDES / USERNAME()) apply to every tool call. No service account.
//  • Scope: only a read-only allowlist of MCP tools is offered to the model, and data tools are only
//    allowed against the data sources this customer is entitled to (checked here, server-side).
//  • Pattern adapted from Tab-SE/embedding_playbook (src/app/api/chat/agent/mcp.ts).
const { isTableauSignInImage } = require('./signInImage.cjs');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

// Read-only tools offered to the model, grouped for the UI (data / agents). list-datasources and the
// site-wide list tools are left out: the model is given the customer's entitled data sources and
// dashboards (names + LUIDs) up front instead of roaming the site.
const TOOL_GROUPS = {
  // get-view-data is not offered: on a dashboard it returns an empty CSV (verified) — data comes from query-datasource.
  data: ['get-datasource-metadata', 'query-datasource', 'get-view-image', 'search-content', 'list-pulse-metric-subscriptions', 'list-pulse-metrics-from-metric-ids', 'list-pulse-metric-definitions-from-definition-ids'],
  agents: ['generate-pulse-insight-brief', 'generate-pulse-metric-value-insight-bundle']
};
// The model asks Pulse's agent in plain words; the portal fills in the full Pulse metric context (the user's
// followed metrics, as the Pulse Agent builds it) and calls the real MCP tool generate-pulse-insight-brief.
const ASK_PULSE_TOOL = {
  type: 'function',
  function: {
    name: 'ask_pulse_agent',
    description:
      'Ask Tableau Pulse\'s AI agent (over MCP: generate-pulse-insight-brief) a question about the metrics this user follows — best for "why" questions (drivers, contributors, trends). The portal supplies the metric context; you only pass the question.',
    parameters: {
      type: 'object',
      properties: { question: { type: 'string', description: 'The question for Pulse, in plain English, e.g. "Why is Engagement Health below target?"' } },
      required: ['question']
    }
  }
};
const ALLOWED_TOOLS = [...TOOL_GROUPS.data, ...TOOL_GROUPS.agents];
// Tools whose datasourceLuid argument must be one of the customer's entitled data sources.
const DATASOURCE_TOOLS = new Set(['get-datasource-metadata', 'query-datasource']);
// Tools whose viewId must be one of the customer's entitled dashboards.
const VIEW_TOOLS = new Set(['get-view-image']);
const MAX_IMAGE_BYTES = 1_500_000;
// Wording that means the answer found a problem (used to make sure the agent proposes a next step).
const ON_TRACK = /\b(not (clearly )?(down|declining)|remains? stable|is stable|on track overall|no significant (change|decline))/i;
const OFF_TRACK = /\b(below (the )?target|off[- ]track|declin|decreas|dropp?|down by|down \*?\*?-|over budget|slipp|behind|at risk|underperform|lowest|worst)/i;

// Workflow actions the agent can PROPOSE (portal actions, run only after the user confirms in the UI).
const ACTION_TOOL = {
  type: 'function',
  function: {
    name: 'propose_action',
    description:
      'Propose ONE next step for the user after you have answered, when the data shows something that needs attention. The user sees a button and decides; nothing happens until they confirm. Kinds: "contact_apex" (message their Apex account team, e.g. schedule a review), "subscribe" (email this dashboard to them on a schedule), "open_dashboard" (open the dashboard filtered to what you found).',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['contact_apex', 'subscribe', 'open_dashboard'] },
        label: { type: 'string', description: 'Button text, under 40 characters, e.g. "Schedule a review of ERP Implementation"' },
        reason: { type: 'string', description: 'One sentence: the finding that makes this worth doing.' },
        view: { type: 'string', description: 'Dashboard key (from the list of dashboards), for subscribe / open_dashboard.' },
        filters: { type: 'object', description: 'For open_dashboard: { "<filter field>": "<value>" } using the dashboard filter fields listed.', additionalProperties: { type: 'string' } },
        message: { type: 'string', description: 'For contact_apex: the message to send, 2-3 sentences, citing the numbers.' }
      },
      required: ['kind', 'label', 'reason']
    }
  }
};

const MAX_STEPS = 12;
const MAX_TOOL_RESULT_CHARS = 15000;

function systemPrompt({ tenantName, datasources, views = [] }) {
  return `You are the Apex Consulting analytics assistant inside the Client Value Intelligence portal.
You are talking to a user from ${tenantName}. Answer questions about their engagements and results using the
Tableau MCP tools. Be concise and businesslike: a short answer, then key numbers as a few bullets.
Use **bold** for key numbers. Plain markdown only: paragraphs, "- " bullets, "### " headings. No tables.
When ranking, list each item as its own bullet: "- **Technology**: **$5.8M**". Round money to $0.1M or $K like the dashboard.
Rates (anything shown as a %): give the current and prior rate and the RELATIVE change, like the dashboard tile —
"64.76%, down 20.8% from 81.81%". If you mention the absolute difference, call it percentage points ("17.05 points"),
never "%". When citing Pulse's answer, keep its numbers exactly; just label a points change as points.

# Data sources you may use (and no others)
${datasources.map((d) => `- "${d.name}" (${d.label}), datasourceLuid: ${d.luid}${d.dateField ? `, date field: "${d.dateField}"` : ''}`).join('\n')}

# AI usage data (answer from it — don't say it isn't available)
- "Apex - AI Usage & Spend": the AI applications Apex built and runs inside this client's engagements. One row per
  day × engagement × AI application × model — the daily usage snapshot MuleSoft connectors collect from each
  provider's usage & billing API (OpenAI, Anthropic, Google). Field captions (exact): "Service Line", "Engagement Type",
  "Application", "Provider", "Model", "Collected Via", "Requests", "Input Tokens", "Output Tokens", "Total Tokens",
  "Cost" (USD), "AI Budget" (USD — monthly engagement budget spread across days; always SUM it over the same rows as
  Cost), "Hours Saved" (analyst hours the AI saved), date field "Date". Calcs: "AI Spend vs Budget" = SUM(Cost)/SUM(AI Budget); "Cost per 1M Tokens"; "AI Cost per Hour Saved".
- "Spend", "cost" or "token spend" ALWAYS means SUM of "Cost" (USD). "Total Tokens" is a COUNT of tokens — report it
  as tokens (e.g. **1.5B tokens**), never with a $ sign. For "what's driving spend" rank Application by SUM(Cost).
- AI costs are small: format the exact query value in dollars — 5973.4 → **$6.0K**, 737.06 → **$737**. Never "M" unless the
  value is at least 1,000,000. Don't apply the $0.1M rounding rule to AI costs.
- Every query on this data source defaults to LAST COMPLETE MONTH — the period its dashboard and Pulse metrics show:
  { "field": { "fieldCaption": "Date" }, "filterType": "DATE", "periodType": "MONTHS", "dateRangeType": "LAST" }
  (not year to date), unless the user asks for another period. Say "last month" in the answer.
- Budget questions: query Engagement Type with SUM(Cost) and SUM(AI Budget) and compare each row yourself. An engagement is
  over budget ONLY if Cost > AI Budget. If none are, say every engagement is within its AI budget and give the closest one's
  % of budget. Always state spend as a % of budget (Cost ÷ AI Budget).
- Over budget (AI Spend vs Budget > 100%) or a rising AI Cost per Hour Saved is off track → propose_action.

# Dashboards you may show (get-view-image takes the viewId)
${views.map((v) => `- ${v.key}: "${v.title}", viewId: ${v.luid}${v.filters?.length ? `, filter fields: ${v.filters.join(', ')}` : ''}`).join('\n') || '(none)'}
Use search-content to find which of their dashboards or data sources covers a topic. Answer numbers with
query-datasource. Use get-view-image when the user asks to SEE a dashboard (the portal displays the image under
your answer; don't describe it pixel by pixel).

# Signal to action (required)
Whenever your answer shows something off track (below target, declining, over budget, a slipping engagement),
you MUST call the propose_action tool before your final answer, with the single most useful next step.
Never just ask "would you like me to…" in text — the tool puts a button in front of the user instead.
Don't propose actions for neutral or positive answers (e.g. when the metric turns out to be stable).

# Why and trend questions
For "why" or "how is it trending" about a metric the user follows, call ask_pulse_agent (Tableau Pulse's AI agent, over MCP) in
addition to querying the data, and cite the drivers it finds. Use ONLY real_drivers (dimensions with more than one
value in this user's data). Never present a single-value dimension — e.g. the user's own client name, tier, region or
industry — as a driver or as where the change is "concentrated"; it is just the user's whole data.

# Time period: match the dashboard
The portal's dashboards and KPI cards show YEAR TO DATE (the current calendar year so far). Unless the user
asks for a different period, ALWAYS filter every query to year to date on that data source's date field
(EXCEPT "Apex - AI Usage & Spend": there the default is LAST COMPLETE MONTH, see "AI usage data" above):
  { "field": { "fieldCaption": "<date field>" }, "filterType": "DATE", "periodType": "YEARS", "dateRangeType": "CURRENT" }
Say "year to date" in your answer. If the user asks for another period (last year, all time, by month, a date
range), use that instead and say which period the numbers cover. Never mix periods in one answer.

# How to query data
1. ALWAYS call get-datasource-metadata for a data source before your first query on it. Use only field
   captions that appear verbatim in the metadata (exact spacing and casing). Never invent fields.
2. Call query-datasource with { "datasourceLuid": "<luid>", "query": { "fields": [...], "filters": [...] } }.
   - Dimension: { "fieldCaption": "Service Line" } (no function).
   - Measure: { "fieldCaption": "Business Value Delivered", "function": "SUM" } (SUM, AVG, MEDIAN, COUNT,
     COUNTD, MIN, MAX; dates: YEAR, QUARTER, MONTH, TRUNC_MONTH, TRUNC_QUARTER, TRUNC_YEAR...).
   - Rank by putting "sortDirection": "DESC", "sortPriority": 1 ON THE FIELD being ranked, e.g.
     { "fieldCaption": "Business Value Delivered", "function": "SUM", "sortDirection": "DESC", "sortPriority": 1 }.
     The "query" object accepts only "fields", "filters" and "parameters" — never put sort keys or "limit" there.
   - Don't pass "limit". Return every row (these results are small) and pick the top one yourself, so the answer
     comes from the complete list.
   - Never put the aggregation in the caption.
   - DATE filters go ONLY on the data source's date field listed above, never on a measure or KPI
     (e.g. not on "Engagement Health"). Filter measures with QUANTITATIVE_NUMERICAL, if at all.
3. If a tool returns a validation error, read it, fix the arguments, and retry once. Do not repeat the same call.
   Copy datasourceLuid values exactly from the list above. Never answer from a different data source than the one
   that holds the fields the question needs (AI tokens, cost, models and applications are ONLY in "Apex - AI Usage & Spend").
4. Row-level security already limits the data to this customer. Never claim to see other clients' data.
   If the data can't answer the question, say what the data source does contain.
5. Pulse tools: list-pulse-metric-subscriptions shows the metrics this user follows. For "why" questions about
   a followed metric, call ask_pulse_agent: it is Tableau Pulse's own AI agent, reached over MCP.
   Cite what it found rather than re-deriving it.`;
}

/**
 * AI usage results: small dollar values that models tend to mislabel ($8,630 → "$8.6M") and budget comparisons they
 * get backwards. Append the formatted dollars and, when a row has both cost and budget, the computed % of budget and
 * an OVER/WITHIN verdict, so the answer quotes facts instead of the model's arithmetic.
 */
function annotateMoney(text) {
  let rows;
  try {
    rows = JSON.parse(text)?.data;
  } catch {
    return text;
  }
  if (!Array.isArray(rows) || !rows.length) return text;
  const fmt = (v) => (Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${Math.round(v)}`);
  const isCost = (k) => /cost|spend/i.test(k) && !/per|vs/i.test(k);
  const isBudget = (k) => /budget/i.test(k) && !/vs/i.test(k);
  const lines = rows.map((r) => {
    const keys = Object.keys(r);
    const label = keys.filter((k) => typeof r[k] === 'string').map((k) => r[k]).join(' · ') || 'Total';
    const cost = keys.find((k) => isCost(k) && typeof r[k] === 'number');
    const budget = keys.find((k) => isBudget(k) && typeof r[k] === 'number');
    const parts = [];
    if (cost) parts.push(`spend ${fmt(r[cost])}`);
    if (budget) parts.push(`budget ${fmt(r[budget])}`);
    if (cost && budget && r[budget] > 0) {
      const ratio = r[cost] / r[budget];
      parts.push(`${Math.round(ratio * 100)}% of budget → ${ratio > 1 ? `OVER budget by ${fmt(r[cost] - r[budget])}` : 'WITHIN budget'}`);
    }
    return parts.length ? `- ${label}: ${parts.join(', ')}` : null;
  }).filter(Boolean);
  return lines.length ? `${text}\n\nPortal-computed facts (use these exact dollar labels and verdicts):\n${lines.join('\n')}` : text;
}

/** Content of an MCP tool result → text for the model (truncated). */
function resultText(result) {
  const text = (result.content || [])
    .map((c) => (c.type === 'text' ? c.text : c.type === 'resource' ? c.resource?.text || '' : `[${c.type}]`))
    .join('\n');
  return text.length > MAX_TOOL_RESULT_CHARS ? `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n…(truncated)` : text;
}

/** Keep only search-content hits that are this customer's dashboards or data sources. */
function scopeSearch(result, allowedViews, allowedLuids) {
  const ok = (item) => item && (allowedViews.has(item.luid) || allowedLuids.has(item.luid) || allowedLuids.has(item.datasourceLuid));
  const content = (result.content || []).map((c) => {
    if (c.type !== 'text') return c;
    try {
      const parsed = JSON.parse(c.text);
      const filtered = Array.isArray(parsed) ? parsed.filter(ok) : Array.isArray(parsed?.items) ? { ...parsed, items: parsed.items.filter(ok) } : parsed;
      return { ...c, text: JSON.stringify(filtered) };
    } catch {
      return { ...c, text: '[search results not in a recognized format; not shown]' };
    }
  });
  return { ...result, content };
}

/** First image in an MCP tool result → data URL (for the UI), or null. */
function resultImage(result) {
  const img = (result.content || []).find((c) => c.type === 'image' && c.data);
  if (!img) return null;
  if (img.data.length * 0.75 > MAX_IMAGE_BYTES) return null;
  return `data:${img.mimeType || 'image/png'};base64,${img.data}`;
}

function createMcpAgent({ mcpUrl, openaiKey, model, restSession, forgetSession, pulseContext }) {
  const configured = () => Boolean(mcpUrl && openaiKey);

  async function connect(user) {
    const s = await restSession(user);
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: { headers: { 'X-Tableau-Auth': s.token } }
    });
    const client = new Client({ name: 'apex-client-portal', version: '1.0.0' });
    await client.connect(transport);
    return client;
  }

  async function openai(messages, tools) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0.2, messages, tools, tool_choice: 'auto' })
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`OpenAI request failed (HTTP ${res.status}): ${text.slice(0, 400)}`);
    return JSON.parse(text).choices[0].message;
  }

  /**
   * Run one question. history = prior [{role:'user'|'assistant', content}] turns.
   * datasources = [{ name, label, luid }] the customer is entitled to.
   * Returns { content, steps: [{ tool, args, ok, ms, error? }] }.
   */
  async function ask(user, { question, history = [], tenantName, datasources, views = [] }) {
    if (!configured()) throw Object.assign(new Error('Tableau MCP agent is not configured (set TABLEAU_MCP_URL and OPENAI_API_KEY).'), { status: 503 });
    let client;
    try {
      client = await connect(user);
    } catch (e) {
      // A stale Tableau session is the usual cause; sign in fresh once.
      forgetSession(user);
      client = await connect(user);
    }
    const steps = [];
    try {
      const { tools: mcpTools } = await client.listTools();
      const available = mcpTools.filter((t) => ALLOWED_TOOLS.includes(t.name));
      if (!available.some((t) => t.name === 'query-datasource')) {
        throw new Error(`The MCP server at ${mcpUrl} did not offer query-datasource (offered: ${mcpTools.map((t) => t.name).join(', ') || 'none'}).`);
      }
      const tools = [
        ...available.filter((t) => t.name !== 'generate-pulse-insight-brief').map((t) => ({
          type: 'function',
          function: { name: t.name, description: (t.description || '').slice(0, 1024), parameters: t.inputSchema || { type: 'object', properties: {} } }
        })),
        ...(available.some((t) => t.name === 'generate-pulse-insight-brief') && pulseContext ? [ASK_PULSE_TOOL] : []),
        ACTION_TOOL
      ];
      const allowedLuids = new Set(datasources.map((d) => d.luid));
      const allowedViews = new Map(views.map((v) => [v.luid, v]));
      const images = [];
      let action = null;
      let nudged = false;
      const groupOf = (name) => (TOOL_GROUPS.agents.includes(name) ? 'agents' : 'data');
      const done = (content) => ({ content, steps, images, action, toolsOffered: available.map((t) => t.name) });

      const messages = [{ role: 'system', content: systemPrompt({ tenantName, datasources, views }) }, ...history, { role: 'user', content: question }];
      for (let i = 0; i < MAX_STEPS; i++) {
        const msg = await openai(messages, tools);
        messages.push(msg);
        if (!msg.tool_calls?.length) {
          // Signal → action: if the answer reports something off track but no action was proposed yet, ask the
          // model once for the propose_action call (it tends to end with "would you like…" in text instead).
          // Not for answers that say things are fine ("not down", "stable", "on track").
          if (!action && !nudged && OFF_TRACK.test(msg.content || '') && !ON_TRACK.test(msg.content || '')) {
            nudged = true;
            messages.push({ role: 'user', content: 'Call propose_action now with the single most useful next step for what you just found. Then give the same answer again without asking "would you like".' });
            continue;
          }
          return done(msg.content || '');
        }

        for (const call of msg.tool_calls) {
          const name = call.function.name;
          const started = Date.now();
          let args = {};
          let output;
          try {
            args = JSON.parse(call.function.arguments || '{}');
            if (name === 'propose_action') {
              // Not an MCP call: recorded for the UI, which asks the user before doing anything.
              const v = args.view && views.find((x) => x.key === args.view);
              if ((args.kind === 'subscribe' || args.kind === 'open_dashboard') && !v) throw new Error(`Unknown dashboard "${args.view}". Use one of: ${views.map((x) => x.key).join(', ')}`);
              action = {
                kind: args.kind,
                label: String(args.label || '').slice(0, 60),
                reason: String(args.reason || '').slice(0, 300),
                view: v?.key || null,
                filters: args.kind === 'open_dashboard' ? Object.fromEntries(Object.entries(args.filters || {}).filter(([k]) => v?.filters?.includes(k)).map(([k, x]) => [k, String(x).slice(0, 120)])) : null,
                message: args.kind === 'contact_apex' ? String(args.message || args.reason || '').slice(0, 1500) : null
              };
              output = 'Proposed to the user. They decide whether to do it; nothing has happened yet. Do not call propose_action again.';
              steps.push({ tool: 'propose_action', group: 'workflows', args: { kind: action.kind, view: action.view }, ok: true, ms: 0, portal: true });
              messages.push({ role: 'tool', tool_call_id: call.id, content: output });
              continue;
            }
            if (name === 'ask_pulse_agent') {
              // The MCP tool's schema also requires definition.is_running_total and metric.candidates
              // (verified against the server's validation error); the Pulse REST context omits them.
              const ctx = (await pulseContext(user)).map((it) => ({
                ...it,
                metric: { ...it.metric, definition: { ...it.metric.definition, is_running_total: Boolean(it.metric.definition?.is_running_total) }, candidates: it.metric.candidates || [] }
              }));
              if (!ctx.length) throw new Error('This user follows no Pulse metrics, so Pulse has nothing to analyze.');
              // A question that names followed metrics gets only those metrics. Verified 2026-12-01 (Crestline,
              // "Why is my Engagement Health metric down?"): with all 7 followed metrics Pulse answered
              // not_enough_information; with only Engagement Health it answered from 3 insights.
              const asked = String(args.question || question).toLowerCase();
              const named = ctx.filter((c) => c.metadata?.name && asked.includes(c.metadata.name.toLowerCase()));
              if (named.length) ctx.splice(0, ctx.length, ...named);
              const briefRequest = {
                language: 'LANGUAGE_EN_US',
                locale: 'LOCALE_EN_US',
                messages: [{ role: 'ROLE_USER', content: String(args.question || question).slice(0, 500), action_type: 'ACTION_TYPE_ANSWER', metric_group_context: ctx, metric_group_context_resolved: false }]
              };
              const fullText = (r) => (r.content || []).map((c) => (c.type === 'text' ? c.text : '')).join('');
              let result = await client.callTool({ name: 'generate-pulse-insight-brief', arguments: { briefRequest } });
              // Parse Pulse's FULL response: resultText() truncates at 15k chars, which cut the JSON mid-string (verified:
              // "Bad control character … at position 15000"), so the cleanup below never ran and raw text went to the model.
              let text = fullText(result);
              // Pulse only finds drivers when a metric changed significantly. For a stable metric, "why"/"what's driving"
              // returns not_enough_information while a trend question answers (verified 2026-12-01, Crestline Engagement
              // Health: 0/2 vs 2/2). So when a question about named metrics gets nothing, ask Pulse for their trend once.
              let fellBack = false;
              try {
                if (named.length && JSON.parse(text).not_enough_information) {
                  const trendQ = `What are the ${named.map((c) => c.metadata.name).join(' and ')} trends?`;
                  const retry = await client.callTool({ name: 'generate-pulse-insight-brief', arguments: { briefRequest: { ...briefRequest, messages: [{ ...briefRequest.messages[0], content: trendQ }] } } });
                  const retryText = fullText(retry);
                  if (!retry.isError && JSON.parse(retryText).not_enough_information === false) {
                    result = retry;
                    text = retryText;
                    fellBack = trendQ;
                  }
                }
              } catch {
                /* not JSON: handled below */
              }
              let out = text;
              try {
                const j = JSON.parse(text);
                // Pulse's breakdowns, as Pulse computed them. A dimension with ONE member in this user's data (e.g. their
                // only client, tier, region) restates the total — it isn't a driver — so tell the model which those are.
                const breakdowns = (j.source_insights || [])
                  .filter((si) => /drivers|detractors/.test(si.type) && si.facts?.dimension)
                  .map((si) => ({ dimension: si.facts.dimension.label, members_in_your_data: si.facts.total_members, top: (si.facts.drivers || []).slice(0, 3).map((d) => `${d.entity} ${d.change_value?.formatted ?? ''}`.trim()) }));
                const single = [...new Set(breakdowns.filter((b) => b.members_in_your_data <= 1).map((b) => b.dimension))];
                // Pulse's prose lists those single-value slices too ("Client Name: Northstar … −0.15"). The model kept
                // repeating them despite the instruction (verified twice), so drop those lines from what it reads.
                // Pulse's numbers are untouched; only lines that are about a single-value dimension are left out.
                // Match on the slice's VALUE (Pulse writes "Client = Northstar Enterprises", not the dimension label).
                const singleValues = (j.source_insights || [])
                  .filter((si) => /drivers|detractors/.test(si.type) && si.facts?.total_members <= 1)
                  .flatMap((si) => (si.facts.drivers || []).map((d) => String(d.entity || '')))
                  .filter((v) => v.length > 2);
                const isSingleLine = (line) => singleValues.some((v) => line.includes(v));
                const answer = (j.markup || '')
                  .replace(/<[^>]+>/g, '')
                  .replace(/&amp;/g, '&')
                  .split('\n')
                  .filter((line) => !isSingleLine(line))
                  .join('\n');
                out = JSON.stringify({
                  answer,
                  real_drivers: breakdowns.filter((b) => b.members_in_your_data > 1),
                  not_drivers_single_value: single.length ? `${single.join(', ')}: only one value in this user's data, so it equals the whole change. Do not list these as drivers or "concentrated in".` : null,
                  follow_up_questions: (j.follow_up_questions || []).map((q) => q?.content ?? q),
                  not_enough_information: j.not_enough_information,
                  ...(fellBack
                    ? { note: `Pulse found no drivers for the original question (no significant change to explain), so this is Pulse's answer to "${fellBack}". Say that plainly: the metric has not changed significantly, then give the trend. Do not say it is down unless this answer says so.` }
                    : {})
                });
              } catch (e) {
                console.warn('[mcp] could not post-process Pulse brief; passing raw text:', e.message, '| starts:', text.slice(0, 120));
              }
              output = out.slice(0, MAX_TOOL_RESULT_CHARS);
              steps.push({ tool: 'generate-pulse-insight-brief', group: 'agents', args: { question: fellBack || briefRequest.messages[0].content, metrics: ctx.map((c) => c.metadata?.name), ...(fellBack ? { fallbackFrom: briefRequest.messages[0].content } : {}) }, ok: !result.isError, ms: Date.now() - started, ...(result.isError ? { error: text.slice(0, 300) } : {}) });
              messages.push({ role: 'tool', tool_call_id: call.id, content: output });
              continue;
            }
            if (!ALLOWED_TOOLS.includes(name)) throw new Error(`Tool ${name} is not allowed in this portal.`);
            // Models sometimes mistype one character of a long LUID. If the first 8 characters match exactly one of this
            // customer's own data sources, use that one; anything else is still refused below (no new access).
            if (DATASOURCE_TOOLS.has(name) && args.datasourceLuid && !allowedLuids.has(args.datasourceLuid)) {
              const near = [...allowedLuids].filter((l) => l.slice(0, 8) === String(args.datasourceLuid).slice(0, 8));
              if (near.length === 1) args.datasourceLuid = near[0];
            }
            // A data source with a defaultPeriod (AI usage = last complete month) gets that period whenever the model
            // sends no filter on its date field, so answers match the dashboard and Pulse instead of summing all history.
            const dsCfg = datasources.find((x) => x.luid === args.datasourceLuid);
            if (name === 'query-datasource' && dsCfg?.defaultPeriod === 'LAST_MONTH' && args.query) {
              const filters = Array.isArray(args.query.filters) ? args.query.filters : [];
              const onDate = filters.some((f) => f?.field?.fieldCaption === (dsCfg.dateField || 'Date'));
              if (!onDate) args.query.filters = [...filters, { field: { fieldCaption: dsCfg.dateField || 'Date' }, filterType: 'DATE', periodType: 'MONTHS', dateRangeType: 'LAST' }];
            }
            if (DATASOURCE_TOOLS.has(name) && !allowedLuids.has(args.datasourceLuid)) {
              throw new Error(`Data source ${args.datasourceLuid} is not one of this customer's data sources (check the LUID character by character). Use one of: ${datasources.map((d) => `"${d.name}" = ${d.luid}`).join('; ')}`);
            }
            if (VIEW_TOOLS.has(name) && !allowedViews.has(args.viewId)) {
              throw new Error(`View ${args.viewId} is not one of this customer's dashboards. Use one of: ${[...allowedViews.keys()].join(', ')}`);
            }
            if (name === 'get-view-image') args = { ...args, format: 'PNG', width: Math.min(Number(args.width) || 1000, 1200) };
            // "limit" without a sort returns arbitrary rows: verified 2026-12-01, "Which service line delivered the most
            // business value?" ran with limit 1 and no sort, got People & Org ($3.2M) and missed Technology ($9.7M).
            // The portal's queries are small, so always fetch every row and let the model rank the full list.
            if (name === 'query-datasource' && 'limit' in args) {
              const { limit, ...rest } = args;
              args = rest;
            }
            let result = await client.callTool({ name, arguments: args });
            // search-content runs as the user (so it only finds what they can open); also drop anything that isn't
            // one of this customer's dashboards or data sources, so the agent never surfaces other Apex content.
            if (name === 'search-content' && !result.isError) result = scopeSearch(result, allowedViews, allowedLuids);
            let image = !result.isError && name === 'get-view-image' ? resultImage(result) : null;
            const view = allowedViews.get(args.viewId);
            // Tableau sometimes renders its "Sign in to Tableau Cloud" page instead of the view (HTTP 200, a real PNG —
            // see signInImage.cjs). Never show that as the dashboard: offer to open the live dashboard instead.
            const signIn = image && isTableauSignInImage(Buffer.from(image.slice(image.indexOf(',') + 1), 'base64'));
            if (signIn) {
              image = null;
              images.push({ view: view?.title || 'Dashboard', key: view?.key || null, unavailable: true });
              output = `Tableau could not render an image of "${view?.title}" (it returned its sign-in page instead of the dashboard). The portal is showing the user a button to open the live dashboard. Tell them that in one sentence; do not describe the dashboard's contents or claim to have seen it.`;
              console.warn(`[mcp] get-view-image for "${view?.title}" (${args.viewId}) returned Tableau's sign-in page; not shown`);
            } else if (image) {
              images.push({ view: view?.title || 'Dashboard', key: view?.key || null, src: image });
              output = `Image of "${view?.title}" retrieved and shown to the user under your answer.`;
            } else output = resultText(result);
            if (name === 'query-datasource' && !result.isError && dsCfg?.defaultPeriod) output = annotateMoney(output);
            const failed = result.isError || signIn;
            steps.push({ tool: name, group: groupOf(name), args, ok: !failed, ms: Date.now() - started, ...(failed ? { error: signIn ? 'Tableau returned its sign-in page instead of the dashboard image' : output.slice(0, 300) } : {}), ...(image ? { image: true } : {}) });
          } catch (e) {
            output = `Error: ${e.message}`;
            steps.push({ tool: name, group: name === 'propose_action' ? 'workflows' : groupOf(name), args, ok: false, ms: Date.now() - started, error: e.message.slice(0, 300) });
          }
          messages.push({ role: 'tool', tool_call_id: call.id, content: output });
        }
      }
      return done('I couldn’t finish that analysis in the allowed number of steps. Try a narrower question.');
    } finally {
      client.close().catch(() => {});
    }
  }

  return { ask, configured };
}

module.exports = { createMcpAgent, ALLOWED_TOOLS, TOOL_GROUPS };
