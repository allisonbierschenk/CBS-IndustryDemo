// Where a Slack share goes: the customer's own channel (optionally @mentioning someone) or a direct message.
// GET /api/slack/directory returns this customer's channel(s) (tenants.json 'slack.channels'; the server only allows
// posting there) and every active person in the workspace, searchable by name, email or title. A typed email
// that isn't in the list is still sent; Slack resolves it and the server reports a clear error if it doesn't exist.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';

export const emptyDestination = () => ({ type: 'channel', channel: '', mention: '', person: '' });

export const isDestinationReady = (d) => (d.type === 'dm' ? /\S+@\S+\.\S+/.test(d.person.trim()) : d.channel.replace(/^#/, '').trim().length > 0);

/** Payload for the API: only the fields for the chosen type. */
export const destinationPayload = (d) =>
  d.type === 'dm' ? { type: 'dm', person: d.person.trim() } : { type: 'channel', channel: `#${d.channel.trim().replace(/^#/, '')}`, ...(d.mention.trim() ? { mention: d.mention.trim() } : {}) };

export const describeDestination = (d, people = []) => {
  const name = (email) => people.find((p) => p.email.toLowerCase() === email.trim().toLowerCase())?.name || email.trim();
  if (d.type === 'dm') return d.person.trim() ? `Direct message to ${name(d.person)}` : 'Direct message';
  const ch = d.channel.trim() ? `#${d.channel.trim().replace(/^#/, '')}` : 'a channel';
  return d.mention.trim() ? `${ch} · @${name(d.mention)}` : ch;
};

// One shared fetch per page load: the directory changes rarely and the server caches it too.
let directoryPromise = null;
export function useSlackDirectory() {
  const { me } = useSession();
  const userId = me?.user?.id;
  const [dir, setDir] = useState({ loading: true, channels: [], people: [] });
  useEffect(() => {
    let alive = true;
    // Cached per signed-in user: a cache shared across sign-ins showed the previous user's channel (verified
    // 2026-12-01: Dana / Northstar saw #crestline after switching from Priya).
    if (directoryPromise?.userId !== userId) directoryPromise = Object.assign(api('/api/slack/directory'), { userId });
    directoryPromise
      .then((d) => alive && setDir({ loading: false, ...d }))
      .catch((e) => {
        directoryPromise = null; // let the next open retry
        if (alive) setDir({ loading: false, channels: [], people: [], error: e.message });
      });
    return () => {
      alive = false;
    };
  }, [userId]);
  return dir;
}

const MAX_SHOWN = 50;

/** Text box with a filtered dropdown. items: [{ value, label, detail, suggested }]. */
function Picker({ id, label, optional, value, onChange, items, placeholder, loading, emptyText }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef(null);
  const listRef = useRef(null);

  const q = value.trim().replace(/^[#@]/, '').toLowerCase();
  const exact = items.some((it) => it.value.toLowerCase() === value.trim().toLowerCase());
  const matches = useMemo(() => {
    const hits = !q || exact ? items : items.filter((it) => `${it.label} ${it.value} ${it.detail || ''}`.toLowerCase().includes(q));
    return hits.slice(0, MAX_SHOWN);
  }, [items, q, exact]);
  const total = !q || exact ? items.length : items.filter((it) => `${it.label} ${it.value} ${it.detail || ''}`.toLowerCase().includes(q)).length;

  useEffect(() => {
    const onDoc = (e) => !wrapRef.current?.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (it) => {
    onChange(it.value);
    setOpen(false);
  };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter' && open && matches[active]) {
      e.preventDefault();
      pick(matches[active]);
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation(); // close the list, not the dialog
      e.nativeEvent.stopImmediatePropagation();
      setOpen(false);
    }
  };

  return (
    <div className="field slack-picker" ref={wrapRef}>
      <label htmlFor={id}>
        {label} {optional && <span className="muted">(optional)</span>}
      </label>
      <div className="slack-picker-box">
        <input
          id={id}
          className="input"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKey}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
        />
        {value && (
          <button type="button" className="slack-picker-clear" aria-label={`Clear ${label}`} onClick={() => onChange('')}>
            ✕
          </button>
        )}
      </div>
      {open && (
        <ul className="slack-picker-list" id={`${id}-list`} role="listbox" ref={listRef}>
          {loading && <li className="slack-picker-note">Loading from Slack…</li>}
          {!loading && !matches.length && <li className="slack-picker-note">{q ? `No match — “${value.trim()}” will be sent as typed.` : emptyText}</li>}
          {matches.map((it, i) => (
            <li
              key={it.value}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(it);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="slack-picker-label">
                {it.label}
                {it.suggested && <span className="slack-picker-tag">Suggested</span>}
              </span>
              {it.detail && <span className="slack-picker-detail">{it.detail}</span>}
            </li>
          ))}
          {total > matches.length && <li className="slack-picker-note">Showing {matches.length} of {total}. Type to narrow it down.</li>}
        </ul>
      )}
    </div>
  );
}

export default function SlackDestination({ value, onChange }) {
  const id = useId();
  const dir = useSlackDirectory();
  const set = (patch) => onChange({ ...value, ...patch });
  const noChannel = !dir.loading && !dir.channels.length;

  // Each customer has its own channel: preselect it (or switch to DM if they have none).
  // Keep the chosen channel one of THIS customer's channels (the list changes when the user switches).
  useEffect(() => {
    if (dir.loading) return;
    const valid = dir.channels.some((c) => c.name === value.channel);
    if (dir.channels.length && !valid) set({ channel: dir.channels[0].name });
    else if (noChannel && value.type === 'channel') set({ type: 'dm', channel: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir.loading, dir.channels]);

  const channelItems = useMemo(
    () =>
      dir.channels.map((c) => ({
        value: c.name,
        label: `${c.isPrivate ? '🔒 ' : ''}${c.name}`,
        detail: [c.members != null ? `${c.members} ${c.members === 1 ? 'member' : 'members'}` : null, c.purpose].filter(Boolean).join(' · '),
        suggested: c.suggested
      })),
    [dir.channels]
  );
  const peopleItems = useMemo(
    () => dir.people.map((p) => ({ value: p.email, label: p.name, detail: [p.title, p.email].filter(Boolean).join(' · '), suggested: p.suggested })),
    [dir.people]
  );

  return (
    <div className="slack-dest">
      <div className="seg slack-seg" role="radiogroup" aria-label="Send to">
        <button type="button" role="radio" aria-checked={value.type === 'channel'} onClick={() => set({ type: 'channel' })} disabled={noChannel} title={noChannel ? 'No Slack channel is set up for your company yet' : undefined}>
          Channel
        </button>
        <button type="button" role="radio" aria-checked={value.type === 'dm'} onClick={() => set({ type: 'dm' })}>
          Direct message
        </button>
      </div>

      {value.type === 'channel' ? (
        <div className="slack-dest-row">
          <div className="field">
            <span className="field-label">Channel</span>
            {channelItems.length > 1 ? (
              <select className="input" aria-label="Channel" value={value.channel} onChange={(e) => set({ channel: e.target.value })}>
                {channelItems.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            ) : (
              // One channel per customer: show it as a plain value, not a control.
              <div className="slack-fixed-channel">{dir.loading ? 'Loading…' : channelItems[0]?.label}</div>
            )}
          </div>
          <Picker
            id={`${id}-at`}
            label="@mention"
            optional
            value={value.mention}
            onChange={(v) => set({ mention: v })}
            items={peopleItems}
            loading={dir.loading}
            placeholder={dir.loading ? 'Loading people…' : 'Search by name or email'}
            emptyText="No people found in the workspace."
          />
        </div>
      ) : (
        <Picker
          id={`${id}-dm`}
          label="Person"
          value={value.person}
          onChange={(v) => set({ person: v })}
          items={peopleItems}
          loading={dir.loading}
          placeholder={dir.loading ? 'Loading people…' : `Search ${peopleItems.length} people by name or email`}
          emptyText="No people found in the workspace."
        />
      )}
      {dir.error && <div className="error-msg">Couldn&apos;t load the Slack directory: {dir.error} You can still type a #channel or an email.</div>}
      <div className="muted slack-dest-hint">
        {value.type === 'dm' ? 'They get a direct message from the Apex Client Portal app.' : noChannel ? 'No Slack channel is set up for your company yet — send a direct message instead.' : 'Your company’s channel. @mention someone to notify them.'}
      </div>
    </div>
  );
}
