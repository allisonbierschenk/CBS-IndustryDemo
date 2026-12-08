// AI Usage & Spend — the executive "DevBar-style" token tracking story.
// MuleSoft connectors pull each AI provider's usage API (OpenAI, Anthropic, Google) every day and land one snapshot
// per provider × model × application in the AI Token Usage published data source. Each snapshot answers
// "what did we use today?"; Tableau keeps every snapshot, so the same data becomes history: trends, provider
// comparisons, spend vs budget and the applications or business units driving increases.
// The page is one Tableau data app (a viz extension that queries the data source live with queryAsync as the
// viewer, so row-level security applies) — headline, filters, KPIs and every chart. GET /api/ai-usage only
// pre-fills the "Ask for a spend review" message. Mock data — no live connectors.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
import { mask } from '../lib/mask.js';

const money = (v) => (v == null ? '—' : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${Math.round(v).toLocaleString()}`);
const monthLong = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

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
    const appsLast = d.apps.filter((r) => r.month === last.month);
    const appsPrev = new Map(d.apps.filter((r) => r.month === prev?.month).map((r) => [r.application, r.cost]));
    const apps = appsLast.map((r) => ({ ...r, change: r.cost - (appsPrev.get(r.application) || 0) })).sort((a, b) => b.change - a.change);
    return { last, prev, apps };
  }, [d]);

  const onMarkSelection = useCallback(() => {}, []);
  const review = () =>
    contact(
      'Retirement contributions',
      [
        `Retirement contributions were ${money(m.last.cost)} in ${monthLong(m.last.month)} against a ${money(m.last.budget)} contribution plan (${Math.round((m.last.cost / m.last.budget) * 100)}%).`,
        ...m.apps.slice(0, 3).map((a) => `• ${mask(a.application)} (${mask(a.businessUnit)}): ${money(a.cost)}, ${a.change >= 0 ? '+' : ''}${money(a.change)} vs the month before`),
        '',
        'Can the Retirement & Insurance Committee review these contributions against the plan?'
      ].join('\n')
    );

  return (
    <div className="container">
      <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Retirement Contributions' }]} />
      <div className="page-head">
        <div>
          <div className="kicker">Member view · Retirement contributions</div>
          <div className="title-row">
            <h1>Retirement Contributions</h1>
            <InfoTip kind="aiUsage" label="Where this data comes from" />
          </div>
          <p className="lead">
            Retirement contributions across the Boeing, Airbus and Embraer fleets — every fleet and seat, contribution type and base —
            collected daily from payroll through MuleSoft connectors and analyzed in Tableau.
          </p>
        </div>
        {m && (
          <button className="btn btn-dark" onClick={review}>
            <Icon name="mail" />
            Ask ALPA for a spend review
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
      <SelectionActions viz={viz} title={view?.title || 'Retirement Contributions'} pulseSource="AI usage" />
    </div>
  );
}
