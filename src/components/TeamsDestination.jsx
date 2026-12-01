// Where a (mocked) Microsoft Teams share goes: a channel in the customer's team (optionally @mentioning someone)
// or a chat with a person. The directory comes from GET /api/teams/directory — mock data, no Teams tenant.
import { useEffect, useId, useState } from 'react';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';

export const emptyTeamsDestination = () => ({ type: 'channel', channel: '', mention: '', person: '' });
export const isTeamsDestinationReady = (d) => (d.type === 'chat' ? Boolean(d.person) : Boolean(d.channel));
export const teamsPayload = (d) => (d.type === 'chat' ? { type: 'chat', person: d.person } : { type: 'channel', channel: d.channel, ...(d.mention ? { mention: d.mention } : {}) });

let directoryPromise = null;
export function useTeamsDirectory() {
  const { me } = useSession();
  const userId = me?.user?.id;
  const [dir, setDir] = useState({ loading: true, channels: [], people: [], team: '' });
  useEffect(() => {
    let alive = true;
    // Cached per signed-in user: a cache shared across sign-ins showed the previous user's channel (verified
    // 2026-12-01: Dana / Northstar saw #crestline after switching from Priya).
    if (directoryPromise?.userId !== userId) directoryPromise = Object.assign(api('/api/teams/directory'), { userId });
    directoryPromise
      .then((d) => alive && setDir({ loading: false, ...d }))
      .catch((e) => {
        directoryPromise = null;
        if (alive) setDir({ loading: false, channels: [], people: [], team: '', error: e.message });
      });
    return () => {
      alive = false;
    };
  }, [userId]);
  return dir;
}

export const describeTeamsDestination = (d, dir) => {
  const person = (email) => dir.people.find((p) => p.email === email)?.name || email;
  if (d.type === 'chat') return d.person ? `Chat with ${person(d.person)}` : 'Chat';
  const ch = dir.channels.find((c) => c.id === d.channel);
  return ch ? `${ch.team} › ${ch.name}${d.mention ? ` · @${person(d.mention)}` : ''}` : 'a channel';
};

export default function TeamsDestination({ value, onChange }) {
  const id = useId();
  const dir = useTeamsDirectory();
  const set = (patch) => onChange({ ...value, ...patch });

  useEffect(() => {
    if (dir.loading) return;
    // Keep choices inside THIS customer's directory (it changes when the user switches).
    const patch = {};
    if (!dir.channels.some((c) => c.id === value.channel) && dir.channels[0]) patch.channel = dir.channels[0].id;
    if (!dir.people.some((p) => p.email === value.person) && dir.people[0]) patch.person = dir.people[0].email;
    if (value.mention && !dir.people.some((p) => p.email === value.mention)) patch.mention = '';
    if (Object.keys(patch).length) set(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir.loading, dir.channels, dir.people]);

  const people = (
    <>
      {dir.people.map((p) => (
        <option key={p.email} value={p.email}>
          {p.name}
          {p.title ? ` — ${p.title}` : ''}
        </option>
      ))}
    </>
  );

  return (
    <div className="slack-dest">
      <div className="seg slack-seg" role="radiogroup" aria-label="Send to">
        <button type="button" role="radio" aria-checked={value.type === 'channel'} onClick={() => set({ type: 'channel' })}>
          Channel
        </button>
        <button type="button" role="radio" aria-checked={value.type === 'chat'} onClick={() => set({ type: 'chat' })}>
          Chat
        </button>
      </div>
      {value.type === 'channel' ? (
        <div className="slack-dest-row">
          <div className="field">
            <label htmlFor={`${id}-ch`}>Channel{dir.team ? ` in ${dir.team}` : ''}</label>
            <select id={`${id}-ch`} className="input" value={value.channel} onChange={(e) => set({ channel: e.target.value })} disabled={dir.loading}>
              {dir.loading && <option value="">Loading…</option>}
              {dir.channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${id}-at`}>
              @mention <span className="muted">(optional)</span>
            </label>
            <select id={`${id}-at`} className="input" value={value.mention} onChange={(e) => set({ mention: e.target.value })} disabled={dir.loading}>
              <option value="">No one</option>
              {people}
            </select>
          </div>
        </div>
      ) : (
        <div className="field">
          <label htmlFor={`${id}-p`}>Person</label>
          <select id={`${id}-p`} className="input" value={value.person} onChange={(e) => set({ person: e.target.value })} disabled={dir.loading}>
            {people}
          </select>
        </div>
      )}
      {dir.error && <div className="error-msg">{dir.error}</div>}
      <div className="muted slack-dest-hint">Teams preview — no Teams tenant is connected, so nothing is sent. The portal builds the exact Adaptive Card it would post.</div>
    </div>
  );
}

/** Rough on-page rendering of the Adaptive Card the server built (TextBlock, Container, Table). */
export function AdaptiveCardPreview({ card }) {
  const md = (t) =>
    String(t || '')
      .split('\n')
      .map((line, i) => {
        const bullet = /^\s*[-*]\s+/.test(line);
        const parts = line.replace(/^\s*[-*]\s+/, '').split(/(\*\*[^*]+\*\*|<at>[^<]+<\/at>)/g);
        const out = parts.map((p, j) => (/^\*\*/.test(p) ? <b key={j}>{p.slice(2, -2)}</b> : /^<at>/.test(p) ? <span key={j} className="teams-at">@{p.slice(4, -5)}</span> : p));
        return bullet ? (
          <div key={i} className="teams-bullet">
            • {out}
          </div>
        ) : (
          <div key={i}>{out.length ? out : ' '}</div>
        );
      });
  const el = (b, k) => {
    if (b.type === 'TextBlock') return <div key={k} className={`teams-tb${b.isSubtle ? ' is-subtle' : ''}${b.size === 'Small' ? ' is-small' : ''}`}>{md(b.text)}</div>;
    if (b.type === 'Container') return <div key={k} className={`teams-container${b.style === 'emphasis' ? ' is-emphasis' : ''}${b.separator ? ' has-sep' : ''}`}>{b.items.map(el)}</div>;
    if (b.type === 'Table')
      return (
        <div key={k} className="slack-table">
          <table>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.cells.map((c, j) => (i === 0 ? <th key={j}>{c.items.map((x) => String(x.text).replace(/\*\*/g, ''))}</th> : <td key={j}>{c.items.map((x) => x.text)}</td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    return null;
  };
  return (
    <div className="teams-card">
      {card.body.map(el)}
      {card.actions?.map((a) => (
        <span key={a.title} className="teams-action">
          {a.title}
        </span>
      ))}
    </div>
  );
}
