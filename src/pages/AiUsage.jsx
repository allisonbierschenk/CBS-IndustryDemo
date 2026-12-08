// Retirement Contributions — what the company paid into each pilot's retirement accounts vs what the contract requires.
// The MuleSoft Payroll Connector pulls the company's payroll contribution files every day and lands one row per
// fleet × seat × base × contribution type in the 'ALPA - Retirement Contributions' published data source; Tableau
// keeps every day, so the same data becomes history: trends, the shortfall and who it hits.
// The page is one Tableau data app (a viz extension that queries the data source live with queryAsync as the
// viewer, so row-level security applies) — headline, filters, KPIs and every chart. GET /api/ai-usage only
// pre-fills the "Ask the R&I Committee for a review" message. Synthetic data — no live payroll connection.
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
    const r = d?.summary;
    return r ? { ...r, types: d.types || [] } : null;
  }, [d]);

  const onMarkSelection = useCallback(() => {}, []);
  const pct = (v, n = 1) => (v == null ? '—' : `${(v * 100).toFixed(n)}%`);
  const review = () =>
    contact(
      'Retirement contributions',
      [
        `Retirement contributions for ${monthLong(m.month)} were ${money(m.paid)} against the ${money(m.due)} the contract requires — ${money(m.shortfall)} short (${pct(m.ratio)}).`,
        m.dcRate != null ? `• Employer DC was paid at ${pct(m.dcRate)} of eligible earnings; the contract requires ${pct(m.dcContract, 0)}.` : null,
        ...m.drivers.map((x) => `• ${x.seat}, ${x.type}: ${money(x.shortfall)} short (${x.change >= 0 ? '+' : ''}${money(x.change)} vs the month before)`),
        '',
        'Can the Retirement & Insurance Committee review these contributions with the company?'
      ]
        .filter((l) => l !== null)
        .join('\n')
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
            What the company paid into your retirement accounts against what the contract requires — by fleet and seat, base and
            contribution type — collected daily from payroll by the MuleSoft Payroll Connector and analyzed in Tableau.
          </p>
        </div>
        {m && m.shortfall > 1 && (
          <button className="btn btn-dark" onClick={review}>
            <Icon name="mail" />
            Ask the R&amp;I Committee for a review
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
      <SelectionActions viz={viz} title={view?.title || 'Retirement Contributions'} pulseSource="Retirement" />
    </div>
  );
}
