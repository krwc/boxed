# Boxed

A small web app that generates japandi-style drawer organizers as
print-ready STL files. Everything runs in the browser — no server, no
account, nothing uploaded.

## Run it

```sh
npm install
npm run dev     # then open the printed localhost URL
```

## Deploying

`npm run build` produces a wholly static `dist/` — about 1.1 MB, 365 KB over
the wire. There is no server side, so any static host will do.

The build uses a **relative asset base** (`base: './'` in `vite.config.ts`),
so the same `dist/` runs from any path — the root of a container, or the
`/<repo>/` subpath a GitHub Pages project site is served from. An absolute
base could only be correct for one of the two. This is only safe because the
app is a single page whose state lives in the URL hash, so there is no
client-side routing for a relative base to confuse.

### GitHub Pages

`.github/workflows/pages.yml` builds and publishes on every push to `main`.
It needs **Settings → Pages → Source: GitHub Actions** set once, by hand;
until then the deploy step fails because there is no Pages site to deploy to.

Note that Pages on a **private** repository requires a paid GitHub plan. On
the free plan the repository has to be public for Pages to serve it.

### TrueNAS SCALE

`deploy/` holds a config for TrueNAS SCALE 25.10 (Goldeye), which runs Docker
natively:

1. Build: `npm run build`.
2. Make a dataset, e.g. `apps/boxed`, and inside it a `site` directory.
3. Copy `dist/` into `site/`, and `deploy/nginx.conf` alongside it.
4. **Apps → Discover Apps → Custom App**, switch to the YAML editor, and
   paste `deploy/compose.yaml`. Adjust the pool name in the two volume paths
   and the published port.

To update, replace the contents of `site/` and reload the browser — no need
to restart the container, since nginx serves from the bind mount and both
mounts are read-only.

Two things the nginx config exists to get right, neither of which a default
static host necessarily does:

- **`.wasm` must be served as `application/wasm`.** As
  `application/octet-stream` the browser refuses to stream-compile it, and
  the page hangs on "Shaping the wood…" forever.
- **`index.html` must not be cached, while `assets/` should be cached
  hard.** Vite fingerprints the asset filenames, so they can be immutable;
  `index.html` is the only file whose URL is stable, and caching it pins
  browsers to a bundle whose assets no longer exist after a redeploy.

## What it makes

A rounded-corner tray with a configurable grid of slots, and an optional
sliding lid:

- **Size** — outer width / depth / height in mm.
- **Slots** — columns × rows; dividers are generated automatically.
- **Shell** — wall, floor, and divider thickness, outer corner radius.
- **Sliding lid** — the lid runs in grooves cut into the left, right, and
  back walls and slides in over a lowered front wall. A shallow finger
  scoop is cut near the front edge. Three fit controls, each with one job:

  - **Side clearance** (per side) governs how freely the lid slides.
  - **Lid recess** is how far the lid's top sits below the box top. It is
    the fixed quantity of the whole assembly: it pins the lid, and with it
    the groove floor, the dividers and the interior depth.
  - **Lid gap** governs grip. The groove's ceiling ramp and the chamfer on
    the lid's top edge are both 45-degree faces, so they are parallel, and
    this is the perpendicular distance between them. Turning it down
    translates the ramp straight down the wall — the rim grows thicker
    downward while the groove's mouth grows shorter, until at zero the two
    faces meet and the lid is pinched. **Nothing else in the section
    moves**: not the lid, not the groove's back face, not the rim's inner
    face, not the box outline.

  Clearance and gap are separate because sliding freedom and grip are
  different requirements: a lid loose enough to slide sweetly on a shared
  value rattles and can slide open under its own weight. The gap is
  clamped at both ends — it may not close so far that the rim's inner
  corner reaches under the lid's top face, nor open so far that less than
  0.8 mm of rim is left to hold the lid down. Groove engagement is no
  longer a control: it is fixed at half the wall, capped at 1 mm, which is
  deep enough that the gap can reach zero without the rim fouling the lid.

  All four of the lid's corners follow the box's corner radius, kept
  concentric with the outer surface by subtracting the lid's inset from it.
  The groove's *front* corners stay square even so: rounding them narrows
  the mouth below the lid's own width, and the lid could not be inserted.
- **Pattern** — an optional surface pattern carved into the outer walls,
  with pitch (density), depth, and margin controls:
  - *Flutes* — continuous vertical scallops, wrapping around the corners
  - *Slats* — flat panels separated by narrow vertical grooves
  - *Bands* — thin horizontal grooves

  **Bottom margin** and **top margin** set how much plain wall is left
  below and above the carved band. Both are measured from the box's own
  extremes in every mode, with or without a lid, so the numbers always mean
  the same thing; both at zero carves the entire outer wall. If the margins
  leave under 6 mm the pattern is skipped, with a warning.

  Patterns are subtractive only, and depth is clamped so walls keep at
  least 0.8 mm of material. Two consequences are worth knowing:

  Both of the effects below are reported *under the control that causes
  them*, not only in the warnings list: the depth slider always states what
  is actually being carved, and with a lid fitted the top-margin slider
  states where the groove starts and whether the current setting clears it.
  A box that carves identically to a lidless one says so, which is what
  makes a mixed set of lidded and lidless boxes come out matching.

  - **Carving above the lid groove costs depth.** The groove has already
    taken `g` off the *inside* of the wall over that band, and the cut is a
    single prism of uniform depth, so the thinnest section it crosses
    limits the whole pattern. On a 2 mm wall that leaves 0.2 mm; on a 3 mm
    wall the groove is still 1 mm and 1.2 mm of depth is available. The
    warning names the cause and both fixes — thicken the wall, or raise the
    top margin until the pattern stops below the groove. The default top
    margin (6 mm) clears the groove on a default box, so the out-of-the-box
    pattern gets the full wall to carve into.
  - **A zero top margin costs 0.06 mm of envelope.** The pattern is sunk
    `SKIN` below the surface (see the preview notes), and normally the
    plain top margin is what holds the nominal outer dimension. Remove it
    and nothing does: the box comes out 0.06 mm smaller per side, 0.12 mm
    across a dimension. That is well under print tolerance, and any top
    margin at all restores the exact size.

## Saved settings

Every change is written to the page address, so a reload keeps the current
design and the link reproduces it anywhere (`#w=200&h=55&pat=slats`). Only
values that differ from the defaults appear, and the parser clamps anything
out of range, so a hand-edited link cannot produce invalid geometry. If the
address has no settings, the browser's last session is restored from
`localStorage`. **Reset to defaults** clears both.

## Printing without supports

Nothing on either part is a flat unsupported ceiling. Every downward-facing
surface is sloped at 45 degrees or steeper, which FDM prints unaided:

- **the lid groove's ceiling** is a ramp spanning the engagement
  horizontally and rising by the same amount, so it is exactly 45 degrees
  and no flat ledge remains anywhere. It is lowest at the groove's outer
  face and rises inward. Its height is where **lid gap** enters the
  geometry: `derive` places the top of the groove band so this ramp sits the
  requested perpendicular distance above the lid's parallel top chamfer.
  Because a 45-degree line drops 1:1, the `clearance` by which the lid's
  outer edge sits inboard of the groove's outer face is subtracted when
  placing it — omit that and the ramp reaches under the lid and it will not
  fit at all.
- each wall-pattern groove fades out over its own depth at the top of the
  band, instead of ending in a flat ceiling. The bottom of the band is
  mirrored — see the note on band edges below — though for looks rather
  than for support: a groove floor faces upward and prints unaided,
- horizontal bands are deepest at the floor and close at the ceiling, which
  also reads as a shadow gap.

Top edges carry a 0.6 mm chamfer — the outer rim, the opening you reach
into, and the lid's perimeter — so no printed edge is sharp in the hand.

Both parts print upright without supports. The lid exports flat on the
build plate. Solid geometry is produced by
[manifold-3d](https://github.com/elalish/manifold), so exported STLs are
guaranteed watertight.

## Preview notes

The preview renders **on demand**: a frame is drawn only when the model,
the camera, or the window changes. Ambient occlusion, a 2048 shadow map and
a multisampled target are far too expensive to redraw continuously for a
model that sits still, and doing so pins a laptop's GPU for no benefit.
Anything that changes the image calls `preview.invalidate()`.

Both edges of a vertical pattern band fade at 45 degrees, and the two are
there for different reasons. The **top** has to: a groove ending in a flat
ceiling is an unsupported overhang. The **bottom** does not — a groove floor
faces upward and prints fine as a square step — but a square step is a hard
horizontal edge on an otherwise textured wall, and a hard horizontal edge is
the very thing the texture exists to prevent. Flow and Z-banding artifacts
(the "hull line" on a 3DBenchy) only become visible against a large
uninterrupted smooth field, so a textured wall hides them; putting a crisp
line back at the band edge would undo that locally. The fade only applies
where there is a margin to fade within: at a zero bottom margin the pattern
runs off the build plate at full depth, since fading there would merely make
the first layers plain.

Curved surfaces are tessellated to a **chord-length target**, not a fixed
segment count. A flute is a cosine and a corner is an arc, so each is only
as smooth as the polyline drawn through it, and a fixed count makes a large
radius or a wide pitch visibly faceted while wasting points on a small one.
Corner arcs target a 0.25 mm chord (min 12 segments, max 48) and flute
profiles target 0.12 mm, which on a default box is 26 samples per flute
against the 11 a fixed 0.3 mm step used to give. The faceting this removes
is well below what a printer resolves — roughly 10 microns of chord
deviation before, 2 after — so this is about what the model and the slicer
*show*, not about the printed surface. The cost is real: roughly 2.5x the
triangles and 2.5x the rebuild time.

The lid's finger scoop is built as **one convex hull of stacked stadium
outlines**, not as a cylinder unioned with two spheres. A capsule is convex,
so its hull is exact, and building it this way separates the two resolutions
that matter: across the trough (the number of stacked levels) and around its
rounded ends (each stadium's own segment count). The union of primitives tied
the ends to a sphere's segment count, which costs quadratic triangles and so
had to be left coarse enough to stipple visibly, and it left a tangency seam
where sphere met cylinder that produced near-degenerate slivers. The levels
are spaced by **angle rather than height**: equal height steps bunch up at
the rim and stretch across the flat bottom of the trough, which is exactly
where facets show. The result holds a mean facet angle of 0.7 degrees at any
box size, where the old construction degraded as the scoop got wider.

`EffectComposer.setSize` **already resizes every pass**, and it does so in
device pixels — it multiplies by the renderer's pixel ratio before passing
the size down. Calling a pass's own `setSize` afterwards looks like belt and
braces and is the opposite: it overwrites the pass's buffers with the CSS
size. That was leaving the ambient occlusion, normal and denoise targets at
half linear resolution on a 2x display — a quarter of the pixels — and the
upsampled occlusion was visibly blocky.

Vertical patterns are sampled **period-locked**: every repeat uses the same
set of offsets along the perimeter. Marching at a fixed step instead lets
the sample phase drift against the pattern period, so some grooves land on
their full width and others only on their edges — which shows up as
hairline or broken grooves (worst around the corner arcs) and as moire.

The solid that carves those patterns must never reach zero thickness. Where
a profile's depth is 0 — between slats, at the crest of a flute — an
un-inset outline lands exactly on the wall surface, the cut degenerates to
zero volume, and the boolean leaves coplanar duplicate faces that z-fight
and tear the grooves into fragments. `SKIN` sinks the whole pattern a hair
below the surface and `OUT` lifts the cut's outer face clear of the wall,
so every cut is a solid with real volume. `SKIN` is why a zero top margin
shrinks the envelope by 0.06 mm per side: with no plain band left, nothing
holds the nominal dimension. The same coplanar-face trap
appears at a zero *bottom* margin, where the cut's floor would land exactly
on the box's floor, so the cut starts below the build plate instead.

## Stack

- [Vite](https://vitejs.dev) + TypeScript
- [three.js](https://threejs.org) for the live preview
- [manifold-3d](https://github.com/elalish/manifold) (WASM CSG) for solids
- Binary STL writer in `src/stl.ts` (~90 lines, no dependency)

## Code map

| File | Role |
| --- | --- |
| `src/params.ts` | Parameter schema, defaults, derived values, validation warnings |
| `src/geometry.ts` | Builds the box and lid solids (see the ASCII section drawing in `build()`) |
| `src/preview.ts` | three.js scene, lighting + ambient occlusion for surface relief, camera auto-framing, lid-slide preview |
| `src/state.ts` | Slider bounds, URL/localStorage persistence, input clamping |
| `src/stl.ts` | Binary STL export + download helper |
| `src/main.ts` | UI wiring |
