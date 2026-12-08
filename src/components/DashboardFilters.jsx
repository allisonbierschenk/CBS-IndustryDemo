// ALPA-styled filter bar that drives the embedded dashboard's own categorical filters.
//  • Options come from Tableau: each filter's *relevant* domain (respects row-level security and the
//    other filters, so Engagement Type narrows to the selected Service Line).
//  • Selecting applies the filter with dashboard.applyFilterAsync — one call for every worksheet that has it.
//  • A Tableau 'filterchanged' listener keeps the dropdowns in sync if filters change inside the viz.
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { mask } from '../lib/mask.js'; // ALPA labels on screen; the real Tableau value is what gets applied

const ALL = '';

// Dashboard-level Embedding API (one call each, instead of one per worksheet):
//   dashboard.getFiltersAsync()                       → every filter on the dashboard
//   dashboard.applyFilterAsync(field, values, type)   → applies to every worksheet that has that filter
// Falls back to per-worksheet calls only if the viz isn't a dashboard (or Tableau rejects the dashboard call).
const isDashboard = (viz) => viz.workbook.activeSheet?.sheetType === 'dashboard';
const worksheetsOf = (viz) => {
  const sheet = viz.workbook.activeSheet;
  return sheet.sheetType === 'worksheet' ? [sheet] : sheet.worksheets;
};

/** Every categorical filter on the dashboard's worksheets, by field: field -> [filter, …] (one per worksheet).
 *  Read per worksheet: dashboard.getFiltersAsync() fails outright ("Enum Mapping not found for: other") when any
 *  sheet also has a relative-date filter, and a worksheet with one fails the same way, so skip those. */
async function filtersByField(viz) {
  // Each worksheet gets a few seconds: right after a filter change Tableau can sit on one worksheet's answer
  // for 7 s+ while the others answer in ~300 ms. Every worksheet carries the same filters, so the rest are enough.
  const read = (ws) => Promise.race([ws.getFiltersAsync(), new Promise((r) => setTimeout(() => r([]), 4000))]).catch(() => []);
  const list = (await Promise.all(worksheetsOf(viz).map(read))).flat();
  const byField = new Map();
  for (const f of list) if (f.filterType === 'categorical') byField.set(f.fieldName, [...(byField.get(f.fieldName) || []), f]);
  return byField;
}

const valueOf = (fl) => (!fl || fl.isAllSelected || !fl.appliedValues?.length ? ALL : String(fl.appliedValues[0].value ?? fl.appliedValues[0].formattedValue));
const currentValue = (fls) => valueOf(fls?.[0]);

/** The values a field can take given the other filters. One worksheet's relevant domain is enough (every
 *  worksheet carries the same filters) and keeps this to one Tableau call per field. */
async function domainOf(fls) {
  const read = (fl, kind) => fl.getDomainAsync(kind).then((d) => d.values.map((v) => String(v.value ?? v.formattedValue))).catch(() => []);
  let values = await read(fls[0], 'relevant');
  // Tableau returns an EMPTY relevant domain once the (preloaded) viz has been hidden on another page, and it
  // stays empty after the page is shown again; the database domain is still right. Fall back to it so the
  // dropdown never ends up with nothing to choose.
  if (!values.length) {
    values = await read(fls[0], 'database');
    if (values.length) console.info(`[filters] ${fls[0].fieldName}: relevant values empty, using every value`);
  }
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

// Tableau sometimes never settles a filter call (seen on worksheets of a preloaded viz after it was hidden
// and shown again — the filter IS applied, the promise just never resolves). Never let that freeze the bar.
const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error(`${label}: no answer from Tableau after ${ms} ms`)), ms))]);

/** Set (or clear, value = ALL) one field across the dashboard: the one dashboard-level call first (fast);
 *  if Tableau rejects it, every worksheet, each with a timeout. */
async function applyToDashboard(viz, field, value) {
  const dash = viz.workbook.activeSheet;
  if (isDashboard(viz) && dash.applyFilterAsync) {
    try {
      return await withTimeout(value === ALL ? dash.applyFilterAsync(field, [], 'all') : dash.applyFilterAsync(field, [value], 'replace'), 4000, 'dashboard filter');
    } catch (e) {
      console.warn(`[filters] dashboard.applyFilterAsync(${field}) failed, applying per worksheet:`, e?.message || e);
    }
  }
  const results = await Promise.allSettled(
    worksheetsOf(viz).map((ws) => withTimeout(value === ALL ? ws.clearFilterAsync(field) : ws.applyFilterAsync(field, [value], 'replace'), 6000, ws.name))
  );
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length) console.info(`[filters] ${field}: ${failed.length} worksheet(s) didn't answer:`, failed.map((r) => r.reason?.message || r.reason));
  if (failed.length === results.length) throw new Error(failed[0]?.reason?.message || `Couldn't filter ${field}`);
}

export default function DashboardFilters({ viz, filters, onChange, request }) {
  const [state, setState] = useState(() => Object.fromEntries(filters.map((f) => [f.field, { options: [], value: ALL, missing: false }])));
  const [busy, setBusy] = useState(true);
  const applying = useRef(false);
  const lastApply = useRef(0); // when our own apply last finished (Tableau's filterchanged events trail it)
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Refresh options for every filter except the one the user just set (so it keeps its full list).
  const refreshOptions = useCallback(
    async (except) => {
      const byField = await filtersByField(viz).catch(() => new Map());
      const updates = await Promise.all(
        filters
          .filter((f) => f.field !== except)
          .map(async (f) => {
            const fls = byField.get(f.field);
            if (!fls?.length) return [f.field, null]; // field isn't a filter on this dashboard
            return [f.field, await domainOf(fls)];
          })
      );
      for (const [field, values] of updates) console.info(`[filters] ${field} options from Tableau:`, values ?? 'not a filter on any worksheet');
      setState((s) => {
        const next = { ...s };
        for (const [field, values] of updates) {
          const had = next[field].options.length;
          if (values === null && had) continue; // no answer this time: keep the options we have
          if (values && !values.length && had) continue;
          next[field] = { ...next[field], options: values || [], missing: values === null };
        }
        return next;
      });
    },
    [viz, filters]
  );

  useEffect(() => {
    let alive = true;
    (async () => {
      setBusy(true);
      // The dashboard may be preloaded and already filtered (e.g. returning to the page): read current values.
      const byField = await filtersByField(viz).catch(() => new Map());
      const current = filters.map((f) => [f.field, currentValue(byField.get(f.field))]);
      if (alive) setState((s) => ({ ...s, ...Object.fromEntries(current.map(([k, v]) => [k, { ...s[k], value: v }])) }));
      await withTimeout(refreshOptions(null), 10000, 'filter options').catch((e) => console.warn('[filters]', e.message));
      if (alive) setBusy(false);
    })();
    return () => {
      alive = false;
    };
  }, [refreshOptions]);

  // Keep the bar in sync with filter changes made inside the dashboard itself.
  // FilterChangedEvent: detail.fieldName + detail.getFilterAsync() (Embedding API v3 reference).
  useEffect(() => {
    const fields = new Set(filters.map((f) => f.field));
    const onFilterChanged = async (e) => {
      if (applying.current || Date.now() - lastApply.current < 10000 || !fields.has(e.detail.fieldName)) return;
      const f = await e.detail.getFilterAsync().catch(() => null);
      if (!f) return;
      const value = f.isAllSelected || !f.appliedValues?.length ? ALL : String(f.appliedValues[0].value ?? f.appliedValues[0].formattedValue);
      setState((s) => ({ ...s, [f.fieldName]: { ...s[f.fieldName], value } }));
    };
    viz.addEventListener('filterchanged', onFilterChanged);
    return () => viz.removeEventListener('filterchanged', onFilterChanged);
  }, [viz, filters]);

  const apply = async (field, value) => {
    setState((s) => ({ ...s, [field]: { ...s[field], value } }));
    setBusy(true);
    applying.current = true;
    try {
      const t0 = performance.now();
      await applyToDashboard(viz, field, value);
      console.info(`[filters] ${field} = ${value || '(All)'} applied in ${Math.round(performance.now() - t0)} ms`);
      await withTimeout(refreshOptions(field), 8000, 'filter options').catch((e) => console.warn('[filters]', e.message));
      onChangeRef.current?.(field, value);
    } catch (e) {
      console.warn(`[filters] ${field} = ${value || '(All)'} failed:`, e?.message || e);
    } finally {
      applying.current = false;
      lastApply.current = Date.now();
      setBusy(false);
    }
  };

  // External requests (e.g. "View in dashboard" on an engagement card): { field, value, nonce }.
  // Other filters are cleared first so the combination can't produce an empty dashboard.
  // request = { field, value, nonce } or { values: { [field]: value }, nonce } (e.g. from a shared link).
  useEffect(() => {
    if (!request) return;
    const values = request.values || { [request.field]: request.value };
    const wanted = filters.filter((f) => f.field in values);
    if (!wanted.length) return;
    (async () => {
      console.info('[filters] applying from link/request:', values);
      for (const f of filters) if (!(f.field in values) && state[f.field].value !== ALL) await apply(f.field, ALL);
      for (const f of wanted) await apply(f.field, values[f.field] ?? ALL);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);

  const reset = async () => {
    for (const f of filters) if (state[f.field].value !== ALL) await apply(f.field, ALL);
    // Everything is cleared: show every value again.
    setState((s) => {
      const next = { ...s };
      for (const f of filters) next[f.field] = { ...next[f.field], options: [] };
      return next;
    });
    await withTimeout(refreshOptions(null), 8000, 'filter options').catch((e) => console.warn('[filters]', e.message));
  };

  const active = filters.some((f) => state[f.field].value !== ALL);

  return (
    <div className="filter-bar" aria-busy={busy}>
      <span className="kicker">
        <Icon name="grid" size={14} />
        Filter dashboard
      </span>
      {filters.map((f) => {
        const s = state[f.field];
        return (
          <label key={f.field} className={`filter-select${s.value !== ALL ? ' is-set' : ''}`}>
            <span>{mask(f.label)}</span>
            <select
              value={s.value}
              disabled={s.missing || (busy && !s.options.length)}
              onChange={(e) => apply(f.field, e.target.value)}
              title={s.missing ? `“${f.field}” isn't a filter on this dashboard's worksheets` : undefined}
            >
              <option value={ALL}>{mask(f.allLabel || 'All')}</option>
              {s.options.map((o) => (
                <option key={o} value={o}>
                  {mask(o)}
                </option>
              ))}
            </select>
            <Icon name="chevronDown" className="caret" />
          </label>
        );
      })}
      <button className="btn btn-ghost btn-sm" onClick={reset} disabled={!active || busy}>
        Reset
      </button>
      {busy && <span className="filter-busy" aria-hidden="true" />}
    </div>
  );
}
