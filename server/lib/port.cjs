// Find a free TCP port, starting at `start` and counting up (the usual dev-server behaviour).
// A port counts as free only if we can bind it on every address the portal could collide on:
// the dual-stack wildcard Express uses, plus 127.0.0.1 (the Vite proxy target) and ::1 (what
// `localhost` resolves to first). On macOS a wildcard bind can succeed even when another process
// holds 127.0.0.1:<port>, so checking the wildcard alone is not enough.
const net = require('net');

const canBind = (port, host) =>
  new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', (err) => resolve(err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT')); // no IPv6 → not a conflict
    srv.listen({ port, host, exclusive: true }, () => srv.close(() => resolve(true)));
  });

async function isPortFree(port) {
  for (const host of [undefined, '127.0.0.1', '::1']) {
    if (!(await canBind(port, host))) return false;
  }
  return true;
}

async function findFreePort(start, tries = 50) {
  for (let port = start; port < start + tries; port++) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(`No free port found in ${start}–${start + tries - 1}`);
}

module.exports = { findFreePort, isPortFree };
