// "Connect Slack": each portal user signs in to Slack once, so messages they send from the portal as a Direct
// message go out AS THEM — a normal 1:1 DM between them and the person they picked, with no app in the chat.
//
// Flow: Sign in with Slack (OAuth v2, user scopes) → Slack redirects to /api/slack/oauth/callback → we exchange the
// code for the user's xoxp- token and keep it, encrypted, keyed by portal user id.
//
// Storage: Heroku wipes local files on restart, and this app has no database. So tokens are kept in memory and, when
// PORTAL_HEROKU_API_KEY + PORTAL_HEROKU_APP are set, persisted to the SLACK_USER_TOKENS config var (AES-256-GCM encrypted with a
// key derived from SESSION_SECRET). Setting a config var restarts the dyno, which reloads them. Locally they're also
// written to data/slack-user-tokens.json (git-ignored).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const USER_SCOPES = ['chat:write', 'im:write', 'users:read'];
const FILE = path.join(__dirname, '..', '..', 'data', 'slack-user-tokens.json');

function createSlackUsers({ clientId, clientSecret, sessionSecret, herokuApiKey, herokuApp, fetchImpl = fetch, log = console, file = FILE, fromEnv = process.env.SLACK_USER_TOKENS }) {
  const configured = Boolean(clientId && clientSecret);
  const key = crypto.createHash('sha256').update(`slack-user-tokens:${sessionSecret}`).digest();

  const seal = (obj) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url');
  };
  const open = (blob) => {
    const b = Buffer.from(String(blob), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  };

  // portal user id -> { token, slackUserId, slackName, at }
  let tokens = {};
  const load = (blob, from) => {
    try {
      tokens = open(blob);
      log.log(`✓ Slack: ${Object.keys(tokens).length} connected user(s) loaded from ${from}`);
    } catch (e) {
      log.warn(`⚠ Slack: couldn't read connected users from ${from} (${e.message}); they'll need to connect again.`);
    }
  };
  if (fromEnv) load(fromEnv, 'SLACK_USER_TOKENS');
  else if (file && fs.existsSync(file)) load(fs.readFileSync(file, 'utf8').trim(), file);

  async function persist() {
    const blob = seal(tokens);
    try {
      if (file) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, blob);
      }
    } catch {
      /* read-only FS: fine on Heroku */
    }
    if (herokuApiKey && herokuApp) {
      const res = await fetchImpl(`https://api.heroku.com/apps/${encodeURIComponent(herokuApp)}/config-vars`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${herokuApiKey}`, Accept: 'application/vnd.heroku+json; version=3', 'Content-Type': 'application/json' },
        body: JSON.stringify({ SLACK_USER_TOKENS: blob })
      });
      if (!res.ok) log.warn(`⚠ Slack: couldn't save connected users to Heroku (HTTP ${res.status}); they'll be lost on the next restart.`);
    }
  }

  // OAuth state: signed, short-lived, bound to the portal user, so a callback can't attach a token to someone else.
  const sign = (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${crypto.createHmac('sha256', key).update(body).digest('base64url')}`;
  };
  const verify = (state) => {
    const [body, sig] = String(state || '').split('.');
    if (!body || !sig) return null;
    const want = crypto.createHmac('sha256', key).update(body).digest('base64url');
    if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p.exp > Date.now() ? p : null;
  };

  // team: the workspace the app lives in. This workspace is inside an Enterprise Grid org; without it, signing in
  // during the flow went to the org's sign-in and ended on "Sign in to your workspace" instead of the Allow screen.
  // popup: the flow runs in a popup window the portal opened; the callback closes it instead of redirecting.
  function authorizeUrl({ portalUserId, redirectUri, returnTo = '/', team, popup = false }) {
    const state = sign({ uid: portalUserId, back: returnTo, pop: popup ? 1 : 0, exp: Date.now() + 10 * 60 * 1000 });
    return `https://slack.com/oauth/v2/authorize?${new URLSearchParams({ client_id: clientId, user_scope: USER_SCOPES.join(','), redirect_uri: redirectUri, state, ...(team ? { team } : {}) })}`;
  }

  /**
   * Finish sign-in. Returns { portalUserId, returnTo, slackName }.
   * expect: { id, name } of this persona's own Slack account (looked up by the caller with the bot token). Compared
   * by Slack user ID, not email: a user token with users:read gets no email back from users.info (that needs
   * users:read.email), so an email check refused even the right account (verified 2026-12-01).
   */
  // ownerOf(slackUserId) → portal user id whose Slack account that is (or null). Used when someone signs in to Slack
  // as a different persona than the portal user: that sign-in is kept for the persona it belongs to instead of thrown away.
  async function complete({ code, state, redirectUri, expect, ownerOf = async () => null }) {
    const st = verify(state);
    if (!st) throw Object.assign(new Error('This Slack sign-in link expired. Start again from the portal.'), { status: 400 });
    const res = await fetchImpl('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri })
    });
    const j = await res.json();
    if (!j.ok) throw Object.assign(new Error(`Slack sign-in failed: ${j.error}`), { status: 400 });
    const userToken = j.authed_user?.access_token;
    if (!userToken) throw Object.assign(new Error('Slack didn’t return a user token. Check the app’s User Token Scopes.'), { status: 400 });
    const who = await fetchImpl(`https://slack.com/api/users.info?${new URLSearchParams({ user: j.authed_user.id })}`, { headers: { Authorization: `Bearer ${userToken}` } }).then((r) => r.json());
    const signedInAs = who.user?.profile?.real_name || who.user?.name || j.authed_user.id;
    // Must be this persona's own Slack account, or Dana's DMs would come from someone else.
    if (expect?.id && j.authed_user.id !== expect.id) {
      // Not revoked: Slack can hand back the same token that persona already uses, so revoking could disconnect them.
      const owner = await ownerOf(j.authed_user.id);
      if (owner) {
        tokens[owner] = { token: userToken, slackUserId: j.authed_user.id, slackName: signedInAs, at: new Date().toISOString() };
        await persist();
      }
      throw Object.assign(new Error(`This browser is signed in to Slack as ${signedInAs}${owner ? ` (now connected for ${signedInAs})` : ''}. To connect ${expect.name}, sign out of Slack first, then try again.`), { status: 409, wrongAccount: true });
    }
    tokens[st.uid] = { token: userToken, slackUserId: j.authed_user.id, slackName: signedInAs, at: new Date().toISOString() };
    await persist();
    return { portalUserId: st.uid, returnTo: st.back, popup: Boolean(st.pop), slackName: signedInAs };
  }

  const tokenFor = (portalUserId) => tokens[portalUserId]?.token || null;
  const statusFor = (portalUserId) => (tokens[portalUserId] ? { connected: true, slackName: tokens[portalUserId].slackName } : { connected: false });

  async function disconnect(portalUserId) {
    const t = tokens[portalUserId]?.token;
    delete tokens[portalUserId];
    await persist();
    if (t) await fetchImpl('https://slack.com/api/auth.revoke', { method: 'POST', headers: { Authorization: `Bearer ${t}` } }).catch(() => {});
  }

  /** A stored token stopped working (revoked, app reinstalled): forget it so the user is asked to connect again. */
  async function forget(portalUserId) {
    delete tokens[portalUserId];
    await persist().catch(() => {});
  }

  return { configured, authorizeUrl, complete, tokenFor, statusFor, disconnect, forget, USER_SCOPES };
}

module.exports = { createSlackUsers };
