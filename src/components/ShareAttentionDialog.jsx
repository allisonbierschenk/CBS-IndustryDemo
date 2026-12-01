// Share the Home page "Needs attention" summary to Slack (real) or Microsoft Teams (mocked preview).
// The server sends its own cached copy of the summary this user is looking at (POST /api/attention/share).
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import Icon from './Icon.jsx';
import { AppSwitch } from './SlackConversationDialog.jsx';
import SlackDestination, { emptyDestination, isDestinationReady, destinationPayload, describeDestination, useSlackDirectory } from './SlackDestination.jsx';
import TeamsDestination, { emptyTeamsDestination, isTeamsDestinationReady, teamsPayload, describeTeamsDestination, useTeamsDirectory, AdaptiveCardPreview } from './TeamsDestination.jsx';

export default function ShareAttentionDialog({ metrics = [], onTrack = [], onClose }) {
  const { me } = useSession();
  const slackOn = Boolean(me.features?.slack?.connected);
  const [app, setApp] = useState(slackOn ? 'slack' : 'teams');
  const [dest, setDest] = useState(emptyDestination);
  const [teamsDest, setTeamsDest] = useState(emptyTeamsDestination);
  const slackDir = useSlackDirectory();
  const teamsDir = useTeamsDirectory();
  const [note, setNote] = useState('');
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
      const destination = app === 'teams' ? teamsPayload(teamsDest) : destinationPayload(dest);
      const r = await api('/api/attention/share', { method: 'POST', body: { app, note, destination } });
      setState({ kind: 'sent', label: r.label, permalink: r.permalink, mock: r.mock, card: r.card, mentionChat: r.mentionChat, groupDm: r.groupDm });
    } catch (err) {
      setState({ kind: 'error', message: err.message });
    }
  };

  const ready = (app === 'teams' ? isTeamsDestinationReady(teamsDest) : isDestinationReady(dest)) && state.kind !== 'sending';
  const appName = app === 'teams' ? 'Teams' : 'Slack';

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal slack-modal" role="dialog" aria-modal="true" aria-labelledby="att-share-title">
        <div className="modal-head">
          <div>
            <div className="kicker">Needs attention</div>
            <h3 id="att-share-title">Share to {appName}</h3>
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
                <b>{state.mock ? `Teams preview: ${state.label}` : `Sent to ${state.label}`}</b>
                {state.mock ? 'Teams isn’t connected, so nothing was sent. This is the card the portal would post.' : 'The off-track metrics are in the post; Pulse’s full summary is in the thread.'}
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
            {app === 'teams' ? <TeamsDestination value={teamsDest} onChange={setTeamsDest} /> : slackOn ? <SlackDestination value={dest} onChange={setDest} /> : <div className="error-msg">Slack isn&apos;t connected on this server.</div>}
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="att-share-note">
                Note <span className="muted">(optional)</span>
              </label>
              <textarea id="att-share-note" className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="e.g. Can we cover these in Thursday’s review?" />
            </div>

            <div className={`slack-preview${app === 'teams' ? ' is-teams' : ''}`} aria-label="Preview">
              <span className="slack-avatar">{me.user.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}</span>
              <div>
                <div className="slack-meta">
                  <b>Apex Client Portal</b> <span>{app === 'teams' ? `${describeTeamsDestination(teamsDest, teamsDir)} · preview` : describeDestination(dest, slackDir.people)}</span>
                </div>
                <p>
                  <b>{me.user.name}</b> ({me.tenant.clientName}) shared <b>Needs attention</b> from their metrics
                </p>
                {note.trim() && <p className="slack-quote">{note}</p>}
                <div className="slack-card">
                  <b>{metrics.length ? `${metrics.length} off track` : 'Summary'}</b>
                  {metrics.length > 0 && (
                    <ol className="slack-questions">
                      {metrics.slice(0, 8).map((m) => (
                        <li key={m.metricId || m.name}>
                          {m.name}
                          {m.issue ? ` — ${m.issue}` : ''}
                        </li>
                      ))}
                    </ol>
                  )}
                  {onTrack.length > 0 && <span className="muted">On track: {onTrack.map((o) => o.name).join(' · ')}</span>}
                  <span className="muted">{app === 'teams' ? 'Pulse’s full summary in the card' : 'Pulse’s full summary in the thread'}</span>
                </div>
              </div>
            </div>

            {state.kind === 'error' && (
              <div className="error-msg" role="alert">
                {state.message}
              </div>
            )}
            <div className="modal-actions">
              {app === 'teams' && (
                <span className="muted" style={{ marginRight: 'auto', fontSize: 12 }}>
                  Preview — Teams isn&apos;t connected
                </span>
              )}
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-dark" disabled={!ready || (app === 'slack' && !slackOn)}>
                <Icon name="send" />
                {state.kind === 'sending' ? 'Sending…' : app === 'teams' ? 'Preview in Teams' : 'Send'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
