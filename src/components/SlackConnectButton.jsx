// "Connect Slack" — one-time Slack sign-in so a Direct message from the portal is sent as you.
//
// Runs in a popup. On this Enterprise Grid workspace, a user who isn't signed in to Slack yet goes through the org's
// sign-in, and Slack then drops them on its own workspace page instead of returning to the Allow screen; the second
// attempt works because they're now signed in (verified 2026-12-01). So the portal keeps the popup and, while it's
// still open, the button becomes "Continue", which sends the same popup straight back to the Allow step. When the
// callback finishes, the popup closes itself and the portal picks up the new connection (polling /api/me).
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';

export function SlackLogo({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 54 54" aria-hidden="true">
      <path fill="#E01E5A" d="M19.7 32.6c0 2.8-2.3 5.1-5.1 5.1s-5.1-2.3-5.1-5.1 2.3-5.1 5.1-5.1h5.1v5.1zm2.6 0c0-2.8 2.3-5.1 5.1-5.1s5.1 2.3 5.1 5.1v12.8c0 2.8-2.3 5.1-5.1 5.1s-5.1-2.3-5.1-5.1V32.6z" />
      <path fill="#36C5F0" d="M27.4 19.7c-2.8 0-5.1-2.3-5.1-5.1s2.3-5.1 5.1-5.1 5.1 2.3 5.1 5.1v5.1h-5.1zm0 2.6c2.8 0 5.1 2.3 5.1 5.1s-2.3 5.1-5.1 5.1H14.6c-2.8 0-5.1-2.3-5.1-5.1s2.3-5.1 5.1-5.1h12.8z" />
      <path fill="#2EB67D" d="M40.3 27.4c0-2.8 2.3-5.1 5.1-5.1s5.1 2.3 5.1 5.1-2.3 5.1-5.1 5.1h-5.1v-5.1zm-2.6 0c0 2.8-2.3 5.1-5.1 5.1s-5.1-2.3-5.1-5.1V14.6c0-2.8 2.3-5.1 5.1-5.1s5.1 2.3 5.1 5.1v12.8z" />
      <path fill="#ECB22E" d="M32.6 40.3c2.8 0 5.1 2.3 5.1 5.1s-2.3 5.1-5.1 5.1-5.1-2.3-5.1-5.1v-5.1h5.1zm0-2.6c-2.8 0-5.1-2.3-5.1-5.1s2.3-5.1 5.1-5.1h12.8c2.8 0 5.1 2.3 5.1 5.1s-2.3 5.1-5.1 5.1H32.6z" />
    </svg>
  );
}

const CONNECT_URL = '/api/slack/connect?popup=1';

/** Shared popup flow: start() opens (or re-points) the popup; `waiting` while it's open; resolves on connect. */
function useSlackConnect() {
  const { me, reload } = useSession();
  const [waiting, setWaiting] = useState(false);
  const popup = useRef(null);
  const timer = useRef(null);
  const connected = Boolean(me.features?.slack?.me?.connected);

  const stop = () => {
    clearInterval(timer.current);
    timer.current = null;
    setWaiting(false);
  };

  useEffect(() => () => clearInterval(timer.current), []);
  useEffect(() => {
    if (connected && waiting) {
      try {
        popup.current?.close();
      } catch {
        /* cross-origin: ignore */
      }
      stop();
    }
  }, [connected, waiting]);

  const start = () => {
    const w = 520;
    const h = 720;
    const left = window.screenX + Math.max(0, (window.outerWidth - w) / 2);
    const top = window.screenY + Math.max(0, (window.outerHeight - h) / 3);
    // Same window name: a second click re-points the open popup (the "Continue" step) instead of opening another.
    const win = window.open(CONNECT_URL, 'slack-connect', `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
    if (!win) {
      window.location.href = `/api/slack/connect?back=${encodeURIComponent(window.location.pathname + window.location.search)}`;
      return;
    }
    popup.current = win;
    win.focus();
    setWaiting(true);
    clearInterval(timer.current);
    // Poll just the connection status; reload the session (one re-render) only when it flips to connected.
    timer.current = setInterval(async () => {
      const s = await api('/api/slack/status').catch(() => null);
      if (s?.connected) {
        try {
          win.close();
        } catch {
          /* ignore */
        }
        stop();
        await reload?.();
      } else if (win.closed) stop();
    }, 1500);
  };

  return { connected, waiting, start };
}

/** The button. "Continue" while the Slack popup is open; hidden once you're connected. */
export default function SlackConnectButton({ className = '' }) {
  const { me } = useSession();
  const { connected, waiting, start } = useSlackConnect();
  if (!me.features?.slack?.userConnect || connected) return null;
  return (
    <button type="button" className={`slack-connect-btn ${className}`} onClick={start}>
      <SlackLogo />
      {waiting ? 'Continue in Slack' : 'Connect Slack'}
    </button>
  );
}

/** Account-menu row: "Connect Slack" (popup flow), or "Slack connected · Disconnect". */
export function SlackConnectMenuItem({ onDone }) {
  const { me, reload } = useSession();
  const { connected, waiting, start } = useSlackConnect();
  if (!me.features?.slack?.userConnect) return null;
  if (connected)
    return (
      <button
        className="menu-item"
        role="menuitem"
        onClick={async () => {
          await api('/api/slack/disconnect', { method: 'POST' });
          await reload?.();
          onDone?.();
        }}
      >
        <SlackLogo size={16} />
        Slack connected · Disconnect
      </button>
    );
  return (
    <button className="menu-item" role="menuitem" onClick={start}>
      <SlackLogo size={16} />
      {waiting ? 'Continue in Slack' : 'Connect Slack'}
    </button>
  );
}
