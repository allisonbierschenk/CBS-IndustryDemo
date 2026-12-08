// Prints each ALPA Pulse metric's last-complete-month value vs the month before (Pulse BAN insight), as <owner email>.
// Usage: node pulse_check.cjs <owner email>
const path = require('path');
const root = path.join(__dirname, '..', '..');
require(path.join(root, 'node_modules/dotenv')).config({ path: path.join(root, '.env') });
const { createPulseClient } = require(path.join(root, 'server/lib/pulse.cjs'));
const pc = createPulseClient({ server: process.env.TABLEAU_SERVER.replace(/\/+$/, ''), site: process.env.TABLEAU_SITE, clientId: process.env.CONNECTED_APP_CLIENT_ID, secretId: process.env.CONNECTED_APP_SECRET_ID, secretValue: process.env.CONNECTED_APP_SECRET_VALUE, attributeFor: (u) => u.attributes || {} });
const owner = { id: 'owner', email: process.argv[2], attributes: {} };
const T = 'application/vnd.tableau.pulse.insightsservice.v1.GenerateInsightBundleBANRequest+json';
(async () => {
  for (const x of require('./build/pulse.json')) { // written from pulse_setup.cjs output
    const r0 = await pc.request(owner, 'GET', `/pulse/definitions/${x.definitionId}`);
    const d = r0.definition ?? r0;
    const m = (await pc.request(owner, 'GET', `/pulse/metrics/${x.metricId}`)).metric;
    const metric = { definition: { datasource: d.specification.datasource, basic_specification: d.specification.basic_specification }, metric_specification: { filters: [], measurement_period: m.specification.measurement_period, comparison: { comparison: 'TIME_COMPARISON_PREVIOUS_PERIOD' } }, extension_options: d.extension_options, representation_options: d.representation_options, insights_options: d.insights_options };
    const r = await pc.request(owner, 'POST', '/pulse/insights/ban', { bundle_request: { version: 1, options: { output_format: 'OUTPUT_FORMAT_TEXT', time_zone: 'America/New_York', language: 'LANGUAGE_EN_US', locale: 'LOCALE_EN_US' }, input: { metadata: { name: d.metadata.name, metric_id: m.id, definition_id: d.metadata.id }, metric } } }, { types: { contentType: T, accept: T.replace('Request', 'Response') } }).catch((e) => ({ error: e.message }));
    const ins = (r.bundle_response?.result?.insight_groups || []).flatMap((g) => g.insights || []).find((i) => i.result?.facts?.target_period_value);
    const f = ins?.result?.facts;
    console.log(d.metadata.name.padEnd(30), f ? `${f.target_period_value?.formatted ?? f.target_period_value?.raw} vs ${f.comparison_period_value?.formatted ?? f.comparison_period_value?.raw} · ${ins.result.markup?.replace(/<[^>]+>/g, '').slice(0, 110)}` : `no value ${r.error ? r.error.slice(0, 160) : ''}`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
