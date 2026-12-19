# Example mocks

Each file in `mocks/` is one card in the landing's "What you can ask for" rows: a picture of a real
kind of site, as it was and with a BeeDazzle mod on. The landing doesn't run the mocks: it shows two
pictures of each, taken by `npm --prefix web run render:examples` (see [Pictures](#pictures)). After
adding or changing a mock, run that and commit `images/`; nothing else needs editing to add one.

## The contract

- Two files per example: `mocks/<id>.tsx` and `mocks/<id>.css` (imported by the tsx).
- The tsx exports `meta: ExampleMeta` (see `types.ts`) and a default component
  `({ after }: { after: boolean })`.
- The component returns one root element: `<div className={`xm xm-<id> ${after ? 'on' : ''}`}>`.
  The frame makes `.xm` a 720 x 450 box with `overflow: hidden`. Design for exactly that size: it is
  the site's viewport in a browser window 720px wide. The card scales it down (to 520px wide on a
  desktop, 340px on a phone).
- It is drawn twice, stacked: once with `after` false, once with `after` true, and a wipe crosses
  between them. So the two states must line up: same layout, same positions, only the change differs.
- A change that only shows in a wider window (the margins beside X's timeline, a dialog with three panes)
  may draw that window and scale it: one `xm-<id>-win` box of, say, 1000 x 625 inside the root, with
  `transform: scale(0.72)`. Keep the same 16:10 shape, and the site's real layout at that width.
- Pure render from the prop: no state, effects, timers or refs. Movement is CSS animation only.
- Every class name starts with `xm-<id>-`. No global selectors, no ids.
- No interactive elements (no button, a, input): the cards are decoration, hidden from screen readers.

## What it should look like

- Like a screenshot of the real site in a 720px-wide window, down to the details: the layout the
  site really uses at that width, its own type sizes, weights, line heights and colors, its spacing,
  borders, radii and shadows, its icons (inline SVG in the site's icon style), avatars, thumbnails
  and badges. Nothing squeezed: use the site's real sizes, and leave out what wouldn't fit rather
  than shrinking it. Grey bars stand in for nothing; write the text.
- The site's own colors, the same in our light and dark themes (do not use our theme tokens for the
  site's content). Show the site in its default light look unless the site itself is dark by default.
- Invented content: plausible titles, names, handles and numbers, written fresh. No real people or
  usernames, no copied article text, no real advertisers. Site names as plain text are fine; draw a
  simple stand-in (a colored shape with a letter) instead of tracing an official logo.
- The change must be obvious at card size, and must be exactly what `meta.ask` asks for.
- Fonts: the site's own font-family stack, as long as it falls back to system fonts. No
  `@font-face`, no web fonts, no network requests: pictures are inline SVG or CSS (gradients make
  good photos and thumbnails).
- A mock of a mod published in the marketplace uses that mod's own artwork and colors. Its picture files
  sit beside it as `mocks/<id>-*.avif|png|svg` (they count in the mock's hash, and never reach the landing).
- At most about 160 elements per state. Animation is optional and subtle, transform and opacity
  only, at most three moving things, and it stops under `prefers-reduced-motion: reduce`. The
  pictures are taken with reduced motion, so the landing shows that still state; the animation runs
  only in the lab.

## Looking at it

`npm --prefix web run dev:mock`, then `/lab/examples?only=<id>` shows the mock at full size, before
and after side by side, and under them the card twice: drawn live from the mock, and from its
pictures as the landing shows it. Add `&still` to stop the cards' wipe.

## Pictures

    npm --prefix web run render:examples                      # every mock, about half a minute
    npm --prefix web run render:examples -- --only wiki-cats  # one

It builds the mocks with the site's own styles and fonts (`scripts/render-examples/`), photographs
each one in headless Chrome at 720 x 450, light mode, reduced motion, and writes
`images/<id>-before-<w>.webp` and `images/<id>-after-<w>.webp` at 520 and 1040 px wide (the card at
1x and 2x), plus `images/manifest.json`: each mock's `meta` (the landing reads the card's words from
here) and a hash of its files. `npm --prefix web test` and the build fail while a mock's files don't
match the hash its pictures were taken from (`scripts/check-examples.mjs`), so commit `images/` with
the mock. Several branches changing mocks: merge them, then run it once more on the result.

The pictures are the same in light and dark (the mocks keep their sites' colors); the script warns if
a mock changes with the page's theme. Text renders with the fonts of the machine that runs it, so
everyone sees the same cards whatever their system.
