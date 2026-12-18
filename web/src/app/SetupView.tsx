// Setup: four steps from nothing to a first change, each ticked off live from /api/setup.
// Done steps fold to one line, the current one is open with its actions, later ones are titles.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, MCP_URL, type SetupState } from '../api'
import { BeeCat, type BeeCatMood } from '../components/BeeCat'
import { CopyButton } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import { track } from '../lib/analytics'
import { CHROME_STORE } from '../lib/links'
import { usePoll } from '../lib/usePoll'
import { AgentPrompt, ConnectorUrl } from './AgentPrompt'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'

type StepId = 'extension' | 'scripts' | 'agent' | 'first'

/** Sends a step that turns done while Setup is open (an agent's first call is `agent_connected`). */
function useStepsDone(done: Record<StepId, boolean> | null) {
  const before = useRef<Record<StepId, boolean> | null>(null)
  useEffect(() => {
    if (!done) return
    const was = before.current
    before.current = done
    if (!was) return
    for (const id of Object.keys(done) as StepId[]) {
      if (done[id] && !was[id]) track(id === 'agent' ? 'agent_connected' : 'setup_step_done', { step: id })
    }
  }, [done])
}

function stateOf(s: SetupState): Record<StepId, boolean> {
  return {
    extension: s.extension.linked,
    scripts: s.extension.user_scripts === true,
    agent: s.agent.used,
    first: s.mods > 0,
  }
}

export function SetupView() {
  // Poll fast while something is still pending, so ticks appear soon after they happen.
  const setup = usePoll(() => api.setup(), [], 4000)
  const [promptMade, setPromptMade] = useState(false)
  const s = setup.data
  const done = s ? stateOf(s) : null
  const order: StepId[] = ['extension', 'scripts', 'agent', 'first']
  const current = done ? (order.find((id) => !done[id]) ?? null) : null
  const left = done ? order.filter((id) => !done[id]).length : null
  useStepsDone(done)

  return (
    <div className="view">
      <ViewHeader title="Setup" />
      <div className="page setup">
        <div className="setup-intro">
          {s && current === null ? (
            <Crew mood="cheer" />
          ) : (
            <Crew mood={current === 'agent' && promptMade ? 'wave' : 'look'} />
          )}
          <div>
            <h2 className="setup-title">{!s ? 'Checking your setup…' : current === null ? 'Setup complete' : 'Set up BeeDazzle'}</h2>
            <p className="section-lede">
              {!s
                ? ' '
                : current === null
                  ? 'Press Ctrl Shift K on any page to ask for a change, or ask your agent.'
                  : left === 4
                    ? '4 steps.'
                    : `${left} of 4 steps left.`}
            </p>
          </div>
        </div>

        {setup.error && !s ? (
          <p className="error-text" role="alert">
            Couldn’t load your setup. {setup.error.message}
          </p>
        ) : null}

        {s?.app?.linked ? (
          <p className="step-lede setup-app" role="note">
            You use the BeeDazzle app{s.app.name ? ` (${s.app.name})` : ''}, which sets up the extension by itself. This checklist is only for agents
            that connect through beedazzle.app instead.
          </p>
        ) : null}

        <ol className="checklist">
          <Step
            n={1}
            title="Add the extension to Chrome"
            state={!done ? 'todo' : done.extension ? 'done' : current === 'extension' ? 'now' : 'todo'}
            summary={s?.extension.browser ? `${s.extension.browser.name} is linked${s.extension.connected ? ' and connected' : ''}.` : undefined}
          >
            <p className="step-lede">
              Install it from the Chrome Web Store. Chrome keeps it up to date.
            </p>
            <div className="step-actions">
              <a className="btn btn-primary" href={CHROME_STORE} target="_blank" rel="noreferrer" onClick={() => track('extension_install_clicked', { from: 'setup' })}>
                <Icon name="externalLink" size={14} />
                Add to Chrome
              </a>
            </div>
            <ol className="howto">
              <li>
                On the store page, click <b>Add to Chrome</b>.
              </li>
              <li>
                Click the bee, open <b>Advanced settings</b>, choose <b>Your agents, through your BeeDazzle account</b> and click <b>Link this browser</b>.
              </li>
              <li>A tab opens with a code. If it matches the one in the extension, approve it.</li>
            </ol>
          </Step>

          <Step
            n={2}
            title="Turn on Allow User Scripts"
            state={!done ? 'todo' : done.scripts ? 'done' : current === 'scripts' ? 'now' : 'todo'}
            summary="Changes can run on their sites."
          >
            <p className="step-lede">
              Without it, agents can still read and click, but saved changes won’t run.
            </p>
            <ol className="howto">
              <li>
                Open <Copyable text="chrome://extensions" /> and choose <b>Details</b> under BeeDazzle.
              </li>
              <li>
                Turn on <b>Allow User Scripts</b>.
              </li>
            </ol>
            {s && !s.extension.connected ? <p className="step-wait">Waiting for Chrome. Open it if it’s closed.</p> : null}
          </Step>

          <Step
            n={3}
            title="Connect your agent"
            state={!done ? 'todo' : done.agent ? 'done' : current === 'agent' ? 'now' : 'todo'}
            summary={s?.agent.name ? `${s.agent.name} connected.` : undefined}
          >
            <p className="step-lede">
              Paste the prompt into your agent. It adds BeeDazzle to the agent’s settings and sets up the launcher, which answers your messages when no session is
              open. Restart the agent when it asks.
            </p>
            <AgentPrompt onCreated={() => setPromptMade(true)} />
            {promptMade ? (
              <p className="step-wait live" role="status">
                <span className="live-dot" aria-hidden="true" />
                Waiting for your agent to connect…
              </p>
            ) : null}
            <details className="disclosure step-more">
              <summary>
                <Icon name="chevronRight" size={14} />
                Claude.ai or ChatGPT
              </summary>
              <div className="disclosure-body">
                <p className="step-lede">
                  Add a custom connector with this URL, then approve it on the page it opens here.
                </p>
                <ConnectorUrl url={MCP_URL} />
                <p className="help-text">Claude.ai: Settings, Connectors, Add custom connector. ChatGPT: Settings, Connectors, Create (developer mode).</p>
              </div>
            </details>
          </Step>

          <Step
            n={4}
            title="Ask for your first change"
            state={!done ? 'todo' : done.first ? 'done' : current === 'first' ? 'now' : 'todo'}
            summary={s ? `${s.mods} ${s.mods === 1 ? 'change' : 'changes'} saved.` : undefined}
          >
            <p className="step-lede">
              On any page, press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">Shift</kbd> <kbd className="kbd">K</kbd> (<kbd className="kbd">⌘</kbd>{' '}
              <kbd className="kbd">Shift</kbd> <kbd className="kbd">K</kbd> on a Mac) and type what to change, or ask your agent.
            </p>
            <ul className="ideas" aria-label="Things to try">
              <li>“Make this page dark, with a switch to turn it off”</li>
              <li>“Hide the recommendations sidebar”</li>
              <li>“Why does the checkout button do nothing? Check the console”</li>
            </ul>
          </Step>
        </ol>

        {current === null && s ? (
          <div className="setup-next">
            <TLink className="btn btn-primary" to="/dashboard/sites">
              Open Sites
            </TLink>
            <TLink className="btn" to="/dashboard/activity">
              Open Activity
            </TLink>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function Crew({ mood }: { mood: BeeCatMood }) {
  return (
    <span className="setup-crew">
      <BeeCat mood={mood} size={72} />
    </span>
  )
}

function Step({ n, title, state, summary, children }: { n: number; title: string; state: 'done' | 'now' | 'todo'; summary?: string; children: ReactNode }) {
  return (
    <li className={`check-step ${state}`} aria-current={state === 'now' ? 'step' : undefined}>
      <span className="check-mark" aria-hidden="true">
        {state === 'done' ? <Icon name="check" size={14} /> : n}
      </span>
      <div className="check-body">
        <h3 className="check-title">
          {title}
          <span className="visually-hidden">{state === 'done' ? ', done' : state === 'now' ? ', next' : ', to do'}</span>
        </h3>
        {state === 'done' && summary ? <p className="check-summary">{summary}</p> : null}
        {state === 'now' ? <div className="check-detail">{children}</div> : null}
      </div>
    </li>
  )
}

/** chrome:// links can't be opened from a web page, so they're shown with a copy button. */
function Copyable({ text }: { text: string }) {
  return (
    <span className="copyable">
      <code className="mono" translate="no">
        {text}
      </code>
      <CopyButton text={text} label="Copy" name={`Copy ${text}`} size="xs" />
    </span>
  )
}
