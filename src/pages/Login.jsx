// Sign-in: pick a customer user. Clicking signs them in and mints their Tableau JWT.
// Split layout: a brand panel (what the portal does) beside the persona cards.
import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { api, initials } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import { byCompany } from '../components/PersonaList.jsx';
import Icon from '../components/Icon.jsx';
import DemoReset from '../components/DemoReset.jsx';

const ROLE_ICON = { Executive: 'users', Practitioner: 'grid' };
const HIGHLIGHTS = [
  ['calendar', 'Holiday reserve forecast', 'See the holiday peak coming and ask your MEC for more reserves in one click.'],
  ['bolt', 'Retirement contributions', 'Contributions by fleet, seat and plan type — collected from payroll by MuleSoft.'],
  ['spark', 'Tableau Pulse & agents', 'Ask in plain language; answers from your governed metrics.']
];

export default function Login() {
  const { status, signInAs } = useSession();
  const [personas, setPersonas] = useState(null);
  const [resetOwner, setResetOwner] = useState(null);
  const [showReset, setShowReset] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [params] = useSearchParams();
  // Shared links land here as /login?next=<internal path>; anything else goes Home.
  const next = /^\/(?!\/)/.test(params.get('next') || '') ? params.get('next') : null;
  const linkExpired = params.get('link') === 'expired';

  useEffect(() => {
    api('/api/users')
      .then((d) => {
        setPersonas(d.personas);
        setResetOwner(d.resetOwner || d.personas.find((p) => p.owner) || null);
      })
      .catch((e) => setError(e.message));
  }, []);

  // Every sign-in lands on the home page.
  if (status === 'authenticated') return <Navigate to={next || '/'} replace />;

  const pick = async (p) => {
    setError('');
    setBusy(p.userId);
    try {
      await signInAs(p, next);
    } catch (e) {
      setError(e.message);
      setBusy(null);
    }
  };

  return (
    <div className="frame">
      <div className="sx-shell">
        <aside className="sx-brand" aria-label="ALPA member portal">
          <div className="sx-logo brand"><img className="brand-logo" src="/img/alpa-logo.png" alt="ALPA" /><span className="brand-name">Air Line Pilots Association</span><span className="brand-sub">Member Portal</span></div>
          <div className="sx-brand-copy">
            <div className="sx-tagline"><span>Protecting Pilots,</span> Securing Aviation.</div>
            <h1>Your contract, pay and retirement, in one place.</h1>
            <p>Compensation, seniority and scheduling, work rules, retirement and representation — what&apos;s happening, what needs attention, and what to do next.</p>
            <ul className="sx-highlights">
              {HIGHLIGHTS.map(([icon, title, text]) => (
                <li key={title}>
                  <span className="sx-hl-ic">
                    <Icon name={icon} />
                  </span>
                  <span>
                    <b>{title}</b>
                    <span>{text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="sx-foot">Air Line Pilots Association · Powered by Tableau</div>
        </aside>

        <main className="sx-main">
          <div className="sx-top">
            <a className="guide-link" href="/guide" target="_blank" rel="noreferrer">
              Demo guide ↗
            </a>
          </div>

          <section className="sx-signin" aria-labelledby="signin-title">
            <h2 id="signin-title">Sign in</h2>
            <p className="muted">Choose who you are. Each person sees only the services ALPA manages within their access.</p>
            {next && <div className="notice info">Sign in to open the shared link. You&apos;ll see it with your own data access.</div>}
            {linkExpired && <div className="notice">That shared link has expired or isn&apos;t valid. Ask the sender for a new one.</div>}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {!personas && !error && <div className="muted">Loading…</div>}

            {personas &&
              byCompany(personas).map((c) => (
                <div key={c.tenantId} className="sx-company">
                  <div className="sx-co-head">
                    <span className="sx-co-name">{c.clientName}</span>
                    <span className="sx-co-meta">{c.industry}</span>
                    <span className={`mini-tier ${c.tier}`}>{c.tier}</span>
                  </div>
                  <div className="sx-people">
                    {c.users.map((p) => (
                      <button key={p.userId} className="sx-person" onClick={() => pick(p)} disabled={Boolean(busy)} aria-busy={busy === p.userId || undefined}>
                        <span className="sx-avatar">{initials(p.name)}</span>
                        <span className="sx-person-main">
                          <span className="sx-person-name">
                            {p.name}
                            <span className="sx-role">
                              <Icon name={ROLE_ICON[p.persona] || 'users'} size={12} />
                              {p.persona || 'Executive'}
                            </span>
                          </span>
                          <span className="sx-person-title">{p.title}</span>
                          <span className="sx-person-scope">
                            {p.persona && p.persona !== 'Executive' ? `Sees ${p.scope.replace(`${c.clientName} · `, '')}` : 'Sees every service'}
                          </span>
                        </span>
                        <span className="sx-go">{busy === p.userId ? 'Signing in…' : <Icon name="arrowRight" />}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
          </section>

          {/* Presenter: reset the demo's Pulse metrics before a run (runs as the demo owner). */}
          {resetOwner && (
            <div className="sx-reset">
              {showReset ? (
                <DemoReset owner={resetOwner} />
              ) : (
                <button className="link-btn" onClick={() => setShowReset(true)}>
                  Presenter: reset demo metrics
                </button>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
