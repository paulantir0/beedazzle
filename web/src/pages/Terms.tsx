import { useEffect } from 'react'
import { Link } from 'react-router'
import { Wordmark } from '../components/Brand'
import { setTitle } from '../lib/title'
import { DocBar } from './Privacy'
import '../styles/doc.css'

const UPDATED = '18 December 2026'
const CONTACT = 'support@beedazzle.app'

/** The terms of service, on the privacy policy's frame. Linked from the site footer and /pricing. Prices and limits live on /pricing, never here. */
export function Terms() {
  useEffect(() => setTitle('Terms'), [])
  return (
    <main className="doc">
      <DocBar />
      <article className="doc-body">
        <Link to="/" className="doc-brand" aria-label="BeeDazzle home">
          <Wordmark />
        </Link>
        <h1>Terms of service</h1>
        <p className="doc-meta">Last updated {UPDATED}</p>

        <p>
          These terms are the agreement between you and BeeDazzle for using beedazzle.app, api.beedazzle.app, the BeeDazzle extension and the BeeDazzle app. By
          using them, you agree to these terms. The <Link to="/privacy">privacy policy</Link> says what we do with your data.
        </p>

        <h2>The service</h2>
        <p>
          BeeDazzle lets an AI agent you choose read, operate and change the web pages you use, and save those changes. BeeDazzle AI runs Claude and GPT models for
          you, paid with credits. We work to keep BeeDazzle running and safe, but we can't promise it will always be available or free of mistakes, and we may
          change or stop parts of it. BeeDazzle's code is open source, under the license in its repository.
        </p>

        <h2>Your account</h2>
        <ul>
          <li>Your BeeDazzle account is for one person. You need to be at least 13 to have one.</li>
          <li>Keep your email account and your sign-ins safe. You can see and end every session, browser, agent token and connector on the Security page.</li>
          <li>
            You decide which agents you connect and what they may do. You're responsible for what they do through BeeDazzle and for the changes you save.
          </li>
        </ul>

        <h2>Acceptable use</h2>
        <p>
          Don't use BeeDazzle to break the law, to get into accounts or data that aren't yours, to attack or overload websites or BeeDazzle itself, or to send spam.
          Don't resell BeeDazzle AI or share your account. We may suspend an account that does, and we'll tell you why.
        </p>

        <h2>Payments</h2>
        <p>
          Plans and credits are paid through Stripe, which processes the payment: your card details go to Stripe, not to us. Prices are on the{' '}
          <Link to="/pricing">pricing page</Link>, in US dollars. Taxes, where they apply, are shown at checkout before you pay. By buying, you allow Stripe to charge
          your card for that purchase and, for a plan, for each month until you cancel.
        </p>

        <h2>Plans and renewals</h2>
        <ul>
          <li>A plan is a monthly subscription. It renews automatically each month, and is charged at the start of each month, until you cancel it.</li>
          <li>If a payment doesn't go through, we'll ask you to update your card. Until it does, the plan's monthly credits stop.</li>
          <li>
            If we change a plan's price, we'll email you at least 30 days before. The new price applies from the start of your next month after that, and you can
            cancel before it does.
          </li>
          <li>
            If your plan includes agent servers, the hours they run past the ones it includes are paid from your prepaid credits, at the price on the pricing
            page.
          </li>
          <li>You can change your plan at any time from the Plan page. A higher plan starts right away, and you pay the difference for the rest of the month then. A lower plan starts when your current month ends.</li>
        </ul>

        <h2>Credits</h2>
        <p>BeeDazzle AI spends credits in this order: free credits, then your plan's monthly credits, then prepaid credits.</p>
        <ul>
          <li>
            <strong>Monthly credits</strong> come with a plan each month. They start again at the start of each month, and what's left of the month before doesn't
            carry over.
          </li>
          <li>
            <strong>Prepaid credits</strong> are the credits you buy. They don't expire while your account exists. They can't be exchanged for cash or moved to
            another account, and they're lost if you delete your account.
          </li>
          <li>
            <strong>Free credits</strong> are given once, while they last, and only once per person. We may change or end them at any time. Like all credits,
            they have no cash value.
          </li>
          <li>When your credits can't cover a request, BeeDazzle AI refuses it. Nothing is charged that you didn't buy.</li>
        </ul>

        <h2>Cancelling</h2>
        <p>
          Cancel your plan at any time from the <Link to="/dashboard/plan">Plan page</Link>. It stays until the end of the month you paid for, then ends: its
          monthly credits stop, and your prepaid credits stay. Deleting your account cancels your plan at once, without a refund for the rest of the month.
        </p>

        <h2>Refunds</h2>
        <ul>
          <li>Plan fees aren't refunded for part of a month.</li>
          <li>
            Prepaid credits you haven't used any of can be refunded within 14 days of buying them. Write to <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
          </li>
          <li>Where the law gives you more rights than these, those apply.</li>
        </ul>

        <h2>Your own keys</h2>
        <p>
          If you add your own Anthropic or OpenAI key, the requests that use it are billed to you by that provider, under its terms and at its prices. BeeDazzle
          never charges for them.
        </p>

        <h2>Changes to these terms</h2>
        <p>
          If we change these terms we'll update the date above, and for significant changes we'll email account holders before they take effect. Using BeeDazzle
          after that means you accept the new terms; if you don't, you can cancel your plan and delete your account.
        </p>

        <h2>Contact</h2>
        <p>
          Questions about these terms, payments or refunds: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
        </p>
      </article>
    </main>
  )
}
