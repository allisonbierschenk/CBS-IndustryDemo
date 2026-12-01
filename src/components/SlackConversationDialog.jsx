// Send a whole AI chat conversation (Pulse Agent or Data Agent) to Slack or Microsoft Teams.
// Slack: the server posts its own copy of the conversation — a summary message, with every answer in the thread.
// Teams (mocked, no tenant connected): the server builds the Adaptive Card it would post; the dialog shows it.
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import Icon from './Icon.jsx';
import TeamsDestination, { emptyTeamsDestination, isTeamsDestinationReady, teamsPayload, describeTeamsDestination, useTeamsDirectory, AdaptiveCardPreview } from './TeamsDestination.jsx';
import SlackDestination, { emptyDestination, isDestinationReady, destinationPayload, describeDestination, useSlackDirectory } from './SlackDestination.jsx';

const plain = (s) => String(s || '').replace(/<[^>]+>/g, '');

export default function SlackConversationDialog({ agent, agentName, conversationId, questions, onClose }) {
  const { me } = useSession();
  const slack = me.features?.slack || { connected: false };
  const directory = useSlackDirectory();
  const demoChannels = me.features?.slackChannels || [];
  const [dest, setDest] = useState(() => (slack.connected ? emptyDestination() : { type: 'channel', channel: demoChannels[0] || '', mention: '', person: '' }));
  const [app, setApp] = useState('slack'); // 'slack' | 'teams'
  const [teamsDest, setTeamsDest] = useState(emptyTeamsDestination);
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
      const r =
        app === 'teams'
          ? await api('/api/teams/conversation', { method: 'POST', body: { agent, conversationId, note, destination: teamsPayload(teamsDest) } })
          : await api('/api/slack/conversation', { method: 'POST', body: { agent, conversationId, note, destination: destinationPayload(dest) } });
      setState({ kind: 'sent', app, label: r.label, permalink: r.permalink, demo: r.demo, mock: r.mock, card: r.card, mentionChat: r.mentionChat, groupDm: r.groupDm });
    } catch (err) {
      setState({ kind: 'error', message: err.message });
    }
  };

  const ready = (app === 'teams' ? isTeamsDestinationReady(teamsDest) : isDestinationReady(dest)) && state.kind !== 'sending';
  const appName = app === 'teams' ? 'Teams' : 'Slack';

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal slack-modal" role="dialog" aria-modal="true" aria-labelledby="slack-conv-title">
        <div className="modal-head">
          <div>
            <div className="kicker">{agentName}</div>
            <h3 id="slack-conv-title">Send conversation to {appName}</h3>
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
                {state.mock
                  ? 'Teams isn’t connected, so nothing was sent. This is the card the portal would post.'
                  : state.demo
                    ? 'Demo workspace — Slack isn’t connected, so no real message was sent.'
                    : `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}, with the answers in the thread.`}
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
                <label htmlFor="slack-conv-ch">Channel</label>
                <select id="slack-conv-ch" className="input" value={dest.channel} onChange={(e) => setDest({ ...dest, channel: e.target.value })}>
                  {demoChannels.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="slack-conv-note">
                Note <span className="muted">(optional)</span>
              </label>
              <textarea id="slack-conv-note" className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Add context for whoever reads this…" />
            </div>

            <div className={`slack-preview${app === 'teams' ? ' is-teams' : ''}`} aria-label="Preview">
              <span className="slack-avatar">{me.user.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}</span>
              <div>
                <div className="slack-meta">
                  <b>Apex Client Portal</b>{' '}
                  <span>{app === 'teams' ? `${describeTeamsDestination(teamsDest, teamsDir)} · preview` : slack.connected ? describeDestination(dest, directory.people) : 'demo'}</span>
                </div>
                <p>
                  <b>{me.user.name}</b> ({me.tenant.clientName}) shared a <b>{agentName}</b> conversation
                </p>
                {note.trim() && <p className="slack-quote">{note}</p>}
                <div className="slack-card">
                  <b>{questions.length === 1 ? 'Question' : `${questions.length} questions`}</b>
                  <ol className="slack-questions">
                    {questions.map((q, i) => (
                      <li key={i}>{plain(q)}</li>
                    ))}
                  </ol>
                  <span className="muted">{app === 'teams' ? 'Every answer in one card' : 'Full answers in the thread'}</span>
                </div>
              </div>
            </div>

            {state.kind === 'error' && (
              <div className="error-msg" role="alert">
                {state.message}
              </div>
            )}
            <div className="modal-actions">
              {(app === 'teams' || !slack.connected) && (
                <span className="muted" style={{ marginRight: 'auto', fontSize: 12 }}>
                  {app === 'teams' ? 'Preview — Teams isn’t connected' : 'Demo — Slack isn’t connected'}
                </span>
              )}
              <button type="button" className="btn btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-dark" disabled={!ready}>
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

/** Slack | Microsoft Teams. */
export function AppSwitch({ app, onChange }) {
  return (
    <div className="seg app-seg" role="radiogroup" aria-label="Send with">
      <button type="button" role="radio" aria-checked={app === 'slack'} onClick={() => onChange('slack')}>
        Slack
      </button>
      <button type="button" role="radio" aria-checked={app === 'teams'} onClick={() => onChange('teams')}>
        Microsoft Teams <span className="app-seg-tag">Preview</span>
      </button>
    </div>
  );
}
