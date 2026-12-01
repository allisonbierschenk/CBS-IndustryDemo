// Slack Web API client for sharing portal content (AI chat conversations, chart selections) to Slack.
// Bot token (SLACK_BOT_TOKEN, xoxb-…) stays on the server. Scopes used:
//   chat:write, chat:write.public (post to public channels without joining), channels:read + groups:read
//   (resolve #names), users:read + users:read.email (find people by email), im:write (DMs).
// Without a token the portal stays in demo mode (shares are recorded, nothing is posted).

const API = 'https://slack.com/api/';

// Friendly messages for the Slack error codes a portal user can actually hit.
const ERRORS = {
  channel_not_found: 'That Slack channel doesn’t exist (or it’s private and the app hasn’t been invited).',
  not_in_channel: 'The app isn’t in that private channel. Run /invite @Apex Client Portal in the channel, then try again.',
  is_archived: 'That Slack channel is archived.',
  users_not_found: 'No one in the Slack workspace has that email address.',
  user_not_found: 'That Slack user wasn’t found.',
  cannot_dm_bot: 'That address belongs to a bot, which can’t receive direct messages.',
  msg_too_long: 'The message is too long for Slack.',
  invalid_auth: 'Slack rejected the app’s token (SLACK_BOT_TOKEN). Reinstall the app and update the token.',
  token_revoked: 'The Slack app’s token was revoked. Reinstall the app and update SLACK_BOT_TOKEN.',
  account_inactive: 'The Slack app’s token is no longer active. Reinstall the app and update SLACK_BOT_TOKEN.',
  missing_scope: 'The Slack app is missing a permission. Add it under OAuth & Permissions and reinstall.'
};

class SlackError extends Error {
  constructor(code, detail) {
    super(ERRORS[code] || `Slack error: ${code}${detail ? ` (${detail})` : ''}`);
    this.code = code;
    this.status = ['invalid_auth', 'token_revoked', 'account_inactive', 'missing_scope'].includes(code) ? 502 : 400;
  }
}

function createSlackClient({ token, fetchImpl = fetch } = {}) {
  const connected = /^xoxb-/.test(token || '');

  async function call(method, body, { get = false, retried = false } = {}) {
    if (!connected) throw new SlackError('not_connected');
    const url = get ? `${API}${method}?${new URLSearchParams(body)}` : `${API}${method}`;
    const res = await fetchImpl(url, {
      method: get ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, ...(get ? {} : { 'Content-Type': 'application/json; charset=utf-8' }) },
      body: get ? undefined : JSON.stringify(body)
    });
    if (res.status === 429 && !retried) {
      const wait = Math.min(Number(res.headers.get('retry-after') || 1), 10) * 1000;
      await new Promise((r) => setTimeout(r, wait));
      return call(method, body, { get, retried: true });
    }
    const json = await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }));
    if (!json.ok) throw new SlackError(json.error, json.needed ? `needs ${json.needed}` : undefined);
    return json;
  }

  // Channel name → { id, name, isPrivate }. Lists public channels plus private ones the app is in; cached briefly.
  let channelCache = { at: 0, list: [] };
  async function channels() {
    // 60 s: a channel renamed or created in Slack shows up within a minute (the call takes ~0.3 s).
    if (Date.now() - channelCache.at < 60 * 1000) return channelCache.list;
    const list = [];
    let cursor = '';
    for (let page = 0; page < 20; page++) {
      const j = await call('conversations.list', { types: 'public_channel,private_channel', exclude_archived: 'true', limit: '1000', cursor }, { get: true });
      list.push(...j.channels.map((c) => ({ id: c.id, name: c.name, isPrivate: Boolean(c.is_private), members: c.num_members ?? null, purpose: c.purpose?.value || c.topic?.value || '' })));
      cursor = j.response_metadata?.next_cursor || '';
      if (!cursor) break;
    }
    channelCache = { at: Date.now(), list };
    return list;
  }

  // Active people in the workspace (no bots, no deactivated accounts), for the destination picker. Cached briefly.
  let peopleCache = { at: 0, list: [] };
  async function people() {
    if (Date.now() - peopleCache.at < 10 * 60 * 1000) return peopleCache.list;
    const list = [];
    let cursor = '';
    for (let page = 0; page < 50; page++) {
      const j = await call('users.list', { limit: '200', cursor }, { get: true });
      for (const m of j.members || []) {
        if (m.deleted || m.is_bot || m.is_app_user || m.id === 'USLACKBOT' || !m.profile?.email) continue;
        list.push({ name: m.profile.real_name || m.real_name || m.name, email: m.profile.email, title: m.profile.title || '' });
      }
      cursor = j.response_metadata?.next_cursor || '';
      if (!cursor) break;
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    peopleCache = { at: Date.now(), list };
    return list;
  }

  async function resolveChannel(input) {
    const raw = String(input || '').trim();
    const name = raw.replace(/^#/, '').toLowerCase();
    if (!name) throw new SlackError('channel_not_found');
    const list = await channels();
    const hit = list.find((c) => c.name === name || c.id === raw);
    if (!hit) throw new SlackError('channel_not_found');
    return hit;
  }

  async function resolveUser(input) {
    const raw = String(input || '').trim();
    if (/^[UW][A-Z0-9]{6,}$/.test(raw)) {
      const j = await call('users.info', { user: raw }, { get: true });
      return { id: j.user.id, name: j.user.profile?.real_name || j.user.name, isBot: j.user.is_bot };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) throw new SlackError('users_not_found');
    const j = await call('users.lookupByEmail', { email: raw }, { get: true });
    return { id: j.user.id, name: j.user.profile?.real_name || j.user.name, isBot: j.user.is_bot };
  }

  /**
   * Resolve where a share goes.
   * dest: { type: 'channel', channel: '#name', mention?: email } | { type: 'dm', person: email }
   * → { channel: id to post to, label: shown to the user, mention: '<@U…>' | '' }
   */
  async function resolveDestination(dest) {
    if (dest?.type === 'dm') {
      const user = await resolveUser(dest.person);
      if (user.isBot) throw new SlackError('cannot_dm_bot');
      const im = await call('conversations.open', { users: user.id });
      return { channel: im.channel.id, label: `a direct message to ${user.name}`, mention: '' };
    }
    const ch = await resolveChannel(dest?.channel);
    const user = dest?.mention ? await resolveUser(dest.mention) : null;
    return { channel: ch.id, label: `#${ch.name}${user ? ` (mentioning ${user.name})` : ''}`, mention: user ? `<@${user.id}>` : '' };
  }

  const post = (channel, { text, blocks, thread_ts }) => call('chat.postMessage', { channel, text, blocks, thread_ts, unfurl_links: false, unfurl_media: false });
  const permalink = (channel, ts) =>
    call('chat.getPermalink', { channel, message_ts: ts }, { get: true })
      .then((j) => j.permalink)
      .catch(() => null);

  return { connected, call, channels, people, resolveChannel, resolveUser, resolveDestination, post, permalink };
}

// ── Formatting ───────────────────────────────────────────────────────────────

/** Escape text for Slack mrkdwn. Also neutralises <!channel>/<@U…> pings typed by users. */
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stripTags = (s) => String(s ?? '').replace(/<[^>]+>/g, '');

const CITATIONS = /\[\[(\d+)\]\]\(([^)]*)\)|\[\[inline-viz-citation(?:-embedded)?\]\]\(([^)]*)\)/g;
const B = '\u0001'; // bold marker, swapped for * after escaping
const K = '\u0002'; // placeholder for pre-built links

/**
 * Pulse brief markup / Data Agent markdown → Slack mrkdwn.
 * Same rules as src/components/PulseMarkup.jsx: headings, bullets, **bold**, <span data-type> and <llm_value>
 * shown bold, citation tokens dropped. Markdown links become Slack links.
 */
function toMrkdwn(text) {
  const kept = [];
  let s = String(text || '').replace(CITATIONS, '');
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, label, url) => {
    kept.push(`<${url.replace(/[<>|]/g, '')}|${esc(stripTags(label)).replace(/\|/g, '/')}>`);
    return `${K}${kept.length - 1}${K}`;
  });
  s = s.replace(/<span\s+data-type="[^"]*"[^>]*>(.*?)<\/span>|<llm_value[^>]*>(.*?)<\/llm_value>/g, (m, a, b) => `${B}${stripTags(a ?? b)}${B}`);
  s = s.replace(/\*\*(.+?)\*\*/g, `${B}$1${B}`);
  s = esc(stripTags(s));

  const lines = s.split('\n').map((line) => {
    const t = line.replace(/[ \t]+$/, '');
    const head = /^\s*#{1,6}\s+(.*)$/.exec(t);
    if (head) return `${B}${head[1].replaceAll(B, '').trim()}${B}`;
    const bullet = /^(\s*)[-*]\s+(.*)$/.exec(t);
    if (bullet) return `${bullet[1]}•  ${bullet[2]}`;
    return t;
  });
  s = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  // Bold markers → *x*. Slack needs the asterisks hard against the text, so trim inside them.
  s = s.replace(new RegExp(`${B}([^${B}]*)${B}`, 'g'), (m, inner) => (inner.trim() ? `*${inner.trim()}*` : inner));
  s = s.replaceAll(B, '');
  return s.replace(new RegExp(`${K}(\\d+)${K}`, 'g'), (m, i) => kept[Number(i)]);
}

/** Split text into pieces that fit a Slack section block (3000 chars), on paragraph then line boundaries. */
function chunk(text, max = 2900) {
  const out = [];
  let cur = '';
  const push = (piece) => {
    if (!cur) cur = piece;
    else if (cur.length + 1 + piece.length <= max) cur += `\n${piece}`;
    else {
      out.push(cur);
      cur = piece;
    }
  };
  for (const line of String(text).split('\n')) {
    if (line.length <= max) push(line);
    else for (let i = 0; i < line.length; i += max) push(line.slice(i, i + max));
  }
  if (cur) out.push(cur);
  return out;
}

const section = (text) => ({ type: 'section', text: { type: 'mrkdwn', text } });
const context = (text) => ({ type: 'context', elements: [{ type: 'mrkdwn', text }] });
const trunc = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

/**
 * Messages for a whole AI conversation: one parent post (who, what, note, the questions asked) and one
 * threaded reply per question with the full answer — keeps the channel readable and long chats under limits.
 * turns: [{ question, answer }]
 */
function conversationMessages({ agent, sharedBy, client, scope, note, mention, turns }) {
  const n = turns.length;
  const questions = turns.map((t, i) => `${i + 1}. ${esc(trunc(t.question, 200))}`).join('\n');
  const intro = `${mention ? `${mention} ` : ''}*${esc(sharedBy)}* (${esc(client)}) shared a *${esc(agent)}* conversation`;
  const parentBlocks = [section(intro)];
  if (note?.trim()) parentBlocks.push(section(`>${esc(note.trim()).replace(/\n/g, '\n>')}`));
  parentBlocks.push(section(chunk(`*${n === 1 ? 'Question' : `${n} questions`}*\n${questions}`)[0]));
  parentBlocks.push(context(`${scope ? `${esc(scope)} · ` : ''}Full answers in the thread · From the Apex Client Value Intelligence portal`));
  const parent = { text: `${mention ? `${mention} ` : ''}${sharedBy} shared a ${agent} conversation: “${trunc(turns[0]?.question || '', 120)}”`, blocks: parentBlocks };

  const replies = [];
  turns.forEach((t, i) => {
    const answer = toMrkdwn(t.answer) || '_No answer was returned._';
    const blocks = [section(`*Q${i + 1}. ${esc(trunc(t.question, 400))}*`), ...chunk(answer).map(section)];
    // A message holds at most 50 blocks; extremely long answers continue in the next reply.
    for (let j = 0; j < blocks.length; j += 45) {
      replies.push({ text: `Q${i + 1}. ${trunc(t.question, 150)}`, blocks: blocks.slice(j, j + 45) });
    }
  });
  return { parent, replies };
}

/**
 * The Home page "Needs attention" summary: one post with the note, the off-track metrics (issue / expected /
 * drivers) and the on-track list; Pulse's full summary goes in the thread.
 */
function attentionMessages({ sharedBy, client, note, mention, summary, metrics = [], onTrack = [], generatedAt, link }) {
  const when = generatedAt ? new Date(generatedAt).toUTCString().replace(/:\d\d GMT$/, ' UTC') : '';
  const blocks = [section(`${mention ? `${mention} ` : ''}*${esc(sharedBy)}* (${esc(client)}) shared *Needs attention* from their metrics`)];
  if (note?.trim()) blocks.push(section(`>${esc(note.trim()).replace(/\n/g, '\n>')}`));
  for (const m of metrics.slice(0, 8)) {
    const lines = [`:small_red_triangle_down: *${esc(m.name)}*${m.source ? `  _${esc(m.source)}_` : ''}`, m.issue && `*Issue:* ${toMrkdwn(m.issue)}`, m.expectation && `*Expected:* ${toMrkdwn(m.expectation)}`, m.drivers?.length && `*Driven by:* ${esc(m.drivers.join(' · '))}`].filter(Boolean);
    blocks.push(section(chunk(lines.join('\n'))[0]));
  }
  if (onTrack.length) blocks.push(section(chunk(`:white_check_mark: *On track:* ${esc(onTrack.map((o) => `${o.name}${o.note ? ` (${o.note})` : ''}`).join(' · '))}`)[0]));
  blocks.push(context(`Tableau Pulse${when ? ` · ${when}` : ''} · Full summary in the thread${link ? ` · <${link}|Open the portal>` : ''}`));
  const parent = { text: `${mention ? `${mention} ` : ''}${sharedBy} shared Needs attention: ${metrics.map((m) => m.name).join(', ') || 'summary'}`, blocks: blocks.slice(0, 48) };
  const body = toMrkdwn(summary);
  const parts = body ? chunk(body).map(section) : [];
  const replies = [];
  for (let j = 0; j < parts.length; j += 45) replies.push({ text: 'Needs attention: full summary', blocks: [...(j === 0 ? [section('*Full summary from Tableau Pulse*')] : []), ...parts.slice(j, j + 45)] });
  return { parent, replies };
}

/** Message for a chart mark selection: the note plus the selected rows as a fixed-width table. */
function selectionMessage({ sharedBy, client, view, worksheet, note, mention, columns, rows }) {
  const MAX_ROWS = 25;
  const cols = (columns?.length ? columns : Object.keys(rows?.[0] || {})).slice(0, 8);
  const shown = (rows || []).slice(0, MAX_ROWS);
  const cell = (v) => trunc(String(v ?? '').replace(/\s+/g, ' '), 30);
  const widths = cols.map((c) => Math.max(cell(c).length, ...shown.map((r) => cell(r[c]).length)));
  const fmt = (vals) => vals.map((v, i) => v.padEnd(widths[i])).join('  ').trimEnd();
  let table = [fmt(cols.map(cell)), fmt(widths.map((w) => '-'.repeat(w))), ...shown.map((r) => fmt(cols.map((c) => cell(r[c]))))].join('\n');
  if (table.length > 2800) table = `${table.slice(0, 2800)}\n…`;
  const more = (rows?.length || 0) - shown.length;

  const blocks = [section(`${mention ? `${mention} ` : ''}*${esc(sharedBy)}* (${esc(client)}) shared a selection from *${esc(view)}*`)];
  if (note?.trim()) blocks.push(section(`>${esc(note.trim()).replace(/\n/g, '\n>')}`));
  if (cols.length && shown.length) blocks.push(section(`*${esc(worksheet)}* · ${rows.length} selected\n\`\`\`${esc(table)}\`\`\``));
  blocks.push(context(`${more > 0 ? `+${more} more rows not shown · ` : ''}From the Apex Client Value Intelligence portal`));
  return { text: `${mention ? `${mention} ` : ''}${sharedBy} shared a selection from ${view}`, blocks };
}

module.exports = { createSlackClient, SlackError, toMrkdwn, chunk, conversationMessages, selectionMessage, attentionMessages, esc };
