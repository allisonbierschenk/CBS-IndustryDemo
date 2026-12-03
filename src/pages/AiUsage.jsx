// AI Usage & Spend — token observability for the AI applications Apex built and runs inside each client engagement.
// MuleSoft connectors pull each AI provider's usage API (OpenAI, Anthropic, Google) every day and land one snapshot
// per engagement × application × model in the "Apex - AI Usage & Spend" published data source. Each snapshot answers
// "what did we use today?"; Tableau keeps every snapshot, so the same data becomes history: trends, provider
// comparisons, AI spend vs each engagement's budget, the applications driving increases, and cost per hour saved.
// The page is one Tableau data app (a viz extension that queries the data source live with queryAsync as the viewer,
// so row-level security applies): headline, filters, KPIs and every chart. GET /api/ai-usage only pre-fills the review message.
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
import ExportMenu from '../components/ExportMenu.jsx';
import DataDetailsButton from '../components/DataDetails.jsx';
import CustomizeButton from '../components/CustomizeButton.jsx';
import ShareButton from '../components/ShareButton.jsx';
import RefreshButton from '../components/RefreshButton.jsx';
import SelectionActions from '../components/SelectionActions.jsx';
import SubscribeButton from '../components/SubscribeButton.jsx';
import ViewsMenu from '../components/ViewsMenu.jsx';
import TableauViz from '../components/TableauViz.jsx';

const PROVIDERS = ['Anthropic', 'OpenAI', 'Google'];
const money = (v) => (v == null ? '—' : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e4 ? `$${(v / 1e3).toFixed(1)}K` : `$${Math.round(v).toLocaleString()}`);
const pct = (v) => `${Math.round(v * 100)}%`;
const monthLong = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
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

      {view?.configured && (
        <section className="section" style={{ paddingTop: 8 }}>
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
            <TableauViz viewKey="aiUsage" width={view.width} height={view.height} filters={initialFilters} onMarkSelection={onMarkSelection} onFirstInteractive={(e, v) => setViz(v)} />
          </div>
        </section>
      )}
      <SelectionActions viz={viz} title={view?.title || 'AI Usage & Spend'} pulseSource="AI usage" />
    </div>
  );
}
