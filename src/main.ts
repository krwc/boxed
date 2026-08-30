import { DEFAULTS, derive, type BoxShape, type FloorEdge, type Params, type PatternKind, type WallStyle } from './params';
import { initManifold, build, type BuildResult } from './geometry';
import { Preview } from './preview';
import { toBinarySTL, download } from './stl';
import { LIMITS, clamp, loadInitial, save, fromQuery, toQuery, type NumKey } from './state';

/** The parameters offered as a fixed list of choices rather than a slider. */
type EnumKey = 'shape' | 'wallStyle' | 'pattern' | 'floorEdge';

/** A group's controls are one ordered list, so a choice can sit next to the
 *  slider it governs instead of being pinned to the top of the group. */
type Ctl =
  | {
      kind: 'num';
      key: NumKey;
      label: string;
      /** Hides the control when another setting has taken it over. */
      hiddenWhen?: (p: Params) => boolean;
    }
  | { kind: 'enum'; key: EnumKey; label: string; options: Array<{ value: string; label: string }> };

interface Group {
  title: string;
  ctls: Ctl[];
}

const num = (key: NumKey, label: string, hiddenWhen?: (p: Params) => boolean): Ctl =>
  ({ kind: 'num', key, label, hiddenWhen });

const SHAPES: Array<{ value: BoxShape; label: string }> = [
  { value: 'rect', label: 'Rectangle — rounded corners' },
  { value: 'oval', label: 'Oval — semicircular ends' },
];

const WALL_STYLES: Array<{ value: WallStyle; label: string }> = [
  { value: 'straight', label: 'Straight — vertical walls' },
  { value: 'angled', label: 'Angled — flared walls' },
];

const FLOOR_EDGES: Array<{ value: FloorEdge; label: string }> = [
  { value: 'fillet', label: 'Fillet — rounded into the floor' },
  { value: 'chamfer', label: 'Chamfer — 45° into the floor' },
  { value: 'none', label: 'None — square corner' },
];

const PATTERNS: Array<{ value: PatternKind; label: string }> = [
  { value: 'flutes', label: 'Flutes — vertical scallops' },
  { value: 'slats', label: 'Slats — vertical grooves' },
  { value: 'bands', label: 'Bands — horizontal grooves' },
  { value: 'none', label: 'None — plain walls' },
];

const GROUPS: Group[] = [
  {
    title: 'Size',
    ctls: [
      { kind: 'enum', key: 'shape', label: 'Shape', options: SHAPES },
      num('width', 'Width'),
      num('depth', 'Depth'),
      num('height', 'Height'),
    ],
  },
  {
    title: 'Slots',
    ctls: [num('cols', 'Columns'), num('rows', 'Rows')],
  },
  {
    title: 'Shell',
    ctls: [
      { kind: 'enum', key: 'wallStyle', label: 'Wall profile', options: WALL_STYLES },
      num('wallAngle', 'Wall draft angle', (p) => p.wallStyle !== 'angled'),
      num('wall', 'Wall'),
      num('floor', 'Floor'),
      num('divider', 'Divider'),
      // An oval sets the radius itself, so the slider would only mislead.
      num('cornerR', 'Corner radius', (p) => p.shape === 'oval'),
      { kind: 'enum', key: 'floorEdge', label: 'Wall-to-floor edge', options: FLOOR_EDGES },
      num('floorEdgeR', 'Edge size', (p) => p.floorEdge === 'none'),
    ],
  },
  {
    title: 'Pattern',
    ctls: [
      { kind: 'enum', key: 'pattern', label: 'Style', options: PATTERNS },
      num('patternPitch', 'Pitch (repeat every)'),
      num('patternDepth', 'Depth'),
      num('patternMarginBottom', 'Bottom margin'),
      num('patternMarginTop', 'Top margin'),
    ],
  },
  {
    title: 'Sliding lid',
    ctls: [
      num('lidT', 'Lid thickness'),
      num('clearance', 'Side clearance (per side)'),
      num('lidRecess', 'Lid recess (lid position)'),
      num('lidGap', 'Lid gap (rim to lid)'),
    ],
  },
];

const params: Params = loadInitial();
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

/** Per-control note elements, filled from `derived.notes` on every rebuild. */
const noteEls = new Map<NumKey, HTMLElement>();

/** One per control: pushes the current `params` value back into the DOM. */
const syncers: Array<() => void> = [];
const syncControls = () => syncers.forEach((fn) => fn());

/** Controls whose relevance depends on another setting. Kept apart from the
 *  syncers because this runs on every rebuild, and a syncer would rewrite the
 *  number field the user is part-way through typing into. */
const visibility: Array<() => void> = [];
const syncVisibility = () => visibility.forEach((fn) => fn());

function buildControls(onChange: () => void): void {
  const root = $('#controls');
  for (const group of GROUPS) {
    const section = document.createElement('section');
    section.className = 'group';
    const h2 = document.createElement('h2');
    h2.textContent = group.title;
    section.appendChild(h2);

    if (group.title === 'Sliding lid') {
      const toggle = makeToggle('Lid', params.lid, (v) => {
        params.lid = v;
        section.classList.toggle('lid-off', !v);
        onChange();
      });
      section.appendChild(toggle);
      const cb = toggle.querySelector('input') as HTMLInputElement;
      syncers.push(() => {
        cb.checked = params.lid;
      });
    }

    for (const ctl of group.ctls) {
      if (ctl.kind === 'enum') {
        section.appendChild(makeSelect(ctl.key, ctl.label, ctl.options, onChange));
        continue;
      }
      const wrap = document.createElement('div');
      wrap.className = 'ctl';
      const label = document.createElement('label');
      label.innerHTML = `<span>${ctl.label}</span><span class="unit">mm</span>`;
      if (ctl.key === 'cols' || ctl.key === 'rows') {
        label.innerHTML = `<span>${ctl.label}</span><span class="unit"></span>`;
      } else if (ctl.key === 'wallAngle') {
        label.innerHTML = `<span>${ctl.label}</span><span class="unit">°</span>`;
      }
      const lim = LIMITS[ctl.key];
      const range = document.createElement('input');
      range.type = 'range';
      const numInput = document.createElement('input');
      numInput.type = 'number';
      for (const input of [range, numInput]) {
        input.min = String(lim.min);
        input.max = String(lim.max);
        input.step = String(lim.step);
        input.value = String(params[ctl.key]);
      }
      const apply = (raw: string) => {
        const v = clamp(ctl.key, Number(raw));
        params[ctl.key] = v;
        range.value = numInput.value = String(v);
        onChange();
      };
      range.addEventListener('input', () => apply(range.value));
      numInput.addEventListener('change', () => apply(numInput.value));
      syncers.push(() => {
        range.value = numInput.value = String(params[ctl.key]);
      });
      // Where a value can resolve to something other than what was asked
      // for, the outcome belongs next to the control that caused it.
      const note = document.createElement('p');
      note.className = 'note';
      note.hidden = true;
      noteEls.set(ctl.key, note);
      wrap.append(label, range, numInput, note);
      section.appendChild(wrap);
      const { hiddenWhen } = ctl;
      if (hiddenWhen) visibility.push(() => { wrap.hidden = hiddenWhen(params); });
    }

    // Lid-open preview slider (view only, not a print parameter).
    if (group.title === 'Sliding lid') {
      const wrap = document.createElement('div');
      wrap.className = 'ctl';
      wrap.innerHTML = `<label><span>Preview: slide open</span><span class="unit"></span></label>`;
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '80';
      range.value = '0';
      range.addEventListener('input', () => preview.setOpen(Number(range.value) / 100));
      wrap.appendChild(range);
      const spacer = document.createElement('span');
      wrap.appendChild(spacer);
      section.appendChild(wrap);
    }
    root.appendChild(section);
  }
}

function makeSelect(
  key: EnumKey,
  label: string,
  options: Array<{ value: string; label: string }>,
  onChange: () => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'ctl select';
  const lab = document.createElement('label');
  lab.innerHTML = `<span>${label}</span>`;
  const select = document.createElement('select');
  for (const opt of options) {
    const o = document.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    select.appendChild(o);
  }
  select.value = params[key];
  select.addEventListener('change', () => {
    // Each option list is typed against its own parameter, so the value is
    // always one that parameter accepts — but the key is only known at run
    // time, which is what the assign is working around.
    Object.assign(params, { [key]: select.value });
    onChange();
  });
  syncers.push(() => {
    select.value = params[key];
  });
  wrap.append(lab, select);
  return wrap;
}

function makeToggle(label: string, initial: boolean, onChange: (v: boolean) => void): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'ctl toggle';
  const lab = document.createElement('label');
  lab.innerHTML = `<span>${label}</span>`;
  const sw = document.createElement('span');
  sw.className = 'switch';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = initial;
  const track = document.createElement('span');
  track.className = 'track';
  input.addEventListener('change', () => onChange(input.checked));
  sw.append(input, track);
  wrap.append(lab, sw);
  return wrap;
}

let preview: Preview;
let last: BuildResult | null = null;

function rebuild(): void {
  const t0 = performance.now();
  save(params);
  syncVisibility();
  last = build(params);
  const d = last.derived;
  preview.update(
    last.box,
    last.lid,
    { w: params.width, d: params.depth, h: params.height },
    d.grooveZ,
    d.lidL * 0.95,
  );
  $('#info').textContent =
    `Each slot: ${d.slotW.toFixed(1)} × ${d.slotD.toFixed(1)} × ${d.slotH.toFixed(1)} mm` +
    (d.lidOn
      ? ` · lid ${d.lidW.toFixed(1)} × ${d.lidL.toFixed(1)} mm, sitting ` +
        `${params.lidRecess.toFixed(2)} mm below the top` +
        ` · gap ${d.lidGapEff.toFixed(2)} mm, so the lid lifts ` +
        `${d.lidLift.toFixed(2)} mm · rim ${d.rimT.toFixed(2)} mm thick`
      : '');
  for (const [key, el] of noteEls) {
    const text = d.notes[key];
    el.textContent = text ?? '';
    el.hidden = !text;
    // A capped value reads as a correction, not a remark.
    el.classList.toggle('note-capped', !!text && text.includes(', not '));
  }
  const warnBox = $('#warnings');
  warnBox.innerHTML = '';
  for (const w of d.warnings) {
    const p = document.createElement('p');
    p.textContent = w;
    warnBox.appendChild(p);
  }
  ($('#dl-lid') as HTMLButtonElement).disabled = !d.lidOn;
  console.debug(`rebuild in ${(performance.now() - t0).toFixed(0)} ms`);
}

let timer: number | undefined;
function rebuildSoon(): void {
  clearTimeout(timer);
  timer = window.setTimeout(rebuild, 120);
}

function stem(): string {
  return `organizer-${params.width}x${params.depth}x${params.height}-${params.cols}x${params.rows}`;
}

const stage = (msg: string) => {
  const el = $('#loading');
  if (!el.classList.contains('done')) el.textContent = msg;
};

async function start(): Promise<void> {
  stage('Shaping the wood… (loading geometry engine)');
  await initManifold();
  stage('Shaping the wood… (starting preview)');
  preview = new Preview($('#viewport'));
  buildControls(rebuildSoon);
  rebuild();
  $('#loading').classList.add('done');

  $('#dl-box').addEventListener('click', () => {
    if (last) download(toBinarySTL(last.box, 'box'), `${stem()}.stl`);
  });
  $('#dl-lid').addEventListener('click', () => {
    if (last?.lid) download(toBinarySTL(last.lid, 'lid'), `${stem()}-lid.stl`);
  });
  // Pasting a different design link into an already-open tab only changes
  // the hash, which does not reload the page — apply it in place instead.
  window.addEventListener('hashchange', () => {
    const incoming = fromQuery(location.hash.replace(/^#/, ''));
    if (toQuery(incoming) === toQuery(params)) return;
    Object.assign(params, incoming);
    syncControls();
    rebuild();
  });

  $('#reset').addEventListener('click', () => {
    try {
      localStorage.removeItem('boxed:params');
    } catch {
      // Nothing to clear.
    }
    // Reload without the hash: the controls rebuild from the defaults.
    location.replace(location.pathname + location.search);
  });

  // Debug/testing handle.
  (window as unknown as Record<string, unknown>).__boxed = {
    params,
    build,
    preview,
    defaults: DEFAULTS,
    derive: () => derive(params),
    stl: () => last && toBinarySTL(last.box, 'box').size,
    stats: () => last && {
      boxTris: last.box.indices.length / 3,
      lidTris: last.lid ? last.lid.indices.length / 3 : 0,
    },
  };
}

start().catch((err) => {
  $('#loading').textContent = `Failed to start: ${err}`;
  console.error(err);
});
