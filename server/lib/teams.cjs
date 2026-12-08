// Microsoft Teams sharing — MOCKED (no Teams tenant is connected). The portal builds the real payload a Teams
// integration would send (an Adaptive Card 1.5, the format Teams incoming webhooks / Workflows and the Graph
// chatMessage API accept), records it, and returns it so the UI can show exactly what would be posted.
// Nothing leaves the server. To go live later, POST `card` to a Teams Workflows webhook URL per channel, or send it
// with Graph (POST /teams/{id}/channels/{id}/messages, /chats/{id}/messages) as an adaptiveCard attachment.

const MAX_SENT = 200;
const sent = []; // newest last; in memory only (demo)

/** Mock Teams destinations for a tenant: its team's channels, plus people it could chat with. */
function directoryFor(tenant, users) {
  const team = `${tenant.shortName || tenant.clientName} × ALPA`;
  const channels = ['General', 'Infrastructure Ops', 'IT Leadership'].map((c) => ({ id: `${tenant.id}:${c.toLowerCase().replace(/\s+/g, '-')}`, team, name: c }));
  const people = [
    ...users.filter((u) => u.tenantId === tenant.id).map((u) => ({ name: u.name, email: u.email, title: u.title || '' })),
    ...(tenant.accountManager?.email ? [{ name: tenant.accountManager.name, email: tenant.accountManager.email, title: `${tenant.accountManager.title || 'Client Partner'} · ALPA` }] : [])
  ];
  return { team, channels, people };
}

/** Resolve a destination against the tenant's mock directory, or throw a user-facing error. */
function resolve(dir, dest) {
  if (dest?.type === 'chat') {
    const p = dir.people.find((x) => x.email.toLowerCase() === String(dest.person || '').trim().toLowerCase());
    if (!p) throw Object.assign(new Error('Choose someone from the list to chat with in Teams.'), { status: 400 });
    return { label: `a chat with ${p.name}`, kind: 'chat', person: p, mention: null };
  }
  const ch = dir.channels.find((c) => c.id === dest?.channel);
  if (!ch) throw Object.assign(new Error('Choose a Teams channel.'), { status: 400 });
  const m = dest.mention ? dir.people.find((x) => x.email.toLowerCase() === String(dest.mention).trim().toLowerCase()) : null;
  if (dest.mention && !m) throw Object.assign(new Error('Choose the person to @mention from the list.'), { status: 400 });
  return { label: `${ch.team} › ${ch.name}${m ? ` (mentioning ${m.name})` : ''}`, kind: 'channel', channel: ch, mention: m };
}

const stripTags = (s) => String(s ?? '').replace(/<[^>]+>/g, '');
const CITATIONS = /\[\[(\d+)\]\]\(([^)]*)\)|\[\[inline-viz-citation(?:-embedded)?\]\]\(([^)]*)\)/g;

/** Pulse markup / Data Agent markdown → the Markdown subset Adaptive Card TextBlocks render (bold, bullets, links). */
function toCardMarkdown(text) {
  return String(text || '')
    .replace(CITATIONS, '')
    .replace(/<span\s+data-type="[^"]*"[^>]*>(.*?)<\/span>|<llm_value[^>]*>(.*?)<\/llm_value>/g, (m, a, b) => `**${stripTags(a ?? b)}**`)
    .replace(/<[^>]+>/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, '').replace(/^\s*#{1,6}\s+(.*)$/, '**$1**').replace(/^(\s*)\*\s+/, '$1- '))
    .join('\n')
    .replace(/\*\*\s*\*\*/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const text = (t, extra = {}) => ({ type: 'TextBlock', text: t, wrap: true, ...extra });
const mentionEntity = (p) => ({ type: 'mention', text: `<at>${p.name}</at>`, mentioned: { id: p.email, name: p.name } });

function card(body, { mention, link }) {
  return {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.5',
    body,
    ...(link ? { actions: [{ type: 'Action.OpenUrl', title: 'Open the ALPA portal', url: link }] } : {}),
    msteams: { width: 'Full', ...(mention ? { entities: [mentionEntity(mention)] } : {}) }
  };
}

function header({ mention, sharedBy, client, what }) {
  return text(`${mention ? `<at>${mention.name}</at> ` : ''}**${sharedBy}** (${client}) shared ${what}`, { size: 'Medium' });
}

/** A whole AI conversation: header, optional note, then every question with its full answer. */
function conversationCard({ agent, sharedBy, client, scope, note, mention, turns, link }) {
  const body = [header({ mention, sharedBy, client, what: `a **${agent}** conversation` })];
  if (note?.trim()) body.push({ type: 'Container', style: 'emphasis', items: [text(note.trim(), { isSubtle: true })] });
  turns.forEach((t, i) => {
    body.push({ type: 'Container', separator: true, spacing: 'Medium', items: [text(`**Q${i + 1}. ${stripTags(t.question)}**`), text(toCardMarkdown(t.answer) || '_No answer was returned._')] });
  });
  body.push(text(`${scope ? `${scope} · ` : ''}From the ALPA client portal`, { size: 'Small', isSubtle: true, spacing: 'Medium' }));
  return card(body, { mention, link });
}

/** A chart mark selection: header, note, then the selected rows as a Table element (first 25). */
function selectionCard({ sharedBy, client, view, worksheet, note, mention, columns, rows, link }) {
  const cols = (columns?.length ? columns : Object.keys(rows?.[0] || {})).slice(0, 8);
  const shown = (rows || []).slice(0, 25);
  const cell = (v) => ({ type: 'TableCell', items: [text(String(v ?? ''), { size: 'Small' })] });
  const body = [header({ mention, sharedBy, client, what: `a selection from **${view}**` })];
  if (note?.trim()) body.push({ type: 'Container', style: 'emphasis', items: [text(note.trim(), { isSubtle: true })] });
  if (cols.length && shown.length) {
    body.push(text(`**${worksheet}** · ${rows.length} selected`, { spacing: 'Medium' }));
    body.push({
      type: 'Table',
      gridStyle: 'accent',
      firstRowAsHeaders: true,
      columns: cols.map(() => ({ width: 1 })),
      rows: [{ type: 'TableRow', style: 'accent', cells: cols.map((c) => ({ type: 'TableCell', items: [text(`**${c}**`, { size: 'Small' })] })) }, ...shown.map((r) => ({ type: 'TableRow', cells: cols.map((c) => cell(r[c])) }))]
    });
  }
  const more = (rows?.length || 0) - shown.length;
  body.push(text(`${more > 0 ? `+${more} more rows not shown · ` : ''}From the ALPA client portal`, { size: 'Small', isSubtle: true }));
  return card(body, { mention, link });
}

/** The Home page "Needs attention" summary: off-track metrics as fact sets, the on-track list, then Pulse's summary. */
function attentionCard({ sharedBy, client, note, mention, summary, metrics = [], onTrack = [], link }) {
  const body = [header({ mention, sharedBy, client, what: '**Needs attention** from their metrics' })];
  if (note?.trim()) body.push({ type: 'Container', style: 'emphasis', items: [text(note.trim(), { isSubtle: true })] });
  for (const m of metrics.slice(0, 8)) {
    body.push({
      type: 'Container',
      separator: true,
      items: [
        text(`**${m.name}**${m.source ? ` · ${m.source}` : ''} — Off track`, { color: 'Attention' }),
        { type: 'FactSet', facts: [m.issue && { title: 'Issue', value: toCardMarkdown(m.issue) }, m.expectation && { title: 'Expected', value: toCardMarkdown(m.expectation) }, m.drivers?.length && { title: 'Driven by', value: m.drivers.join(' · ') }].filter(Boolean) }
      ]
    });
  }
  if (onTrack.length) body.push(text(`**On track:** ${onTrack.map((o) => `${o.name}${o.note ? ` (${o.note})` : ''}`).join(' · ')}`, { color: 'Good', separator: true }));
  const md = toCardMarkdown(summary);
  if (md) body.push({ type: 'Container', separator: true, spacing: 'Medium', items: [text('**Full summary from Tableau Pulse**'), text(md)] });
  body.push(text('From the ALPA client portal', { size: 'Small', isSubtle: true }));
  return card(body, { mention, link });
}

function record(entry) {
  const item = { id: `teams-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString(), ...entry };
  sent.push(item);
  if (sent.length > MAX_SENT) sent.shift();
  return item;
}

// ALPA wording on every card the portal sends to Teams.
const { maskDeep } = require('./mask.cjs');
const masked = (fn) => (...a) => maskDeep(fn(...a));

module.exports = { directoryFor, resolve, conversationCard: masked(conversationCard), selectionCard: masked(selectionCard), attentionCard: masked(attentionCard), toCardMarkdown, record, sent };
