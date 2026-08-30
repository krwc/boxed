# Boxed

Generates japandi-style drawer organizers as print-ready STLs. Everything
runs in the browser — no server, no account, nothing uploaded.

**[Try it →](https://krwc.github.io/boxed/)**

![A fluted organizer with its sliding lid part-way open](docs/screenshot.webp)

## Run it

```sh
npm install
npm run dev
```

## What it makes

A tray with a grid of slots and an optional sliding lid.

- **Shape** — a rounded rectangle, or an oval: the same outline at the
  largest radius the box can carry, which turns both short ends into
  semicircles.
- **Size** — outer width / depth / height, from 10 mm up.
- **Slots** — columns × rows, dividers generated automatically.
- **Shell** — wall profile (straight vertical or angled draft/flare), wall, floor and divider thickness, corner radius, and how the
  inside of a slot meets its floor.
- **Pattern** — flutes, slats or bands carved into the outer walls, with
  pitch, depth, and margins that set how much plain wall is left top and
  bottom.
- **Sliding lid** — runs in grooves cut into the left, right and back walls,
  sliding in over a lowered front wall.

Every setting reports what it actually resolved to, under the control
itself. Values get clamped when geometry or printing demands it, and the
note tells you why and what to change.

### The wall-to-floor edge

Left square, cut back at 45°, or rounded. The transition is applied inside
every slot, around the walls and the dividers alike, and it is clamped
against the slot so a flat floor always remains.

Both eased forms recede as they rise, so each printed layer sits inside the
one below it and neither needs support. A fillet also puts material where a
dropped part lands, which is the corner most likely to split along a layer
line.

### What the oval changes

An oval is not a separate construction — everything downstream reads one
derived radius, so slots, wall patterns and the lid follow the curve without
knowing about it. Two consequences are worth knowing before choosing it:

- Slots are laid out on a rectangle, so the ones at the ends run past the
  curved wall. They are clipped to it and follow the curve rather than
  ending in a straight chord.
- The lid loses most of its grip. The front has to be opened back past the
  whole corner arc before the rim can start, or the rim would feather to a
  splinter where the outer curve meets the inner wall — and on an oval that
  arc is half the depth. The lid still slides, but only its back half is
  held; the front rests on a ledge. The app says so when it happens.

### The lid's fit

Three controls, each with one job:

- **Side clearance** — how freely the lid slides.
- **Lid recess** — how far the lid's top sits below the box top. This is the
  fixed quantity: it pins the lid, the groove and the interior.
- **Lid gap** — how firmly the groove grips. The groove's ceiling ramp and
  the chamfer on the lid's top edge are parallel 45° faces; this is the
  distance between them. Turning it down slides the ramp straight down, so
  the rim thickens over the lid until at zero the two faces meet. Nothing
  else in the section moves.

## Printing without supports

No downward-facing surface is shallower than 45°, so both parts print
upright unaided. The lid groove's ceiling is a 45° ramp; a wall-pattern
groove that ends under plain wall fades out over its own depth rather than
ending in a flat ceiling. At a zero margin there is no wall to overhang —
the groove runs off the build plate at the bottom, and out through the top
face at the top — so it stays at full depth right to the edge. Top edges
carry a 0.6 mm chamfer so nothing is sharp in the hand.

Solids come from [manifold-3d](https://github.com/elalish/manifold), so
exported STLs are watertight.

## Saved settings

Every change is written to the page address, so a reload keeps the design
and the link reproduces it (`#w=200&h=55&pat=slats`). Only non-default
values appear, and the parser clamps anything out of range. Failing that,
the browser's last session is restored from `localStorage`. **Reset to
defaults** clears both.

## Deploying

`npm run build` produces a static `dist/` — about 1.1 MB, 365 KB gzipped.
The asset base is relative, so the same build serves from any path.

- **GitHub Pages** — `.github/workflows/pages.yml` publishes on every push
  to `main`. Needs Settings → Pages → Source: GitHub Actions, set once.
- **Self-hosted** — `deploy/` has an nginx config and a compose file for
  TrueNAS SCALE. Two things the config exists to get right: `.wasm` must be
  served as `application/wasm` or the page hangs on load, and `index.html`
  must not be cached while fingerprinted assets should be.

## Code map

| File | Role |
| --- | --- |
| `src/params.ts` | Parameters, derived values, validation |
| `src/geometry.ts` | Builds the box and lid solids |
| `src/preview.ts` | three.js scene, lighting, occlusion, camera |
| `src/state.ts` | Slider bounds, URL/localStorage persistence |
| `src/stl.ts` | Binary STL export |
| `src/main.ts` | UI wiring |

Notes on the non-obvious rendering and geometry decisions live in comments
next to the code they explain.
