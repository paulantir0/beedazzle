import type { JSX } from 'react'

/** What a mock in ./mocks says about itself. Examples.tsx finds every file there on its own. */
export interface ExampleMeta {
  /** Kebab case, the same as the file name: `wiki-cats` for mocks/wiki-cats.tsx. Also the CSS prefix. */
  id: string
  /** Where it goes in the row, low to high. */
  order: number
  /** The address shown in the little window's bar, or an app's name. */
  site: string
  /** What the person typed, in their words, lower case, no full stop. */
  ask: string
}

/** A 720 x 450 picture of the site: as it was (`after` false) or with the mod on (`after` true). */
export type ExampleMock = (props: { after: boolean }) => JSX.Element
