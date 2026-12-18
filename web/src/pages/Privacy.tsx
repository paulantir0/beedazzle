import { useEffect } from 'react'
import { Link } from 'react-router'
import { Wordmark } from '../components/Brand'
import { DashboardButton } from '../components/DashboardButton'
import { setTitle } from '../lib/title'
import '../styles/doc.css'

const UPDATED = '13 December 2026'
const CONTACT = 'support@beedazzle.app'

/** The privacy policy. Linked from the Chrome Web Store listing, the site footer and Settings. */
export function Privacy() {
  useEffect(() => setTitle('Privacy policy'), [])
  return (
    <main className="doc">
      <div className="doc-bar">
        <DashboardButton />
      </div>
      <PrivacyContent />
    </main>
  )
}

export function PrivacyContent({ embedded = false }: { embedded?: boolean }) {
  return (
      <article className="doc-body">
        {!embedded && <Link to="/" className="doc-brand" aria-label="BeeDazzle home">
          <Wordmark />
        </Link>}
        {embedded ? <h2 id="privacy-title">Privacy policy</h2> : <h1>Privacy policy</h1>}
        <p className="doc-meta">Last updated {UPDATED}</p>

        <p>
          BeeDazzle is a Chrome extension, a desktop app (the BeeDazzle app) and a hosted service (beedazzle.app and api.beedazzle.app) that let an AI agent you
          choose read, operate and permanently change the web pages you use.
        </p>

        <h2>Summary</h2>
        <ul>
          <li>With the BeeDazzle app, page content goes from Chrome to the app on your own computer, and from there only to the agent you use.</li>
          <li>Through BeeDazzle Cloud, page content, screenshots, network and console logs pass through our servers only on their way to an agent you connected, and are not stored.</li>
          <li>We store your email address, the mods you save, your linked browsers and tokens, and an activity log of what agents did and from which IP address.</li>
          <li>We don't sell data, show ads, use data for anything but running BeeDazzle, or let anyone read it except to keep the service secure or when the law requires it.</li>
          <li>You can delete your account and everything stored with it from Settings at any time.</li>
        </ul>

        <h2>What the extension does in your browser</h2>
        <p>
          The extension can read and change pages on any site. It acts only when you or an agent you connected asks it to: it reads a page, clicks or types, takes a
          screenshot, reads the page's network requests and console messages, reads cookies for a site, or saves a mod. Mods are CSS and JavaScript changes stored in
          Chrome's extension storage and run by Chrome's user scripts feature on the sites they name, until you switch them off or delete them. A small script
          packaged with the extension runs on every page to apply your saved CSS mods for that site; it reads only the extension's own storage and sends nothing.
        </p>
        <p>
          The extension attaches Chrome's debugger to a tab only when an agent's request needs it (real input events, screenshots of background tabs, network and
          console logs), and detaches after a minute without requests unless you asked it to keep capturing logs. Chrome shows its own banner while it is attached.
        </p>
        <p>
          Once you pair the extension with the BeeDazzle app, the app registers a small helper with Chrome (native messaging) that lets that extension, and no
          other, start the app when it is closed. The helper starts the app and exits; it reads nothing the extension sends and returns nothing.
        </p>

        <h2>Where page data goes</h2>
        <p>The extension sends page data out of your browser in only four ways, and uses only the one you chose in its settings:</p>
        <ul>
          <li>
            <strong>The BeeDazzle app</strong> (the default). The extension talks to the app on your own computer (127.0.0.1). The app runs your request in Claude
            Code or Codex, which you install and sign in to yourself, and passes it the page content it asks for. Your chats and the app's settings stay in its data
            folder on your computer. The app contacts our server only to sign in to your BeeDazzle account and for dictation (below).
          </li>
          <li>
            <strong>BeeDazzle Cloud</strong>. Results of agent requests, such as page text, screenshots and logs, go over an encrypted WebSocket to
            api.beedazzle.app, which passes them to the agent that asked and does not store them. Messages you type in the BeeDazzle menu or side panel go the same
            way.
          </li>
          <li>
            <strong>A model with your own API key.</strong> The side panel and the menu send your conversation and the page content needed for it straight to the
            provider you picked, with the key you entered: Anthropic (api.anthropic.com), OpenAI (api.openai.com), Google (generativelanguage.googleapis.com) or
            OpenRouter (openrouter.ai, which passes it on to the model you chose). Your keys stay in the extension's local storage, and each is sent only to its own
            provider. That provider's terms and privacy policy apply to that data.
          </li>
          <li>
            <strong>Local bridge.</strong> For development, the extension talks to a program on your own computer (127.0.0.1) and nothing leaves your machine through
            BeeDazzle.
          </li>
        </ul>
        <p>
          Your agent (for example Claude Code, Codex, Cursor, Claude.ai or ChatGPT) receives what it asks for, and its provider's terms and privacy policy cover what it
          does with it. You choose which agents to connect and what each token is allowed to do.
        </p>
        <p>
          <strong>Dictation.</strong> When you dictate in the side panel or the app (signed in to your BeeDazzle account), the microphone audio streams to
          api.beedazzle.app, which passes it to Deepgram for transcription and sends the words back. We don't record or store the audio or the words, only how long
          each dictation lasted, for the daily limit and your activity log. Nothing is recorded unless you press the microphone button, and Chrome or your computer
          asks for your permission to use the microphone first.
        </p>

        <h2>What we store</h2>
        <ul>
          <li>
            <strong>Account:</strong> your email address and when you signed up and last signed in. Sign-in codes are stored hashed and expire after 15 minutes. If
            you continue with Google, Google tells us your email address and that it has verified it; we keep only the address.
          </li>
          <li>
            <strong>Sessions, browsers, tokens and connectors:</strong> names you gave them, permissions, when and from which IP address and client (user agent) each
            was created and last used. Token secrets are stored only as hashes.
          </li>
          <li>
            <strong>Mods:</strong> the name, description, sites and CSS/JavaScript of each mod you save, synced from your linked browsers so the dashboard can list them.
          </li>
          <li>
            <strong>Activity log:</strong> each sign-in, security change and agent tool call, with the tool's name, the site's domain (not the full address or page
            content), the agent or browser that made it, its IP address and client. Kept for 180 days.
          </li>
          <li>
            <strong>Known addresses:</strong> each IP address your account has been used from, so we can email you when a new one appears.
          </li>
        </ul>
        <p>
          Our web server briefly keeps access logs to diagnose problems, prevent abuse and measure visits to the public site and downloads.
          We use the time, requested path, response size, referring site, IP address and browser or installer type. To estimate unique visitors
          and downloaders, we group requests by IP address and client in memory for each report, covering up to 30 days. Only totals by time,
          platform and broad referral source go into the report. We don’t link visits to accounts or use analytics, advertising or tracking cookies.
          The site uses a single sign-in cookie. A new agent token's setup prompt is kept in that browser tab's session storage until you
          close the tab.
        </p>

        <h2>How we use it</h2>
        <p>
          Only to run BeeDazzle: to sign you in, relay requests between your agents and your browsers, show your dashboard, send sign-in codes and security alerts,
          protect your account and measure visits and downloads. We don't use your data for advertising, don't sell or rent it, don't use it to train AI models, and don't use it to decide
          creditworthiness or for lending. BeeDazzle's use of the data it gets through the Chrome extension complies with the Chrome Web Store User Data Policy,
          including its Limited Use requirements.
        </p>

        <h2>Who processes it</h2>
        <ul>
          <li>Amazon Web Services (Lightsail, United States) hosts the server and database.</li>
          <li>Resend sends our email (sign-in codes and security alerts) and sees your email address and the message.</li>
          <li>Deepgram transcribes dictation: it receives the audio while you dictate, under its own terms and privacy policy.</li>
          <li>
            Google, only if you choose Continue with Google: it confirms your email address to us. We ask for nothing else and get no access to your Google
            account.
          </li>
        </ul>
        <p>
          We share data with no one else, except when required by law or to protect the security of the service and its users. If BeeDazzle is ever sold or merged,
          this policy will continue to apply to data collected under it.
        </p>

        <h2>Security</h2>
        <p>
          Connections use HTTPS and secure WebSockets. Agents get in only with a token or OAuth connector you approved, each limited to the permissions you chose, and
          every call is logged. You can revoke any session, browser, token or connector, or all of them at once, from the dashboard.
        </p>

        <h2>Deleting your data</h2>
        <ul>
          <li>Delete a mod from the extension or ask your agent to; it disappears from the dashboard too.</li>
          <li>Unlink a browser or revoke a token or connector in the dashboard.</li>
          <li>
            Delete your account in <Link to="/dashboard/settings">Settings</Link>. This removes your account and everything listed under “What we store” right away;
            daily database backups that still contain it are deleted within 14 days.
          </li>
          <li>Removing the extension from Chrome deletes the mods, settings and API key it kept in your browser.</li>
        </ul>
        <p>
          Email <a href={`mailto:${CONTACT}`}>{CONTACT}</a> to get a copy of your data, correct it or have it deleted.
        </p>

        <h2>Children</h2>
        <p>BeeDazzle is not meant for children under 13, and we don't knowingly collect their data.</p>

        <h2>Changes</h2>
        <p>
          If we change this policy we'll update the date above, and for significant changes we'll email account holders before they take effect.
        </p>

        <h2>Contact</h2>
        <p>
          Questions about privacy: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
        </p>
      </article>
  )
}
