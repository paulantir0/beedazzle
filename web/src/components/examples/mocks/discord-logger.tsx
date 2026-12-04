// Example mock: Discord in a 720px browser window, default dark look since the 2025 refresh, open on
// a direct message: the title bar, the rail with Home selected and an unread DM under it, the DM list
// (Friends, Nitro, Shop, three conversations), the floating user panel, and the chat with Mara.
// Before, Mara's second message is gone and the reply to it says "Original message was deleted".
// After, a message logger keeps it: the message is back in place in a red row marked "(deleted)",
// and the reply quotes it again. The chat is anchored to the bottom like Discord's, so the restored
// line pushes the older lines up and nothing below it moves. People and messages are invented.

import type { ExampleMeta } from '../types'
import './discord-logger.css'

export const meta: ExampleMeta = {
  id: 'discord-logger',
  order: 13,
  site: 'discord.com',
  ask: 'keep messages people delete in discord',
  what: 'Deleted messages stay on your screen, marked in red, and replies show what they said. Only on your computer.',
  kind: ['JS'],
}

const P = 'xm-discord-logger-'

/** 24px icons drawn in the style of Discord's own. The ones listed in STROKED are line icons. */
const D = {
  bubble:
    'M5 4h14a2.5 2.5 0 0 1 2.5 2.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-6.2L8 21v-3.5H5A2.5 2.5 0 0 1 2.5 15V6.5A2.5 2.5 0 0 1 5 4zM8 9.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM16 9.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z',
  friends:
    'M13.5 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM2 19.5c0-3.4 3.3-5.8 7.5-5.8s7.5 2.4 7.5 5.8v.2a1.3 1.3 0 0 1-1.3 1.3H3.3A1.3 1.3 0 0 1 2 19.7zM18.6 3.4a.9.9 0 0 1 1.2.4 8 8 0 0 1 0 7.4.9.9 0 1 1-1.6-.8 6.2 6.2 0 0 0 0-5.8.9.9 0 0 1 .4-1.2zM16.2 5.3a.9.9 0 0 1 1.2.5 4.6 4.6 0 0 1 0 3.4.9.9 0 1 1-1.7-.6 2.8 2.8 0 0 0 0-2.2.9.9 0 0 1 .5-1.1z',
  nitro:
    'M14 4a8 8 0 1 1-6.9 12H3.5a1 1 0 1 1 0-2h2.9a8 8 0 0 1-.3-2H2a1 1 0 1 1 0-2h4.3a8 8 0 0 1 .8-2H5a1 1 0 0 1 0-2h3.6A8 8 0 0 1 14 4zM14 7.6a4.4 4.4 0 1 0 0 8.8 4.4 4.4 0 0 0 0-8.8z',
  shop: 'M4 4.5h16l1 4.5a3 3 0 0 1-5.5 1.6A3 3 0 0 1 12 12a3 3 0 0 1-3.5-1.4A3 3 0 0 1 3 9zM4.5 13.2a4.5 4.5 0 0 0 4-1A4.6 4.6 0 0 0 12 13.6a4.6 4.6 0 0 0 3.5-1.4 4.5 4.5 0 0 0 4 1V19a1.5 1.5 0 0 1-1.5 1.5h-4v-4h-4v4H6A1.5 1.5 0 0 1 4.5 19z',
  add: 'M12 5v14M5 12h14',
  down: 'M7 10l5 5 5-5',
  inbox:
    'M3 13.5 5.3 5.6A2.2 2.2 0 0 1 7.4 4h9.2c1 0 1.8.6 2.1 1.6l2.3 7.9V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3.2 13.5h4.9l1.4 2.5h5l1.4-2.5h4.9',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .9-1 1.6v.4M12 17.2v.1',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.4 15.4 20 20',
  call: 'M8.2 3.4 9.9 7a1.5 1.5 0 0 1-.4 1.8L8 10a11 11 0 0 0 6 6l1.2-1.5a1.5 1.5 0 0 1 1.8-.4l3.6 1.7a1.5 1.5 0 0 1 .8 1.7l-.6 2.3A2.3 2.3 0 0 1 18.4 21 15.5 15.5 0 0 1 3 5.6a2.3 2.3 0 0 1 1.7-2.2L7 2.7a1.5 1.5 0 0 1 1.2.7z',
  video:
    'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM17.5 10.2l3-2.1a1 1 0 0 1 1.5.8v6.2a1 1 0 0 1-1.5.8l-3-2.1z',
  profile:
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6.5a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4zM6.6 17.6c1-2 3-3.1 5.4-3.1s4.4 1.1 5.4 3.1a7.6 7.6 0 0 1-10.8 0z',
  plus: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM13 7h-2v4H7v2h4v4h2v-4h4v-2h-4z',
  gift: 'M4.5 12.5H11V21H6.5a2 2 0 0 1-2-2zM13 12.5h6.5V19a2 2 0 0 1-2 2H13zM3 8.5C3 7.7 3.7 7 4.5 7H11v3.8H3zM13 7h6.5c.8 0 1.5.7 1.5 1.5v2.3h-8zM12 6.6C10.6 3.8 7.2 3.4 7.2 5.3c0 1.6 2.7 1.7 4.8 1.7 2.1 0 4.8-.1 4.8-1.7 0-1.9-3.4-1.5-4.8 1.3z',
  sticker:
    'M5 3h9v4.6a2.4 2.4 0 0 0 2.4 2.4H21v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM15.8 3.3l4.9 4.9h-3.9a1 1 0 0 1-1-1z',
  smile:
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9 8.2a1.6 1.6 0 1 1 0 3.2 1.6 1.6 0 0 1 0-3.2zM15 8.2a1.6 1.6 0 1 1 0 3.2 1.6 1.6 0 0 1 0-3.2zM7.4 13.6h9.2a4.6 4.6 0 0 1-9.2 0z',
  mic: 'M12 2.5A3.5 3.5 0 0 0 8.5 6v5a3.5 3.5 0 0 0 7 0V6A3.5 3.5 0 0 0 12 2.5zM5 10.5a7 7 0 0 0 6.2 6.95V20H8.5v1.5h7V20h-2.7v-2.55A7 7 0 0 0 19 10.5h-1.6a5.4 5.4 0 0 1-10.8 0z',
  phones:
    'M12 3a9 9 0 0 0-9 9v5.5A2.5 2.5 0 0 0 5.5 20H7a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H4.6v-1a7.4 7.4 0 0 1 14.8 0v1H17a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h1.5a2.5 2.5 0 0 0 2.5-2.5V12a9 9 0 0 0-9-9z',
  gear: 'M19.2 9.3 21.9 9.6 21.9 14.4 19.2 14.7 19 15.2 20.7 17.3 17.3 20.7 15.2 19 14.7 19.2 14.4 21.9 9.6 21.9 9.3 19.2 8.8 19 6.7 20.7 3.3 17.3 5 15.2 4.8 14.7 2.1 14.4 2.1 9.6 4.8 9.3 5 8.8 3.3 6.7 6.7 3.3 8.8 5 9.3 4.8 9.6 2.1 14.4 2.1 14.7 4.8 15.2 5 17.3 3.3 20.7 6.7 19 8.8zM12 15.3a3.3 3.3 0 1 1 0-6.6 3.3 3.3 0 0 1 0 6.6z',
  sprout: 'M11 20h2v-7h-2zM11 13H8v-1H6V9h1V8h3v1h1zM13 12h3v-1h2V7h-1V6h-3v1h-1z',
  reply: 'M10 7 5 12l5 5M5.5 12H14a5 5 0 0 1 5 5v1',
  bin: 'M9 3.5h6M4.5 6.5h15M6.5 6.5l.9 12.6A1.5 1.5 0 0 0 8.9 20.5h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12.6M10 10.5v6M14 10.5v6',
}

type Icon = keyof typeof D
const STROKED: Icon[] = ['add', 'down', 'inbox', 'help', 'search', 'reply', 'bin']

function I({ n, c = '' }: { n: Icon; c?: string }) {
  return (
    <svg className={`${P}i ${STROKED.includes(n) ? `${P}s` : ''} ${c}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={D[n]} />
    </svg>
  )
}

interface Dm {
  id: string
  name: string
  sub?: string
  sel?: boolean
  unread?: boolean
}

const DMS: Dm[] = [
  { id: 'mara', name: 'Mara', sel: true },
  { id: 'crew', name: 'weekend crew', sub: '4 Members' },
  { id: 'theo', name: 'Theo', sub: 'Playing Hollow Pines', unread: true },
]

export default function DiscordLogger({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-discord-logger ${after ? 'on' : ''}`}>
      <div className={`${P}bar`}>
        <span className={`${P}bar-name`}>
          <i className={`${P}av ${P}av-mara`} />
          Mara
        </span>
        <I n="inbox" c={`${P}bar-inbox`} />
        <I n="help" c={`${P}bar-help`} />
      </div>

      <div className={`${P}rail`}>
        <span className={`${P}srv ${P}home`}>
          <I n="bubble" />
        </span>
        <span className={`${P}srv ${P}dm`}>
          <i className={`${P}av ${P}av-theo`} />
          <b className={`${P}badge`}>1</b>
        </span>
        <span className={`${P}sep`} />
        <span className={`${P}srv ${P}srv-garden`}>
          <I n="sprout" />
        </span>
        <span className={`${P}srv ${P}srv-moon ${P}new`} />
        <span className={`${P}srv ${P}srv-vinyl`}>
          <b className={`${P}badge`}>2</b>
        </span>
        <span className={`${P}srv ${P}srv-text`}>TC</span>
        <span className={`${P}srv ${P}srv-arcade`} />
      </div>

      <div className={`${P}main`}>
        <div className={`${P}side`}>
          <div className={`${P}find`}>
            <span>Find or start a conversation</span>
          </div>
          <span className={`${P}nav`}>
            <I n="friends" />
            Friends
          </span>
          <span className={`${P}nav`}>
            <I n="nitro" />
            Nitro
          </span>
          <span className={`${P}nav`}>
            <I n="shop" />
            Shop
          </span>
          <div className={`${P}dms`}>
            Direct Messages
            <I n="add" />
          </div>
          {DMS.map((d) => (
            <span
              key={d.id}
              className={`${P}row ${d.sel ? `${P}sel` : ''} ${d.unread ? `${P}unread` : ''}`}
            >
              <i className={`${P}av ${P}av-${d.id}`} />
              <span className={`${P}row-name`}>
                {d.name}
                {d.sub && <small>{d.sub}</small>}
              </span>
            </span>
          ))}
        </div>

        <div className={`${P}chat`}>
          <div className={`${P}head`}>
            <i className={`${P}av ${P}av-mara`} />
            <b>Mara</b>
            <I n="call" />
            <I n="video" />
            <I n="profile" />
            <span className={`${P}search`}>
              Search
              <I n="search" />
            </span>
          </div>

          <div className={`${P}log`}>
            <div className={`${P}msg ${P}start`}>
              <i className={`${P}av ${P}av-moth`} />
              <div className={`${P}who`}>
                <b className={`${P}n-moth`}>mothlight</b>
                <time>Today at 9:38 PM</time>
              </div>
              <p>how was lunch with everyone??</p>
            </div>

            <div className={`${P}msg ${P}start`}>
              <i className={`${P}av ${P}av-mara`} />
              <div className={`${P}who`}>
                <b className={`${P}n-mara`}>Mara</b>
                <time>Today at 9:41 PM</time>
              </div>
              <p>ok don’t be mad</p>
            </div>
            {after && (
              <div className={`${P}msg ${P}del`}>
                <p>
                  i told sam about the party<span className={`${P}tag`}>(deleted)</span>
                </p>
              </div>
            )}
            <div className={`${P}msg`}>
              <p>never mind lol</p>
            </div>

            <div className={`${P}msg ${P}start ${P}reply`}>
              {after ? (
                <span className={`${P}quote`}>
                  <i className={`${P}av ${P}av-mara`} />
                  <b>@Mara</b>
                  <span className={`${P}quote-del`}>i told sam about the party</span>
                </span>
              ) : (
                <span className={`${P}quote ${P}gone`}>
                  <I n="reply" />
                  Original message was deleted
                </span>
              )}
              <i className={`${P}av ${P}av-moth`} />
              <div className={`${P}who`}>
                <b className={`${P}n-moth`}>mothlight</b>
                <time>Today at 9:42 PM</time>
              </div>
              <p>you told SAM??</p>
            </div>

            <div className={`${P}msg ${P}start`}>
              <i className={`${P}av ${P}av-mara`} />
              <div className={`${P}who`}>
                <b className={`${P}n-mara`}>Mara</b>
                <time>Today at 9:44 PM</time>
              </div>
              <p>told sam what 🙂</p>
            </div>
          </div>

          <div className={`${P}box`}>
            <I n="plus" c={`${P}box-plus`} />
            Message @Mara
            <I n="gift" />
            <span className={`${P}gif`}>GIF</span>
            <I n="sticker" />
            <I n="smile" />
          </div>
          <div className={`${P}typing`}>
            <span className={`${P}dots`} />
            <b>Mara</b> is typing…
          </div>
        </div>
      </div>

      <div className={`${P}me`}>
        <i className={`${P}av ${P}av-moth`} />
        <span className={`${P}me-name`}>
          mothlight
          <small>Online</small>
        </span>
        <span className={`${P}split`}>
          <I n="mic" />
          <I n="down" />
        </span>
        <span className={`${P}split`}>
          <I n="phones" />
          <I n="down" />
        </span>
        <I n="gear" c={`${P}me-gear`} />
      </div>
    </div>
  )
}
