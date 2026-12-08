// Saves a PNG render of a Tableau view (REST GET /views/{id}/image), as <owner email>. Usage: node view_image.cjs <email> <viewId> <out.png> [width] [height]
const fs = require('fs');
const { signIn } = require('./rest.cjs');
(async () => {
  const [, , email, view, out, w = 1366, h = 1200] = process.argv;
  const { auth, S, V, siteId } = await signIn(email, ['tableau:content:read', 'tableau:views:download']);
  const r = await fetch(`${S}/api/${V}/sites/${siteId}/views/${view}/image?resolution=high&vizWidth=${w}&vizHeight=${h}&maxAge=1`, { headers: { 'X-Tableau-Auth': auth } });
  const b = Buffer.from(await r.arrayBuffer());
  if (!r.ok) throw new Error(`${r.status} ${b.toString().slice(0, 300)}`);
  fs.writeFileSync(out, b);
  console.log(out, r.status, b.length);
})().catch((e) => { console.error(e.message); process.exit(1); });
