// Portal capabilities layered on the existing dashboards and data:
//  • Needs-attention panel (Pulse Insight Brief over the user's followed metrics)
//  • Report library + Tableau favorites
//  • Email subscriptions (REST) and Pulse metric follows
//  • Signed share links (with filters) for deep links / QR codes
//  • Build-your-own report (embedded web authoring on a published data source)
//  • Refreshable, RLS-scoped CSV data feeds (VizQL Data Service as the user)
//  • Portal activity log
// Every Tableau call runs in the signed-in user's own Tableau session, so Tableau permissions and
// row-level security still apply; the portal adds its own entitlement checks on top.
const crypto = require('crypto');

module.exports = function registerFeatures(app, { store, pulse, activity, requireUser, env, mintEmbedToken, mintFor, sessionSecret, slack, slackLib, teams, slackChannelRefusal, slackTarget, slackSend }) {
  const cfg = store.content;
  const ent = (tenant) => store.entitlementsFor(tenant);
  const fail = (res, e, status = 502) => {
    console.error('feature error:', e.message);
    res.status(e.status === 403 ? 403 : status).json({ error: e.message });
  };

  // ── Signing helper (share links, feed tokens) ─────────────────────────────
  const sign = (payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${crypto.createHmac('sha256', sessionSecret).update(body).digest('base64url')}`;
  };
  const verify = (token) => {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const expected = crypto.createHmac('sha256', sessionSecret).update(body).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
      const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return p.exp && p.exp > Date.now() ? p : null;
    } catch {
      return null;
    }
  };

  // ── Activity log (#10) ────────────────────────────────────────────────────
  const CLIENT_EVENTS = new Set(['export', 'share', 'filter', 'custom-view', 'assistant', 'dashboard-view', 'selection-action']);
  app.post('/api/activity', requireUser, (req, res) => {
    const type = String(req.body?.type || '');
    if (!CLIENT_EVENTS.has(type)) return res.status(400).json({ error: 'Unknown activity type' });
    activity.record(req.user, req.tenant, type, sanitize(req.body?.detail));
    res.json({ ok: true });
  });
  app.get('/api/activity', requireUser, (req, res) => {
    if (!(req.user.roles || []).includes('activity')) return res.status(403).json({ error: 'Activity log is available to ALPA administrators only.' });
    res.json({ entries: activity.list({ type: req.query.type || undefined, client: req.query.client || undefined, limit: 300 }) });
  });
  function sanitize(d) {
    if (!d || typeof d !== 'object') return {};
    return Object.fromEntries(Object.entries(d).slice(0, 12).map(([k, v]) => [String(k).slice(0, 40), typeof v === 'object' ? JSON.stringify(v).slice(0, 300) : String(v).slice(0, 300)]));
  }

  // ── Needs attention (#4) ──────────────────────────────────────────────────
  // A Pulse brief takes ~15–35 s (time grows with the length of the answer), so the portal never makes
  // the user wait for one it can avoid:
  //  • started in the background at sign-in (warmAttention) — usually ready by the time Home renders
  //  • one in-flight brief per user (sign-in warm-up, two tabs, a refresh click all share it)
  //  • cached for cfg.attention.cacheMinutes, persisted to disk so dev restarts (node --watch) keep it
  //  • after it expires the last answer is served immediately (stale) while a fresh one is built
  const ATTENTION_FILE = require('path').join(__dirname, '..', '..', 'data', 'attention-cache.json');
  const attentionCache = new Map(); // `${userId}|${question}` -> { at, value }
  const attentionInflight = new Map(); // same key -> Promise<value>
  try {
    for (const [k, v] of Object.entries(JSON.parse(require('fs').readFileSync(ATTENTION_FILE, 'utf8')))) attentionCache.set(k, v);
  } catch {
    /* no cache yet */
  }
  const saveAttention = () => require('fs').writeFile(ATTENTION_FILE, JSON.stringify(Object.fromEntries(attentionCache)), () => {});
  const ATTENTION_FORMAT = 16; // bump when the cached shape changes so old entries are ignored
  const attentionKey = (user) => `v${ATTENTION_FORMAT}|${user.id}|${cfg.attention.question}`;
  const attentionTtl = () => (cfg.attention?.cacheMinutes || 15) * 60 * 1000;

  function buildAttention(user, tenant) {
    const key = attentionKey(user);
    if (attentionInflight.has(key)) return attentionInflight.get(key);
    const started = Date.now();
    const job = (async () => {
      const ctx = await pulse.metricContext(user, agentScope(tenant));
      if (!ctx.length) return { empty: true, reason: 'You aren’t following any metrics yet.' };
      const r = await pulse.brief(user, [
        { role: 'ROLE_USER', content: cfg.attention.question, action_type: 'ACTION_TYPE_ANSWER', metric_group_context: ctx.map((c) => c.item), metric_group_context_resolved: false }
      ]);
      const content = r.markup || '';
      const { metrics, onTrack } = await attentionRows(ctx, r.source_insights || [], content, tenant, user);
      const value = {
        question: cfg.attention.question,
        content,
        metrics,
        onTrack,
        notEnoughInformation: Boolean(r.not_enough_information),
        followups: (r.follow_up_questions || []).map((q) => q?.content ?? q).filter(Boolean).slice(0, 3),
        generatedAt: new Date().toISOString()
      };
      attentionCache.set(key, { at: Date.now(), value });
      saveAttention();
      console.log(`⚡ attention brief for ${user.email} in ${Date.now() - started} ms (${ctx.length} metrics)`);
      activity.record(user, tenant, 'attention', { metrics: ctx.length, ms: Date.now() - started });
      return value;
    })().finally(() => attentionInflight.delete(key));
    attentionInflight.set(key, job);
    return job;
  }


  /**
   * Turn Pulse's source insights into rows that say what to act on:
   *   issue       – what changed, with the numbers (from the period-over-period facts)
   *   expectation – which direction is good (the metric's sentiment type) and the level to hold
   *   drivers     – the biggest contributors (top-drivers facts), skipping one-member breakdowns
   * Metrics without a current-period value are left out (nothing to act on yet).
   * Insights name their metric in their text (the answer's citation ids don't match insight ids),
   * so they're matched by name, longest first so names can't collide.
   */
  /** A metric's period-over-period facts straight from Pulse (BAN insight), as the signed-in user. */
  async function banFacts(user, c) {
    const T = 'application/vnd.tableau.pulse.insightsservice.v1.GenerateInsightBundleBANRequest+json';
    const r = await pulse.request(user, 'POST', '/pulse/insights/ban', {
      bundle_request: { version: 1, options: { output_format: 'OUTPUT_FORMAT_TEXT', time_zone: 'America/New_York', language: 'LANGUAGE_EN_US', locale: 'LOCALE_EN_US' }, input: { metadata: c.item.metadata, metric: c.item.metric } }
    }, { types: { contentType: T, accept: T.replace('Request', 'Response') } });
    return (r.bundle_response?.result?.insight_groups || []).flatMap((g) => g.insights || []).find((i) => i.result?.facts?.target_period_value)?.result?.facts || null;
  }

  /** The Pulse Agent question for an attention row, worded for the period the row compares. */
  function askFor(name, dir, comparison) {
    const way = dir === 'up' ? 'up' : 'down';
    const went = dir === 'up' ? 'go up' : 'go down';
    switch (comparison?.granularity) {
      case 'month':
        return `Why did ${name} ${went} last month compared with the month before, and what is driving it?`;
      case 'quarter':
        return `Why did ${name} ${went} last quarter compared with the quarter before, and what is driving it?`;
      case 'week':
        return `Why did ${name} ${went} last week compared with the week before, and what is driving it?`;
      default:
        // No year in the question: Pulse reads "vs 2025" as "report on 2025" and answers about the wrong period.
        return `Why is ${name} ${way} this year, and what is driving it?`;
    }
  }

  async function attentionRows(ctx, sourceInsights, content, tenant, user) {
    const plain = (m) => String(m || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    const byLength = [...ctx].sort((a, b) => b.item.metadata.name.length - a.item.metadata.name.length);
    const insightsFor = new Map();
    // Insights arrive grouped by metric; ones that don't name it (e.g. "The trend started to steepen…")
    // belong to the metric named just before them.
    let lastId = null;
    for (const si of sourceInsights) {
      const text = plain(si.markup);
      const named = byLength.find((x) => text.includes(x.item.metadata.name));
      const c = named || (lastId && ctx.find((x) => x.item.metadata.metric_id === lastId));
      if (!c) continue;
      lastId = c.item.metadata.metric_id;
      insightsFor.set(c.item.metadata.metric_id, [...(insightsFor.get(c.item.metadata.metric_id) || []), { type: si.type, text, facts: si.facts || {} }]);
    }
    const ROUTES = { valueIntelligence: '/dashboards', aiUsage: '/ai-usage', transportation: '/transportation' };
    const rows = [];
    const onTrack = [];
    for (const c of ctx) {
      const id = c.item.metadata.metric_id;
      const name = c.item.metadata.name;
      const list = insightsFor.get(id) || [];
      const upIsGood = c.item.metric.representation_options?.sentiment_type !== 'SENTIMENT_TYPE_DOWN_IS_GOOD';
      const ds = cfg.agent.datasources.find((d) => d.label === c.source);
      const view = ds?.view && store.canAccessView(tenant, ds.view) ? ds.view : null;
      const base = { name, metricId: id, source: c.source, upIsGood, dashboard: view ? { title: cfg.views[view].title, to: ROUTES[view] } : null };

      // The metric's own period-over-period facts: from the brief when it included them, otherwise straight from
      // the metric (Pulse BAN) — so every followed metric gets a row whichever insights the brief chose to return.
      const popc = list.find((i) => i.type === 'popc' && i.facts.target_period_value && !i.facts.target_period_value.is_nan);
      const f = popc ? popc.facts : await banFacts(user, c).catch(() => null);
      if (!f?.target_period_value || f.target_period_value.is_nan) continue; // no current-period value to act on
      const dir = f.difference?.direction; // up | down | flat
      const rel = String(f.difference?.relative?.formatted || '').replace(/^[-+]/, '');
      const abs = f.difference?.absolute?.formatted || '';
      const now = f.target_period_value.formatted;
      const was = f.comparison_period_value?.formatted;
      const vs = f.comparison_time_period?.label || 'the prior period';
      const period = f.target_time_period?.label || 'this period';
      const goalMiss = c.goal?.value != null && f.target_period_value.raw != null && (upIsGood ? f.target_period_value.raw < c.goal.value : f.target_period_value.raw > c.goal.value);
      const isBudget = / vs Budget$/.test(name) && f.target_period_value.raw != null;
      const overBudget = isBudget && f.target_period_value.raw > 1;
      const unfavorable = overBudget || (!isBudget && (goalMiss || f.sentiment === 'negative' || (dir !== 'flat' && (dir === 'up') !== upIsGood)));
      if (!unfavorable) {
        onTrack.push({ name, note: dir === 'flat' ? `steady at ${now}` : `${dir} ${rel} to ${now}` });
        continue;
      }
      // Every signal Pulse returned for this metric, not just month over month:
      //   unusual  – outside the seasonal expected range (unusualchange)
      //   change   – period over period (popc)
      //   trend    – the current trend and when it began / steepened (currenttrend, newtrend)
      //   goal     – the metric's goal, when one is set
      const signals = [];
      const unusual = list.find((i) => i.type === 'unusualchange');
      const band = unusual && unusual.text.match(/(above|below|within) the expected range of (.+?) to (.+?) considering/);
      const range = band && band[1] !== 'within' ? band : null;
      if (range) signals.push({ kind: 'unusual', label: 'Unusual', text: `${now} is ${range[1]} the expected range of ${range[2]}–${range[3]} for ${period}, after seasonal patterns.` });
      signals.push({ kind: 'change', label: 'Change', text: `${dir === 'up' ? 'Up' : dir === 'down' ? 'Down' : 'Flat'} ${rel} (${abs}) vs ${vs}: ${now}${was ? ` vs ${was}` : ''}.` });
      const cur = list.find((i) => i.type === 'currenttrend');
      const steep = list.find((i) => i.type === 'newtrend')?.facts;
      const trendFacts = steep?.current_trend || cur?.facts;
      if (trendFacts && trendFacts.sentiment === 'unfavorable') {
        const began = (cur?.facts || steep?.previous_trend)?.start_time_period?.label;
        const since = steep?.current_trend?.start_time_period?.label;
        const td = trendFacts.trend_direction;
        signals.push({ kind: 'trend', label: 'Trend', text: `Trending ${td}${began ? ` since ${began}` : ''}${since && since !== began ? `, and steeper since ${since}` : ''}.` });
      }
      if (goalMiss) signals.push({ kind: 'goal', label: 'Goal', text: `${upIsGood ? 'Below' : 'Above'} ${c.goal.name || 'the goal'} of ${formatGoal(c.item.metric, c.goal.value)}.` });

      // Drivers in every breakdown Pulse returned (one-member breakdowns only restate the total).
      const drv = list
        .filter((i) => /drivers/.test(i.type) && i.facts.total_members > 1 && (i.facts.drivers || []).length)
        .map((i) => ({ dimension: i.facts.dimension?.label, items: i.facts.drivers.slice(0, 3).map((d) => `${d.entity} ${d.change_value?.formatted}`) }));

      // Severity: outside the expected range or missing a goal = off track; otherwise it's moving the wrong way = watch.
      const severity = overBudget ? 'over-budget' : range || goalMiss ? 'off-track' : 'watch';
      if (overBudget) signals.unshift({ kind: 'budget', label: 'Budget', text: `${now} of budget in ${period}${was ? ` (${was} in ${vs})` : ''}.` });
      const expectation = overBudget ? 'At or under 100% of budget.' : c.goal?.value != null
        ? `${c.goal.name || 'Goal'}: ${upIsGood ? 'at least' : 'at most'} ${formatGoal(c.item.metric, c.goal.value)} (your goal).`
        : band
          ? range
            ? `Within ${band[2]}–${band[3]} (seasonal expected range); ${upIsGood ? 'higher' : 'lower'} is better.`
            : `Still inside its seasonal expected range (${band[2]}–${band[3]}), but moving the wrong way; ${upIsGood ? 'higher' : 'lower'} is better.`
          : upIsGood ? `Higher is better: should be at or above ${was || 'the prior period'}.` : `Lower is better: should be at or below ${was || 'the prior period'}.`;
      rows.push({
        ...base,
        status: severity,
        signals,
        issue: signals.map((x) => x.text).join(' '),
        expectation,
        drivers: drv.slice(0, 4).map((d) => `${d.dimension}: ${d.items.join(', ')}`),
        driverGroups: drv.slice(0, 4),
        // No year in the question: Pulse reads "vs 2025" as "report on 2025" and answers about the wrong period
        // (verified: it returned 2025 vs 2024 and "not enough information"). "this year" keeps the metric's own
        // period — the current year to date, compared with last year — which is what this row shows.
        ask: overBudget
          ? `Why is ${name.replace(/ vs Budget$/, '')} over budget last month, and what is driving it?`
          : range
          ? `Why is ${name} ${range[1]} its expected range, and what is driving it?`
          : askFor(name, dir, f.comparison_time_period),
        _rank: (severity === 'over-budget' ? 20 : severity === 'off-track' ? 10 : 0) + signals.length + Math.abs(f.difference?.relative?.raw || 0)
      });
    }
    // One alert per story: the dollar metric rides on its budget row ("AI Token Spend" + "AI Spend vs Budget").
    const PAIRS = { 'AI Spend vs Budget': 'AI Token Spend', 'Infrastructure Spend vs Budget': 'Infrastructure Spend' };
    for (const [budgetName, spendName] of Object.entries(PAIRS)) {
      const b = rows.find((r) => r.name === budgetName);
      const sp = rows.find((r) => r.name === spendName);
      const spOk = onTrack.find((o) => o.name === spendName);
      const bOk = onTrack.find((o) => o.name === budgetName);
      if (b && b.status === 'over-budget') {
        b.name = spendName;
        b.budgetMetric = budgetName;
        // The dollars, from the spend metric itself (Pulse BAN), so the row reads like the dashboard: "$125.2K — 125.55% of budget".
        const sc = ctx.find((x) => x.item.metadata.name === spendName);
        const ban = sc ? await banFacts(user, sc).catch(() => null) : null;
        if (ban?.target_period_value?.formatted) {
          const d = ban.difference || {};
          const rel = String(d.relative?.formatted || '').replace(/^[-+]/, '');
          b.signals[0].text = `${ban.target_period_value.formatted} spent in ${ban.target_time_period?.label || 'last month'} — ${b.signals[0].text}`;
          const ci = b.signals.findIndex((x) => x.kind === 'change');
          const change = { kind: 'change', label: 'Change', text: `${d.direction === 'up' ? 'Up' : d.direction === 'down' ? 'Down' : 'Flat'} ${rel} (${d.absolute?.formatted || ''}) vs ${ban.comparison_time_period?.label || 'the prior month'}: ${ban.target_period_value.formatted} vs ${ban.comparison_period_value?.formatted || ''}.` };
          if (ci >= 0) b.signals[ci] = change; else b.signals.push(change);
        }
        if (sp) {
          b.signals = [...b.signals, ...sp.signals.filter((x) => !b.signals.some((y) => y.kind === x.kind))];
          if (!b.driverGroups.length) { b.driverGroups = sp.driverGroups; b.drivers = sp.drivers; }
          b.spendMetricId = sp.metricId;
          rows.splice(rows.indexOf(sp), 1);
        } else if (spOk) onTrack.splice(onTrack.indexOf(spOk), 1);
        b.issue = b.signals.map((x) => x.text).join(' ');
      } else if (bOk && sp) {
        // Within budget: say so on the spend row instead of a separate on-track entry.
        sp.signals.push({ kind: 'budget', label: 'Budget', text: `Within budget (${bOk.note.replace(/^(up|down) [^ ]+ to /, '').replace(/^steady at /, '')} of budget).` });
        onTrack.splice(onTrack.indexOf(bOk), 1);
      } else if (bOk && spOk) {
        // Both on track: one entry that reads like the dashboard — "$8.4K, 84.30% of budget".
        const pct = bOk.note.replace(/^(up|down) [^ ]+ to /, '').replace(/^steady at /, '');
        const dollars = spOk.note.replace(/^(up|down) [^ ]+ to /, '').replace(/^steady at /, '');
        spOk.note = `${dollars}, ${pct} of budget`;
        onTrack.splice(onTrack.indexOf(bOk), 1);
      }
    }
    rows.sort((a, b) => b._rank - a._rank);
    return { metrics: rows.map(({ _rank, ...m }) => m), onTrack };
  }

  // Keep every demo user's brief ready before anyone signs in: at startup and then on a timer, refresh
  // each user's cached answer in the background (a couple at a time so briefs don't slow each other).
  // Switching personas mid-demo then shows Needs attention instantly instead of waiting 30–60 s.
  async function prewarmAll() {
    const due = store.users.filter((u) => {
      const hit = attentionCache.get(attentionKey(u));
      return store.tenantFor(u) && !(hit && Date.now() - hit.at < attentionTtl() * 0.8);
    });
    if (!due.length) return;
    const started = Date.now();
    const queue = [...due];
    const worker = async () => {
      for (let u = queue.shift(); u; u = queue.shift()) {
        await buildAttention(u, store.tenantFor(u)).catch((e) => console.warn(`attention pre-warm for ${u.email} skipped: ${e.message}`));
      }
    };
    await Promise.all(Array.from({ length: Math.min(cfg.attention?.prewarmConcurrency || 2, due.length) }, worker));
    console.log(`⚡ Needs attention pre-warmed for ${due.length} user(s) in ${Math.round((Date.now() - started) / 1000)} s`);
  }
  if (cfg.attention?.prewarm !== false && env.server) {
    setTimeout(() => prewarmAll().catch(() => {}), 3000).unref();
    setInterval(() => prewarmAll().catch(() => {}), attentionTtl() * 0.8).unref();
  }

  /** Called at sign-in: build the brief in the background unless a fresh one is cached. */
  function warmAttention(user) {
    const tenant = store.tenantFor(user);
    const hit = attentionCache.get(attentionKey(user));
    if (!tenant || (hit && Date.now() - hit.at < attentionTtl())) return;
    buildAttention(user, tenant).catch((e) => console.warn(`attention warm-up for ${user.email} failed: ${e.message}`));
  }

  // ── Share "Needs attention" to Slack (real) or Teams (mocked) ─────────────
  // Sends the server's cached summary for this user (what Home is showing), never text from the browser.
  app.post('/api/attention/share', requireUser, async (req, res) => {
    const hit = attentionCache.get(attentionKey(req.user));
    const v = hit?.value;
    if (!v?.content) return res.status(404).json({ error: 'There is no Needs attention summary to share yet. Wait for it to load, then try again.' });
    const app = req.body?.app === 'teams' ? 'teams' : 'slack';
    const destination = req.body?.destination || {};
    const note = String(req.body?.note || '').slice(0, 1000);
    const link = `${req.protocol}://${req.get('host')}/`;
    const base = { sharedBy: req.user.name, client: req.tenant.clientName, note, summary: v.content, metrics: v.metrics || [], onTrack: v.onTrack || [], generatedAt: v.generatedAt, link };
    try {
      if (app === 'teams') {
        const dest = teams.resolve(teams.directoryFor(req.tenant, store.users), destination);
        const card = teams.attentionCard({ ...base, mention: dest.mention });
        const item = teams.record({ kind: 'attention', from: req.user.email, tenant: req.tenant.id, to: dest.label, card });
        console.log(`→ [mock Teams] ${req.user.email} → ${dest.label}: Needs attention (${base.metrics.length} off track)`);
        activity.record(req.user, req.tenant, 'teams-share', { kind: 'attention', channel: dest.label.slice(0, 120), metrics: base.metrics.length, mock: true });
        return res.json({ ok: true, mock: true, id: item.id, label: dest.label, card });
      }
      if (!slack?.connected) return res.status(503).json({ error: 'Slack isn’t connected on this server (SLACK_BOT_TOKEN).' });
      const refused = destination.type !== 'dm' && (await slackChannelRefusal(req.tenant, destination.channel));
      if (refused) return res.status(403).json({ error: refused });
      const from = await slack.sharer(req.user.slackEmail || req.user.email);
      const target = await slackTarget(req, destination, from);
      const { dest } = target;
      const slackMessages = slackLib.attentionMessages({ ...base, sharerId: from?.id, mention: dest.mention });
      let top = null;
      for (const m of slackMessages) {
        const sent = await slackSend(target, from, req.user.name, m);
        top = top || sent;
      }
      const permalink = await slack.permalink(dest.channel, top.ts);
      console.log(`→ Slack: ${req.user.email} shared Needs attention (${base.metrics.length} off track) to ${dest.label}`);
      activity.record(req.user, req.tenant, 'slack-share', { kind: 'attention', channel: dest.label.slice(0, 120), metrics: base.metrics.length });
      res.json({ ok: true, label: dest.label, permalink, sharerInSlack: Boolean(from), groupDm: dest.groupDm, asYou: Boolean(target.sendAs) });
    } catch (e) {
      console.error('attention share error:', e.code || '', e.message);
      res.status(e.status || 502).json({ error: e.message });
    }
  });

  app.get('/api/attention', requireUser, async (req, res) => {
    const hit = attentionCache.get(attentionKey(req.user));
    const fresh = hit && Date.now() - hit.at < attentionTtl();
    try {
      if (req.query.refresh === '1') return res.json(await buildAttention(req.user, req.tenant));
      if (fresh) return res.json({ ...hit.value, cached: true });
      if (hit && req.query.wait !== '1') {
        buildAttention(req.user, req.tenant).catch(() => {}); // refresh behind the stale answer
        return res.json({ ...hit.value, cached: true, stale: true });
      }
      res.json(await buildAttention(req.user, req.tenant));
    } catch (e) {
      fail(res, e);
    }
  });

  function agentScope(tenant) {
    const e = ent(tenant);
    return { datasources: cfg.agent.datasources.filter((d) => (d.requires || []).every((r) => e.has(r))) };
  }

  // ── Report library + favorites (#6) ───────────────────────────────────────
  async function libraryFor(user, tenant) {
    const e = ent(tenant);
    const allowed = new Map(cfg.library.workbooks.filter((w) => (w.requires || []).every((r) => e.has(r))).map((w) => [w.name, w]));
    const filter = encodeURIComponent(`projectName:eq:${cfg.library.project}`);
    const j = await pulse.request(user, 'GET', `/views?filter=${filter}&pageSize=200&fields=_default_,workbook.name`, null, { base: 'rest' });
    const views = (j.views?.view || []).filter((v) => allowed.has(v.workbook?.name));
    const shape = (v, wb, mine) => ({
      id: v.id,
      name: v.name,
      workbookId: wb.id,
      workbook: wb.name,
      contentUrl: v.contentUrl, // Workbook/sheets/View
      embedUrl: `${env.server}/t/${env.site}/views/${String(v.contentUrl).replace('/sheets/', '/')}`,
      updatedAt: v.updatedAt || wb.updatedAt,
      mine,
      ...(mine ? { project: wb.project?.name, defaultView: wb.defaultViewId === v.id } : {})
    });
    const apex = views.map((v) => shape(v, v.workbook, false));
    const seen = new Set(apex.map((v) => v.id));
    const own = (await ownWorkbookViews(user)).filter(({ v }) => !seen.has(v.id)).map(({ v, wb }) => shape(v, wb, true));
    return [...own, ...apex];
  }

  // Workbooks the user published themselves (Build your own → Publish, or Customize → Save As), in any
  // project: REST GET /users/{id}/workbooks?ownedBy=true, then each workbook's views. Tableau's own
  // permissions decide what's returned; failures here never break the ALPA library.
  async function ownWorkbookViews(user) {
    try {
      const me = await pulse.me(user);
      const j = await pulse.request(user, 'GET', `/users/${me.userId}/workbooks?ownedBy=true&pageSize=100`, null, { base: 'rest' });
      const wbs = (j.workbooks?.workbook || []).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 25);
      const lists = await Promise.all(
        wbs.map((wb) =>
          pulse
            .request(user, 'GET', `/workbooks/${wb.id}/views`, null, { base: 'rest' })
            .then((r) => (r.views?.view || []).map((v) => ({ v, wb })))
            .catch(() => [])
        )
      );
      return lists.flat();
    } catch (e) {
      console.warn('own workbooks lookup failed:', e.message);
      return [];
    }
  }

  app.get('/api/library', requireUser, async (req, res) => {
    try {
      const [views, me] = await Promise.all([libraryFor(req.user, req.tenant), pulse.me(req.user)]);
      const favs = await pulse.request(req.user, 'GET', `/favorites/${me.userId}`, null, { base: 'rest' }).catch(() => ({}));
      const favIds = new Set((favs.favorites?.favorite || []).map((f) => f.view?.id).filter(Boolean));
      res.json({ views: views.map(({ embedUrl, ...v }) => ({ ...v, favorite: favIds.has(v.id) })) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.put('/api/library/:viewId/favorite', requireUser, async (req, res) => {
    try {
      const view = (await libraryFor(req.user, req.tenant)).find((v) => v.id === req.params.viewId);
      if (!view) return res.status(404).json({ error: 'Report not found' });
      const me = await pulse.me(req.user);
      await pulse.request(req.user, 'PUT', `/favorites/${me.userId}`, { favorite: { label: view.name, view: { id: view.id } } }, { base: 'rest' });
      activity.record(req.user, req.tenant, 'favorite', { view: view.name, on: true });
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });
  app.delete('/api/library/:viewId/favorite', requireUser, async (req, res) => {
    try {
      const me = await pulse.me(req.user);
      await pulse.request(req.user, 'DELETE', `/favorites/${me.userId}/views/${encodeURIComponent(req.params.viewId)}`, null, { base: 'rest' });
      activity.record(req.user, req.tenant, 'favorite', { viewId: req.params.viewId, on: false });
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  // Delete reports the user published themselves (REST DELETE /workbooks/{id}, scope tableau:workbooks:delete).
  // Only workbooks the user owns are deletable — ALPA templates never are — and Tableau checks permissions too.
  // Bulk delete: { ids: [workbookId…] }. One ownership lookup, then each DELETE /workbooks/{id}.
  // Returns per-workbook results so the page can keep (and report) any Tableau refused.
  app.post('/api/library/workbooks/delete', requireUser, async (req, res) => {
    try {
      const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))].slice(0, 50);
      if (!ids.length) return res.status(400).json({ error: 'Nothing selected.' });
      const owned = new Map((await ownWorkbookViews(req.user)).map(({ wb }) => [wb.id, wb]));
      const results = await Promise.all(
        ids.map(async (id) => {
          const wb = owned.get(id);
          if (!wb) return { id, ok: false, error: 'You can only delete reports you published.' };
          try {
            await pulse.request(req.user, 'DELETE', `/workbooks/${encodeURIComponent(id)}`, null, { base: 'rest' });
            activity.record(req.user, req.tenant, 'report-delete', { workbook: wb.name });
            return { id, name: wb.name, ok: true };
          } catch (e) {
            return { id, name: wb.name, ok: false, error: e.message };
          }
        })
      );
      res.json({ results });
    } catch (e) {
      fail(res, e);
    }
  });

  // Embed any library view (URL only handed out if it's in the user's library)
  app.get('/api/embed/library/:viewId', requireUser, async (req, res) => {
    try {
      const view = (await libraryFor(req.user, req.tenant)).find((v) => v.id === req.params.viewId);
      if (!view) return res.status(403).json({ error: 'This report isn’t available to you.' });
      const minted = mintFor(req.user);
      activity.record(req.user, req.tenant, 'report-view', { view: view.name });
      res.json({ configured: true, src: view.embedUrl, title: view.name, workbook: view.workbook, token: minted.token, expiresAt: minted.claims.exp * 1000, claims: minted.claims });
    } catch (e) {
      fail(res, e);
    }
  });

  // ── Email subscriptions + Pulse follows (#5) ──────────────────────────────
  async function viewIdForKey(user, tenant, viewKey) {
    if (!store.canAccessView(tenant, viewKey)) throw Object.assign(new Error('Not included in your subscription'), { status: 403 });
    const url = cfg.views[viewKey]?.url || '';
    const m = /\/views\/([^/]+)\/([^/?#]+)/.exec(url);
    if (!m) throw new Error(`Can't resolve the Tableau view for ${viewKey}`);
    const j = await pulse.request(user, 'GET', `/views?filter=${encodeURIComponent(`viewUrlName:eq:${m[2]}`)}&pageSize=50`, null, { base: 'rest' });
    const v = (j.views?.view || []).find((x) => x.contentUrl === `${m[1]}/sheets/${m[2]}`);
    if (!v) throw new Error(`View ${m[1]}/${m[2]} not found`);
    return v;
  }

  app.get('/api/subscriptions', requireUser, async (req, res) => {
    try {
      const me = await pulse.me(req.user);
      const j = await pulse.request(req.user, 'GET', `/subscriptions?pageSize=100`, null, { base: 'rest' });
      const mine = (j.subscriptions?.subscription || []).filter((s) => s.user?.id === me.userId);
      res.json({
        subscriptions: mine.map((s) => ({
          id: s.id,
          subject: s.subject,
          contentType: s.content?.type,
          contentId: s.content?.id,
          frequency: s.schedule?.frequency,
          details: s.schedule?.frequencyDetails,
          nextRunAt: s.schedule?.nextRunAt,
          attachPdf: s.attachPdf,
          attachImage: s.attachImage
        }))
      });
    } catch (e) {
      fail(res, e);
    }
  });

  const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  app.post('/api/subscriptions', requireUser, async (req, res) => {
    const { viewKey, frequency = 'Weekly', weekDay = 'Monday', monthDay = '1', time = '08:00', attachment = 'pdf' } = req.body || {};
    try {
      if (!['Daily', 'Weekly', 'Monthly'].includes(frequency)) return res.status(400).json({ error: 'Choose daily, weekly or monthly.' });
      if (!/^\d{2}:\d{2}$/.test(time) || Number(time.slice(3)) % 5) return res.status(400).json({ error: 'Pick a time on a 5-minute boundary.' });
      const view = await viewIdForKey(req.user, req.tenant, viewKey);
      const me = await pulse.me(req.user);
      const start = `${time}:00`;
      const intervals =
        frequency === 'Daily'
          ? { interval: [{ hours: '24' }, ...WEEKDAYS.map((d) => ({ weekDay: d }))] }
          : frequency === 'Weekly'
            ? { interval: [{ weekDay: WEEKDAYS.includes(weekDay) ? weekDay : 'Monday' }] }
            : { interval: [{ monthDay: String(monthDay) }] };
      const body = {
        subscription: {
          subject: `${cfg.views[viewKey].title} — ${req.tenant.clientName}`,
          attachImage: attachment === 'image' ? 'true' : 'false',
          attachPdf: attachment === 'pdf' ? 'true' : 'false',
          pageOrientation: 'Landscape',
          content: { id: view.id, type: 'View', sendIfViewEmpty: 'false' },
          user: { id: me.userId }
        },
        schedule: { frequency, frequencyDetails: { start, intervals } }
      };
      const j = await pulse.request(req.user, 'POST', '/subscriptions', body, { base: 'rest' });
      activity.record(req.user, req.tenant, 'subscription', { view: cfg.views[viewKey].title, frequency, on: true });
      res.json({ ok: true, id: j.subscription?.id, nextRunAt: j.subscription?.schedule?.nextRunAt });
    } catch (e) {
      fail(res, e);
    }
  });

  app.delete('/api/subscriptions/:id', requireUser, async (req, res) => {
    try {
      const me = await pulse.me(req.user);
      const j = await pulse.request(req.user, 'GET', `/subscriptions/${encodeURIComponent(req.params.id)}`, null, { base: 'rest' });
      if (j.subscription?.user?.id !== me.userId) return res.status(403).json({ error: 'Not your subscription' });
      await pulse.request(req.user, 'DELETE', `/subscriptions/${encodeURIComponent(req.params.id)}`, null, { base: 'rest' });
      activity.record(req.user, req.tenant, 'subscription', { id: req.params.id, on: false });
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  // Pulse metrics: what the user follows (and how), plus metrics they could follow on their data sources.
  let definitionsCache = null; // { at, list }
  async function definitionsOn(user, datasourceIds) {
    if (!definitionsCache || Date.now() - definitionsCache.at > 10 * 60 * 1000) {
      let list = [];
      let token = '';
      for (let i = 0; i < 50; i++) {
        const j = await pulse.request(user, 'GET', `/pulse/definitions?page_size=100${token ? `&page_token=${encodeURIComponent(token)}` : ''}`);
        list = list.concat(j.definitions || []);
        token = j.next_page_token;
        if (!token) break;
      }
      definitionsCache = { at: Date.now(), list };
    }
    return definitionsCache.list.filter((d) => datasourceIds.has(d.specification?.datasource?.id));
  }

  app.get('/api/metrics', requireUser, async (req, res) => {
    try {
      const scope = agentScope(req.tenant);
      const dsIds = new Map();
      for (const ds of scope.datasources) dsIds.set(await pulse.resolveDatasource(req.user, ds.name), ds.label);
      await syncOwnFromPulse(req.user, req.tenant).catch((e) => console.warn(`⚠ goal-metric sync: ${e.message}`));
      const me = await pulse.me(req.user);
      const [followed, subs, defs] = await Promise.all([
        pulse.request(req.user, 'GET', '/pulse/metrics:followedMetricsGroups'),
        pulse.request(req.user, 'GET', `/pulse/subscriptions?user_id=${me.userId}&page_size=200`),
        definitionsOn(req.user, new Set(dsIds.keys()))
      ]);
      const direct = new Map((subs.subscriptions || []).filter((s) => s.follower?.user_id === me.userId).map((s) => [s.metric_id, s.id]));
      const followedMetrics = (followed.metric_groups || []).flatMap((g) => g.metrics || []);
      const followedIds = new Set(followedMetrics.map((m) => m.id));
      const defName = new Map(defs.map((d) => [d.metadata.id, d.metadata.name]));
      const defById = new Map(defs.map((d) => [d.metadata.id, d]));
      const filterLabel = (m) => (m.specification?.filters || []).map((f) => (f.values || f.categorical_values?.map((c) => c.string_value) || []).join(', ')).filter(Boolean).join(' · ');
      const out = followedMetrics
        .filter((m) => defName.has(m.definition_id))
        .map((m) => ({
          id: m.id,
          name: ownEntry(req.user, m.id)?.label || defName.get(m.definition_id),
          detail: filterLabel(m),
          goal: m.goals?.target ? { ...m.goals.target, display: formatGoal(defById.get(m.definition_id), m.goals.target.value) } : null,
          own: isOwnGoalMetric(m, req.user),
          following: true,
          via: direct.has(m.id) ? 'you' : 'group',
          canUnfollow: direct.has(m.id)
        }));
      // Followable: each definition's default (unfiltered) metric that the user doesn't already follow —
      // never another client's personal goal definitions.
      const followable = await Promise.all(
        defs.filter((d) => !clientDefinitionIds().has(d.metadata.id)).map(async (d) => {
          const { metrics = [] } = await pulse.request(req.user, 'GET', `/pulse/definitions/${d.metadata.id}/metrics`).catch(() => ({}));
          const m = metrics.find((x) => x.is_default) || metrics.find((x) => !(x.specification?.filters || []).length);
          return m && !followedIds.has(m.id) ? { id: m.id, name: d.metadata.name, following: false, canFollow: true } : null;
        })
      );
      res.json({ metrics: [...out, ...followable.filter(Boolean)].sort((a, b) => a.name.localeCompare(b.name)) });
    } catch (e) {
      fail(res, e);
    }
  });

  // ── Customer-created Pulse metrics with a goal ────────────────────────────
  // Per Tableau's Pulse REST API: any user with read/connect access can create a metric in a definition
  // (metrics:getOrCreate) and follow it (subscriptions). The goal is stored on that metric only
  // (UpdateMetricRequest.goals.target), so it never touches other clients' metrics.
  const isPercent = (d) => /PERCENT/.test(d?.representation_options?.type || '');
  function formatGoal(d, v) {
    if (v == null) return '';
    if (isPercent(d)) return `${Math.round(v * 1000) / 10}%`;
    if (/CURRENCY/.test(d?.representation_options?.type || '')) return `$${Number(v).toLocaleString('en-US')}`;
    return Number(v).toLocaleString('en-US');
  }

  // ── Client-created Pulse metrics (Premium) ────────────────────────────────
  // What a client can set a goal on comes from the data source itself (config goals.measures, offered only if
  // the field exists — VizQL Data Service read-metadata), not from existing Pulse content.
  const goalsCfg = cfg.goals || { measures: [] };
  // The data source's member-group and provision fields (goal metrics are filtered to them).
  const CLIENT_FIELD = goalsCfg.clientField || 'Client Name';
  const ENGAGEMENT_FIELD = goalsCfg.engagementField || 'Service';
  const FMT = { PERCENT: 'NUMBER_FORMAT_TYPE_PERCENT', CURRENCY: 'NUMBER_FORMAT_TYPE_CURRENCY', NUMBER: 'NUMBER_FORMAT_TYPE_NUMBER' };
  const unitOf = (m) => (m.format === 'PERCENT' ? 'percent' : m.format === 'CURRENCY' ? 'currency' : 'number');
  async function goalCatalog(user) {
    const luid = await pulse.resolveDatasource(user, goalsCfg.datasource);
    const r = await pulse.vdsMetadata(user, luid);
    if (!r.ok) throw Object.assign(new Error(/VIZQL_DATA_API_ACCESS/.test(r.text) ? 'Your Tableau account needs API Access on this data source.' : `Tableau returned HTTP ${r.status}`), { status: r.status });
    const fields = JSON.parse(r.text).data || [];
    const byCaption = new Map(fields.map((f) => [f.fieldCaption, f]));
    const time = byCaption.get(goalsCfg.timeField);
    if (!time) throw new Error(`The data source has no "${goalsCfg.timeField}" field.`);
    const measures = goalsCfg.measures.filter((m) => byCaption.get(m.field)?.fieldRole === 'MEASURE').map((m) => ({ ...m, fieldName: byCaption.get(m.field).fieldName }));
    return { luid, timeFieldName: time.fieldName, measures };
  }

  app.get('/api/metrics/definitions', requireUser, async (req, res) => {
    if (!ent(req.tenant).has('goals')) return res.status(403).json({ error: 'Creating your own metrics with goals is part of Premium.' });
    try {
      const { measures } = await goalCatalog(req.user);
      res.json({ definitions: measures.map((m) => ({ id: m.field, name: m.label, source: 'Contract', unit: unitOf(m), upIsGood: !m.downIsGood })) });
    } catch (e) {
      fail(res, e);
    }
  });

  // Creates a brand-new Pulse metric definition for this client's goal (POST /pulse/definitions), the client's
  // metric on it (metrics:getOrCreate, filtered to their client + optional engagement), the goal (PATCH) and the
  // follow (POST subscriptions). Recorded as the client's own, so Delete / Reset remove exactly this — never shared content.
  const DEF_TYPE = 'application/vnd.tableau.metricqueryservice.v1.CreateDefinitionRequest+json';
  app.post('/api/metrics/create', requireUser, async (req, res) => {
    if (!ent(req.tenant).has('goals')) return res.status(403).json({ error: 'Creating your own metrics with goals is part of Premium.' });
    // measure: data source field caption (definitionId / definitionName accepted as aliases).
    // engagementType: optional extra filter (e.g. a benchmark goal for one engagement).
    // raw: goal is already in the metric's own units (e.g. 0.75 for the 75th percentile).
    const { measure, definitionId, definitionName, goal, goalName, engagementType, raw } = req.body || {};
    const value = Number(goal);
    if (!Number.isFinite(value)) return res.status(400).json({ error: 'Enter a goal.' });
    let definitionIdCreated = null;
    try {
      const cat = await goalCatalog(req.user);
      const m = cat.measures.find((x) => x.field === (measure || definitionId || definitionName));
      if (!m) return res.status(400).json({ error: 'Pick one of your metrics.' });
      const engagement = engagementType ? String(engagementType) : null;
      // Scoped to this client (and engagement) in the definition itself: it's theirs, and Pulse rejects a second
      // definition identical to an existing one (HTTP 409 — verified on this site).
      const clients = store.scopeFor(req.user).clients;
      const filters = [
        { field: CLIENT_FIELD, operator: 'OPERATOR_EQUAL', categorical_values: clients.map((c) => ({ string_value: c })) },
        ...(engagement ? [{ field: ENGAGEMENT_FIELD, operator: 'OPERATOR_EQUAL', categorical_values: [{ string_value: engagement }] }] : [])
      ];
      const label = m.percentile ? `${engagement ? `${engagement}` : 'Overall'} Benchmark` : `${m.label}${engagement ? ` · ${engagement}` : ''}`;
      const def = await pulse.request(
        req.user,
        'POST',
        '/pulse/definitions',
        {
          name: `${label} · ${req.tenant.clientName}`,
          description: `${req.user.name}'s goal metric, created in the ALPA client portal.`,
          specification: {
            datasource: { id: cat.luid },
            basic_specification: { measure: { field: m.fieldName, aggregation: `AGGREGATION_${m.aggregation}` }, time_dimension: { field: cat.timeFieldName }, filters },
            is_running_total: false,
            temporality: 'TEMPORALITY_OVER_TIME'
          },
          extension_options: { allowed_dimensions: goalsCfg.dimensions, allowed_granularities: ['GRANULARITY_BY_MONTH', 'GRANULARITY_BY_QUARTER', 'GRANULARITY_BY_YEAR'], offset_from_today: 0 },
          representation_options: {
            type: FMT[m.format] || FMT.NUMBER,
            number_units: { singular_noun: '', plural_noun: '' },
            sentiment_type: m.downIsGood ? 'SENTIMENT_TYPE_DOWN_IS_GOOD' : 'SENTIMENT_TYPE_UP_IS_GOOD',
            ...(m.format === 'CURRENCY' ? { currency_code: 'CURRENCY_CODE_USD' } : {})
          },
          insights_options: { show_insights: true, settings: [] },
          comparisons: { comparisons: [{ compare_config: { comparison: 'TIME_COMPARISON_PREVIOUS_PERIOD' }, index: 0 }] }
        },
        { types: { contentType: DEF_TYPE, accept: DEF_TYPE.replace('Request', 'Response') } }
      );
      definitionIdCreated = def.definition?.metadata?.id || def.metadata?.id;
      if (!definitionIdCreated) throw new Error('Tableau did not return the new metric definition.');
      const { metric } = await pulse.request(req.user, 'POST', '/pulse/metrics:getOrCreate', {
        definition_id: definitionIdCreated,
        specification: { measurement_period: { granularity: 'GRANULARITY_BY_YEAR', range: 'RANGE_CURRENT_PARTIAL' }, comparison: { comparison: 'TIME_COMPARISON_PREVIOUS_PERIOD' }, filters }
      });
      // Pulse rejects goal names longer than ~20 characters (HTTP 400; verified on this site — 20 OK, 25 rejected).
      const target = { name: String(goalName || 'Our goal').trim().slice(0, 20) || 'Our goal', value: !raw && m.format === 'PERCENT' ? value / 100 : value };
      await pulse.request(req.user, 'PATCH', `/pulse/metrics/${metric.id}`, { metric_id: metric.id, specification: metric.specification, goals: { target } });
      const me = await pulse.me(req.user);
      await pulse.request(req.user, 'POST', '/pulse/subscriptions', { metric_id: metric.id, follower: { user_id: me.userId } });
      rememberOwn(req.user, { metricId: metric.id, definitionId: definitionIdCreated, label, field: m.field, percentile: Boolean(m.percentile) });
      definitionsCache = null;
      pulse.resetContext(req.user);
      attentionCache.delete(attentionKey(req.user));
      saveAttention();
      const shown = formatGoal({ representation_options: { type: FMT[m.format] } }, target.value);
      activity.record(req.user, req.tenant, 'pulse-metric', { metric: label, goal: shown, created: true });
      res.json({ ok: true, metricId: metric.id, definitionId: definitionIdCreated, name: label, goal: shown, created: true });
    } catch (e) {
      // Don't leave a half-made definition behind.
      if (definitionIdCreated) await pulse.request(req.user, 'DELETE', `/pulse/definitions/${definitionIdCreated}`).catch(() => {});
      fail(res, e);
    }
  });

  // The client's goal metrics, live from Pulse: each followed metric with a goal, its current value from the
  // Pulse BAN insight (POST /pulse/insights/ban), and progress to the goal. Premium.
  // Pulse's sentence, made client-facing: drop the " · <client>" suffix of the definition name; percentiles as "68th percentile".
  const ordinalOf = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
  function clientSentence(text, tenant, percentile) {
    let t = text.split(` · ${tenant.clientName}`).join('');
    if (percentile) t = t.replace(/\bwas (0?\.\d+|1(?:\.0+)?)\b/, (_, v) => `was at the ${ordinalOf(Math.round(Number(v) * 100))} percentile`);
    return t;
  }
  const valuesOf = (f) => f.values || f.categorical_values?.map((v) => v.string_value) || [];
  // A metric's effective scope: its definition's filters, overridden per field by the metric's own filters.
  const scopeFilters = (c) => [...new Map([...(c.definition?.filters || []), ...(c.item.metric.metric_specification?.filters || [])].map((f) => [f.field, f])).values()];
  const BAN_TYPE = 'application/vnd.tableau.pulse.insightsservice.v1.GenerateInsightBundleBANRequest+json';
  app.get('/api/metrics/goals', requireUser, async (req, res) => {
    if (!ent(req.tenant).has('goals')) return res.status(403).json({ error: 'Goals are part of Premium.' });
    try {
      // Only two rules, nothing about how the metric is configured in Pulse:
      //   1. it has a goal or a threshold, and
      //   2. it isn't shared — the user follows it themselves, not through a group follow (the core metrics every
      //      client gets are group follows).
      const all = await syncOwnFromPulse(req.user, req.tenant);
      const me = await pulse.me(req.user);
      const subs = await pulse.request(req.user, 'GET', `/pulse/subscriptions?user_id=${me.userId}&page_size=200`);
      const direct = new Set((subs.subscriptions || []).filter((s) => s.follower?.user_id === me.userId).map((s) => s.metric_id));
      const ctx = all.filter((c) => (c.goal?.value != null || c.threshold?.value != null) && direct.has(c.item.metadata.metric_id));
      const goals = await Promise.all(
        ctx.map(async (c) => {
          const body = {
            bundle_request: {
              version: 1,
              options: { output_format: 'OUTPUT_FORMAT_TEXT', time_zone: 'America/New_York', language: 'LANGUAGE_EN_US', locale: 'LOCALE_EN_US' },
              input: { metadata: c.item.metadata, metric: { ...c.item.metric, goals: { metric_goals: c.goal ? { target: c.goal } : { threshold: c.threshold } } } }
            }
          };
          const r = await pulse.request(req.user, 'POST', '/pulse/insights/ban', body, { types: { contentType: BAN_TYPE, accept: BAN_TYPE.replace('Request', 'Response') } }).catch((e) => ({ error: e.message }));
          const ins = (r.bundle_response?.result?.insight_groups || []).flatMap((g) => g.insights || []).find((i) => i.result?.facts?.target_period_value) || null;
          const f = ins?.result?.facts || {};
          const upIsGood = c.item.metric.representation_options?.sentiment_type !== 'SENTIMENT_TYPE_DOWN_IS_GOOD';
          const value = f.target_period_value?.raw ?? null;
          const filters = scopeFilters(c).filter((x) => x.field !== CLIENT_FIELD);
          const own = ownEntry(req.user, c.item.metadata.metric_id);
          const defName = c.item.metadata.name;
          const name = own?.label || defName.split(' · ')[0];
          const percentile = own?.percentile ?? (Boolean(goalsCfg.measures.find((x) => x.field === c.definition?.measureField)?.percentile) || /Benchmark Percentile|Peer Contract Percentile/i.test(defName));
          // Shown exactly as stored in Pulse — the card uses Pulse's own value and the goal / threshold as entered.
          const kind = c.goal ? 'goal' : 'threshold';
          const raw = c.goal || c.threshold;
          // Display only: a percentile metric runs 0–1, so a goal typed as 75 (percentile points) means 0.75.
          const mark = percentile && raw.value > 1 && raw.value <= 100 ? { ...raw, value: raw.value / 100 } : raw;
          // A threshold says which side is unfavorable; a goal follows the metric's sentiment.
          const thrUp = c.threshold && !/ABOVE_THRESHOLD_IS_UNFAVORABLE/.test(c.threshold.threshold_sentiment_type || '');
          const good = kind === 'goal' ? upIsGood : thrUp;
          return {
            metricId: c.item.metadata.metric_id,
            name,
            own: Boolean(own), // only metrics the portal created can be deleted from the card
            scope: filters.map((x) => valuesOf(x).join(', ')).join(' · '),
            source: c.source,
            percentile,
            unit: isPercent(c.item.metric) ? 'percent' : /CURRENCY/.test(c.item.metric.representation_options?.type || '') ? 'currency' : 'number',
            kind,
            goal: { name: mark.name || (kind === 'goal' ? 'Goal' : 'Threshold'), value: mark.value },
            goalDisplay: formatGoal(c.item.metric, mark.value),
            value,
            valueDisplay: f.target_period_value?.formatted ?? null,
            period: f.target_time_period?.label ?? null,
            upIsGood: good,
            onTrack: value == null ? null : good ? value >= mark.value : value <= mark.value,
            sentence: ins?.result?.markup ? clientSentence(String(ins.result.markup).replace(/<[^>]+>/g, '').split(defName).join(name), req.tenant, percentile) : null
          };
        })
      );
      res.json({ goals });
    } catch (e) {
      fail(res, e);
    }
  });

  // ── Delete a client's own goal metric (demo clean-up) ─────────────────────
  // Safeguard: only metrics this portal actually created for this user (getOrCreate returned
  // is_metric_created = true) — recorded in data/portal-metrics.json. A metric that already existed in Tableau
  // (even if a goal was added to it) and any shared / default metric can never be deleted from the portal.
  const OWN_FILE = require('path').join(__dirname, '..', '..', 'data', 'portal-metrics.json');
  let ownMetrics = {};
  try {
    ownMetrics = JSON.parse(require('fs').readFileSync(OWN_FILE, 'utf8'));
  } catch {
    /* none yet */
  }
  // Re-read before every use: more than one portal process (dev server + another instance) can share this file,
  // and a stale in-memory copy would otherwise write deleted metrics back.
  const loadOwn = () => {
    try {
      ownMetrics = JSON.parse(require('fs').readFileSync(OWN_FILE, 'utf8'));
    } catch {
      /* keep what we have */
    }
    return ownMetrics;
  };
  const saveOwn = () => require('fs').writeFileSync(OWN_FILE, JSON.stringify(ownMetrics, null, 1));
  const clientDefinitionIds = () => new Set(Object.values(loadOwn()).flat().map((x) => x?.definitionId).filter(Boolean));
  const ownList = (user) => (loadOwn()[user.id] || []).map((x) => (typeof x === 'string' ? { metricId: x } : x));
  const ownIds = (user) => new Set(ownList(user).map((x) => x.metricId));
  const ownEntry = (user, id) => ownList(user).find((x) => x.metricId === id) || null;
  // Read (ownList re-loads the file) before assigning — `ownMetrics[user.id] = …ownList()` would write into the
  // object loadOwn just replaced, and the change would be lost.
  const rememberOwn = (user, entry) => {
    const next = [...ownList(user).filter((x) => x.metricId !== entry.metricId), entry];
    ownMetrics[user.id] = next;
    saveOwn();
  };
  const forgetOwn = (user, id) => {
    const next = ownList(user).filter((x) => x.metricId !== id);
    ownMetrics[user.id] = next;
    saveOwn();
  };
  // Pulse is the source of truth for a client's goal metrics: portal-metrics.json is local (gitignored, and wiped
  // whenever the server's disk is), so on its own a metric created in an earlier session can vanish from the portal
  // even though Pulse still has it. Re-adopt from Pulse every followed metric whose definition this portal created
  // for this user — the description we write on create, the " · <client>" name suffix, and the user as its last
  // editor — so it's listed, and can be deleted / reset, after signing out and back in.
  const PORTAL_MARK = 'created in the ALPA client portal.';
  async function syncOwnFromPulse(user, tenant) {
    const ctx = await pulse.metricContext(user, agentScope(tenant));
    const me = await pulse.me(user);
    const known = ownIds(user);
    const suffix = ` · ${tenant.clientName}`;
    for (const c of ctx) {
      const d = c.definition || {};
      const metricId = c.item.metadata.metric_id;
      if (known.has(metricId) || d.isDefaultMetric || !(c.goal || c.threshold)) continue;
      if (!d.description.endsWith(PORTAL_MARK) || !d.name.endsWith(suffix) || d.lastUpdatedUserId !== me.userId) continue;
      const m = goalsCfg.measures.find((x) => x.field === d.measureField);
      rememberOwn(user, { metricId, definitionId: c.item.metadata.definition_id, label: d.name.slice(0, -suffix.length), field: m?.field || d.measureField, percentile: Boolean(m?.percentile) });
      console.log(`↺ re-adopted ${user.email}'s Pulse goal metric "${d.name}" (${metricId})`);
    }
    return ctx;
  }

  function isOwnGoalMetric(m, user) {
    return Boolean(m && !m.is_default && ownIds(user).has(m.id));
  }
  // Deletes the client's own Pulse definition (which removes its metric and follows); legacy entries delete the metric.
  async function deleteOwnMetric(user, metricId) {
    const entry = ownEntry(user, metricId);
    if (!entry) throw Object.assign(new Error('Only metrics you created with a goal can be deleted.'), { status: 403 });
    const path = entry.definitionId ? `/pulse/definitions/${encodeURIComponent(entry.definitionId)}` : `/pulse/metrics/${encodeURIComponent(metricId)}`;
    await pulse.request(user, 'DELETE', path).catch((e) => {
      if (e.status !== 404) throw e; // already gone in Tableau — just forget it
    });
    forgetOwn(user, metricId);
    definitionsCache = null;
  }
  app.delete('/api/metrics/:metricId', requireUser, async (req, res) => {
    if (!ent(req.tenant).has('goals')) return res.status(403).json({ error: 'Goals are part of Premium.' });
    try {
      await deleteOwnMetric(req.user, req.params.metricId);
      pulse.resetContext(req.user);
      attentionCache.delete(attentionKey(req.user));
      saveAttention();
      activity.record(req.user, req.tenant, 'pulse-metric', { metricId: req.params.metricId, deleted: true });
      res.json({ ok: true });
    } catch (e) {
      fail(res, e, e.status || 502);
    }
  });
  // ── Owner reset: delete every demo-created Pulse metric across all portal users ──
  // Scans what each portal user follows (as that user), and picks the definitions made for the demo:
  //   • portal-made goal metrics (description ends "created in the ALPA client portal."), or
  //   • per-client metrics made by hand in Tableau — the definition is filtered to [Client Name].
  // Shared / unscoped metrics (the core Value Intelligence set, Transportation, Data 360) are never touched.
  // GET = dry run (what would be deleted); POST = delete. Owner only: users.json roles ["activity"].
  const isOwner = (user) => (user.roles || []).includes('activity');
  async function demoMetricInventory() {
    const defs = new Map(); // definitionId -> { id, name, reason, followers:Set, metricIds:Set, deleteAs }
    const errors = [];
    for (const u of store.users) {
      try {
        const { metric_groups = [] } = await pulse.request(u, 'GET', '/pulse/metrics:followedMetricsGroups');
        for (const m of metric_groups.flatMap((g) => g.metrics || [])) {
          let e = defs.get(m.definition_id);
          if (!e) {
            const r = await pulse.request(u, 'GET', `/pulse/definitions/${m.definition_id}`).catch(() => null);
            const d = r && (r.definition ?? r);
            if (!d?.metadata) continue;
            const scoped = (d.specification?.basic_specification?.filters || []).some((f) => f.field === CLIENT_FIELD);
            const portal = String(d.metadata.description || '').endsWith(PORTAL_MARK);
            e = { id: m.definition_id, name: d.metadata.name, reason: portal ? 'portal goal metric' : scoped ? 'client-scoped metric' : null, followers: new Set(), metricIds: new Set(), deleteAs: [] };
            defs.set(m.definition_id, e);
          }
          e.followers.add(u.email);
          e.metricIds.add(m.id);
          e.deleteAs.push(u);
        }
      } catch (err) {
        errors.push(`${u.email}: ${err.message.slice(0, 200)}`);
      }
    }
    return { targets: [...defs.values()].filter((d) => d.reason), kept: [...defs.values()].filter((d) => !d.reason), errors };
  }
  const describeDef = (d) => ({ id: d.id, name: d.name, reason: d.reason, followers: [...d.followers] });
  app.get('/api/admin/demo-metrics', requireUser, async (req, res) => {
    if (!isOwner(req.user)) return res.status(403).json({ error: 'Only the demo owner can reset Pulse metrics.' });
    try {
      const { targets, kept, errors } = await demoMetricInventory();
      res.json({ targets: targets.map(describeDef), kept: kept.map((d) => d.name).sort(), errors });
    } catch (e) {
      fail(res, e);
    }
  });
  app.post('/api/admin/demo-metrics/delete', requireUser, async (req, res) => {
    if (!isOwner(req.user)) return res.status(403).json({ error: 'Only the demo owner can reset Pulse metrics.' });
    try {
      const { targets, errors } = await demoMetricInventory();
      const deleted = [];
      const failed = [];
      for (const d of targets) {
        // Delete as a follower (portal users made their own); fall back to the next follower if Tableau refuses.
        let done = false;
        let last = null;
        for (const u of d.deleteAs) {
          try {
            await pulse.request(u, 'DELETE', `/pulse/definitions/${encodeURIComponent(d.id)}`);
            done = true;
            break;
          } catch (e) {
            if (e.status === 404) { done = true; break; }
            last = e;
          }
        }
        (done ? deleted : failed).push({ ...describeDef(d), ...(done ? {} : { error: last?.message?.slice(0, 300) }) });
        if (done) for (const u of d.deleteAs) for (const id of d.metricIds) forgetOwn(u, id);
      }
      for (const u of store.users) {
        pulse.resetContext(u);
        attentionCache.delete(attentionKey(u));
      }
      saveAttention();
      definitionsCache = null;
      activity.record(req.user, req.tenant, 'pulse-metric', { ownerReset: true, deleted: deleted.length, failed: failed.length });
      console.log(`🧹 owner reset by ${req.user.email}: deleted ${deleted.length}, failed ${failed.length}`);
      res.json({ ok: true, deleted, failed, errors });
    } catch (e) {
      fail(res, e);
    }
  });

  // Presenter clean-up: delete every metric the portal created for this client.
  app.post('/api/metrics/reset-goals', requireUser, async (req, res) => {
    try {
      await syncOwnFromPulse(req.user, req.tenant).catch((e) => console.warn(`⚠ goal-metric sync: ${e.message}`));
      const ids = [...ownIds(req.user)];
      const results = await Promise.all(
        ids.map((id) =>
          deleteOwnMetric(req.user, id).then(
            () => true,
            (e) => {
              if (e.status === 404) forgetOwn(req.user, id); // already gone in Tableau
              return e.status === 404;
            }
          )
        )
      );
      pulse.resetContext(req.user);
      attentionCache.delete(attentionKey(req.user));
      saveAttention();
      const deleted = results.filter(Boolean).length;
      activity.record(req.user, req.tenant, 'pulse-metric', { reset: true, deleted });
      res.json({ ok: true, deleted, failed: results.filter((x) => !x).length });
    } catch (e) {
      fail(res, e);
    }
  });

  app.post('/api/metrics/:metricId/follow', requireUser, async (req, res) => {
    try {
      const me = await pulse.me(req.user);
      await pulse.request(req.user, 'POST', '/pulse/subscriptions', { metric_id: req.params.metricId, follower: { user_id: me.userId } });
      pulse.resetContext(req.user);
      attentionCache.delete(attentionKey(req.user));
      saveAttention();
      activity.record(req.user, req.tenant, 'pulse-follow', { metricId: req.params.metricId, on: true });
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });
  app.delete('/api/metrics/:metricId/follow', requireUser, async (req, res) => {
    try {
      const me = await pulse.me(req.user);
      const subs = await pulse.request(req.user, 'GET', `/pulse/subscriptions?user_id=${me.userId}&metric_id=${encodeURIComponent(req.params.metricId)}`);
      const mine = (subs.subscriptions || []).find((s) => s.follower?.user_id === me.userId);
      if (!mine) return res.status(409).json({ error: 'You follow this metric through a group — ask your ALPA team to change group follows.' });
      await pulse.request(req.user, 'DELETE', `/pulse/subscriptions/${mine.id}`);
      pulse.resetContext(req.user);
      attentionCache.delete(attentionKey(req.user));
      saveAttention();
      activity.record(req.user, req.tenant, 'pulse-follow', { metricId: req.params.metricId, on: false });
      res.json({ ok: true });
    } catch (e) {
      fail(res, e);
    }
  });

  // ── Premium Industry Benchmarks (custom d3 page) ──────────────────────────
  // Queried with VizQL Data Service as the user, so row-level security applies; Premium is enforced here.
  app.get('/api/benchmarks', requireUser, async (req, res) => {
    const bc = cfg.benchmarks || {};
    if (!(bc.requires || ['benchmarks']).every((r) => ent(req.tenant).has(r))) {
      return res.status(403).json({ error: 'Industry Benchmarks are part of Premium.', price: bc.price || null });
    }
    try {
      const luid = await pulse.resolveDatasource(req.user, bc.datasource || cfg.authoring.datasources[0].name);
      const q = async (fields) => {
        const r = await pulse.vds(req.user, luid, fields);
        if (!r.ok) throw Object.assign(new Error(/VIZQL_DATA_API_ACCESS/.test(r.text) ? 'Your Tableau account needs API Access on this data source.' : `Tableau returned HTTP ${r.status}`), { status: r.status });
        return JSON.parse(r.text).data || [];
      };
      const month = { fieldCaption: 'Date', function: 'TRUNC_MONTH', fieldAlias: 'Month' };
      const avg = (f, alias) => ({ fieldCaption: f, function: 'AVG', fieldAlias: alias });
      const [byEngagement, kpis, vertical] = await Promise.all([
        // One row per contract provision (shown as the "engagements" on the page), sized by compensation paid.
        q([{ fieldCaption: 'Provision', fieldAlias: 'Engagement' }, month, avg('Peer Contract Percentile', 'Percentile'), avg('Peer Contract Target', 'Target'), { fieldCaption: 'Compensation Paid', function: 'SUM', fieldAlias: 'Value' }]),
        q([month, avg('Contract Compliance Rate', 'VRR'), avg('Compliance Standard', 'VRR Target'), avg('Contract Health Score', 'Health'), avg('Contract Health Target', 'Health Target'), avg('Pay Accuracy Rate', 'Cycle'), avg('Peer Contract Percentile', 'Percentile')]),
        q([{ fieldCaption: 'Airline Type', fieldAlias: 'Vertical' }])
      ]);
      // Synthetic data runs past today; only use months that have happened.
      const now = new Date();
      const cutoff = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const inPast = (r) => String(r.Month).slice(0, 7) < cutoff && r.Percentile != null; // complete, actual months only
      activity.record(req.user, req.tenant, 'report-view', { view: 'Industry Benchmarks' });
      res.json({
        vertical: vertical.map((v) => v.Vertical).filter(Boolean),
        engagements: byEngagement.filter(inPast).filter((r) => r.Value != null).map((r) => ({ engagement: r.Engagement, month: String(r.Month).slice(0, 7), percentile: r.Percentile, target: r.Target, value: r.Value })),
        kpis: kpis.filter(inPast).filter((r) => r.VRR != null).map((r) => ({ month: String(r.Month).slice(0, 7), vrr: r.VRR, vrrTarget: r['VRR Target'], health: r.Health, healthTarget: r['Health Target'], cycle: r.Cycle, cycleTarget: r['Cycle Target'], percentile: r.Percentile })).sort((a, b) => a.month.localeCompare(b.month))
      });
    } catch (e) {
      fail(res, e);
    }
  });

  // ── Share a mark selection to Slack ───────────────────────────────────────
  // Posts for real when SLACK_BOT_TOKEN is set; otherwise demo (recorded, not posted, fixed channel list).
  app.post('/api/actions/slack', requireUser, async (req, res) => {
    const { message, worksheet, view, rows, columns } = req.body || {};
    // Older clients send { channel }; the real integration sends { destination }.
    const destination = req.body?.destination || { type: 'channel', channel: req.body?.channel };
    if (!String(message || '').trim()) return res.status(400).json({ error: 'Write a message' });
    const n = Array.isArray(rows) ? rows.length : 0;
    const record = (channel, demo) =>
      activity.record(req.user, req.tenant, 'slack-share', { channel: String(channel).slice(0, 120), view: String(view || '').slice(0, 80), worksheet: String(worksheet || '').slice(0, 80), rows: n, ...(demo ? { demo: true } : {}) });

    if (!slack?.connected) {
      const channel = destination.channel;
      if (!store.demoSlackChannelsFor(req.tenant).includes(channel)) return res.status(400).json({ error: 'Choose a channel' });
      console.log(`→ [demo Slack] ${req.user.email} → ${channel}: "${String(message).slice(0, 200)}" (${worksheet}, ${n} rows)`);
      record(channel, true);
      return res.json({ ok: true, channel, label: channel, demo: true });
    }
    try {
      const refused = destination.type !== 'dm' && (await slackChannelRefusal(req.tenant, destination.channel));
      if (refused) return res.status(403).json({ error: refused });
      const from = await slack.sharer(req.user.slackEmail || req.user.email);
      const target = await slackTarget(req, destination, from);
      const { dest } = target;
      const safeRows = (Array.isArray(rows) ? rows : []).slice(0, 200).filter((r) => r && typeof r === 'object');
      const cols = (Array.isArray(columns) ? columns : []).map(String).slice(0, 20);
      const msg = slackLib.selectionMessage({ sharedBy: req.user.name, sharerId: from?.id, client: req.tenant.clientName, view: String(view || 'a dashboard').slice(0, 120), worksheet: String(worksheet || '').slice(0, 120), note: String(message).slice(0, 1000), mention: dest.mention, columns: cols, rows: safeRows });
      const top = await slackSend(target, from, req.user.name, msg);
      const permalink = await slack.permalink(dest.channel, top.ts);
      console.log(`→ Slack: ${req.user.email} shared a selection (${worksheet}, ${n} rows) to ${dest.label}`);
      record(dest.label, false);
      res.json({ ok: true, channel: dest.label, label: dest.label, permalink, sharerInSlack: Boolean(from), groupDm: dest.groupDm, asYou: Boolean(target.sendAs) });
    } catch (e) {
      console.error('slack selection error:', e.code || '', e.message);
      res.status(e.status || 502).json({ error: e.message });
    }
  });

  // ── Share a mark selection to Microsoft Teams (MOCKED: card built and recorded, nothing sent) ──
  app.post('/api/actions/teams', requireUser, (req, res) => {
    const { message, worksheet, view, rows, columns } = req.body || {};
    if (!String(message || '').trim()) return res.status(400).json({ error: 'Write a message' });
    try {
      const dest = teams.resolve(teams.directoryFor(req.tenant, store.users), req.body?.destination);
      const safeRows = (Array.isArray(rows) ? rows : []).slice(0, 200).filter((r) => r && typeof r === 'object');
      const card = teams.selectionCard({ sharedBy: req.user.name, client: req.tenant.clientName, view: String(view || 'a dashboard').slice(0, 120), worksheet: String(worksheet || '').slice(0, 120), note: String(message).slice(0, 1000), mention: dest.mention, columns: (Array.isArray(columns) ? columns : []).map(String).slice(0, 20), rows: safeRows, link: `${req.protocol}://${req.get('host')}/` });
      const item = teams.record({ kind: 'selection', from: req.user.email, tenant: req.tenant.id, to: dest.label, card });
      console.log(`→ [mock Teams] ${req.user.email} → ${dest.label}: selection (${worksheet}, ${safeRows.length} rows)`);
      activity.record(req.user, req.tenant, 'teams-share', { channel: dest.label.slice(0, 120), view: String(view || '').slice(0, 80), worksheet: String(worksheet || '').slice(0, 80), rows: safeRows.length, mock: true });
      res.json({ ok: true, mock: true, id: item.id, label: dest.label, card });
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message });
    }
  });

  // ── Signed share links (#3) ───────────────────────────────────────────────
  app.post('/api/links', requireUser, (req, res) => {
    const path = String(req.body?.path || '');
    if (!/^\/[A-Za-z0-9/_\-?=&%.+#]*$/.test(path) || path.startsWith('//')) return res.status(400).json({ error: 'Invalid link target' });
    const hours = cfg.links?.ttlHours || 72;
    const token = sign({ p: path, by: req.user.email, exp: Date.now() + hours * 3600 * 1000 });
    activity.record(req.user, req.tenant, 'share', { path });
    res.json({ url: `${req.protocol}://${req.get('host')}/l/${token}`, expiresAt: new Date(Date.now() + hours * 3600 * 1000).toISOString() });
  });
  // Opening a link: the recipient still signs in as themselves and sees only their own data (RLS).
  app.get('/l/:token', (req, res) => {
    const p = verify(req.params.token);
    if (!p) return res.redirect('/login?link=expired');
    res.redirect(`/login?next=${encodeURIComponent(p.p)}`);
  });

  // ── Build your own report (#8) ────────────────────────────────────────────
  app.get('/api/authoring/sources', requireUser, (req, res) => {
    const allowed = (cfg.authoring.requires || []).every((r) => ent(req.tenant).has(r));
    res.json({ allowed, datasources: allowed ? cfg.authoring.datasources.map(({ label }, i) => ({ id: i, label })) : [] });
  });
  app.get('/api/embed/authoring/:sourceId', requireUser, async (req, res) => {
    try {
      if (!(cfg.authoring.requires || []).every((r) => ent(req.tenant).has(r))) return res.status(403).json({ error: 'Building reports is part of Premium.' });
      const ds = cfg.authoring.datasources[Number(req.params.sourceId)];
      if (!ds) return res.status(404).json({ error: 'Unknown data source' });
      const j = await pulse.request(req.user, 'GET', `/datasources?filter=${encodeURIComponent(`name:eq:${ds.name}`)}`, null, { base: 'rest' });
      const d = j.datasources?.datasource?.[0];
      if (!d) throw new Error(`Data source "${ds.name}" not found`);
      const attributes = Object.fromEntries(Object.entries(req.user.attributes || {}).map(([k, v]) => [k, Array.isArray(v) ? v : [v]]));
      const minted = mintEmbedToken({
        clientId: env.clientId,
        secretId: env.secretId,
        secretValue: env.secretValue,
        username: req.user.email,
        attributes,
        ttlSeconds: env.ttl,
        scopes: ['tableau:views:embed', 'tableau:views:embed_authoring', 'tableau:content:read']
      });
      activity.record(req.user, req.tenant, 'authoring', { datasource: ds.label });
      res.json({ configured: true, src: `${env.server}/t/${env.site}/authoringNewWorkbook/${crypto.randomUUID()}/${d.contentUrl}`, token: minted.token, claims: minted.claims, label: ds.label });
    } catch (e) {
      fail(res, e);
    }
  });

  // ── Customize a template: open an existing ALPA dashboard in embedded web authoring ──
  // <tableau-authoring-viz> takes the view URL with /authoring/ instead of /views/ (same as the embedding playbook's
  // Edit Viz). Premium only (same entitlement as Build your own). The token carries the user's attributes, so
  // row-level security applies while editing. Saving uses "Save As" into a project the user can publish to,
  // so the ALPA template itself is never overwritten.
  const templateUrl = async (req, key) => {
    if (key.startsWith('library:')) {
      const view = (await libraryFor(req.user, req.tenant)).find((v) => v.id === key.slice(8));
      return view ? { src: view.embedUrl, title: view.name } : null;
    }
    const v = cfg.views[key];
    return v?.url && store.canAccessView(req.tenant, key) ? { src: v.url, title: v.title } : null;
  };
  app.get('/api/embed/customize/:key', requireUser, async (req, res) => {
    try {
      if (!(cfg.authoring.requires || []).every((r) => ent(req.tenant).has(r))) return res.status(403).json({ error: 'Customizing reports is part of Premium.' });
      const t = await templateUrl(req, req.params.key);
      if (!t) return res.status(403).json({ error: 'This report isn’t available to you.' });
      const attributes = Object.fromEntries(Object.entries(req.user.attributes || {}).map(([k, v]) => [k, Array.isArray(v) ? v : [v]]));
      const minted = mintEmbedToken({
        clientId: env.clientId,
        secretId: env.secretId,
        secretValue: env.secretValue,
        username: req.user.email,
        attributes,
        ttlSeconds: env.ttl,
        scopes: ['tableau:views:embed', 'tableau:views:embed_authoring', 'tableau:content:read']
      });
      activity.record(req.user, req.tenant, 'customize', { view: t.title });
      res.json({ configured: true, src: t.src.replace('/views/', '/authoring/'), title: t.title, token: minted.token, claims: minted.claims });
    } catch (e) {
      fail(res, e);
    }
  });

  // ── Data feeds (#9) ───────────────────────────────────────────────────────
  app.get('/api/feeds', requireUser, (req, res) => {
    const days = cfg.feeds.tokenDays || 30;
    res.json({
      feeds: cfg.feeds.items.map((f) => ({
        key: f.key,
        title: f.title,
        fields: f.fields.map((x) => x.fieldCaption),
        url: `${req.protocol}://${req.get('host')}/feeds/${f.key}.csv?token=${sign({ u: req.user.id, f: f.key, exp: Date.now() + days * 86400000 })}`,
        expiresAt: new Date(Date.now() + days * 86400000).toISOString()
      }))
    });
  });
  // Token-authenticated so Excel Power Query / Google Sheets can refresh it without a portal session.
  app.get('/feeds/:key.csv', async (req, res) => {
    const p = verify(req.query.token);
    const feed = cfg.feeds.items.find((f) => f.key === req.params.key);
    if (!p || !feed || p.f !== feed.key) return res.status(401).type('text').send('Feed link is invalid or expired. Generate a new one in the portal (Data feeds).');
    const user = store.findUserById(p.u);
    const tenant = store.tenantFor(user);
    if (!user || !tenant) return res.status(401).type('text').send('Unknown user');
    try {
      const luid = await pulse.resolveDatasource(user, feed.datasource);
      const r = await pulse.vds(user, luid, feed.fields);
      const text = r.text;
      if (!r.ok) {
        const msg = /VIZQL_DATA_API_ACCESS/.test(text)
          ? 'Your Tableau account needs the "API Access" capability on this data source to use data feeds.'
          : `Tableau returned HTTP ${r.status}`;
        return res.status(r.status === 403 ? 403 : 502).type('text').send(msg);
      }
      const rows = JSON.parse(text).data || [];
      const cols = rows.length ? Object.keys(rows[0]) : feed.fields.map((f) => f.fieldCaption);
      const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
      activity.record(user, tenant, 'feed', { feed: feed.key, rows: rows.length });
      res.type('text/csv').set('Content-Disposition', `inline; filename="${feed.key}.csv"`).send([cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n'));
    } catch (e) {
      res.status(502).type('text').send(e.message);
    }
  });
  return { warmAttention };
};
