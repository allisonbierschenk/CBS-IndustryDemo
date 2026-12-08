// ALPA Pulse metrics (same approach as ../managed-services/pulse_setup_v2.cjs): monthly, last complete month vs the
// month before, time dimension = "Adjusted Date". Run while the ALPA sources are published WITHOUT their RLS filters
// (./augment_all.sh --no-rls), then republish with them. Follows are only added with --follow, so the live (masked)
// demo's personas don't pick up these metrics before the portal is switched to the ALPA sources.
// Usage: node pulse_setup.cjs <repo> <owner email> [--replace] [--follow]
const path = require('path');
const root = process.argv[2];
const ownerEmail = process.argv[3];
const REPLACE = process.argv.includes('--replace');
const FOLLOW = process.argv.includes('--follow');
require(path.join(root, 'node_modules/dotenv')).config({ path: path.join(root, '.env') });
const { createPulseClient } = require(path.join(root, 'server/lib/pulse.cjs'));
const S = process.env.TABLEAU_SERVER.replace(/\/+$/, '');
const pc = createPulseClient({ server: S, site: process.env.TABLEAU_SITE, clientId: process.env.CONNECTED_APP_CLIENT_ID, secretId: process.env.CONNECTED_APP_SECRET_ID, secretValue: process.env.CONNECTED_APP_SECRET_VALUE, attributeFor: (u) => u.attributes || {} });
const owner = { id: 'owner', email: ownerEmail, attributes: {} };
const users = require(path.join(root, 'server/data/users.json')).users;
const asUser = (u) => ({ id: u.id, email: u.email, attributes: Object.fromEntries(Object.entries(u.attributes || {}).map(([k, v]) => [k, [].concat(v)])) });

const DEF_TYPE = 'application/vnd.tableau.metricqueryservice.v1.CreateDefinitionRequest+json';
const FMT = { PERCENT: 'NUMBER_FORMAT_TYPE_PERCENT', CURRENCY: 'NUMBER_FORMAT_TYPE_CURRENCY', NUMBER: 'NUMBER_FORMAT_TYPE_NUMBER' };
const SOURCES = { ops: 'ALPA - Pilot Contract Operations', con: 'ALPA - Retirement Contributions' };
const TIME = 'Calculation_ALPA_ADJ_DATE'; // "Adjusted Date"
const ACTUAL = { field: 'Record Type', operator: 'OPERATOR_EQUAL', categorical_values: [{ string_value: 'Actual' }] };
const only = (field, value) => ({ field, operator: 'OPERATOR_EQUAL', categorical_values: [{ string_value: value }] });
const OPS_DIMS = ['Contract Area', 'Provision', 'Base'];
const CON_DIMS = ['Fleet', 'Seat', 'Fleet & Seat', 'Base', 'Contribution Type'];

const DEFS = [
  { ds: 'ops', name: 'Contract Compliance Rate', field: 'Contract Compliance Rate', agg: 'AVERAGE', fmt: 'PERCENT', up: true, filters: [ACTUAL], dims: OPS_DIMS, desc: 'Share of scheduled flying operated as the contract requires, averaged across contract provisions. Contract standard: 99.95%.', goal: { name: 'Contract standard', value: 0.9995 } },
  { ds: 'ops', name: 'Reserve Utilization', field: 'Staffing Utilization', agg: 'AVERAGE', fmt: 'PERCENT', up: false, filters: [ACTUAL, only('Provision', 'Reserve Coverage')], dims: ['Base'], desc: 'Average utilization of the reserve pilots assigned at the DFW base (40 today). The contract fatigue threshold is 75%.', goal: { name: 'Fatigue threshold', value: 0.75 } },
  { ds: 'ops', name: 'Schedule Utilization', field: 'Staffing Utilization', agg: 'AVERAGE', fmt: 'PERCENT', up: false, filters: [ACTUAL], dims: OPS_DIMS, desc: 'Average staffing utilization across contract provisions. The contract fatigue threshold is 75%.', goal: { name: 'Fatigue threshold', value: 0.75 } },
  { ds: 'ops', name: 'Credit Hours Paid', field: 'Credit Hours Paid', agg: 'AVERAGE', fmt: 'NUMBER', up: true, filters: [ACTUAL], dims: ['Provision', 'Base'], units: ['credit hour', 'credit hours'], desc: 'Average daily credit hours paid across the pilot group, against a 5,200 credit-hour daily guarantee.' },
  { ds: 'ops', name: 'Pay Accuracy Rate', field: 'Pay Accuracy Rate', agg: 'AVERAGE', fmt: 'PERCENT', up: true, filters: [ACTUAL], dims: ['Provision'], desc: 'Share of pay transactions (premium pay, per diem, credit adjustments) paid correctly and on time.' },
  { ds: 'ops', name: 'Compensation Paid', field: 'Compensation Paid', agg: 'SUM', fmt: 'CURRENCY', up: true, filters: [ACTUAL], dims: OPS_DIMS, desc: 'Pilot compensation paid under the contract. Compensation vs Contract compares it with what the contract provides.' },
  { ds: 'ops', name: 'Compensation vs Contract', field: 'Calculation_ALPA_COMP_VS_CONTRACT', agg: 'USER', fmt: 'PERCENT', up: true, filters: [ACTUAL], dims: OPS_DIMS, desc: 'Compensation paid as a share of what the contract provides. Below 100% means pilots were paid less than the contract requires.', goal: { name: 'Contract', value: 1 } },
  { ds: 'ops', name: 'Grievances Filed', field: 'Grievances Filed', agg: 'SUM', fmt: 'NUMBER', up: false, filters: [ACTUAL], dims: OPS_DIMS, units: ['grievance', 'grievances'], desc: 'Grievances filed by pilots and the MEC across contract provisions.' },
  { ds: 'con', name: 'Retirement Contributions', field: 'Contributions Paid', agg: 'SUM', fmt: 'CURRENCY', up: true, filters: [], dims: CON_DIMS, desc: 'Employer retirement contributions paid for the pilot group, collected daily from payroll by a MuleSoft connector.' },
  { ds: 'con', name: 'Contribution Compliance Rate', field: 'Calculation_ALPA_CONTRIB_RATE', agg: 'USER', fmt: 'PERCENT', up: true, filters: [], dims: CON_DIMS, desc: 'Retirement contributions paid as a share of what the contract requires (16% employer DC on all eligible earnings, plus accruals). Below 100% is a shortfall.', goal: { name: 'Contract', value: 1 } },
  { ds: 'con', name: 'Contribution Shortfall', field: 'Calculation_ALPA_SHORTFALL', agg: 'USER', fmt: 'CURRENCY', up: false, filters: [], dims: CON_DIMS, desc: 'Retirement contributions the contract requires that the company has not paid.' }
];
// Maya (First Officer; Scheduling & Retirement committees) follows the scheduling and retirement metrics.
const MAYA = ['Contract Compliance Rate', 'Reserve Utilization', 'Schedule Utilization', 'Grievances Filed', 'Retirement Contributions', 'Contribution Compliance Rate', 'Contribution Shortfall'];
const FOLLOWERS = { 'u-crestline': DEFS.map((d) => d.name), 'u-crestline-dx': MAYA };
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
    // The portal's own goal metrics (name ends " · <client>") are the client's — leave them.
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

  for (const [userId, names] of FOLLOW ? Object.entries(FOLLOWERS) : []) {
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
