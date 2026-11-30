// Example mock: step 3 of an invented state's online registration renewal, as it is in Chrome (an
// "unsupported browser" alert, a VIN box that refuses pastes, date boxes left empty, a Continue
// button that never wakes up and a session about to time out) and with the mod on, where the same
// form just works. The state of Kanowa, its seal and every value are invented.

import type { ExampleMeta } from '../types'
import './dmv-form.css'

export const meta: ExampleMeta = {
  id: 'dmv-form',
  order: 4,
  site: 'dmv.example.gov',
  ask: 'the dmv site only works in internet explorer, fix it',
  what: 'Turns paste back on, keeps the session alive and makes Continue work in Chrome.',
  kind: ['JS'],
}

const NAV = ['Home', 'Driver Licenses', 'Vehicles', 'Titles & Plates', 'Online Services', 'Locations']

export default function DmvForm({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-dmv-form ${after ? 'on' : ''}`}>
      <div className="xm-dmv-form-gov">
        An official website of the State of Kanowa <u>Here&rsquo;s how you know</u>
      </div>

      <div className="xm-dmv-form-head">
        <span className="xm-dmv-form-seal" />
        <div className="xm-dmv-form-name">
          <small>State of Kanowa</small>
          Department of Motor Vehicles
        </div>
        <div className="xm-dmv-form-links">
          <u>Español</u> | <u>Help</u> | <u>Sign Out</u>
        </div>
      </div>

      <div className="xm-dmv-form-nav">
        {NAV.map((n) => (
          <span key={n} className={n === 'Vehicles' ? 'xm-dmv-form-here' : undefined}>
            {n}
          </span>
        ))}
      </div>

      <div className="xm-dmv-form-crumbs">
        <u>Home</u> › <u>Vehicles</u> › Registration Renewal
      </div>

      {after ? (
        <div className="xm-dmv-form-alert xm-dmv-form-ok">
          <b>Works in Chrome.</b> Paste, date lists and Continue are back on.
        </div>
      ) : (
        <div className="xm-dmv-form-alert">
          <b>Unsupported browser.</b> Please use Internet Explorer 11 to renew online.
        </div>
      )}

      <div className="xm-dmv-form-h1">Registration Renewal</div>
      <div className="xm-dmv-form-step">
        Step 3 of 5: Vehicle
        <i />
      </div>

      <div className="xm-dmv-form-set">
        <span className="xm-dmv-form-legend">Vehicle Information</span>

        <div className="xm-dmv-form-row xm-dmv-form-tall">
          <span className="xm-dmv-form-label">Vehicle ID Number (VIN):</span>
          <span className="xm-dmv-form-box xm-dmv-form-vin">{after ? '1KNW4A2X8NP043917' : ''}</span>
          <u className="xm-dmv-form-help">Where is my VIN?</u>
          <span className="xm-dmv-form-note">
            {after ? '17 characters, letters and numbers only' : 'Pasting is disabled. Please type all 17 characters.'}
          </span>
        </div>

        <div className="xm-dmv-form-row">
          <span className="xm-dmv-form-label">License Plate Number:</span>
          <span className="xm-dmv-form-box xm-dmv-form-plate">8RKD415</span>
        </div>

        <div className="xm-dmv-form-row">
          <span className="xm-dmv-form-label">Owner Date of Birth:</span>
          <span className="xm-dmv-form-box xm-dmv-form-pick xm-dmv-form-month">{after ? 'April' : '-- Month --'}</span>
          <span className="xm-dmv-form-box xm-dmv-form-pick xm-dmv-form-day">{after ? '17' : 'Day'}</span>
          <span className="xm-dmv-form-box xm-dmv-form-pick xm-dmv-form-year">{after ? '1986' : 'Year'}</span>
        </div>
      </div>

      <div className="xm-dmv-form-best">Best viewed in Internet Explorer 11 at 1024 x 768</div>
      <div className="xm-dmv-form-btns">
        <span className="xm-dmv-form-back">« Back</span>
        <span className="xm-dmv-form-go">Continue »</span>
      </div>

      <div className="xm-dmv-form-time">
        {after ? (
          <>Session kept alive. You will stay signed in while this page is open.</>
        ) : (
          <>
            Your session will expire in <b>0:58</b>. Unsaved information will be lost.
          </>
        )}
      </div>
    </div>
  )
}
