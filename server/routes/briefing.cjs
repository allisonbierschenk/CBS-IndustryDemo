// Kyndryl home briefing + AI usage page data — live VizQL Data Service queries, run as the signed-in user, so
// row-level security on the published data sources applies (client name / service tower / service).
//   GET /api/briefing   KPIs (availability, capacity, mainframe, spend vs budget), the holiday capacity story and the
//                       AI spend alert — every number from Tableau, nothing hard-coded.
//   GET /api/ai-usage   MuleSoft-collected token snapshots: the latest daily snapshot per provider, the monthly history,
//                       provider and application breakdowns, and spend vs budget.
// The data's dates are shifted to today the same way the Tableau calcs do ([Adjusted Date] = [Date] + days since
// 2026-12-02), so "last month" / "next weeks" stay current however long the demo runs.

module.exports = function registerBriefing(app, { store, pulse, requireUser, activity }) {
  const cfg = store.content.briefing || {};
  const ANCHOR = Date.UTC(2026, 11, 2); // the data's "today"
  const shiftDays = () => Math.round((Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) - ANCHOR) / 86400000);
  const shift = (iso, days = shiftDays()) => {
    const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  // "Today" in data terms: the anchor date (rows are dated relative to it).
  const dataToday = '2026-12-02';
  const ym = (iso) => String(iso).slice(0, 7);
  const prevMonth = (m) => {
    const [y, mo] = m.split('-').map(Number);
    return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
  };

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

  const cache = new Map(); // userId:key -> { at, value }
  async function cached(user, key, ms, fn) {
    const k = `${user.id}:${key}`;
    const hit = cache.get(k);
    if (hit && Date.now() - hit.at < ms) return hit.value;
    const value = await fn();
    cache.set(k, { at: Date.now(), value });
    return value;
  }

  async function briefing(user, tenant) {
    const infra = cfg.infra;
    const headroom = cfg.headroom ?? 0.75;
    const provisioned = cfg.provisionedServers ?? 40;
    const [byMonth, byServiceMonth, hcc, mainframe] = await Promise.all([
      query(user, infra, [month(), fx('Availability', 'AVG', 'Availability'), fx('Capacity Utilization', 'AVG', 'Utilization'), fx('Spend', 'SUM', 'Spend'), fx('Budget', 'SUM', 'Budget'), fx('Incidents', 'SUM', 'Incidents')], [set('Record Type', ['Actual'])]),
      query(user, infra, [month(), { fieldCaption: 'Service' }, fx('Capacity Utilization', 'AVG', 'Utilization'), fx('Availability', 'AVG', 'Availability')], [set('Record Type', ['Actual'])]),
      query(user, infra, [day(), { fieldCaption: 'Record Type' }, fx('Capacity Utilization', 'MAX', 'Actual'), fx('Forecast Utilization', 'MAX', 'Forecast'), fx('Virtual Servers Required', 'MAX', 'Required'), fx('Virtual Servers Provisioned', 'MAX', 'Provisioned')], [set('Service', ['Hybrid Cloud Compute'])]).catch(() => []),
      query(user, infra, [month(), fx('MIPS Consumed', 'AVG', 'MIPS'), fx('MIPS Capacity', 'MAX', 'Capacity'), fx('Batch On-Time Rate', 'AVG', 'OnTime')], [set('Service', ['z/OS Mainframe Operations']), set('Record Type', ['Actual'])]).catch(() => [])
    ]);
    const months = byMonth.map((r) => ({ ...r, m: ym(r.Month) })).sort((a, b) => a.m.localeCompare(b.m));
    const current = ym(dataToday);
    const complete = months.filter((r) => r.m < current);
    const last = complete[complete.length - 1] || {};
    const prior = complete[complete.length - 2] || {};
    const ytd = months.filter((r) => r.m.startsWith(current.slice(0, 4)));
    const sum = (rows, k) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const trend = (k) => complete.slice(-12).map((r) => ({ month: r.m, value: r[k] }));

    // Busiest service last month (what capacity is closest to the headroom target).
    const lastServices = byServiceMonth.filter((r) => ym(r.Month) === last.m).sort((a, b) => b.Utilization - a.Utilization);
    const kpis = [
      {
        key: 'availability', label: 'Service availability', value: last.Availability, format: 'percent3', target: cfg.sla ?? 0.9995,
        status: last.Availability >= (cfg.sla ?? 0.9995) ? 'ok' : 'alert', statusLabel: last.Availability >= (cfg.sla ?? 0.9995) ? 'Above SLA' : 'Below SLA',
        sub: `${monthName(last.m)} · SLA 99.95% · ${Math.round(last.Incidents || 0)} incidents`, trend: trend('Availability'), to: '/dashboards'
      },
      {
        key: 'capacity', label: 'Infrastructure capacity', value: last.Utilization, format: 'percent1', target: headroom,
        status: (lastServices[0]?.Utilization ?? 0) > headroom ? 'watch' : 'ok', statusLabel: (lastServices[0]?.Utilization ?? 0) > headroom ? 'Peak ahead' : 'Headroom OK',
        sub: lastServices[0] ? `Average utilization · busiest: ${lastServices[0].Service} ${(lastServices[0].Utilization * 100).toFixed(0)}%` : 'Average utilization', trend: trend('Utilization'), to: '/dashboards'
      }
    ];
    const mf = mainframe.map((r) => ({ ...r, m: ym(r.Month) })).filter((r) => r.m < current).sort((a, b) => a.m.localeCompare(b.m));
    const mfLast = mf[mf.length - 1];
    if (mfLast) {
      kpis.push({
        key: 'mainframe', label: 'Mainframe processing', value: mfLast.MIPS, format: 'mips', target: mfLast.Capacity,
        status: mfLast.MIPS / mfLast.Capacity > 0.85 ? 'watch' : 'ok', statusLabel: `${Math.round((mfLast.MIPS / mfLast.Capacity) * 100)}% of capacity`,
        sub: `Avg daily MIPS of ${Number(mfLast.Capacity).toLocaleString()} · batch on time ${(mfLast.OnTime * 100).toFixed(1)}%`, trend: mf.slice(-12).map((r) => ({ month: r.m, value: r.MIPS })), to: '/dashboards?service=z%2FOS+Mainframe+Operations'
      });
    }
    const ytdSpend = sum(ytd, 'Spend');
    const ytdBudget = sum(ytd.filter((r) => r.m < current || true), 'Budget');
    kpis.push({
      key: 'spend', label: 'Spend vs budget', value: ytdBudget ? ytdSpend / ytdBudget : null, format: 'percent1', target: 1,
      status: ytdSpend / ytdBudget > 1.02 ? 'alert' : ytdSpend / ytdBudget > 1 ? 'watch' : 'ok', statusLabel: ytdSpend / ytdBudget > 1 ? 'Over budget' : 'On budget',
      sub: `Year to date · ${money(ytdSpend)} of ${money(ytdBudget)}`, trend: complete.slice(-12).map((r) => ({ month: r.m, value: r.Budget ? r.Spend / r.Budget : null })), to: '/dashboards'
    });

    // Holiday capacity story: forecast peak on Hybrid Cloud Compute.
    let capacity = null;
    if (hcc.length) {
      const days = hcc.map((r) => ({ d: String(r.Day).slice(0, 10), type: r['Record Type'], actual: r.Actual, forecast: r.Forecast, required: r.Required, provisioned: r.Provisioned }));
      const fc = days.filter((r) => r.type === 'Forecast' && r.forecast != null);
      const peak = fc.reduce((a, r) => (r.forecast > (a?.forecast ?? -1) ? r : a), null);
      const lastYear = days.filter((r) => r.type === 'Actual' && r.d >= '2025-11-01' && r.d <= '2026-01-15').reduce((a, r) => (r.actual > (a?.actual ?? -1) ? r : a), null);
      const recent = days.filter((r) => r.type === 'Actual').sort((a, b) => a.d.localeCompare(b.d)).slice(-7);
      const now = recent.length ? recent.reduce((a, r) => a + r.actual, 0) / recent.length : null;
      const prov = peak?.provisioned || provisioned;
      const need = peak ? Math.max(0, peak.required - prov) : 0;
      const peakWindow = fc.filter((r) => r.required > prov).map((r) => r.d).sort();
      capacity = {
        service: 'Hybrid Cloud Compute',
        provisioned: prov,
        required: peak?.required ?? prov,
        additional: need,
        peakDate: peak ? shift(peak.d) : null,
        peakUtilization: peak?.forecast ?? null,
        currentUtilization: now,
        headroom,
        lastYearPeak: lastYear ? { date: shift(lastYear.d), utilization: lastYear.actual } : null,
        window: peakWindow.length ? { from: shift(peakWindow[0]), to: shift(peakWindow[peakWindow.length - 1]) } : null,
        series: days
          .filter((r) => r.d >= '2026-10-01')
          .sort((a, b) => a.d.localeCompare(b.d))
          .map((r) => ({ date: shift(r.d), value: r.type === 'Forecast' ? r.forecast : r.actual, forecast: r.type === 'Forecast' }))
      };
    }

    // AI spend alert (only for clients with the AI usage page).
    let ai = null;
    if (store.entitlementsFor(tenant).has('aiUsage') && cfg.tokens) {
      const rows = await query(user, cfg.tokens, [month(), fx('Cost', 'SUM', 'Cost'), fx('AI Budget', 'SUM', 'Budget'), fx('Total Tokens', 'SUM', 'Tokens')]).catch(() => []);
      const m = rows.map((r) => ({ ...r, m: ym(r.Month) })).filter((r) => r.m < current).sort((a, b) => a.m.localeCompare(b.m));
      const l = m[m.length - 1];
      const p = m[m.length - 2];
      if (l) {
        const top = await query(user, cfg.tokens, [{ fieldCaption: 'Application' }, { fieldCaption: 'Model' }, fx('Cost', 'SUM', 'Cost')], [{ field: { fieldCaption: 'Date' }, filterType: 'QUANTITATIVE_DATE', quantitativeFilterType: 'RANGE', minDate: `${l.m}-01`, maxDate: lastDay(l.m) }]).catch(() => []);
        const prev = p ? await query(user, cfg.tokens, [{ fieldCaption: 'Application' }, { fieldCaption: 'Model' }, fx('Cost', 'SUM', 'Cost')], [{ field: { fieldCaption: 'Date' }, filterType: 'QUANTITATIVE_DATE', quantitativeFilterType: 'RANGE', minDate: `${p.m}-01`, maxDate: lastDay(p.m) }]).catch(() => []) : [];
        const prevBy = new Map(prev.map((r) => [`${r.Application}|${r.Model}`, r.Cost]));
        const drivers = top
          .map((r) => ({ application: r.Application, model: r.Model, cost: r.Cost, change: r.Cost - (prevBy.get(`${r.Application}|${r.Model}`) || 0) }))
          .sort((a, b) => b.change - a.change)
          .slice(0, 2);
        ai = {
          month: shiftMonth(l.m), cost: l.Cost, budget: l.Budget, ratio: l.Budget ? l.Cost / l.Budget : null, tokens: l.Tokens,
          priorCost: p?.Cost ?? null, change: p?.Cost ? l.Cost / p.Cost - 1 : null, drivers
        };
      }
    }

    return { asOf: shift(dataToday), lastMonth: shiftMonth(last.m), kpis: kpis.map((k) => ({ ...k, trend: k.trend.map((t) => ({ ...t, month: shiftMonth(t.month) })), sub: k.sub })), capacity, ai };
  }

  // Month labels follow the date shift (e.g. the data's Nov-2026 shows as last month however long the demo runs).
  const monthShift = () => {
    const now = new Date();
    return (now.getUTCFullYear() - 2026) * 12 + (now.getUTCMonth() - 11);
  };
  function shiftMonth(m) {
    if (!m) return m;
    const [y, mo] = m.split('-').map(Number);
    const d = new Date(Date.UTC(y, mo - 1 + monthShift(), 1));
    return d.toISOString().slice(0, 7);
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

  // ── AI usage & spend (MuleSoft snapshots → Tableau history) ───────────────
  app.get('/api/ai-usage', requireUser, async (req, res) => {
    if (!store.entitlementsFor(req.tenant).has('aiUsage')) return res.status(403).json({ error: 'AI usage & spend isn’t part of your subscription.' });
    try {
      const value = await cached(req.user, 'ai', 5 * 60 * 1000, async () => {
        const ds = cfg.tokens;
        const [snap, monthly, byApp] = await Promise.all([
          query(req.user, ds, [day(), { fieldCaption: 'Provider' }, { fieldCaption: 'Collected Via' }, fx('Total Tokens', 'SUM', 'Tokens'), fx('Requests', 'SUM', 'Requests'), fx('Cost', 'SUM', 'Cost')], [{ field: { fieldCaption: 'Date' }, filterType: 'QUANTITATIVE_DATE', quantitativeFilterType: 'RANGE', minDate: '2026-11-25', maxDate: '2026-12-01' }]),
          query(req.user, ds, [month(), { fieldCaption: 'Provider' }, fx('Cost', 'SUM', 'Cost'), fx('Total Tokens', 'SUM', 'Tokens'), fx('AI Budget', 'SUM', 'Budget')]),
          query(req.user, ds, [month(), { fieldCaption: 'Application' }, { fieldCaption: 'Business Unit' }, fx('Cost', 'SUM', 'Cost')])
        ]);
        const current = ym(dataToday);
        const daysSorted = [...new Set(snap.map((r) => String(r.Day).slice(0, 10)))].sort();
        const latestDay = daysSorted[daysSorted.length - 1];
        const snapshots = snap
          .filter((r) => String(r.Day).slice(0, 10) === latestDay)
          .map((r) => ({ provider: r.Provider, connector: r['Collected Via'], tokens: r.Tokens, requests: r.Requests, cost: r.Cost }))
          .sort((a, b) => b.cost - a.cost);
        const history = monthly.filter((r) => ym(r.Month) < current).map((r) => ({ month: shiftMonth(ym(r.Month)), provider: r.Provider, cost: r.Cost, tokens: r.Tokens, budget: r.Budget }));
        const apps = byApp.filter((r) => ym(r.Month) < current).map((r) => ({ month: shiftMonth(ym(r.Month)), application: r.Application, businessUnit: r['Business Unit'], cost: r.Cost }));
        return { snapshotDate: shift(latestDay), snapshotDays: daysSorted.map((d) => shift(d)), snapshots, history, apps };
      });
      activity?.record(req.user, req.tenant, 'report-view', { view: 'AI Usage & Spend' });
      res.json(value);
    } catch (e) {
      console.error('ai-usage error:', e.message);
      res.status(e.status === 403 ? 403 : 502).json({ error: e.message });
    }
  });
};
