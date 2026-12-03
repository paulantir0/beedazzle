// Demo build only (`npm run dev:mock`), at /lab/examples: every example mock at full size, before
// and after side by side, then as the card the landing shows. `?only=wiki-cats` shows one;
// `?still` stops the cards' wipe so a screenshot shows before on the left and after on the right.

import { ExampleCard, EXAMPLES } from '../components/examples/Rows'

export function ExamplesLab() {
  const params = new URLSearchParams(window.location.search)
  const only = params.get('only')
  const list = EXAMPLES.filter((e) => !only || e.meta.id === only)
  return (
    <main className={`xlab ${params.has('still') ? 'still' : ''}`}>
      <h1>
        Example mocks: {list.length} of {EXAMPLES.length}
      </h1>
      {list.map((e) => (
        <section key={e.meta.id} className="xlab-item">
          <h2>
            {e.meta.order}. {e.meta.id} on {e.meta.site}
          </h2>
          <div className="xlab-pair">
            <div>
              <e.default after={false} />
            </div>
            <div>
              <e.default after />
            </div>
          </div>
          <div className="xlab-cards">
            <ExampleCard mock={e.default} meta={e.meta} />
          </div>
        </section>
      ))}
    </main>
  )
}
