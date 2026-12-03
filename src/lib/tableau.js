import { logJwt } from './jwtDebug.js';

// Tableau Embedding API v3 — library loader and mark-selection helper.
// The library is loaded from the same Tableau Cloud pod that serves the content (per Tableau guidance).
let libPromise = null;

export function loadEmbeddingLibrary(url) {
  if (!url) return Promise.reject(new Error('TABLEAU_SERVER is not configured on the portal server.'));
  if (libPromise) return libPromise;
  // Already on the page (e.g. this module was re-evaluated by a dev hot reload): don't add a second copy —
  // a second copy re-registers Tableau's custom elements ("Custom element … already defined").
  if (customElements.get('tableau-viz') || document.querySelector(`script[src="${url}"]`)) {
    console.info('[tableau] Embedding API already loaded; reusing it');
    libPromise = customElements.whenDefined('tableau-viz');
    return libPromise;
  }
  console.info('[tableau] loading Embedding API', url);
  libPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = url;
    script.onerror = () => reject(new Error(`Could not load the Tableau Embedding API from ${url}`));
    document.head.appendChild(script);
    const timer = setTimeout(() => reject(new Error('Timed out loading the Tableau Embedding API.')), 20000);
    customElements.whenDefined('tableau-viz').then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
  libPromise.catch(() => {
    libPromise = null;
  });
  return libPromise;
}

/** First selected value of `field` from a markselectionchanged event (tolerates ATTR(Field)). */
export async function selectedValue(event, field) {
  const marks = await event.detail.getMarksAsync();
  const want = field.toLowerCase();
  for (const table of marks.data || []) {
    const idx = table.columns.findIndex((c) => {
      const name = (c.fieldName || '').toLowerCase();
      return name === want || name.replace(/^[a-z]+\((.*)\)$/, '$1') === want;
    });
    if (idx >= 0 && table.data.length) {
      const cell = table.data[0][idx];
      return cell.formattedValue ?? cell.value;
    }
  }
  return null;
}

const AGG = /^([A-Z]+)\((.*)\)$/; // SUM(Field), AVG(Field), ATTR(Field)…
const DATE_PART = /^(YEAR|QUARTER|MONTH|WEEK|DAY|MY|MDY|QY|TMN|TQR|TYR|TWK|TDY|WEEKDAY)\((.*)\)$/;
const plainField = (name) => AGG.exec(name)?.[2] ?? name; // AVG(ROI) → ROI

/**
 * Selected marks from a markselectionchanged event as plain rows:
 * { worksheet, count, columns, rows: [{ field: formatted }], dimensions: [values], measure }.
 */
export async function selectionSummary(event) {
  const marks = await event.detail.getMarksAsync();
  const table = (marks.data || []).find((t) => t.data.length) || null;
  const worksheet = event.detail.worksheet?.name || '';
  if (!table) return { worksheet, count: 0, columns: [], rows: [], dimensions: [], measure: null };
  const cols = table.columns.map((c) => c.fieldName).filter((n) => !/^Measure (Names|Values)$/.test(n));
  const idx = cols.map((n) => table.columns.findIndex((c) => c.fieldName === n));
  const rows = table.data.map((r) => Object.fromEntries(cols.map((n, i) => [plainField(n), r[idx[i]].formattedValue ?? String(r[idx[i]].value)])));
  // Dimensions = text-like columns that aren't aggregations; the first aggregated column is "the measure".
  // Date parts (MONTH(Adjusted Date), YEAR(Date)…) look like aggregations but are the time axis: they become the
  // selection's period ("December 2025"), never its measure. Verified 2026-12-02: selecting a month on AI Spend vs
  // Budget asked Pulse "What is driving Adjusted Date for the selected items?" and got no answer.
  const isDatePart = (n) => DATE_PART.test(n) || (!AGG.test(n) && /date|month|year|quarter|week|day/i.test(n));
  const dimCols = cols.filter((n) => !isDatePart(n) && (!AGG.test(n) || AGG.exec(n)[1] === 'ATTR')).map(plainField);
  const measureCol = cols.find((n) => !isDatePart(n) && AGG.test(n) && AGG.exec(n)[1] !== 'ATTR');
  const dateCols = cols.filter(isDatePart).map(plainField);
  const dimensions = [...new Set(rows.flatMap((r) => dimCols.map((c) => r[c])).filter(Boolean))].slice(0, 6);
  const periods = [...new Set(rows.flatMap((r) => dateCols.map((c) => r[c])).filter(Boolean))];
  const period = periods.length === 1 ? periods[0] : periods.length > 1 ? `${periods[0]} – ${periods[periods.length - 1]}` : null;
  return { worksheet, count: rows.length, columns: cols.map(plainField), rows, dimensions, period, measure: measureCol ? AGG.exec(measureCol)[2] : null };
}

/** Log every freshly minted embed JWT client-side and broadcast it to the "under the hood" panel. */
export function announceToken(kind, key, data) {
  if (!data?.token) return;
  const label = `Embed JWT · ${key}`;
  logJwt(data.token, label);
  sessionStorage.setItem('apex.lastJwt', JSON.stringify({ label, token: data.token }));
  window.dispatchEvent(new CustomEvent('apex:token', { detail: { kind, key, label, token: data.token, claims: data.claims, at: Date.now() } }));
}
