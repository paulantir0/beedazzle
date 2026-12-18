// Example mock: step two of an invented state DMV's online registration renewal, drawn the way New
// York's DMV transaction pages (transact3.dmv.ny.gov) look in a 720px window, scrolled down so the
// form is in view: the blue agency band, the grey band with the transaction's name, a rounded box
// above the form, a heading with a blue rule, two text boxes in Chrome's own style and two square
// blue buttons. In Chrome (before) the page's browser check has put a red "Unsupported Browser" error
// where the note goes, the text boxes are disabled and Continue is the site's dead white button.
// With the mod on the page passes the check: the usual note is back, the boxes are filled in and
// Continue is blue. The state, the text and every value are invented.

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
      <div className={`${c}-agency`}>
        <div className={`${c}-name`}>
          Department of
          <br />
          Motor Vehicles
        </div>
      </div>
      <div className={`${c}-grey`}>
        <span>Registration Renewal</span>
      </div>

      {after ? (
        <div className={`${c}-box ${c}-note`}>
          <b>Please Note:</b>
          <div className={`${c}-li`}>
            Your plate number is printed on your <u>renewal notice</u>.
          </div>
        </div>
      ) : (
        <div className={`${c}-box ${c}-error`}>
          <i />
          <b>Unsupported Browser:</b>
          <div className={`${c}-li`}>
            This transaction requires <u>Internet Explorer</u> 11.
          </div>
        </div>
      )}

      <div className={`${c}-h3`}>Enter Vehicle Information</div>

      <div className={`${c}-label`} style={{ left: 159 }}>
        Plate Number <i>*</i>
      </div>
      <div className={`${c}-input`} style={{ left: 159 }}>
        {after ? 'KXR4172' : ''}
      </div>
      <div className={`${c}-label`} style={{ left: 390 }}>
        Last Name <i>*</i>
      </div>
      <div className={`${c}-input`} style={{ left: 390 }}>
        {after ? 'Halvorsen' : ''}
      </div>

      <div className={`${c}-btn`} style={{ left: 133 }}>
        Previous
      </div>
      <div className={`${c}-btn ${c}-go`} style={{ left: 373 }}>
        Continue
      </div>
    </div>
  )
}
