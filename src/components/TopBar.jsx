import { Link, NavLink, useLocation } from 'react-router-dom';
import { useContact } from '../context/ContactContext.jsx';
import { useSession } from '../context/SessionContext.jsx';
import AccountMenu from './AccountMenu.jsx';
import Icon from './Icon.jsx';
import TierBadge from './TierBadge.jsx';

export function Brand({ to = '/' }) {
  return (
    <Link className="brand" to={to} aria-label="ALPA client portal home">
      <img className="brand-logo" src="/img/alpa-logo.png" alt="ALPA" />
      <span className="brand-name">ALPA</span>
      <span className="brand-sub">Client Portal</span>
    </Link>
  );
}

// Navigation is derived from server-resolved entitlements in /api/me.
export default function TopBar() {
  const { me } = useSession();
  const contact = useContact();
  const { pathname } = useLocation();
  const onDashboards = pathname === '/dashboards';

  return (
    <header className="topbar">
      <Brand />
      <nav className="nav" aria-label="Main">
        <NavLink to="/agent">
          <Icon name="agent" className="nav-ic" />
          Pulse Agent
          {!me.entitlements.includes('ai') && <Icon name="lock" className="lock" />}
        </NavLink>
        <Link to="/dashboards" aria-current={onDashboards ? 'page' : undefined}>
          Infrastructure
        </Link>
        {me.views.aiUsage?.entitled && <NavLink to="/ai-usage">AI Usage &amp; Spend</NavLink>}
        {me.views.transportation?.entitled && <NavLink to="/transportation">Transportation</NavLink>}
        <NavLink to="/reports">Reports</NavLink>
        <NavLink to="/benchmarks">
          Peer Benchmarks
          {!me.entitlements.includes('benchmarks') && <Icon name="lock" className="lock" />}
        </NavLink>
      </nav>
      <div className="topbar-right">
        <button className="btn btn-dark btn-sm" onClick={() => contact()}>
          <Icon name="mail" />
          Contact ALPA
        </button>
        <TierBadge tier={me.tenant.tier} />
        <AccountMenu />
      </div>
    </header>
  );
}
