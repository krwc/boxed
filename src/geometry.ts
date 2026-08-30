import Module from 'manifold-3d';
import type { ManifoldToplevel, Manifold, Vec2, Vec3 } from 'manifold-3d';
import { CHAMFER, derive, type FloorEdge, type Params, type Derived } from './params';

let M: ManifoldToplevel;

export async function initManifold(): Promise<void> {
  M = await Module();
  M.setup();
}

/** A plain triangle soup, safe to keep after wasm objects are freed. */
export interface TriMesh {
  positions: Float32Array; // xyz per vertex
  indices: Uint32Array;
}

export interface BuildResult {
  box: TriMesh;
  lid: TriMesh | null;
  derived: Derived;
}

/**
 * Rounded rectangle polygon, counter-clockwise.
 * Corner radii in CCW order starting at (x0,y0):
 * [front-left, front-right, back-right, back-left] with y0 = front.
 */
function roundedRect(
  x0: number, y0: number, x1: number, y1: number,
  radii: [number, number, number, number],
  seg?: number,
): Vec2[] {
  const maxR = Math.min((x1 - x0) / 2, (y1 - y0) / 2) - 1e-4;
  const r = radii.map((v) => Math.max(0, Math.min(v, maxR)));
  // Segment count follows the radius rather than being fixed, so a large
  // corner is not drawn with the same dozen chords as a small one. A fixed
  // count makes big radii visibly faceted; the target here is a 0.25 mm
  // chord, which puts the flats far below what a nozzle can resolve.
  // The ceiling has to clear an oval's end, which is a quarter circle of
  // half the box: at the old 48 that came out as 1.3 mm chords, well short
  // of a curve the eye reads as round. It cannot go much past 96 either —
  // the outline sets the cost of every boolean that touches it, and an oval
  // runs them at full length rather than only round four small corners.
  if (seg === undefined) {
    const rMax = Math.max(...r);
    seg = Math.max(12, Math.min(96, Math.ceil((Math.PI / 2) * rMax / 0.4)));
  }
  const pts: Vec2[] = [];
  // Corner centers, start angles, and the sharp-corner point,
  // CCW starting at front-right.
  const corners: Array<[number, number, number, number, Vec2]> = [
    [x1 - r[1], y0 + r[1], -90, r[1], [x1, y0]],
    [x1 - r[2], y1 - r[2], 0, r[2], [x1, y1]],
    [x0 + r[3], y1 - r[3], 90, r[3], [x0, y1]],
    [x0 + r[0], y0 + r[0], 180, r[0], [x0, y0]],
  ];
  for (const [cx, cy, a0, cr, sharp] of corners) {
    if (cr <= 1e-6) {
      pts.push(sharp);
      continue;
    }
    for (let i = 0; i <= seg; i++) {
      const a = ((a0 + (90 * i) / seg) * Math.PI) / 180;
      pts.push([cx + cr * Math.cos(a), cy + cr * Math.sin(a)]);
    }
  }
  // At the largest radius the two arcs on a side meet, and the straight run
  // between them collapses to the 1e-4 the clamp left behind. A sliver that
  // short is below what the triangulator can resolve reliably, so it is
  // dropped rather than left to become a degenerate face. The threshold is
  // a micron: far under a nozzle, far over the clamp.
  const out: Vec2[] = [];
  for (const q of pts) {
    const prev = out[out.length - 1];
    if (prev && Math.hypot(q[0] - prev[0], q[1] - prev[1]) < 1e-3) continue;
    out.push(q);
  }
  while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-3) {
    out.pop();
  }
  return out;
}

export interface OuterBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  r: number;
}

export function getOuterBoundsAt(z: number, p: Params, derivedCornerR: number, by: number = 0): OuterBounds {
  const H = p.height;
  const t = Math.max(0, Math.min(1, H > 0 ? z / H : 0));
  let delta = 0;

  if (p.wallStyle === 'angled') {
    const rad = (Math.max(0, p.wallAngle) * Math.PI) / 180;
    const maxDelta = H * Math.tan(rad);
    // Flared outward: top is full size (W x D), bottom is smaller by maxDelta
    delta = -(1 - t) * maxDelta;
  }

  const w = Math.max(2, p.width + 2 * delta - 2 * by);
  const d = Math.max(2, p.depth + 2 * delta - 2 * by);
  const cx = p.width / 2;
  const cy = p.depth / 2;
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - d / 2;
  const y1 = cy + d / 2;
  const maxR = Math.min(w / 2, d / 2) - 1e-4;
  const rawR = p.shape === 'oval' ? maxR : Math.max(0, derivedCornerR + delta - by);
  const r = Math.max(0.01, Math.min(rawR, maxR));

  return { x0, y0, x1, y1, r };
}

export function outerPolyAt(z: number, p: Params, derivedCornerR: number, by: number = 0, seg?: number): Vec2[] {
  const b = getOuterBoundsAt(z, p, derivedCornerR, by);
  return roundedRect(b.x0, b.y0, b.x1, b.y1, [b.r, b.r, b.r, b.r], seg);
}

/**
 * Builds the inner cavity solid following outerPolyAt(z, p, cornerR, p.wall + by)
 * to maintain uniform wall thickness (p.wall) along angled walls.
 */
function buildCavitySolid(
  p: Params, cornerR: number, z0: number, z1: number, fr: number, kind: FloorEdge,
): Manifold {
  const rings: Array<[number, number]> = [];
  if (kind === 'none' || fr <= 1e-6) {
    rings.push([0, 0]);
  } else if (kind === 'chamfer') {
    rings.push([0, fr], [fr, 0]);
  } else {
    const n = Math.max(4, Math.min(24, Math.ceil(((Math.PI / 2) * fr) / 0.5)));
    for (let i = 0; i <= n; i++) {
      const a = (Math.PI / 2) * (i / n);
      rings.push([fr * (1 - Math.cos(a)), fr * (1 - Math.sin(a))]);
    }
  }
  const pts: Vec3[] = [];
  for (const [t, by] of rings) {
    const z = z0 + t;
    for (const [x, y] of outerPolyAt(z, p, cornerR, p.wall + by)) {
      pts.push([x, y, z]);
    }
  }
  const numZ = p.wallStyle === 'straight' ? 1 : 2;
  for (let k = 0; k <= numZ; k++) {
    const z = z0 + fr + (k * (z1 - (z0 + fr))) / numZ;
    if (z <= z1) {
      for (const [x, y] of outerPolyAt(z, p, cornerR, p.wall)) {
        pts.push([x, y, z]);
      }
    }
  }
  return M.Manifold.hull(pts);
}

function extrudeZ(poly: Vec2[], z0: number, z1: number): Manifold {
  return M.Manifold.extrude([poly], z1 - z0).translate([0, 0, z0]);
}

/**
 * A solid tapering linearly from one outline at z0 to another at z1. Every
 * outline here is a rounded rectangle, which is convex, so the convex hull
 * of two thin slabs is exactly the ruled surface between them. Used for
 * 45-degree slopes (self-supporting) and for chamfers.
 */
function loft(bottom: Vec2[], z0: number, top: Vec2[], z1: number): Manifold {
  const t = Math.min(0.002, (z1 - z0) / 4);
  const a = extrudeZ(bottom, z0, z0 + t);
  const b = extrudeZ(top, z1 - t, z1);
  const h = M.Manifold.hull([a, b]);
  a.delete();
  b.delete();
  return h;
}

/** An outline as a function of how far it has been pulled in from its
 *  nominal position. Negative pushes it back out. */
type Inset = (by: number) => Vec2[];

/**
 * A prism over `at(0)` from z0 to z1, with its bottom edge eased: the
 * cross-section at height t above z0 is the outline pulled in by an amount
 * that runs from `r` at the floor to zero at z0 + r.
 *
 * Both profiles pull in at a non-increasing rate and every cross-section is
 * a convex rounded rectangle. Above the ease the outline stops changing, so
 * the whole solid — ease and straight wall together — is convex, and one
 * hull over the sampled rings plus the top reproduces it exactly: no stack
 * of lofts, no union seams between them. The hull takes raw points, so the
 * rings never have to be built as solids first.
 */
function easedPrism(at: Inset, z0: number, z1: number, r: number, kind: FloorEdge): Manifold {
  if (kind === 'none' || r <= 1e-6) return extrudeZ(at(0), z0, z1);
  /** [height above z0, how far the outline is pulled in there] */
  const rings: Array<[number, number]> = [];
  if (kind === 'chamfer') {
    rings.push([0, r], [r, 0]);
  } else {
    // Spaced by angle around the quarter-round rather than by height: equal
    // height steps bunch up at the floor, where the profile is nearly
    // horizontal, and stretch out where it turns vertical — which is
    // exactly where the facets would show.
    //
    // Each ring costs a full ring of triangles around the slot, so this is
    // the more expensive of the two resolutions and the one that buys less:
    // a 1.5 mm fillet at a 0.5 mm chord deviates from the true arc by
    // 0.013 mm, some thirty times under what a nozzle lays down.
    const n = Math.max(4, Math.min(24, Math.ceil(((Math.PI / 2) * r) / 0.5)));
    for (let i = 0; i <= n; i++) {
      const a = (Math.PI / 2) * (i / n);
      rings.push([r * (1 - Math.cos(a)), r * (1 - Math.sin(a))]);
    }
  }
  const pts: Vec3[] = [];
  for (const [t, by] of rings) for (const [x, y] of at(by)) pts.push([x, y, z0 + t]);
  for (const [x, y] of at(0)) pts.push([x, y, z1]);
  return M.Manifold.hull(pts);
}

/** Distance from a point to an axis-aligned rectangle; zero inside it. */
function distToRect(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  return Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(y0 - py, 0, py - y1));
}

/**
 * Whether rounded rectangle `a` sits entirely inside rounded rectangle `b`.
 * A rounded rectangle is its core rectangle — the bounds pulled in by the
 * radius — grown by that radius, so `a` fits inside `b` exactly when every
 * corner of a's core stays within `b.r - a.r` of b's core.
 */
function rrInside(
  ax0: number, ay0: number, ax1: number, ay1: number, ar: number,
  bx0: number, by0: number, bx1: number, by1: number, br: number,
): boolean {
  const slack = br - ar;
  if (slack < 0) return false;
  const corners: Vec2[] = [
    [ax0 + ar, ay0 + ar], [ax1 - ar, ay0 + ar],
    [ax1 - ar, ay1 - ar], [ax0 + ar, ay1 - ar],
  ];
  return corners.every(
    ([px, py]) => distToRect(px, py, bx0 + br, by0 + br, bx1 - br, by1 - br) <= slack + 1e-9,
  );
}

/**
 * The rounded-rect outline, sampled densely and displaced inward along the
 * outward normal by `depth(s)` where `s` is the arc length along the
 * perimeter. Used to carve vertical wall patterns; because the displacement
 * is a function of arc length it wraps around the corners seamlessly.
 * The total perimeter is an exact multiple of the returned effective pitch,
 * so the pattern closes on itself without a seam.
 */
function displacedOutline(
  x0: number, y0: number, x1: number, y1: number, r: number,
  pitch: number,
  depth: (sInPitch: number, effPitch: number) => number,
  /** Width of the varying part of the profile; omit if it fills the period. */
  featureWidth?: number,
): Vec2[] {
  const maxR = Math.min((x1 - x0) / 2, (y1 - y0) / 2) - 1e-4;
  r = Math.max(0.01, Math.min(r, maxR));
  type Seg =
    | { kind: 'line'; px: number; py: number; tx: number; ty: number; len: number }
    | { kind: 'arc'; cx: number; cy: number; a0: number; len: number };
  const segs: Seg[] = [];
  const line = (px: number, py: number, qx: number, qy: number) => {
    const len = Math.hypot(qx - px, qy - py);
    if (len > 1e-9) segs.push({ kind: 'line', px, py, tx: (qx - px) / len, ty: (qy - py) / len, len });
  };
  const arc = (cx: number, cy: number, a0: number) =>
    segs.push({ kind: 'arc', cx, cy, a0, len: (r * Math.PI) / 2 });
  // CCW, same start as roundedRect: front-right corner arc first.
  arc(x1 - r, y0 + r, -90);
  line(x1, y0 + r, x1, y1 - r);
  arc(x1 - r, y1 - r, 0);
  line(x1 - r, y1, x0 + r, y1);
  arc(x0 + r, y1 - r, 90);
  line(x0, y1 - r, x0, y0 + r);
  arc(x0 + r, y0 + r, 180);
  line(x0 + r, y0, x1 - r, y0);

  const total = segs.reduce((a, s) => a + s.len, 0);
  const n = Math.max(4, Math.round(total / pitch));
  const eff = total / n;

  // Sample positions are locked to the pattern period: every repeat uses the
  // same set of offsets, so all grooves come out identical. Marching at a
  // fixed step instead lets the sample phase drift against the period, which
  // makes some grooves land on their full width and others only on their
  // edges — visible as hairline or broken grooves, and as moire.
  const featW = Math.min(featureWidth ?? eff, eff);
  const rest = eff - featW;
  // Budget the point count first, so a fine pitch on a large box cannot
  // explode the mesh; the shape of the profile still wins the samples.
  const MAX_SAMPLES = 40000;
  const perPeriod = Math.max(6, Math.floor(MAX_SAMPLES / n));
  // Target chord length along the profile. A flute is a cosine, so it is
  // only as smooth as the polyline drawn through it: too few samples and
  // the scallops come out visibly faceted, in the preview and in the
  // slicer alike, since this is real geometry and not a shading artifact.
  // 0.08 mm is well under both a 0.4 mm nozzle and a printer's XY step, so
  // the facets land below anything that can be printed or seen.
  const CHORD = 0.12;
  const featCount = Math.min(
    Math.max(8, Math.ceil(featW / CHORD)),
    Math.max(6, Math.floor(perPeriod * (rest > 1e-6 ? 0.7 : 1))),
  );
  const offsets: number[] = [];
  for (let k = 0; k < featCount; k++) offsets.push((featW * k) / featCount);
  if (rest > 1e-6) {
    // The flat run still needs enough points to follow a corner arc.
    const restCount = Math.min(
      Math.max(1, Math.ceil(rest / 0.6)),
      Math.max(1, perPeriod - featCount),
    );
    for (let k = 0; k < restCount; k++) offsets.push(featW + (rest * k) / restCount);
  }

  const pts: Vec2[] = [];
  let segStart = 0;
  let si = 0;
  for (let i = 0; i < n; i++) {
    for (const off of offsets) {
    const s = i * eff + off;
    while (si < segs.length - 1 && s >= segStart + segs[si].len) segStart += segs[si++].len;
    const seg = segs[si];
    const t = s - segStart;
    let px: number, py: number, nx: number, ny: number;
    // On a corner arc the inward offset shrinks the local radius; past
    // the radius itself the outline would fold through the corner, so
    // the displacement is limited there. Flat runs are unconstrained.
    let maxD = Infinity;
    if (seg.kind === 'line') {
      px = seg.px + seg.tx * t;
      py = seg.py + seg.ty * t;
      // CCW traversal: interior on the left, outward normal on the right.
      nx = seg.ty;
      ny = -seg.tx;
    } else {
      const a = ((seg.a0 + (90 * t) / seg.len) * Math.PI) / 180;
      nx = Math.cos(a);
      ny = Math.sin(a);
      px = seg.cx + r * nx;
      py = seg.cy + r * ny;
      maxD = r * 0.6;
    }
    const d = Math.min(depth(off, eff), maxD);
    pts.push([px - nx * d, py - ny * d]);
    }
  }
  return pts;
}

function toTriMesh(m: Manifold): TriMesh {
  const mesh = m.getMesh();
  const stride = mesh.numProp;
  const nVerts = mesh.vertProperties.length / stride;
  const positions = new Float32Array(nVerts * 3);
  for (let i = 0; i < nVerts; i++) {
    positions[i * 3] = mesh.vertProperties[i * stride];
    positions[i * 3 + 1] = mesh.vertProperties[i * stride + 1];
    positions[i * 3 + 2] = mesh.vertProperties[i * stride + 2];
  }
  // Drop triangles with two corners at the same point. Booleans leave a seam
  // of them wherever two solids were joined along a shared ring, and they are
  // not harmless: each one contributes a second copy of a real edge, so a
  // mesh that is watertight without them reads as non-manifold with them —
  // and three.js derives a zero-length normal from one, which shades as a
  // black facet. They bound no volume, so removing them cannot open a hole.
  const src = mesh.triVerts;
  const same = (a: number, b: number) =>
    positions[a * 3] === positions[b * 3] &&
    positions[a * 3 + 1] === positions[b * 3 + 1] &&
    positions[a * 3 + 2] === positions[b * 3 + 2];
  const kept: number[] = [];
  for (let t = 0; t < src.length; t += 3) {
    const [a, b, c] = [src[t], src[t + 1], src[t + 2]];
    if (a === b || b === c || a === c || same(a, b) || same(b, c) || same(a, c)) continue;
    kept.push(a, b, c);
  }
  return { positions, indices: new Uint32Array(kept) };
}

/**
 * Build the organizer. Coordinate system: x = width, y = depth (y=0 is the
 * front face, where the lid slides in), z = up. Box sits on z=0.
 *
 * Sliding-lid construction, side view (front is on the left):
 *
 *         rim (left/right/back walls only)
 *        ┌────────────────────────────┐ ← z = height
 *   lid →│ ═══════════════════╗       │
 *        ├───────────╥────────╫───────┤ ← z = grooveZ (front wall top,
 *        │           ║divider ║  wall │    divider top, groove bottom)
 *        │           ║        ║       │
 *        ├───────────╨────────╨───────┤ ← z = floor
 *        └────────────────────────────┘
 *
 * The groove is cut `g` deep into the left/right/back walls; the lid is a
 * plate that slides in from the front and rests on the front wall and the
 * dividers. Everything prints upright with no supports.
 */
export function build(p: Params): BuildResult {
  const d = derive(p);
  const { width: W, depth: D, height: H, wall } = p;
  const { cornerR, innerR, g, grooveH, grooveZ } = d;
  const eps = 0.01;
  // Shared with `derive`: the lid's top chamfer is one of the two faces
  // that bound the lid gap, so both sides must agree on its size.
  const CH = CHAMFER;
  const trash: Manifold[] = [];
  const keep = (m: Manifold) => (trash.push(m), m);

  let box: Manifold;
  if (p.wallStyle === 'straight') {
    box = keep(extrudeZ(outerPolyAt(0, p, cornerR), 0, H));
  } else {
    box = keep(loft(outerPolyAt(0, p, cornerR), 0, outerPolyAt(H, p, cornerR), H));
  }

  // Outer-wall pattern: carved into the skin between patternZ0 and
  // patternZ1, never changing the outer envelope or the inner cavity.
  const de = d.patternDepthEff;
  if (p.pattern !== 'none' && d.patternZ1 - d.patternZ0 >= 6 && de > 0.05) {
    const { patternZ0: z0, patternZ1: z1 } = d;
    // Groove width for slat/band patterns: a third of the pitch, but never
    // so wide that neighbouring grooves merge into one continuous cut.
    const gw = Math.min(1.6, Math.max(0.4, p.patternPitch * 0.35), p.patternPitch * 0.6);
    if (p.pattern === 'bands') {
      // Horizontal grooves: thin rings of the wall skin, removed at
      // regular heights.
      // Each band is deepest at its floor and fades back to the wall at its
      // ceiling, so the ceiling is a 45-degree slope rather than a flat
      // overhang. Reads as a shadow gap and needs no support. The band is
      // at least as tall as it is deep, or the slope would be steeper.
      const bandH = Math.max(gw, de);
      let rings: Manifold | null = null;
      for (let zc = z0 + p.patternPitch / 2; zc + bandH / 2 <= z1; zc += p.patternPitch) {
        const lo = zc - bandH / 2;
        const hi = zc + bandH / 2;
        const outerLo = outerPolyAt(lo, p, cornerR);
        const outerHi = outerPolyAt(hi, p, cornerR);
        const insetLo = outerPolyAt(lo, p, cornerR, de);
        const insetHi = outerPolyAt(hi, p, cornerR, de);
        const slab = keep(loft(outerLo, lo, outerHi, hi));
        const ring = keep(slab.subtract(keep(loft(insetLo, lo, outerHi, hi))));
        rings = rings ? keep(rings.add(ring)) : ring;
      }
      if (rings) box = keep(box.subtract(rings));
    } else {
      // Vertical grooves: the wall skin between the plain outline and the
      // displaced outline is removed in one boolean.
      const profile =
        p.pattern === 'flutes'
          ? (s: number, eff: number) => de * 0.5 * (1 - Math.cos((2 * Math.PI * s) / eff))
          : (s: number) => (s < gw ? de * 0.5 * (1 - Math.cos((2 * Math.PI * s) / gw)) : 0);
      // The cutting solid must never touch zero thickness. At the top of a
      // flute the profile depth is exactly 0, so an un-inset outline would
      // land exactly on the wall surface: the cut degenerates to zero
      // volume there and the boolean leaves coplanar duplicate faces, which
      // z-fight and tear the grooves into fragments. Sinking the whole
      // pattern by SKIN keeps every cut solid, and lifting the outer face
      // OUT clear of the wall keeps it from being coplanar either.
      const SKIN = 0.06;
      const OUT = 1;
      const featW = p.pattern === 'flutes' ? undefined : gw;

      const makeWavyAt = (z: number) => {
        const b = getOuterBoundsAt(z, p, cornerR);
        return displacedOutline(
          b.x0, b.y0, b.x1, b.y1, b.r, p.patternPitch,
          (s, eff) => SKIN + profile(s, eff),
          featW,
        );
      };
      const makeShellAt = (z: number) => outerPolyAt(z, p, cornerR, -OUT);

      // Where a margin is zero the band ends at the box itself, and the cut
      // has to cross that face rather than stop on it: a boundary exactly
      // coplanar with the build plate or the box top is the same trap as a
      // zero-volume cut, and leaves the boolean duplicating faces there.
      const atPlate = z0 <= 1e-6;
      const atTop = z1 >= H - 1e-6;
      const cz0 = atPlate ? -1 : z0;
      const cz1 = atTop ? H + 1 : z1;

      const numSubSteps = 1;
      let cut: Manifold | null = null;
      for (let k = 0; k < numSubSteps; k++) {
        const zA = cz0 + (k * (cz1 - cz0)) / numSubSteps;
        const zB = cz0 + ((k + 1) * (cz1 - cz0)) / numSubSteps;
        const wavyA = makeWavyAt(zA);
        const wavyB = makeWavyAt(zB);
        const shellA = makeShellAt(zA);
        const shellB = makeShellAt(zB);
        const shellLoft = keep(loft(shellA, zA, shellB, zB));
        const wavyLoft = keep(loft(wavyA, zA - 0.001, wavyB, zB + 0.001));
        const subCut = keep(shellLoft.subtract(wavyLoft));
        cut = cut ? keep(cut.add(subCut)) : subCut;
      }

      const ramp = de + SKIN;
      const insetAt = (z: number) => outerPolyAt(z, p, cornerR, ramp);
      const shellAt = (z: number) => outerPolyAt(z, p, cornerR, -OUT);

      // Under plain wall every groove would end in a flat ceiling — a
      // horizontal overhang needing support. Clipping the cut against a
      // boundary that closes in over the last `ramp` of height fades each
      // groove out at 45 degrees instead. Carried on past the wall surface
      // (to `shell`, OUT beyond it) so the boundary is exactly flush at z1
      // rather than approaching it: ending at the surface itself leaves a
      // micron-thin flat ledge on every groove.
      //
      // At a zero top margin there is no wall above the band to overhang —
      // the groove opens through the top face — so the fade has nothing to
      // support and would only leave a plain strip where the margin says
      // there should be none. The bottom is skipped for the same reason.
      if (!atTop) {
        cut = keep(cut!.subtract(keep(
          loft(insetAt(z1 - ramp), z1 - ramp, shellAt(z1 + OUT), z1 + OUT),
        )));
      }
      // The groove floors face upward, so the bottom of the band needs no
      // ramp to print — but left square it is a hard horizontal edge where
      // the grooves begin, and a hard edge on an otherwise textured wall is
      // exactly the kind of line the texture is there to avoid. Mirroring
      // the top fade brings each groove in from nothing over the same
      // 45-degree run, so the band has no crisp edge at either end.
      if (!atPlate) {
        cut = keep(cut!.subtract(keep(
          loft(shellAt(z0 - OUT), z0 - OUT, insetAt(z0 + ramp), z0 + ramp),
        )));
      }
      box = keep(box.subtract(cut!));
    }
  }

  // Slot pockets. Their rounded corners echo the outer radius — but only as
  // far as a quarter of the slot, which leaves half of every side straight
  // and so still reads as a rounded slot. Echoing the radius outright turns
  // the grid into an egg carton wherever the outer corner is large next to
  // the slot: on an oval it is half the box, and every pocket comes out
  // circular. Where the outer corner is genuinely bigger than a pocket the
  // clip below takes over, and the slot follows the wall exactly.
  const pocketR = Math.min(
    Math.max(innerR, 1),
    Math.min(d.slotW, d.slotD) / 4,
  );
  const fr = d.floorEdgeR;
  const gridX0 = W / 2 - d.innerW / 2;
  const gridY0 = D / 2 - d.innerD / 2;
  const cavityAt: Inset = (by) =>
    roundedRect(gridX0 + by, gridY0 + by, gridX0 + d.innerW - by, gridY0 + d.innerD - by,
      [innerR - by, innerR - by, innerR - by, innerR - by]);

  // Pockets are laid out on the inner rectangle at the floor level. External
  // pocket boundaries extend outward past the shell so that intersecting
  // each pocket cut with cavitySolid trims the cavity walls along the outer
  // wall contour (straight or angled), maintaining a uniform wall thickness.
  //
  // Pulling a convex outline inward distributes over intersection, so
  // easing the pocket and the cavity separately and intersecting the two
  // solids is the same as easing the already-clipped pocket. That matters
  // because it means the cavity's eased solid is built once and shared,
  // rather than a clipped outline having to be offset per pocket.
  let cavitySolid: Manifold | null = null;
  for (let i = 0; i < p.cols; i++) {
    for (let j = 0; j < p.rows; j++) {
      const sx0 = gridX0 + i * (d.slotW + p.divider);
      const sy0 = gridY0 + j * (d.slotD + p.divider);
      const sx1 = sx0 + d.slotW;
      const sy1 = sy0 + d.slotD;

      const px0 = i === 0 ? -100 : sx0;
      const px1 = i === p.cols - 1 ? W + 100 : sx1;
      const py0 = j === 0 ? -100 : sy0;
      const py1 = j === p.rows - 1 ? D + 100 : sy1;

      const pocketRadii: [number, number, number, number] = [
        (i === 0 || j === 0) ? pocketR : 0,
        (i === p.cols - 1 || j === 0) ? pocketR : 0,
        (i === p.cols - 1 || j === p.rows - 1) ? pocketR : 0,
        (i === 0 || j === p.rows - 1) ? pocketR : 0,
      ];

      const pocketAt: Inset = (by) =>
        roundedRect(px0 + by, py0 + by, px1 - by, py1 - by,
          pocketRadii.map((r) => Math.max(0, r - by)) as [number, number, number, number]);

      const clip = true;
      let cut = keep(easedPrism(pocketAt, p.floor, H + eps, fr, p.floorEdge));
      if (clip) {
        cavitySolid ??= keep(buildCavitySolid(p, cornerR, p.floor, H + eps, fr, p.floorEdge));
        cut = keep(cut.intersect(cavitySolid));
      }
      box = keep(box.subtract(cut));

      // Ease the pocket's rim. With a lid the cavity opening is chamfered
      // instead, further down.
      if (!d.lidOn && CH > 0) {
        const lip = keep(loft(pocketAt(0), H - CH, pocketAt(-CH), H + eps));
        box = keep(box.subtract(lip));
      }
    }
  }

  let lid: TriMesh | null = null;
  if (d.lidOn) {
    // Trim dividers down to the groove bottom so the lid can pass over them.
    const cavity = keep(buildCavitySolid(p, cornerR, grooveZ, H + eps, 0, 'none'));
    box = keep(box.subtract(cavity));

    // The lid sits inset from the outer surface by (wall - g), so this
    // radius keeps its edge concentric with the outer corner. It applies to
    // all four corners: rounding only the back ones leaves the lid's front
    // corners square against a rounded box, which is glaring at a large
    // corner radius.
    const lidR = innerR + g;

    // Groove band: the cavity widened by g into left/right/back walls, and
    // extended past y=0 so it opens at the front. The front corners stay
    // square on purpose — rounding them would narrow the mouth below the
    // lid's own width, so the lid could never be inserted at all. Nothing
    // shows: the outer wall has already curved away at those corners, so
    // the square corner sits outside the box.
    const groovePoly = roundedRect(
      gridX0 - g, -1, gridX0 + d.innerW + g, D - wall + g,
      [0, 0, lidR, lidR],
    );
    // The groove's ceiling is a ramp spanning the engagement horizontally
    // and rising by the same amount, so it is exactly 45 degrees and leaves
    // no flat ledge anywhere — the whole overhang is self-supporting. Its
    // height is where the lid gap enters the geometry: `derive` places
    // `bandTop` so this ramp sits the requested distance above the lid's
    // parallel top chamfer. Lowering it thickens the rim downward and
    // shortens the groove; nothing else in the section moves.
    const rise = g;
    const bandTop = grooveZ + grooveH;
    const grooveTop = roundedRect(
      gridX0, -1 + g, gridX0 + d.innerW, D - wall,
      [0, 0, lidR - g, lidR - g],
    );
    const groove = keep(keep(extrudeZ(groovePoly, grooveZ, bandTop - rise))
      .add(keep(loft(groovePoly, bandTop - rise, grooveTop, bandTop))));
    box = keep(box.subtract(groove));

    // Open the front above the groove: lower the front wall (and the rim
    // over it) to groove level so the lid can slide in. The cut runs the
    // full width rather than stopping at the groove's edge — stopping
    // short leaves the outer skin of the wall standing at the rounded
    // corners as a thin sharp spike that would snap off in use.
    // The rim has to end on the straight run of the wall, past the corner
    // arc. Ending it within the arc leaves the rim feathering to zero
    // thickness where the outer curve meets the inner wall — the sharp
    // splinter you get otherwise. And the end itself is a 45-degree ramp
    // rather than a blunt vertical face, so there is no hard edge there.
    const frontDepth = d.frontDepth;
    const rampBack = H - grooveZ;
    const frontCut = keep(loft(
      roundedRect(-1, -1, W + 1, frontDepth, [0, 0, 0, 0]),
      grooveZ,
      roundedRect(-1, -1, W + 1, frontDepth + rampBack, [0, 0, 0, 0]),
      H + eps,
    ));
    box = keep(box.subtract(frontCut));

    // The lid: the groove outline inset by the clearance, generated flat on
    // z=0 for printing.
    const clr = p.clearance;
    const lidPoly = roundedRect(
      wall - g + clr, 0, W - wall + g - clr, D - wall + g - clr,
      [lidR, lidR, lidR, lidR],
    );

    // Ease the rim's inner edge, around the opening you reach into.
    if (CH > 0) {
      const cavityOutline = outerPolyAt(H, p, cornerR, p.wall);
      const cavityOutlineInset = outerPolyAt(H, p, cornerR, p.wall + CH);
      box = keep(box.subtract(keep(loft(cavityOutline, H - CH, cavityOutlineInset, H + eps))));
    }

    let lidM = keep(extrudeZ(lidPoly, 0, p.lidT));

    // Ease the lid's top edge so it is not sharp in the hand.
    if (CH > 0 && p.lidT > CH * 2) {
      const lidTop = roundedRect(
        wall - g + clr + CH, CH, W - wall + g - clr - CH, D - wall + g - clr - CH,
        [lidR - CH, lidR - CH, lidR - CH, lidR - CH],
      );
      const tool = keep(keep(extrudeZ(lidPoly, -eps, p.lidT - CH))
        .add(keep(loft(lidPoly, p.lidT - CH, lidTop, p.lidT))));
      lidM = keep(lidM.intersect(tool));
    }

    // Finger scoop: a shallow capsule-shaped dip near the front edge. Every
    // dimension scales with the lid. A fixed 8 mm capsule sitting 9 mm back
    // from the front is fine on a 140 mm box and cuts a 10 mm one clean in
    // half, since the capsule would be wider than the lid and centred past
    // its back edge.
    const scoopR = Math.min(8, Math.max(1.5, d.lidL * 0.3));
    const scoopY = Math.min(9, d.lidL * 0.35);
    const scoopDepth = Math.min(p.lidT * 0.45, 1.2, scoopR * 0.5);
    // The capsule spans scoopLen + 2 * scoopR overall and has to leave lid
    // either side of it. Zero length is a valid outcome: the capsule
    // degenerates to a single sphere, which reads as a round dimple.
    const scoopLen = Math.max(0, Math.min(d.lidW * 0.5, d.lidW - 2 * scoopR - 2));

    // A capsule is convex, so its convex hull is exact and one hull call
    // builds it. Stacking the cross-sections the dip actually passes
    // through — a stadium at each height — and hulling them beats unioning
    // a cylinder with two spheres on every count that matters here:
    //   - resolution across the dip and around its rounded ends are set
    //     independently, instead of the ends being tied to a sphere's
    //     segment count, which costs quadratic triangles and so had to be
    //     left coarse enough to stipple visibly,
    //   - there is no tangency seam where a sphere meets a cylinder, which
    //     is where near-degenerate slivers were coming from,
    //   - only the shallow cap that breaks the surface gets built at all,
    //     rather than a whole capsule of which most is discarded.
    // Levels are spaced by angle, not by height, so the chords are even:
    // equal height steps bunch up at the rim and stretch across the flat
    // bottom of the trough, which is exactly where facets show.
    const zc = p.lidT - scoopDepth + scoopR;
    const thetaMax = Math.acos(Math.max(-1, Math.min(1, (scoopR - scoopDepth) / scoopR)));
    const levels = Math.max(8, Math.min(160, Math.ceil((scoopR * thetaMax) / 0.06)));
    const stadium = (w: number, z: number) => {
      const half = scoopLen / 2 + w;
      return keep(extrudeZ(roundedRect(-half, -w, half, w, [w, w, w, w]), z, z + 0.002));
    };
    const slabs: Manifold[] = [];
    for (let i = 0; i <= levels; i++) {
      const th = (thetaMax * i) / levels;
      // The lowest level is a line, not an area; give it just enough width
      // to be a solid so the hull has something to work with.
      const w = Math.max(0.01, scoopR * Math.sin(th));
      slabs.push(stadium(w, zc - scoopR * Math.cos(th)));
    }
    // Carried above the lid so the dip opens through the top face instead of
    // being capped by the hull's own ceiling.
    slabs.push(stadium(scoopR * Math.sin(thetaMax), p.lidT + 1));
    const scoop = keep(M.Manifold.hull(slabs).translate([W / 2, scoopY, 0]));
    lidM = keep(lidM.subtract(scoop));

    lid = toTriMesh(lidM);
  }

  // Ease the outer top edge — the rim you actually grip. Applied last so it
  // catches the final silhouette. The front lip sits lower than H, so this
  // tool leaves it untouched.
  if (CH > 0) {
    const outerFull = outerPolyAt(H, p, cornerR, 0);
    const outerTop = outerPolyAt(H, p, cornerR, CH);
    const tool = keep(keep(extrudeZ(outerFull, -eps, H - CH))
      .add(keep(loft(outerFull, H - CH, outerTop, H))));
    box = keep(box.intersect(tool));
  }

  const boxMesh = toTriMesh(box);
  for (const m of trash) m.delete();
  return { box: boxMesh, lid, derived: d };
}
