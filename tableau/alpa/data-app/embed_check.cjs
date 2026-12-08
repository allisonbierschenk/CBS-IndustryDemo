// Embeds one or more Tableau views in headless Chromium with a fresh Connected App token for a portal user, and
// reports each view's outcome (firstinteractive or the failing Tableau requests). Usage:
//   CHROME=... PW=... node tableau/alpa/data-app/embed_check.cjs <userId> <out-prefix> <viewUrl> [viewUrl...]
const path = require('path');
const root = path.join(__dirname, '..', '..', '..');
require(path.join(root, 'node_modules/dotenv')).config({ path: path.join(root, '.env') });
const { mintEmbedToken } = require(path.join(root, 'server/lib/jwt.cjs'));
const store = require(path.join(root, 'server/lib/store.cjs'));
const { chromium } = require(process.env.PW);
const [, , userId, prefix, ...urls] = process.argv;
const u = store.users.find((x) => x.id === userId);
const attributes = Object.fromEntries(Object.entries(u.attributes).map(([k, v]) => [k, [].concat(v)]));
const scopes = (process.env.TABLEAU_EMBED_SCOPES || '').split(',').map((x) => x.trim()).filter(Boolean);
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME });
  for (const [i, url] of urls.entries()) {
    const { token } = mintEmbedToken({ clientId: process.env.CONNECTED_APP_CLIENT_ID, secretId: process.env.CONNECTED_APP_SECRET_ID, secretValue: process.env.CONNECTED_APP_SECRET_VALUE, username: u.email, attributes, ...(scopes.length ? { scopes } : {}) });
    const page = await (await b.newContext({ viewport: { width: 1400, height: 1200 } })).newPage();
    const bad = [];
    page.on('response', async (r) => { if (r.status() >= 400 && /tableau\.com/.test(r.url())) bad.push(`${r.status()} ${r.url().slice(0, 140)} ${(await r.text().catch(() => '')).slice(0, 300)}`); });
    const html = `<!doctype html><script type="module" src="${process.env.TABLEAU_SERVER.replace(/\/+$/, '')}/javascripts/api/tableau.embedding.3.latest.min.js"></script>
      <tableau-viz id="v" src="${url}" token="${token}" toolbar="hidden" width="1366" height="1150"></tableau-viz>
      <script>addEventListener('load',()=>{const v=document.getElementById('v');v.addEventListener('firstinteractive',()=>{document.title='INTERACTIVE'});v.addEventListener('vizloaderror',(e)=>{document.title='ERROR '+JSON.stringify(e.detail).slice(0,300)})})</script>`;
    await page.route('http://localhost:5174/embed-check', (r) => r.fulfill({ contentType: 'text/html', body: html }));
    await page.goto('http://localhost:5174/embed-check');
    await page.waitForFunction(() => /INTERACTIVE|ERROR/.test(document.title), null, { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(8000);
    await page.screenshot({ path: `${prefix}-${i}.png` });
    console.log(`${url}\n  → ${await page.title() || 'no event in 60s'}\n  ${bad.join('\n  ')}`);
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
