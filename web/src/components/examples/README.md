# Example mocks

Each file in `mocks/` is one card in the landing's "What you can ask for" rows: a small picture of
a real kind of site, as it was and with a TamperAgent mod on. `Examples.tsx` finds the files on its
own; nothing else needs editing to add one.

## The contract

- Two files per example: `mocks/<id>.tsx` and `mocks/<id>.css` (imported by the tsx).
- The tsx exports `meta: ExampleMeta` (see `types.ts`) and a default component
  `({ after }: { after: boolean })`.
- The component returns one root element: `<div className={`xm xm-<id> ${after ? 'on' : ''}`}>`.
  The frame makes `.xm` a 480 x 300 box with `overflow: hidden`. Design for exactly that size.
- It is drawn twice, stacked: once with `after` false, once with `after` true, and a wipe crosses
  between them. So the two states must line up: same layout, same positions, only the change differs.
- Pure render from the prop: no state, effects, timers or refs. Movement is CSS animation only.
- Every class name starts with `xm-<id>-`. No global selectors, no ids.
- No interactive elements (no button, a, input): the cards are decoration, hidden from screen readers.

## What it should look like

- Like the real site at a glance: its layout, proportions, colors and type. The site's own colors,
  the same in our light and dark themes (do not use our theme tokens for the site's content).
- Invented content: plausible titles, names and numbers, written fresh. No real people or
  usernames, no copied article text, no real advertisers. Site names as plain text are fine; draw a
  simple stand-in (a colored square with a letter) instead of tracing an official logo.
- The change must be obvious at thumbnail size, and must be exactly what `meta.ask` asks for.
- Readable when the card is shown at 62% (a phone): text that matters is at least 11px here. Minor
  text can be grey bars.
- System fonts only (`var(--font-sans)`, Arial, Georgia, Verdana, `ui-monospace`). No web fonts, no
  network requests: pictures are inline SVG or CSS.
- Light: about 70 elements per state at most. Animation is optional and subtle, transform and
  opacity only, at most three moving things, and it stops under `prefers-reduced-motion: reduce`.

## Looking at it

`npm --prefix web run dev:mock`, then `/lab/examples?only=<id>` shows the mock at full size, before
and after side by side, and the card under them. Add `&still` to stop the card's wipe.
