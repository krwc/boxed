export type PatternKind = 'none' | 'flutes' | 'slats' | 'bands';

/** Outline of the box in plan. `oval` is a stadium: the two short ends are
 *  full semicircles joined by straight sides. It is the same rounded
 *  rectangle the rest of the code already draws, at the largest radius the
 *  box can carry, so patterns, slots and the lid all follow it unchanged. */
export type BoxShape = 'rect' | 'oval';

/** Outer shell wall profile along vertical height. */
export type WallStyle = 'straight' | 'angled';

/** How the inside of a slot meets its floor. */
export type FloorEdge = 'none' | 'chamfer' | 'fillet';

/** Chamfer on every top-facing edge, in mm. Small enough to stay a detail,
 *  big enough that a printed edge is not sharp in the hand. It is shared
 *  because the lid's top chamfer is one of the two faces bounding the lid
 *  gap, so `derive` has to know its size. */
export const CHAMFER = 0.6;

export interface Params {
  /** Plan outline. `rect` uses `cornerR`; `oval` overrides it with half the
   *  short side, which turns both ends into semicircles. */
  shape: BoxShape;
  /** Outer wall vertical profile. */
  wallStyle: WallStyle;
  /** Draft angle for angled walls in degrees (0 to 20). Positive angles
   *  flare outward toward top. */
  wallAngle: number;
  /** Outer dimensions in mm. */
  width: number;
  depth: number;
  height: number;
  /** Slot grid. */
  cols: number;
  rows: number;
  /** Shell thicknesses in mm. */
  wall: number;
  floor: number;
  divider: number;
  /** Outer corner radius in mm. Ignored when `shape` is `oval`. */
  cornerR: number;
  /** How the wall and divider faces inside a slot meet the slot floor: left
   *  square, cut back at 45 degrees, or rounded. Both eased forms recede as
   *  they rise, so each layer sits inside the one below and they print
   *  without support. */
  floorEdge: FloorEdge;
  /** Size of that transition in mm — the chamfer's leg, or the fillet's
   *  radius. Clamped against the slot, which has to keep a flat floor. */
  floorEdgeR: number;
  /** Sliding lid. */
  lid: boolean;
  lidT: number;
  /** Side clearance between lid and groove, per side, in mm. Governs how
   *  freely the lid slides. */
  clearance: number;
  /** How far the lid's top face sits below the top of the box, in mm. This
   *  is the fixed quantity: it pins the lid (and with it the groove and the
   *  interior) in place, so the rim can thicken downward over the lid
   *  without dragging anything else down. The vertical play is then what is
   *  left over — see `Derived.lidPlay`. */
  lidRecess: number;
  /** The one lid-fit control. The groove's ceiling ramp and the chamfer on
   *  the lid's top edge are both at 45 degrees, so they are parallel; this
   *  is the perpendicular distance between those two faces, in mm.
   *
   *  Turning it down translates the ramp straight down the wall. Nothing
   *  else in the section moves: not the lid, not the groove's back face,
   *  not the rim's inner face, not the box outline. The rim simply grows
   *  thicker downward while the groove's mouth gets shorter, until at zero
   *  the two faces meet and the lid is pinched. */
  lidGap: number;
  /** Outer-wall surface pattern. */
  pattern: PatternKind;
  /** Pattern repeat distance in mm (vertical grooves: along the perimeter;
   *  bands: along the height). */
  patternPitch: number;
  /** Groove depth in mm (clamped against wall thickness). */
  patternDepth: number;
  /** Plain margins in mm left below and above the pattern. Zero on both
   *  runs the pattern over the whole available wall. "Available" stops at
   *  the groove under a lid: carving into the groove band would thin the
   *  wall from both sides at once. */
  patternMarginBottom: number;
  patternMarginTop: number;
}

export const DEFAULTS: Params = {
  shape: 'rect',
  wallStyle: 'straight',
  wallAngle: 5,
  width: 120,
  depth: 80,
  height: 40,
  cols: 3,
  rows: 2,
  wall: 2.0,
  floor: 2.0,
  divider: 1.2,
  cornerR: 4,
  floorEdge: 'fillet',
  floorEdgeR: 1.5,
  lid: true,
  lidT: 2.4,
  clearance: 0.25,
  lidRecess: 1.95,
  lidGap: 0.15,
  pattern: 'flutes',
  patternPitch: 3.5,
  patternDepth: 0.5,
  patternMarginBottom: 3,
  // Enough to clear the lid groove on a default box, so the out-of-the-box
  // pattern gets the full wall depth to carve into rather than the
  // reduced depth available over the groove.
  patternMarginTop: 6,
};

/** Values derived from Params that both geometry and preview need. */
export interface Derived {
  /** The outer corner radius actually used: `Params.cornerR` for a rectangle,
   *  half the short side for an oval, and never more than the box can carry.
   *  Every part of the geometry reads this rather than `Params.cornerR`, so
   *  the shape is decided in one place. */
  cornerR: number;
  innerW: number;
  innerD: number;
  innerR: number;
  /** Slot inner size. */
  slotW: number;
  slotD: number;
  slotH: number;
  /** Floor-edge size after clamping against the slot. Zero when the edge is
   *  left square. */
  floorEdgeR: number;
  /** Groove engagement depth into each wall. */
  g: number;
  /** Groove band height (lid thickness + vertical clearance). */
  grooveH: number;
  /** z of the groove bottom = top of the front wall = what the lid rests on. */
  grooveZ: number;
  /** Rim band left above the groove on left/right/back walls. */
  rimT: number;
  /** The lid gap actually used, after clamping against the rim and the lid.
   *  Perpendicular, like the parameter. */
  lidGapEff: number;
  /** How far the lid can lift before it touches the rim, in mm. */
  lidLift: number;
  /** Lid outline size (already reduced by clearance). */
  lidW: number;
  lidL: number;
  /** Whether a lid is actually built. Differs from `Params.lid` when the box
   *  is too small to carry one — see `lidTravel`. */
  lidOn: boolean;
  /** How far back the front wall is lowered so the lid can slide in. */
  frontDepth: number;
  /** Groove length left for the lid after the front opening and its ramp. */
  lidTravel: number;
  /** Pattern zone on the outer walls (plain margins at top/bottom). */
  patternZ0: number;
  patternZ1: number;
  /** Effective groove depth after clamping against the wall. */
  patternDepthEff: number;
  warnings: string[];
  /** Short per-control notes, keyed by parameter name, shown under that
   *  control. These carry what a value actually resolved to, so a setting
   *  that could not be honoured is visible where it was set rather than
   *  only in the warnings list. */
  notes: Partial<Record<keyof Params, string>>;
}

export function derive(p: Params): Derived {
  const warnings: string[] = [];
  const notes: Derived['notes'] = {};
  let minOuterW = p.width;
  let minOuterD = p.depth;
  if (p.wallStyle === 'angled') {
    const rad = (Math.abs(p.wallAngle) * Math.PI) / 180;
    const maxDelta = p.height * Math.tan(rad);
    minOuterW = Math.max(10, p.width - 2 * maxDelta);
    minOuterD = Math.max(10, p.depth - 2 * maxDelta);
  }
  const innerW = minOuterW - 2 * p.wall;
  const innerD = minOuterD - 2 * p.wall;
  // A corner can never be rounder than half the short side; at exactly half
  // the two corner arcs on that side meet and the box becomes an oval. That
  // is all `oval` is, so one clamp covers both shapes — and it also keeps a
  // 12 mm radius off a 10 mm box.
  const maxCornerR = Math.min(minOuterW, minOuterD) / 2;
  const cornerR = p.shape === 'oval' ? maxCornerR : Math.min(p.cornerR, maxCornerR);
  const innerR = Math.max(cornerR - p.wall, 0);

  const slotW = (innerW - (p.cols - 1) * p.divider) / p.cols;
  const slotD = (innerD - (p.rows - 1) * p.divider) / p.rows;

  // Groove depth into the wall — no longer a control. It is fixed at half
  // the wall, capped at 1 mm, which is deep enough that the rim's inner
  // corner clears the lid's chamfer even with the ramp brought right down
  // onto the lid, so the gap below can reach zero.
  const g = Math.max(0.4, Math.min(1, p.wall / 2));

  // Everything about the lid is pinned by the recess and never moves.
  const lidTopZ = p.height - p.lidRecess;
  const grooveZ = lidTopZ - p.lidT;

  // The front has to be opened down to groove level for the lid to slide
  // in, and that cut ends in a 45-degree ramp rather than a blunt face, so
  // it reaches further back the higher it goes. On a large box this is
  // nothing; on a small one the cut can swallow the entire box above the
  // groove. It follows the radius the box actually carries, which on an oval
  // is half the short side — so the opening reaches back past the whole
  // curved end.
  const frontDepth = Math.max(p.wall + g, cornerR + 0.5);
  // The ramp rises over (lidRecess + lidT), so that is how much further back
  // the cut reaches at the top of the box than at the groove.
  const lidReach = frontDepth + p.lidRecess + p.lidT;
  const lidTravel = p.depth - p.wall + g - lidReach;
  // Below this there is no groove left to hold the lid — the front opening
  // and its ramp have consumed it.
  const MIN_LID_TRAVEL = 5;
  const lidOn = p.lid && lidTravel >= MIN_LID_TRAVEL && grooveZ >= p.floor + 2;

  // The lid's top chamfer and the groove's ceiling ramp are both 45-degree
  // faces sloping up-and-inward, so they are parallel and the gap between
  // them is a parallelogram. `lidGap` is its perpendicular thickness;
  // vertically the same gap measures sqrt(2) times as much.
  //
  //   z of the ramp at the groove's outer face
  //     = z of the chamfer's lower end + the vertical gap
  //     = (lidTopZ - CHAMFER) - clearance + gapV
  //
  // The `- clearance` is because the lid's outer edge sits that far inboard
  // of the groove's outer face, and a 45-degree line drops 1:1 over it.
  //
  // Two things bound the gap, and both bite on the rim rather than moving
  // anything: below, the rim's inner bottom corner must not reach under the
  // lid's top face; above, the rim must keep MIN_RIM of solid material.
  const MIN_RIM = 0.8;
  const minGapV = Math.max(0, CHAMFER + p.clearance - g);
  const maxGapV = Math.max(minGapV, p.lidRecess + CHAMFER + p.clearance - g - MIN_RIM);
  const wantGapV = p.lidGap * Math.SQRT2;
  const gapV = Math.min(maxGapV, Math.max(minGapV, wantGapV));

  const rampZ0 = lidTopZ - CHAMFER - p.clearance + gapV;
  const bandTop = rampZ0 + g;
  const grooveH = bandTop - grooveZ;
  const rimT = p.height - bandTop;
  const lidGapEff = gapV / Math.SQRT2;
  // The lid rises until either the chamfer meets the ramp or its flat top
  // meets the rim's inner corner, whichever comes first.
  const lidLift = Math.min(gapV, bandTop - lidTopZ);
  const slotH = (lidOn ? grooveZ : p.height) - p.floor;

  const lidW = innerW + 2 * g - 2 * p.clearance;
  const lidL = p.depth - p.wall + g - p.clearance;

  // The floor edge eats into the slot from every side at once and climbs its
  // walls, so both bound it. A third of the short side leaves a flat floor
  // that still reads as a floor rather than a dish, and half the slot depth
  // keeps the transition clear of the rim.
  const floorEdgeWant = p.floorEdge === 'none' ? 0 : p.floorEdgeR;
  const floorEdgeR = Math.max(
    0,
    Math.min(floorEdgeWant, Math.min(slotW, slotD) / 3, slotH / 2),
  );

  if (slotW < 8 || slotD < 8) {
    warnings.push(
      `Slots are ${slotW.toFixed(1)} × ${slotD.toFixed(1)} mm — below ~8 mm they stop being useful. Reduce the grid or enlarge the box.`,
    );
  }
  if (p.lid && !lidOn) {
    const needDepth = p.wall - g + frontDepth + p.lidRecess + p.lidT + MIN_LID_TRAVEL;
    warnings.push(
      grooveZ < p.floor + 2
        ? `No room for a sliding lid: the groove would sit ${grooveZ.toFixed(1)} mm up, at or below the ${p.floor.toFixed(1)} mm floor. The lid was left off — raise the height above ${(p.floor + 2 + p.lidRecess + p.lidT).toFixed(0)} mm.`
        : `No room for a sliding lid: opening the front and ramping it out uses ${lidReach.toFixed(1)} mm of the ${p.depth} mm depth, leaving ${lidTravel.toFixed(1)} mm of groove. The lid was left off — increase the depth above ${Math.ceil(needDepth)} mm, or reduce the corner radius.`,
    );
  }
  // The rim can only start once the front opening has cleared the corner
  // arc, and on an oval that arc is the whole end of the box — so half the
  // depth is spent before the groove begins. The lid still slides and still
  // holds, but only over what is left; the rest of it rests on a ledge.
  const lidGrip = p.depth - p.wall + g - frontDepth;
  if (lidOn && lidGrip < lidL * 0.75) {
    warnings.push(
      `The groove holds only the back ${lidGrip.toFixed(0)} mm of the lid's ${lidL.toFixed(0)} mm: the front has to be opened past the whole curved end, which on an oval is half the depth. The front of the lid rests on a ledge and lifts straight off. A rectangle with a smaller corner radius holds the lid along its full length.`,
    );
  }
  if (lidOn && slotH < 8) {
    warnings.push(
      `Slots are only ${slotH.toFixed(1)} mm deep under the lid. Increase the height.`,
    );
  }
  if (lidOn && grooveZ < p.floor + 5) {
    warnings.push('The box is too shallow for a sliding lid at this height.');
  }
  if (lidOn && wantGapV > maxGapV + 1e-6) {
    warnings.push(
      `The lid gap is capped at ${lidGapEff.toFixed(2)} mm — any wider and the rim above it drops below ${MIN_RIM} mm and has nothing to hold the lid with. Increase the lid recess to make room.`,
    );
  }
  if (lidOn && wantGapV < minGapV - 1e-6) {
    warnings.push(
      `The lid gap is held at ${lidGapEff.toFixed(2)} mm — closing it further would drive the rim's inner corner under the lid's top face. A thicker wall deepens the groove and allows a tighter gap.`,
    );
  }
  if (lidOn && lidLift >= 0.3) {
    warnings.push(
      `The lid can lift ${lidLift.toFixed(2)} mm — loose enough to rattle and slide open on its own. A gap around 0.10 mm grips while still sliding.`,
    );
  }
  if (lidOn && lidLift <= 0.05) {
    warnings.push(
      `The lid can lift only ${lidLift.toFixed(2)} mm — expect to sand it if the first layers of the groove roof sag at all.`,
    );
  }

  // The pattern band. Both margins are measured from the box's own extremes
  // in every mode, so the numbers mean the same thing with a lid and
  // without one: bottom margin is plain wall left above z=0, top margin is
  // plain wall left below the box top. Both at zero carves the entire outer
  // wall. The clamps keep the band from inverting when the margins together
  // exceed the height.
  const patternZ0 = Math.max(0, Math.min(p.patternMarginBottom, p.height));
  const patternZ1 = Math.max(patternZ0, p.height - p.patternMarginTop);
  // The pattern may eat the wall down to MIN_RESIDUAL_WALL — two perimeter
  // lines at a 0.4 mm nozzle, the thinnest that still prints solid.
  const MIN_RESIDUAL_WALL = 0.8;
  // The cut is a single prism of uniform depth, so the thinnest section it
  // crosses sets the limit for the whole pattern. Over the lid groove the
  // wall has already given up `g` on the inside, so a band reaching above
  // grooveZ has that much less to spend.
  const crossesGroove = lidOn && patternZ1 > grooveZ + 1e-6;
  const wallAtPattern = crossesGroove ? p.wall - g : p.wall;
  const patternDepthEff = Math.max(
    0,
    Math.min(p.patternDepth, wallAtPattern - MIN_RESIDUAL_WALL),
  );
  // The height at which a lid groove starts eating the wall. Quoting it on
  // the top-margin control makes the one number that decides whether a
  // lidded and a lidless box come out matching visible before the pattern
  // changes, rather than only after.
  const grooveFromTop = p.height - grooveZ;
  if (p.pattern !== 'none' && patternZ1 - patternZ0 >= 6) {
    notes.patternDepth =
      patternDepthEff < p.patternDepth - 1e-6
        ? `Carving ${patternDepthEff.toFixed(2)} mm, not ${p.patternDepth.toFixed(2)} — see below.`
        : `Carving the full ${patternDepthEff.toFixed(2)} mm.`;
    if (lidOn) {
      notes.patternMarginTop = crossesGroove
        ? `Crosses the lid groove, which starts ${grooveFromTop.toFixed(1)} mm below the top. That caps the depth — raise this to ${grooveFromTop.toFixed(1)} mm to match a lidless box.`
        : `Clears the lid groove, which starts ${grooveFromTop.toFixed(1)} mm below the top. This box carves the same as a lidless one.`;
    }
  }
  if (p.wallStyle === 'angled') {
    const rad = (Math.max(0, p.wallAngle) * Math.PI) / 180;
    const delta = p.height * Math.tan(rad);
    notes.wallAngle = `Flaring outward at ${p.wallAngle.toFixed(1)}° (${(p.width - 2 * delta).toFixed(1)} × ${(p.depth - 2 * delta).toFixed(1)} mm base)`;
  }
  if (lidOn) {
    notes.lidGap = `The lid can lift ${lidLift.toFixed(2)} mm; ${rimT.toFixed(2)} mm of rim holds it.`;
  }
  // Nothing to say when the shape is an oval: the control is hidden, since
  // the radius is no longer the user's to set.
  if (p.shape === 'rect' && cornerR < p.cornerR - 1e-6) {
    notes.cornerR = `Rounding ${cornerR.toFixed(1)} mm, not ${p.cornerR.toFixed(1)} — the corners already meet, which makes this an oval.`;
  }
  if (p.floorEdge !== 'none') {
    const kind = p.floorEdge === 'fillet' ? 'Rounding' : 'Chamfering';
    notes.floorEdgeR =
      floorEdgeR < floorEdgeWant - 1e-6
        ? `${kind} ${floorEdgeR.toFixed(2)} mm, not ${floorEdgeWant.toFixed(2)} — the slot is too small to give up more.`
        : `${kind} the full ${floorEdgeR.toFixed(2)} mm; ${(Math.min(slotW, slotD) - 2 * floorEdgeR).toFixed(1)} mm of flat floor is left across the slot.`;
  }

  if (p.pattern !== 'none') {
    if (patternDepthEff < p.patternDepth - 1e-6) {
      const why = crossesGroove
        ? `The pattern reaches above the lid groove, where the groove has already taken ${g.toFixed(1)} mm off the inside of the wall, leaving ${wallAtPattern.toFixed(1)} mm. `
        : '';
      const fix = crossesGroove
        ? `Thicken the wall, or raise the top margin above ${(p.height - grooveZ).toFixed(1)} mm so the pattern stops below the groove.`
        : 'Raise the wall thickness for deeper grooves.';
      warnings.push(
        patternDepthEff <= 0
          ? `${why}There is nothing left to carve while keeping ${MIN_RESIDUAL_WALL} mm of wall, so the pattern is skipped. ${fix}`
          : `${why}Pattern depth capped at ${patternDepthEff.toFixed(2)} mm so ${MIN_RESIDUAL_WALL} mm of wall remains. ${fix}`,
      );
    }
    if (patternZ1 - patternZ0 < 6) {
      warnings.push(
        `The margins leave only ${Math.max(0, patternZ1 - patternZ0).toFixed(1)} mm of wall to carve — below 6 mm the pattern is skipped. Reduce the margins or raise the height.`,
      );
    }
    // A 0.4 mm nozzle cannot resolve detail finer than roughly its width.
    if (p.pattern !== 'bands' && p.patternPitch < 1.2) {
      warnings.push(
        `A ${p.patternPitch.toFixed(1)} mm pitch is finer than a 0.4 mm nozzle can resolve — it will print as texture rather than distinct grooves.`,
      );
    }
    if (patternDepthEff > p.patternPitch * 0.8) {
      warnings.push(
        'The grooves are deeper than they are wide, so the nozzle cannot reach the bottom. Increase the pitch or reduce the depth.',
      );
    }
  }
  return {
    cornerR, innerW, innerD, innerR, slotW, slotD, slotH, floorEdgeR,
    g, grooveH, grooveZ, rimT, lidGapEff, lidLift, lidW, lidL,
    lidOn, frontDepth, lidTravel,
    patternZ0, patternZ1, patternDepthEff, warnings, notes,
  };
}
