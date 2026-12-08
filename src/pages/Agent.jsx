// Agent — natural-language questions answered by the Tableau Pulse Insight Brief API.
// Every word of each answer comes from Pulse; the portal only renders it. Metrics in scope are the
// signed-in customer's Pulse metrics (row-level security applies), discovered by the server.
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import Crumbs from '../components/Crumbs.jsx';
import Icon from '../components/Icon.jsx';
import InfoTip from '../components/InfoTip.jsx';
import PulseAiNote from '../components/PulseAiNote.jsx';
import PulseMarkup, { direction } from '../components/PulseMarkup.jsx';
import TrendChart from '../components/TrendChart.jsx';
import { AiLock } from '../components/BenchmarkLock.jsx';
import { mask } from '../lib/mask.js';
import SlackConversationDialog from '../components/SlackConversationDialog.jsx';

const plain = (s) => String(s || '').replace(/<[^>]+>/g, '');

/** KPI chip from an insight's markup: metric name, value, and change. */
/** KPI chip from Pulse's own period-over-period facts: the metric's value, its prior value and the relative change
 *  — exactly as Tableau formatted them, the same figures the dashboard tile shows. */
function chipFromFacts(card) {
  const f = card.facts;
  const metric = /<span data-type="metric">(.*?)<\/span>/.exec(card.markup || '')?.[1];
  if (!f?.now || !metric) return null;
  const rel = f.rel ? f.rel.replace(/^[-+]/, '') : null;
  const dir = f.dir === 'up' ? 'up' : f.dir === 'down' ? 'down' : 'flat';
  return {
    metric: plain(metric),
    value: f.now,
    change: dir === 'flat' || !rel ? 'no change' : `${dir} ${rel}${f.was ? ` from ${f.was}` : ''}`,
    dir,
    abs: f.abs
  };
}

function chipFrom(markup) {
  const metric = /<span data-type="metric">(.*?)<\/span>/.exec(markup)?.[1];
  const keyword = /<span data-type="insight-type-keyword">(.*?)<\/span>/.exec(markup)?.[1];
  const spanNumbers = [...markup.matchAll(/<span data-type="number">(.*?)<\/span>/g)].map((m) => m[1]);
  const textNumbers = plain(markup).match(/-?\$?\d[\d,]*(?:\.\d+)?\s?[%KMBx]?/g) || [];
  const value = spanNumbers[0] || textNumbers.find((n) => /[%$KMBx.]/.test(n));
  if (!metric || !value) return null;
  return { metric: plain(metric), value: value.trim(), change: keyword ? plain(keyword) : spanNumbers[1] || null, dir: direction(keyword || plain(markup)) };
}

const metricOf = (card) => plain(/<span data-type="metric">(.*?)<\/span>/.exec(card?.markup || '')?.[1] || '');
const formatOf = (value) => (/%\s*$/.test(value) ? 'percent' : /^-?\$/.test(value) ? 'currency' : 'number');

/** Axis format for the chart, from the charted metric's own value as Pulse formatted it.
 *  (Scanning the answer text for "%" turned an hours chart into "1000000%" when the answer said "up 76.9%".) */
function chartFormat(chartCard, msg) {
  const metric = metricOf(chartCard);
  const same = msg.insightCards.find((c) => c.facts?.now && metricOf(c) === metric);
  if (same) return formatOf(same.facts.now);
  const value = [...(chartCard.markup || '').matchAll(/<span data-type="number">(.*?)<\/span>/g)].map((m) => plain(m[1]))[0];
  return value ? formatOf(value) : 'number';
}

/** Line colour from the charted metric's own change (Pulse's facts), not the answer's wording
 *  ("is not down" read as down and drew a rising metric in red). */
function chartTone(chartCard, msg, chips) {
  const metric = metricOf(chartCard);
  const chip = chips.find((c) => c.metric === metric);
  if (chip) return chip.dir;
  const keyword = /<span data-type="insight-type-keyword">(.*?)<\/span>/.exec(chartCard.markup || '')?.[1];
  return keyword ? direction(plain(keyword)) : 'flat';
}

function Answer({ msg }) {
  // Pulse's facts first (value + relative change, matching the dashboard); the markup fallback only if a metric has none.
  const chips = [...msg.insightCards.map(chipFromFacts), ...msg.insightCards.map((c) => chipFrom(c.markup || ''))].filter(Boolean);
  const seen = new Set();
  const uniqueChips = chips.filter((c) => (seen.has(c.metric) ? false : seen.add(c.metric)));
  const chartCard = msg.insightCards.find((c) => c.series?.points?.length >= 2);

  return (
    <article className="ai-card">
      <header className="ai-head">
        <span className="ai-badge">
          <Icon name="bolt" size={13} />
          Insight
        </span>
      </header>
      {uniqueChips.length > 0 && (
        <div className="kpi-chips">
          {uniqueChips.slice(0, 4).map((c) => (
            <div key={c.metric} className={`kpi-chip is-${c.dir}`}>
              <span className="kc-metric">{c.metric}</span>
              <span className="kc-value">{c.value}</span>
              {c.change && (
                <span className="kc-change">
                  {c.dir === 'down' ? '↓' : c.dir === 'up' ? '↑' : '→'} {c.change}
                </span>
              )}
              {c.abs && c.value?.trim().endsWith('%') && (
                // For a rate, Pulse's absolute difference is in percentage points: label it so it isn't read as a %.
                <span className="kc-points">{c.abs.replace('%', '')} pts</span>
              )}
            </div>
          ))}
        </div>
      )}
      {chartCard && (
        <TrendChart points={chartCard.series.points} format={chartFormat(chartCard, msg)} tone={chartTone(chartCard, msg, uniqueChips)} />
      )}
      {msg.content ? <PulseMarkup text={msg.content} /> : <p className="muted">No insight available.</p>}
    </article>
  );
}

// The Pulse Agent is part of Premium. Standard clients see the page with an upgrade card; the server refuses
// /api/agent/context for them as well. Upgrading reloads the session, so the live agent replaces the lock in place.
export default function Agent() {
  const { me } = useSession();
  return me.entitlements.includes('ai') ? <AgentChat /> : <LockedAgent me={me} />;
}

function LockedAgent({ me }) {
  return (
    <div className="container">
      <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Pulse Agent' }]} />
      <div className="page-head">
        <div>
          <div className="kicker">★ Premium</div>
          <div className="title-row">
            <h1>Pulse Agent</h1>
            <InfoTip kind="agent" label="About the Pulse Agent" />
          </div>
          <p className="lead">Ask about the {me.tenant.shortName} pilot contract in plain language: reserve staffing, contract compliance, pay and credit, compensation and retirement contributions. Answers come from your own Tableau Pulse metrics.</p>
          <PulseAiNote />
        </div>
      </div>
      <div className="bm-panel bm-locked">
        <div className="agent-locked-art" aria-hidden="true">
          {['Why is Reserve Utilization rising?', 'Are we on track for contract compliance this month?', 'What is driving our retirement contributions?'].map((q) => (
            <div key={q} className="agent-locked-q">{q}</div>
          ))}
        </div>
        <AiLock title="Unlock the Pulse Agent" />
      </div>
    </div>
  );
}

function AgentChat() {
  const { me } = useSession();
  const [prep, setPrep] = useState({ loading: true });
  const [messages, setMessages] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [followups, setFollowups] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [slackOpen, setSlackOpen] = useState(false);
  const threadRef = useRef(null);
  const lastRef = useRef(null);
  const [params, setParams] = useSearchParams();
  // Which data source's metrics to ask (e.g. "Transportation"); ?source= sets it, else the first source.
  const [picked, setPicked] = useState(() => mask(params.get('source')));
  const sourceLabels = (prep.sources || []).map((s) => s.label);
  const source = sourceLabels.includes(picked) ? picked : sourceLabels[0] || null;

  useEffect(() => {
    api('/api/agent/context')
      .then((d) => setPrep({ loading: false, ...d }))
      .catch((e) => setPrep({ loading: false, error: e.message }));
  }, []);

  // Scroll the thread only (not the page): new answers show from their top; otherwise follow the end.
  useEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    const last = messages[messages.length - 1];
    const top = !loading && last?.role === 'assistant' && lastRef.current ? lastRef.current.offsetTop - thread.offsetTop - 12 : thread.scrollHeight;
    thread.scrollTo({ top, behavior: 'smooth' });
  }, [messages, loading]);

  // text: what the chat shows (ALPA wording). query: what's sent when the Tableau wording is known (suggested
  // questions, hand-offs); typed questions go as typed and the server turns ALPA terms back into Tableau's.
  const send = async (text, src = source, query = null) => {
    const label = text.trim();
    const question = (query || text).trim();
    if (!question || loading) return;
    setMessages((m) => [...m, { role: 'user', text: label }]);
    setFollowups([]);
    setInput('');
    setLoading(true);
    try {
      const d = await api('/api/agent/chat', { method: 'POST', body: { question, conversationId, source: src } });
      setConversationId(d.conversationId);
      setMessages((m) => [...m, { role: 'assistant', content: d.content, insightCards: d.insightCards || [], source: mask(d.source), metricCount: d.metricCount }]);
      setFollowups((d.followups || []).slice(0, 3));
    } catch (e) {
      setMessages((m) => [...m, { role: 'error', text: e.message }]);
    } finally {
      setLoading(false);
    }
  };

  // A question handed over from elsewhere in the portal (e.g. "Needs attention" on Home): /agent?q=…[&source=…]
  // Sent once the metrics are loaded. Without ?source, use the source whose metric names the question mentions.
  const handedOff = useRef(false);
  useEffect(() => {
    const q = params.get('q');
    if (!q || handedOff.current || !prep.metrics) return;
    handedOff.current = true;
    // Source tabs are in ALPA wording; metrics[].source and ?source= carry the real Tableau label.
    const named = mask(prep.metrics.find((m) => mask(q).toLowerCase().includes(m.name.toLowerCase()))?.source);
    const src = sourceLabels.includes(mask(params.get('source'))) ? mask(params.get('source')) : named || sourceLabels[0];
    setPicked(src);
    setParams({}, { replace: true });
    send(mask(q), src, q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prep.metrics]);

  const reset = () => {
    setMessages([]);
    setConversationId(null);
    setFollowups([]);
  };

  const pickSource = (s) => {
    if (s === source) return;
    setPicked(s);
    reset(); // each data source is its own conversation
  };

  const multiSource = sourceLabels.length > 1;
  const inScope = (prep.metrics || []).filter((m) => mask(m.source) === source);
  const suggested = prep.suggestedBySource?.[source] || [];
  const sourceLabel = multiSource ? `${source} metrics` : 'your contract';

  return (
    <div className="container">
      <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Pulse Agent' }]} />
      <div className="page-head">
        <div>
          <div className="title-row">
            <h1>Pulse Agent</h1>
            <InfoTip kind="agent" extra={{ source }} label="About the Pulse Agent" />
          </div>
          <p className="lead">Ask about the {me.tenant.shortName} pilot contract — reserve staffing, contract compliance, pay and credit, compensation and retirement contributions. Answers come from your own Tableau Pulse metrics.</p>
          <PulseAiNote />
          {multiSource && (
            <div className="seg source-seg" role="radiogroup" aria-label="Data source">
              {prep.sources.map((s) => (
                <button key={s.label} role="radio" aria-checked={source === s.label} onClick={() => pickSource(s.label)}>
                  {s.label} <span>{s.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {conversationId && messages.some((m) => m.role === 'assistant') && (
            <button className="btn btn-ghost" onClick={() => setSlackOpen(true)} disabled={loading}>
              <Icon name="send" />
              Share to Slack / Teams
            </button>
          )}
          {messages.length > 0 && (
            <button className="btn btn-ghost" onClick={reset}>
              New conversation
            </button>
          )}
          <Link className="btn btn-ghost" to="/dashboards">
            <Icon name="dashboard" />
            Open dashboards
          </Link>
        </div>
      </div>

      <div className="chat">
        <div className="chat-thread" ref={threadRef}>
          {messages.length === 0 && (
            <div className="chat-starters">
              {prep.loading && (
                <div className="ai-loading">
                  <span className="dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  Loading your metrics…
                </div>
              )}
              {prep.error && (
                <div className="placeholder error">
                  <b>The agent couldn&apos;t load your metrics</b>
                  <div>{prep.error}</div>
                </div>
              )}
              {prep.metrics && (
                <>
                  <div className="kicker">Metrics in scope{multiSource ? ` · ${source}` : ''}</div>
                  <div className="metric-pills">
                    {inScope.map((m) => (
                      <span key={m.metricId} className="metric-pill" title={mask(m.source)}>
                        {m.name}
                      </span>
                    ))}
                  </div>
                  <div className="kicker" style={{ marginTop: 22 }}>
                    Suggested questions
                  </div>
                  <div className="starter-list">
                    {suggested.map((q) => (
                      <button key={q.query} className="starter" onClick={() => send(q.label, source, q.query)}>
                        {q.label}
                        <Icon name="arrowRight" />
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {messages.map((m, i) => {
            const ref = i === messages.length - 1 ? lastRef : undefined;
            return m.role === 'user' ? (
              <div key={i} ref={ref} className="user-msg">
                {m.text}
              </div>
            ) : m.role === 'error' ? (
              <div key={i} ref={ref} className="error-msg" role="alert">
                <b>Couldn&apos;t get an answer.</b> {m.text}
              </div>
            ) : (
              <div key={i} ref={ref} style={{ scrollMarginTop: 12 }}>
                {multiSource && m.source && (
                  <div className="answer-source">
                    From your {m.source} metrics{m.metricCount ? ` · ${m.metricCount}` : ''}
                  </div>
                )}
                <Answer msg={m} />
              </div>
            );
          })}

          {loading && (
            <div className="ai-card ai-loading">
              <span className="dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              Analyzing your data…
            </div>
          )}
        </div>

        <div className="chat-input-area">
          {followups.length > 0 && (
            <div className="followups">
              {followups.map((q) => (
                <button key={q} className="follow-chip" onClick={() => send(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}
          <form
            className="chat-composer"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <input
              className="input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={`Ask about ${sourceLabel}…`}
              aria-label="Ask the Pulse Agent"
              disabled={!prep.metrics}
            />
            <button className="btn btn-dark" type="submit" disabled={!input.trim() || loading || !prep.metrics} aria-label="Send">
              <Icon name="send" />
            </button>
          </form>
        </div>
      </div>
      {slackOpen && (
        <SlackConversationDialog
          agent="pulse"
          agentName="Pulse Agent"
          conversationId={conversationId}
          questions={messages.filter((m) => m.role === 'user').map((m) => m.text)}
          onClose={() => setSlackOpen(false)}
        />
      )}
    </div>
  );
}
