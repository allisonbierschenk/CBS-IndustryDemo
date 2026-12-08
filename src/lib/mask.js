// ALPA masking (browser side): the same engine as server/lib/mask.cjs, over the same config/alpa-mask.json.
// The server masks API responses; the browser masks strings it gets straight from Tableau through the Embedding
// API (filter values, mark selections) and anything it composes from them. Values and units are never changed.
import config from '../../config/alpa-mask.json' with { type: 'json' };

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

const forward = expand(config.terms.map((t) => [t.from, t.to]));
const forwardRe = compile(forward, 'g');
const reverse = new Map(); // lowercase ALPA term → Tableau term
const reverseExact = new Map(); // ALPA term as written → Tableau term (so "Contract" → "Infrastructure", not "infrastructure")
for (const t of [...config.terms.filter((x) => !x.generic), ...config.terms.filter((x) => x.generic)]) {
  if (!reverse.has(t.to.toLowerCase())) reverse.set(t.to.toLowerCase(), t.from);
  if (!reverseExact.has(t.to)) reverseExact.set(t.to, t.from);
}
const reverseRe = compile(reverse, 'gi');
const capitalized = (m, v) => (/^[A-Z]/.test(m) && /^[a-z]/.test(v) ? v[0].toUpperCase() + v.slice(1) : v);

/** Tableau wording → ALPA wording. */
export function mask(s) {
  return typeof s === 'string' && s ? s.replace(forwardRe, (m) => forward.get(m) ?? m) : s;
}
/** ALPA wording → Tableau wording. */
export function unmask(s) {
  return typeof s === 'string' && s ? s.replace(reverseRe, (m) => reverseExact.get(m) ?? (reverse.has(m.toLowerCase()) ? capitalized(m, reverse.get(m.toLowerCase())) : m)) : s;
}
