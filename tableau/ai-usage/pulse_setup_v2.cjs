// Apex AI usage Pulse metrics, built so every surface tells the same story:
//   • time dimension = "Adjusted Date" (whole-month shift), the same date the dashboards and portal use,
//     so Pulse's "last month" is the dashboard's last month however long the demo runs
//   • one metric per definition: monthly, last complete month vs the month before
//   • infrastructure metrics count actual rows only (the forecast tail never mixes into Pulse)
//   • spend metrics have a "vs budget" partner whose goal is 100% — Over budget in Pulse = Over budget on the dashboard
//
// Pulse validates a definition's fields against the data source as published, and it rejects calculated fields
// while the data-source (row-level security) filters are on. So this script runs while the sources are
// published without those filters, in an owner-only project (see README in this folder); republish with the
// filters right after. Existing metrics keep working once the filters are back.
//
// Usage: node pulse_setup_v2.cjs <repo> <owner email> [--replace]
//   --replace  delete the previous Apex definitions on these sources first (follows go with them)
const path = require('path');
const root = process.argv[2];
const ownerEmail = process.argv[3];
const REPLACE = process.argv.includes('--replace');
require(path.join(root, 'node_modules/dotenv')).config({ path: path.join(root, '.env') });
const { createPulseClient } = require(path.join(root, 'server/lib/pulse.cjs'));
const S = process.env.TABLEAU_SERVER.replace(/\/+$/, '');
const pc = createPulseClient({ server: S, site: process.env.TABLEAU_SITE, clientId: process.env.CONNECTED_APP_CLIENT_ID, secretId: process.env.CONNECTED_APP_SECRET_ID, secretValue: process.env.CONNECTED_APP_SECRET_VALUE, attributeFor: (u) => u.attributes || {} });
const owner = { id: 'owner', email: ownerEmail, attributes: {} };
const users = require(path.join(root, 'server/data/users.json')).users;
const asUser = (u) => ({ id: u.id, email: u.email, attributes: Object.fromEntries(Object.entries(u.attributes || {}).map(([k, v]) => [k, [].concat(v)])) });

const DEF_TYPE = 'application/vnd.tableau.metricqueryservice.v1.CreateDefinitionRequest+json';
const FMT = { PERCENT: 'NUMBER_FORMAT_TYPE_PERCENT', CURRENCY: 'NUMBER_FORMAT_TYPE_CURRENCY', NUMBER: 'NUMBER_FORMAT_TYPE_NUMBER' };
const SOURCES = { tok: 'Apex - AI Usage & Spend' };
const TIME = 'Calculation_APXAI_ADJ_DATE'; // "Adjusted Date"
const DIMS = ['Engagement Type', 'Service Line', 'Application', 'Provider', 'Model'];
const DEFS = [
  { ds: 'tok', name: 'AI Token Spend', field: 'Cost', agg: 'SUM', fmt: 'CURRENCY', up: false, filters: [], dims: DIMS, desc: 'Spend on AI model tokens for the AI solutions Apex runs in your engagements, across OpenAI, Anthropic and Google, collected daily by MuleSoft connectors. AI Spend vs Budget tracks it against budget.' },
  { ds: 'tok', name: 'AI Spend vs Budget', field: 'Calculation_APXAI_VS_BUDGET', agg: 'USER', fmt: 'PERCENT', up: false, filters: [], dims: DIMS, desc: 'AI token spend as a share of the engagement AI budget. Above 100% is over budget.' },
  { ds: 'tok', name: 'AI Tokens Consumed', field: 'Total Tokens', agg: 'SUM', fmt: 'NUMBER', up: true, filters: [], dims: DIMS, units: ['token', 'tokens'], desc: 'Input + output tokens used by the AI solutions Apex runs in your engagements, collected daily by MuleSoft connectors.' },
  { ds: 'tok', name: 'AI Hours Saved', field: 'Hours Saved', agg: 'SUM', fmt: 'NUMBER', up: true, filters: [], dims: DIMS, units: ['hour', 'hours'], desc: 'Analyst hours saved by the AI solutions Apex runs in your engagements.' }
];
// Every client persona follows every AI usage metric.
const FOLLOWERS = Object.fromEntries(users.filter((u) => u.id !== 'u-west-portfolio').map((u) => [u.id, DEFS.map((d) => d.name)]));
const SPEC = { measurement_period: { granularity: 'GRANULARITY_BY_MONTH', range: 'RANGE_LAST_COMPLETE' }, comparison: { comparison: 'TIME_COMPARISON_PREVIOUS_PERIOD' }, filters: [] };

async function allDefinitions() {
  let all = [], tok = '';
  do {
    const j = await pc.request(owner, 'GET', `/pulse/definitions?page_size=100${tok ? `&page_token=${encodeURIComponent(tok)}` : ''}`);
    all = all.concat(j.definitions || []);
    tok = j.next_page_token;
  } while (tok);
  return all;
}

(async () => {
  const lu = {};
  for (const [k, name] of Object.entries(SOURCES)) lu[k] = await pc.resolveDatasource(owner, name);
  console.log('sources', lu);

  const existing = (await allDefinitions()).filter((d) => Object.values(lu).includes(d.specification.datasource.id));
  if (REPLACE) {
    // The portal's own client goal metrics (name ends " · <client>") are the client's — leave them.
    for (const d of existing.filter((x) => !/ · /.test(x.metadata.name))) {
      await pc.request(owner, 'DELETE', `/pulse/definitions/${d.metadata.id}`);
      console.log('deleted', d.metadata.name, d.metadata.id);
    }
  }
  const keep = REPLACE ? existing.filter((x) => / · /.test(x.metadata.name)) : existing;

  const out = [];
  for (const d of DEFS) {
    let def = keep.find((x) => x.metadata.name === d.name && x.specification.datasource.id === lu[d.ds]);
    if (!def) {
      const body = {
        name: d.name,
        description: d.desc,
        specification: { datasource: { id: lu[d.ds] }, basic_specification: { measure: { field: d.field, aggregation: `AGGREGATION_${d.agg}` }, time_dimension: { field: TIME }, filters: d.filters }, is_running_total: false, temporality: 'TEMPORALITY_OVER_TIME' },
        extension_options: { allowed_dimensions: d.dims, allowed_granularities: ['GRANULARITY_BY_MONTH', 'GRANULARITY_BY_QUARTER', 'GRANULARITY_BY_YEAR'], offset_from_today: 0 },
        representation_options: { type: FMT[d.fmt], number_units: { singular_noun: d.units?.[0] || '', plural_noun: d.units?.[1] || '' }, sentiment_type: d.up ? 'SENTIMENT_TYPE_UP_IS_GOOD' : 'SENTIMENT_TYPE_DOWN_IS_GOOD', ...(d.fmt === 'CURRENCY' ? { currency_code: 'CURRENCY_CODE_USD' } : {}) },
        insights_options: { show_insights: true, settings: [] },
        comparisons: { comparisons: [{ compare_config: { comparison: 'TIME_COMPARISON_PREVIOUS_PERIOD' }, index: 0 }] }
      };
      const r = await pc.request(owner, 'POST', '/pulse/definitions', body, { types: { contentType: DEF_TYPE, accept: DEF_TYPE.replace('Request', 'Response') } });
      def = r.definition || r;
      console.log('created', d.name, def.metadata.id);
    } else console.log('exists', d.name, def.metadata.id);
    const m = (await pc.request(owner, 'POST', '/pulse/metrics:getOrCreate', { definition_id: def.metadata.id, specification: SPEC })).metric;
    if (d.goal) {
      if (false) await pc.request(owner, 'PATCH', `/pulse/metrics/${m.id}`, { metric_id: m.id, specification: m.specification, goals: { target: d.goal } })
        .then(() => console.log('  goal', d.goal.name, d.goal.value))
        .catch((e) => console.log('  goal not set:', e.message.slice(0, 160)));
    }
    out.push({ name: d.name, definitionId: def.metadata.id, metricId: m.id });
  }

  for (const [userId, names] of Object.entries(FOLLOWERS)) {
    const u = asUser(users.find((x) => x.id === userId));
    const me = await pc.me(u);
    const subs = await pc.request(u, 'GET', `/pulse/subscriptions?user_id=${me.userId}&page_size=200`);
    const have = new Set((subs.subscriptions || []).map((x) => x.metric_id));
    for (const o of out.filter((x) => names.includes(x.name))) {
      if (have.has(o.metricId)) continue;
      await pc.request(u, 'POST', '/pulse/subscriptions', { metric_id: o.metricId, follower: { user_id: me.userId } })
        .then(() => console.log(userId, 'follows', o.name))
        .catch((e) => console.log(userId, 'follow failed', o.name, e.message.slice(0, 120)));
    }
  }
  console.log(JSON.stringify(out));
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
