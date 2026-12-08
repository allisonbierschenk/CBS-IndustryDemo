// Data Agent: floating chat bubble on every signed-in page. An OpenAI model queries Tableau through the
// Tableau MCP server. The server forwards the signed-in user's own Tableau session to MCP (passthrough
// auth), so every query runs as them and row-level security applies. Each answer shows its MCP tool calls.
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import Icon from './Icon.jsx';
import SlackConversationDialog from './SlackConversationDialog.jsx';
import InfoTip from './InfoTip.jsx';
import { SubscribeDialog } from './SubscribeButton.jsx';
import { useContact } from '../context/ContactContext.jsx';
import PulseMarkup from './PulseMarkup.jsx';
import { mask } from '../lib/mask.js';
import { AiLock } from './BenchmarkLock.jsx';

const GROUP_LABEL = { data: 'Data', agents: 'Agent', workflows: 'Workflow' };
const VIEW_PATH = { valueIntelligence: '/dashboards', aiUsage: '/ai-usage', transportation: '/transportation' };
const slug = (field) => field.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** The workflow step the agent proposed — nothing runs until the user clicks. */
function ActionCard({ action, views }) {
  const contact = useContact();
  const navigate = useNavigate();
  const [subscribe, setSubscribe] = useState(false);
  const title = views?.find((v) => v.key === action.view)?.label || 'this dashboard';
  const run = () => {
    if (action.kind === 'contact_apex') return contact('Request a change', action.message || action.reason);
    if (action.kind === 'subscribe') return setSubscribe(true);
    if (action.kind === 'open_dashboard') {
      const q = new URLSearchParams(Object.entries(action.filters || {}).map(([k, v]) => [slug(k), v])).toString();
      navigate(`${VIEW_PATH[action.view] || '/dashboards'}${q ? `?${q}` : ''}`);
    }
  };
  return (
    <div className="mcp-action">
      <div className="mcp-action-why">
        <span className="mcp-group is-workflows">Workflow</span> {action.reason}
      </div>
      <button className="btn btn-dark btn-sm" onClick={run}>
        <Icon name={action.kind === 'contact_apex' ? 'calendar' : action.kind === 'subscribe' ? 'mail' : 'dashboard'} />
        {action.label}
      </button>
      {subscribe && <SubscribeDialog viewKey={action.view} title={title} onClose={() => setSubscribe(false)} />}
    </div>
  );
}

function Steps({ steps }) {
  const [open, setOpen] = useState(false);
  if (!steps?.length) return null;
  return (
    <div className="mcp-steps">
      <button className="link-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {steps.length} Tableau MCP tool call{steps.length === 1 ? '' : 's'} {open ? '▴' : '▾'}
      </button>
      {open && (
        <ol className="mcp-step-list">
          {steps.map((s, i) => (
            <li key={i} className={s.ok ? '' : 'is-error'}>
              {s.group && <span className={`mcp-group is-${s.group}`}>{GROUP_LABEL[s.group] || s.group}</span>} <code>{s.tool}</code>
              {s.portal ? <span className="muted"> portal action, runs only if you confirm</span> : <span className="muted"> {s.ms} ms</span>}
              {s.args?.question && <div className="muted">“{s.args.question}”{s.args.metrics?.length ? ` · over ${s.args.metrics.length} followed metrics` : ''}</div>}
              {s.args?.query && <pre>{JSON.stringify(s.args.query, null, 1)}</pre>}
              {s.error && <div className="muted">{s.error}</div>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function DataAgentChat() {
  const { me } = useSession();
  const [open, setOpen] = useState(false);
  const [prep, setPrep] = useState(null); // loaded on first open
  const [messages, setMessages] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [slackOpen, setSlackOpen] = useState(false);
  const threadRef = useRef(null);
  const panelRef = useRef(null);
  const fabRef = useRef(null);
  const inputRef = useRef(null);
  // Premium feature: Standard clients still see the bubble, but it opens an upgrade card instead of the chat.
  const locked = !me.entitlements.includes('ai');

  useEffect(() => {
    if (!open || prep || locked) return;
    setPrep({ loading: true });
    api('/api/mcp/context')
      .then((d) => setPrep({ loading: false, ...d }))
      .catch((e) => setPrep({ loading: false, error: e.message }));
  }, [open, prep, locked]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Anywhere in the portal can open the Data Agent with a question: window.dispatchEvent(new CustomEvent('data-agent:ask', { detail: { question } })).
  // question is in Tableau's own words (sent as is); the chat shows it in ALPA wording.
  const pendingRef = useRef(null);
  useEffect(() => {
    const onAsk = (e) => {
      pendingRef.current = String(e.detail?.question || '');
      setOpen(true);
    };
    window.addEventListener('data-agent:ask', onAsk);
    return () => window.removeEventListener('data-agent:ask', onAsk);
  }, []);

  // Click (or tap) anywhere outside the panel collapses it, and so does Escape. Not while a dialog opened from the
  // panel is up (Share, Subscribe, Contact ALPA) or for clicks inside one, or inside the "i" popover: those sit
  // outside the panel in the DOM but belong to it.
  useEffect(() => {
    if (!open) return;
    const overlayOpen = () => document.querySelector('.modal-backdrop');
    const inside = (t) => panelRef.current?.contains(t) || fabRef.current?.contains(t) || t.closest?.('.modal-backdrop, .info-pop');
    const onDown = (e) => {
      if (slackOpen || overlayOpen() || inside(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && !slackOpen && !overlayOpen() && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    // The embedded Tableau dashboard is a cross-origin iframe: clicks in it never reach this document, but the
    // window loses focus to it. Treat that as a click outside too.
    const onBlur = () => setTimeout(() => document.activeElement?.tagName === 'IFRAME' && !slackOpen && !overlayOpen() && setOpen(false), 0);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [open, slackOpen]);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, loading]);

  // label: what the chat shows (ALPA wording). query: what's sent, when the real Tableau wording is known (suggested
  // questions, hand-offs); typed questions are sent as typed and the server turns ALPA terms back into Tableau's.
  const send = async (text, query = null) => {
    const label = text.trim();
    const question = (query || text).trim();
    if (!question || loading || asked >= limit) return;
    setMessages((m) => [...m, { role: 'user', text: label }]);
    setInput('');
    setLoading(true);
    try {
      const d = await api('/api/mcp/chat', { method: 'POST', body: { question, conversationId } });
      setConversationId(d.conversationId);
      setMessages((m) => [...m, { role: 'assistant', content: d.content, steps: d.steps, images: d.images || [], action: d.action || null, ms: d.ms }]);
    } catch (e) {
      // A rejected question at the limit isn't shown as a question asked.
      if (e.status === 429) setMessages((m) => m.slice(0, -1));
      else setMessages((m) => [...m, { role: 'error', text: e.message }]);
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setMessages([]);
    setConversationId(null);
  };
  const ready = prep?.configured && !prep.error;
  // Server enforces the cap too (HTTP 429); this keeps the UI in step with it.
  const limit = prep?.maxQuestions || 3;
  const asked = messages.filter((m) => m.role === 'user').length;
  const atLimit = asked >= limit && !loading;

  // Send a question handed over by 'data-agent:ask' once the agent is ready.
  useEffect(() => {
    if (!pendingRef.current || !prep?.configured || prep.loading || loading) return;
    const q = pendingRef.current;
    pendingRef.current = null;
    if (asked >= limit) {
      setMessages([]);
      setConversationId(null);
      setInput(mask(q));
      return;
    }
    send(mask(q), q);
  }, [prep, open]); // eslint-disable-line react-hooks/exhaustive-deps


  return (
    <>
      <button ref={fabRef} className={`mcp-fab${open ? ' is-open' : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? 'Close Data Agent' : 'Open Data Agent'} title="Data Agent: ask anything (Tableau MCP)">
        <Icon name={open ? 'close' : 'agent'} size={24} />
      </button>

      {open && locked && (
        <section ref={panelRef} className="mcp-panel mcp-locked" aria-label="Data Agent">
          <header className="mcp-panel-head">
            <div>
              <div className="title-row mcp-title">
                <b>Data Agent</b>
                <span className="mcp-tag">Premium</span>
              </div>
              <div className="muted">Ask anything about {me.tenant.shortName}&apos;s data</div>
            </div>
          </header>
          <div className="mcp-lock-body">
            <AiLock title="Unlock the Data Agent" text={`Ask anything about ${me.tenant.shortName}'s services and get answers straight from your governed Tableau data. Your security applies to every query.`} />
          </div>
        </section>
      )}

      {open && !locked && (
        <section ref={panelRef} className="mcp-panel" aria-label="Data Agent">
          <header className="mcp-panel-head">
            <div>
              <div className="title-row mcp-title">
                <b>Data Agent</b>
                <span className="mcp-tag">Tableau MCP</span>
                {ready && <InfoTip kind="mcpAgent" extra={prep} label="About the Data Agent" />}
              </div>
              <div className="muted">
                Ask anything about {me.tenant.shortName}&apos;s data{ready ? ` · ${prep.datasources.map((d) => d.label).join(', ')}` : ''}
              </div>
            </div>
            {messages.length > 0 && (
              <div className="mcp-head-actions">
                {conversationId && messages.some((m) => m.role === 'assistant') && (
                  <button className="link-btn" onClick={() => setSlackOpen(true)} disabled={loading} title="Share this conversation to Slack or Microsoft Teams">
                    Share
                  </button>
                )}
                <button className="link-btn" onClick={reset}>
                  New chat
                </button>
              </div>
            )}
          </header>

          <div className="mcp-thread" ref={threadRef}>
            {messages.length === 0 && (
              <>
                {prep?.loading && <div className="ai-loading">Connecting to Tableau MCP…</div>}
                {prep?.error && (
                  <div className="error-msg" role="alert">
                    <b>The Data Agent couldn&apos;t start.</b> {prep.error}
                  </div>
                )}
                {prep?.configured === false && (
                  <div className="error-msg" role="alert">
                    <b>Data Agent not configured.</b> Set TABLEAU_MCP_URL and OPENAI_API_KEY in .env and restart the server.
                  </div>
                )}
                {ready && (
                  <div className="mcp-starters">
                    {prep.suggested.map((q) => (
                      <button key={q.query} className="starter" onClick={() => send(q.label, q.query)}>
                        {q.label}
                        <Icon name="arrowRight" />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {messages.map((m, i) =>
              m.role === 'user' ? (
                <div key={i} className="user-msg">
                  {m.text}
                </div>
              ) : m.role === 'error' ? (
                <div key={i} className="error-msg" role="alert">
                  <b>Couldn&apos;t get an answer.</b> {m.text}
                </div>
              ) : (
                <div key={i} className="mcp-answer">
                  <PulseMarkup text={m.content} />
                  {m.images?.map((img, j) =>
                    img.unavailable ? (
                      // Tableau rendered its sign-in page instead of the view (server/lib/signInImage.cjs).
                      <div key={j} className="mcp-image-unavailable">
                        <span>Tableau couldn&apos;t render a picture of {img.view}.</span>
                        <Link className="btn btn-dark btn-sm" to={VIEW_PATH[img.key] || '/dashboards'}>
                          <Icon name="dashboard" />
                          Open dashboard
                        </Link>
                      </div>
                    ) : (
                      <figure key={j} className="mcp-image">
                        <img src={img.src} alt={`${img.view} (from Tableau, via MCP get-view-image)`} />
                        <figcaption className="muted">{img.view} · get-view-image</figcaption>
                      </figure>
                    )
                  )}
                  {m.action && <ActionCard action={m.action} views={prep?.datasources} />}
                  <Steps steps={m.steps} />
                </div>
              )
            )}

            {loading && (
              <div className="mcp-answer ai-loading">
                <span className="dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                Querying Tableau…
              </div>
            )}
          </div>

          {atLimit ? (
            <div className="mcp-limit">
              <span>
                You&apos;ve asked {limit} questions in this chat. Start a new chat to keep going.
              </span>
              <button className="btn btn-dark btn-sm" onClick={reset}>
                New chat
              </button>
            </div>
          ) : (
          <form
            className="chat-composer mcp-composer"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <input ref={inputRef} className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder={asked ? `Ask a follow-up (${limit - asked} left)…` : 'Ask about your data…'} aria-label="Ask the Data Agent" disabled={!ready} />
            <button className="btn btn-dark" type="submit" disabled={!input.trim() || loading || !ready} aria-label="Send">
              <Icon name="send" />
            </button>
          </form>
          )}
        </section>
      )}
      {slackOpen && (
        <SlackConversationDialog
          agent="data"
          agentName="Data Agent"
          conversationId={conversationId}
          questions={messages.filter((m) => m.role === 'user').map((m) => m.text)}
          onClose={() => setSlackOpen(false)}
        />
      )}
    </>
  );
}
