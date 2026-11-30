// Setup: four steps from nothing to a first change, each ticked off live from /api/setup.
// Done steps fold to one line, the current one is open with its actions, later ones are titles.

import { useState, type ReactNode } from 'react'
import { api, MCP_URL, type SetupState } from '../api'
import { Clawd, type ClawdAnim, type ClawdSheet } from '../components/Clawd'
import { CopyButton } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import { EXTENSION_ZIP } from '../lib/links'
import { usePoll } from '../lib/usePoll'
import { AgentPrompt, ConnectorUrl } from './AgentPrompt'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'

type StepId = 'extension' | 'scripts' | 'agent' | 'first'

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

  return (
    <div className="view">
      <ViewHeader title="Setup" />
      <div className="page setup">
        <div className="setup-intro">
          {s && current === null ? (
            <Crew sheet="captain" anim="cheer" />
          ) : (
            <Crew sheet={current === 'agent' && promptMade ? 'headphones' : 'lookout'} anim={current === 'agent' && promptMade ? 'wave' : 'look'} />
          )}
          <div>
            <h2 className="setup-title">{!s ? 'Checking your setup…' : current === null ? 'You’re all set' : 'Get TamperAgent working in a few minutes'}</h2>
            <p className="section-lede">
              {!s
                ? ' '
                : current === null
                  ? 'Ask for a change on any page with Ctrl Shift K, or ask your agent. Everything it does shows up in Activity.'
                  : left === 4
                    ? 'Four steps. This page ticks each one off as soon as it’s done.'
                    : `${left} of 4 steps left. This page ticks each one off as soon as it’s done.`}
            </p>
          </div>
        </div>

        {setup.error && !s ? (
          <p className="error-text" role="alert">
            Couldn’t load your setup. {setup.error.message}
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
              TamperAgent isn’t in the Chrome Web Store yet, so it installs as an unpacked extension. It links itself to this account the first time it runs.
            </p>
            <div className="step-actions">
              <a className="btn btn-primary" href={EXTENSION_ZIP} download>
                <Icon name="download" size={14} />
                Download extension
              </a>
            </div>
            <ol className="howto">
              <li>Unzip it somewhere it can stay, like your Documents folder.</li>
              <li>
                Open <Copyable text="chrome://extensions" />, turn on <b>Developer mode</b> in the top right, choose <b>Load unpacked</b> and pick the unzipped
                folder.
              </li>
              <li>A tab opens with a code. Check it matches the one in the extension, then approve it.</li>
            </ol>
          </Step>

          <Step
            n={2}
            title="Turn on Allow User Scripts"
            state={!done ? 'todo' : done.scripts ? 'done' : current === 'scripts' ? 'now' : 'todo'}
            summary="Saved changes can run on the sites they belong to."
          >
            <p className="step-lede">
              Chrome asks for this before any extension can run code on pages. Without it, agents can still read and click, but the changes they save won’t
              load.
            </p>
            <ol className="howto">
              <li>
                Open <Copyable text="chrome://extensions" /> and choose <b>Details</b> under TamperAgent.
              </li>
              <li>
                Turn on <b>Allow User Scripts</b>. This page notices within a few seconds.
              </li>
            </ol>
            {s && !s.extension.connected ? <p className="step-wait">Waiting for Chrome. Open it if it’s closed; the extension connects on its own.</p> : null}
          </Step>

          <Step
            n={3}
            title="Connect your agent"
            state={!done ? 'todo' : done.agent ? 'done' : current === 'agent' ? 'now' : 'todo'}
            summary={s?.agent.name ? `${s.agent.name} has connected.` : undefined}
          >
            <p className="step-lede">
              Paste one prompt into your agent. It adds TamperAgent to its own settings, sets up the launcher so your messages are answered even with no session open, asks you to restart it, then checks that it can reach your browser.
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
                Using Claude.ai or ChatGPT instead
              </summary>
              <div className="disclosure-body">
                <p className="step-lede">
                  They sign in with OAuth, so there’s no token. Add a custom connector with this URL and approve it when it opens a page here.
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
            summary={s ? `${s.mods} ${s.mods === 1 ? 'mod' : 'mods'} saved so far.` : undefined}
          >
            <p className="step-lede">
              On any page, press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">Shift</kbd> <kbd className="kbd">K</kbd> (<kbd className="kbd">⌘</kbd>{' '}
              <kbd className="kbd">Shift</kbd> <kbd className="kbd">K</kbd> on a Mac) and type what to change. Or ask your agent directly.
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
              See your sites
            </TLink>
            <TLink className="btn" to="/dashboard/activity">
              Open activity
            </TLink>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function Crew({ sheet, anim }: { sheet: ClawdSheet; anim: ClawdAnim }) {
  return (
    <span className="setup-crew">
      <Clawd sheet={sheet} anim={anim} size={72} />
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
