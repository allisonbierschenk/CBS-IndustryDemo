// Sign-in: pick a customer user. Clicking signs them in and mints their Tableau JWT.
// Kyndryl layout: a brand panel (banner pattern, what the portal does) beside the persona cards.
import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { api, initials } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import { byCompany } from '../components/PersonaList.jsx';
import Icon from '../components/Icon.jsx';
import DemoReset from '../components/DemoReset.jsx';

const ROLE_ICON = { Executive: 'users', Practitioner: 'grid' };
const HIGHLIGHTS = [
  ['calendar', 'Holiday capacity forecast', 'See the peak coming and request capacity in one click.'],
  ['bolt', 'AI usage & spend', 'Token cost by provider, model and application — collected by MuleSoft.'],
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
      <div className="kl-shell">
        <aside className="kl-brand" aria-label="Kyndryl client portal">
          <img className="kl-logo" src="/img/kyndryl/kyndryl-logo-white.svg" alt="Kyndryl" />
          <div className="kl-brand-copy">
            <div className="kl-kicker">Client Portal</div>
            <h1>Your managed environment, in one place.</h1>
            <p>Data centers, mainframe, cloud, network and AI platform — what&apos;s happening, what needs attention, and what to do next.</p>
            <ul className="kl-highlights">
              {HIGHLIGHTS.map(([icon, title, text]) => (
                <li key={title}>
                  <span className="kl-hl-ic">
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
          <div className="kl-foot">The Heart of Progress™ · Powered by Tableau</div>
        </aside>

        <main className="kl-main">
          <div className="kl-top">
            <a className="guide-link" href="/guide" target="_blank" rel="noreferrer">
              Demo guide ↗
            </a>
          </div>

          <section className="kl-signin" aria-labelledby="signin-title">
            <h2 id="signin-title">Sign in</h2>
            <p className="muted">Choose who you are. Each person sees only the services Kyndryl manages within their access.</p>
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
                <div key={c.tenantId} className="kl-company">
                  <div className="kl-co-head">
                    <span className="kl-co-name">{c.clientName}</span>
                    <span className="kl-co-meta">{c.industry}</span>
                    <span className={`mini-tier ${c.tier}`}>{c.tier}</span>
                  </div>
                  <div className="kl-people">
                    {c.users.map((p) => (
                      <button key={p.userId} className="kl-person" onClick={() => pick(p)} disabled={Boolean(busy)} aria-busy={busy === p.userId || undefined}>
                        <span className="kl-avatar">{initials(p.name)}</span>
                        <span className="kl-person-main">
                          <span className="kl-person-name">
                            {p.name}
                            <span className="kl-role">
                              <Icon name={ROLE_ICON[p.persona] || 'users'} size={12} />
                              {p.persona || 'Executive'}
                            </span>
                          </span>
                          <span className="kl-person-title">{p.title}</span>
                          <span className="kl-person-scope">
                            {p.persona && p.persona !== 'Executive' ? `Sees ${p.scope.replace(`${c.clientName} · `, '')}` : 'Sees every service'}
                          </span>
                        </span>
                        <span className="kl-go">{busy === p.userId ? 'Signing in…' : <Icon name="arrowRight" />}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
          </section>

          {/* Presenter: reset the demo's Pulse metrics before a run (runs as the demo owner). */}
          {resetOwner && (
            <div className="kl-reset">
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
