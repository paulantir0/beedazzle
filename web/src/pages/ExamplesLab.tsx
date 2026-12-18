// Demo build only (`npm run dev:mock`), at /lab/examples: every example mock at full size, before
// and after side by side, then as a card twice: drawn live from the mock, and from its pictures, which
// is what the landing shows (`npm run render:examples` takes them). `?only=wiki-cats` shows one;
// `?still` stops the cards' wipe so a screenshot shows before on the left and after on the right.
// This is the only place the mocks run as pages, so it loads all of them.

import { ExampleCard, EXAMPLES } from '../components/examples/Rows'
import type { ExampleMeta, ExampleMock } from '../components/examples/types'

const files = import.meta.glob<{ default?: ExampleMock; meta?: ExampleMeta }>('../components/examples/mocks/*.tsx', { eager: true })
const MOCKS = Object.values(files)
  .filter((m): m is { default: ExampleMock; meta: ExampleMeta } => !!m.default && !!m.meta)
  .sort((a, b) => a.meta.order - b.meta.order)

export function ExamplesLab() {
  const params = new URLSearchParams(window.location.search)
  const only = params.get('only')
  const still = params.has('still')
  const list = MOCKS.filter((e) => !only || e.meta.id === only)
  return (
    <main className="xlab">
      <h1>
        Example mocks: {list.length} of {MOCKS.length}
      </h1>
      {list.map(({ meta, default: Mock }) => {
        const rendered = EXAMPLES.find((e) => e.id === meta.id)
        return (
          <section key={meta.id} className="xlab-item">
            <h2>
              {meta.order}. {meta.id} on {meta.site}
            </h2>
            <div className="xlab-pair">
              <div>
                <Mock after={false} />
              </div>
              <div>
                <Mock after />
              </div>
            </div>
            <div className="xlab-cards">
              <figure>
                <figcaption>Live</figcaption>
                <ExampleCard meta={meta} still={still} draw={(after) => <Mock after={after} />} />
              </figure>
              <figure>
                <figcaption>Pictures, as on the landing</figcaption>
                {rendered ? <ExampleCard meta={rendered} still={still} /> : <p>None yet: run npm --prefix web run render:examples.</p>}
              </figure>
            </div>
          </section>
        )
      })}
    </main>
  )
}
