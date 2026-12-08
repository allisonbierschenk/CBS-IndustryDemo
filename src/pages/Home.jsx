// Home — a personalized ALPA briefing: what's happening, what needs attention, what you can do next.
// Every number is queried live from Tableau as the signed-in user (GET /api/briefing → VizQL Data Service),
// so row-level security applies. "What needs attention" lists the briefing's stories, then the other metrics the
// Tableau Pulse brief flags (the ones a story already covers are left out), in one severity colour scheme.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, track } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import { useContact } from '../context/ContactContext.jsx';
import AttentionPanel from '../components/AttentionPanel.jsx';
import SlackDialog from '../components/SlackDialog.jsx';
import Icon from '../components/Icon.jsx';
import InfoTip from '../components/InfoTip.jsx';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}
const pct = (v, d = 1) => (v == null ? '—' : `${(v * 100).toFixed(d)}%`);
const money = (v) => (v == null ? '—' : Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `$${Math.round(v / 1e3)}K` : `$${Math.round(v)}`);
const fmtKpi = (k) => (k.format === 'percent3' ? pct(k.value, 3) : k.format === 'percent1' ? pct(k.value, 1) : k.format === 'credit' ? `${Math.round(k.value).toLocaleString()}` : String(k.value));
const longDate = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) : '');
const monthLong = (m) => (m ? new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }) : '');
// Pulse metrics a briefing story already covers — left out of the Pulse rows under the stories so nothing shows twice.
const RETIREMENT_METRICS = ['Retirement Contributions', 'Contribution Compliance Rate', 'Contribution Shortfall'];
const askAgent = (question) => window.dispatchEvent(new CustomEvent('data-agent:ask', { detail: { question } }));

export default function Home() {
  const { me } = useSession();
  const contact = useContact();
  const [b, setB] = useState({ loading: true });
  const [share, setShare] = useState(null);
  const first = me.user.name.split(' ')[0];

  useEffect(() => {
    api('/api/briefing')
      .then((d) => setB({ data: d }))
      .catch((e) => setB({ error: e.message }));
  }, []);
  const d = b.data;
  const cap = d?.capacity;
  const ret = d?.retirement;
  const short = ret && ret.ratio != null && ret.ratio < 0.995;
  const svc = cap?.service || '';

  const requestCapacity = () => {
    track('selection-action', { action: 'capacity-request', servers: cap?.additional });
    contact(
      'Reserve staffing request',
      [
        `Please raise ${svc} by ${cap.additional} reserve pilots before the holiday peak.`,
        '',
        'What the forecast shows:',
        `• Peak reserve utilization ${pct(cap.peakUtilization, 0)} forecast for ${longDate(cap.peakDate)} with ${cap.provisioned} reserve pilots assigned (fatigue threshold ${pct(cap.headroom, 0)}).`,
        `• ${cap.required} reserve pilots keep the peak under the fatigue threshold → ${cap.additional} additional.`,
        cap.lastYearPeak ? `• Last year's peak reached ${pct(cap.lastYearPeak.utilization, 0)} on ${longDate(cap.lastYearPeak.date)}.` : null,
        cap.window ? `• Needed from ${longDate(cap.window.from)} through ${longDate(cap.window.to)}.` : null,
        '',
        'Please raise this with the company under the reserve staffing provisions of the contract.'
      ]
        .filter((l) => l !== null)
        .join('\n')
    );
  };
  const reviewRetirement = () => {
    track('selection-action', { action: 'retirement-review' });
    contact(
      'Retirement contributions',
      [
        `Retirement contributions for ${monthLong(ret.month)} were ${money(ret.paid)} against the ${money(ret.due)} the contract requires — ${money(ret.shortfall)} short (${pct(ret.ratio, 1)}).`,
        ret.dcRate != null ? `• Employer DC was paid at ${pct(ret.dcRate, 1)} of eligible earnings; the contract requires ${pct(ret.dcContract, 0)}.` : null,
        ...(ret.drivers || []).map((x) => `• ${x.seat}, ${x.type}: ${money(x.shortfall)} short (${x.change >= 0 ? '+' : ''}${money(x.change)} vs the month before)`),
        '',
        'Can the Retirement & Insurance Committee review these contributions with the company?'
      ]
        .filter((l) => l !== null)
        .join('\n')
    );
  };
  const shareCapacity = () =>
    setShare({
      title: 'Holiday reserve forecast',
      what: `the ${svc} holiday forecast`,
      selection: {
        worksheet: 'Holiday reserve forecast',
        columns: ['Provision', 'Peak date', 'Peak reserve utilization', 'Reserve pilots assigned', 'Reserve pilots needed', 'Additional'],
        rows: [{ Provision: svc, 'Peak date': longDate(cap.peakDate), 'Peak reserve utilization': pct(cap.peakUtilization, 0), 'Reserve pilots assigned': cap.provisioned, 'Reserve pilots needed': cap.required, Additional: cap.additional }]
      }
    });

  return (
    <div className="container">
      <section className="brief-banner" aria-label="Briefing">
        <div>
          <div className="kicker">
            {greeting()}, {first} · {me.tenant.clientName}
          </div>
          <h1>Here&apos;s what&apos;s happening, what needs attention, and what you can do next.</h1>
          <p>Your pilot group&apos;s contract{d?.asOf ? ` as of ${longDate(d.asOf)}` : ''}: compensation, scheduling and work rules, pay and credit, retirement and representation.</p>
        </div>
      </section>

      {/* 1 · What's happening */}
      <section className="brief-section" aria-labelledby="happening">
        <div className="title-row">
          <h2 id="happening">What&apos;s happening</h2>
          <InfoTip kind="briefing" label="Where these numbers come from" />
        </div>
        {b.error && <div className="error-msg">{b.error}</div>}
        <div className="brief-grid">
          {(d?.kpis || [null, null, null, null]).map((k, i) =>
            k ? (
              <Link key={k.key} className="bkpi" to={k.to}>
                <span className="bkpi-label">
                  {k.label}
                  <span className={`bkpi-status ${k.status}`}>{k.statusLabel}</span>
                </span>
                <span className="bkpi-value">
                  {fmtKpi(k)}
                  {k.format === 'credit' && <small style={{ fontSize: 14, fontWeight: 700, color: 'var(--muted)' }}> credit hrs</small>}
                </span>
                <Spark points={k.trend} target={k.format === 'credit' ? null : k.target} />
                <span className="bkpi-sub">{k.sub}</span>
              </Link>
            ) : (
              <div key={i} className="bkpi attention-skel" aria-label="Loading">
                <span />
                <span />
              </div>
            )
          )}
        </div>
      </section>

      {/* 2 · What needs attention */}
      <section className="brief-section" aria-labelledby="attn">
        <h2 id="attn">What needs attention</h2>
        <div style={{ display: 'grid', gap: 14, marginTop: 12 }}>
          {cap && cap.additional > 0 && (
            <article className="story is-negative">
              <div className="story-head">
                <div>
                  <span className="story-tag">
                    <Icon name="calendar" size={14} /> Holiday reserve staffing · forecast
                  </span>
                  <span className="att-status">At risk</span>
                  <h3>
                    {svc} needs {cap.additional} more reserve pilots before {longDate(cap.peakDate)}
                  </h3>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={shareCapacity}>
                  <Icon name="send" />
                  Share to Slack / Teams
                </button>
              </div>
              <div className="story-body">
                <div style={{ display: 'grid', gap: 12 }}>
                  <p>
                    Holiday flying is forecast to push reserve utilization to{' '}
                    <b>{pct(cap.peakUtilization, 0)}</b> on {longDate(cap.peakDate)}, well above the {pct(cap.headroom, 0)} fatigue threshold.
                    {cap.lastYearPeak && <> Last year&apos;s peak reached {pct(cap.lastYearPeak.utilization, 0)}.</>} Adding {cap.additional} reserve pilots
                    ({cap.provisioned} → {cap.required}) keeps the peak inside the threshold, so reserves aren&apos;t pushed toward fatigue calls.
                  </p>
                  <div className="story-facts">
                    <div className="story-fact">
                      <b>{pct(cap.peakUtilization, 0)}</b>
                      <span>Forecast peak · {longDate(cap.peakDate)}</span>
                    </div>
                    <div className="story-fact">
                      <b>
                        {cap.provisioned} → {cap.required}
                      </b>
                      <span>Reserve pilots</span>
                    </div>
                    <div className="story-fact">
                      <b>+{cap.additional}</b>
                      <span>{cap.window ? `Needed ${longDate(cap.window.from)} – ${longDate(cap.window.to)}` : 'Additional reserve pilots'}</span>
                    </div>
                  </div>
                </div>
                <CapacityChart series={cap.series} headroom={cap.headroom} />
              </div>
              <div className="story-actions">
                <Link className="btn btn-lime btn-sm" to={`/agent?q=${encodeURIComponent('Why is Reserve Utilization rising, and what is driving it?')}`}>
                  <Icon name="spark" />
                  Explore in Tableau Pulse
                </Link>
                <Link className="btn btn-ghost btn-sm" to={`/dashboards?provision=${encodeURIComponent(cap.service)}`}>
                  <Icon name="dashboard" />
                  Open the scheduling dashboard
                </Link>
                <button className="btn btn-ghost btn-sm" onClick={() => askAgent(`How many reserve pilots will ${cap.service} need for the holiday peak, and when?`)}>
                  <Icon name="agent" />
                  Ask the assistant
                </button>
                <button className="btn btn-dark btn-sm" onClick={requestCapacity}>
                  <Icon name="mail" />
                  Ask the MEC to press for {cap.additional} reserves
                </button>
              </div>
            </article>
          )}

          {short && (
            <article className="story is-negative">
              <div className="story-head">
                <div>
                  <span className="story-tag">
                    <Icon name="bolt" size={14} /> Retirement contributions
                  </span>
                  <span className="att-status">Below contract</span>
                  <h3>
                    Retirement contributions were {money(ret.shortfall)} short of the contract in {monthLong(ret.month)}
                  </h3>
                </div>
              </div>
              <p>
                {money(ret.paid)} paid of the {money(ret.due)} the contract requires ({pct(ret.ratio, 1)})
                {ret.priorShortfall != null && <>, up from {money(ret.priorShortfall)} short the month before</>}.
                {ret.dcRate != null && <> Employer DC was paid at <b>{pct(ret.dcRate, 1)}</b> of eligible earnings against the {pct(ret.dcContract, 0)} in the contract.</>}
                {ret.drivers?.[0] && (
                  <>
                    {' '}
                    The biggest increase is <b>{ret.drivers[0].seat}</b> ({ret.drivers[0].type}, +{money(ret.drivers[0].change)}).
                  </>
                )}
              </p>
              <div className="story-actions">
                {me.views.aiUsage?.entitled && (
                  <Link className="btn btn-lime btn-sm" to="/ai-usage">
                    <Icon name="chart" />
                    See retirement contributions
                  </Link>
                )}
                <button className="btn btn-ghost btn-sm" onClick={() => askAgent('Which fleet and seat are driving the retirement contribution shortfall, and since when?')}>
                  <Icon name="agent" />
                  Ask the assistant
                </button>
                <button className="btn btn-dark btn-sm" onClick={reviewRetirement}>
                  <Icon name="mail" />
                  Ask the R&amp;I Committee for a review
                </button>
              </div>
            </article>
          )}
          {b.loading && (
            <div className="story attention-skel" aria-label="Loading">
              <span />
              <span />
              <span />
            </div>
          )}
          <AttentionPanel
            embedded
            exclude={(name) => (cap?.additional > 0 && /^Reserve Utilization$/.test(name)) || (short && RETIREMENT_METRICS.includes(name))}
          />
        </div>
      </section>

      {/* 3 · What you can do next */}
      <section className="brief-section" aria-labelledby="next">
        <h2 id="next">What you can do next</h2>
        <div className="next-grid">
          <Link to="/agent" className="next-card">
            <span className="choice-ic">
              <Icon name="spark" />
            </span>
            <b>Ask the Pulse Agent</b>
            <span>Plain-language answers about the contract metrics you follow in Tableau Pulse.</span>
          </Link>
          <Link to="/dashboards" className="next-card">
            <span className="choice-ic">
              <Icon name="dashboard" />
            </span>
            <b>Open the contract dashboard</b>
            <span>Contract compliance, reserve staffing, pay and credit, and compensation for your pilot group.</span>
          </Link>
          {me.views.aiUsage?.entitled && (
            <Link to="/ai-usage" className="next-card">
              <span className="choice-ic">
                <Icon name="bolt" />
              </span>
              <b>Review retirement contributions</b>
              <span>Contribution history by fleet, seat, contribution type and base.</span>
            </Link>
          )}
          <button className="next-card" onClick={() => contact('Request a change')}>
            <span className="choice-ic">
              <Icon name="mail" />
            </span>
            <b>Request action from your MEC</b>
            <span>Reserve staffing, a grievance or a contract review — goes straight to your ALPA representatives.</span>
          </button>
        </div>
      </section>

      {share && <SlackDialog selection={share.selection} what={share.what} title={share.title} onClose={() => setShare(null)} />}
    </div>
  );
}

/** Tiny trend line for a KPI tile, with an optional dashed target. */
function Spark({ points = [], target }) {
  const vals = points.map((p) => p.value).filter((v) => v != null);
  if (vals.length < 2) return <svg className="spark" aria-hidden="true" />;
  const all = target != null ? [...vals, target] : vals;
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const w = 200;
  const h = 34;
  const y = (v) => (hi === lo ? h / 2 : h - 3 - ((v - lo) / (hi - lo)) * (h - 6));
  const x = (i) => (i / (vals.length - 1)) * w;
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      {target != null && <line x1="0" x2={w} y1={y(target)} y2={y(target)} stroke="#8f8f8f" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
      <path d={d} fill="none" stroke="#000" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
      <circle cx={x(vals.length - 1)} cy={y(vals[vals.length - 1])} r="3" fill="#007bc2" />
    </svg>
  );
}

/** Reserve Coverage utilization: actual (black) then forecast (ALPA blue), with the fatigue threshold. */
function CapacityChart({ series = [], headroom = 0.75 }) {
  if (series.length < 2) return null;
  const w = 460;
  const h = 170;
  const pad = { l: 34, r: 10, t: 10, b: 22 };
  const lo = 0.4;
  const hi = 1;
  const x = (i) => pad.l + (i / (series.length - 1)) * (w - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (h - pad.t - pad.b);
  const idxF = series.findIndex((p) => p.forecast);
  const path = (pts, off = 0) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(i + off).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const actual = idxF > 0 ? series.slice(0, idxF) : series;
  const forecast = idxF > 0 ? series.slice(idxF - 1) : [];
  const peakI = series.reduce((a, p, i) => (p.forecast && p.value > (series[a]?.value ?? -1) ? i : a), idxF);
  const label = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const ticks = [0, Math.floor(series.length / 3), Math.floor((2 * series.length) / 3), series.length - 1];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label="Reserve utilization, actual and forecast">
      {[0.5, 0.75, 1].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke={v === headroom ? '#8f8f8f' : '#eee'} strokeDasharray={v === headroom ? '4 3' : undefined} />
          <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" fontSize="10" fill="#8f8f8f">
            {Math.round(v * 100)}%
          </text>
        </g>
      ))}
      <text x={pad.l + 4} y={y(headroom) - 4} textAnchor="start" fontSize="10" fill="#5c5c5c">
        Fatigue threshold {Math.round(headroom * 100)}%
      </text>
      <path d={path(actual)} fill="none" stroke="#000" strokeWidth="2" />
      {forecast.length > 1 && <path d={path(forecast, idxF - 1)} fill="none" stroke="#007bc2" strokeWidth="2.4" strokeDasharray="5 3" />}
      {peakI > 0 && (
        <g>
          <circle cx={x(peakI)} cy={y(series[peakI].value)} r="4.5" fill="#007bc2" />
          <text x={x(peakI)} y={y(series[peakI].value) - 8} textAnchor="middle" fontSize="11" fontWeight="800" fill="#c42a14">
            {Math.round(series[peakI].value * 100)}%
          </text>
        </g>
      )}
      {ticks.map((i) => (
        <text key={i} x={x(i)} y={h - 6} textAnchor={i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'} fontSize="10" fill="#8f8f8f">
          {label(series[i].date)}
        </text>
      ))}
      {idxF > 0 && (
        <text x={x(idxF) + 4} y={pad.t + 10} fontSize="10" fill="#c42a14" fontWeight="700">
          Forecast →
        </text>
      )}
    </svg>
  );
}
