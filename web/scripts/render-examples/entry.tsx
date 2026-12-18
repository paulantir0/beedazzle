// The page scripts/render-examples.mjs photographs: one mock at a time, at 720 x 450 in the top left
// corner, inside the same page styles the landing gives it (tokens, base, .beedazzle and the .xm box).

import '../../src/styles/tokens.css'
import '../../src/styles/base.css'
import '../../src/styles/beedazzle.css'
import '../../src/styles/examples.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { ExampleMeta, ExampleMock } from '../../src/components/examples/types'

const files = import.meta.glob<{ default?: ExampleMock; meta?: ExampleMeta }>('../../src/components/examples/mocks/*.tsx', { eager: true })
const list = Object.values(files).filter((m) => m.default && m.meta)
const mocks = new Map(list.map((m) => [m.meta!.id, m.default!]))
const root = createRoot(document.getElementById('root')!)

declare global {
  interface Window {
    metas: Record<string, ExampleMeta>
    show: (id: string, after: boolean) => Promise<void>
  }
}

window.metas = Object.fromEntries(list.map((m) => [m.meta!.id, m.meta!] as const).sort(([a], [b]) => (a < b ? -1 : 1)))
window.show = async (id, after) => {
  const Mock = mocks.get(id)
  if (!Mock) throw new Error(`No mock ${id}`)
  flushSync(() =>
    root.render(
      <div className="beedazzle" style={{ minHeight: 0, width: 720, height: 450, overflow: 'hidden', background: '#ffffff' }}>
        <Mock key={`${id}-${after}`} after={after} />
      </div>,
    ),
  )
  await document.fonts.ready
  // Every picture inside it decoded (the mocks draw photos and icons as data-URI backgrounds and <img>).
  await Promise.all([...document.images].map((i) => i.decode().catch(() => {})))
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
}
