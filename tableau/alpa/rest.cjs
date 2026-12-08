// Tiny Tableau REST helper for the ALPA build scripts: signs in as <owner email> through the portal's connected app.
const path = require('path');
const root = path.join(__dirname, '..', '..');
require(path.join(root, 'node_modules/dotenv')).config({ path: path.join(root, '.env') });
const { mintEmbedToken } = require(path.join(root, 'server/lib/jwt.cjs'));
const S = process.env.TABLEAU_SERVER.replace(/\/+$/, '');
const V = '3.27';
async function signIn(user, scopes = ['tableau:content:read', 'tableau:projects:create', 'tableau:projects:read', 'tableau:permissions:read', 'tableau:permissions:update']) {
  const { token } = mintEmbedToken({ clientId: process.env.CONNECTED_APP_CLIENT_ID, secretId: process.env.CONNECTED_APP_SECRET_ID, secretValue: process.env.CONNECTED_APP_SECRET_VALUE, username: user, scopes });
  const r = await fetch(`${S}/api/${V}/auth/signin`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ credentials: { jwt: token, site: { contentUrl: process.env.TABLEAU_SITE } } }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`signin ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  const { token: auth, site } = j.credentials;
  const api = async (method, p, body) => {
    const res = await fetch(`${S}/api/${V}/sites/${site.id}${p}`, { method, headers: { 'X-Tableau-Auth': auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${text.slice(0, 500)}`);
    return json;
  };
  return { api, siteId: site.id, auth, S, V };
}
module.exports = { signIn, root };
