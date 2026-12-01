const test = require('node:test');
const assert = require('node:assert');
const teams = require('../server/lib/teams.cjs');

const tenant = { id: 'northstar', shortName: 'Northstar', clientName: 'Northstar Enterprises', accountManager: { name: 'Jamie Rivera', title: 'Account Manager', email: 'jamie.rivera@apexconsulting.com' } };
const users = [{ tenantId: 'northstar', name: 'Dana Whitfield', email: 'dana@northstar.com', title: 'VP Ops' }, { tenantId: 'crestline', name: 'Priya Raman', email: 'priya@crestline.com' }];

test('directory: only the tenant’s own people plus its Apex account manager', () => {
  const d = teams.directoryFor(tenant, users);
  assert.deepStrictEqual(d.people.map((p) => p.email), ['dana@northstar.com', 'jamie.rivera@apexconsulting.com']);
  assert.ok(d.channels.every((c) => c.id.startsWith('northstar:')));
});

test('resolve rejects people and channels outside the tenant’s directory', () => {
  const d = teams.directoryFor(tenant, users);
  assert.throws(() => teams.resolve(d, { type: 'chat', person: 'priya@crestline.com' }), /Choose someone/);
  assert.throws(() => teams.resolve(d, { type: 'channel', channel: 'crestline:general' }), /Choose a Teams channel/);
  assert.strictEqual(teams.resolve(d, { type: 'channel', channel: 'northstar:general', mention: 'dana@northstar.com' }).mention.name, 'Dana Whitfield');
});

test('conversation card is a valid-shaped Adaptive Card 1.5 with a matching mention entity', () => {
  const d = teams.directoryFor(tenant, users);
  const dest = teams.resolve(d, { type: 'channel', channel: 'northstar:general', mention: 'dana@northstar.com' });
  const card = teams.conversationCard({ agent: 'Pulse Agent', sharedBy: 'Dana', client: 'Northstar', note: 'FYI', mention: dest.mention, turns: [{ question: 'Q?', answer: '## Head\n- <span data-type="metric">Engagement Health</span> fell [[1]](x)' }], link: 'https://example.com/' });
  assert.strictEqual(card.type, 'AdaptiveCard');
  assert.strictEqual(card.version, '1.5');
  assert.ok(card.body[0].text.includes('<at>Dana Whitfield</at>'));
  assert.deepStrictEqual(card.msteams.entities[0], { type: 'mention', text: '<at>Dana Whitfield</at>', mentioned: { id: 'dana@northstar.com', name: 'Dana Whitfield' } });
  const all = JSON.stringify(card);
  assert.ok(all.includes('**Head**') && all.includes('**Engagement Health** fell') && !all.includes('[[1]]') && !all.includes('<span'));
  assert.strictEqual(card.actions[0].url, 'https://example.com/');
});

test('selection card renders a header row plus at most 25 data rows', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ A: i }));
  const card = teams.selectionCard({ sharedBy: 'D', client: 'C', view: 'V', worksheet: 'W', note: '', columns: ['A'], rows });
  const table = card.body.find((b) => b.type === 'Table');
  assert.strictEqual(table.rows.length, 26);
  assert.ok(JSON.stringify(card).includes('+5 more rows'));
});

test('Needs attention card has a fact set per off-track metric and the Pulse summary', () => {
  const card = teams.attentionCard({ sharedBy: 'D', client: 'C', summary: '## S\n- x', metrics: [{ name: 'EH', issue: 'down', expectation: 'flat', drivers: ['A'] }], onTrack: [{ name: 'H', note: 'ok' }] });
  const facts = card.body.find((b) => b.type === 'Container' && b.items.some((i) => i.type === 'FactSet')).items.find((i) => i.type === 'FactSet').facts;
  assert.deepStrictEqual(facts.map((f) => f.title), ['Issue', 'Expected', 'Driven by']);
  assert.ok(JSON.stringify(card).includes('**S**'));
});
