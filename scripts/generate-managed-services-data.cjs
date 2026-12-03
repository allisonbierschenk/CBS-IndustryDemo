// Generates the Apex demo data (deterministic — same output every run).
//   data/apex_managed_infrastructure_operations.csv  daily facts per client × service (actuals + holiday forecast)
//   data/apex_managed_ai_token_usage.csv             daily AI token usage per provider × model × application, as
//                                               collected from each provider's API by MuleSoft connectors
// Story (as of 2026-12-02):
//   • Holiday capacity: the Hybrid Cloud Compute cluster that runs Crestline's digital commerce workloads has
//     40 virtual servers. Forecast holiday peak utilization is ~94% against a 75% headroom target → 50 servers
//     needed, i.e. 10 additional virtual servers before the peak (Dec 14–24). Last year's peak hit 89% with a
//     P1 incident on Cyber Monday.
//   • Availability is above SLA (99.95%) overall; mainframe batch on time; infrastructure spend ~on budget.
//   • AI token spend: November is ~24% over the AI budget, driven by Customer Service Copilot on Claude Sonnet
//     (holiday contact volume) and Developer Assistant on GPT-5.2.
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'data');
fs.mkdirSync(OUT, { recursive: true });

let seed = 20261202;
const rand = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const jitter = (amp) => (rand() * 2 - 1) * amp;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

const START = '2025-01-01';
const LAST_ACTUAL = '2026-12-01'; // yesterday, as of the demo build
const FORECAST_END = '2027-01-15';
const days = (a, b) => {
  const out = [];
  for (let d = new Date(`${a}T00:00:00Z`); d <= new Date(`${b}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(new Date(d));
  return out;
};
const iso = (d) => d.toISOString().slice(0, 10);
const dayOfYear = (d) => Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000);
const t = (d) => (d - new Date(`${START}T00:00:00Z`)) / (new Date(`${LAST_ACTUAL}T00:00:00Z`) - new Date(`${START}T00:00:00Z`)); // 0..1 over history

// Holiday demand curve: ramps from early Nov, peaks Black Friday → Cyber Monday and Dec 14–24, eases after Jan 2.
function holidayLift(d) {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const bf = { 2025: 28, 2026: 27 }[y]; // Black Friday (Nov)
  let lift = 0;
  if (m === 10) lift = clamp((day - 1) / 29, 0, 1) * 0.55; // November ramp
  if (m === 10 && bf && day >= bf - 1 && day <= bf + 4) lift = 0.85; // Black Friday → Cyber Monday
  if (m === 11) lift = day < 14 ? 0.7 : day <= 24 ? 1 : 0.6; // December, peak Dec 14–24
  if (m === 0 && day <= 2) lift = 0.45;
  if (m === 0 && day > 2) lift = clamp(0.45 - (day - 2) * 0.05, 0, 0.45);
  return lift;
}

const CLIENT = { client: 'Crestline Partners', tier: 'Premium', industry: 'Retail & Consumer', region: 'North America' };

// Service tower → service. dailyBudget in USD. Capacity: base utilization (2025 → 2026), holiday add-on.
const SERVICES = [
  { tower: 'Cloud & Infrastructure', service: 'Hybrid Cloud Compute', location: 'Dallas Data Center', dailyBudget: 21000, util: [0.55, 0.63], holiday: 0.31, servers: 40, availability: 0.99975, compute: true },
  { tower: 'Cloud & Infrastructure', service: 'Storage & Backup', location: 'Dallas Data Center', dailyBudget: 9000, util: [0.61, 0.69], holiday: 0.08, availability: 0.9999 },
  { tower: 'Mainframe', service: 'z/OS Mainframe Operations', location: 'Raleigh Data Center', dailyBudget: 26000, util: [0.68, 0.72], holiday: 0.17, availability: 0.99995, mainframe: true },
  { tower: 'Network & Security', service: 'Network & Edge', location: 'Multi-site', dailyBudget: 7000, util: [0.48, 0.54], holiday: 0.22, availability: 0.9996 },
  { tower: 'Network & Security', service: 'Security Operations', location: 'Multi-site', dailyBudget: 6500, util: [0.5, 0.52], holiday: 0.06, availability: 0.9999 },
  { tower: 'Applications & AI', service: 'Digital Commerce Platform', location: 'Hybrid Cloud', dailyBudget: 12000, util: [0.52, 0.6], holiday: 0.3, availability: 0.9997 },
  { tower: 'Applications & AI', service: 'AI Platform Services', location: 'Hybrid Cloud', dailyBudget: 5500, util: [0.35, 0.58], holiday: 0.12, availability: 0.9995 }
];

const HEADROOM = 0.75; // target max utilization (keeps 25% headroom)

const infraHeader = [
  'Record ID', 'Date', 'Record Type', 'Client Name', 'Subscription Tier', 'Industry Vertical', 'Region', 'Service Tower', 'Service', 'Location',
  'Availability', 'Availability Target', 'Downtime Minutes', 'Incidents', 'P1 Incidents',
  'Capacity Utilization', 'Forecast Utilization', 'Capacity Threshold', 'Virtual Servers Provisioned', 'Virtual Servers Required',
  'MIPS Consumed', 'MIPS Capacity', 'Batch Jobs', 'Batch Jobs On Time', 'Batch On-Time Rate',
  'Spend', 'Budget', 'Service Health', 'Service Health Target', 'Service Status', 'Benchmark Percentile', 'Benchmark Target'
];
const infra = [];
let rid = 0;

for (const d of days(START, FORECAST_END)) {
  const forecast = iso(d) > LAST_ACTUAL;
  const prog = clamp(t(d), 0, 1.05);
  const weekday = d.getUTCDay();
  const weekendDip = weekday === 0 || weekday === 6 ? -0.03 : 0;
  const lift = holidayLift(d);
  for (const s of SERVICES) {
    rid += 1;
    const base = s.util[0] + (s.util[1] - s.util[0]) * prog;
    // This year's holiday demand runs hotter than last year's (more online volume): +0.06 at the peak.
    const yearBoost = d >= new Date('2026-06-01T00:00:00Z') ? 1.15 : 1;
    let util = clamp(base + s.holiday * lift * yearBoost + weekendDip + jitter(0.025), 0.2, 0.99);
    const row = {
      'Record ID': `APX-${String(rid).padStart(6, '0')}`,
      Date: iso(d),
      'Record Type': forecast ? 'Forecast' : 'Actual',
      'Client Name': CLIENT.client,
      'Subscription Tier': CLIENT.tier,
      'Industry Vertical': CLIENT.industry,
      Region: CLIENT.region,
      'Service Tower': s.tower,
      Service: s.service,
      Location: s.location
    };
    const target = s.service === 'Network & Edge' ? 0.9995 : 0.9995;
    if (!forecast) {
      // Availability: high; occasional outages. Cyber Monday 2025 P1 on Hybrid Cloud Compute (capacity saturation).
      let downtime = rand() < 0.012 ? Math.round(5 + rand() * 25) : 0;
      let p1 = 0;
      if (s.compute && iso(d) === '2025-12-01') { downtime = 47; p1 = 1; }
      if (s.service === 'Digital Commerce Platform' && iso(d) === '2025-12-01') { downtime = 38; p1 = 1; }
      if (s.service === 'Network & Edge' && iso(d) >= '2026-10-12' && iso(d) <= '2026-10-14') downtime = 18;
      const availability = clamp(1 - downtime / 1440 - (1 - s.availability) * rand(), 0.95, 1);
      const incidents = (downtime > 0 ? 1 : 0) + (rand() < 0.12 + lift * 0.1 ? 1 : 0);
      const spend = s.dailyBudget * (0.95 + 0.06 * prog + lift * 0.08 + jitter(0.03));
      const health = clamp(92 - (util > HEADROOM ? (util - HEADROOM) * 120 : 0) - downtime * 0.6 + jitter(2.5), 40, 100);
      Object.assign(row, {
        Availability: round(availability, 6),
        'Availability Target': target,
        'Downtime Minutes': downtime,
        Incidents: incidents,
        'P1 Incidents': p1,
        'Capacity Utilization': round(util),
        'Forecast Utilization': '',
        'Capacity Threshold': HEADROOM,
        'Spend': Math.round(spend),
        Budget: s.dailyBudget,
        'Service Health': round(health, 1),
        'Service Health Target': 85,
        'Service Status': health >= 80 ? 'Healthy' : health >= 65 ? 'Watch' : 'At Risk',
        'Benchmark Percentile': round(clamp(0.58 + 0.16 * prog + (s.mainframe ? 0.1 : 0) - (util > HEADROOM ? 0.08 : 0) + jitter(0.03), 0.05, 0.97), 3),
        'Benchmark Target': 0.75
      });
    } else {
      Object.assign(row, {
        Availability: '', 'Availability Target': target, 'Downtime Minutes': '', Incidents: '', 'P1 Incidents': '',
        'Capacity Utilization': '', 'Forecast Utilization': round(util), 'Capacity Threshold': HEADROOM,
        Spend: '', Budget: s.dailyBudget, 'Service Health': '', 'Service Health Target': 85, 'Service Status': '', 'Benchmark Percentile': '', 'Benchmark Target': 0.75
      });
    }
    // Hybrid Cloud Compute: the holiday peak forecast is pinned so the story is exact — 94% at peak on 40 servers.
    if (s.compute) {
      let u = forecast ? row['Forecast Utilization'] : row['Capacity Utilization'];
      // This year Apex pre-scaled for Black Friday, so actuals stay under ~79%; the problem is the December peak ahead.
      if (!forecast && iso(d) >= '2026-06-01') u = Math.min(u, round(0.765 + jitter(0.02)));
      if (!forecast) row['Capacity Utilization'] = u;
      if (forecast && lift === 1) u = iso(d) === '2026-12-21' ? 0.9375 : round(0.918 + jitter(0.008)); // peak day: 94% → exactly 50 servers
      if (forecast) row['Forecast Utilization'] = u;
      row['Virtual Servers Provisioned'] = s.servers;
      // Servers needed to stay at or under the 75% headroom target at this day's demand.
      row['Virtual Servers Required'] = Math.max(s.servers, Math.ceil((s.servers * u) / HEADROOM - 1e-9));
    } else {
      row['Virtual Servers Provisioned'] = '';
      row['Virtual Servers Required'] = '';
    }
    if (s.mainframe) {
      const cap = 5200;
      const u = forecast ? row['Forecast Utilization'] : row['Capacity Utilization'];
      const jobs = Math.round(5400 + lift * 1400 + jitter(150));
      const onTimeRate = forecast ? null : clamp(0.982 + 0.011 * prog - lift * 0.004 + jitter(0.003), 0.95, 0.999);
      Object.assign(row, {
        'MIPS Consumed': forecast ? '' : Math.round(cap * u),
        'MIPS Capacity': cap,
        'Batch Jobs': forecast ? '' : jobs,
        'Batch Jobs On Time': forecast ? '' : Math.round(jobs * onTimeRate),
        'Batch On-Time Rate': forecast ? '' : round(onTimeRate)
      });
    } else {
      Object.assign(row, { 'MIPS Consumed': '', 'MIPS Capacity': '', 'Batch Jobs': '', 'Batch Jobs On Time': '', 'Batch On-Time Rate': '' });
    }
    infra.push(row);
  }
}

// ── AI token usage (MuleSoft-collected daily snapshots) ─────────────────────
// $ per 1M tokens (illustrative demo rates, not provider list prices).
const MODELS = {
  'GPT-5.2': { provider: 'OpenAI', in: 1.75, out: 14 },
  'GPT-5 mini': { provider: 'OpenAI', in: 0.25, out: 2 },
  'Claude Opus 5.5': { provider: 'Anthropic', in: 5, out: 25 },
  'Claude Sonnet 5.5': { provider: 'Anthropic', in: 3, out: 15 },
  'Claude Haiku 5.5': { provider: 'Anthropic', in: 1, out: 5 },
  'Gemini 3 Pro': { provider: 'Google', in: 2, out: 12 },
  'Gemini 3 Flash': { provider: 'Google', in: 0.5, out: 3 }
};
const CONNECTOR = { OpenAI: 'MuleSoft OpenAI Connector', Anthropic: 'MuleSoft Anthropic Connector', Google: 'MuleSoft Google Gemini Connector' };
// Daily tokens in millions at the start of 2025 → growth multiple by Nov 2026; holiday sensitivity.
const USES = [
  { app: 'Customer Service Copilot', bu: 'Customer Experience', model: 'Claude Sonnet 5.5', mtok: 9, growth: 3.2, holiday: 1.35, outShare: 0.28, start: '2025-03-01' },
  { app: 'Customer Service Copilot', bu: 'Customer Experience', model: 'GPT-5 mini', mtok: 6, growth: 1.6, holiday: 0.8, outShare: 0.3, start: '2025-03-01' },
  { app: 'Developer Assistant', bu: 'Engineering', model: 'GPT-5.2', mtok: 4, growth: 3.4, holiday: 0.05, outShare: 0.22, start: '2025-01-01' },
  { app: 'Developer Assistant', bu: 'Engineering', model: 'Claude Opus 5.5', mtok: 1.2, growth: 2.2, holiday: 0, outShare: 0.25, start: '2025-06-01' },
  { app: 'Document Intelligence', bu: 'Finance', model: 'Gemini 3 Pro', mtok: 3, growth: 1.5, holiday: 0.1, outShare: 0.12, start: '2025-01-01' },
  { app: 'Document Intelligence', bu: 'Finance', model: 'Gemini 3 Flash', mtok: 5, growth: 1.8, holiday: 0.1, outShare: 0.1, start: '2025-01-01' },
  { app: 'Marketing Content Studio', bu: 'Marketing', model: 'GPT-5.2', mtok: 1.5, growth: 1.7, holiday: 0.7, outShare: 0.45, start: '2025-02-01' },
  { app: 'Marketing Content Studio', bu: 'Marketing', model: 'Gemini 3 Flash', mtok: 2, growth: 1.4, holiday: 0.6, outShare: 0.45, start: '2025-02-01' },
  { app: 'AIOps Event Triage', bu: 'IT Operations', model: 'Claude Haiku 5.5', mtok: 7, growth: 1.9, holiday: 0.35, outShare: 0.15, start: '2025-04-01' },
  { app: 'AIOps Event Triage', bu: 'IT Operations', model: 'GPT-5 mini', mtok: 3, growth: 1.3, holiday: 0.3, outShare: 0.15, start: '2025-04-01' }
];
// Monthly AI budget by business unit (USD, ×10 below), spread evenly across the month's days.
const AI_BUDGET_2025 = { 'Customer Experience': 2600, Engineering: 3200, Finance: 900, Marketing: 1000, 'IT Operations': 700 };
const AI_BUDGET_2026 = { 'Customer Experience': 5200, Engineering: 2400, Finance: 700, Marketing: 900, 'IT Operations': 770 };

const tokenHeader = [
  'Snapshot ID', 'Date', 'Client Name', 'Subscription Tier', 'Provider', 'Model', 'Application', 'Business Unit', 'Collected Via',
  'Requests', 'Input Tokens', 'Output Tokens', 'Total Tokens', 'Cost', 'AI Budget'
];
const tokens = [];
let sid = 0;
const daysInMonth = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
for (const d of days(START, LAST_ACTUAL)) {
  const prog = clamp(t(d), 0, 1);
  const lift = holidayLift(d);
  const weekday = d.getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  // Budget is per business unit; carry it on that BU's first use row of the day only (SUM stays correct).
  const budgetDone = new Set();
  for (const u of USES) {
    if (iso(d) < u.start) continue;
    const m = MODELS[u.model];
    const g = 1 + (u.growth - 1) * Math.pow(prog, 1.4);
    const wk = weekend ? (u.bu === 'Engineering' ? 0.35 : 0.8) : 1;
    // 2026 holiday spike is the big one (Copilot rolled out to all contact centers in Oct 2026).
    const holidayBoost = iso(d) >= '2026-10-15' ? 1 + u.holiday * lift * 1.25 : 1 + u.holiday * lift * 0.5;
    const mtok = Math.max(0.5, 10 * u.mtok * g * wk * holidayBoost * (1 + jitter(0.08)));
    const total = Math.round(mtok * 1e6);
    const out = Math.round(total * u.outShare);
    const inp = total - out;
    const cost = (inp / 1e6) * m.in + (out / 1e6) * m.out;
    const budgets = d.getUTCFullYear() >= 2026 ? AI_BUDGET_2026 : AI_BUDGET_2025;
    let budget = '';
    if (!budgetDone.has(u.bu)) {
      budget = round((10 * budgets[u.bu]) / daysInMonth(d), 2); // monthly budget / days in month
      budgetDone.add(u.bu);
    }
    sid += 1;
    tokens.push({
      'Snapshot ID': `MS-${iso(d).replace(/-/g, '')}-${String(sid).padStart(6, '0')}`,
      Date: iso(d),
      'Client Name': CLIENT.client,
      'Subscription Tier': CLIENT.tier,
      Provider: m.provider,
      Model: u.model,
      Application: u.app,
      'Business Unit': u.bu,
      'Collected Via': CONNECTOR[m.provider],
      Requests: Math.round(total / (u.app === 'Developer Assistant' ? 5200 : u.app === 'Document Intelligence' ? 9000 : 2400)),
      'Input Tokens': inp,
      'Output Tokens': out,
      'Total Tokens': total,
      Cost: round(cost, 2),
      'AI Budget': budget
    });
  }
}

const csv = (header, rows) =>
  [header.join(','), ...rows.map((r) => header.map((h) => {
    const v = r[h] ?? '';
    return /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
  }).join(','))].join('\n') + '\n';

fs.writeFileSync(path.join(OUT, 'apex_managed_infrastructure_operations.csv'), csv(infraHeader, infra));
fs.writeFileSync(path.join(OUT, 'apex_managed_ai_token_usage.csv'), csv(tokenHeader, tokens));

// ── Story check ─────────────────────────────────────────────────────────────
const sum = (rows, f) => rows.reduce((a, r) => a + (Number(r[f]) || 0), 0);
const avg = (rows, f) => { const v = rows.filter((r) => r[f] !== ''); return v.length ? sum(v, f) / v.length : NaN; };
const actual = infra.filter((r) => r['Record Type'] === 'Actual');
const month = (rows, ym) => rows.filter((r) => r.Date.startsWith(ym));
const hcc = infra.filter((r) => r.Service === 'Hybrid Cloud Compute');
const peakF = hcc.filter((r) => r['Record Type'] === 'Forecast').reduce((a, r) => (r['Forecast Utilization'] > a['Forecast Utilization'] ? r : a));
console.log(`Infrastructure rows: ${infra.length} (${actual.length} actual)   Token rows: ${tokens.length}`);
console.log(`Availability Nov-2026: ${(avg(month(actual, '2026-11'), 'Availability') * 100).toFixed(3)}%   YTD 2026: ${(avg(month(actual, '2026'), 'Availability') * 100).toFixed(3)}%`);
console.log(`Hybrid Cloud Compute utilization Nov-2026 avg: ${(avg(month(hcc, '2026-11'), 'Capacity Utilization') * 100).toFixed(1)}%  ·  Dec-2025 peak: ${(Math.max(...month(hcc, '2025-12').map((r) => r['Capacity Utilization'])) * 100).toFixed(1)}%`);
console.log(`Forecast peak: ${peakF.Date} ${(peakF['Forecast Utilization'] * 100).toFixed(1)}% → ${peakF['Virtual Servers Required']} servers needed vs ${peakF['Virtual Servers Provisioned']} (+${peakF['Virtual Servers Required'] - peakF['Virtual Servers Provisioned']})`);
console.log(`Mainframe MIPS Nov-2026 avg: ${Math.round(avg(month(actual.filter((r) => r['MIPS Consumed'] !== ''), '2026-11'), 'MIPS Consumed'))} of 5200   batch on time: ${(avg(month(actual, '2026-11'), 'Batch On-Time Rate') * 100).toFixed(2)}%`);
const ytd = month(actual, '2026');
console.log(`Infra spend YTD 2026: $${(sum(ytd, 'Spend') / 1e6).toFixed(2)}M vs budget $${(sum(ytd, 'Budget') / 1e6).toFixed(2)}M (${((sum(ytd, 'Spend') / sum(ytd, 'Budget')) * 100).toFixed(1)}%)`);
for (const ym of ['2025-03', '2025-08', '2025-11', '2025-12', '2026-03', '2026-06', '2026-09', '2026-10', '2026-11']) {
  const r = month(tokens, ym);
  console.log(`AI ${ym}: ${(sum(r, 'Total Tokens') / 1e9).toFixed(2)}B tokens  $${Math.round(sum(r, 'Cost')).toLocaleString()} vs budget $${Math.round(sum(r, 'AI Budget')).toLocaleString()} (${((sum(r, 'Cost') / sum(r, 'AI Budget')) * 100).toFixed(0)}%)`);
}
const nov = month(tokens, '2026-11');
const byApp = {};
for (const r of nov) byApp[`${r.Application} · ${r.Model}`] = (byApp[`${r.Application} · ${r.Model}`] || 0) + r.Cost;
console.log('Nov-2026 cost by app·model:', Object.entries(byApp).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} $${Math.round(v)}`).join(' | '));
const byProv = {};
for (const r of nov) byProv[r.Provider] = (byProv[r.Provider] || 0) + r.Cost;
console.log('Nov-2026 cost by provider:', Object.entries(byProv).map(([k, v]) => `${k} $${Math.round(v)}`).join(' | '));
