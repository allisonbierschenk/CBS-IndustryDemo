// "Needs attention" — a Tableau Pulse Insight Brief over the metrics this user follows, asked one
// fixed question. The text comes from Pulse; follow-up questions open in the Agent.
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, track } from '../lib/api.js';
import { useContact } from '../context/ContactContext.jsx';
import Icon from './Icon.jsx';
import InfoTip from './InfoTip.jsx';
import PulseMarkup from './PulseMarkup.jsx';
import ShareAttentionDialog from './ShareAttentionDialog.jsx';

// embedded: rendered inside Home's "What needs attention" section, under the briefing's own stories — no card or
// heading of its own, the Pulse rows first. exclude(name) hides metrics a story above already covers (the
// Share dialog still gets every metric).
export default function AttentionPanel({ embedded = false, exclude = () => false }) {
  const contact = useContact();
  const [state, setState] = useState({ loading: true });
  const [expanded, setExpanded] = useState(false);
  const [sharing, setSharing] = useState(false);

  // Pulse's suggested follow-ups that mention this topic become the agenda; otherwise sensible defaults.
  const agendaFor = (name, fallback) => {
    const own = (state.followups || []).filter((q) => q.toLowerCase().includes(name.toLowerCase()));
    return own.length ? own : fallback;
  };
  const contactAbout = (topic, opening, facts, agenda) => {
    track('selection-action', { action: 'attention-contact', metric: topic });
    const when = new Date(state.generatedAt).toLocaleDateString([], { dateStyle: 'medium' });
    contact(
      'Schedule a review',
      [`${opening} It was flagged in my portal's Needs attention summary on ${when}.`, `\nWhat the data shows:\n${facts.filter(Boolean).map((l) => `• ${l}`).join('\n')}`, `\nWhat I'd like to cover:\n${agenda.map((q) => `• ${q}`).join('\n')}`].join('\n')
    );
  };

  const load = useCallback(async (refresh = false) => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const d = await api(`/api/attention${refresh ? '?refresh=1' : ''}`);
      setState({ loading: Boolean(d.stale), ...d });
      // A stale answer shows instantly; the server is already building a fresh one — swap it in when ready.
      // A brief can take longer than Heroku's 30 s router limit (H12 → 503), so retry: the server shares the
      // build already in flight for this user, and returns the cached answer once it has finished.
      if (d.stale) {
        for (let attempt = 1; ; attempt++) {
          try {
            const fresh = await api('/api/attention?wait=1');
            setState({ loading: false, ...fresh });
            break;
          } catch (e) {
            if (attempt >= 4) throw e;
          }
        }
      }
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: s.content ? null : e.message }));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rows = (state.metrics || []).filter((m) => !exclude(m.name));
  const summary = state.content && (
    <>
      <div className={`attention-body${expanded ? '' : ' is-clamped'}`}>
        <PulseMarkup text={state.content} />
      </div>
      <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={() => setExpanded((x) => !x)} aria-expanded={expanded}>
        {expanded ? 'Show less' : embedded ? 'Read Pulse’s full summary' : 'Read the full summary'}
      </button>
    </>
  );
  const Wrap = embedded ? 'div' : 'section';
  return (
    <Wrap className={embedded ? 'attention is-embedded' : 'attention'} aria-labelledby="att-title">
      <div className="attention-head">
        <div>
          <div className="kicker">From your Tableau Pulse metrics</div>
          {embedded ? <h3 id="att-title">Also flagged by Tableau Pulse</h3> : <h2 id="att-title">Pulse: needs attention</h2>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {state.generatedAt && (
            <button className="btn btn-ghost btn-sm" onClick={() => load(true)} disabled={state.loading}>
              {state.loading ? 'Refreshing…' : `Updated ${new Date(state.generatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
            </button>
          )}
          {state.content && (
            <button className="btn btn-ghost btn-sm" onClick={() => setSharing(true)} title="Share this summary to Slack or Microsoft Teams">
              <Icon name="send" />
              Share
            </button>
          )}
          <InfoTip kind="attention" extra={{ generatedAt: state.generatedAt }} label="About Needs attention" />
        </div>
      </div>
      {state.loading && !state.content && (
        <div className="attention-skel" aria-label="Loading">
          <span />
          <span />
          <span />
        </div>
      )}
      {state.error && <div className="error-msg">{state.error}</div>}
      {state.empty && (
        <p className="muted">
          {state.reason} <Link to="/alerts">Follow metrics</Link>
        </p>
      )}
      {state.content && (
        <>
          {!embedded && summary}
          {(rows.length > 0 || state.onTrack?.length > 0) && (
            <div className="att-actions">
              {!embedded && <div className="kicker">Take action</div>}
              {rows.slice(0, 5).map((m) => (
                <ActionRow
                  key={m.metricId}
                  title={m.name}
                  status={m.status}
                  signals={m.signals}
                  issue={m.issue}
                  expectation={m.expectation}
                  drivers={m.drivers}
                  driverGroups={m.driverGroups}
                  ask={m.ask}
                  source={m.source}
                  dashboard={m.dashboard}
                  onContact={() =>
                    contactAbout(
                      m.name,
                      `I'd like to discuss ${m.name} (${m.source}).`,
                      [m.issue, m.expectation, ...(m.drivers || []).map((d) => `Driven by ${d}`)],
                      agendaFor(m.name, [`What is driving the change in ${m.name}?`, 'What should we do about it, and by when?'])
                    )
                  }
                />
              ))}
              {state.onTrack?.length > 0 && (
                <p className="att-ontrack">
                  <Icon name="check" size={14} />
                  <span>
                    <b>On track:</b> {state.onTrack.map((o) => `${o.name} (${o.note})`).join(' · ')}
                  </span>
                </p>
              )}
            </div>
          )}
          {embedded && summary}
          {state.followups?.length > 0 && (
            <div className="attention-followups">
              {state.followups.map((q) => (
                <Link key={q} className="chip-q" to={`/agent?q=${encodeURIComponent(q)}`}>
                  {q}
                  <Icon name="arrowRight" />
                </Link>
              ))}
            </div>
          )}
        </>
      )}
      {sharing && <ShareAttentionDialog metrics={state.metrics || []} onTrack={state.onTrack || []} onClose={() => setSharing(false)} />}
    </Wrap>
  );
}

const STATUS_LABEL = { 'over-budget': 'Over budget', 'off-track': 'Off track', watch: 'Watch' };

function ActionRow({ title, status, signals, issue, expectation, drivers = [], driverGroups, ask, source, dashboard, onContact }) {
  // Older cached rows only carry `issue`; newer ones list every Pulse signal for the metric.
  const list = signals?.length ? signals : [{ kind: 'change', label: 'Issue', text: issue }];
  const groups = driverGroups?.length ? driverGroups : drivers.map((d) => ({ dimension: d.split(':')[0], items: [d.split(':').slice(1).join(':').trim()] }));
  return (
    <div className={`att-row ${status === 'watch' ? 'is-watch' : 'is-negative'}`}>
      <div className="att-what">
        <div className="att-title">
          <b>{title}</b>
          <span className={`att-status${status === 'watch' ? ' is-watch' : ''}`}>{STATUS_LABEL[status] || 'Off track'}</span>
          {list.length > 1 && <span className="att-count">{list.length} signals</span>}
        </div>
        <dl className="att-facts">
          {list.map((x) => (
            <Fragment key={x.kind}>
              <dt className={`sig-${x.kind}`}>{x.label}</dt>
              <dd>{x.text}</dd>
            </Fragment>
          ))}
          <dt>Expected</dt>
          <dd>{expectation}</dd>
          {groups.length > 0 && (
            <>
              <dt>Driven by</dt>
              <dd className="att-drivers">
                {groups.map((g) => (
                  <span key={g.dimension} className="att-driver">
                    <i>{g.dimension}</i> {g.items.join(' · ')}
                  </span>
                ))}
              </dd>
            </>
          )}
        </dl>
      </div>
      <div className="att-btns">
        <Link className="att-icon" to={`/agent?q=${encodeURIComponent(ask)}${source ? `&source=${encodeURIComponent(source)}` : ''}`} title="Ask the Pulse Agent" aria-label={`Ask the Pulse Agent about ${title}`}>
          <Icon name="agent" />
        </Link>
        {dashboard && (
          <Link className="att-icon" to={dashboard.to} title={`Open ${dashboard.title}`} aria-label={`Open ${dashboard.title}`}>
            <Icon name="dashboard" />
          </Link>
        )}
        <button className="att-icon is-dark" onClick={onContact} title="Ask ALPA to act on this" aria-label={`Ask ALPA about ${title}`}>
          <Icon name="mail" />
        </button>
      </div>
    </div>
  );
}
