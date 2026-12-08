// Row-level security check: queries each ALPA source with VizQL Data Service as Priya / Maya with the attributes the
// portal will send (Crestline Air scope), and as Priya with another pilot group's attributes (should see nothing).
const path = require('path');
const root = path.join(__dirname, '..', '..');
require(path.join(root, 'node_modules/dotenv')).config({ path: path.join(root, '.env') });
const { createPulseClient } = require(path.join(root, 'server/lib/pulse.cjs'));
const pc = createPulseClient({ server: process.env.TABLEAU_SERVER.replace(/\/+$/, ''), site: process.env.TABLEAU_SITE, clientId: process.env.CONNECTED_APP_CLIENT_ID, secretId: process.env.CONNECTED_APP_SECRET_ID, secretValue: process.env.CONNECTED_APP_SECRET_VALUE, attributeFor: (u) => u.attributes || {}, label: 'RLS' });
const AREAS = ['Scheduling & Work Rules', 'Pay & Credit', 'Representation', 'Compensation & Retirement'];
const PROVS = ['Reserve Coverage', 'Vacation & Leave', 'Pay Processing', 'Grievance Handling', 'Professional Standards', 'Pay Scales', 'Retirement Plans'];
const people = [
  { id: 'rls-priya', email: 'priya.raman@crestline.com', attributes: { 'client name': ['Crestline Air'], 'subscription tier': ['Premium'], 'service tower': AREAS, service: PROVS } },
  { id: 'rls-maya', email: 'maya.chen@crestline.com', attributes: { 'client name': ['Crestline Air'], 'subscription tier': ['Standard'], 'service tower': ['Scheduling & Work Rules', 'Compensation & Retirement'], service: ['Reserve Coverage', 'Vacation & Leave', 'Pay Scales', 'Retirement Plans'] } },
  { id: 'rls-other', email: 'priya.raman@crestline.com', attributes: { 'client name': ['Summit Airlines'], 'subscription tier': ['Premium'], 'service tower': AREAS, service: PROVS } }
];
const Q = {
  'ALPA - Pilot Contract Operations': [{ fieldCaption: 'Provision', function: 'COUNTD', fieldAlias: 'provisions' }, { fieldCaption: 'Record ID', function: 'COUNT', fieldAlias: 'rows' }],
  'ALPA - Retirement Contributions': [{ fieldCaption: 'Snapshot ID', function: 'COUNT', fieldAlias: 'rows' }],
  'ALPA - Pilot Roster & Seniority': [{ fieldCaption: 'Pilot ID', function: 'COUNTD', fieldAlias: 'pilots' }]
};
(async () => {
  const only = process.argv[2];
  for (const u of people.filter((x) => !only || x.id === only)) {
    const s = await pc.restSession(u);
    const out = [];
    for (const [name, fields] of Object.entries(Q)) {
      const luid = await pc.resolveDatasource(u, name);
      const r = await fetch(`${process.env.TABLEAU_SERVER.replace(/\/+$/, '')}/api/v1/vizql-data-service/query-datasource`, { method: 'POST', headers: { 'X-Tableau-Auth': s.token, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ datasource: { datasourceLuid: luid }, query: { fields } }) });
      const t = await r.text();
      out.push(`${name.replace('ALPA - ', '')}: ${r.ok ? JSON.stringify(JSON.parse(t).data) : r.status + ' ' + t.slice(0, 120)}`);
    }
    console.log(u.id, '\n  ' + out.join('\n  '));
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
