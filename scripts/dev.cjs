// `npm run dev` / `npm run dev:mcp` launcher.
// Picks a free API port (PORT from .env, default 3000, counting up if taken) BEFORE starting
// anything, then hands the same port to Express (PORT) and to Vite's /api proxy (API_PORT),
// so the two always agree. Vite finds its own free port if 5173 is taken.
// With LOCAL_MCP=true in .env (or `npm run dev:mcp`), also runs the Tableau MCP server locally
// (scripts/mcp-server.cjs, on a free port from TABLEAU_MCP_PORT/3927) and points the API at it,
// overriding TABLEAU_MCP_URL — the same thing scripts/start.cjs does in production.
require('dotenv').config();
const { spawn } = require('child_process');
const path = require('path');
const { findFreePort } = require('../server/lib/port.cjs');

const withMcp = process.argv.includes('--mcp') || process.env.LOCAL_MCP === 'true';

(async () => {
  const wanted = Number(process.env.PORT || 3000);
  const port = await findFreePort(wanted);
  if (port !== wanted) console.log(`[dev] port ${wanted} is in use, starting the API on ${port}`);

  const env = { ...process.env, PORT: String(port), API_PORT: String(port), PORT_STRICT: '1' };
  if (withMcp) {
    const mcpWanted = Number(process.env.TABLEAU_MCP_PORT || 3927);
    const mcpPort = await findFreePort(mcpWanted, 50);
    if (mcpPort === port) throw new Error('MCP and API ports collided; set TABLEAU_MCP_PORT');
    if (mcpPort !== mcpWanted) console.log(`[dev] port ${mcpWanted} is in use, starting the MCP server on ${mcpPort}`);
    env.TABLEAU_MCP_PORT = String(mcpPort);
    env.TABLEAU_MCP_URL = `http://127.0.0.1:${mcpPort}/tableau-mcp`;
    console.log(`[dev] Data Agent → local Tableau MCP at ${env.TABLEAU_MCP_URL}`);
  }
  const cmds = withMcp
    ? ['-n', 'mcp,api,web', '-c', 'magenta,gray,green', 'node scripts/mcp-server.cjs']
    : ['-n', 'api,web', '-c', 'gray,green'];
  cmds.push('node --watch server/index.cjs', 'vite');

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'node_modules', 'concurrently', 'dist', 'bin', 'concurrently.js'), '-k', ...cmds], {
    env,
    stdio: 'inherit'
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
  child.on('exit', (code) => process.exit(code ?? 0));
})().catch((err) => {
  console.error(`[dev] ${err.message}`);
  process.exit(1);
});
