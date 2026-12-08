// ALPA masking: the server and browser engines must agree, names map both ways, and values/units are untouched.
const test = require('node:test');
const assert = require('node:assert');
const server = require('../server/lib/mask.cjs');

const SAMPLES = [
  'Hybrid Cloud Compute Utilization is up 14.9% (9.16%) vs Oct 2026: 70.66% vs 61.49%.',
  'AI Token Spend: $123.8K spent in Nov 2026 — 124.12% of budget. Driven by Customer Service Copilot on Claude Sonnet 5.5.',
  'Which service had the highest capacity utilization last month?',
  'Crestline Partners · Cloud & Infrastructure · Hybrid Cloud Compute needs 10 more virtual servers',
  'Mainframe MIPS Consumed: 4.0K vs 3.7K. Service Tower: Mainframe'
];

test('browser engine matches the server engine', async () => {
  const browser = await import('../src/lib/mask.js');
  for (const s of SAMPLES) {
    assert.strictEqual(browser.mask(s), server.mask(s));
    assert.strictEqual(browser.unmask(server.mask(s)), server.unmask(server.mask(s)));
  }
});

test('numbers and units are unchanged', () => {
  const out = server.mask(SAMPLES[0]);
  assert.strictEqual(out, 'Reserve Utilization is up 14.9% (9.16%) vs Oct 2026: 70.66% vs 61.49%.');
});

test('metric names round-trip', () => {
  for (const name of ['Hybrid Cloud Compute Utilization', 'Service Availability', 'Infrastructure Capacity Utilization', 'Mainframe MIPS Consumed', 'Mainframe Batch On-Time Rate', 'Infrastructure Spend', 'Service Incidents', 'AI Token Spend', 'AI Tokens Consumed']) {
    assert.notStrictEqual(server.mask(name), name, name);
    assert.strictEqual(server.unmask(server.mask(name)), name, name);
  }
});

test('dimension values round-trip', () => {
  for (const v of ['Cloud & Infrastructure', 'Applications & AI', 'Mainframe', 'Network & Security', 'Hybrid Cloud Compute', 'Storage & Backup', 'z/OS Mainframe Operations', 'Digital Commerce Platform', 'AI Platform Services', 'Network & Edge', 'Security Operations']) {
    assert.strictEqual(server.unmask(server.mask(v)), v, v);
  }
});

test('maskDeep leaves identifiers, links and real filter values alone', () => {
  const out = server.maskDeep({ name: 'Service Availability', metricId: 'Service Availability', to: '/dashboards?service=Hybrid Cloud Compute', service: 'Hybrid Cloud Compute', nested: [{ label: 'Hybrid Cloud Compute' }] });
  assert.deepStrictEqual(out, { name: 'Contract Compliance Rate', metricId: 'Service Availability', to: '/dashboards?service=Hybrid Cloud Compute', service: 'Hybrid Cloud Compute', nested: [{ label: 'Reserve Coverage' }] });
});
