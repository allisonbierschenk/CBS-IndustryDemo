// Generates the ALPA demo data (deterministic — same output every run). Synthetic: no real pilot or airline data.
//   data/alpa_contract_operations.csv       daily facts per pilot group × contract provision (actuals + holiday forecast)
//   data/alpa_retirement_contributions.csv  daily employer retirement contributions per fleet × seat × base × type,
//                                           as collected from the airline's payroll by a MuleSoft connector
//   data/alpa_pilot_roster.csv              one row per pilot (seniority list snapshot as of 2026-12-01)
// Story (as of 2026-12-02), for the Crestline Air pilot group (ALPA MEC):
//   • Holiday reserve staffing: 40 reserve pilots are assigned at the DFW base. Forecast holiday reserve utilization peaks
//     at 93.75% on Dec 21 against the contract's 75% fatigue threshold → 50 reserves needed, i.e. 10 more before the
//     peak (Dec 14–24). Last year's peak hit ~92% with a System Board case after Cyber Monday fatigue calls.
//   • Contract compliance is above the 99.95% standard; pay accuracy ~99%; compensation paid in line with the contract.
//   • Retirement: since the Oct 2026 holiday premium-pay program, the company has paid the 16% employer DC contribution on
//     base pay only, not on premium pay. November contributions are ~$0.4M short of what the contract requires, mostly
//     A321 pilots at DFW and LAX → the MEC's action is a grievance.
//   • Seniority: a wave of mandatory retirements (age 65) over the next five years, concentrated in B787 Captains at EWR
//     and ORD → upgrade and hiring opportunities further down the list.
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'data');
fs.mkdirSync(OUT, { recursive: true });

let seed = 20261202;
const rand = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const jitter = (amp) => (rand() * 2 - 1) * amp;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const START = '2025-01-01';
const LAST_ACTUAL = '2026-12-01';
const FORECAST_END = '2027-01-15';
const days = (a, b) => {
  const out = [];
  for (let d = new Date(`${a}T00:00:00Z`); d <= new Date(`${b}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(new Date(d));
  return out;
};
const iso = (d) => d.toISOString().slice(0, 10);
const t = (d) => (d - new Date(`${START}T00:00:00Z`)) / (new Date(`${LAST_ACTUAL}T00:00:00Z`) - new Date(`${START}T00:00:00Z`));
const daysInMonth = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();

// Holiday flying: ramps through November, Thanksgiving week, peak Dec 14–24, eases after Jan 2.
function holidayLift(d) {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  const tg = { 2025: 27, 2026: 26 }[y]; // Thanksgiving
  let lift = 0;
  if (m === 10) lift = clamp((day - 1) / 29, 0, 1) * 0.55;
  if (m === 10 && tg && day >= tg - 2 && day <= tg + 4) lift = 0.85;
  if (m === 11) lift = day < 14 ? 0.7 : day <= 24 ? 1 : 0.6;
  if (m === 0 && day <= 2) lift = 0.45;
  if (m === 0 && day > 2) lift = clamp(0.45 - (day - 2) * 0.05, 0, 0.45);
  return lift;
}

const GROUP = { group: 'Crestline Air', tier: 'Premium', type: 'Passenger airline', region: 'North America' };
const FATIGUE = 0.75; // contract fatigue threshold: reserve/staffing utilization above it means too many short-call assignments

// Contract area → provision. dailyComp = compensation paid under that provision (USD/day).
const PROVISIONS = [
  { area: 'Scheduling & Work Rules', provision: 'Reserve Coverage', base: 'DFW base', dailyComp: 120000, util: [0.55, 0.63], holiday: 0.31, reserves: 40, compliance: 0.99975, reserve: true },
  { area: 'Scheduling & Work Rules', provision: 'Vacation & Leave', base: 'System-wide', dailyComp: 150000, util: [0.61, 0.69], holiday: 0.08, compliance: 0.9999 },
  { area: 'Pay & Credit', provision: 'Pay Processing', base: 'System-wide', dailyComp: 210000, util: [0.68, 0.72], holiday: 0.17, compliance: 0.99995, pay: true },
  { area: 'Representation', provision: 'Grievance Handling', base: 'All bases', dailyComp: 5000, util: [0.48, 0.54], holiday: 0.22, compliance: 0.9996 },
  { area: 'Representation', provision: 'Professional Standards', base: 'All bases', dailyComp: 3000, util: [0.5, 0.52], holiday: 0.06, compliance: 0.9999 },
  { area: 'Compensation & Retirement', provision: 'Pay Scales', base: 'System-wide', dailyComp: 1600000, util: [0.52, 0.6], holiday: 0.3, compliance: 0.9997 },
  { area: 'Compensation & Retirement', provision: 'Retirement Plans', base: 'System-wide', dailyComp: 260000, util: [0.35, 0.58], holiday: 0.12, compliance: 0.9995 }
];

const opsHeader = [
  'Record ID', 'Date', 'Record Type', 'Pilot Group', 'Subscription Tier', 'Airline Type', 'Region', 'Contract Area', 'Provision', 'Base',
  'Contract Compliance Rate', 'Compliance Standard', 'Contract Violations', 'Grievances Filed', 'System Board Cases',
  'Staffing Utilization', 'Forecast Staffing Utilization', 'Fatigue Threshold', 'Reserve Pilots Assigned', 'Reserve Pilots Needed',
  'Credit Hours Paid', 'Credit Hour Guarantee', 'Pay Transactions', 'Pay Transactions Correct', 'Pay Accuracy Rate',
  'Compensation Paid', 'Contract Compensation', 'Contract Health Score', 'Contract Health Target', 'Contract Status',
  'Peer Contract Percentile', 'Peer Contract Target'
];
const ops = [];
let rid = 0;
for (const d of days(START, FORECAST_END)) {
  const forecast = iso(d) > LAST_ACTUAL;
  const prog = clamp(t(d), 0, 1.05);
  const wd = d.getUTCDay();
  const weekendDip = wd === 0 || wd === 6 ? -0.03 : 0;
  const lift = holidayLift(d);
  for (const p of PROVISIONS) {
    rid += 1;
    const base = p.util[0] + (p.util[1] - p.util[0]) * prog;
    const yearBoost = d >= new Date('2026-06-01T00:00:00Z') ? 1.15 : 1; // this year's holiday schedule is heavier
    const util = clamp(base + p.holiday * lift * yearBoost + weekendDip + jitter(0.025), 0.2, 0.99);
    const row = {
      'Record ID': `ALPA-${String(rid).padStart(6, '0')}`, Date: iso(d), 'Record Type': forecast ? 'Forecast' : 'Actual',
      'Pilot Group': GROUP.group, 'Subscription Tier': GROUP.tier, 'Airline Type': GROUP.type, Region: GROUP.region,
      'Contract Area': p.area, Provision: p.provision, Base: p.base
    };
    const standard = 0.9995;
    if (!forecast) {
      let violations = rand() < 0.012 ? Math.round(1 + rand() * 4) : 0;
      let board = 0;
      // Cyber Monday 2025: reserves exhausted → fatigue calls → System Board case on Reserve Coverage and Pay Scales.
      if (p.reserve && iso(d) === '2025-12-01') { violations = 9; board = 1; }
      if (p.provision === 'Pay Scales' && iso(d) === '2025-12-01') { violations = 6; board = 1; }
      if (p.provision === 'Grievance Handling' && iso(d) >= '2026-10-12' && iso(d) <= '2026-10-14') violations = 3;
      const compliance = clamp(1 - violations / 3000 - (1 - p.compliance) * rand(), 0.95, 1);
      const grievances = (violations > 0 ? 1 : 0) + (rand() < 0.12 + lift * 0.1 ? 1 : 0);
      const paid = p.dailyComp * (0.95 + 0.06 * prog + lift * 0.08 + jitter(0.03));
      const health = clamp(92 - (util > FATIGUE ? (util - FATIGUE) * 120 : 0) - violations * 3.6 + jitter(2.5), 40, 100);
      Object.assign(row, {
        'Contract Compliance Rate': round(compliance, 6), 'Compliance Standard': standard, 'Contract Violations': violations,
        'Grievances Filed': grievances, 'System Board Cases': board,
        'Staffing Utilization': round(util), 'Forecast Staffing Utilization': '', 'Fatigue Threshold': FATIGUE,
        'Compensation Paid': Math.round(paid), 'Contract Compensation': p.dailyComp,
        'Contract Health Score': round(health, 1), 'Contract Health Target': 85,
        'Contract Status': health >= 80 ? 'Healthy' : health >= 65 ? 'Watch' : 'At Risk',
        'Peer Contract Percentile': round(clamp(0.58 + 0.16 * prog + (p.pay ? 0.1 : 0) - (util > FATIGUE ? 0.08 : 0) + jitter(0.03), 0.05, 0.97), 3),
        'Peer Contract Target': 0.75
      });
    } else {
      Object.assign(row, {
        'Contract Compliance Rate': '', 'Compliance Standard': standard, 'Contract Violations': '', 'Grievances Filed': '', 'System Board Cases': '',
        'Staffing Utilization': '', 'Forecast Staffing Utilization': round(util), 'Fatigue Threshold': FATIGUE,
        'Compensation Paid': '', 'Contract Compensation': p.dailyComp, 'Contract Health Score': '', 'Contract Health Target': 85,
        'Contract Status': '', 'Peer Contract Percentile': '', 'Peer Contract Target': 0.75
      });
    }
    if (p.reserve) {
      let u = forecast ? row['Forecast Staffing Utilization'] : row['Staffing Utilization'];
      // The MEC won extra reserves for Thanksgiving this year, so actuals stay under ~79%; the problem is the December peak.
      if (!forecast && iso(d) >= '2026-06-01') u = Math.min(u, round(0.765 + jitter(0.02)));
      if (!forecast) row['Staffing Utilization'] = u;
      if (forecast && lift === 1) u = iso(d) === '2026-12-21' ? 0.9375 : round(0.918 + jitter(0.008)); // peak: exactly 50 reserves
      if (forecast) row['Forecast Staffing Utilization'] = u;
      row['Reserve Pilots Assigned'] = p.reserves;
      row['Reserve Pilots Needed'] = Math.max(p.reserves, Math.ceil((p.reserves * u) / FATIGUE - 1e-9));
    } else {
      row['Reserve Pilots Assigned'] = '';
      row['Reserve Pilots Needed'] = '';
    }
    if (p.pay) {
      const guarantee = 5200; // daily credit-hour guarantee across the group
      const u = forecast ? row['Forecast Staffing Utilization'] : row['Staffing Utilization'];
      const tx = Math.round(5400 + lift * 1400 + jitter(150));
      const acc = forecast ? null : clamp(0.982 + 0.011 * prog - lift * 0.004 + jitter(0.003), 0.95, 0.999);
      Object.assign(row, {
        'Credit Hours Paid': forecast ? '' : Math.round(guarantee * (0.98 + u * 0.12)),
        'Credit Hour Guarantee': guarantee,
        'Pay Transactions': forecast ? '' : tx,
        'Pay Transactions Correct': forecast ? '' : Math.round(tx * acc),
        'Pay Accuracy Rate': forecast ? '' : round(acc)
      });
    } else {
      Object.assign(row, { 'Credit Hours Paid': '', 'Credit Hour Guarantee': '', 'Pay Transactions': '', 'Pay Transactions Correct': '', 'Pay Accuracy Rate': '' });
    }
    ops.push(row);
  }
}

// ── Retirement contributions (MuleSoft payroll connector, daily) ─────────────
// Eligible earnings per pilot per day (USD) by fleet × seat; pilots by fleet × seat × base.
const FLEETS = {
  B787: { bases: ['ORD base', 'EWR base'], ca: 1450, fo: 980, pilots: { 'ORD base': [120, 130], 'EWR base': [110, 120] } },
  A350: { bases: ['EWR base'], ca: 1490, fo: 1010, pilots: { 'EWR base': [70, 80] } },
  A321: { bases: ['DFW base', 'LAX base'], ca: 1180, fo: 800, pilots: { 'DFW base': [330, 360], 'LAX base': [240, 260] } },
  E175: { bases: ['IAH base'], ca: 780, fo: 520, pilots: { 'IAH base': [150, 170] } }
};
// Contribution type: share of eligible earnings the contract requires (DC 16%); the others are funded as accrued.
const TYPES = [
  { type: 'Employer DC Contribution', rate: 0.16 },
  { type: 'Profit Sharing', rate: 0.025 },
  { type: 'Retiree Health Account', rate: 0.012 },
  { type: 'Long-Term Disability', rate: 0.008 }
];
const contribHeader = [
  'Snapshot ID', 'Date', 'Pilot Group', 'Subscription Tier', 'Fleet', 'Seat', 'Fleet & Seat', 'Base', 'Contribution Type', 'Collected Via',
  'Pilots Covered', 'Base Pay', 'Premium Pay', 'Eligible Earnings', 'Contributions Paid', 'Contributions Due'
];
const contrib = [];
let sid = 0;
for (const d of days(START, LAST_ACTUAL)) {
  const prog = clamp(t(d), 0, 1);
  const lift = holidayLift(d);
  const premiumProgram = iso(d) >= '2026-10-15'; // holiday premium-pay program (time-and-a-half on open time)
  for (const [fleet, f] of Object.entries(FLEETS)) {
    for (const baseName of f.bases) {
      for (const seat of ['Captain', 'First Officer']) {
        const pilots = Math.round(f.pilots[baseName][seat === 'Captain' ? 0 : 1] * (1 + 0.04 * prog));
        const perPilot = (seat === 'Captain' ? f.ca : f.fo) * (1 + 0.035 * prog); // pay raises over the contract term
        const basePay = pilots * perPilot * (1 + jitter(0.03));
        // Premium pay: open-time pickups; A321 at DFW/LAX flies most of the holiday open time.
        const heavy = fleet === 'A321' ? 1 : 0.35;
        const premium = basePay * (0.03 + (premiumProgram ? 0.22 : 0.06) * lift * heavy) * (1 + jitter(0.1));
        const eligible = basePay + premium;
        for (const ty of TYPES) {
          sid += 1;
          const due = eligible * ty.rate;
          // Since the premium-pay program started, the company has paid DC on base pay only — the shortfall.
          let paid = due * (1 + jitter(0.002));
          if (ty.type === 'Employer DC Contribution' && premiumProgram) paid = basePay * ty.rate + premium * ty.rate * 0.05;
          contrib.push({
            'Snapshot ID': `MS-${iso(d).replace(/-/g, '')}-${String(sid).padStart(6, '0')}`, Date: iso(d),
            'Pilot Group': GROUP.group, 'Subscription Tier': GROUP.tier, Fleet: fleet, Seat: seat, 'Fleet & Seat': `${fleet} ${seat}`,
            Base: baseName, 'Contribution Type': ty.type, 'Collected Via': 'MuleSoft Payroll Connector',
            'Pilots Covered': pilots, 'Base Pay': round(basePay, 2), 'Premium Pay': round(premium, 2), 'Eligible Earnings': round(eligible, 2),
            'Contributions Paid': round(paid, 2), 'Contributions Due': round(due, 2)
          });
        }
      }
    }
  }
}

// ── Pilot roster / seniority list (snapshot 2026-12-01) ─────────────────────
const SNAP = new Date('2026-12-01T00:00:00Z');
// Hourly rates at longevity year 12 (illustrative, not a real contract); FO scale ramps from 45% to 68% of Captain.
const CA_RATE = { B787: 412, A350: 425, A321: 345, E175: 228 };
const foRate = (fleet, yos) => CA_RATE[fleet] * clamp(0.45 + 0.02 * yos, 0.45, 0.68);
const caRate = (fleet, yos) => CA_RATE[fleet] * clamp(0.92 + 0.008 * yos, 0.92, 1);
const rosterHeader = [
  'Pilot ID', 'Pilot Group', 'Subscription Tier', 'Seniority Number', 'Base', 'Fleet', 'Seat', 'Fleet & Seat', 'Status',
  'Hire Date', 'Date of Birth', 'Age', 'Years of Service', 'Mandatory Retirement Date', 'Years to Retirement', 'Retirement Year',
  'Longevity Year', 'Hourly Rate', 'Monthly Guarantee Hours', 'Projected Annual Pay', 'Snapshot Date'
];
// Seats ordered by seniority preference (most senior bid first).
const SEATS = [
  ['B787', 'Captain', ['ORD base', 'EWR base'], 260], ['A350', 'Captain', ['EWR base'], 80], ['A321', 'Captain', ['DFW base', 'LAX base'], 700],
  ['B787', 'First Officer', ['ORD base', 'EWR base'], 300], ['A350', 'First Officer', ['EWR base'], 90], ['E175', 'Captain', ['IAH base'], 170],
  ['A321', 'First Officer', ['DFW base', 'LAX base'], 800], ['E175', 'First Officer', ['IAH base'], 190]
];
const totalPilots = SEATS.reduce((a, s) => a + s[3], 0);
// Seniority: hire dates from 1996 to 2026; more senior = hired earlier. Senior widebody captains skew older (retirement wave).
const roster = [];
for (let n = 1; n <= totalPilots; n++) {
  const frac = (n - 1) / (totalPilots - 1);
  const hire = new Date(Date.UTC(1996, 0, 1) + Math.pow(frac, 0.8) * (Date.UTC(2026, 8, 1) - Date.UTC(1996, 0, 1)) + jitter(20) * 86400000);
  // Everyone on the list is under 65 (mandatory retirement); the most senior are 1–3 years from it.
  const yosAtSnap = (SNAP - hire) / (365.25 * 86400000);
  const ageAtHire = Math.min(23 + rand() * 12 + (frac < 0.12 ? 3 : 0), 64.6 - yosAtSnap - rand() * 2.5);
  const dob = new Date(hire.getTime() - ageAtHire * 365.25 * 86400000);
  roster.push({ n, hire, dob });
}
// Assign seats by seniority order: walk the list, each pilot takes the first preferred seat with room (with some
// lifestyle choices: a few senior pilots stay on the A321 or as widebody FOs).
const room = SEATS.map((s) => s[3]);
for (const p of roster) {
  let i = room.findIndex((r) => r > 0);
  if (rand() < 0.18) { const j = room.findIndex((r, k) => r > 0 && k > i); if (j >= 0) i = j; }
  room[i] -= 1;
  const [fleet, seat, bases] = SEATS[i];
  p.fleet = fleet; p.seat = seat; p.base = pick(bases);
}
const rosterRows = roster.map((p) => {
  const age = (SNAP - p.dob) / (365.25 * 86400000);
  const yos = (SNAP - p.hire) / (365.25 * 86400000);
  const retire = new Date(Date.UTC(p.dob.getUTCFullYear() + 65, p.dob.getUTCMonth(), p.dob.getUTCDate()));
  const longevity = clamp(Math.floor(yos) + 1, 1, 12);
  const rate = p.seat === 'Captain' ? caRate(p.fleet, longevity) : foRate(p.fleet, longevity);
  const status = yos < 1 ? 'Probation' : rand() < 0.03 ? 'Leave of Absence' : 'Active';
  return {
    'Pilot ID': `CRA-${String(10000 + p.n)}`, 'Pilot Group': GROUP.group, 'Subscription Tier': GROUP.tier, 'Seniority Number': p.n,
    Base: p.base, Fleet: p.fleet, Seat: p.seat, 'Fleet & Seat': `${p.fleet} ${p.seat}`, Status: status,
    'Hire Date': iso(p.hire), 'Date of Birth': iso(p.dob), Age: round(age, 1), 'Years of Service': round(yos, 1),
    'Mandatory Retirement Date': iso(retire), 'Years to Retirement': round((retire - SNAP) / (365.25 * 86400000), 1), 'Retirement Year': retire.getUTCFullYear(),
    'Longevity Year': longevity, 'Hourly Rate': round(rate, 2), 'Monthly Guarantee Hours': 75, 'Projected Annual Pay': Math.round(rate * 75 * 12 * 1.12),
    'Snapshot Date': iso(SNAP)
  };
});

const csv = (header, rows) =>
  [header.join(','), ...rows.map((r) => header.map((h) => {
    const v = r[h] ?? '';
    return /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v;
  }).join(','))].join('\n') + '\n';
fs.writeFileSync(path.join(OUT, 'alpa_contract_operations.csv'), csv(opsHeader, ops));
fs.writeFileSync(path.join(OUT, 'alpa_retirement_contributions.csv'), csv(contribHeader, contrib));
fs.writeFileSync(path.join(OUT, 'alpa_pilot_roster.csv'), csv(rosterHeader, rosterRows));

// ── Story check ─────────────────────────────────────────────────────────────
const sum = (rows, f) => rows.reduce((a, r) => a + (Number(r[f]) || 0), 0);
const avg = (rows, f) => { const v = rows.filter((r) => r[f] !== ''); return v.length ? sum(v, f) / v.length : NaN; };
const month = (rows, ym) => rows.filter((r) => r.Date.startsWith(ym));
const actual = ops.filter((r) => r['Record Type'] === 'Actual');
const rc = ops.filter((r) => r.Provision === 'Reserve Coverage');
const peak = rc.filter((r) => r['Record Type'] === 'Forecast').reduce((a, r) => (r['Forecast Staffing Utilization'] > a['Forecast Staffing Utilization'] ? r : a));
console.log(`Ops rows ${ops.length} (${actual.length} actual) · contribution rows ${contrib.length} · pilots ${rosterRows.length}`);
console.log(`Compliance Nov-2026 ${(avg(month(actual, '2026-11'), 'Contract Compliance Rate') * 100).toFixed(3)}% · grievances Nov ${sum(month(actual, '2026-11'), 'Grievances Filed')}`);
console.log(`Reserve utilization Nov-2026 avg ${(avg(month(rc, '2026-11'), 'Staffing Utilization') * 100).toFixed(1)}% · Dec-2025 peak ${(Math.max(...month(rc, '2025-12').map((r) => r['Staffing Utilization'])) * 100).toFixed(1)}%`);
console.log(`Forecast peak ${peak.Date} ${(peak['Forecast Staffing Utilization'] * 100).toFixed(2)}% → ${peak['Reserve Pilots Needed']} reserves needed vs ${peak['Reserve Pilots Assigned']} (+${peak['Reserve Pilots Needed'] - peak['Reserve Pilots Assigned']})`);
const payNov = month(actual.filter((r) => r['Credit Hours Paid'] !== ''), '2026-11');
console.log(`Credit hours Nov-2026 avg ${Math.round(avg(payNov, 'Credit Hours Paid'))}/day vs 5,200 guarantee · pay accuracy ${(avg(payNov, 'Pay Accuracy Rate') * 100).toFixed(2)}%`);
const ytd = month(actual, '2026');
console.log(`Compensation YTD 2026 $${(sum(ytd, 'Compensation Paid') / 1e6).toFixed(1)}M vs contract $${(sum(ytd, 'Contract Compensation') / 1e6).toFixed(1)}M (${((sum(ytd, 'Compensation Paid') / sum(ytd, 'Contract Compensation')) * 100).toFixed(1)}%)`);
for (const ym of ['2026-08', '2026-09', '2026-10', '2026-11']) {
  const r = month(contrib, ym);
  const dc = r.filter((x) => x['Contribution Type'] === 'Employer DC Contribution');
  console.log(`Retirement ${ym}: paid $${(sum(r, 'Contributions Paid') / 1e6).toFixed(2)}M vs due $${(sum(r, 'Contributions Due') / 1e6).toFixed(2)}M (${((sum(r, 'Contributions Paid') / sum(r, 'Contributions Due')) * 100).toFixed(1)}%) · DC shortfall $${Math.round((sum(dc, 'Contributions Due') - sum(dc, 'Contributions Paid')) / 1000)}K`);
}
const nov = month(contrib, '2026-11').filter((x) => x['Contribution Type'] === 'Employer DC Contribution');
const gap = {};
for (const r of nov) gap[`${r['Fleet & Seat']} · ${r.Base}`] = (gap[`${r['Fleet & Seat']} · ${r.Base}`] || 0) + r['Contributions Due'] - r['Contributions Paid'];
console.log('Nov-2026 DC shortfall:', Object.entries(gap).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} $${Math.round(v / 1000)}K`).join(' | '));
const r5 = rosterRows.filter((r) => r['Years to Retirement'] >= 0 && r['Years to Retirement'] < 5);
const bySeat = {};
for (const r of r5) bySeat[`${r['Fleet & Seat']}`] = (bySeat[r['Fleet & Seat']] || 0) + 1;
console.log(`Mandatory retirements next 5 years: ${r5.length} ·`, Object.entries(bySeat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' | '));
console.log(`Seats:`, Object.entries(rosterRows.reduce((a, r) => ((a[r['Fleet & Seat']] = (a[r['Fleet & Seat']] || 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(' | '));
