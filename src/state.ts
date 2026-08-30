import { DEFAULTS, type BoxShape, type FloorEdge, type Params, type PatternKind, type WallStyle } from './params';

export type NumKey = { [K in keyof Params]: Params[K] extends number ? K : never }[keyof Params];

export interface Limit {
  min: number;
  max: number;
  step: number;
}

/** Slider bounds, shared by the UI and the URL parser so a hand-edited
 *  link can never produce a value the sliders cannot represent. */
export const LIMITS: Record<NumKey, Limit> = {
  width: { min: 10, max: 300, step: 1 },
  depth: { min: 10, max: 300, step: 1 },
  height: { min: 10, max: 150, step: 1 },
  cols: { min: 1, max: 8, step: 1 },
  rows: { min: 1, max: 8, step: 1 },
  wall: { min: 1.2, max: 4, step: 0.1 },
  floor: { min: 1.2, max: 4, step: 0.1 },
  divider: { min: 0.8, max: 3, step: 0.1 },
  cornerR: { min: 0, max: 12, step: 0.5 },
  wallAngle: { min: 0, max: 20, step: 0.5 },
  floorEdgeR: { min: 0.2, max: 8, step: 0.1 },
  patternPitch: { min: 0.8, max: 30, step: 0.1 },
  patternDepth: { min: 0.1, max: 4, step: 0.05 },
  patternMarginBottom: { min: 0, max: 40, step: 0.5 },
  patternMarginTop: { min: 0, max: 40, step: 0.5 },
  lidT: { min: 1.6, max: 4, step: 0.1 },
  clearance: { min: 0.1, max: 0.5, step: 0.05 },
  lidRecess: { min: 0.5, max: 6, step: 0.05 },
  lidGap: { min: 0, max: 3, step: 0.05 },
};

/** The set of values each non-numeric, non-boolean parameter accepts. A
 *  hand-edited link carrying anything else falls back to the default. */
const ENUMS = {
  pattern: ['none', 'flutes', 'slats', 'bands'] satisfies PatternKind[],
  shape: ['rect', 'oval'] satisfies BoxShape[],
  wallStyle: ['straight', 'angled'] satisfies WallStyle[],
  floorEdge: ['none', 'chamfer', 'fillet'] satisfies FloorEdge[],
} as Partial<Record<keyof Params, readonly string[]>>;

/** Short URL keys — the query string stays readable and hand-editable. */
const KEYS: Record<string, keyof Params> = {
  shape: 'shape',
  wstyle: 'wallStyle',
  wang: 'wallAngle',
  w: 'width',
  d: 'depth',
  h: 'height',
  c: 'cols',
  r: 'rows',
  wall: 'wall',
  floor: 'floor',
  div: 'divider',
  rad: 'cornerR',
  fe: 'floorEdge',
  fer: 'floorEdgeR',
  pat: 'pattern',
  pitch: 'patternPitch',
  pdep: 'patternDepth',
  pmb: 'patternMarginBottom',
  pmt: 'patternMarginTop',
  lid: 'lid',
  lidt: 'lidT',
  clr: 'clearance',
  rec: 'lidRecess',
  gap: 'lidGap',
};

export function clamp(key: NumKey, v: number): number {
  const l = LIMITS[key];
  if (!Number.isFinite(v)) return DEFAULTS[key];
  // Snap to the slider step so the range input and the number field agree.
  const snapped = Math.round(v / l.step) * l.step;
  return +Math.min(l.max, Math.max(l.min, snapped)).toFixed(4);
}

/** Serialize only what differs from the defaults, so a default box has a
 *  clean URL and future default changes are picked up. */
export function toQuery(p: Params): string {
  const parts: string[] = [];
  for (const [short, key] of Object.entries(KEYS)) {
    const v = p[key];
    if (v === DEFAULTS[key]) continue;
    parts.push(`${short}=${typeof v === 'boolean' ? (v ? 1 : 0) : v}`);
  }
  return parts.join('&');
}

export function fromQuery(query: string): Params {
  const p: Params = { ...DEFAULTS };
  const usp = new URLSearchParams(query);
  for (const [short, key] of Object.entries(KEYS)) {
    const raw = usp.get(short);
    // Absent or blank (`w=`) both mean "use the default".
    if (raw === null || raw.trim() === '') continue;
    const allowed = ENUMS[key];
    if (allowed) {
      // `ENUMS` pairs each key with exactly the values its parameter takes,
      // so a value that passes this check is a legal one — but the key is
      // only known at run time, which is what the assign is working around.
      if (allowed.includes(raw)) Object.assign(p, { [key]: raw });
    } else if (key === 'lid') {
      p.lid = raw === '1' || raw === 'true';
    } else {
      p[key as NumKey] = clamp(key as NumKey, Number(raw));
    }
  }
  return p;
}

/** Read the state a page load should start from. */
export function loadInitial(): Params {
  const hash = location.hash.replace(/^#/, '');
  if (hash) return fromQuery(hash);
  // No link state: fall back to whatever this browser last had open.
  try {
    const saved = localStorage.getItem('boxed:params');
    if (saved) return fromQuery(saved);
  } catch {
    // Private mode or blocked storage — defaults are fine.
  }
  return { ...DEFAULTS };
}

/** Persist without touching browser history, so Back still leaves the page. */
export function save(p: Params): void {
  const q = toQuery(p);
  history.replaceState(null, '', q ? `#${q}` : location.pathname + location.search);
  try {
    localStorage.setItem('boxed:params', q);
  } catch {
    // Ignore storage failures; the URL already carries the state.
  }
}
