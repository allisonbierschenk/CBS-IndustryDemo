// Industry Performance Benchmarks status card.
//  • Premium: points to the benchmarks panel inside the Value Intelligence dashboard.
//  • Standard: explains what's included with Premium and opens a pre-filled request to the ALPA team.
import { Link } from 'react-router-dom';
import { useContact } from '../context/ContactContext.jsx';
import Icon from './Icon.jsx';
import InfoTip from './InfoTip.jsx';
import UpgradeButton from './UpgradeButton.jsx';

export default function PremiumPanel({ me }) {
  const contact = useContact();
  const premium = me.entitlements.includes('benchmarks');
  const t = me.tenant;
  const peers = `peer group of ALPA-managed ${t.industry.toLowerCase()} environments`;

  return (
    <div className={`bench-card${premium ? ' is-premium' : ''}`}>
      <div className="bench-ic">
        <Icon name={premium ? 'star' : 'lock'} />
      </div>
      <div className="bench-copy">
        <div className="title-row" style={{ gap: 8 }}>
          <h3>{premium ? 'Included in your Premium subscription' : 'Available with Premium'}</h3>
          <InfoTip kind="premium" label="Why Tableau for Premium analytics" />
        </div>
        <p>
          {premium
            ? `Premium includes Peer Infrastructure Benchmarks (vs an anonymized ${peers}), conversational AI (Pulse Agent, Data Agent and Tableau Agent), your own Pulse metrics with goals, and build-your-own reports.`
            : `Premium adds Peer Infrastructure Benchmarks — how you compare with an anonymized ${peers} — conversational AI (Pulse Agent, Data Agent and Tableau Agent), your own metrics with goals, and build-your-own reports. They aren't part of your Standard subscription.`}
        </p>
      </div>
      {premium ? (
        <Link className="btn btn-dark" to="/benchmarks">
          Open Peer Benchmarks
          <Icon name="arrowRight" />
        </Link>
      ) : (
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => contact('Premium subscription', `We'd like to learn more about adding Peer Infrastructure Benchmarks for ${t.clientName}.`)}>
            Ask about Premium
          </button>
          <UpgradeButton className="btn btn-dark" label="Upgrade to Premium" />
        </div>
      )}
    </div>
  );
}
