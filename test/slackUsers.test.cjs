const test = require('node:test');
const assert = require('node:assert');
const { createSlackUsers } = require('../server/lib/slackUsers.cjs');
const { createSlackClient } = require('../server/lib/slack.cjs');

const quiet = { log() {}, warn() {} };
const iso = { file: null, fromEnv: null }; // never touch the real data/slack-user-tokens.json

test('authorize URL asks for user scopes and a signed state bound to the portal user', () => {
  const su = createSlackUsers({ clientId: 'CID', clientSecret: 'S', sessionSecret: 'x'.repeat(40), log: quiet, ...iso });
  const u = new URL(su.authorizeUrl({ portalUserId: 'u-northstar', redirectUri: 'https://app.test/api/slack/oauth/callback' }));
  assert.strictEqual(u.searchParams.get('client_id'), 'CID');
  assert.strictEqual(u.searchParams.get('user_scope'), 'chat:write,im:write,users:read');
  assert.ok(u.searchParams.get('state').includes('.'));
});

test('sign-in as the wrong Slack account is refused; the right one is stored and used', async () => {
  // users.info with a users:read user token returns NO email, as Slack does — the check must not depend on it.
  const fake = (signedInId, realName) => async (url) => {
    if (url.includes('oauth.v2.access')) return { json: async () => ({ ok: true, authed_user: { id: signedInId, access_token: `xoxp-${signedInId}` } }) };
    if (url.includes('users.info')) return { json: async () => ({ ok: true, user: { name: 'x', profile: { real_name: realName } } }) };
    if (url.includes('auth.revoke')) return { json: async () => ({ ok: true }) };
    if (url.includes('api.heroku.com')) return { ok: true };
    throw new Error(`unexpected ${url}`);
  };
  const mk = (id, name) => createSlackUsers({ clientId: 'C', clientSecret: 'S', sessionSecret: 'y'.repeat(40), fetchImpl: fake(id, name), log: quiet, ...iso });
  const dana = { id: 'UDANA', name: 'Dana Whitfield' };
  const redirectUri = 'https://app.test/cb';
  const wrong = mk('UOTHER', 'Jennifer Hynes');
  const state1 = new URL(wrong.authorizeUrl({ portalUserId: 'u-northstar', redirectUri })).searchParams.get('state');
  await assert.rejects(wrong.complete({ code: 'c', state: state1, redirectUri, expect: dana }), /signed in to Slack as Jennifer Hynes\. To connect Dana Whitfield, sign out of Slack first/);
  assert.strictEqual(wrong.tokenFor('u-northstar'), null);
  // Signed in as a DIFFERENT persona: kept for that persona, not thrown away.
  const asMarcus = mk('UMARCUS', 'Marcus Bell');
  const st = new URL(asMarcus.authorizeUrl({ portalUserId: 'u-northstar', redirectUri })).searchParams.get('state');
  await assert.rejects(asMarcus.complete({ code: 'c', state: st, redirectUri, expect: dana, ownerOf: async (id) => (id === 'UMARCUS' ? 'u-meridian' : null) }), /now connected for Marcus Bell/);
  assert.strictEqual(asMarcus.tokenFor('u-meridian'), 'xoxp-UMARCUS');
  assert.strictEqual(asMarcus.tokenFor('u-northstar'), null);

  const right = mk('UDANA', 'Dana Whitfield');
  const state2 = new URL(right.authorizeUrl({ portalUserId: 'u-northstar', redirectUri })).searchParams.get('state');
  const r = await right.complete({ code: 'c', state: state2, redirectUri, expect: dana });
  assert.strictEqual(r.portalUserId, 'u-northstar');
  assert.strictEqual(right.tokenFor('u-northstar'), 'xoxp-UDANA');
  assert.strictEqual(r.slackName, 'Dana Whitfield');
  await assert.rejects(right.complete({ code: 'c', state: 'forged.sig', redirectUri }), /expired/);
});

test('a direct message as the user opens a 1:1 with THEIR token and posts with it (no app in the chat)', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    const method = url.replace('https://slack.com/api/', '').split('?')[0];
    seen.push([method, opts.headers.Authorization, opts.body ? JSON.parse(opts.body) : null]);
    const body = { 'users.lookupByEmail': { ok: true, user: { id: 'USAM', name: 'sam', profile: { real_name: 'Sam Patel' } } }, 'conversations.open': { ok: true, channel: { id: 'D42' } }, 'chat.postMessage': { ok: true, ts: '1.1' } }[method];
    return { status: 200, headers: new Map(), json: async () => body };
  };
  const slack = createSlackClient({ token: 'xoxb-bot', fetchImpl });
  const dest = await slack.directMessageAs('xoxp-dana', 'sam@x.com');
  assert.deepStrictEqual(dest, { channel: 'D42', label: 'a direct message to Sam Patel', mention: '', groupDm: false, asUser: true });
  await slack.postAs('xoxp-dana', dest.channel, { text: 'hi', blocks: [] });
  const open = seen.find(([m]) => m === 'conversations.open');
  assert.strictEqual(open[1], 'Bearer xoxp-dana');
  assert.deepStrictEqual(open[2], { users: 'USAM' }); // only the recipient: a 1:1 between Dana and Sam
  const post = seen.find(([m]) => m === 'chat.postMessage');
  assert.strictEqual(post[1], 'Bearer xoxp-dana');
  assert.ok(!('username' in post[2]) && !('icon_url' in post[2]));
});
