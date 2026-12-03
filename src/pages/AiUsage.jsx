// AI Usage & Spend — the executive "DevBar-style" token tracking story.
// MuleSoft connectors pull each AI provider's usage API (OpenAI, Anthropic, Google) every day and land one snapshot
// per provider × model × application in the "Apex Managed Services - AI Token Usage" published data source. Each snapshot answers
// "what did we use today?"; Tableau keeps every snapshot, so the same data becomes history: trends, provider
// comparisons, spend vs budget and the applications or business units driving increases.
// The cards on this page are queried live with VizQL Data Service as the user (GET /api/ai-usage); the dashboard
// below is the embedded Tableau view. Mock data — no live connectors.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import { useContact } from '../context/ContactContext.jsx';
import Crumbs from '../components/Crumbs.jsx';
import Icon from '../components/Icon.jsx';
import InfoTip from '../components/InfoTip.jsx';
import AnalyticsAssistantButton from '../components/AnalyticsAssistantButton.jsx';
import DashboardFilters from '../components/DashboardFilters.jsx';
import ExportMenu from '../components/ExportMenu.jsx';
import DataDetailsButton from '../components/DataDetails.jsx';
import CustomizeButton from '../components/CustomizeButton.jsx';
import ShareButton from '../components/ShareButton.jsx';
import RefreshButton from '../components/RefreshButton.jsx';
import SelectionActions from '../components/SelectionActions.jsx';
import SubscribeButton from '../components/SubscribeButton.jsx';
import ViewsMenu from '../components/ViewsMenu.jsx';
import TableauViz from '../components/TableauViz.jsx';

const PROVIDER_COLOR = { Anthropic: '#D97757', OpenAI: '#111614', Google: '#4F8A78' };
const money = (v) => (v == null ? '—' : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${Math.round(v).toLocaleString()}`);
const tokens = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.round(v).toLocaleString());
const monthShort = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const monthLong = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLong = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export default function AiUsage() {
  const { me } = useSession();
  const contact = useContact();
  const view = me.views.aiUsage;
  const [viz, setViz] = useState(null);
  const [state, setState] = useState({ loading: true });
  const [params] = useSearchParams();
  const [initialFilters] = useState(() => {
    const slug = (field) => field.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return (view.filters || []).filter((x) => params.get(slug(x.field))).map((x) => ({ field: x.field, value: params.get(slug(x.field)) }));
  });

  useEffect(() => {
    api('/api/ai-usage')
      .then((d) => setState({ data: d }))
      .catch((e) => setState({ error: e.message }));
  }, []);
  const d = state.data;

  const m = useMemo(() => {
    if (!d) return null;
    const months = [...new Set(d.history.map((r) => r.month))].sort();
    const byMonth = months.map((mo) => {
      const rows = d.history.filter((r) => r.month === mo);
      const o = { month: mo, cost: 0, budget: 0, tokens: 0 };
      for (const r of rows) {
        o[r.provider] = r.cost;
        o.cost += r.cost;
        o.budget += r.budget || 0;
        o.tokens += r.tokens;
      }
      return o;
    });
    const last = byMonth[byMonth.length - 1];
    const prev = byMonth[byMonth.length - 2];
    const yearAgo = byMonth[byMonth.length - 13];
    const providers = ['Anthropic', 'OpenAI', 'Google'].map((p) => {
      const rows = d.history.filter((r) => r.provider === p && r.month === last.month);
      const prior = d.history.filter((r) => r.provider === p && r.month === prev?.month);
      const cost = rows.reduce((a, r) => a + r.cost, 0);
      const tk = rows.reduce((a, r) => a + r.tokens, 0);
      const pc = prior.reduce((a, r) => a + r.cost, 0);
      return { provider: p, cost, tokens: tk, perM: tk ? cost / (tk / 1e6) : null, change: pc ? cost / pc - 1 : null };
    });
    const appsLast = d.apps.filter((r) => r.month === last.month);
    const appsPrev = new Map(d.apps.filter((r) => r.month === prev?.month).map((r) => [r.application, r.cost]));
    const apps = appsLast.map((r) => ({ ...r, change: r.cost - (appsPrev.get(r.application) || 0) })).sort((a, b) => b.change - a.change);
    return { months, byMonth, last, prev, yearAgo, providers, apps };
  }, [d]);

  const onMarkSelection = useCallback(() => {}, []);
  const review = () =>
    contact(
      'AI usage & spend',
      [
        `AI token spend was ${money(m.last.cost)} in ${monthLong(m.last.month)} against a ${money(m.last.budget)} budget (${Math.round((m.last.cost / m.last.budget) * 100)}%).`,
        ...m.apps.slice(0, 3).map((a) => `• ${a.application} (${a.businessUnit}): ${money(a.cost)}, ${a.change >= 0 ? '+' : ''}${money(a.change)} vs the month before`),
        '',
        'Can Apex review model routing (e.g. moving routine Copilot traffic to a smaller model) and our AI budgets?'
      ].join('\n')
    );

  return (
    <div className="container">
      <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'AI Usage & Spend' }]} />
      <div className="page-head">
        <div>
          <div className="kicker">Executive view · AI token tracking</div>
          <div className="title-row">
            <h1>AI Usage &amp; Spend</h1>
            <InfoTip kind="aiUsage" label="Where this data comes from" />
          </div>
          <p className="lead">
            Token consumption and cost across OpenAI, Anthropic and Google — every model, application and business unit — collected
            daily through MuleSoft connectors and analyzed in Tableau.
          </p>
        </div>
        {m && (
          <button className="btn btn-dark" onClick={review}>
            <Icon name="mail" />
            Ask Apex for a spend review
          </button>
        )}
      </div>

      {state.error && <div className="error-msg">{state.error}</div>}
      {state.loading && <div className="bm-panel bm-loading">Loading AI usage from Tableau…</div>}

      {d && m && (
        <>
          {/* How the data flows: snapshot → history */}
          <section className="brief-section" style={{ marginTop: 8 }}>
            <div className="mule-flow" aria-label="How AI usage data reaches Tableau">
              <div className="mule-step">
                <span className="no">1 · Providers</span>
                <b>OpenAI · Anthropic · Google</b>
                <span>Each provider&apos;s usage &amp; billing API reports tokens, requests and cost.</span>
              </div>
              <div className="mule-step">
                <span className="no">2 · MuleSoft</span>
                <b>MuleSoft connectors</b>
                <span>Collect a usage snapshot from each provider every day, tagged by model, application and business unit.</span>
              </div>
              <div className="mule-step">
                <span className="no">3 · Governed data</span>
                <b>Published data source</b>
                <span>Every snapshot is kept — {d.history.length ? `${m.months.length} months` : ''} of history in “Apex Managed Services - AI Token Usage”.</span>
              </div>
              <div className="mule-step">
                <span className="no">4 · Tableau</span>
                <b>Trends, comparisons, budgets</b>
                <span>Pulse alerts, this dashboard and the assistant all read the same history.</span>
              </div>
            </div>
          </section>

          <section className="brief-section">
            <div className="brief-grid">
              <div className="bkpi">
                <span className="bkpi-label">
                  AI spend · {monthShort(m.last.month)}
                  <span className={`bkpi-status ${m.last.cost > m.last.budget ? 'alert' : 'ok'}`}>{m.last.cost > m.last.budget ? 'Over budget' : 'On budget'}</span>
                </span>
                <span className="bkpi-value">{money(m.last.cost)}</span>
                <span className="bkpi-sub">
                  {Math.round((m.last.cost / m.last.budget) * 100)}% of {money(m.last.budget)} budget
                </span>
              </div>
              <div className="bkpi">
                <span className="bkpi-label">Month over month</span>
                <span className="bkpi-value">{m.prev ? `${m.last.cost >= m.prev.cost ? '+' : ''}${Math.round((m.last.cost / m.prev.cost - 1) * 100)}%` : '—'}</span>
                <span className="bkpi-sub">{m.prev ? `${money(m.prev.cost)} in ${monthShort(m.prev.month)}` : ''}</span>
              </div>
              <div className="bkpi">
                <span className="bkpi-label">Year over year</span>
                <span className="bkpi-value">{m.yearAgo ? `${m.last.cost >= m.yearAgo.cost ? '+' : ''}${Math.round((m.last.cost / m.yearAgo.cost - 1) * 100)}%` : '—'}</span>
                <span className="bkpi-sub">{m.yearAgo ? `${money(m.yearAgo.cost)} in ${monthShort(m.yearAgo.month)}` : 'Needs a year of snapshots'}</span>
              </div>
              <div className="bkpi">
                <span className="bkpi-label">Tokens · {monthShort(m.last.month)}</span>
                <span className="bkpi-value">{tokens(m.last.tokens)}</span>
                <span className="bkpi-sub">{m.prev ? `${tokens(m.prev.tokens)} the month before` : ''}</span>
              </div>
            </div>
          </section>

          <section className="brief-section" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.5fr)', gap: 14 }}>
            <div className="viz-card" style={{ padding: 18 }}>
              <div className="title-row" style={{ justifyContent: 'space-between' }}>
                <h3 style={{ margin: 0 }}>Today&apos;s snapshot</h3>
                <span className="muted" style={{ fontSize: 12 }}>
                  {dayLong(d.snapshotDate)} · via MuleSoft
                </span>
              </div>
              <p className="muted" style={{ fontSize: 12.5, margin: '6px 0 10px' }}>
                What each connector reported for one day. On its own it answers “what did we use today?”.
              </p>
              <table className="snap-table">
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th className="num">Tokens</th>
                    <th className="num">Requests</th>
                    <th className="num">Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {d.snapshots.map((s) => (
                    <tr key={s.provider}>
                      <td>
                        <span className="prov-dot" style={{ background: PROVIDER_COLOR[s.provider] }} />
                        {s.provider}
                        <div className="muted" style={{ fontSize: 11 }}>{s.connector}</div>
                      </td>
                      <td className="num">{tokens(s.tokens)}</td>
                      <td className="num">{Math.round(s.requests).toLocaleString()}</td>
                      <td className="num">{money(s.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="viz-card" style={{ padding: 18 }}>
              <div className="title-row" style={{ justifyContent: 'space-between' }}>
                <h3 style={{ margin: 0 }}>…becomes history in Tableau</h3>
                <span className="muted" style={{ fontSize: 12 }}>
                  {m.months.length} months of daily snapshots · monthly spend vs budget
                </span>
              </div>
              <HistoryChart rows={m.byMonth} />
              <div style={{ display: 'flex', gap: 14, fontSize: 12, marginTop: 6, flexWrap: 'wrap' }}>
                {Object.entries(PROVIDER_COLOR).map(([p, c]) => (
                  <span key={p}>
                    <span className="prov-dot" style={{ background: c }} />
                    {p}
                  </span>
                ))}
                <span>
                  <span className="prov-dot" style={{ background: 'transparent', border: '2px dashed #5c5c5c' }} />
                  AI budget
                </span>
              </div>
            </div>
          </section>

          <section className="brief-section" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14 }}>
            <div className="viz-card" style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 10px' }}>Compare providers · {monthShort(m.last.month)}</h3>
              <table className="snap-table">
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th className="num">Spend</th>
                    <th className="num">vs prior month</th>
                    <th className="num">Tokens</th>
                    <th className="num">Cost / 1M tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {m.providers.map((p) => (
                    <tr key={p.provider}>
                      <td>
                        <span className="prov-dot" style={{ background: PROVIDER_COLOR[p.provider] }} />
                        {p.provider}
                      </td>
                      <td className="num">{money(p.cost)}</td>
                      <td className="num" style={{ color: p.change > 0.1 ? '#c42a14' : undefined, fontWeight: p.change > 0.1 ? 700 : undefined }}>
                        {p.change == null ? '—' : `${p.change >= 0 ? '+' : ''}${Math.round(p.change * 100)}%`}
                      </td>
                      <td className="num">{tokens(p.tokens)}</td>
                      <td className="num">{p.perM == null ? '—' : `$${p.perM.toFixed(2)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="viz-card" style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 10px' }}>What&apos;s driving the increase · {monthShort(m.last.month)} vs {m.prev ? monthShort(m.prev.month) : ''}</h3>
              <table className="snap-table">
                <thead>
                  <tr>
                    <th>Application</th>
                    <th>Business unit</th>
                    <th className="num">Spend</th>
                    <th className="num">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {m.apps.map((a, i) => (
                    <tr key={a.application}>
                      <td style={{ fontWeight: i === 0 ? 800 : undefined }}>{a.application}</td>
                      <td>{a.businessUnit}</td>
                      <td className="num">{money(a.cost)}</td>
                      <td className="num" style={{ color: a.change > 0 && i === 0 ? '#c42a14' : undefined, fontWeight: i === 0 ? 800 : undefined }}>
                        {a.change >= 0 ? '+' : ''}
                        {money(a.change)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {view?.configured && (
        <section className="section" style={{ paddingTop: 24 }}>
          <div className="viz-card">
            <div className="viz-card-head">
              <div>
                <h3>{view.title}</h3>
                <p>{view.subtitle}</p>
              </div>
              <div className="viz-meta">
                <AnalyticsAssistantButton viz={viz} />
                <RefreshButton viz={viz} viewKey="aiUsage" />
                <ViewsMenu viz={viz} />
                <SubscribeButton viewKey="aiUsage" title={view.title} />
                <ShareButton title={view.title} viz={viz} filters={view.filters} />
                <ExportMenu viz={viz} title={view.title} />
                <DataDetailsButton viz={viz} />
                <CustomizeButton templateKey="aiUsage" title={view.title} back="/ai-usage" />
                <InfoTip kind="aiUsage" label="About this dashboard" />
              </div>
            </div>
            {viz && view.filters?.length > 0 && <DashboardFilters viz={viz} filters={view.filters} />}
            <TableauViz viewKey="aiUsage" width={view.width} height={view.height} filters={initialFilters} onMarkSelection={onMarkSelection} onFirstInteractive={(e, v) => setViz(v)} />
          </div>
        </section>
      )}
      <SelectionActions viz={viz} title={view?.title || 'AI Usage & Spend'} pulseSource="AI usage" />
    </div>
  );
}

/** Stacked monthly spend by provider with the AI budget as a dashed step line. */
function HistoryChart({ rows }) {
  const w = 640;
  const h = 220;
  const pad = { l: 46, r: 8, t: 10, b: 24 };
  const max = Math.max(...rows.map((r) => Math.max(r.cost, r.budget))) * 1.08;
  const bw = (w - pad.l - pad.r) / rows.length;
  const y = (v) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const order = ['Google', 'OpenAI', 'Anthropic'];
  const ticks = [0, max / 3, (2 * max) / 3].map((v) => Math.round(v / 10000) * 10000);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label="Monthly AI spend by provider vs budget">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="#eee" />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#8f8f8f">
            ${Math.round(t / 1000)}K
          </text>
        </g>
      ))}
      {rows.map((r, i) => {
        let acc = 0;
        return (
          <g key={r.month}>
            {order.map((p) => {
              const v = r[p] || 0;
              const y0 = y(acc);
              acc += v;
              return <rect key={p} x={pad.l + i * bw + 2} width={Math.max(1, bw - 4)} y={y(acc)} height={Math.max(0, y0 - y(acc))} fill={PROVIDER_COLOR[p]} opacity={i === rows.length - 1 ? 1 : 0.85} />;
            })}
            {(i % 3 === 0 || i === rows.length - 1) && (
              <text x={pad.l + i * bw + bw / 2} y={h - 8} textAnchor="middle" fontSize="10" fill="#8f8f8f">
                {monthShort(r.month)}
              </text>
            )}
          </g>
        );
      })}
      <path
        d={rows.map((r, i) => `${i ? 'L' : 'M'}${pad.l + i * bw},${y(r.budget)}H${pad.l + (i + 1) * bw}`).join('')}
        fill="none"
        stroke="#5c5c5c"
        strokeWidth="1.6"
        strokeDasharray="4 3"
      />
    </svg>
  );
}
