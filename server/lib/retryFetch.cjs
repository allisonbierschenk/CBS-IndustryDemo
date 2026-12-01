// Retry fetch() ONCE when the connection itself fails (nothing was sent), e.g. UND_ERR_CONNECT_TIMEOUT.
//
// Why: on a VPN'd Mac (verified 2026-12-01) about 1 in 3 new Node connections to Tableau / OpenAI / Slack stalled for
// 10 s and failed with "fetch failed" (cause UND_ERR_CONNECT_TIMEOUT), while the same request a moment later, or from
// curl, took ~200 ms. Each Data Agent answer makes several calls, so one stall failed the whole answer.
//
// Only connect-phase errors are retried: the request never reached the server, so retrying can't duplicate a POST
// (e.g. a Slack message or a Tableau refresh). Any HTTP response, including 4xx/5xx, is returned as-is.
const RETRYABLE = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_SOCKET']);

function isConnectFailure(err) {
  const code = err?.cause?.code || err?.code;
  // ECONNRESET / UND_ERR_SOCKET can also happen mid-response; only treat them as connect failures when the error is
  // the bare "fetch failed" TypeError that fetch() throws before any response arrives.
  return err instanceof TypeError && err.message === 'fetch failed' && RETRYABLE.has(code);
}

function install({ log = console.warn } = {}) {
  const original = globalThis.fetch;
  if (!original || original.__retryOnce) return;
  const wrapped = async (input, init) => {
    try {
      return await original(input, init);
    } catch (err) {
      if (!isConnectFailure(err) || init?.signal?.aborted) throw err;
      const url = typeof input === 'string' ? input : input?.url || String(input);
      log(`↻ retrying after connect failure (${err.cause?.code}) → ${new URL(url).host}`);
      return original(input, init);
    }
  };
  wrapped.__retryOnce = true;
  globalThis.fetch = wrapped;
}

module.exports = { install, isConnectFailure };
