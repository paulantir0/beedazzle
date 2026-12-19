import { useEffect } from 'react'
import { Link } from 'react-router'
import { Wordmark } from '../components/Brand'
import { DashboardButton } from '../components/DashboardButton'
import { useBillingAvailable } from '../lib/billing'
import { setTitle } from '../lib/title'
import '../styles/doc.css'

const UPDATED = '19 December 2026'
const CONTACT = 'support@beedazzle.app'

/** The privacy policy. Linked from the Chrome Web Store listing, the site footer and Settings. */
export function Privacy() {
  useEffect(() => setTitle('Privacy policy'), [])
  return (
    <main className="doc">
      <DocBar />
      <PrivacyContent />
    </main>
  )
}

/** The bar over the privacy policy and the terms: Pricing (once paid plans are on sale) and the way to the dashboard. */
export function DocBar() {
  const billing = useBillingAvailable()
  return (
    <div className="doc-bar">
      <nav className="doc-bar-in" aria-label="Site">
        {billing ? (
          <Link className="doc-bar-link" to="/pricing">
            Pricing
          </Link>
        ) : null}
        <DashboardButton />
      </nav>
    </div>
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
          <li>Through your BeeDazzle account, page content, screenshots, network and console logs pass through our servers only on their way to an agent you connected, and are not stored.</li>
          <li>
            If you use BeeDazzle AI (on your free credits, or with your own key added on the dashboard), your conversation and the page content it needs go through
            our server to Amazon Bedrock (Amazon Web Services), or to Anthropic or OpenAI with your key. Amazon doesn't keep it. We keep the text of those chats so
            you can read them on your dashboard's Usage page, until you delete them or your account. Chats with a key kept only in the extension, or with the
            BeeDazzle app, never reach us.
          </li>
          <li>We store your email address, the changes you save to websites (so they reach every browser you're signed in on), your linked browsers and tokens, and an activity log of what agents did and from which IP address.</li>
          <li>If you pay for a plan or credits, Stripe handles your card. We keep only what you bought, what it cost and when.</li>
          <li>
            We use PostHog to see how BeeDazzle is used: pages and clicks on our website, screen recordings of it with what you type hidden, and counts of what you do
            with BeeDazzle. Never your page content, prompts or keys. Turn it off in Settings.
          </li>
          <li>We don't sell data, show ads, use data for anything but running BeeDazzle, or let anyone read it except to keep the service secure or when the law requires it.</li>
          <li>You can delete your account and everything stored with it from Settings at any time.</li>
        </ul>

        <h2>What the extension does in your browser</h2>
        <p>
          The extension can read and change pages on any site. It acts only when you or an agent you connected asks it to: it reads a page, clicks or types, takes a
          screenshot, reads the page's network requests and console messages, reads cookies for a site, or saves a change. Changes are CSS and JavaScript stored in
          Chrome's extension storage, kept in sync with your account while you're signed in, and run by Chrome's user scripts feature on the sites they name, until you turn them off or delete them. A small script
          packaged with the extension runs on every page to apply your saved CSS changes for that site; it reads only the extension's own storage and sends nothing.
        </p>
        <p>
          <strong>Syncing.</strong> While you're signed in to your BeeDazzle account, each change you save, edit, turn on or off or delete in the extension goes to
          api.beedazzle.app, and from there to the other browsers signed in to your account. It happens in every mode below. Signed out, your changes stay in that
          browser. Changes the BeeDazzle app makes to other apps on your computer are not synced.
        </p>
        <p>
          The extension attaches Chrome's debugger to a tab only when an agent's request needs it (real input events, screenshots of background tabs, network and
          console logs), and detaches after a minute without requests unless you asked it to keep capturing logs. Chrome shows its own banner while it is attached.
        </p>
        <p>
          Once you connect the extension to the BeeDazzle app, the app registers a small helper with Chrome (native messaging) that lets that extension, and no
          other, start the app when it is closed. The helper starts the app and exits; it reads nothing the extension sends and returns nothing.
        </p>

        <h2>Where page data goes</h2>
        <p>The extension sends page data out of your browser in only five ways, and uses only the one you chose in its settings:</p>
        <ul>
          <li>
            <strong>The BeeDazzle app</strong> (the default). The extension talks to the app on your own computer (127.0.0.1). The app runs your request in Claude
            Code or Codex, which you install and sign in to yourself, and passes it the page content it asks for. Your chats and the app's settings stay in its data
            folder on your computer. The app contacts our server only for what your BeeDazzle account does there: signing in, dictation (below), and mods you share or install.
          </li>
          <li>
            <strong>Your agents, through your BeeDazzle account</strong>. Results of agent requests, such as page text, screenshots and logs, go over an encrypted WebSocket to
            api.beedazzle.app, which passes them to the agent that asked and does not store them. Messages you type in the BeeDazzle menu or panel go the same
            way.
          </li>
          <li>
            <strong>A model with your own API key.</strong> The panel and the menu send your conversation and the page content needed for it straight to the
            provider you picked, with the key you entered: Anthropic (api.anthropic.com), OpenAI (api.openai.com), Google (generativelanguage.googleapis.com) or
            OpenRouter (openrouter.ai, which passes it on to the model you chose). Your keys stay in the extension's local storage, and each is sent only to its own
            provider. These chats never reach us. That provider's terms and privacy policy apply to that data.
          </li>
          <li>
            <strong>BeeDazzle AI</strong>, when you're signed in to your BeeDazzle account. The panel and the menu send your conversation and the page content
            needed for it to api.beedazzle.app, which passes it to Amazon Bedrock, Amazon Web Services' AI service in the United States, where Anthropic's Claude or
            OpenAI's GPT model you picked answers. Amazon runs the models itself: it doesn't store your requests or answers, doesn't share them with Anthropic or
            OpenAI, and doesn't use them to train models. If you add your own Anthropic or OpenAI key on the dashboard's Usage page, that provider's requests go from
            our server to Anthropic (api.anthropic.com) or OpenAI (api.openai.com) with your key instead, and that provider's terms and privacy policy apply to them.
            Either way we keep the text of the chat so you can read it on the Usage page (see “What we store”), and never write it to our logs.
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
          <strong>Dictation.</strong> When you dictate in the panel or the app (signed in to your BeeDazzle account), the microphone audio streams to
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
            <strong>Changes:</strong> the name, description, sites and CSS/JavaScript of each change you save in a browser signed in to your account, so your other browsers and the dashboard have them. Deleting a change deletes our copy; we keep only its id, for 400 days, so your other browsers delete theirs.
          </li>
          <li>
            <strong>Activity log:</strong> each sign-in, security change and agent tool call, with the tool's name, the site's domain (not the full address or page
            content), the agent or browser that made it, its IP address and client. Kept for 180 days.
          </li>
          <li>
            <strong>IP addresses:</strong> each IP address your account has been used from, so we can email you when a new one appears.
          </li>
          <li>
            <strong>BeeDazzle AI:</strong> for each request, the model, how many tokens it read and wrote, what it cost, when, how long it took and whether it
            finished, for your credits and the dashboard's Usage page. Kept for 400 days. Your free credits: when you got them and how much is used.
          </li>
          <li>
            <strong>BeeDazzle AI chats:</strong> the text of each chat that went through BeeDazzle AI, on your free credits or with your own key added on the
            dashboard, so you can read it back on the Usage page: your messages with what the extension sent along with them (the page's address, title and
            outline, and the site's saved changes), the answers, and the steps the AI took with what they returned, which can include text from the page. Pictures
            and files are left out, and a very long chat is shortened to about a megabyte, oldest steps first. Kept until you delete the chat, or all of them, on the Usage page, or
            delete your account. Chats with a key kept only in the extension, or with the BeeDazzle app, never reach us and aren't stored.
          </li>
          <li>
            <strong>Your own AI keys:</strong> an Anthropic or OpenAI key you add on the Usage page, encrypted with a key that only our server holds. We show you
            only its last four characters and when you added it, never the key. Removing it deletes it.
          </li>
        </ul>
        <p>
          Our web server briefly keeps access logs to diagnose problems, prevent abuse and measure visits to the public site and downloads.
          We use the time, requested path, response size, referring site, IP address and browser or installer type. To estimate unique visitors
          and downloaders, we group requests by IP address and client in memory for each report, covering up to 30 days. Only totals by time,
          platform and broad referral source go into the report. This report isn’t linked to accounts.
          The site's only cookie is the sign-in one: no advertising or tracking cookies. A new agent token's setup prompt is kept in that browser
          tab's session storage until you close the tab.
        </p>

        <h2 id="analytics">Usage analytics</h2>
        <p>
          We use PostHog, a product analytics service, to learn which parts of BeeDazzle people use, where they get stuck and what breaks, so we know what to fix and
          build next.
        </p>
        <ul>
          <li>
            <strong>On beedazzle.app</strong> (the website and the dashboard): the pages you open, the buttons and links you click and where on the page, how far
            you scroll, how fast pages load, errors in the page's code, and a screen recording of your visit to our site. The recording hides everything you type
            and blanks out email addresses, IP addresses, tokens, API keys and codes; a new token's secret, the setup prompt and the code of your changes aren't recorded
            at all. Once you're signed in, this is linked to your account's ID and email address, when you signed up and how you signed in.
          </li>
          <li>
            <strong>On our server:</strong> counts of what you do with your account, each with the time: signing up and signing in (and how), linking a browser or
            the BeeDazzle app, creating an agent token, approving a connector, each agent tool call (only the tool's name, whether it worked and how long it took),
            the site's domain when a change is saved, how long a dictation lasted, security alert emails we sent, and for BeeDazzle AI: each request's model, whether it
            worked and what it cost, getting or running out of free credits, and adding or removing your own AI key (which provider only).
          </li>
          <li>
            <strong>In the extension and the BeeDazzle app:</strong> similar usage events, such as which features are used and errors, under the same rules.
          </li>
        </ul>
        <p>
          It never includes the content of the pages you use or change, what agents read or do on a page, your prompts or chats, the code of your changes, passwords, sign-in
          codes, tokens or API keys, or dictation audio and text.
        </p>
        <p>
          Events go through beedazzle.app to PostHog's servers in the United States. PostHog works out a rough location (country and city) from your IP address. In
          your browser, PostHog keeps a random ID and its settings in local storage, not in a cookie.
        </p>
        <p>
          <strong>Turning it off.</strong> Turn off <strong>Share usage analytics</strong> in <Link to="/dashboard/settings">Settings</Link>: the website and
          our server stop sending anything about your account, on every browser you sign in with, and we remove your email address from PostHog. If your
          browser sends Do Not Track or Global Privacy Control, the website sends nothing while you're signed out; once you sign in, the switch decides.
        </p>

        <h2 id="payments">Payments</h2>
        <p>
          If you buy a plan or credits, Stripe processes the payment. You enter your card details on Stripe's pages: they go to Stripe and never reach
          BeeDazzle's servers. We give Stripe your email address and your account's ID, so each payment belongs to the right account. We keep only Stripe's IDs
          for you (your customer, subscription and invoices), your plan, and the amounts and dates of your payments and credits. Stripe's{' '}
          <a href="https://stripe.com/privacy" target="_blank" rel="noreferrer">
            privacy policy
          </a>{' '}
          covers what Stripe does with your data.
        </p>

        <h2>How we use it</h2>
        <p>
          Only to run BeeDazzle: to sign you in, relay requests between your agents and your browsers, show your dashboard, send sign-in codes and security alerts,
          protect your account, measure visits and downloads, and understand how BeeDazzle is used so we can improve it. We don't use your data for advertising, don't sell or rent it, don't use it to train AI models, and don't use it to decide
          creditworthiness or for lending. BeeDazzle's use of the data it gets through the Chrome extension complies with the Chrome Web Store User Data Policy,
          including its Limited Use requirements.
        </p>

        <h2>Who processes it</h2>
        <ul>
          <li>Amazon Web Services (Lightsail, United States) hosts the server and database.</li>
          <li>Amazon Web Services (Amazon Bedrock, United States) runs the Claude and GPT models for BeeDazzle AI, as described above.</li>
          <li>Anthropic or OpenAI, only for the requests BeeDazzle AI sends with your own key, if you add one.</li>
          <li>Stripe processes payments for plans and credits, as described under “Payments”.</li>
          <li>YouTube plays the film on our homepage. Nothing loads from YouTube until you press play.</li>
          <li>Resend sends our email (sign-in codes and security alerts) and sees your email address and the message.</li>
          <li>Deepgram transcribes dictation: it receives the audio while you dictate, under its own terms and privacy policy.</li>
          <li>PostHog (United States) receives the usage analytics described above, unless you turn them off.</li>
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
          every call is logged. You can sign out any session, unlink any browser, revoke any token, disconnect any connector, or disconnect everything at once, on the dashboard's Security page.
        </p>

        <h2>Deleting your data</h2>
        <ul>
          <li>Delete a change in the extension or ask your agent to; it disappears from the dashboard too.</li>
          <li>Unlink a browser, revoke a token or disconnect a connector on the dashboard's Security page.</li>
          <li>
            Delete your account in <Link to="/dashboard/settings">Settings</Link>. This removes your account and everything listed under “What we store” right away;
            daily database backups that still contain it are deleted within 14 days. It also removes your email address from PostHog; the usage events stay, tied
            to an ID that no longer leads to anyone. Ask us and we delete those too. One thing stays: if your account got BeeDazzle AI's free credits, we keep a
            one-way hash of your email address (not the address) with what was used of them, so the same email can't get free credits twice.
          </li>
          <li>Remove your own AI key on the dashboard's Usage page.</li>
          <li>
            Delete a BeeDazzle AI chat, or all of them, on the dashboard's Usage page. Its text is gone right away; daily database backups that still contain it
            are deleted within 14 days. What each request cost stays in your usage, without the chat.
          </li>
          <li>Removing the extension from Chrome deletes the changes, settings and API key it kept in your browser.</li>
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
