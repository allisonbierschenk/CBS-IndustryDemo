// Premium upsell card. Default: drawn over the benchmarks tile inside the embedded dashboard (Standard clients only).
// With title/text it locks other Premium features too (the AI agents). Cosmetic: the real Premium enforcement
// is on the server (the /benchmarks, /api/agent/context and /api/mcp/* endpoints refuse Standard clients).
import { useSession } from '../context/SessionContext.jsx';
import Icon from './Icon.jsx';
import UpgradeButton from './UpgradeButton.jsx';

export default function BenchmarkLock({ compact = false, title = 'Unlock Industry Benchmarks', text }) {
  const { me } = useSession();
  const price = me.features?.benchmarks?.price;
  return (
    <div className={`bench-lock${compact ? ' is-compact' : ''}`}>
      <span className="bench-lock-ic">
        <Icon name="lock" />
      </span>
      <b>{title}</b>
      <p>{text || `See how ${me.tenant.shortName} ranks against anonymized ${me.tenant.industry.toLowerCase()} peers.`}</p>
      {price && (
        <div className="bench-lock-price">
          <span>{price}</span> with Premium
        </div>
      )}
      <div className="bench-lock-actions">
        <UpgradeButton />
        <UpgradeButton className="btn btn-ghost-light btn-sm" label="What’s included" intent="learn" />
      </div>
    </div>
  );
}

/** Shared lock for the Premium AI features (Pulse Agent, Data Agent, Tableau Agent). */
export function AiLock({ compact, title = 'Unlock conversational AI', text }) {
  return <BenchmarkLock compact={compact} title={title} text={text || 'Ask your data questions in plain language and get answers from your governed Tableau data, with Premium.'} />;
}
