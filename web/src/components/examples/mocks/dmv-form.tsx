// Example mock: step two of an invented state DMV's online registration renewal, drawn the way New
// York's DMV transaction pages (transact3.dmv.ny.gov) look in a 720px window scrolled down 110px:
// the blue agency band, the grey band with the transaction's name, the rounded note box, the
// heading over its blue rule, the red required-fields line, the first field's label and help line,
// and the top of its text box at the bottom edge. In Chrome (before) the page's browser check has
// put its red "Unsupported Browser" error box where the note goes and disabled the form, so the text
// box is Chrome's grey disabled one. With the mod on the page passes the check: the usual note is
// back and the text box is live and filled in. The state, the note, the help line and the plate
// number are invented.

import type { ExampleMeta } from '../types'
import './dmv-form.css'

export const meta: ExampleMeta = {
  id: 'dmv-form',
  order: 4,
  site: 'dmv.example.gov',
  ask: 'the dmv site only works in internet explorer, fix it',
  what: 'Gets past the Internet Explorer check and makes the form work in Chrome.',
  kind: ['JS'],
}

const c = 'xm-dmv-form'

export default function DmvForm({ after }: { after: boolean }) {
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      <div className={`${c}-agency`}>{'Department of\nMotor Vehicles'}</div>
      <div className={`${c}-grey`}>Renew Registration</div>

      {after ? (
        <div className={`${c}-box`}>
          <b>Please Note:</b>
          <div className={`${c}-li`}>
            If you have moved, you can also <u>change your address </u> online.
          </div>
        </div>
      ) : (
        <div className={`${c}-box ${c}-error`}>
          <b>Unsupported Browser:</b>
          <div className={`${c}-ol`}>
            This transaction requires <u>Internet Explorer 11</u>.
          </div>
          <div className={`${c}-ol`}>Please switch browsers to continue.</div>
        </div>
      )}

      <div className={`${c}-h3`}>Enter Vehicle / Trailer Information</div>
      <div className={`${c}-req`}>Required fields are marked with an asterisk (*).</div>
      <div className={`${c}-label`}>Plate Number</div>
      <div className={`${c}-help`}>
        Your plate number and registration class are on your{' '}
        <u>registration card and your renewal notice. </u>
      </div>
      <div className={`${c}-input`}>{after ? 'KXR4172' : ''}</div>
    </div>
  )
}
