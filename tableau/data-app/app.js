(function () {
  'use strict';
  // ── Per-demo settings (written by build.py) ────────────────────────────────
  var CFG = /*CFG*/{}/*END*/;
  var T = CFG.theme;
  var root = document.getElementById('app');
  var SVGNS = 'http://www.w3.org/2000/svg';

  function extractData(result) { return result && Array.isArray(result.data) ? result.data : []; }
  function getDataSources() {
    var wb = tableau.extensions.workbook;
    if (wb && typeof wb.getAllDataSourcesAsync === 'function') return wb.getAllDataSourcesAsync();
    var wc = tableau.extensions.worksheetContent;
    if (wc && wc.worksheet && typeof wc.worksheet.getDataSourcesAsync === 'function') return wc.worksheet.getDataSourcesAsync();
    return Promise.resolve([]);
  }
  function findDataSource(list) {
    var found = null;
    (list || []).forEach(function (ds) { if (ds && ds.name === CFG.caption) found = ds; });
    return found || ((list && list.length) ? list[0] : null);
  }
  function renderError(msg) {
    root.textContent = '';
    var p = el('p', 'error', 'Live query unavailable: ' + msg);
    root.appendChild(p);
  }

  // ── Small DOM / format helpers (safe DOM only) ─────────────────────────────
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function svg(tag, attrs, text) { var e = document.createElementNS(SVGNS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; }
  function money(v) { if (v == null || isNaN(v)) return '—'; var a = Math.abs(v), s = v < 0 ? '-' : ''; return a >= 1e6 ? s + '$' + (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? s + '$' + (a / 1e3).toFixed(1) + 'K' : s + '$' + Math.round(a).toLocaleString('en-US'); }
  function tokens(v) { return v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : Math.round(v).toLocaleString('en-US'); }
  function pct(v, d) { return v == null || !isFinite(v) ? '—' : (v * 100).toFixed(d == null ? 0 : d) + '%'; }
  function signed(v, fmt) { return (v >= 0 ? '+' : '') + fmt(v); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function ym(v) { return String(v).slice(0, 7); }
  function mShort(m) { return MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(2, 4); }
  function mLong(m) { return LONG[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }
  function dLong(d) { var x = new Date(String(d).slice(0, 10) + 'T00:00:00Z'); return x.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }); }
  function provColor(p) { return CFG.providers[p] || T.muted; }
  function num(r, k) { var v = r[k]; return typeof v === 'number' ? v : parseFloat(v) || 0; }

  // ── State ──────────────────────────────────────────────────────────────────
  var rows = [];      // month × provider × application × model × group
  var days = [];      // last days × provider × connector × group
  var asOf = new Date();
  var filters = {};   // field -> value ('' = all)
  CFG.filters.forEach(function (f) { filters[f.field] = ''; });

  function keep(r) {
    for (var k in filters) if (filters[k] && r[k] !== filters[k]) return false;
    return true;
  }
  function setFilter(field, value) {
    filters[field] = filters[field] === value ? '' : value;
    render();
  }

  // ── Queries (VizQL Data Service through the Extensions API, as the viewer) ─
  function load(ds) {
    var G = CFG.filters.map(function (f) { return { fieldCaption: f.field }; });
    var dims = [{ fieldCaption: 'Application' }, { fieldCaption: 'Model' }];
    if (!CFG.filters.some(function (f) { return f.field === 'Provider'; })) dims.push({ fieldCaption: 'Provider' });
    var monthly = ds.queryAsync({ fields: [{ fieldCaption: CFG.date, function: 'TRUNC_MONTH', fieldAlias: 'Month' }].concat(G, dims, [
      { fieldCaption: 'Cost', function: 'SUM', fieldAlias: 'Cost' },
      { fieldCaption: 'AI Budget', function: 'SUM', fieldAlias: 'Budget' },
      { fieldCaption: 'Total Tokens', function: 'SUM', fieldAlias: 'Tokens' }
    ]) });
    var dayFields = [{ fieldCaption: CFG.date, function: 'TRUNC_DAY', fieldAlias: 'Day' }, { fieldCaption: 'Collected Via', fieldAlias: 'Connector' }].concat(G);
    if (!CFG.filters.some(function (f) { return f.field === 'Provider'; })) dayFields.push({ fieldCaption: 'Provider' });
    dayFields = dayFields.concat([
      { fieldCaption: 'Total Tokens', function: 'SUM', fieldAlias: 'Tokens' },
      { fieldCaption: 'Requests', function: 'SUM', fieldAlias: 'Requests' },
      { fieldCaption: 'Cost', function: 'SUM', fieldAlias: 'Cost' }
    ]);
    var daily = ds.queryAsync({ fields: dayFields, filters: [{ field: { fieldCaption: CFG.date }, filterType: 'DATE', periodType: 'DAYS', dateRangeType: 'LASTN', rangeN: 10 }] })
      .catch(function () { return ds.queryAsync({ fields: dayFields }); });
    return Promise.all([monthly, daily]).then(function (res) {
      rows = extractData(res[0]).map(function (r) { r.Month = ym(r.Month); return r; });
      days = extractData(res[1]).map(function (r) { r.Day = String(r.Day).slice(0, 10); return r; });
      asOf = new Date();
    });
  }

  // ── Derive everything the page shows from the (filtered) rows ──────────────
  function model() {
    var f = rows.filter(keep);
    var allMonths = rows.map(function (r) { return r.Month; }).sort();
    var partial = allMonths[allMonths.length - 1];       // the current month is still being collected
    var months = Array.from(new Set(allMonths)).filter(function (m) { return m < partial; }).sort().slice(-24);
    var byMonth = months.map(function (m) {
      var o = { month: m, cost: 0, budget: 0, tokens: 0, prov: {} };
      f.forEach(function (r) { if (r.Month !== m) return; var c = num(r, 'Cost'); o.cost += c; o.budget += num(r, 'Budget'); o.tokens += num(r, 'Tokens'); o.prov[r.Provider] = (o.prov[r.Provider] || 0) + c; });
      return o;
    });
    var last = byMonth[byMonth.length - 1], prev = byMonth[byMonth.length - 2], yearAgo = byMonth.length >= 13 ? byMonth[byMonth.length - 13] : null;
    function sumBy(key, month) {
      var m = {};
      f.forEach(function (r) { if (r.Month !== month) return; var k = r[key]; m[k] = m[k] || { name: k, cost: 0, tokens: 0, provider: r.Provider }; m[k].cost += num(r, 'Cost'); m[k].tokens += num(r, 'Tokens'); });
      return m;
    }
    var provNow = sumBy('Provider', last && last.month), provPrev = sumBy('Provider', prev && prev.month);
    var providers = Object.keys(CFG.providers).map(function (p) {
      var a = provNow[p] || { cost: 0, tokens: 0 }, b = provPrev[p];
      return { name: p, cost: a.cost, tokens: a.tokens, perM: a.tokens ? a.cost / (a.tokens / 1e6) : null, change: b && b.cost ? a.cost / b.cost - 1 : null };
    });
    var appNow = sumBy('Application', last && last.month), appPrev = sumBy('Application', prev && prev.month);
    var apps = Object.keys(appNow).map(function (k) { return { name: k, cost: appNow[k].cost, change: appNow[k].cost - ((appPrev[k] || {}).cost || 0) }; }).sort(function (a, b) { return b.change - a.change; });
    var modelsNow = sumBy('Model', last && last.month);
    var models = Object.keys(modelsNow).map(function (k) { return modelsNow[k]; }).sort(function (a, b) { return b.cost - a.cost; });
    var g = CFG.filters.filter(function (x) { return x.field !== 'Provider'; })[0];
    var groups = [];
    if (g) { var gNow = sumBy(g.field, last && last.month); groups = Object.keys(gNow).map(function (k) { return gNow[k]; }).sort(function (a, b) { return b.cost - a.cost; }); }
    var df = days.filter(keep);
    var lastDay = df.map(function (r) { return r.Day; }).sort().pop();
    var snap = {};
    df.forEach(function (r) { if (r.Day !== lastDay) return; var p = r.Provider; snap[p] = snap[p] || { name: p, connector: r.Connector, tokens: 0, requests: 0, cost: 0 }; snap[p].tokens += num(r, 'Tokens'); snap[p].requests += num(r, 'Requests'); snap[p].cost += num(r, 'Cost'); });
    var snapshot = Object.keys(CFG.providers).map(function (p) { return snap[p]; }).filter(Boolean);
    return { byMonth: byMonth, last: last, prev: prev, yearAgo: yearAgo, providers: providers, apps: apps, models: models, groups: groups, group: g, snapshot: snapshot, lastDay: lastDay };
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  function card(title, sub) {
    var c = el('section', 'card');
    var h = el('div', 'card-head');
    h.appendChild(el('h2', null, title));
    if (sub) h.appendChild(el('span', 'muted', sub));
    c.appendChild(h);
    return c;
  }

  function render() {
    var m = model();
    root.textContent = '';
    if (!m.last) { root.appendChild(el('p', 'muted', 'No AI usage rows for this selection.')); return; }
    var ratio = m.last.budget ? m.last.cost / m.last.budget : null;
    var over = ratio != null && ratio > 1;
    var mom = m.prev && m.prev.cost ? m.last.cost / m.prev.cost - 1 : null;
    var top = m.apps[0];

    // Headline — the answer first.
    var head = el('header', 'head');
    var left = el('div');
    left.appendChild(el('div', 'kicker', CFG.kicker));
    var h1 = el('h1');
    h1.appendChild(document.createTextNode('AI token spend was '));
    h1.appendChild(el('span', over ? 'hl-bad' : 'hl-ok', over ? pct(ratio - 1) + ' over budget' : pct(ratio) + ' of budget'));
    h1.appendChild(document.createTextNode(' in ' + mLong(m.last.month)));
    left.appendChild(h1);
    var lead = money(m.last.cost) + ' against a ' + money(m.last.budget) + ' budget';
    if (mom != null) lead += ', ' + (mom >= 0 ? 'up ' : 'down ') + pct(Math.abs(mom)) + ' on ' + LONG[+m.prev.month.slice(5, 7) - 1];
    if (top && top.change > 0) lead += '. Biggest increase: ' + top.name + ' (' + signed(top.change, money) + ').';
    else lead += '.';
    left.appendChild(el('p', 'lead', lead));
    head.appendChild(left);
    var meta = el('div', 'asof');
    meta.appendChild(el('b', null, 'Live from Tableau'));
    meta.appendChild(el('span', null, 'Collected daily by MuleSoft · as of ' + asOf.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })));
    head.appendChild(meta);
    root.appendChild(head);

    // Filters — clickable chips; charts below also set them.
    var bar = el('div', 'filters');
    CFG.filters.forEach(function (fdef) {
      var grp = el('div', 'fgroup');
      grp.appendChild(el('span', 'flabel', fdef.label));
      var values = Array.from(new Set(rows.map(function (r) { return r[fdef.field]; }))).filter(Boolean).sort();
      var others = rows.filter(function (r) { for (var k in filters) if (k !== fdef.field && filters[k] && r[k] !== filters[k]) return false; return true; });
      var live = new Set(others.map(function (r) { return r[fdef.field]; }));
      [''].concat(values).forEach(function (v) {
        var b = el('button', 'chip' + (filters[fdef.field] === v ? ' on' : '') + (v && !live.has(v) ? ' off' : ''), v || 'All');
        if (v && !live.has(v)) { b.disabled = true; b.title = 'No ' + v + ' spend for this selection'; }
        if (fdef.field === 'Provider' && v) { var dot = el('i', 'dot'); dot.style.background = provColor(v); b.insertBefore(dot, b.firstChild); }
        b.type = 'button';
        b.addEventListener('click', function () { filters[fdef.field] = v; render(); });
        grp.appendChild(b);
      });
      bar.appendChild(grp);
    });
    var any = CFG.filters.some(function (f) { return filters[f.field]; });
    if (any) {
      var reset = el('button', 'reset', 'Reset');
      reset.type = 'button';
      reset.addEventListener('click', function () { CFG.filters.forEach(function (f) { filters[f.field] = ''; }); render(); });
      bar.appendChild(reset);
    }
    root.appendChild(bar);

    // KPIs
    var kpis = el('div', 'kpis');
    function kpi(label, value, sub, badge) {
      var k = el('div', 'kpi');
      var l = el('div', 'klabel', label);
      if (badge) l.appendChild(el('span', 'badge ' + badge[1], badge[0]));
      k.appendChild(l); k.appendChild(el('div', 'kvalue', value)); k.appendChild(el('div', 'ksub', sub));
      kpis.appendChild(k);
    }
    kpi('AI spend · ' + mShort(m.last.month), money(m.last.cost), pct(ratio) + ' of ' + money(m.last.budget) + ' budget', over ? ['Over budget', 'bad'] : ['Within budget', 'ok']);
    kpi('Month over month', mom == null ? '—' : signed(mom, function (v) { return pct(v); }), m.prev ? money(m.prev.cost) + ' in ' + mShort(m.prev.month) : '');
    var yoy = m.yearAgo && m.yearAgo.cost ? m.last.cost / m.yearAgo.cost - 1 : null;
    kpi('Year over year', yoy == null ? '—' : signed(yoy, function (v) { return pct(v); }), m.yearAgo ? money(m.yearAgo.cost) + ' in ' + mShort(m.yearAgo.month) : 'Needs a year of history');
    kpi('Tokens · ' + mShort(m.last.month), tokens(m.last.tokens), m.prev ? tokens(m.prev.tokens) + ' the month before' : '');
    root.appendChild(kpis);

    // Row 1: history + today's snapshot
    var r1 = el('div', 'row r-2-1');
    var hist = card('Monthly spend vs budget', m.byMonth.length + ' months · click a provider to focus');
    hist.appendChild(historyChart(m.byMonth));
    hist.appendChild(legend());
    r1.appendChild(hist);
    var snapC = card('Latest daily snapshot', m.lastDay ? dLong(m.lastDay) + ' · via MuleSoft' : '');
    snapC.appendChild(table(['Provider', 'Tokens', 'Requests', 'Cost'], m.snapshot.map(function (s) {
      return { cells: [provCell(s.name, s.connector), tokens(s.tokens), Math.round(s.requests).toLocaleString('en-US'), money(s.cost)], on: function () { setFilter('Provider', s.name); }, active: filters.Provider === s.name };
    })));
    snapC.appendChild(el('p', 'note', 'One day on its own answers “what did we use today?” — kept every day, it becomes the history on the left.'));
    r1.appendChild(snapC);
    root.appendChild(r1);

    // Row 2: drivers + models
    var r2 = el('div', 'row r-1-1');
    var drv = card('What’s driving the change', mShort(m.last.month) + ' vs ' + (m.prev ? mShort(m.prev.month) : '') + ' by application');
    drv.appendChild(divergingBars(m.apps));
    r2.appendChild(drv);
    var mod = card('Spend by model', mShort(m.last.month) + ' · colored by provider');
    mod.appendChild(hbars(m.models.slice(0, 8), function (d) { return provColor(d.provider); }, money, function (d) { setFilter('Provider', d.provider); }));
    r2.appendChild(mod);
    root.appendChild(r2);

    // Row 3: providers + groups + cost per 1M
    var r3 = el('div', 'row r-3');
    var pc = card('Compare providers', mShort(m.last.month));
    pc.appendChild(table(['Provider', 'Spend', 'vs prior', 'Tokens'], m.providers.map(function (p) {
      return { cells: [provCell(p.name), money(p.cost), { text: p.change == null ? '—' : signed(p.change, function (v) { return pct(v); }), cls: p.change > 0.1 ? 'bad' : '' }, tokens(p.tokens)], on: function () { setFilter('Provider', p.name); }, active: filters.Provider === p.name };
    })));
    r3.appendChild(pc);
    if (m.group) {
      var gc = card('Spend by ' + m.group.label.toLowerCase(), mShort(m.last.month) + ' · click to focus');
      gc.appendChild(hbars(m.groups, function (d) { return filters[m.group.field] === d.name ? T.accent : T.ink; }, money, function (d) { setFilter(m.group.field, d.name); }, 'cost', 3));
      r3.appendChild(gc);
    }
    var cm = card('Cost per 1M tokens', mShort(m.last.month));
    cm.appendChild(hbars(m.providers.filter(function (p) { return p.perM != null; }).sort(function (a, b) { return b.perM - a.perM; }), function (d) { return provColor(d.name); }, function (v) { return '$' + v.toFixed(2); }, function (d) { setFilter('Provider', d.name); }, 'perM', 3));
    r3.appendChild(cm);
    root.appendChild(r3);
  }

  function provCell(name, sub) {
    var w = el('span', 'prov');
    var d = el('i', 'dot'); d.style.background = provColor(name);
    w.appendChild(d); w.appendChild(document.createTextNode(name));
    if (sub) w.appendChild(el('small', null, sub));
    return w;
  }
  function legend() {
    var l = el('div', 'legend');
    Object.keys(CFG.providers).forEach(function (p) {
      var b = el('button', 'chip small' + (filters.Provider === p ? ' on' : ''));
      b.type = 'button';
      var d = el('i', 'dot'); d.style.background = provColor(p); b.appendChild(d); b.appendChild(document.createTextNode(p));
      b.addEventListener('click', function () { setFilter('Provider', p); });
      l.appendChild(b);
    });
    var bud = el('span', 'budget-key', 'AI budget'); l.appendChild(bud);
    return l;
  }
  function table(headers, items) {
    var t = el('table');
    var tr = el('tr'); headers.forEach(function (h, i) { tr.appendChild(el('th', i ? 'num' : null, h)); });
    var th = el('thead'); th.appendChild(tr); t.appendChild(th);
    var tb = el('tbody');
    items.forEach(function (it) {
      var row = el('tr', 'click' + (it.active ? ' active' : ''));
      it.cells.forEach(function (c, i) {
        var td = el('td', i ? 'num' : null);
        if (c && c.nodeType) td.appendChild(c); else if (c && typeof c === 'object') { td.textContent = c.text; if (c.cls) td.className += ' ' + c.cls; } else td.textContent = c;
        row.appendChild(td);
      });
      row.addEventListener('click', it.on);
      tb.appendChild(row);
    });
    t.appendChild(tb);
    return t;
  }
  function historyChart(rowsM) {
    var w = Math.floor((root.clientWidth - 44 - 12) * 1.75 / 2.75) - 34, h = 250, pl = 50, pr = 8, pt = 10, pb = 26;
    var max = Math.max.apply(null, rowsM.map(function (r) { return Math.max(r.cost, r.budget); }).concat([1])) * 1.08;
    var bw = (w - pl - pr) / rowsM.length;
    function y(v) { return pt + (1 - v / max) * (h - pt - pb); }
    var s = svg('svg', { viewBox: '0 0 ' + w + ' ' + h, width: w, height: h, role: 'img' });
    [0, 1, 2, 3].forEach(function (i) {
      var v = max / 3.24 * i; s.appendChild(svg('line', { x1: pl, x2: w - pr, y1: y(v), y2: y(v), stroke: T.line }));
      s.appendChild(svg('text', { x: pl - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 10, fill: T.muted }, money(v)));
    });
    var order = Object.keys(CFG.providers).slice().reverse();
    rowsM.forEach(function (r, i) {
      var acc = 0;
      order.forEach(function (p) {
        var v = r.prov[p] || 0; if (!v) return;
        var y0 = y(acc); acc += v;
        var rect = svg('rect', { x: pl + i * bw + 2, width: Math.max(1, bw - 4), y: y(acc), height: Math.max(0, y0 - y(acc)), fill: provColor(p), opacity: filters.Provider && filters.Provider !== p ? 0.25 : 1, 'class': 'mark' });
        rect.appendChild(svg('title', {}, mShort(r.month) + ' · ' + p + ': ' + money(v)));
        rect.addEventListener('click', function () { setFilter('Provider', p); });
        s.appendChild(rect);
      });
      if (r.cost > r.budget && r.budget) s.appendChild(svg('circle', { cx: pl + i * bw + bw / 2, cy: y(r.cost) - 6, r: 2.6, fill: T.bad }));
      if (i % 3 === 0 || i === rowsM.length - 1) s.appendChild(svg('text', { x: pl + i * bw + bw / 2, y: h - 8, 'text-anchor': 'middle', 'font-size': 10, fill: T.muted }, mShort(r.month)));
    });
    var d = rowsM.map(function (r, i) { return (i ? 'L' : 'M') + (pl + i * bw) + ',' + y(r.budget) + 'H' + (pl + (i + 1) * bw); }).join('');
    s.appendChild(svg('path', { d: d, fill: 'none', stroke: T.ink, 'stroke-width': 1.6, 'stroke-dasharray': '4 3' }));
    var lastR = rowsM[rowsM.length - 1];
    if (lastR && lastR.budget) s.appendChild(svg('text', { x: w - pr - 2, y: Math.min(y(lastR.cost), y(lastR.budget)) - 14, 'text-anchor': 'end', 'font-size': 11, 'font-weight': 700, fill: lastR.cost > lastR.budget ? T.bad : T.ink }, pct(lastR.cost / lastR.budget) + ' of budget'));
    return s;
  }
  function colW(n) { return Math.max(300, Math.floor((root.clientWidth - 44 - 12 * (n - 1)) / n) - 34); }
  function hbars(items, color, fmt, onClick, key, n) {
    key = key || 'cost';
    var w = colW(n || 2), rh = 26, pl = 170, pr = 64, h = items.length * rh + 6;
    var max = Math.max.apply(null, items.map(function (d) { return d[key]; }).concat([1]));
    var s = svg('svg', { viewBox: '0 0 ' + w + ' ' + h, width: w, height: h, role: 'img' });
    items.forEach(function (d, i) {
      var y = 3 + i * rh, bw = (w - pl - pr) * d[key] / max;
      var g = svg('g', { 'class': 'mark' });
      g.appendChild(svg('text', { x: pl - 8, y: y + 16, 'text-anchor': 'end', 'font-size': 11.5, fill: T.ink }, d.name.length > 26 ? d.name.slice(0, 25) + '…' : d.name));
      g.appendChild(svg('rect', { x: pl, y: y + 4, width: Math.max(1, bw), height: rh - 10, rx: 3, fill: color(d) }));
      g.appendChild(svg('text', { x: pl + bw + 6, y: y + 16, 'font-size': 11, fill: T.muted }, fmt(d[key])));
      g.addEventListener('click', function () { onClick(d); });
      s.appendChild(g);
    });
    return s;
  }
  function divergingBars(items) {
    var w = colW(2), rh = 26, pl = Math.min(190, Math.floor(w * 0.36)), pr = 130, h = items.length * rh + 6;
    var maxPos = Math.max.apply(null, items.map(function (d) { return d.change; }).concat([0]));
    var maxNeg = Math.max.apply(null, items.map(function (d) { return -d.change; }).concat([0]));
    var scale = (w - pl - pr - 10) / ((maxPos + maxNeg) || 1);
    var mid = pl + 10 + maxNeg * scale;
    var s = svg('svg', { viewBox: '0 0 ' + w + ' ' + h, width: w, height: h, role: 'img' });
    s.appendChild(svg('line', { x1: mid, x2: mid, y1: 0, y2: h, stroke: T.line }));
    items.forEach(function (d, i) {
      var y = 3 + i * rh, len = Math.abs(d.change) * scale, up = d.change >= 0, key = i === 0 && d.change > 0;
      var name = d.name.length > 24 ? d.name.slice(0, 23) + '…' : d.name;
      s.appendChild(svg('text', { x: pl - 4, y: y + 16, 'text-anchor': 'end', 'font-size': 11.5, 'font-weight': key ? 800 : 400, fill: T.ink }, name));
      s.appendChild(svg('rect', { x: up ? mid : mid - len, y: y + 4, width: Math.max(1, len), height: rh - 10, rx: 3, fill: key ? T.bad : up ? T.ink : T.muted }));
      s.appendChild(svg('text', { x: (up ? mid + len : mid) + 6, y: y + 16, 'font-size': 11, 'font-weight': key ? 800 : 400, fill: key ? T.bad : T.muted }, signed(d.change, money) + ' · ' + money(d.cost)));
    });
    return s;
  }

  function applyTheme() {
    var r = document.documentElement.style;
    for (var k in T) r.setProperty('--' + k, T[k]);
  }

  function boot() {
    if (!window.tableau || !tableau.extensions) { renderError('Extensions API not loaded'); return; }
    if (!root) return;
    applyTheme();
    root.appendChild(el('p', 'muted', 'Loading AI usage from Tableau…'));
    tableau.extensions.initializeAsync().then(getDataSources).then(function (list) {
      var ds = findDataSource(list);
      if (!ds) { renderError('no data source found in the workbook'); return; }
      return load(ds).then(function () { render(); var t; window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(render, 150); }); });
    }).catch(function (err) { renderError((err && (err.message || err.errorCode)) || String(err)); });
  }
  boot();
})();
