# Example mocks

Each file in `mocks/` is one card in the landing's "What you can ask for" rows: a picture of a real
kind of site, as it was and with a BeeDazzle mod on. `Examples.tsx` finds the files on its own;
nothing else needs editing to add one.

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
- At most about 160 elements per state. Animation is optional and subtle, transform and opacity
  only, at most three moving things, and it stops under `prefers-reduced-motion: reduce`.

## Looking at it

`npm --prefix web run dev:mock`, then `/lab/examples?only=<id>` shows the mock at full size, before
and after side by side, and the card under them. Add `&still` to stop the card's wipe.
