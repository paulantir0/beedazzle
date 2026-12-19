// Example mock: the published Record room mod (beedazzle.app/mods/paulantir0/record-room) on Spotify's web
// player, a 1200 x 750 window drawn at 60%. Before, Liked Songs as Spotify shows it, with the queue open.
// After, the mod's 3D shop where the list was, with the mod's own controls. The picture is the mod's real
// room, photographed with invented records. The library, songs, artists and covers are invented.

import type { ExampleMeta } from '../types'
import './spotify-room.css'
import shop from './spotify-room-shop.avif'

export const meta: ExampleMeta = {
  id: 'spotify-room',
  order: 2.5,
  site: 'open.spotify.com',
  ask: 'turn my spotify library into a record store',
  what: 'A 3D record shop with your albums in the bins. Walk the aisles, pull one out and play it.',
  kind: ['CSS', 'JS'],
}

const P = 'xm-spotify-room-'

/** 24px line icons, except the ones in FILLED. */
const D = {
  home: 'M4 10.5 12 4l8 6.5V20h-5.5v-6h-5v6H4z',
  search: 'M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.4 15.4 20.5 20.5',
  browse: 'M4 11h16l-1.5 9h-13zM6 11V5h12v6M10 15h4',
  bell: 'M12 3.5a6 6 0 0 0-6 6V14l-1.7 3h15.4L18 14V9.5a6 6 0 0 0-6-6zM9.8 20h4.4',
  library: 'M4.5 4v16M10 4v16M14.5 4.6l5 15',
  heart: 'M12 20.5 4.2 12.7a5 5 0 0 1 7.1-7.1l.7.7.7-.7a5 5 0 0 1 7.1 7.1z',
  play: 'M7 4.2v15.6L20 12z',
  pause: 'M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z',
  prev: 'M6 5h2v14H6zM19 5v14L9 12z',
  next: 'M16 5h2v14h-2zM5 5v14l10-7z',
  shuffle: 'M4 7h3.5L16 17h4M4 17h3.5l2.6-3M13.5 10 16 7h4M17.5 4.5 20 7l-2.5 2.5M17.5 14.5 20 17l-2.5 2.5',
  loop: 'M7 6h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-6M7 6a3 3 0 0 0-3 3v5a3 3 0 0 0 3 3h1M13.5 14 10.5 17l3 3',
  clock: 'M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM12 7.5V12l3 2',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.5M4 12h.5M4 18h.5',
  cube: 'M12 3.5 19.5 7.8v8.4L12 20.5l-7.5-4.3V7.8zM4.5 7.8 12 12l7.5-4.2M12 12v8.5',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  close: 'M6 6l12 12M18 6 6 18',
  disc: 'M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17zM12 9.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
  left: 'M14.5 6 9 12l5.5 6',
  right: 'M9.5 6 15 12l-5.5 6',
  wall: 'M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z',
  mouse: 'M12 3.5a5 5 0 0 1 5 5v7a5 5 0 0 1-10 0v-7a5 5 0 0 1 5-5zM12 7v3.5',
  volume: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
}
type Icon = keyof typeof D
const FILLED: Icon[] = ['heart', 'play', 'pause', 'prev', 'next']

function I({ n, c = '' }: { n: Icon; c?: string }) {
  return (
    <svg className={`${P}i ${FILLED.includes(n) ? `${P}f` : ''} ${c ? P + c : ''}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={D[n]} />
    </svg>
  )
}

/** Title, artist, album, date added, length. The cover is `c<n>` in the CSS. */
const SONGS: [string, string, string, string, string][] = [
  ['Paper Lantern', 'Ada Vale', 'Small Hours', '3 days ago', '3:24'],
  ['Night Bus', 'Jun-Po', 'Last Stop First', '5 days ago', '2:58'],
  ['Honey Hour', 'The Larks', 'Honey Hour', '1 week ago', '4:11'],
  ['My Kite, My Map', 'Theo Marsh', 'Weather Reports', '1 week ago', '3:37'],
  ['Low Tide', 'Mira Sol', 'Salt & Copper', '2 weeks ago', '3:05'],
  ['Corner Shop', 'OSKAR', 'Corner Shop', '3 weeks ago', '2:46'],
]

export default function SpotifyRoom({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-spotify-room ${after ? 'on' : ''}`}>
      <div className={`${P}win`}>
        <div className={`${P}top`}>
          <span className={`${P}round`}>
            <I n="home" />
          </span>
          <span className={`${P}find`}>
            <I n="search" />
            What do you want to play?
            <I n="browse" c="find-end" />
          </span>
          <I n="bell" c="bell" />
          <i className={`${P}me`}>J</i>
        </div>

        <div className={`${P}rail`}>
          <I n="library" />
          <i className={`${P}liked`}>
            <I n="heart" />
          </i>
          {['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'].map((r) => (
            <i key={r} className={`${P}${r}`} />
          ))}
        </div>

        <div className={`${P}main`}>
          {after ? <Shop /> : <Liked />}
        </div>

        <div className={`${P}side`}>
          <div className={`${P}tabs`}>
            <b>Queue</b>
            {after ? (
              <>
                <span>Albums</span>
                <span>Tracks</span>
              </>
            ) : null}
            <I n="close" c="tabs-end" />
          </div>
          <p className={`${P}h`}>Now playing</p>
          <Track n={0} now />
          <p className={`${P}h`}>Next from: Liked Songs</p>
          {[1, 2, 3, 4, 5].map((n) => (
            <Track key={n} n={n} />
          ))}
        </div>

        <div className={`${P}bar`}>
          <Track n={0} />
          <div className={`${P}keys`}>
            <I n="shuffle" />
            <I n="prev" />
            <span className={`${P}pause`}>
              <I n="pause" />
            </span>
            <I n="next" />
            <I n="loop" />
          </div>
          <div className={`${P}time`}>
            1:12
            <i />
            3:24
          </div>
          <div className={`${P}vol`}>
            <I n="list" />
            <I n="volume" />
            <i />
            <I n="full" />
          </div>
        </div>
      </div>
    </div>
  )
}

function Track({ n, now = false }: { n: number; now?: boolean }) {
  return (
    <div className={`${P}track ${now ? `${P}now` : ''}`}>
      <i className={`${P}c${n}`} />
      <span>
        <b>{SONGS[n][0]}</b>
        {SONGS[n][1]}
      </span>
    </div>
  )
}

/** Liked Songs, as Spotify draws it. */
function Liked() {
  return (
    <>
      <div className={`${P}hero`}>
        <span className={`${P}art`}>
          <I n="heart" />
        </span>
        <div>
          <p>Playlist</p>
          <h3>Liked Songs</h3>
          <p>
            <b>June</b> · 128 songs
          </p>
        </div>
      </div>
      <div className={`${P}act`}>
        <span className={`${P}go`}>
          <I n="pause" />
        </span>
        <I n="shuffle" c="shuf" />
        <span className={`${P}sort`}>
          Recently added
          <I n="list" />
        </span>
      </div>
      <div className={`${P}row ${P}head`}>
        <span>#</span>
        <span>Title</span>
        <span>Album</span>
        <span>Date added</span>
        <I n="clock" />
      </div>
      {SONGS.map(([title, artist, album, added, length], n) => (
        <div key={title} className={`${P}row ${n === 0 ? `${P}now` : ''}`}>
          <span>{n + 1}</span>
          <div className={`${P}track`}>
            <i className={`${P}c${n}`} />
            <span>
              <b>{title}</b>
              {artist}
            </span>
          </div>
          <span>{album}</span>
          <span>{added}</span>
          <span>{length}</span>
        </div>
      ))}
    </>
  )
}

/** The mod's room, with its own controls over it. */
function Shop() {
  return (
    <>
      <img className={`${P}shop`} src={shop} alt="" />
      <div className={`${P}over`}>
        <span className={`${P}switch`}>
          <span>
            <I n="list" />
            List
          </span>
          <b>
            <I n="cube" />
            3D
          </b>
        </span>
        <span className={`${P}art`}>
          <I n="heart" />
        </span>
        <div>
          <h3>Liked Songs</h3>
          <p>128 songs</p>
        </div>
        <span className={`${P}pill ${P}exit`}>
          <I n="close" />
          Exit 3D
        </span>
      </div>
      <div className={`${P}hint`}>
        <span className={`${P}wasd`}>
          <i>W</i>
          <i>A</i>
          <i>S</i>
          <i>D</i>
        </span>
        <span className={`${P}pill`}>
          <I n="mouse" />
          Free look
        </span>
        <span className={`${P}pill`}>
          <I n="library" />
          Browse
        </span>
        <span className={`${P}pill`}>
          <I n="disc" />
          Stereo
        </span>
        <span className={`${P}pill`}>
          <I n="left" />
          Bins
          <I n="right" />
        </span>
        <span className={`${P}pill`}>
          <I n="wall" />
          Album wall
        </span>
      </div>
    </>
  )
}
