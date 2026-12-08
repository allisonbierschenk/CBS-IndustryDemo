// ALPA home briefing + retirement page data — live VizQL Data Service queries, run as the signed-in member, so
// row-level security on the published data sources applies (client name = [Pilot Group]; service tower / service =
// [Contract Area] / [Provision] on contract operations).
//   GET /api/briefing   KPIs (contract compliance, schedule utilization, pay & credit, compensation vs contract), the
//                       holiday reserve staffing story and the retirement contribution shortfall — every number from
//                       Tableau, nothing hard-coded.
//   GET /api/ai-usage   Retirement contributions (MuleSoft payroll connector): monthly paid vs due, and the latest
//                       month's shortfall by fleet & seat and by contribution type. (Route name kept: it's the portal's
//                       internal id for the retirement page.)
// The data's dates are shifted by whole months the same way the Tableau calcs do ([Adjusted Date] = [Date] + months
// since 2026-12-01), so "last month" / "the next weeks" stay current however long the demo runs.

module.exports = function registerBriefing(app, { store, pulse, requireUser, activity }) {
  const cfg = store.content.briefing || {};
  const dataToday = '2026-12-01'; // the data's "today": actuals end here, the forecast runs on from it
  const monthShift = () => {
    const now = new Date();
    return (now.getUTCFullYear() - 2026) * 12 + (now.getUTCMonth() - 11);
  };
  /** A data date (YYYY-MM-DD) as the member sees it: the same day, monthShift() months on. */
  const shift = (iso) => {
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    const n = monthShift();
    const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); // clamp e.g. Jan 31 → Feb 28
    return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
  };
  function shiftMonth(m) {
    if (!m) return m;
    const [y, mo] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1 + monthShift(), 1)).toISOString().slice(0, 7);
  }
  const ym = (iso) => String(iso).slice(0, 7);

  async function query(user, dsName, fields, filters) {
    const luid = await pulse.resolveDatasource(user, dsName);
    const s = await pulse.restSession(user);
    const res = await fetch(`${process.env.TABLEAU_SERVER.replace(/\/+$/, '')}/api/v1/vizql-data-service/query-datasource`, {
      method: 'POST',
      headers: { 'X-Tableau-Auth': s.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ datasource: { datasourceLuid: luid }, query: { fields, ...(filters ? { filters } : {}) } })
    });
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error(/VIZQL_DATA_API_ACCESS/.test(text) ? 'Your Tableau account needs API Access on this data source.' : `Tableau returned HTTP ${res.status}: ${text.slice(0, 200)}`), { status: res.status });
    return JSON.parse(text).data || [];
  }
  const month = (f = 'Date') => ({ fieldCaption: f, function: 'TRUNC_MONTH', fieldAlias: 'Month' });
  const day = (f = 'Date') => ({ fieldCaption: f, function: 'TRUNC_DAY', fieldAlias: 'Day' });
  const fx = (c, fn, alias) => ({ fieldCaption: c, function: fn, fieldAlias: alias || c });
  const set = (c, values) => ({ field: { fieldCaption: c }, filterType: 'SET', values });
  const inMonth = (m) => ({ field: { fieldCaption: 'Date' }, filterType: 'QUANTITATIVE_DATE', quantitativeFilterType: 'RANGE', minDate: `${m}-01`, maxDate: lastDay(m) });

  const cache = new Map(); // userId:key -> { at, value }
  async function cached(user, key, ms, fn) {
    const k = `${user.id}:${key}`;
    const hit = cache.get(k);
    if (hit && Date.now() - hit.at < ms) return hit.value;
    const value = await fn();
    cache.set(k, { at: Date.now(), value });
    return value;
  }

  /** Retirement contributions: the last complete month paid vs due, and what's driving the shortfall. */
  async function retirement(user) {
    const ds = cfg.contributions;
    const current = ym(dataToday);
    const rows = await query(user, ds, [month(), fx('Contributions Paid', 'SUM', 'Paid'), fx('Contributions Due', 'SUM', 'Due')]);
    const m = rows.map((r) => ({ ...r, m: ym(r.Month) })).filter((r) => r.m < current).sort((a, b) => a.m.localeCompare(b.m));
    const l = m[m.length - 1];
    const p = m[m.length - 2];
    if (!l) return null;
    const bySeat = (mm) => query(user, ds, [{ fieldCaption: 'Fleet & Seat' }, { fieldCaption: 'Contribution Type' }, fx('Contributions Paid', 'SUM', 'Paid'), fx('Contributions Due', 'SUM', 'Due')], [inMonth(mm)]);
    const [now, prev, dc] = await Promise.all([
      bySeat(l.m),
      p ? bySeat(p.m) : [],
      query(user, ds, [fx('Contributions Paid', 'SUM', 'Paid'), fx('Eligible Earnings', 'SUM', 'Eligible')], [inMonth(l.m), set('Contribution Type', ['Employer DC Contribution'])])
    ]);
    const key = (r) => `${r['Fleet & Seat']}|${r['Contribution Type']}`;
    const prevShort = new Map(prev.map((r) => [key(r), r.Due - r.Paid]));
    const drivers = now
      .map((r) => ({ seat: r['Fleet & Seat'], type: r['Contribution Type'], shortfall: r.Due - r.Paid, change: r.Due - r.Paid - (prevShort.get(key(r)) || 0) }))
      .filter((r) => r.shortfall > 1)
      .sort((a, b) => b.change - a.change)
      .slice(0, 3);
    return {
      month: shiftMonth(l.m), paid: l.Paid, due: l.Due, shortfall: l.Due - l.Paid, ratio: l.Due ? l.Paid / l.Due : null,
      priorShortfall: p ? p.Due - p.Paid : null, dcRate: dc[0]?.Eligible ? dc[0].Paid / dc[0].Eligible : null, dcContract: cfg.dcRate ?? 0.16, drivers
    };
  }

  async function briefing(user, tenant) {
    const ops = cfg.operations;
    const threshold = cfg.fatigueThreshold ?? 0.75;
    const standard = cfg.complianceStandard ?? 0.9995;
    const assigned = cfg.reservesAssigned ?? 40;
    const actual = set('Record Type', ['Actual']);
    const [byMonth, byProvisionMonth, reserve, payCredit] = await Promise.all([
      query(user, ops, [month(), fx('Contract Compliance Rate', 'AVG', 'Compliance'), fx('Staffing Utilization', 'AVG', 'Utilization'), fx('Compensation Paid', 'SUM', 'Paid'), fx('Contract Compensation', 'SUM', 'Contract'), fx('Grievances Filed', 'SUM', 'Grievances')], [actual]),
      query(user, ops, [month(), { fieldCaption: 'Provision' }, fx('Staffing Utilization', 'AVG', 'Utilization')], [actual]),
      query(user, ops, [day(), { fieldCaption: 'Record Type' }, fx('Staffing Utilization', 'MAX', 'Actual'), fx('Forecast Staffing Utilization', 'MAX', 'Forecast'), fx('Reserve Pilots Needed', 'MAX', 'Needed'), fx('Reserve Pilots Assigned', 'MAX', 'Assigned')], [set('Provision', ['Reserve Coverage'])]).catch(() => []),
      query(user, ops, [month(), fx('Credit Hours Paid', 'AVG', 'Credit'), fx('Credit Hour Guarantee', 'MAX', 'Guarantee'), fx('Pay Accuracy Rate', 'AVG', 'Accuracy')], [set('Provision', ['Pay Processing']), actual]).catch(() => [])
    ]);
    const months = byMonth.map((r) => ({ ...r, m: ym(r.Month) })).sort((a, b) => a.m.localeCompare(b.m));
    const current = ym(dataToday);
    const complete = months.filter((r) => r.m < current);
    const last = complete[complete.length - 1] || {};
    const ytd = complete.filter((r) => r.m.startsWith(current.slice(0, 4)));
    const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const trend = (k) => complete.slice(-12).map((r) => ({ month: r.m, value: r[k] }));

    // Busiest provision last month (the one closest to the fatigue threshold).
    const lastProvisions = byProvisionMonth.filter((r) => ym(r.Month) === last.m && r.Utilization != null).sort((a, b) => b.Utilization - a.Utilization);
    const busiest = lastProvisions[0];
    const kpis = [
      {
        key: 'compliance', label: 'Contract compliance', value: last.Compliance, format: 'percent3', target: standard,
        status: last.Compliance >= standard ? 'ok' : 'alert', statusLabel: last.Compliance >= standard ? 'Above standard' : 'Below standard',
        sub: `${monthName(last.m)} · standard ${(standard * 100).toFixed(2)}% · ${Math.round(last.Grievances || 0)} grievances filed`, trend: trend('Compliance'), to: '/dashboards'
      },
      {
        key: 'schedule', label: 'Schedule utilization', value: last.Utilization, format: 'percent1', target: threshold,
        status: (busiest?.Utilization ?? 0) > threshold ? 'watch' : 'ok', statusLabel: (busiest?.Utilization ?? 0) > threshold ? 'Near fatigue threshold' : 'Under fatigue threshold',
        sub: busiest ? `Average across provisions · busiest: ${busiest.Provision} ${(busiest.Utilization * 100).toFixed(0)}%` : 'Average across provisions', trend: trend('Utilization'), to: '/dashboards'
      }
    ];
    const pc = payCredit.map((r) => ({ ...r, m: ym(r.Month) })).filter((r) => r.m < current).sort((a, b) => a.m.localeCompare(b.m));
    const pcLast = pc[pc.length - 1];
    if (pcLast) {
      const ofGuarantee = pcLast.Guarantee ? pcLast.Credit / pcLast.Guarantee : null;
      kpis.push({
        key: 'payCredit', label: 'Pay & credit', value: pcLast.Credit, format: 'credit', target: pcLast.Guarantee,
        status: pcLast.Accuracy < 0.99 ? 'watch' : 'ok', statusLabel: ofGuarantee != null ? `${Math.round(ofGuarantee * 100)}% of guarantee` : 'Pay & credit',
        sub: `Avg daily credit hours vs the ${Number(pcLast.Guarantee).toLocaleString()} guarantee · pay accuracy ${(pcLast.Accuracy * 100).toFixed(1)}%`, trend: pc.slice(-12).map((r) => ({ month: r.m, value: r.Credit })), to: '/dashboards?provision=Pay+Processing'
      });
    }
    const ytdPaid = sum(ytd, 'Paid');
    const ytdContract = sum(ytd, 'Contract');
    const ratio = ytdContract ? ytdPaid / ytdContract : null;
    kpis.push({
      key: 'compensation', label: 'Compensation vs contract', value: ratio, format: 'percent1', target: 1,
      status: ratio != null && ratio < 0.98 ? 'alert' : ratio != null && ratio < 0.995 ? 'watch' : 'ok', statusLabel: ratio != null && ratio < 0.995 ? 'Below contract' : 'In line with contract',
      sub: `Year to date · ${money(ytdPaid)} paid of ${money(ytdContract)} in the contract`, trend: complete.slice(-12).map((r) => ({ month: r.m, value: r.Contract ? r.Paid / r.Contract : null })), to: '/dashboards'
    });

    // Holiday reserve staffing story: the forecast peak on Reserve Coverage.
    let capacity = null;
    if (reserve.length) {
      const days = reserve.map((r) => ({ d: String(r.Day).slice(0, 10), type: r['Record Type'], actual: r.Actual, forecast: r.Forecast, needed: r.Needed, assigned: r.Assigned }));
      const fc = days.filter((r) => r.type === 'Forecast' && r.forecast != null);
      const peak = fc.reduce((a, r) => (r.forecast > (a?.forecast ?? -1) ? r : a), null);
      const lastYear = days.filter((r) => r.type === 'Actual' && r.d >= '2025-11-01' && r.d <= '2026-01-15').reduce((a, r) => (r.actual > (a?.actual ?? -1) ? r : a), null);
      const recent = days.filter((r) => r.type === 'Actual' && r.actual != null).sort((a, b) => a.d.localeCompare(b.d)).slice(-7);
      const now = recent.length ? recent.reduce((a, r) => a + r.actual, 0) / recent.length : null;
      const have = peak?.assigned || assigned;
      const need = peak ? Math.max(0, peak.needed - have) : 0;
      const peakWindow = fc.filter((r) => r.needed > have).map((r) => r.d).sort();
      capacity = {
        service: 'Reserve Coverage',
        provisioned: have,
        required: peak?.needed ?? have,
        additional: need,
        peakDate: peak ? shift(peak.d) : null,
        peakUtilization: peak?.forecast ?? null,
        currentUtilization: now,
        headroom: threshold,
        lastYearPeak: lastYear ? { date: shift(lastYear.d), utilization: lastYear.actual } : null,
        window: peakWindow.length ? { from: shift(peakWindow[0]), to: shift(peakWindow[peakWindow.length - 1]) } : null,
        series: days
          .filter((r) => r.d >= '2026-10-01')
          .sort((a, b) => a.d.localeCompare(b.d))
          .map((r) => ({ date: shift(r.d), value: r.type === 'Forecast' ? r.forecast : r.actual, forecast: r.type === 'Forecast' }))
          .filter((r) => r.value != null)
      };
    }

    // Retirement contribution shortfall (only for pilot groups with the retirement page).
    const ret = store.entitlementsFor(tenant).has('aiUsage') && cfg.contributions ? await retirement(user).catch((e) => (console.error('briefing retirement:', e.message), null)) : null;

    return { asOf: shift(dataToday), lastMonth: shiftMonth(last.m), kpis: kpis.map((k) => ({ ...k, trend: k.trend.map((t) => ({ ...t, month: shiftMonth(t.month) })) })), capacity, retirement: ret };
  }

  function monthName(m) {
    return m ? new Date(`${shiftMonth(m)}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }) : '';
  }
  function lastDay(m) {
    const [y, mo] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
  }
  function money(v) {
    return Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `$${Math.round(v / 1e3)}K` : `$${Math.round(v)}`;
  }

  app.get('/api/briefing', requireUser, async (req, res) => {
    try {
      const value = await cached(req.user, 'briefing', 5 * 60 * 1000, () => briefing(req.user, req.tenant));
      res.json(value);
    } catch (e) {
      console.error('briefing error:', e.message);
      res.status(e.status === 403 ? 403 : 502).json({ error: e.message });
    }
  });

  // ── Retirement contributions (MuleSoft payroll connector → Tableau history) ───────────────
  app.get('/api/ai-usage', requireUser, async (req, res) => {
    if (!store.entitlementsFor(req.tenant).has('aiUsage')) return res.status(403).json({ error: 'Retirement contributions aren’t part of your subscription.' });
    try {
      const value = await cached(req.user, 'retirement', 5 * 60 * 1000, async () => {
        const ds = cfg.contributions;
        const current = ym(dataToday);
        const [monthly, byType] = await Promise.all([
          query(req.user, ds, [month(), fx('Contributions Paid', 'SUM', 'Paid'), fx('Contributions Due', 'SUM', 'Due')]),
          query(req.user, ds, [month(), { fieldCaption: 'Contribution Type' }, fx('Contributions Paid', 'SUM', 'Paid'), fx('Contributions Due', 'SUM', 'Due')])
        ]);
        const history = monthly.filter((r) => ym(r.Month) < current).map((r) => ({ month: ym(r.Month), paid: r.Paid, due: r.Due })).sort((a, b) => a.month.localeCompare(b.month));
        const last = history[history.length - 1];
        const r = last ? await retirement(req.user) : null;
        const types = byType.filter((x) => last && ym(x.Month) === last.month).map((x) => ({ type: x['Contribution Type'], paid: x.Paid, due: x.Due, shortfall: x.Due - x.Paid })).sort((a, b) => b.shortfall - a.shortfall);
        return { history: history.map((h) => ({ ...h, month: shiftMonth(h.month) })), types, summary: r };
      });
      activity?.record(req.user, req.tenant, 'report-view', { view: 'Retirement Contributions' });
      res.json(value);
    } catch (e) {
      console.error('retirement error:', e.message);
      res.status(e.status === 403 ? 403 : 502).json({ error: e.message });
    }
  });
};
