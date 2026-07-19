import { DEFAULTS, derive, type Params, type PatternKind } from './params';
import { initManifold, build, type BuildResult } from './geometry';
import { Preview } from './preview';
import { toBinarySTL, download } from './stl';
import { LIMITS, clamp, loadInitial, save, fromQuery, toQuery, type NumKey } from './state';

interface Ctl {
  key: NumKey;
  label: string;
}

interface Group {
  title: string;
  ctls: Ctl[];
}

const GROUPS: Group[] = [
  {
    title: 'Size',
    ctls: [
      { key: 'width', label: 'Width' },
      { key: 'depth', label: 'Depth' },
      { key: 'height', label: 'Height' },
    ],
  },
  {
    title: 'Slots',
    ctls: [
      { key: 'cols', label: 'Columns' },
      { key: 'rows', label: 'Rows' },
    ],
  },
  {
    title: 'Shell',
    ctls: [
      { key: 'wall', label: 'Wall' },
      { key: 'floor', label: 'Floor' },
      { key: 'divider', label: 'Divider' },
      { key: 'cornerR', label: 'Corner radius' },
    ],
  },
  {
    title: 'Pattern',
    ctls: [
      { key: 'patternPitch', label: 'Pitch (repeat every)' },
      { key: 'patternDepth', label: 'Depth' },
      { key: 'patternMarginBottom', label: 'Bottom margin' },
      { key: 'patternMarginTop', label: 'Top margin' },
    ],
  },
  {
    title: 'Sliding lid',
    ctls: [
      { key: 'lidT', label: 'Lid thickness' },
      { key: 'clearance', label: 'Side clearance (per side)' },
      { key: 'lidRecess', label: 'Lid recess (lid position)' },
      { key: 'lidGap', label: 'Lid gap (rim to lid)' },
    ],
  },
];

const PATTERNS: Array<{ value: PatternKind; label: string }> = [
  { value: 'flutes', label: 'Flutes — vertical scallops' },
  { value: 'slats', label: 'Slats — vertical grooves' },
  { value: 'bands', label: 'Bands — horizontal grooves' },
  { value: 'none', label: 'None — plain walls' },
];

const params: Params = loadInitial();
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

/** Per-control note elements, filled from `derived.notes` on every rebuild. */
const noteEls = new Map<NumKey, HTMLElement>();

/** One per control: pushes the current `params` value back into the DOM. */
const syncers: Array<() => void> = [];
const syncControls = () => syncers.forEach((fn) => fn());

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

    if (group.title === 'Pattern') {
      const wrap = document.createElement('div');
      wrap.className = 'ctl select';
      const select = document.createElement('select');
      for (const opt of PATTERNS) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        select.appendChild(o);
      }
      select.value = params.pattern;
      select.addEventListener('change', () => {
        params.pattern = select.value as PatternKind;
        onChange();
      });
      syncers.push(() => {
        select.value = params.pattern;
      });
      wrap.appendChild(select);
      section.appendChild(wrap);
    }

    for (const ctl of group.ctls) {
      const wrap = document.createElement('div');
      wrap.className = 'ctl';
      const label = document.createElement('label');
      label.innerHTML = `<span>${ctl.label}</span><span class="unit">mm</span>`;
      if (ctl.key === 'cols' || ctl.key === 'rows') {
        label.innerHTML = `<span>${ctl.label}</span><span class="unit"></span>`;
      }
      const lim = LIMITS[ctl.key];
      const range = document.createElement('input');
      range.type = 'range';
      const num = document.createElement('input');
      num.type = 'number';
      for (const input of [range, num]) {
        input.min = String(lim.min);
        input.max = String(lim.max);
        input.step = String(lim.step);
        input.value = String(params[ctl.key]);
      }
      const apply = (raw: string) => {
        const v = clamp(ctl.key, Number(raw));
        params[ctl.key] = v;
        range.value = num.value = String(v);
        onChange();
      };
      range.addEventListener('input', () => apply(range.value));
      num.addEventListener('change', () => apply(num.value));
      syncers.push(() => {
        range.value = num.value = String(params[ctl.key]);
      });
      // Where a value can resolve to something other than what was asked
      // for, the outcome belongs next to the control that caused it.
      const note = document.createElement('p');
      note.className = 'note';
      note.hidden = true;
      noteEls.set(ctl.key, note);
      wrap.append(label, range, num, note);
      section.appendChild(wrap);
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
