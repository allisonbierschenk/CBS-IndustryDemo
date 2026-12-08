// Help & KPI definitions — how to use the portal and what each measure means.
import { Link } from 'react-router-dom';
import { useContact } from '../context/ContactContext.jsx';
import { useSession } from '../context/SessionContext.jsx';
import Crumbs from '../components/Crumbs.jsx';

// ALPA definitions of the portal's measures. Values and targets are the ones Tableau returns (see config/alpa-mask.json
// for which Tableau field each measure is shown for).
const KPIS = [
  ['Contract Compliance Rate', 'Share of scheduled time each contract provision was honored as written, averaged across provisions. The contract standard is 99.95%; the dashboard bars show each provision against it.'],
  ['Schedule Utilization', 'Average share of available pilot staffing in use across scheduling, vacation and leave, representation and pay processing. Above the 75% fatigue threshold, reserves get called too often.'],
  ['Forecast Reserve Utilization', 'Forecast reserve demand for the coming weeks, from seasonal history and the published schedule. Shown in red after today on the reserve charts.'],
  ['Reserve Pilots Needed', 'Reserve pilots Reserve Coverage needs to stay under the 75% fatigue threshold at forecast demand (40 are assigned today).'],
  ['Credit Hours Paid', 'Average daily credit hours paid, against the 5,200 credit-hour guarantee.'],
  ['Pay Accuracy Rate', 'Share of pay transactions (premium pay, per diem, credit adjustments) paid correctly and on time.'],
  ['Compensation vs Contract', 'Pilot compensation paid ÷ what the contract provides for the same period and contract area. Above 100% means paid above contract rates.'],
  ['Grievances Filed', 'Grievances filed across contract provisions; System Board cases are the ones escalated to arbitration.'],
  ['Retirement Contributions', 'Contributions across the Boeing, Airbus and Embraer fleets, collected daily from payroll by MuleSoft connectors. Retirement Contributions vs Plan compares them with each base’s monthly contribution plan.'],
  ['Contribution per 1M Plan Units', 'Retirement contributions ÷ millions of plan units — the blended contribution rate across your mix of fleets and seats.']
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
            <b>Filter</b> by Contract Area or Provision with the filter bar above the dashboard. <b>Reset</b> returns to all
            provisions.
          </li>
          <li>
            <b>View a provision</b> from the provision cards on <Link to={{ pathname: '/dashboards', hash: '#engagements' }}>Contract</Link> — the dashboard filters to
            that provision.
          </li>
          <li>
            <b>Hover</b> any chart for exact values. On the reserve charts, black is actual and red is the forecast.
          </li>
          <li>
            <b>Select marks</b> to explain them with Pulse, share them to Slack or Teams, or ask your ALPA team to act.
          </li>
          {hasAi && (
            <li>
              <b>Retirement contributions</b>: MuleSoft connectors collect contributions from payroll every day; Tableau keeps every
              snapshot, so you can compare fleets, track contributions against plan and see which contribution types drive increases.
            </li>
          )}
          {hasTransport && (
            <li>
              <b>Transportation Optimization &amp; Savings</b>: select an invoice status to see the underlying invoices and
              shipments, then use the invoice search to find a specific invoice.
            </li>
          )}
          <li>
            <b>Premium Peer Benchmarks</b> compare your contract with an anonymized peer group of pilot contracts ALPA represents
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
        <p>Your ALPA representatives can walk through any metric, forecast or contract provision with you.</p>
        <button className="btn btn-dark" onClick={() => contact('Data or dashboard question')}>
          Contact your ALPA representatives
        </button>
      </section>
    </div>
  );
}
