const test = require('node:test');
const assert = require('node:assert');

const connectFail = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });

test('retries once on a connect failure, then succeeds', async () => {
  let n = 0;
  globalThis.fetch = async () => (++n === 1 ? Promise.reject(connectFail()) : { ok: true, status: 200 });
  delete require.cache[require.resolve('../server/lib/retryFetch.cjs')];
  require('../server/lib/retryFetch.cjs').install({ log: () => {} });
  const r = await fetch('https://example.test/x');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(n, 2);
});

test('does not retry HTTP errors or non-connect failures', async () => {
  let n = 0;
  const base = async () => (++n, { ok: false, status: 500 });
  base.__retryOnce = false;
  globalThis.fetch = base;
  delete require.cache[require.resolve('../server/lib/retryFetch.cjs')];
  require('../server/lib/retryFetch.cjs').install({ log: () => {} });
  assert.strictEqual((await fetch('https://example.test/')).status, 500);
  assert.strictEqual(n, 1);
  const { isConnectFailure } = require('../server/lib/retryFetch.cjs');
  assert.strictEqual(isConnectFailure(new Error('boom')), false);
  assert.strictEqual(isConnectFailure(Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } })), false);
});
