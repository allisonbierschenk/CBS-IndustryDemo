// ALPA masking (server side). The portal still queries the original Tableau assets; this relabels what the APIs
// return so the Apex Managed Services data reads as an ALPA pilot member experience (config/alpa-mask.json).
// Values and units are never changed — only names. Mirrors src/lib/mask.js (the browser's copy of the engine);
// test/mask.test.cjs checks the two agree.
const { terms } = require('../../config/alpa-mask.json');

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Original, lowercase, Capitalized and Sentence-case variants of each pair; first pair listed wins a clash. */
function expand(pairs) {
  const map = new Map();
  for (const [from, to] of pairs) {
    for (const [f, t] of [[from, to], [from.toLowerCase(), to.toLowerCase()], [cap(from), cap(to)], [cap(from.toLowerCase()), cap(to.toLowerCase())]]) if (!map.has(f)) map.set(f, t);
  }
  return map;
}
function compile(map, flags) {
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  return new RegExp(`(?<![A-Za-z0-9])(${keys.map(esc).join('|')})(?![A-Za-z0-9])`, flags);
}

const forward = expand(terms.map((t) => [t.from, t.to]));
const forwardRe = compile(forward, 'g');
// Reverse (questions → Tableau names), matched case-insensitively. Specific terms win; generic words fill in the
// rest so a clicked (masked) suggestion or follow-up reaches Pulse / the MCP agent in Tableau's own words.
const reverse = new Map(); // lowercase ALPA term → Tableau term
const reverseExact = new Map(); // ALPA term as written → Tableau term (so "Contract" → "Infrastructure", not "infrastructure")
for (const t of [...terms.filter((x) => !x.generic), ...terms.filter((x) => x.generic)]) {
  if (!reverse.has(t.to.toLowerCase())) reverse.set(t.to.toLowerCase(), t.from);
  if (!reverseExact.has(t.to)) reverseExact.set(t.to, t.from);
}
const reverseRe = compile(reverse, 'gi');
const capitalized = (m, v) => (/^[A-Z]/.test(m) && /^[a-z]/.test(v) ? v[0].toUpperCase() + v.slice(1) : v);

/** Tableau wording → ALPA wording. */
function mask(s) {
  return typeof s === 'string' && s ? s.replace(forwardRe, (m) => forward.get(m) ?? m) : s;
}
/** ALPA wording → Tableau wording (for questions sent to Pulse / the MCP agent, and names sent back to Tableau). */
function unmask(s) {
  return typeof s === 'string' && s ? s.replace(reverseRe, (m) => reverseExact.get(m) ?? (reverse.has(m.toLowerCase()) ? capitalized(m, reverse.get(m.toLowerCase())) : m)) : s;
}

// Keys whose values are identifiers, links, enums or real Tableau values the browser sends back — never masked.
const SKIP = new Set([
  'id', 'userId', 'tenantId', 'metricId', 'metric_id', 'definitionId', 'definition_id', 'conversationId', 'luid', 'ids',
  'url', 'src', 'href', 'to', 'link', 'path', 'token', 'jwt', 'email', 'slackEmail', 'key', 'viewKey', 'view',
  'field', 'value', 'dataValue', 'source', 'worksheet', 'contentUrl', 'webpageUrl', 'embedUrl', 'image', 'image_url', 'icon_url',
  'channel', 'ts', 'thread_ts', 'action_id', 'block_id', 'ref', 'at', 'date', 'generatedAt', 'asOf', 'format', 'status',
  'kind', 'type', 'role', 'roles', 'tier', 'icon', 'color', 'monogram', 'attributeClaim', 'attributeClaims', 'attributes',
  'entitlements', 'claims', 'tableauServer', 'embeddingLibrary', 'mcpHost', 'service', 'month', 'peakDate',
  'cover', 'sid', 'uid', 'raw', 'query', 'filters', 'fieldName', 'fieldCaption', 'appliedValues', 'values'
]);

/** Masks every string in a JSON value, except under SKIP keys (and object keys themselves). */
function maskDeep(v, skip = SKIP) {
  if (typeof v === 'string') return mask(v);
  if (Array.isArray(v)) return v.map((x) => maskDeep(x, skip));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = skip.has(k) ? x : maskDeep(x, skip);
    return out;
  }
  return v;
}

/** Express middleware: mask this route's JSON responses. */
function maskResponses(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => json(maskDeep(body));
  next();
}

module.exports = { mask, unmask, maskDeep, maskResponses, SKIP };
