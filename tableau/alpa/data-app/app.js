(function () {
  'use strict';
  // ALPA Retirement Contributions data app (Tableau viz extension). Settings written by build.py.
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
  function num(r, k) { var v = r[k]; return typeof v === 'number' ? v : parseFloat(v) || 0; }

  // ── State ──────────────────────────────────────────────────────────────────
  var rows = [];      // month × fleet × seat × base × contribution type
  var asOf = new Date();
  var filters = {};   // field -> value ('' = all)
  CFG.filters.forEach(function (f) { filters[f.field] = ''; });
  function keep(r) { for (var k in filters) if (filters[k] && r[k] !== filters[k]) return false; return true; }
  function setFilter(field, value) { filters[field] = filters[field] === value ? '' : value; render(); }
  function typeColor(t) { return CFG.types[t] || T.muted; }
  var DC = 'Employer DC Contribution';

  // ── Query (VizQL Data Service through the Extensions API, as the viewer: row-level security applies) ─
  function load(ds) {
    return ds.queryAsync({ fields: [
      { fieldCaption: CFG.date, function: 'TRUNC_MONTH', fieldAlias: 'Month' },
      { fieldCaption: 'Fleet' }, { fieldCaption: 'Seat' }, { fieldCaption: 'Fleet & Seat' }, { fieldCaption: 'Base' }, { fieldCaption: 'Contribution Type' },
      { fieldCaption: 'Contributions Paid', function: 'SUM', fieldAlias: 'Paid' },
      { fieldCaption: 'Contributions Due', function: 'SUM', fieldAlias: 'Due' },
      { fieldCaption: 'Eligible Earnings', function: 'SUM', fieldAlias: 'Eligible' },
      { fieldCaption: 'Premium Pay', function: 'SUM', fieldAlias: 'Premium' }
    ] }).then(function (res) {
      rows = extractData(res).map(function (r) { r.Month = ym(r.Month); return r; });
      asOf = new Date();
    });
  }

  // ── Derive what the page shows from the (filtered) rows ─────────────────────
  function model() {
    var f = rows.filter(keep);
    var all = Array.from(new Set(rows.map(function (r) { return r.Month; }))).sort();
    var current = all[all.length - 1];                    // today's month is still being collected
    var months = all.filter(function (m) { return m < current; }).slice(-24);
    var byMonth = months.map(function (m) {
      var o = { month: m, paid: 0, due: 0, dcPaid: 0, dcEligible: 0, type: {} };
      f.forEach(function (r) {
        if (r.Month !== m) return;
        var p = num(r, 'Paid'); o.paid += p; o.due += num(r, 'Due'); o.type[r['Contribution Type']] = (o.type[r['Contribution Type']] || 0) + p;
        if (r['Contribution Type'] === DC) { o.dcPaid += p; o.dcEligible += num(r, 'Eligible'); }
      });
      return o;
    });
    var last = byMonth[byMonth.length - 1], prev = byMonth[byMonth.length - 2];
    function gap(key, month) {
      var m = {};
      f.forEach(function (r) { if (r.Month !== month) return; var k = r[key]; m[k] = m[k] || { name: k, paid: 0, due: 0, short: 0, fleet: r.Fleet }; m[k].paid += num(r, 'Paid'); m[k].due += num(r, 'Due'); m[k].short = m[k].due - m[k].paid; });
      return m;
    }
    var seatNow = gap('Fleet & Seat', last && last.month), seatPrev = gap('Fleet & Seat', prev && prev.month);
    var seats = Object.keys(seatNow).map(function (k) { return { name: k, short: seatNow[k].short, change: seatNow[k].short - ((seatPrev[k] || {}).short || 0) }; }).sort(function (a, b) { return b.change - a.change; });
    var baseNow = gap('Base', last && last.month);
    var bases = Object.keys(baseNow).map(function (k) { return baseNow[k]; }).sort(function (a, b) { return b.short - a.short; });
    var typeNow = gap('Contribution Type', last && last.month), typePrev = gap('Contribution Type', prev && prev.month);
    var types = Object.keys(CFG.types).map(function (k) { var a = typeNow[k] || { paid: 0, due: 0, short: 0 }; return { name: k, paid: a.paid, due: a.due, short: a.short, rate: a.due ? a.paid / a.due : null, prevShort: (typePrev[k] || {}).short || 0 }; });
    return { byMonth: byMonth, last: last, prev: prev, seats: seats, bases: bases, types: types };
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  function card(title, sub) {
    var c = el('section', 'card'); var h = el('div', 'card-head');
    h.appendChild(el('h2', null, title)); if (sub) h.appendChild(el('span', 'muted', sub)); c.appendChild(h); return c;
  }
  function render() {
    var m = model();
    root.textContent = '';
    if (!m.last) { root.appendChild(el('p', 'muted', 'No retirement contribution rows for this selection.')); return; }
    var ratio = m.last.due ? m.last.paid / m.last.due : null;
    var short = m.last.due - m.last.paid;
    var under = ratio != null && ratio < 0.995;
    var dcRate = m.last.dcEligible ? m.last.dcPaid / m.last.dcEligible : null;
    var top = m.seats[0];

    var head = el('header', 'head'); var left = el('div');
    left.appendChild(el('div', 'kicker', CFG.kicker));
    var h1 = el('h1');
    h1.appendChild(document.createTextNode('Retirement contributions were '));
    h1.appendChild(el('span', under ? 'hl-bad' : 'hl-ok', under ? money(short) + ' short' : 'paid in full'));
    h1.appendChild(document.createTextNode(' in ' + mLong(m.last.month)));
    left.appendChild(h1);
    var lead = money(m.last.paid) + ' paid of ' + money(m.last.due) + ' the contract requires (' + pct(ratio, 1) + ')';
    if (dcRate != null) lead += '. Employer DC was paid at ' + pct(dcRate, 1) + ' of eligible earnings against ' + pct(CFG.dcRate) + ' in the contract';
    if (under && top && top.change > 0) lead += '. Biggest increase in the shortfall: ' + top.name + ' (' + signed(top.change, money) + ').';
    else lead += '.';
    left.appendChild(el('p', 'lead', lead));
    head.appendChild(left);
    var meta = el('div', 'asof');
    meta.appendChild(el('b', null, 'Live from Tableau'));
    meta.appendChild(el('span', null, 'Collected daily from payroll by MuleSoft · as of ' + asOf.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })));
    head.appendChild(meta);
    root.appendChild(head);

    var bar = el('div', 'filters');
    CFG.filters.forEach(function (fdef) {
      var grp = el('div', 'fgroup'); grp.appendChild(el('span', 'flabel', fdef.label));
      var values = Array.from(new Set(rows.map(function (r) { return r[fdef.field]; }))).filter(Boolean).sort();
      var others = rows.filter(function (r) { for (var k in filters) if (k !== fdef.field && filters[k] && r[k] !== filters[k]) return false; return true; });
      var live = new Set(others.map(function (r) { return r[fdef.field]; }));
      [''].concat(values).forEach(function (v) {
        var b = el('button', 'chip' + (filters[fdef.field] === v ? ' on' : '') + (v && !live.has(v) ? ' off' : ''), v || 'All');
        if (v && !live.has(v)) { b.disabled = true; b.title = 'No ' + v + ' pilots for this selection'; }
        b.type = 'button'; b.addEventListener('click', function () { filters[fdef.field] = v; render(); });
        grp.appendChild(b);
      });
      bar.appendChild(grp);
    });
    if (CFG.filters.some(function (f) { return filters[f.field]; })) {
      var reset = el('button', 'reset', 'Reset'); reset.type = 'button';
      reset.addEventListener('click', function () { CFG.filters.forEach(function (f) { filters[f.field] = ''; }); render(); });
      bar.appendChild(reset);
    }
    root.appendChild(bar);

    var kpis = el('div', 'kpis');
    function kpi(label, value, sub, badge) {
      var k = el('div', 'kpi'); var l = el('div', 'klabel', label);
      if (badge) l.appendChild(el('span', 'badge ' + badge[1], badge[0]));
      k.appendChild(l); k.appendChild(el('div', 'kvalue', value)); k.appendChild(el('div', 'ksub', sub)); kpis.appendChild(k);
    }
    kpi('Paid · ' + mShort(m.last.month), money(m.last.paid), pct(ratio, 1) + ' of what the contract requires', under ? ['Below contract', 'bad'] : ['In line', 'ok']);
    kpi('Shortfall · ' + mShort(m.last.month), money(short), m.prev ? money(m.prev.due - m.prev.paid) + ' in ' + mShort(m.prev.month) : '');
    kpi('Employer DC rate paid', pct(dcRate, 1), 'Contract: ' + pct(CFG.dcRate) + ' of all eligible earnings', dcRate != null && dcRate < CFG.dcRate - 0.001 ? ['Below 16%', 'bad'] : ['At contract', 'ok']);
    kpi('Required · ' + mShort(m.last.month), money(m.last.due), m.prev ? money(m.prev.due) + ' the month before' : '');
    root.appendChild(kpis);

    var r1 = el('div', 'row r-2-1');
    var hist = card('Contributions paid vs what the contract requires', m.byMonth.length + ' months · dashed line = required');
    hist.appendChild(historyChart(m.byMonth));
    hist.appendChild(legend());
    r1.appendChild(hist);
    var tc = card('By contribution type', mShort(m.last.month));
    tc.appendChild(table(['Type', 'Paid', 'Required', 'Short'], m.types.map(function (t) {
      return { cells: [typeCell(t.name), money(t.paid), money(t.due), { text: t.short > 1000 ? money(t.short) : '—', cls: t.short > 1000 ? 'bad' : '' }], on: function () {}, active: false };
    })));
    tc.appendChild(el('p', 'note', 'The contract requires the employer DC contribution on all eligible earnings, including premium pay.'));
    r1.appendChild(tc);
    root.appendChild(r1);

    var r2 = el('div', 'row r-1-1');
    var drv = card('What’s driving the shortfall', mShort(m.last.month) + ' vs ' + (m.prev ? mShort(m.prev.month) : '') + ' by fleet & seat');
    drv.appendChild(divergingBars(m.seats.map(function (s) { return { name: s.name, change: s.change, cost: s.short }; })));
    r2.appendChild(drv);
    var bc = card('Shortfall by base', mShort(m.last.month) + ' · click to focus');
    bc.appendChild(hbars(m.bases, function (d) { return filters.Base === d.name ? T.accent : T.ink; }, money, function (d) { setFilter('Base', d.name); }, 'short', 2));
    r2.appendChild(bc);
    root.appendChild(r2);
  }

  function typeCell(name) {
    var w = el('span', 'prov'); var d = el('i', 'dot'); d.style.background = typeColor(name);
    w.appendChild(d); w.appendChild(document.createTextNode(name)); return w;
  }
  function legend() {
    var l = el('div', 'legend');
    Object.keys(CFG.types).forEach(function (p) {
      var b = el('span', 'chip small'); var d = el('i', 'dot'); d.style.background = typeColor(p); b.appendChild(d); b.appendChild(document.createTextNode(p)); l.appendChild(b);
    });
    l.appendChild(el('span', 'budget-key', 'Required by the contract'));
    return l;
  }
  function historyChart(rowsM) {
    var w = Math.floor((root.clientWidth - 44 - 12) * 1.75 / 2.75) - 34, h = 250, pl = 56, pr = 8, pt = 10, pb = 26;
    var max = Math.max.apply(null, rowsM.map(function (r) { return Math.max(r.paid, r.due); }).concat([1])) * 1.08;
    var bw = (w - pl - pr) / rowsM.length;
    function y(v) { return pt + (1 - v / max) * (h - pt - pb); }
    var s = svg('svg', { viewBox: '0 0 ' + w + ' ' + h, width: w, height: h, role: 'img' });
    [0, 1, 2, 3].forEach(function (i) {
      var v = max / 3.24 * i; s.appendChild(svg('line', { x1: pl, x2: w - pr, y1: y(v), y2: y(v), stroke: T.line }));
      s.appendChild(svg('text', { x: pl - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 10, fill: T.muted }, money(v)));
    });
    var order = Object.keys(CFG.types).slice().reverse();
    rowsM.forEach(function (r, i) {
      var acc = 0;
      order.forEach(function (p) {
        var v = r.type[p] || 0; if (!v) return;
        var y0 = y(acc); acc += v;
        var rect = svg('rect', { x: pl + i * bw + 2, width: Math.max(1, bw - 4), y: y(acc), height: Math.max(0, y0 - y(acc)), fill: typeColor(p), 'class': 'mark' });
        rect.appendChild(svg('title', {}, mShort(r.month) + ' · ' + p + ': ' + money(v)));
        s.appendChild(rect);
      });
      if (r.due - r.paid > r.due * 0.005) s.appendChild(svg('circle', { cx: pl + i * bw + bw / 2, cy: y(r.due) - 6, r: 2.6, fill: T.bad }));
      if ((i % 3 === 0 && i < rowsM.length - 2) || i === rowsM.length - 1) s.appendChild(svg('text', { x: pl + i * bw + bw / 2, y: h - 8, 'text-anchor': 'middle', 'font-size': 10, fill: T.muted }, mShort(r.month)));
    });
    var d = rowsM.map(function (r, i) { return (i ? 'L' : 'M') + (pl + i * bw) + ',' + y(r.due) + 'H' + (pl + (i + 1) * bw); }).join('');
    s.appendChild(svg('path', { d: d, fill: 'none', stroke: T.ink, 'stroke-width': 1.6, 'stroke-dasharray': '4 3' }));
    var lastR = rowsM[rowsM.length - 1];
    if (lastR && lastR.due) s.appendChild(svg('text', { x: w - pr - 2, y: y(lastR.due) - 14, 'text-anchor': 'end', 'font-size': 11, 'font-weight': 700, fill: lastR.paid < lastR.due * 0.995 ? T.bad : T.ink }, pct(lastR.paid / lastR.due, 1) + ' of required'));
    return s;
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
    var w = colW(2), rh = 26, pl = Math.min(150, Math.floor(w * 0.3)), pr = 190, h = items.length * rh + 6;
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
      s.appendChild(svg('text', { x: (up ? mid + len : mid) + 6, y: y + 16, 'font-size': 11, 'font-weight': key ? 800 : 400, fill: key ? T.bad : T.muted }, money(d.cost) + ' short (' + signed(d.change, money) + ')'));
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
    root.appendChild(el('p', 'muted', 'Loading retirement contributions from Tableau…'));
    tableau.extensions.initializeAsync().then(getDataSources).then(function (list) {
      var ds = findDataSource(list);
      if (!ds) { renderError('no data source found in the workbook'); return; }
      return load(ds).then(function () { render(); var t; window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(render, 150); }); });
    }).catch(function (err) { renderError((err && (err.message || err.errorCode)) || String(err)); });
  }
  boot();
})();
