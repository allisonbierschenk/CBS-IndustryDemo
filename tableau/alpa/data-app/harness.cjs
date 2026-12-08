// Local render check for the data app: runs the app's own query live (VizQL Data Service, as Priya, so RLS applies),
// then loads the built app.js in headless Chromium with a stub Extensions API that returns that result.
// Usage: node tableau/alpa/data-app/harness.cjs <out.png>
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..', '..');
require(path.join(root, 'node_modules/dotenv')).config({ path: path.join(root, '.env') });
const { createPulseClient } = require(path.join(root, 'server/lib/pulse.cjs'));
const { chromium } = require(process.env.PW || 'playwright');
const SERVER = process.env.TABLEAU_SERVER.replace(/\/+$/, '');
const pc = createPulseClient({ server: SERVER, site: process.env.TABLEAU_SITE, clientId: process.env.CONNECTED_APP_CLIENT_ID, secretId: process.env.CONNECTED_APP_SECRET_ID, secretValue: process.env.CONNECTED_APP_SECRET_VALUE, attributeFor: (u) => u.attributes || {}, label: 'harness' });
const priya = { email: 'priya.raman@crestline.com', attributes: { 'client name': ['Crestline Air'], 'subscription tier': ['Premium'], 'service tower': ['Scheduling & Work Rules', 'Pay & Credit', 'Representation', 'Compensation & Retirement'], service: ['Reserve Coverage', 'Vacation & Leave', 'Pay Processing', 'Grievance Handling', 'Professional Standards', 'Pay Scales', 'Retirement Plans'] } };
const SRC = '/tmp/dataapp/out/alpa-retirement/AI Usage and Spend App/Packages/com.tableau.mcp.ai-usage-and-spend-app/content';
(async () => {
  const s = await pc.restSession(priya);
  const luid = await pc.resolveDatasource(priya, 'ALPA - Retirement Contributions');
  const stub = `window.tableau={extensions:{initializeAsync:()=>Promise.resolve(),workbook:{getAllDataSourcesAsync:()=>Promise.resolve([{name:'ALPA - Retirement Contributions',queryAsync:(q)=>fetch('/q',{method:'POST',body:JSON.stringify(q)}).then(r=>r.json())}])}}};`;
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const page = await browser.newPage({ viewport: { width: 1366, height: 1150 } });
  const logs = []; page.on('console', (m) => logs.push(m.type() + ': ' + m.text())); page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/q') {
      const r = await fetch(`${SERVER}/api/v1/vizql-data-service/query-datasource`, { method: 'POST', headers: { 'X-Tableau-Auth': s.token, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ datasource: { datasourceLuid: luid }, query: JSON.parse(route.request().postData()) }) });
      const t = await r.text(); logs.push(`query ${r.status} ${t.length} bytes`);
      return route.fulfill({ status: r.status, contentType: 'application/json', body: t });
    }
    if (u.pathname === '/src/tableau.extensions.1.latest.min.js') return route.fulfill({ contentType: 'text/javascript', body: stub });
    const f = path.join(SRC, u.pathname === '/' ? 'index.html' : u.pathname);
    return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404, body: '' });
  });
  await page.goto('http://harness.local/');
  await page.waitForFunction(() => document.querySelector('h1') || document.querySelector('.error'), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(500);
  await page.screenshot({ path: process.argv[2], fullPage: true });
  console.log(logs.join('\n'));
  console.log('h1:', await page.textContent('h1').catch(() => null));
  console.log('lead:', await page.textContent('.lead').catch(() => null));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
