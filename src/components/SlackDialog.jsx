// Share a mark selection to Slack or Microsoft Teams: the note plus the selected rows. Slack posts for real when the
// server has a bot token (me.features.slack.connected); otherwise demo mode. Teams is mocked: the server builds the
// Adaptive Card it would post and the dialog shows it; nothing is sent.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import Icon from './Icon.jsx';
import TeamsDestination, { emptyTeamsDestination, isTeamsDestinationReady, teamsPayload, describeTeamsDestination, useTeamsDirectory, AdaptiveCardPreview } from './TeamsDestination.jsx';
import { AppSwitch } from './SlackConversationDialog.jsx';
import SlackDestination, { emptyDestination, isDestinationReady, destinationPayload, describeDestination, useSlackDirectory } from './SlackDestination.jsx';

export default function SlackDialog({ selection, what, title, onClose }) {
  const { me } = useSession();
  const slack = me.features?.slack || { connected: false };
  const directory = useSlackDirectory();
  const channels = me.features?.slackChannels || [];
  const [channel, setChannel] = useState(channels[0] || '');
  const [dest, setDest] = useState(() => emptyDestination());
  const [app, setApp] = useState('slack');
  const [teamsDest, setTeamsDest] = useState(emptyTeamsDestination);
  const teamsDir = useTeamsDirectory();
  const [message, setMessage] = useState(`Take a look at ${what} on ${title}.`);
  const [state, setState] = useState({ kind: 'editing' });

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);


  const send = async (e) => {
    e.preventDefault();
    setState({ kind: 'sending' });
    try {
      const payload = { message, worksheet: selection.worksheet, view: title, columns: selection.columns, rows: selection.rows.slice(0, 200) };
      const r =
        app === 'teams'
          ? await api('/api/actions/teams', { method: 'POST', body: { ...payload, destination: teamsPayload(teamsDest) } })
          : await api('/api/actions/slack', { method: 'POST', body: { ...payload, ...(slack.connected ? { destination: destinationPayload(dest) } : { channel }) } });
      setState({ kind: 'sent', channel: r.label || r.channel, permalink: r.permalink, demo: r.demo, mock: r.mock, card: r.card, mentionChat: r.mentionChat, groupDm: r.groupDm });
    } catch (err) {
      setState({ kind: 'error', message: err.message });
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal slack-modal" role="dialog" aria-modal="true" aria-labelledby="slack-title">
        <div className="modal-head">
          <div>
            <div className="kicker">{title}</div>
            <h3 id="slack-title">Share to {app === 'teams' ? 'Teams' : 'Slack'}</h3>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        {state.kind === 'sent' ? (
          <div className="modal-body">
            <div className="notice info" style={{ marginTop: 0 }}>
              <Icon name="check" />
              <div>
                <b>{state.mock ? `Teams preview: ${state.channel}` : `Posted to ${state.channel}`}</b>
                {state.mock
                  ? 'Teams isn’t connected, so nothing was sent. This is the card the portal would post.'
                  : state.demo
                    ? 'Demo workspace — Slack isn’t connected, so no real message was sent.'
                    : `${selection.count} selected ${selection.count === 1 ? 'row' : 'rows'} shared.`}
              </div>
            </div>
            {state.mentionChat && (
              <div className="notice info">
                <Icon name="send" />
                <div>
                  <b>Group chat started with {state.mentionChat}</b>
                  It links to the post, so you can pick it up together in Slack.
                </div>
              </div>
            )}
            {state.card && <AdaptiveCardPreview card={state.card} />}
            <div className="modal-actions">
              {state.permalink && (
                <a className="btn btn-ghost" href={state.permalink} target="_blank" rel="noreferrer">
                  Open in Slack
                </a>
              )}
              <button className="btn btn-dark" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <form className="modal-body" onSubmit={send}>
            <AppSwitch app={app} onChange={(a) => (setApp(a), setState({ kind: 'editing' }))} />
            {app === 'teams' ? (
              <TeamsDestination value={teamsDest} onChange={setTeamsDest} />
            ) : slack.connected ? (
              <SlackDestination value={dest} onChange={setDest} />
            ) : (
              <div className="field">
                <label htmlFor="slack-ch">Channel</label>
                <select id="slack-ch" className="input" value={channel} onChange={(e) => setChannel(e.target.value)}>
                  {channels.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="slack-msg">Message</label>
              <textarea id="slack-msg" className="input" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} />
            </div>

            <div className={`slack-preview${app === 'teams' ? ' is-teams' : ''}`} aria-label="Preview">
              <span className="slack-avatar">{me.user.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}</span>
              <div>
                <div className="slack-meta">
                  <b>{me.user.name}</b> <span>{app === 'teams' ? `via Apex portal · ${describeTeamsDestination(teamsDest, teamsDir)} · preview` : slack.connected ? `via Apex portal · ${describeDestination(dest, directory.people)}` : 'via Apex portal'}</span>
                </div>
                <p>{message}</p>
                <div className="slack-card">
                  <b>
                    {selection.worksheet} · {selection.count} selected
                  </b>
                  <div className="slack-table">
                    <table>
                      <thead>
                        <tr>
                          {selection.columns.map((c) => (
                            <th key={c}>{c}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {selection.rows.map((r, i) => (
                          <tr key={i}>
                            {selection.columns.map((c) => (
                              <td key={c}>{r[c]}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>

            {state.kind === 'error' && <div className="error-msg">{state.message}</div>}
            <div className="modal-actions">
              {(app === 'teams' || !slack.connected) && (
                <span className="muted" style={{ marginRight: 'auto', fontSize: 12 }}>
                  {app === 'teams' ? 'Preview — Teams isn’t connected' : 'Demo — Slack isn’t connected'}
                </span>
              )}
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-dark" disabled={state.kind === 'sending' || !(app === 'teams' ? isTeamsDestinationReady(teamsDest) : slack.connected ? isDestinationReady(dest) : channel) || !message.trim()}>
                <Icon name="send" />
                {state.kind === 'sending' ? 'Posting…' : app === 'teams' ? 'Preview in Teams' : 'Post'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
