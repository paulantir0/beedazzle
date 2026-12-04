// Example mock: Discord in a 720px browser window, in its default dark look since the 2025 refresh:
// the title bar with the server's name, the rail of rounded-square server icons (this one selected,
// one unread, one with a mention), the channel list with an unread channel, a mention badge and two
// people in voice (one streaming), the floating user panel over both, and #general with role
// colors, reactions, a mention and someone typing. After, a theme of the reader's own, no Nitro: a
// dusk wallpaper behind see-through panels and a pink accent on the selected server and channel,
// the mention, the reactions and the message box. The layout is the same in both. The server,
// channels, people and messages are invented.

import type { ExampleMeta } from '../types'
import './discord-themes.css'

export const meta: ExampleMeta = {
  id: 'discord-themes',
  order: 1,
  site: 'discord.com',
  ask: 'discord themes without nitro',
  what: 'A custom theme across the whole app: your own background, colors and accent. No Nitro.',
  kind: ['CSS'],
}

const P = 'xm-discord-themes-'

/** 24px icons drawn in the style of Discord's own: filled, rounded. `s` draws a stroked line icon. */
const D = {
  hash: 'M10.2 3.5 8.2 20.5M15.8 3.5l-2 17M4.5 8.5h15.5M4 15.5h15.5',
  bell: 'M12 2.5c-.8 0-1.5.7-1.5 1.5v.7A6.5 6.5 0 0 0 5.5 11v3.6l-1.6 2.5a1 1 0 0 0 .8 1.6h14.6a1 1 0 0 0 .8-1.6l-1.6-2.5V11a6.5 6.5 0 0 0-5-6.3V4c0-.8-.7-1.5-1.5-1.5zM9.4 20a2.6 2.6 0 0 0 5.2 0z',
  pin: 'M14.2 2.9a1 1 0 0 1 1.5-.2l5.6 5.6a1 1 0 0 1-.2 1.5l-2.6 1.6-2.9 2.9.4 3.3a1 1 0 0 1-.3.8l-1 1a1 1 0 0 1-1.4 0l-3.3-3.3-5.2 5.2H3.5v-1.3l5.2-5.2-3.3-3.3a1 1 0 0 1 0-1.4l1-1a1 1 0 0 1 .8-.3l3.3.4 2.9-2.9z',
  people:
    'M12.5 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM2.5 19.2c0-3.2 2.9-5.4 6.5-5.4s6.5 2.2 6.5 5.4a1.3 1.3 0 0 1-1.3 1.3H3.8a1.3 1.3 0 0 1-1.3-1.3zM15.1 4.6a3.5 3.5 0 1 1 .1 6.8 5.4 5.4 0 0 0-.1-6.8zM17.7 13.9c2.3.6 3.8 2.6 3.8 5.3a1.3 1.3 0 0 1-1.3 1.3h-3.1c.2-.4.4-.8.4-1.3 0-2.1-.7-3.9-1.9-5.2z',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.4 15.4 20 20',
  inbox: 'M3 13.5 5.3 5.6A2.2 2.2 0 0 1 7.4 4h9.2c1 0 1.8.6 2.1 1.6l2.3 7.9V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3.2 13.5h4.9l1.4 2.5h5l1.4-2.5h4.9',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.4a2.5 2.5 0 1 1 3.4 2.4c-.6.3-1 .9-1 1.6v.4M12 17.2v.1',
  down: 'M7 10l5 5 5-5',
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
  speaker:
    'M11.4 3.6a.8.8 0 0 1 1.3.6v15.6a.8.8 0 0 1-1.3.6L6.8 16H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1h2.8zM15.1 8.3a.9.9 0 0 1 1.3-.1 5.2 5.2 0 0 1 0 7.6.9.9 0 1 1-1.2-1.3 3.4 3.4 0 0 0 0-5 .9.9 0 0 1-.1-1.2zM17.9 5.6a.9.9 0 0 1 1.3-.1 9 9 0 0 1 0 13 .9.9 0 1 1-1.2-1.3 7.2 7.2 0 0 0 0-10.4.9.9 0 0 1-.1-1.2z',
  bubble: 'M5 4h14a2.5 2.5 0 0 1 2.5 2.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-6.2L8 21v-3.5H5A2.5 2.5 0 0 1 2.5 15V6.5A2.5 2.5 0 0 1 5 4zM8 9.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM16 9.2a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z',
  sprout: 'M11 20h2v-7h-2zM11 13H8v-1H6V9h1V8h3v1h1zM13 12h3v-1h2V7h-1V6h-3v1h-1z',
  micOff: 'M4 4l16 16M15.5 10.5V6a3.5 3.5 0 0 0-6.6-1.6M8.5 9v2a3.5 3.5 0 0 0 5.5 2.9M18.2 11.5a6.2 6.2 0 0 1-1 2.6M5.8 11a6.2 6.2 0 0 0 9.4 5.3M12 17.5V21',
}

type Icon = keyof typeof D
const STROKED: Icon[] = ['hash', 'search', 'inbox', 'help', 'down', 'micOff']

function I({ n, c = '' }: { n: Icon; c?: string }) {
  return (
    <svg className={`${P}i ${STROKED.includes(n) ? `${P}s` : ''} ${c}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={D[n]} />
    </svg>
  )
}

interface Msg {
  who: string
  name: string
  time: string
  lines: string[]
  ping?: boolean
  reacts?: boolean
}

const LOG: Msg[] = [
  {
    who: 'fern',
    name: 'fernbyte',
    time: 'Today at 9:12 AM',
    lines: ['the tomato seedlings came up!!', 'first time none of them damped off'],
    reacts: true,
  },
  {
    who: 'lant',
    name: 'lanternfish',
    time: 'Today at 9:20 AM',
    lines: ['still on for saturday?'],
    ping: true,
  },
  {
    who: 'moth',
    name: 'mothlight',
    time: 'Today at 9:23 AM',
    lines: ['yes! three pothos and a fern', 'and the big monstera if i can lift it'],
  },
]

export default function DiscordThemes({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-discord-themes ${after ? 'on' : ''}`}>
      <div className={`${P}wall`}>
        <svg viewBox="0 0 720 450" preserveAspectRatio="none" aria-hidden="true">
          <path className={`${P}hill1`} d="M0 300 70 262l64 22 88-60 80 46 70-30 84 44 72-36 66 26 66-20 60 18V450H0z" />
          <path className={`${P}hill2`} d="M0 348l96-34 80 24 104-40 100 42 92-28 88 30 92-22 68 14V450H0z" />
          <path className={`${P}hill3`} d="M0 392l130-22 128 22 146-20 128 22 188-16V450H0z" />
        </svg>
      </div>

      <div className={`${P}bar`}>
        <span className={`${P}bar-name`}>
          <i className={`${P}mini`} />
          Pixel Garden
        </span>
        <I n="inbox" c={`${P}bar-inbox`} />
        <I n="help" c={`${P}bar-help`} />
      </div>

      <div className={`${P}rail`}>
        <span className={`${P}srv ${P}home`}>
          <I n="bubble" />
        </span>
        <span className={`${P}sep`} />
        <span className={`${P}srv ${P}srv-garden ${P}cur`}>
          <I n="sprout" />
        </span>
        <span className={`${P}srv ${P}srv-moon ${P}new`} />
        <span className={`${P}srv ${P}srv-vinyl`}>
          <b className={`${P}badge`}>2</b>
        </span>
        <span className={`${P}srv ${P}srv-text`}>TC</span>
        <span className={`${P}srv ${P}srv-arcade`} />
        <span className={`${P}srv ${P}srv-add`} />
      </div>

      <div className={`${P}main`}>
        <div className={`${P}side`}>
          <div className={`${P}guild`}>
            Pixel Garden
            <I n="down" />
          </div>
          <div className={`${P}cat`}>
            Text Channels
            <I n="down" />
          </div>
          <span className={`${P}ch`}>
            <I n="hash" />
            welcome
          </span>
          <span className={`${P}ch ${P}ch-sel`}>
            <I n="hash" />
            general
          </span>
          <span className={`${P}ch ${P}ch-new`}>
            <I n="hash" />
            seed-swap
            <b className={`${P}count`}>1</b>
          </span>
          <span className={`${P}ch`}>
            <I n="hash" />
            show-and-tell
          </span>
          <div className={`${P}cat`}>
            Voice Channels
            <I n="down" />
          </div>
          <span className={`${P}ch`}>
            <I n="speaker" />
            Greenhouse
          </span>
          <span className={`${P}vc`}>
            <i className={`${P}av ${P}av-fern`} />
            fernbyte
            <b className={`${P}live`}>LIVE</b>
          </span>
          <span className={`${P}vc`}>
            <i className={`${P}av ${P}av-moss`} />
            quietmoss
            <I n="micOff" />
          </span>
        </div>

        <div className={`${P}chat`}>
          <div className={`${P}head`}>
            <I n="hash" c={`${P}head-hash`} />
            <b>general</b>
            <I n="bell" />
            <I n="pin" />
            <I n="people" />
            <span className={`${P}search`}>
              Search
              <I n="search" />
            </span>
          </div>

          <div className={`${P}log`}>
            {LOG.map((m) => (
              <div key={m.name} className={`${P}msg ${m.ping ? `${P}ping` : ''}`}>
                <i className={`${P}av ${P}av-${m.who}`} />
                <div className={`${P}who`}>
                  <b className={`${P}n-${m.who}`}>{m.name}</b>
                  <time>{m.time}</time>
                </div>
                {m.lines.map((l, k) => (
                  <p key={k}>
                    {m.ping && <span className={`${P}at`}>@mothlight</span>}
                    {m.ping && ' '}
                    {l}
                  </p>
                ))}
                {m.reacts && (
                  <div className={`${P}reacts`}>
                    <span className={`${P}react ${P}mine`}>🌱 4</span>
                    <span className={`${P}react`}>🍅 2</span>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className={`${P}box`}>
            <I n="plus" c={`${P}box-plus`} />
            Message #general
            <I n="gift" />
            <span className={`${P}gif`}>GIF</span>
            <I n="sticker" />
            <I n="smile" />
          </div>
          <div className={`${P}typing`}>
            <span className={`${P}dots`} />
            <b>quietmoss</b> is typing…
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
