// Help & KPI definitions — how to use the portal and what each measure means.
import { Link } from 'react-router-dom';
import { useContact } from '../context/ContactContext.jsx';
import { useSession } from '../context/SessionContext.jsx';
import Crumbs from '../components/Crumbs.jsx';

const KPIS = [
  ['Service Availability', 'Share of minutes each managed service was available, averaged across services. Your SLA is 99.95%; the dashboard bars show each service against it.'],
  ['Capacity Utilization', 'Average share of provisioned capacity in use (compute, storage, network, mainframe). Kyndryl keeps 25% headroom, so 75% is the target maximum.'],
  ['Forecast Utilization', 'Kyndryl’s demand forecast for the coming weeks, from seasonal history and your planned events. Shown in red after today on the capacity charts.'],
  ['Virtual Servers Required', 'Virtual servers Hybrid Cloud Compute needs to stay under the 75% headroom target at forecast demand (40 are provisioned today).'],
  ['Mainframe MIPS Consumed', 'Average daily MIPS used on z/OS, against 5,200 MIPS installed.'],
  ['Mainframe Batch On-Time Rate', 'Share of batch jobs (order management, inventory, payments) completed inside their window.'],
  ['Spend vs Budget', 'Infrastructure spend ÷ budget for the same period and service tower. Above 100% means over budget.'],
  ['Service Incidents', 'Incidents raised across managed services; P1 = business-critical outage.'],
  ['AI Token Spend', 'Cost of AI model tokens across OpenAI, Anthropic and Google, collected daily from each provider by MuleSoft connectors. AI Spend vs Budget compares it to each business unit’s monthly AI budget.'],
  ['Cost per 1M Tokens', 'AI token spend ÷ millions of tokens consumed — the blended price you pay each provider for your mix of models.']
];

export default function Help() {
  const { me } = useSession();
  const contact = useContact();
  const hasTransport = me.views.transportation?.entitled;
  const hasAi = me.views.aiUsage?.entitled;

  return (
    <div className="container doc">
      <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Help & KPI definitions' }]} />
      <div className="page-head">
        <div>
          <h1>Help &amp; KPI definitions</h1>
          <p className="lead">How to use your portal and what each measure on your dashboards means.</p>
        </div>
      </div>

      <section className="doc-section">
        <h2>Using your dashboard</h2>
        <ul>
          <li>
            <b>Filter</b> by Service Tower or Service with the filter bar above the dashboard. <b>Reset</b> returns to all
            services.
          </li>
          <li>
            <b>View a service</b> from the service cards on <Link to={{ pathname: '/dashboards', hash: '#engagements' }}>Infrastructure</Link> — the dashboard filters to
            that service.
          </li>
          <li>
            <b>Hover</b> any chart for exact values. On the capacity charts, black is actual and red is Kyndryl&apos;s forecast.
          </li>
          <li>
            <b>Select marks</b> to explain them with Pulse, share them to Slack or Teams, or ask your Kyndryl team to act.
          </li>
          {hasAi && (
            <li>
              <b>AI usage &amp; spend</b>: MuleSoft connectors collect each AI provider&apos;s usage every day; Tableau keeps every
              snapshot, so you can compare providers, track spend against budget and see which applications drive increases.
            </li>
          )}
          {hasTransport && (
            <li>
              <b>Transportation Optimization &amp; Savings</b>: select an invoice status to see the underlying invoices and
              shipments, then use the invoice search to find a specific invoice.
            </li>
          )}
          <li>
            <b>Premium Peer Benchmarks</b> compare your services with an anonymized peer group of Kyndryl customers
            {me.entitlements.includes('benchmarks') ? ' and are included in your subscription.' : ' and are available with a Premium subscription.'}
          </li>
        </ul>
      </section>

      <section className="doc-section">
        <h2>KPI definitions</h2>
        <dl className="kpi-defs">
          {KPIS.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="doc-section">
        <h2>Still have a question?</h2>
        <p>Your Kyndryl team can walk through any metric, forecast or service with you.</p>
        <button className="btn btn-dark" onClick={() => contact('Data or dashboard question')}>
          Contact your Kyndryl team
        </button>
      </section>
    </div>
  );
}
