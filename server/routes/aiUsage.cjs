// AI Usage & Spend — GET /api/ai-usage
// The AI applications Apex runs inside each client engagement report their token usage to each provider (OpenAI,
// Anthropic, Google). MuleSoft connectors collect one snapshot per day × engagement × application × model into the
// published data source "Apex - AI Usage & Spend". This endpoint queries it with VizQL Data Service AS THE USER, so the
// data source's row-level security (client name + service line / engagement type) decides what comes back — the
// portal never filters rows itself.
// Dates are returned shifted the same way the Tableau calc does ([Adjusted Date] = [Date] + days since the anchor),
// so "last month" stays current however long the demo runs.

module.exports = function registerAiUsage(app, { store, pulse, requireUser, activity }) {
  const cfg = store.content.aiUsage || {};
  const ANCHOR = cfg.anchor || '2026-12-02';
  const dataMonth = ANCHOR.slice(0, 7); // the data's current (incomplete) month
  const shiftDays = () => {
    const now = new Date();
    return Math.round((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - Date.parse(`${ANCHOR}T00:00:00Z`)) / 86400000);
  };
  const shiftIso = (iso) => {
    const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + shiftDays());
    return d.toISOString().slice(0, 10);
  };
  // Monthly buckets keep the data's calendar month and relabel it to the shifted month (whole months only).
  const shiftMonth = (m) => {
    const [y, mo] = m.split('-').map(Number);
    const now = new Date();
    const delta = now.getUTCFullYear() * 12 + now.getUTCMonth() - (Number(ANCHOR.slice(0, 4)) * 12 + Number(ANCHOR.slice(5, 7)) - 1);
    const t = y * 12 + (mo - 1) + delta;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  };

  async function query(user, fields, filters) {
    const luid = await pulse.resolveDatasource(user, cfg.datasource);
    const s = await pulse.restSession(user);
    const res = await fetch(`${process.env.TABLEAU_SERVER.replace(/\/+$/, '')}/api/v1/vizql-data-service/query-datasource`, {
      method: 'POST',
      headers: { 'X-Tableau-Auth': s.token, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ datasource: { datasourceLuid: luid }, query: { fields, ...(filters ? { filters } : {}) } })
    });
    const text = await res.text();
    if (!res.ok) {
      throw Object.assign(new Error(/VIZQL_DATA_API_ACCESS/.test(text) ? 'Your Tableau account needs API Access on the AI usage data source.' : `Tableau returned HTTP ${res.status}: ${text.slice(0, 200)}`), { status: res.status });
    }
    return JSON.parse(text).data || [];
  }
  const month = { fieldCaption: 'Date', function: 'TRUNC_MONTH', fieldAlias: 'Month' };
  const sum = (c, alias) => ({ fieldCaption: c, function: 'SUM', fieldAlias: alias || c });
  const ym = (v) => String(v).slice(0, 7);

  const cache = new Map(); // user id -> { at, value }
  const TTL = 10 * 60 * 1000;

  app.get('/api/ai-usage', requireUser, async (req, res) => {
    if (!cfg.datasource) return res.json({ configured: false });
    const hit = cache.get(req.user.id);
    if (hit && Date.now() - hit.at < TTL) return res.json(hit.value);
    try {
      const [byProvider, byEngagement, byApp, lastDay] = await Promise.all([
        query(req.user, [month, { fieldCaption: 'Provider' }, sum('Cost'), sum('Total Tokens', 'Tokens'), sum('Hours Saved', 'Hours')]),
        query(req.user, [month, { fieldCaption: 'Engagement Type', fieldAlias: 'Engagement' }, { fieldCaption: 'Service Line', fieldAlias: 'Line' }, sum('Cost'), sum('AI Budget', 'Budget'), sum('Hours Saved', 'Hours')]),
        query(req.user, [month, { fieldCaption: 'Application' }, { fieldCaption: 'Engagement Type', fieldAlias: 'Engagement' }, { fieldCaption: 'Model' }, { fieldCaption: 'Provider' }, sum('Cost'), sum('Total Tokens', 'Tokens')]),
        query(req.user, [{ fieldCaption: 'Date', function: 'TRUNC_DAY', fieldAlias: 'Day' }, { fieldCaption: 'Provider' }, { fieldCaption: 'Collected Via', fieldAlias: 'Connector' }, sum('Cost'), sum('Total Tokens', 'Tokens'), sum('Requests')], [
          { field: { fieldCaption: 'Date' }, filterType: 'QUANTITATIVE_DATE', quantitativeFilterType: 'MIN', minDate: new Date(Date.parse(`${ANCHOR}T00:00:00Z`) - 86400000).toISOString().slice(0, 10) }
        ])
      ]);
      // Only complete months (the anchor month has one day of data).
      const complete = (r) => ym(r.Month) < dataMonth;
      const value = {
        configured: true,
        datasource: cfg.datasource,
        snapshotDate: shiftIso(lastDay[0]?.Day || ANCHOR),
        snapshots: lastDay.map((r) => ({ provider: r.Provider, connector: r.Connector, cost: r.Cost, tokens: r.Tokens, requests: r.Requests })),
        history: byProvider.filter(complete).map((r) => ({ month: shiftMonth(ym(r.Month)), provider: r.Provider, cost: r.Cost, tokens: r.Tokens, hours: r.Hours })),
        engagements: byEngagement.filter(complete).map((r) => ({ month: shiftMonth(ym(r.Month)), engagement: r.Engagement, serviceLine: r.Line, cost: r.Cost, budget: r.Budget, hours: r.Hours })),
        apps: byApp.filter(complete).map((r) => ({ month: shiftMonth(ym(r.Month)), application: r.Application, engagement: r.Engagement, model: r.Model, provider: r.Provider, cost: r.Cost, tokens: r.Tokens }))
      };
      cache.set(req.user.id, { at: Date.now(), value });
      activity.record(req.user, req.tenant, 'report-view', { view: 'AI Usage & Spend' });
      res.json(value);
    } catch (e) {
      console.error('ai-usage error:', e.message);
      res.status(e.status && e.status < 500 ? e.status : 502).json({ error: e.message });
    }
  });
};
