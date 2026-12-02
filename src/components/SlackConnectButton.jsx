// "Connect Slack" — one-time Slack sign-in so a Direct message from the portal is sent as you.
// Shown in the share dialogs and the account menu; renders nothing once connected (or when the server has no
// Slack sign-in configured).
import { useLocation } from 'react-router-dom';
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

const connectHref = (loc) => `/api/slack/connect?back=${encodeURIComponent(`${loc.pathname}${loc.search}`)}`;

/** The button. Hidden once you're connected. */
export default function SlackConnectButton({ className = '' }) {
  const { me } = useSession();
  const loc = useLocation();
  const s = me.features?.slack || {};
  if (!s.userConnect || s.me?.connected) return null;
  return (
    <a className={`slack-connect-btn ${className}`} href={connectHref(loc)}>
      <SlackLogo />
      Connect Slack
    </a>
  );
}

/** Account-menu row: "Connect Slack", or "Slack connected · Disconnect". */
export function SlackConnectMenuItem({ onDone }) {
  const { me, reload } = useSession();
  const loc = useLocation();
  const s = me.features?.slack || {};
  if (!s.userConnect) return null;
  if (s.me?.connected)
    return (
      <button
        className="menu-item"
        role="menuitem"
        onClick={async () => {
          await api('/api/slack/disconnect', { method: 'POST' });
          await reload?.();
          onDone?.();
        }}
        title="Disconnect your Slack account"
      >
        <SlackLogo size={16} />
        Slack connected · Disconnect
      </button>
    );
  return (
    <a className="menu-item" role="menuitem" href={connectHref(loc)}>
      <SlackLogo size={16} />
      Connect Slack
    </a>
  );
}
