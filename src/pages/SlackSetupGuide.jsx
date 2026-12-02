// Presenter guide: getting Slack working before a demo. Each persona you'll demo connects their own Slack account
// once, so a Direct message from the portal arrives as a normal DM from them.
import { Link } from 'react-router-dom';
import { Brand } from '../components/TopBar.jsx';
import Icon from '../components/Icon.jsx';
import { SlackLogo } from '../components/SlackConnectButton.jsx';

const PEOPLE = [
  { name: 'Dana Whitfield', company: 'Northstar Enterprises', email: 'abierschenk+dana.whitfield@salesforce.com' },
  { name: 'Sam Patel', company: 'Northstar Enterprises', email: 'abierschenk+sam.patel@salesforce.com' },
  { name: 'Priya Raman', company: 'Crestline Partners', email: 'abierschenk+priya.raman@salesforce.com' },
  { name: 'Maya Chen', company: 'Crestline Partners', email: 'abierschenk+maya.chen@salesforce.com' },
  { name: 'Marcus Bell', company: 'Meridian Solutions', email: 'abierschenk+marcus.bell@salesforce.com' },
  { name: 'Elena Ortiz', company: 'Vantage Group', email: 'abierschenk+elena.ortiz@salesforce.com' },
  { name: 'Jordan Hayes', company: 'Helix Industries', email: 'abierschenk+jordan.hayes@salesforce.com' },
  { name: 'Alex Morgan', company: 'West Region Portfolio', email: 'abierschenk+alex.morgan@salesforce.com' }
];

function Copy({ text }) {
  return (
    <button type="button" className="slack-guide-copy" onClick={() => navigator.clipboard?.writeText(text)} title="Copy email">
      Copy
    </button>
  );
}

export default function SlackSetupGuide() {
  return (
    <div className="frame">
      <div className="page">
        <header className="topbar" style={{ gridTemplateColumns: 'auto 1fr auto' }}>
          <Brand to="/login" />
          <span />
          <div style={{ display: 'flex', gap: 8 }}>
            <Link className="btn btn-ghost btn-sm" to="/guide">
              <Icon name="arrowLeft" />
              Demo guide
            </Link>
            <Link className="btn btn-dark btn-sm" to="/login">
              Open the portal
              <Icon name="arrowRight" />
            </Link>
          </div>
        </header>
        <main className="container guide slack-guide">
          <section className="guide-hero">
            <div className="kicker">Presenter guide</div>
            <h1>
              <SlackLogo size={34} /> Slack setup
            </h1>
            <p className="lead">Do this before the demo for each person you&apos;ll show. It takes about a minute per person, and only needs doing once.</p>
          </section>

          <section className="slack-guide-steps">
            <div className="kicker">Connect each person</div>
            <ol>
              <li>
                <b>Open a Guest window in Chrome.</b> Profile icon (top right) → <b>Open Guest</b>. Use a new Guest window for each person, and close it when you&apos;re done.
              </li>
              <li>
                <b>Open the portal and sign in as that person.</b>
              </li>
              <li>
                <b>Click Connect Slack</b> — on any Share dialog, or in the account menu (top right).
              </li>
              <li>
                <b>Sign in to Slack</b> with that person&apos;s email below. First time? Click <b>Create a password</b>; the email arrives in the abierschenk@salesforce.com inbox.
              </li>
              <li>
                <b>Go through it a second time.</b> The first pass signs you in to Slack but stops short. Back in the portal, click <b>Continue in Slack</b> (or Connect Slack again).
              </li>
              <li>
                <b>Click Allow.</b> The Slack window closes and the Connect Slack button disappears. That person is set.
              </li>
            </ol>
          </section>

          <section className="slack-guide-people">
            <div className="kicker">Slack sign-in emails</div>
            <table>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Company</th>
                  <th>Slack email</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {PEOPLE.map((p) => (
                  <tr key={p.email}>
                    <td>
                      <b>{p.name}</b>
                    </td>
                    <td>{p.company}</td>
                    <td>
                      <code>{p.email}</code>
                    </td>
                    <td>
                      <Copy text={p.email} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="slack-guide-notes">
            <div className="kicker">Good to know</div>
            <ul>
              <li>
                <b>Connect on the site you&apos;ll demo from.</b> The Heroku portal and a local portal each keep their own connections.
              </li>
              <li>
                <b>&ldquo;Sign out of Slack first&rdquo;</b> means that window was already signed in to Slack as someone else. Open a fresh Guest window and start again.
              </li>
              <li>
                <b>Messages look wrong (from Apex Client Portal)?</b> That person&apos;s connection has lapsed. Connect Slack again for them.
              </li>
              <li>
                <b>Disconnect</b> anyone from the account menu → Slack connected · Disconnect.
              </li>
            </ul>
          </section>
        </main>
      </div>
    </div>
  );
}
