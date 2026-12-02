// Generates the Apex "AI Usage & Spend" demo data (deterministic — same output every run).
//   data/apex_ai_token_usage.csv   one row per day × client × engagement × AI application × model: the daily usage
//                                  snapshot a MuleSoft connector collects from each provider's usage & billing API.
// The AI applications are the ones Apex built and runs inside each client engagement, so every row carries the same
// Client Name / Service Line / Engagement Type as the Value Intelligence data and the same row-level security applies.
//
// Story (as of 2026-12-02, the data's "today"; the Tableau calc [Adjusted Date] shifts it to the real today):
//   • Northstar  — Route Optimization Agent (Operational Transformation) spend keeps climbing while the engagement's
//                  value collapses: AI spend is 140%+ of budget in Nov. Cost per outcome is the conversation.
//   • Crestline  — Premium success: Engineering Copilot (Digital Transformation) is the biggest AI workload, but Apex
//                  moved routine traffic from Claude Opus 5.5 to Claude Haiku 5.5 in Aug 2026 → cost per 1M tokens
//                  down ~45% and spend under budget while tokens keep growing.
//   • Meridian   — ERP Document Extraction (ERP Implementation) is over its AI budget, mirroring the ERP overrun.
//   • Vantage    — Freight Forecasting Agent (Supply Chain Optimization) spikes with holiday freight volume in Nov;
//                  just over budget, everything else on plan.
//   • Helix      — Client since Jun 2026: AI usage ramping from zero, on budget.
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'data');
fs.mkdirSync(OUT, { recursive: true });

let seed = 20261203;
const rand = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const jitter = (amp) => (rand() * 2 - 1) * amp;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

const START = '2025-01-01';
const SCALE = 10; // u.mtok is in units of 10M tokens per day
const LAST_ACTUAL = '2026-12-01'; // yesterday, as of the demo build (data "today" = 2026-12-02)
const days = (a, b) => {
  const out = [];
  for (let d = new Date(`${a}T00:00:00Z`); d <= new Date(`${b}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(new Date(d));
  return out;
};
const iso = (d) => d.toISOString().slice(0, 10);
const daysInMonth = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
const monthIndex = (s) => { const [y, m] = s.slice(0, 7).split('-').map(Number); return y * 12 + m - 1; };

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

const CLIENTS = {
  'Northstar Enterprises': { tier: 'Standard', industry: 'Logistics & Distribution', start: '2025-01-01' },
  'Crestline Partners': { tier: 'Premium', industry: 'Technology', start: '2025-01-01' },
  'Meridian Solutions': { tier: 'Standard', industry: 'Healthcare', start: '2025-01-01' },
  'Vantage Group': { tier: 'Premium', industry: 'Logistics & Distribution', start: '2025-01-01' },
  'Helix Industries': { tier: 'Standard', industry: 'Energy', start: '2026-06-01' }
};

// mtok = daily tokens (millions) at go-live; growth = multiple reached by Nov 2026; outShare = output share of tokens;
// tokPerReq = avg tokens per request; hrsPerReq = analyst hours saved per request (the value side of the ledger);
// target = Nov-2026 AI spend ÷ the engagement's monthly AI budget (the budget is derived from it, so the story always holds);
// the budget is carried on that engagement's first row of each day so SUM([AI Budget]) is correct at any level.
// share(d) optionally splits one application's traffic across models over time (routing changes).
const USES = [
  // Northstar — cost climbing, value collapsing
  { client: 'Northstar Enterprises', line: 'Operations', eng: 'Operational Transformation', app: 'Route Optimization Agent', model: 'GPT-5.2', mtok: 1.4, growth: 3.6, ease: 1.6, outShare: 0.3, tokPerReq: 6500, hrsPerReq: [0.09, 0.03], target: 1.45, start: '2025-02-01' },
  { client: 'Northstar Enterprises', line: 'Operations', eng: 'Operational Transformation', app: 'Route Optimization Agent', model: 'Claude Sonnet 5.5', mtok: 0.5, growth: 3.0, ease: 1.6, outShare: 0.3, tokPerReq: 6500, hrsPerReq: [0.09, 0.03], start: '2025-06-01' },
  { client: 'Northstar Enterprises', line: 'Operations', eng: 'Process Optimization', app: 'Warehouse Exception Triage', model: 'GPT-5 mini', mtok: 2.2, growth: 1.5, outShare: 0.15, tokPerReq: 2400, hrsPerReq: [0.04, 0.035], target: 0.82, start: '2025-03-01' },
  { client: 'Northstar Enterprises', line: 'Technology', eng: 'Technology Modernization', app: 'Code Migration Assistant', model: 'Claude Sonnet 5.5', mtok: 0.6, growth: 1.8, outShare: 0.35, tokPerReq: 9000, hrsPerReq: [0.25, 0.27], target: 0.88, start: '2025-01-01' },
  // Crestline — biggest AI program, routing moved routine traffic to Haiku in Aug 2026
  { client: 'Crestline Partners', line: 'Technology', eng: 'Digital Transformation', app: 'Engineering Copilot', model: 'Claude Opus 5.5', mtok: 2.0, growth: 2.6, outShare: 0.25, tokPerReq: 8000, hrsPerReq: [0.3, 0.32], target: 0.84, start: '2025-01-01', share: (d) => (iso(d) >= '2026-08-01' ? 0.35 : iso(d) >= '2026-07-15' ? 0.7 : 1) },
  { client: 'Crestline Partners', line: 'Technology', eng: 'Digital Transformation', app: 'Engineering Copilot', model: 'Claude Haiku 5.5', mtok: 2.0, growth: 2.6, outShare: 0.25, tokPerReq: 8000, hrsPerReq: [0.3, 0.32], start: '2025-01-01', share: (d) => (iso(d) >= '2026-08-01' ? 0.65 : iso(d) >= '2026-07-15' ? 0.3 : 0) },
  { client: 'Crestline Partners', line: 'Technology', eng: 'Digital Transformation', app: 'Customer Support Assistant', model: 'Gemini 3 Flash', mtok: 3.0, growth: 2.2, outShare: 0.2, tokPerReq: 2600, hrsPerReq: [0.05, 0.06], start: '2025-04-01' },
  { client: 'Crestline Partners', line: 'Technology', eng: 'Agile Transformation', app: 'Sprint Planning Assistant', model: 'GPT-5 mini', mtok: 0.8, growth: 1.6, outShare: 0.3, tokPerReq: 3000, hrsPerReq: [0.08, 0.09], target: 0.78, start: '2025-02-01' },
  { client: 'Crestline Partners', line: 'People & Org', eng: 'Change Management', app: 'Adoption Pulse Survey Analyzer', model: 'Gemini 3 Flash', mtok: 0.4, growth: 1.3, outShare: 0.2, tokPerReq: 4000, hrsPerReq: [0.06, 0.06], target: 0.7, start: '2025-03-01' },
  { client: 'Crestline Partners', line: 'People & Org', eng: 'Talent & Workforce Strategy', app: 'Skills Inventory Agent', model: 'GPT-5.2', mtok: 0.25, growth: 1.4, outShare: 0.3, tokPerReq: 5000, hrsPerReq: [0.12, 0.12], target: 0.86, start: '2025-05-01' },
  // Meridian — ERP document extraction over budget
  { client: 'Meridian Solutions', line: 'Technology', eng: 'ERP Implementation', app: 'ERP Document Extraction', model: 'Gemini 3 Pro', mtok: 1.6, growth: 2.9, ease: 1.3, outShare: 0.12, tokPerReq: 11000, hrsPerReq: [0.2, 0.12], target: 1.32, start: '2025-02-01' },
  { client: 'Meridian Solutions', line: 'Technology', eng: 'ERP Implementation', app: 'ERP Data Mapping Agent', model: 'Claude Sonnet 5.5', mtok: 0.4, growth: 2.4, ease: 1.3, outShare: 0.35, tokPerReq: 7000, hrsPerReq: [0.2, 0.14], start: '2025-05-01' },
  { client: 'Meridian Solutions', line: 'Risk & Compliance', eng: 'Compliance & Risk', app: 'Policy Compliance Reviewer', model: 'Claude Haiku 5.5', mtok: 1.0, growth: 1.4, outShare: 0.15, tokPerReq: 5000, hrsPerReq: [0.15, 0.16], target: 0.83, start: '2025-01-01' },
  { client: 'Meridian Solutions', line: 'Operations', eng: 'Process Optimization', app: 'Claims Workflow Assistant', model: 'GPT-5 mini', mtok: 1.2, growth: 1.3, outShare: 0.2, tokPerReq: 2500, hrsPerReq: [0.05, 0.05], target: 0.9, start: '2025-04-01' },
  // Vantage — holiday freight spike on the forecasting agent
  { client: 'Vantage Group', line: 'Operations', eng: 'Supply Chain Optimization', app: 'Freight Forecasting Agent', model: 'Claude Sonnet 5.5', mtok: 1.2, growth: 2.0, holiday: 1.4, outShare: 0.25, tokPerReq: 7000, hrsPerReq: [0.18, 0.2], target: 1.12, start: '2025-01-01' },
  { client: 'Vantage Group', line: 'Operations', eng: 'Supply Chain Optimization', app: 'Carrier Invoice Auditor', model: 'Gemini 3 Flash', mtok: 1.8, growth: 1.6, holiday: 0.6, outShare: 0.1, tokPerReq: 4000, hrsPerReq: [0.07, 0.08], start: '2025-03-01' },
  { client: 'Vantage Group', line: 'Technology', eng: 'Digital Manufacturing', app: 'Predictive Maintenance Copilot', model: 'GPT-5.2', mtok: 0.6, growth: 1.8, outShare: 0.2, tokPerReq: 6000, hrsPerReq: [0.2, 0.22], target: 0.86, start: '2025-02-01' },
  { client: 'Vantage Group', line: 'Operations', eng: 'Operational Excellence', app: 'Shift Handover Summarizer', model: 'Claude Haiku 5.5', mtok: 0.8, growth: 1.4, outShare: 0.3, tokPerReq: 3000, hrsPerReq: [0.05, 0.05], target: 0.8, start: '2025-04-01' },
  { client: 'Vantage Group', line: 'People & Org', eng: 'Change Management', app: 'Training Content Studio', model: 'Gemini 3 Flash', mtok: 0.3, growth: 1.3, outShare: 0.45, tokPerReq: 5000, hrsPerReq: [0.1, 0.1], target: 0.75, start: '2025-05-01' },
  // Helix — new client, ramping
  { client: 'Helix Industries', line: 'Risk & Compliance', eng: 'ESG & Sustainability', app: 'ESG Disclosure Drafting Agent', model: 'Claude Sonnet 5.5', mtok: 0.3, growth: 3.0, outShare: 0.4, tokPerReq: 8000, hrsPerReq: [0.3, 0.3], target: 0.76, start: '2026-06-15', ramp: true },
  { client: 'Helix Industries', line: 'Operations', eng: 'Operational Excellence', app: 'Field Inspection Assistant', model: 'Gemini 3 Flash', mtok: 0.8, growth: 3.0, outShare: 0.2, tokPerReq: 3500, hrsPerReq: [0.08, 0.08], target: 0.84, start: '2026-07-01', ramp: true },
  { client: 'Helix Industries', line: 'Technology', eng: 'Technology Enablement', app: 'Grid Analytics Copilot', model: 'GPT-5 mini', mtok: 0.7, growth: 3.0, outShare: 0.25, tokPerReq: 3000, hrsPerReq: [0.06, 0.07], target: 0.7, start: '2026-08-01', ramp: true }
];

// Vantage freight peak: ramps through November (Black Friday → Cyber Monday shipping).
function freightLift(d) {
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  if (m === 10) return clamp((day - 1) / 27, 0, 1);
  if (m === 11) return day <= 20 ? 0.8 : 0.4;
  return 0;
}

const header = [
  'Snapshot ID', 'Date', 'Client Name', 'Subscription Tier', 'Industry Vertical', 'Service Line', 'Engagement Type', 'Application',
  'Provider', 'Model', 'Collected Via', 'Requests', 'Input Tokens', 'Output Tokens', 'Total Tokens', 'Cost', 'AI Budget', 'Hours Saved'
];
const rows = [];
let sid = 0;
const endIdx = monthIndex(LAST_ACTUAL);
for (const d of days(START, LAST_ACTUAL)) {
  const weekday = d.getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  for (const u of USES) {
    if (iso(d) < u.start || iso(d) < CLIENTS[u.client].start) continue;
    const m = MODELS[u.model];
    // progress 0 → 1 from go-live to the last actual month
    const startIdx = monthIndex(u.start);
    const prog = clamp((monthIndex(iso(d)) - startIdx + d.getUTCDate() / daysInMonth(d)) / Math.max(1, endIdx - startIdx + 1), 0, 1);
    let g = 1 + (u.growth - 1) * Math.pow(prog, u.ease || 1);
    if (u.ramp) g = 0.15 + (u.growth - 0.15) * Math.pow(prog, 0.8);
    const wk = weekend ? 0.45 : 1;
    const hol = 1 + (u.holiday || 0) * freightLift(d) * (d.getUTCFullYear() === 2026 ? 1.3 : 0.6);
    const share = u.share ? u.share(d) : 1;
    if (share <= 0) continue;
    const mtok = Math.max(0.02, SCALE * u.mtok * g * wk * hol * share * (1 + jitter(0.08)));
    const total = Math.round(mtok * 1e6);
    const out = Math.round(total * u.outShare);
    const inp = total - out;
    const cost = (inp / 1e6) * m.in + (out / 1e6) * m.out;
    const requests = Math.max(1, Math.round(total / u.tokPerReq));
    const hrs = 0.1 * requests * (u.hrsPerReq[0] + (u.hrsPerReq[1] - u.hrsPerReq[0]) * prog);
    sid += 1;
    rows.push({
      'Snapshot ID': `MS-${iso(d).replace(/-/g, '')}-${String(sid).padStart(6, '0')}`,
      Date: iso(d),
      'Client Name': u.client,
      'Subscription Tier': CLIENTS[u.client].tier,
      'Industry Vertical': CLIENTS[u.client].industry,
      'Service Line': u.line,
      'Engagement Type': u.eng,
      Application: u.app,
      Provider: m.provider,
      Model: u.model,
      'Collected Via': CONNECTOR[m.provider],
      Requests: requests,
      'Input Tokens': inp,
      'Output Tokens': out,
      'Total Tokens': total,
      Cost: round(cost),
      'AI Budget': '',
      'Hours Saved': round(hrs, 1)
    });
  }
}

// Budgets: monthly budget per engagement = Nov-2026 spend ÷ target (2026); 2025 budgets were 60% of that.
const novCost = {};
for (const r of rows) if (r.Date.startsWith('2026-11')) novCost[`${r['Client Name']}|${r['Engagement Type']}`] = (novCost[`${r['Client Name']}|${r['Engagement Type']}`] || 0) + r.Cost;
const monthlyBudget = {};
for (const u of USES) if (u.target) monthlyBudget[`${u.client}|${u.eng}`] = Math.round(novCost[`${u.client}|${u.eng}`] / u.target / 100) * 100;
const carried = new Set();
for (const r of rows) {
  const k = `${r['Client Name']}|${r['Engagement Type']}`;
  const dk = `${r.Date}|${k}`;
  if (carried.has(dk) || !monthlyBudget[k]) continue;
  carried.add(dk);
  const d = new Date(`${r.Date}T00:00:00Z`);
  r['AI Budget'] = round((monthlyBudget[k] * (d.getUTCFullYear() >= 2026 ? 1 : 0.6)) / daysInMonth(d), 2);
}

const csv = [header.join(','), ...rows.map((r) => header.map((h) => {
  const v = r[h] ?? '';
  return /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
}).join(','))].join('\n') + '\n';
fs.writeFileSync(path.join(OUT, 'apex_ai_token_usage.csv'), csv);

// ── Story check ─────────────────────────────────────────────────────────────
const sum = (rs, f) => rs.reduce((a, r) => a + (Number(r[f]) || 0), 0);
const money = (v) => `$${Math.round(v).toLocaleString()}`;
console.log(`AI token usage rows: ${rows.length}`);
for (const c of Object.keys(CLIENTS)) {
  const cr = rows.filter((r) => r['Client Name'] === c);
  const nov = cr.filter((r) => r.Date.startsWith('2026-11'));
  const oct = cr.filter((r) => r.Date.startsWith('2026-10'));
  const cpm = (rs) => sum(rs, 'Cost') / (sum(rs, 'Total Tokens') / 1e6);
  console.log(`\n${c}: Nov-2026 ${money(sum(nov, 'Cost'))} vs budget ${money(sum(nov, 'AI Budget'))} (${Math.round((sum(nov, 'Cost') / sum(nov, 'AI Budget')) * 100)}%) · MoM ${Math.round((sum(nov, 'Cost') / sum(oct, 'Cost') - 1) * 100)}% · ${(sum(nov, 'Total Tokens') / 1e6).toFixed(0)}M tokens · $${cpm(nov).toFixed(2)}/1M · ${Math.round(sum(nov, 'Hours Saved')).toLocaleString()} hrs saved`);
  const byEng = {};
  for (const r of nov) {
    const k = r['Engagement Type'];
    byEng[k] = byEng[k] || { cost: 0, budget: 0 };
    byEng[k].cost += r.Cost;
    byEng[k].budget += Number(r['AI Budget']) || 0;
  }
  for (const [k, v] of Object.entries(byEng)) console.log(`   ${k}: ${money(v.cost)} / ${money(v.budget)} (${Math.round((v.cost / v.budget) * 100)}%)`);
  if (c === 'Crestline Partners') {
    const cop = (ym) => cr.filter((r) => r.Application === 'Engineering Copilot' && r.Date.startsWith(ym));
    console.log(`   Engineering Copilot $/1M: Jun-2026 $${cpm(cop('2026-06')).toFixed(2)} → Nov-2026 $${cpm(cop('2026-11')).toFixed(2)}`);
  }
}
