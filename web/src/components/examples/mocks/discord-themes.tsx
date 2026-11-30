// Example mock: Discord's web app in its default dark theme, open on a server: the rail with the
// server selected (pill), one unread and one with a mention badge, the channel list with an unread
// channel and two people in voice, the user panel, and #general with grouped messages, role colors,
// reactions and a mention. After, a theme of the reader's own with no Nitro: a dusk wallpaper behind
// see-through panels, a peach and pink accent on the selected channel, the pills, the mention and
// the message box, and the user panel lifted into a rounded card. Nothing moves. The server,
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

const TEXT_CHANNELS = ['welcome', 'general', 'seed-swap', 'show-and-tell']

export default function DiscordThemes({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-discord-themes ${after ? 'on' : ''}`}>
      <div className={`${P}rail`}>
        <span className={`${P}home`} />
        <span className={`${P}sep`} />
        <span className={`${P}srv ${P}srv-pg`} />
        <span className={`${P}srv ${P}srv-no`} />
        <span className={`${P}srv ${P}srv-tc`}>TC</span>
        <span className={`${P}srv ${P}srv-lo`} />
        <span className={`${P}srv ${P}srv-ar`} />
        <span className={`${P}srv ${P}add`} />
      </div>

      <div className={`${P}side`}>
        <b className={`${P}guild`}>Pixel Garden</b>
        <span className={`${P}cat`}>Text Channels</span>
        {TEXT_CHANNELS.map((c) => (
          <span
            key={c}
            className={`${P}ch ${c === 'general' ? `${P}sel` : ''} ${c === 'seed-swap' ? `${P}unread` : ''}`}
          >
            {c}
          </span>
        ))}
        <span className={`${P}cat`}>Voice Channels</span>
        <span className={`${P}ch ${P}voice`}>Greenhouse</span>
        <span className={`${P}in ${P}u-fern`}>fernbyte</span>
        <span className={`${P}in ${P}u-moss`}>quietmoss</span>

        <div className={`${P}me`}>
          <span className={`${P}face ${P}u-moth`} />
          <b>
            mothlight<small>Online</small>
          </b>
          <span className={`${P}tools`} />
        </div>
      </div>

      <div className={`${P}chat`}>
        <div className={`${P}head`}>
          <b>general</b>
          <span className={`${P}icons`} />
          <span className={`${P}search`}>Search</span>
        </div>

        <div className={`${P}log`}>
          <div className={`${P}msg ${P}start ${P}u-fern`}>
            <span className={`${P}face`} />
            <b data-time="Today at 9:12 AM">fernbyte</b>
            <p>the tomato seedlings came up!!</p>
            <div className={`${P}reacts`}>
              <span className={`${P}mine`}>🌱 4</span>
              <span>🍅 2</span>
            </div>
          </div>

          <div className={`${P}msg ${P}start ${P}u-moss`}>
            <span className={`${P}face`} />
            <b data-time="Today at 9:14 AM">quietmoss</b>
            <p>pics or it didn’t happen</p>
          </div>
          <p className={`${P}msg`}>ok wait, they’re adorable</p>

          <div className={`${P}msg ${P}start ${P}ping ${P}u-lant`}>
            <span className={`${P}face`} />
            <b data-time="Today at 9:20 AM">lanternfish</b>
            <p>
              <span className={`${P}at`}>@mothlight</span> cuttings for Saturday?
            </p>
          </div>

          <div className={`${P}msg ${P}start ${P}u-moth`}>
            <span className={`${P}face`} />
            <b data-time="Today at 9:23 AM">mothlight</b>
            <p>yes! three pothos and a fern</p>
          </div>
        </div>

        <div className={`${P}box`}>Message #general</div>
      </div>
    </div>
  )
}
