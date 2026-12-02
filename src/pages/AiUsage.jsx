// AI Usage & Spend — token observability for the AI applications Apex built and runs inside each client engagement.
// MuleSoft connectors pull each AI provider's usage API (OpenAI, Anthropic, Google) every day and land one snapshot
// per engagement × application × model in the "Apex - AI Usage & Spend" published data source. Each snapshot answers
// "what did we use today?"; Tableau keeps every snapshot, so the same data becomes history: trends, provider
// comparisons, AI spend vs each engagement's budget, the applications driving increases, and cost per hour saved.
// The cards on this page are VizQL Data Service queries as the user (GET /api/ai-usage, row-level security applies);
// below them is the embedded Tableau dashboard (Tableau Agent works on it), and three Pulse metrics watch the same data.
// Demo data — no live connectors.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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

// Same provider colors as the Tableau dashboard (tableau/ai-usage/make_workbook.py).
const PROVIDER_COLOR = { Anthropic: '#D97757', OpenAI: '#111614', Google: '#4F8A78' };
const PROVIDERS = ['Anthropic', 'OpenAI', 'Google'];
const money = (v) => (v == null ? '—' : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e4 ? `$${(v / 1e3).toFixed(1)}K` : `$${Math.round(v).toLocaleString()}`);
const tokens = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.round(v).toLocaleString());
const pct = (v) => `${Math.round(v * 100)}%`;
const signedPct = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`);
const monthShort = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const monthLong = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLong = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const total = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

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
    if (!d?.configured || !d.history.length) return null;
    const months = [...new Set(d.history.map((r) => r.month))].sort();
    const byMonth = months.map((mo) => {
      const rows = d.history.filter((r) => r.month === mo);
      const o = { month: mo, cost: total(rows, 'cost'), tokens: total(rows, 'tokens'), hours: total(rows, 'hours'), budget: total(d.engagements.filter((e) => e.month === mo), 'budget') };
      for (const r of rows) o[r.provider] = r.cost;
      return o;
    });
    const last = byMonth[byMonth.length - 1];
    const prev = byMonth[byMonth.length - 2];
    const providers = PROVIDERS.map((p) => {
      const rows = d.history.filter((r) => r.provider === p && r.month === last.month);
      const prior = d.history.filter((r) => r.provider === p && r.month === prev?.month);
      const cost = total(rows, 'cost');
      const tk = total(rows, 'tokens');
      const pc = total(prior, 'cost');
      return { provider: p, cost, tokens: tk, perM: tk ? cost / (tk / 1e6) : null, change: pc ? cost / pc - 1 : null };
    }).filter((p) => p.cost > 0);
    const engagements = d.engagements
      .filter((r) => r.month === last.month)
      .map((r) => {
        const prior = d.engagements.find((x) => x.month === prev?.month && x.engagement === r.engagement);
        return { ...r, vsBudget: r.budget ? r.cost / r.budget : null, perHour: r.hours ? r.cost / r.hours : null, priorPerHour: prior?.hours ? prior.cost / prior.hours : null };
      })
      .sort((a, b) => (b.vsBudget ?? 0) - (a.vsBudget ?? 0));
    // Applications: spend change vs the month before (application × model rolled up to application).
    const appTotals = (mo) => {
      const map = new Map();
      for (const r of d.apps.filter((x) => x.month === mo)) {
        const o = map.get(r.application) || { application: r.application, engagement: r.engagement, cost: 0, tokens: 0, models: new Set() };
        o.cost += r.cost;
        o.tokens += r.tokens;
        o.models.add(r.model);
        map.set(r.application, o);
      }
      return map;
    };
    const appsNow = appTotals(last.month);
    const appsPrev = appTotals(prev?.month);
    const apps = [...appsNow.values()]
      .map((a) => ({ ...a, models: [...a.models].join(' · '), change: a.cost - (appsPrev.get(a.application)?.cost || 0) }))
      .sort((a, b) => b.cost - a.cost);
    const over = engagements.filter((e) => e.vsBudget > 1);
    return { months, byMonth, last, prev, providers, engagements, apps, over };
  }, [d]);

  const onMarkSelection = useCallback(() => {}, []);
  const review = () =>
    contact(
      'Schedule a review',
      [
        `AI token spend across our engagements was ${money(m.last.cost)} in ${monthLong(m.last.month)} against a ${money(m.last.budget)} AI budget (${pct(m.last.cost / m.last.budget)}).`,
        ...m.over.map((e) => `• ${e.engagement}: ${money(e.cost)} vs ${money(e.budget)} budget (${pct(e.vsBudget)})`),
        ...(m.over.length ? [] : m.apps.slice(0, 2).map((a) => `• ${a.application} (${a.engagement}): ${money(a.cost)}`)),
        '',
        'Can Apex review model routing and AI budgets for these engagements?'
      ].join('\n')
    );

  return (
    <div className="container">
      <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'AI Usage & Spend' }]} />
      <div className="page-head">
        <div>
          <div className="kicker">AI observability · token usage &amp; spend</div>
          <div className="title-row">
            <h1>AI Usage &amp; Spend</h1>
            <InfoTip kind="aiUsage" label="Where this data comes from" />
          </div>
          <p className="lead">
            Token consumption, cost and hours saved for the AI applications Apex runs in {me.tenant.shortName}&apos;s engagements, across OpenAI,
            Anthropic and Google. Collected daily through MuleSoft connectors and analyzed in Tableau.
          </p>
        </div>
        {m && (
          <button className="btn btn-dark" onClick={review}>
            <Icon name="mail" />
            Ask Apex for an AI spend review
          </button>
        )}
      </div>

      {state.error && <div className="error-msg">{state.error}</div>}
      {state.loading && <div className="bm-panel bm-loading">Loading AI usage from Tableau…</div>}
      {d && !d.configured && <div className="placeholder">AI usage data source isn&apos;t configured.</div>}
      {d?.configured && !m && <div className="placeholder">No AI usage in your scope yet.</div>}

      {d && m && (
        <>
          <section className="brief-section" style={{ marginTop: 8 }}>
            <div className="mule-flow" aria-label="How AI usage data reaches Tableau">
              <div className="mule-step">
                <span className="no">1 · Providers</span>
                <b>OpenAI · Anthropic · Google</b>
                <span>Each provider&apos;s usage &amp; billing API reports tokens, requests and cost for the AI apps in your engagements.</span>
              </div>
              <div className="mule-step">
                <span className="no">2 · MuleSoft</span>
                <b>MuleSoft connectors</b>
                <span>Collect a usage snapshot from each provider every day, tagged by engagement, application and model.</span>
              </div>
              <div className="mule-step">
                <span className="no">3 · Governed data</span>
                <b>Published data source</b>
                <span>Every snapshot is kept: {m.months.length} months of history in “{d.datasource}”, with the same row-level security as your value data.</span>
              </div>
              <div className="mule-step">
                <span className="no">4 · Tableau</span>
                <b>Pulse · Agents · Dashboard</b>
                <span>Pulse metrics, the Pulse Agent, the Data Agent, Tableau Agent and this dashboard all read the same history.</span>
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
                  {pct(m.last.cost / m.last.budget)} of {money(m.last.budget)} AI budget · {m.prev ? `${signedPct(m.last.cost / m.prev.cost - 1)} vs ${monthShort(m.prev.month)}` : ''}
                </span>
              </div>
              <div className="bkpi">
                <span className="bkpi-label">Tokens · {monthShort(m.last.month)}</span>
                <span className="bkpi-value">{tokens(m.last.tokens)}</span>
                <span className="bkpi-sub">{m.prev ? `${signedPct(m.last.tokens / m.prev.tokens - 1)} vs ${monthShort(m.prev.month)}` : ''}</span>
              </div>
              <div className="bkpi">
                <span className="bkpi-label">Cost per 1M tokens</span>
                <span className="bkpi-value">${(m.last.cost / (m.last.tokens / 1e6)).toFixed(2)}</span>
                <span className="bkpi-sub">{m.prev ? `$${(m.prev.cost / (m.prev.tokens / 1e6)).toFixed(2)} in ${monthShort(m.prev.month)}` : ''}</span>
              </div>
              <div className="bkpi">
                <span className="bkpi-label">Analyst hours saved</span>
                <span className="bkpi-value">{Math.round(m.last.hours).toLocaleString()}</span>
                <span className="bkpi-sub">${(m.last.cost / m.last.hours).toFixed(2)} of AI spend per hour saved</span>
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
                  {m.months.length} months of daily snapshots · monthly spend vs AI budget
                </span>
              </div>
              <HistoryChart rows={m.byMonth} />
              <div style={{ display: 'flex', gap: 14, fontSize: 12, marginTop: 6, flexWrap: 'wrap' }}>
                {PROVIDERS.map((p) => (
                  <span key={p}>
                    <span className="prov-dot" style={{ background: PROVIDER_COLOR[p] }} />
                    {p}
                  </span>
                ))}
                <span>
                  <span className="prov-dot" style={{ background: 'transparent', border: '2px dashed #5e6a66' }} />
                  AI budget
                </span>
              </div>
            </div>
          </section>

          <section className="brief-section" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14 }}>
            <div className="viz-card" style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 10px' }}>AI spend vs budget by engagement · {monthShort(m.last.month)}</h3>
              <table className="snap-table">
                <thead>
                  <tr>
                    <th>Engagement</th>
                    <th className="num">Spend</th>
                    <th className="num">vs budget</th>
                    <th className="num">$ / hour saved</th>
                  </tr>
                </thead>
                <tbody>
                  {m.engagements.map((e) => (
                    <tr key={e.engagement}>
                      <td>
                        {e.engagement}
                        <div className="muted" style={{ fontSize: 11 }}>{e.serviceLine}</div>
                      </td>
                      <td className="num">{money(e.cost)}</td>
                      <td className={`num ${e.vsBudget > 1 ? 'over' : ''}`}>{e.vsBudget == null ? '—' : pct(e.vsBudget)}</td>
                      <td className={`num ${e.priorPerHour && e.perHour > e.priorPerHour * 1.1 ? 'over' : ''}`}>{e.perHour == null ? '—' : `$${e.perHour.toFixed(2)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="viz-card" style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 10px' }}>What&apos;s driving AI spend · {monthShort(m.last.month)}</h3>
              <table className="snap-table">
                <thead>
                  <tr>
                    <th>AI application</th>
                    <th className="num">Spend</th>
                    <th className="num">vs {m.prev ? monthShort(m.prev.month) : 'prior'}</th>
                  </tr>
                </thead>
                <tbody>
                  {m.apps.map((a, i) => (
                    <tr key={a.application}>
                      <td style={{ fontWeight: i === 0 ? 800 : undefined }}>
                        {a.application}
                        <div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>{a.engagement} · {a.models}</div>
                      </td>
                      <td className="num">{money(a.cost)}</td>
                      <td className="num">
                        {a.change >= 0 ? '+' : '−'}
                        {money(Math.abs(a.change))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="brief-section">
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
                      <td className={`num ${p.change > 0.1 ? 'over' : ''}`}>{signedPct(p.change)}</td>
                      <td className="num">{tokens(p.tokens)}</td>
                      <td className="num">{p.perM == null ? '—' : `$${p.perM.toFixed(2)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted" style={{ fontSize: 12.5, margin: '12px 0 0' }}>
                Ask about it anywhere: the <Link to="/agent?source=AI%20usage">Pulse Agent</Link> (AI Token Spend, AI Tokens Consumed and AI Hours Saved
                Pulse metrics), the Data Agent chat bubble, or Tableau Agent on the dashboard below.
              </p>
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
  const step = max > 30000 ? 10000 : max > 6000 ? 2000 : 500;
  const ticks = [0, max / 3, (2 * max) / 3].map((v) => Math.round(v / step) * step);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label="Monthly AI spend by provider vs budget">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="#e2e9e6" />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize="10" fill="#8c9893">
            {t >= 1000 ? `$${Math.round(t / 1000)}K` : `$${t}`}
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
            {((i % 3 === 0 && rows.length - 1 - i >= 2) || i === rows.length - 1) && (
              <text x={pad.l + i * bw + bw / 2} y={h - 8} textAnchor="middle" fontSize="10" fill="#8c9893">
                {monthShort(r.month)}
              </text>
            )}
          </g>
        );
      })}
      <path
        d={rows.map((r, i) => `${i ? 'L' : 'M'}${pad.l + i * bw},${y(r.budget)}H${pad.l + (i + 1) * bw}`).join('')}
        fill="none"
        stroke="#5e6a66"
        strokeWidth="1.6"
        strokeDasharray="4 3"
      />
    </svg>
  );
}
