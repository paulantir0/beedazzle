// Example mock: Discord's web app in its default dark theme, open on a direct message: the server
// rail with Home selected (an unread DM waits under it), the DM list (Friends, Nitro, Shop and four
// conversations) and the chat with Mara. Before, a reply quotes "Original message was deleted" and
// Mara's last message reads "(edited)". After, a message logger keeps both: the deleted message is
// back in place in a red row with a bin and "(deleted)", and the edited one shows its old text
// struck through above the new. The chat is anchored to the bottom like Discord's, so the two
// restored lines push Mara's first line up under the header and nothing below them moves.
// People and messages are invented.

import type { ExampleMeta } from '../types'
import './discord-logger.css'

export const meta: ExampleMeta = {
  id: 'discord-logger',
  order: 13,
  site: 'discord.com',
  ask: 'keep messages people delete in discord',
  what: 'Deleted messages stay on your screen in red, and edited ones keep their old text. Only on your computer.',
  kind: ['JS'],
}

const P = 'xm-discord-logger-'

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
  { id: 'ines', name: 'Ines', sub: 'back on monday' },
]

export default function DiscordLogger({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-discord-logger ${after ? 'on' : ''}`}>
      <div className={`${P}rail`}>
        <span className={`${P}home`} />
        <span className={`${P}srv ${P}dm ${P}u-theo`} />
        <span className={`${P}sep`} />
        <span className={`${P}srv ${P}srv-pg`} />
        <span className={`${P}srv ${P}srv-no`} />
        <span className={`${P}srv ${P}srv-tc`}>TC</span>
        <span className={`${P}srv ${P}srv-lo`} />
        <span className={`${P}srv ${P}add`} />
      </div>

      <div className={`${P}side`}>
        <div className={`${P}find`}>
          <span>Find or start a conversation</span>
        </div>
        <span className={`${P}nav ${P}nav-friends`}>Friends</span>
        <span className={`${P}nav ${P}nav-nitro`}>Nitro</span>
        <span className={`${P}nav ${P}nav-shop`}>Shop</span>
        <span className={`${P}dms`}>Direct Messages</span>
        {DMS.map((d) => (
          <span
            key={d.id}
            className={`${P}dm-row ${P}u-${d.id} ${d.sel ? `${P}sel` : ''} ${d.unread ? `${P}unread` : ''}`}
          >
            {d.name}
            {d.sub && <small>{d.sub}</small>}
          </span>
        ))}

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
          <span className={`${P}face ${P}u-mara`} />
          <b>Mara</b>
          <span className={`${P}icons`} />
          <span className={`${P}search`}>Search</span>
        </div>

        <div className={`${P}log`}>
          <div className={`${P}msg ${P}start ${P}u-mara`}>
            <span className={`${P}face`} />
            <b data-time="Today at 9:41 PM">Mara</b>
            <p>ok don’t be mad</p>
          </div>
          {after && (
            <p className={`${P}msg ${P}del`}>
              i told Sam about the party<span className={`${P}tag`}>(deleted)</span>
            </p>
          )}
          <div className={`${P}msg`}>
            {after && <p className={`${P}old`}>it slipped out at lunch</p>}
            <p>
              never mind lol<span className={`${P}tag`}>(edited)</span>
            </p>
          </div>

          <div className={`${P}msg ${P}start ${P}reply ${P}u-moth`}>
            {after ? (
              <span className={`${P}quote`}>
                <span className={`${P}qface ${P}u-mara`} />
                <b>@Mara</b>i told Sam about the party
              </span>
            ) : (
              <span className={`${P}quote ${P}gone`}>Original message was deleted</span>
            )}
            <span className={`${P}face`} />
            <b data-time="Today at 9:42 PM">mothlight</b>
            <p>you told SAM??</p>
          </div>

          <div className={`${P}msg ${P}start ${P}u-mara`}>
            <span className={`${P}face`} />
            <b data-time="Today at 9:44 PM">Mara</b>
            <p>told sam what 🙂</p>
          </div>

          <div className={`${P}msg ${P}start ${P}u-moth`}>
            <span className={`${P}face`} />
            <b data-time="Today at 9:44 PM">mothlight</b>
            <p>i saw the notification mara</p>
          </div>
        </div>

        <div className={`${P}box`}>Message @Mara</div>
      </div>
    </div>
  )
}
