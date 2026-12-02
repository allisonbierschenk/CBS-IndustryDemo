const test = require('node:test');
const assert = require('node:assert');
const { toMrkdwn, chunk, conversationMessages, selectionMessage, createSlackClient } = require('../server/lib/slack.cjs');

test('Pulse markup becomes Slack mrkdwn', () => {
  const md = toMrkdwn('## Summary\n- <span data-type="metric">Value Realization</span> is <span data-type="number">8%</span> [[1]](x)\n**Bold** & <b>more</b>');
  assert.strictEqual(md, '*Summary*\n•  *Value Realization* is *8%* \n*Bold* &amp; more'.replace(' \n', '\n'));
});

test('user text cannot ping @channel or inject links', () => {
  const md = toMrkdwn('hey <!channel> <@U123> <https://evil|click>');
  assert.ok(!/<!channel>|<@U123>|<https/.test(md), md);
});

test('markdown links become Slack links', () => {
  assert.strictEqual(toMrkdwn('see [the dashboard](https://example.com/a?b=1)'), 'see <https://example.com/a?b=1|the dashboard>');
});

test('chunk keeps every piece under the limit and loses nothing', () => {
  const text = Array.from({ length: 400 }, (_, i) => `line ${i} ${'x'.repeat(30)}`).join('\n');
  const parts = chunk(text, 2900);
  assert.ok(parts.length > 1);
  assert.ok(parts.every((p) => p.length <= 2900));
  assert.strictEqual(parts.join('\n'), text);
});

test('conversation: ONE message with every question and answer, mention first, no thread', () => {
  const msgs = conversationMessages({ agent: 'Pulse Agent', sharedBy: 'Dana', client: 'Northstar', note: 'FYI', mention: '<@U1>', turns: [{ question: 'Q one?', answer: 'A1' }, { question: 'Q two?', answer: '' }] });
  assert.strictEqual(msgs.length, 1);
  const [m] = msgs;
  assert.ok(m.text.startsWith('<@U1> '));
  assert.ok(m.blocks[0].text.text.startsWith('<@U1> '));
  const all = JSON.stringify(m.blocks);
  assert.ok(all.includes('Q one?') && all.includes('A1') && all.includes('Q two?') && all.includes('No answer was returned') && all.includes('FYI'));
  assert.ok(!/thread/i.test(all));
  assert.ok(m.blocks.length <= 50 && m.blocks.every((b) => b.type === 'divider' || (b.text?.text || b.elements[0].text).length <= 3000));
});

test('very long answers continue in a following message (not a thread), within Slack limits', () => {
  const answer = Array.from({ length: 3000 }, (_, i) => `- point ${i} ${'y'.repeat(40)}`).join('\n');
  const msgs = conversationMessages({ agent: 'Data Agent', sharedBy: 'D', client: 'C', turns: [{ question: 'q', answer }] });
  assert.ok(msgs.length > 1);
  for (const m of msgs) assert.ok(!('thread_ts' in m) && m.blocks.length <= 50 && m.blocks.every((b) => b.type === 'divider' || (b.text?.text || b.elements[0].text).length <= 3000));
});

test('selection message renders a table and counts hidden rows', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ Engagement: `E${i}`, Value: i }));
  const m = selectionMessage({ sharedBy: 'D', client: 'C', view: 'V', worksheet: 'W', note: 'look', columns: ['Engagement', 'Value'], rows });
  const all = JSON.stringify(m.blocks);
  assert.ok(all.includes('Engagement') && all.includes('E24') && !all.includes('E25'));
  assert.ok(all.includes('+5 more rows'));
});

test('destination: DM opens a conversation; channel resolves by name and adds the mention', async () => {
  const calls = [];
  const fake = async (url, opts) => {
    const method = url.replace('https://slack.com/api/', '').split('?')[0];
    calls.push(method);
    const body = {
      'users.lookupByEmail': { ok: true, user: { id: 'U9', name: 'pat', profile: { real_name: 'Pat Lee' }, is_bot: false } },
      'conversations.open': { ok: true, channel: { id: 'D1' } },
      'conversations.list': { ok: true, channels: [{ id: 'C1', name: 'general', is_private: false }], response_metadata: { next_cursor: '' } }
    }[method] || { ok: false, error: 'unknown_method' };
    return { status: 200, headers: new Map(), json: async () => body };
  };
  const slack = createSlackClient({ token: 'xoxb-test', fetchImpl: fake });
  assert.deepStrictEqual(await slack.resolveDestination({ type: 'dm', person: 'pat@x.com' }), { channel: 'D1', label: 'a direct message to Pat Lee', mention: '', groupDm: false });
  assert.deepStrictEqual(await slack.resolveDestination({ type: 'channel', channel: '#General', mention: 'pat@x.com' }), { channel: 'C1', channelName: 'general', label: '#general (mentioning Pat Lee)', mention: '<@U9>', mentioned: { id: 'U9', name: 'Pat Lee', isBot: false }, groupDm: false });
  await assert.rejects(slack.resolveDestination({ type: 'channel', channel: '#nope' }), /doesn’t exist/);
  await assert.rejects(slack.resolveDestination({ type: 'dm', person: 'not-an-email' }), /No one in the Slack workspace/);
});

test('no token = not connected', () => {
  assert.strictEqual(createSlackClient({ token: '' }).connected, false);
});

test('Needs attention: ONE message with the metrics and on-track list, no thread', () => {
  const { attentionMessages } = require('../server/lib/slack.cjs');
  const metrics = [{ name: 'Engagement Health', source: 'Value Intelligence', issue: 'down <span data-type="number">15%</span>', expectation: 'Within range', drivers: ['Operational Transformation −31%'] }];
  const msgs = attentionMessages({ sharedBy: 'Dana', client: 'Northstar', note: 'review', mention: '<@U1>', summary: '## Summary\n- a', metrics, onTrack: [{ name: 'Hours', note: 'flat' }], link: 'https://x.test/' });
  assert.strictEqual(msgs.length, 1);
  const all = JSON.stringify(msgs[0]);
  assert.ok(msgs[0].text.startsWith('<@U1> '));
  assert.ok(all.includes('Engagement Health') && all.includes('*15%*') && all.includes('Operational Transformation') && all.includes('On track'));
  assert.ok(!all.includes('<span') && !/thread/i.test(all));
});

test('a customer’s channels are matched from Slack’s own list by client or short name, exact names only', () => {
  const store = require('../server/lib/store.cjs');
  const live = ['northstar-enterprises', 'crestline', 'crestline-apex-internal', 'helix-industries', 'general'].map((name, i) => ({ id: `C${i}`, name }));
  const names = (id) => store.slackChannelsFor(store.tenants.find((t) => t.id === id), live).map((c) => c.name);
  assert.deepStrictEqual(names('northstar'), ['northstar-enterprises']);
  assert.deepStrictEqual(names('crestline'), ['crestline']); // not the -internal channel
  assert.deepStrictEqual(names('west-portfolio').sort(), ['crestline', 'helix-industries']); // spans both clients
  assert.deepStrictEqual(names('meridian'), []);
});

test('sharer in Slack: tagged in the post, and a DM becomes a group chat only with mpim:write', async () => {
  const opened = [];
  const fake = (scopes) => async (url, opts) => {
    const method = url.replace('https://slack.com/api/', '').split('?')[0];
    if (method === 'auth.test') return { status: 200, headers: new Map([['x-oauth-scopes', scopes]]), json: async () => ({ ok: true }) };
    if (method === 'conversations.open') opened.push(JSON.parse(opts.body).users);
    const body = {
      'users.lookupByEmail': { ok: true, user: { id: url.includes('dana') ? 'UDANA' : 'URECIP', name: 'x', profile: { real_name: url.includes('dana') ? 'Dana Whitfield' : 'Pat Lee', image_192: 'https://img/d.png' } } },
      'conversations.open': { ok: true, channel: { id: 'G1' } },
      'chat.postMessage': { ok: true, ts: '1.1' }
    }[method];
    return { status: 200, headers: new Map(), json: async () => body };
  };
  const without = createSlackClient({ token: 'xoxb-t', fetchImpl: fake('chat:write,im:write') });
  const from = await without.sharer('dana@x.com');
  assert.deepStrictEqual(from, { id: 'UDANA', name: 'Dana Whitfield', avatar: 'https://img/d.png' });
  assert.strictEqual((await without.resolveDestination({ type: 'dm', person: 'pat@x.com' }, { from })).groupDm, false);
  const withScopes = createSlackClient({ token: 'xoxb-t', fetchImpl: fake('chat:write,im:write,mpim:write,chat:write.customize') });
  const d = await withScopes.resolveDestination({ type: 'dm', person: 'pat@x.com' }, { from });
  assert.strictEqual(d.groupDm, true);
  assert.deepStrictEqual(opened, ['URECIP', 'UDANA,URECIP']);
  const [msg] = conversationMessages({ agent: 'Pulse Agent', sharedBy: 'Dana Whitfield', sharerId: 'UDANA', client: 'Northstar', turns: [{ question: 'q', answer: 'a' }] });
  assert.ok(JSON.stringify(msg.blocks).includes('<@UDANA> (Northstar)'));
});

test('channel post that @mentions someone starts a group chat with the sharer and them, linking to the post', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    const method = url.replace('https://slack.com/api/', '').split('?')[0];
    if (method === 'auth.test') return { status: 200, headers: new Map([['x-oauth-scopes', 'chat:write,mpim:write,chat:write.customize']]), json: async () => ({ ok: true }) };
    calls.push([method, opts?.body ? JSON.parse(opts.body) : null]);
    const body = { 'conversations.open': { ok: true, channel: { id: 'G9' } }, 'chat.postMessage': { ok: true, ts: '2.2' } }[method];
    return { status: 200, headers: new Map(), json: async () => body };
  };
  const slack = createSlackClient({ token: 'xoxb-t', fetchImpl: fakeFetch });
  const from = { id: 'UDANA', name: 'Dana Whitfield', avatar: 'https://img/d.png' };
  const chat = await slack.openMentionChat({ from, mentioned: { id: 'USAM', name: 'Sam Patel', isBot: false }, channelName: 'northstar-enterprises', permalink: 'https://x.slack.com/p1', what: 'a Data Agent conversation', note: 'before Thursday?' });
  assert.deepStrictEqual(chat, { channel: 'G9', name: 'Sam Patel' });
  assert.deepStrictEqual(calls[0], ['conversations.open', { users: 'UDANA,USAM' }]);
  const msg = calls[1][1];
  assert.strictEqual(msg.channel, 'G9');
  assert.strictEqual(msg.username, 'Dana Whitfield');
  assert.ok(msg.text.includes('<@USAM>') && msg.text.includes('<https://x.slack.com/p1|a Data Agent conversation in #northstar-enterprises>') && msg.text.includes('>before Thursday?'));
  // No chat when tagging yourself, or without a sharer in Slack.
  assert.strictEqual(await slack.openMentionChat({ from, mentioned: { id: 'UDANA', name: 'Dana' }, channelName: 'x' }), null);
  assert.strictEqual(await slack.openMentionChat({ from: null, mentioned: { id: 'USAM', name: 'Sam' }, channelName: 'x' }), null);
});
