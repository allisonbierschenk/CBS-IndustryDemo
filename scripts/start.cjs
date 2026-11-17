// Production entrypoint: runs the Tableau MCP server as a loopback-only sidecar inside this dyno,
// then starts the portal (server/index.cjs) pointed at it.
// Pattern from Tab-SE/embedding_playbook (pinnacle branch, scripts/start.mjs).
//
// Why: a separately hosted MCP app reached over an internal URL means an extra network hop
// (and, behind Heroku internal routing, an SSO proxy that 302s server-to-server calls).
// Running MCP on 127.0.0.1 in the same dyno avoids that. Auth is unchanged: the portal still
// forwards each user's own Tableau REST session as X-Tableau-Auth (passthrough), so per-user
// identity and row-level security hold. The MCP server itself holds no credentials.
//
// Opt-in with LOCAL_MCP=true. Otherwise TABLEAU_MCP_URL is used as configured.
// MCP target defaults to TABLEAU_SERVER / TABLEAU_SITE; override with TABLEAU_MCP_SERVER / TABLEAU_MCP_SITE.
require('dotenv').config();
const { spawn } = require('child_process');
const path = require('path');

const children = [];
let shuttingDown = false;
const shutdown = (code) => {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 3000).unref();
};
// If either process dies, take the dyno down so Heroku restarts it cleanly
// rather than leaving the portal running with a dead MCP backend.
const track = (name, child) => {
  children.push(child);
  child.on('exit', (code, signal) => {
    console.error(`[start] ${name} exited code=${code} signal=${signal}`);
    shutdown(code ?? 1);
  });
  return child;
};

const appEnv = { ...process.env };

if (process.env.LOCAL_MCP === 'true') {
  const server = (process.env.TABLEAU_MCP_SERVER || process.env.TABLEAU_SERVER || '').replace(/\/+$/, '');
  const site = process.env.TABLEAU_MCP_SITE ?? process.env.TABLEAU_SITE ?? '';
  const port = process.env.TABLEAU_MCP_PORT || '39271';
  if (!server) {
    console.error('[start] LOCAL_MCP=true but TABLEAU_SERVER (or TABLEAU_MCP_SERVER) is not set');
    process.exit(1);
  }
  const mcpEnv = {
    // Inherit PATH etc., but don't leak the portal's PORT (MCP reads PORT).
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'PORT')),
    TRANSPORT: 'http',
    AUTH: 'passthrough',
    SERVER: server,
    SITE_NAME: site,
    HTTP_HOST: '127.0.0.1',
    PORT: port
  };
  track('mcp', spawn(process.execPath, [require.resolve('@tableau/mcp-server')], { env: mcpEnv, stdio: 'inherit' }));
  appEnv.TABLEAU_MCP_URL = `http://127.0.0.1:${port}/tableau-mcp`;
  console.log(`[start] mcp: ${server} site=${site} -> ${appEnv.TABLEAU_MCP_URL}`);
} else {
  console.log(`[start] LOCAL_MCP!=true: no MCP sidecar, using TABLEAU_MCP_URL=${process.env.TABLEAU_MCP_URL || '(unset)'}`);
}

track('web', spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.cjs')], { env: appEnv, stdio: 'inherit' }));

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => shutdown(0));
