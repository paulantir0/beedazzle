// Example mock: the first step of an invented state DMV's online registration renewal, built in the
// mid 2000s for Internet Explorer: a navy header with the seal, a bevelled nav bar, a link column
// on the left and the form in a bordered table. In Chrome (before) a script has swapped the
// instructions for an "Internet Explorer required" warning, the fields are disabled, the ActiveX date
// picker is a dead plug-in box and Continue is greyed out. With the mod on the page behaves as if it
// were in IE: the instructions are back, the fields take input, the date picker is a plain date
// field and Continue works. The State of Kanowa, its seal and every value are invented.

import type { ReactNode } from 'react'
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

const uri = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg.replace(/\n\s*/g, ''))}")`

/** The state seal: a navy ring lettered in gold around a road running into the mountains. */
const SEAL = uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60">
<defs>
<path id="r" d="M30 30m-22.6 0a22.6 22.6 0 1 1 45.2 0a22.6 22.6 0 1 1-45.2 0"/>
<linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="#f3dc8a"/><stop offset="1" stop-color="#b08a1e"/></linearGradient>
<linearGradient id="s" x2="0" y2="1"><stop offset="0" stop-color="#f6d98a"/><stop offset=".55" stop-color="#9cc3e6"/></linearGradient>
<clipPath id="c"><circle cx="30" cy="30" r="16.6"/></clipPath>
</defs>
<circle cx="30" cy="30" r="29.4" fill="url(#g)" stroke="#6b5310" stroke-width=".8"/>
<circle cx="30" cy="30" r="26.4" fill="#0f2c5c" stroke="#e9cf72" stroke-width=".8"/>
<text font-family="Georgia,serif" font-size="5.2" font-weight="bold" fill="#f1d77c" letter-spacing=".55"><textPath href="#r">STATE OF KANOWA ★ DEPT. OF MOTOR VEHICLES ★</textPath></text>
<circle cx="30" cy="30" r="17.4" fill="#f1d77c"/>
<g clip-path="url(#c)">
<rect width="60" height="60" fill="url(#s)"/>
<circle cx="30" cy="31" r="6" fill="#fff3c4"/>
<path d="M12 36l7-8 4 4 6-9 7 8 4-3 9 8v14H12z" fill="#3f6b48"/>
<path d="M12 39l9-4 7 2 8-3 12 4v12H12z" fill="#5d8a3c"/>
<path d="M28.4 33h3.2l6 17h-15.2z" fill="#4a4a4a"/>
<path d="M30 34.5v2.4M30 39v3M30 44.5v4" stroke="#ffe680" stroke-width=".9"/>
</g>
<circle cx="30" cy="30" r="16.6" fill="none" stroke="#b08a1e" stroke-width=".8"/>
</svg>`)

/** The header picture's right end: the capitol and the hills behind it, faint on the navy. */
const SKYLINE = uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 76">
<path d="M0 76V58l30-14 26 10 34-22 30 18 40-16 34 16 28-10 40 18 38-14v52z" fill="#fff" fill-opacity=".06"/>
<path d="M120 76V60h10v-6h8v-8h4v-4c0-6 3-10 8-12v-6h2v6c5 2 8 6 8 12v4h4v8h8v6h10v16z" fill="#fff" fill-opacity=".1"/>
<path d="M100 76v-8h120v8z" fill="#fff" fill-opacity=".08"/>
</svg>`)

const NAV = ['Home', 'Driver Licenses', 'Vehicles', 'Online Services', 'Office Locations', 'Forms', 'FAQs']

const SIDE = [
  'Renew Registration',
  'Renew Driver License',
  'Change of Address',
  'Order Specialty Plates',
  'Request Driving Record',
  'Pay a Traffic Ticket',
  'Schedule a Road Test',
  'Check Title Status',
]

function Field({ label, children, tall = false }: { label: string; children: ReactNode; tall?: boolean }) {
  return (
    <div className={`${c}-row ${tall ? `${c}-tall` : ''}`}>
      <span className={`${c}-label`}>
        <b>*</b> {label}
      </span>
      <span className={`${c}-cell`}>{children}</span>
    </div>
  )
}

export default function DmvForm({ after }: { after: boolean }) {
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      <div className={`${c}-head`} style={{ backgroundImage: `${SKYLINE}, linear-gradient(180deg, #1b4785, #0c2b5b)` }}>
        <i className={`${c}-seal`} style={{ backgroundImage: SEAL }} />
        <small className={`${c}-state`}>STATE OF KANOWA</small>
        <b className={`${c}-title`}>Department of Motor Vehicles</b>
        <em className={`${c}-tag`}>Serving Kanowa drivers since 1921</em>
        <span className={`${c}-util`}>
          <u>Kanowa.gov</u> | <u>Contact Us</u> | <u>Site Map</u> | <u>Español</u>
        </span>
        <span className={`${c}-search`}>
          <i />
          <span className={`${c}-btn`}>Search</span>
        </span>
      </div>

      <div className={`${c}-nav`}>
        {NAV.map((n) => (
          <span key={n} className={n === 'Online Services' ? `${c}-here` : undefined}>
            {n}
          </span>
        ))}
      </div>

      <div className={`${c}-side`}>
        <div className={`${c}-box`}>
          <b>Online Services</b>
          {SIDE.map((s, i) => (
            <u key={s} className={i === 0 ? `${c}-cur` : undefined}>
              {s}
            </u>
          ))}
        </div>
        <div className={`${c}-help`}>
          <b>Need Help?</b>
          Call 1-800-555-0142
          <br />
          Mon - Fri, 8 a.m. - 5 p.m.
        </div>
        <span className={`${c}-badge`}>
          <i>e</i>
          best viewed with
          <b>IE 6.0+</b>
        </span>
      </div>

      <div className={`${c}-main`}>
        <div className={`${c}-crumbs`}>
          <u>Home</u> &gt; <u>Online Services</u> &gt; Vehicle Registration Renewal
        </div>
        <div className={`${c}-h1`}>
          Vehicle Registration Renewal
          <u className={`${c}-print`}>Printer Friendly</u>
        </div>
        <div className={`${c}-steps`}>
          <b>Step 1: Vehicle</b> &raquo; Step 2: Insurance &raquo; Step 3: Payment &raquo; Step 4: Receipt
        </div>

        {after ? (
          <div className={`${c}-note`}>
            <b>Before you begin:</b> have your renewal notice and proof of insurance ready. Fields marked with an
            asterisk (<span>*</span>) are required. For your security, this session times out after 20 minutes of
            inactivity. Questions? Call 1-800-555-0142.
          </div>
        ) : (
          <div className={`${c}-warn`}>
            <i />
            <b>This site requires Microsoft Internet Explorer 6.0 or higher.</b>
            Your browser is not supported. Online forms will not work correctly. Please use Internet Explorer with
            ActiveX controls enabled. <u>Download Internet Explorer</u>
          </div>
        )}

        <div className={`${c}-form`}>
          <div className={`${c}-th`}>
            Vehicle Information<span>* Required field</span>
          </div>
          <Field label="License Plate Number:">
            <span className={`${c}-in`} style={{ width: 110 }}>
              {after ? '8RKD415' : ''}
            </span>
          </Field>
          <Field label="Last 5 Digits of VIN:">
            <span className={`${c}-in`} style={{ width: 58 }}>
              {after ? '43917' : ''}
            </span>
            <u className={`${c}-what`}>What&apos;s this?</u>
          </Field>
          <Field label="County of Residence:">
            <span className={`${c}-in ${c}-sel`} style={{ width: 150 }}>
              {after ? 'Marlow' : '-- Select County --'}
            </span>
          </Field>
          <Field label="Insurance Effective Date:" tall>
            {after ? (
              <>
                <span className={`${c}-in`} style={{ width: 80 }}>
                  11/28/2026
                </span>
                <span className={`${c}-btn ${c}-cal`} />
                <small>(mm/dd/yyyy)</small>
              </>
            ) : (
              <span className={`${c}-plugin`}>
                <i />
                This plug-in is not supported
              </span>
            )}
          </Field>
          <div className={`${c}-foot`}>
            <span className={`${c}-btn`}>Cancel</span>
            <span className={`${c}-btn ${c}-go`}>Continue &gt;&gt;</span>
          </div>
        </div>
      </div>
    </div>
  )
}
