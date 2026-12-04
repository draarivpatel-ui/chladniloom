// ChladniLoom studio application: canvas renderer, control wiring,
// telemetry, fabrication exports, and the optional eigenmode resonator.

import {
  PLATE_MATERIALS, chladniZ, circularChladniZ, resonanceHz, circularResonanceHz,
  SandSimulator, marchingSquares, nodalCoverage, squareSymmetryOrder,
} from './chladni-physics.js';
import {
  lissajousPolyline, harmonographPolyline, superformulaPolyline,
  superformulaRadius, superformulaHeightFn, lissajousPeriod,
} from './harmonic-modes.js';
import { buildSvg, buildReliefTriangles, encodeBinaryStl, filamentGrams, artworkProvenanceParams } from './exporters.js';
import { analyzeMesh } from './mesh-analysis.js';
import { eigenmodeFrequencies, PlateResonator } from './audio-synth.js';

const $ = (id) => document.getElementById(id);
const canvas = $('stage');
const ctx = canvas.getContext('2d');

const state = {
  mode: 'square',
  material: 'spruce',
  m: 3, n: 5, a: 1, b: 1,
  circN: 2, circS: 1, circPhase: 0,
  p: 3, q: 2, phase: Math.PI / 2, decay: 0.012,
  sf: { m: 5, a: 1, b: 1, n1: 2, n2: 7, n3: 7 },
  excitation: 0.0025,
  grains: 8000,
  showHeat: true, showContour: true, showSand: true,
  paused: false,
  dirtyField: true,
  dirtyContours: true,
  dirtyMesh: true,
};

const PRESETS = [
  { name: 'Stradivari Spruce (3,5)', apply: () => setMode('square', { m: 3, n: 5, a: 1, b: 1, material: 'spruce' }) },
  { name: 'Brass Hex-Node (4,7)', apply: () => setMode('square', { m: 4, n: 7, a: 1, b: 1, material: 'brass' }) },
  { name: 'Cathedral Rose (5,8)', apply: () => setMode('square', { m: 5, n: 8, a: 1, b: 1, material: 'glass' }) },
  { name: 'Aluminum Floret (2,3)', apply: () => setMode('square', { m: 2, n: 3, a: 1, b: 1, material: 'aluminum' }) },
  { name: 'Circular Diatom (6,2)', apply: () => setMode('circular', { circN: 6, circS: 2, material: 'glass' }) },
  { name: 'Pendulum 3:2 Minor Fifth', apply: () => setMode('harmonograph', { p: 3, q: 2, phase: Math.PI / 2 }) },
  // At phase pi/2 a 4:3 figure collapses onto a Chebyshev arc; pi/4 shows the full knot.
  { name: 'Lissajous 4:3 Perfect Fourth', apply: () => setMode('lissajous', { p: 4, q: 3, phase: Math.PI / 4 }) },
  { name: 'Gielis Star Orchid', apply: () => setMode('superformula', { sf: { m: 5, a: 1, b: 1, n1: 2, n2: 7, n3: 7 } }) },
];

const isPlateMode = () => state.mode === 'square' || state.mode === 'circular';

// Plate finish per material: the resting surface and the sheen at antinodes.
// Kept dark on purpose so the ivory sand is always the brightest thing on the plate.
const PLATE_FINISH = {
  brass: { base: [24, 18, 8], sheen: [124, 94, 30] },     // saturated polished gold
  aluminum: { base: [17, 19, 23], sheen: [94, 103, 114] }, // cool anodized grey
  spruce: { base: [22, 19, 16], sheen: [106, 92, 72] },    // pale blond tonewood
  glass: { base: [11, 18, 20], sheen: [42, 80, 82] },
};
const GALLERY_GROUND = '#0f1013';
const finish = () => PLATE_FINISH[state.material] || PLATE_FINISH.spruce;
const rgb = ([r, g, b]) => `rgb(${r},${g},${b})`;
const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Scalar displacement field for the active mode on the unit square.
function fieldFn() {
  if (state.mode === 'circular') {
    const { circN, circS, circPhase } = state;
    return (u, v) => {
      const r = 2 * Math.hypot(u - 0.5, v - 0.5);
      if (r > 1) return 0; // outside the plate there is no vibration
      return circularChladniZ(r, Math.atan2(v - 0.5, u - 0.5), { n: circN, s: circS, phase: circPhase });
    };
  }
  const { m, n, a, b } = state;
  return (x, y) => chladniZ(x, y, { m, n, a, b });
}

// Polylines for vector display and SVG export.
function artworkPolylines() {
  switch (state.mode) {
    case 'circular': {
      const { polylines } = marchingSquares(fieldFn(), { nx: 220, level: 0 });
      // The free rim is itself nodal: add the plate outline as a clean circle.
      const rim = [];
      for (let i = 0; i < 128; i++) {
        const t = (i / 128) * Math.PI * 2;
        rim.push([0.5 + 0.5 * Math.cos(t), 0.5 + 0.5 * Math.sin(t)]);
      }
      polylines.push({ points: rim, closed: true });
      return polylines;
    }
    case 'lissajous':
      return lissajousPolyline({ p: state.p, q: state.q, phase: state.phase });
    case 'harmonograph':
      return harmonographPolyline({ p: state.p, q: state.q, phase: state.phase, d1: state.decay, d2: state.decay, d3: state.decay, d4: state.decay, samplesPerTurn: 180 });
    case 'superformula':
      return superformulaPolyline(state.sf);
    default:
      return marchingSquares(fieldFn(), { nx: 220, level: 0 }).polylines;
  }
}

// Relief height field in [0,1] for the STL medallion.
function reliefHeightFn() {
  switch (state.mode) {
    case 'superformula':
      return superformulaHeightFn(state.sf);
    case 'lissajous':
    case 'harmonograph': {
      const pts = artworkPolylines().flatMap((l) => l.points);
      const s2 = 2 * 0.02 * 0.02;
      return (u, v) => {
        let d2 = Infinity;
        for (const [x, y] of pts) {
          const dd = (u - x) * (u - x) + (v - y) * (v - y);
          if (dd < d2) d2 = dd;
        }
        return Math.exp(-d2 / s2);
      };
    }
    default: {
      const f = fieldFn();
      const thr = 0.3;
      return (u, v) => {
        const z = Math.abs(f(u, v));
        return z >= thr ? 0 : 1 - z / thr;
      };
    }
  }
}

// ---------- Rendering ----------

const heat = document.createElement('canvas');
const hctx = heat.getContext('2d');
const HEAT_RES = 300;

function renderHeatmap() {
  heat.width = HEAT_RES; heat.height = HEAT_RES;
  const img = hctx.createImageData(HEAT_RES, HEAT_RES);
  const f = fieldFn();
  const vals = new Float64Array(HEAT_RES * HEAT_RES);
  let max = 0;
  for (let j = 0; j < HEAT_RES; j++) {
    for (let i = 0; i < HEAT_RES; i++) {
      const v = Math.abs(f(i / (HEAT_RES - 1), j / (HEAT_RES - 1)));
      vals[j * HEAT_RES + i] = v;
      if (v > max) max = v;
    }
  }
  max = max || 1;
  const d = img.data;
  const { base, sheen } = finish();
  for (let k = 0; k < vals.length; k++) {
    const t = Math.pow(vals[k] / max, 0.75); // anodized sheen rising toward the antinodes
    d[k * 4] = base[0] + (sheen[0] - base[0]) * t;
    d[k * 4 + 1] = base[1] + (sheen[1] - base[1]) * t;
    d[k * 4 + 2] = base[2] + (sheen[2] - base[2]) * t;
    d[k * 4 + 3] = 255;
  }
  hctx.putImageData(img, 0, 0);
}

let contours = [];
function recomputeContours() {
  if (!isPlateMode()) {
    contours = artworkPolylines();
    return;
  }
  contours = marchingSquares(fieldFn(), { nx: 240, level: 0 }).polylines;
}

let sand = null;
function resetSand() {
  if (!isPlateMode()) { sand = null; return; }
  sand = new SandSimulator({
    count: state.grains, seed: 7, fieldFn: fieldFn(), excitation: state.excitation,
  });
  if (state.mode === 'circular') {
    for (let i = 0; i < sand.count; i++) {
      let tries = 0;
      while (2 * Math.hypot(sand.x[i] - 0.5, sand.y[i] - 0.5) > 1 && tries++ < 60) {
        sand.x[i] = sand.rng(); sand.y[i] = sand.rng();
      }
    }
  }
}

function confineSandToDisk() {
  for (let i = 0; i < sand.count; i++) {
    const dx = sand.x[i] - 0.5, dy = sand.y[i] - 0.5;
    const r = 2 * Math.hypot(dx, dy);
    if (r > 1) {
      const k = 0.998 / r;
      sand.x[i] = 0.5 + dx * k; sand.y[i] = 0.5 + dy * k;
      sand.vx[i] = 0; sand.vy[i] = 0;
    }
  }
}

// Parametric trace animation for non-plate modes.
const trace = { pts: [], head: 0, hold: 0 };
function resetTrace() {
  trace.pts = artworkPolylines().flatMap((l) => [...l.points, l.closed ? l.points[0] : null].filter(Boolean));
  trace.head = reduceMotion ? trace.pts.length : 0;
  trace.hold = 0;
}

// A single warm spotlight from the upper left, cached per canvas size.
const light = { w: 0, grad: null };
function spotlight(W, H) {
  if (light.w !== W || !light.grad) {
    const g = ctx.createRadialGradient(W * 0.38, H * 0.3, W * 0.04, W * 0.5, H * 0.5, W * 0.78);
    g.addColorStop(0, 'rgba(255,240,214,0.10)');
    g.addColorStop(0.45, 'rgba(255,240,214,0.02)');
    g.addColorStop(1, 'rgba(0,0,0,0.42)');
    light.w = W;
    light.grad = g;
  }
  ctx.fillStyle = light.grad;
  ctx.fillRect(0, 0, W, H);
}

function drawFrame() {
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = isPlateMode() ? rgb(finish().base) : GALLERY_GROUND;
  ctx.fillRect(0, 0, W, H);

  if (isPlateMode()) {
    if (state.dirtyField) { renderHeatmap(); state.dirtyField = false; }
    if (state.dirtyContours) { recomputeContours(); state.dirtyContours = false; }
    if (state.showHeat) ctx.drawImage(heat, 0, 0, W, H);
    if (state.mode === 'circular') {
      // Everything outside the disk is the gallery wall, not plate.
      ctx.fillStyle = GALLERY_GROUND;
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      ctx.arc(W / 2, H / 2, W / 2 - 1, 0, Math.PI * 2, true);
      ctx.fill();
    }
    spotlight(W, H);
    if (state.showContour) {
      ctx.save();
      if (state.mode === 'circular') {
        // Keep the nodal hairlines on the plate; the rim is drawn separately.
        ctx.beginPath();
        ctx.arc(W / 2, H / 2, W / 2 - 3, 0, Math.PI * 2);
        ctx.clip();
      }
      ctx.strokeStyle = 'rgba(232,213,181,0.42)';
      ctx.lineWidth = Math.max(1, W / 900);
      ctx.beginPath();
      for (const { points, closed } of contours) {
        ctx.moveTo(points[0][0] * W, points[0][1] * H);
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0] * W, points[i][1] * H);
        if (closed) ctx.closePath();
      }
      ctx.stroke();
      ctx.restore();
    }
    if (state.mode === 'circular') {
      ctx.strokeStyle = 'rgba(212,180,131,0.55)';
      ctx.lineWidth = Math.max(1.5, W / 600);
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, W / 2 - 1, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (sand && state.showSand) {
      // Quartz sand in two tones: bright ivory grains and warmer gold grains.
      const s = Math.max(1.2, W / 700);
      ctx.fillStyle = 'rgba(248,239,220,0.94)';
      for (let i = 0; i < sand.count; i += 2) ctx.fillRect(sand.x[i] * W, sand.y[i] * H, s, s);
      ctx.fillStyle = 'rgba(232,204,152,0.86)';
      for (let i = 1; i < sand.count; i += 2) ctx.fillRect(sand.x[i] * W, sand.y[i] * H, s, s);
    }
  } else {
    // Parametric modes: dark ground plus an advancing brass trace.
    if (state.dirtyContours || trace.pts.length === 0) { resetTrace(); state.dirtyContours = false; }
    spotlight(W, H);
    ctx.strokeStyle = 'rgba(212,180,131,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(trace.pts[0][0] * W, trace.pts[0][1] * H);
    for (const [x, y] of trace.pts.slice(1)) ctx.lineTo(x * W, y * H);
    ctx.stroke();
    const head = Math.min(trace.head, trace.pts.length);
    if (head > 1) {
      ctx.strokeStyle = '#d4b483';
      ctx.lineWidth = Math.max(1.4, W / 640);
      ctx.shadowColor = 'rgba(212,180,131,0.55)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(trace.pts[0][0] * W, trace.pts[0][1] * H);
      for (let i = 1; i < head; i++) ctx.lineTo(trace.pts[i][0] * W, trace.pts[i][1] * H);
      ctx.stroke();
      ctx.shadowBlur = 0;
      const [hx, hy] = trace.pts[head - 1];
      ctx.fillStyle = '#f4ead6';
      ctx.beginPath();
      ctx.arc(hx * W, hy * H, Math.max(2.5, W / 300), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

let lastPausedPaint = 0;
function tick(now = 0) {
  if (!state.paused) {
    if (isPlateMode() && sand) {
      sand.step(1);
      if (state.mode === 'circular') confineSandToDisk();
    } else if (!isPlateMode() && trace.pts.length) {
      if (trace.head < trace.pts.length) {
        trace.head += Math.max(2, Math.round(trace.pts.length / 140));
      } else if (!reduceMotion && ++trace.hold > 100) {
        resetTrace();
      }
    }
  }
  const pausedPlate = state.paused && isPlateMode();
  if (!pausedPlate || now - lastPausedPaint >= 100) {
    drawFrame();
    if (pausedPlate) lastPausedPaint = now;
  }
  requestAnimationFrame(tick);
}

// ---------- Telemetry ----------

const STL_GRID = 48;
const meshCache = { key: '', stats: null };

function stateKey() {
  return JSON.stringify([state.mode, state.material, state.m, state.n, state.a, state.b,
    state.circN, state.circS, state.circPhase, state.p, state.q, state.phase, state.decay, state.sf]);
}

function refreshTelemetry() {
  const key = stateKey();
  if (key === meshCache.key && meshCache.stats) return;
  meshCache.key = key;

  let coverage = '-', symmetry = '-', hz = '-', eigen = '-', material = '-';
  if (isPlateMode()) material = PLATE_MATERIALS[state.material].label;
  if (state.mode === 'square') eigen = `(m, n) = (${state.m}, ${state.n})`;
  else if (state.mode === 'circular') eigen = `(n, s) = (${state.circN}, ${state.circS})`;
  else if (state.mode === 'superformula') eigen = `m = ${state.sf.m}`;
  else eigen = `p:q = ${state.p}:${state.q}`;
  if (state.mode === 'square' || state.mode === 'circular') {
    const inside = state.mode === 'circular'
      ? (x, y) => 2 * Math.hypot(x - 0.5, y - 0.5) <= 1
      : null;
    coverage = `${(nodalCoverage(fieldFn(), 90, 0.08, inside) * 100).toFixed(1)}%`;
  }
  if (state.mode === 'square') {
    symmetry = `${squareSymmetryOrder(state)}-mirror`;
    hz = `${resonanceHz(PLATE_MATERIALS[state.material], state.m, state.n).toFixed(1)} Hz`;
  } else if (state.mode === 'circular') {
    symmetry = `${state.circN}-fold`;
    hz = `${circularResonanceHz(PLATE_MATERIALS[state.material], state.circN, state.circS).toFixed(1)} Hz`;
  } else if (state.mode === 'lissajous' || state.mode === 'harmonograph') {
    const { lobes, verticals } = lissajousPeriod(state);
    symmetry = `${lobes}:${verticals}`;
    const spec = eigenmodeFrequencies({ mode: state.mode, p: state.p, q: state.q });
    hz = `${spec.partials.slice(0, 2).map((pt) => pt.freq.toFixed(0)).join(' / ')} Hz`;
  } else {
    symmetry = `${state.sf.m}-fold`;
    // The Gielis mode plays a fixed-base partial set; show the tone it sounds.
    hz = `${eigenmodeFrequencies({ mode: 'superformula', sfM: state.sf.m }).fundamental.toFixed(0)} Hz`;
  }

  const { triangles } = buildReliefTriangles({ heightFn: reliefHeightFn(), grid: STL_GRID });
  const stats = analyzeMesh(triangles);
  meshCache.stats = stats;

  $('tele-mode').textContent = eigen;
  $('tele-material').textContent = material;
  $('tele-coverage').textContent = coverage;
  $('tele-symmetry').textContent = symmetry;
  $('tele-hz').textContent = hz;
  $('tele-tris').textContent = stats.triangles.toLocaleString();
  $('tele-filament').textContent = `${filamentGrams(stats.signedVolume).toFixed(1)} g PLA`;
}

let teleTimer = 0;
function queueTelemetry() {
  clearTimeout(teleTimer);
  teleTimer = setTimeout(refreshTelemetry, 220);
}

// ---------- State plumbing ----------

function markDirty(all = false) {
  state.dirtyContours = true;
  if (all) {
    state.dirtyField = true;
    if (sand) sand.setFieldFn(fieldFn());
  }
  state.dirtyMesh = true;
  queueTelemetry();
}

function setMode(mode, patch = {}) {
  Object.assign(state, patch);
  if (patch.sf) state.sf = { ...patch.sf };
  state.mode = mode;
  syncControls();
  markDirty(true);
  resetSand();
  resetTrace();
  updateModeUI();
}

function syncSurface() {
  document.body.dataset.mode = state.mode;
  document.body.dataset.material = state.material;
}

function setActivePreset(index) {
  const wrap = $('presets');
  [...wrap.children].forEach((x, i) => x.classList.toggle('is-active', i === index));
}

function updateModeUI() {
  syncSurface();
  const labels = { square: 'Square plate', circular: 'Circular plate', harmonograph: 'Damped pendulum', lissajous: 'Lissajous', superformula: 'Gielis superformula' };
  $('overlay-mode').textContent = labels[state.mode];
  for (const b of document.querySelectorAll('.mode-btn')) {
    const active = b.dataset.mode === state.mode;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  $('grp-plate').classList.toggle('is-hidden', !isPlateMode());
  $('grp-circular').classList.toggle('is-hidden', state.mode !== 'circular');
  $('grp-ratio').classList.toggle('is-hidden', state.mode !== 'lissajous' && state.mode !== 'harmonograph');
  $('row-decay').classList.toggle('is-hidden', state.mode !== 'harmonograph');
  $('grp-gielis').classList.toggle('is-hidden', state.mode !== 'superformula');
}

function syncControls() {
  $('rng-m').value = state.m; $('out-m').textContent = state.m;
  $('rng-n').value = state.n; $('out-n').textContent = state.n;
  $('rng-a').value = state.a; $('out-a').textContent = state.a.toFixed(2);
  $('rng-b').value = state.b; $('out-b').textContent = state.b.toFixed(2);
  $('rng-exc').value = state.excitation; $('out-exc').textContent = state.excitation;
  $('rng-grains').value = state.grains; $('out-grains').textContent = state.grains;
  $('rng-circn').value = state.circN; $('out-circn').textContent = state.circN;
  $('rng-circs').value = state.circS; $('out-circs').textContent = state.circS;
  $('rng-circphase').value = state.circPhase; $('out-circphase').textContent = state.circPhase.toFixed(2);
  $('rng-p').value = state.p; $('out-p').textContent = state.p;
  $('rng-q').value = state.q; $('out-q').textContent = state.q;
  $('rng-phase').value = state.phase; $('out-phase').textContent = state.phase.toFixed(2);
  $('rng-decay').value = state.decay; $('out-decay').textContent = state.decay;
  $('rng-sfm').value = state.sf.m; $('out-sfm').textContent = state.sf.m;
  $('rng-sfn1').value = state.sf.n1; $('out-sfn1').textContent = state.sf.n1.toFixed(1);
  $('rng-sfn2').value = state.sf.n2; $('out-sfn2').textContent = state.sf.n2.toFixed(1);
  $('sel-material').value = state.material;
  for (const r of document.querySelectorAll('input[type="range"]')) paintRange(r);
}

// Brass fill up to the thumb on the precision sliders.
function paintRange(el) {
  const min = parseFloat(el.min), max = parseFloat(el.max), v = parseFloat(el.value);
  const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
  el.style.setProperty('--fill', `${pct.toFixed(2)}%`);
}

function buildControls() {
  const sel = $('sel-material');
  for (const k of Object.keys(PLATE_MATERIALS)) {
    const o = document.createElement('option');
    o.value = k; o.textContent = PLATE_MATERIALS[k].label;
    sel.appendChild(o);
  }
  sel.addEventListener('change', () => {
    state.material = sel.value;
    syncSurface();
    setActivePreset(-1);
    markDirty(true);
  });

  const bind = (id, out, fn, fmt = (v) => v) => {
    const el = $(id);
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      $(out).textContent = fmt(v);
      paintRange(el);
      setActivePreset(-1);
      fn(v);
    });
  };

  bind('rng-m', 'out-m', (v) => { state.m = v; markDirty(true); });
  bind('rng-n', 'out-n', (v) => { state.n = v; markDirty(true); });
  bind('rng-a', 'out-a', (v) => { state.a = v; markDirty(true); }, (v) => v.toFixed(2));
  bind('rng-b', 'out-b', (v) => { state.b = v; markDirty(true); }, (v) => v.toFixed(2));
  bind('rng-exc', 'out-exc', (v) => { state.excitation = v; if (sand) sand.excitation = v; });
  bind('rng-grains', 'out-grains', (v) => { state.grains = v; resetSand(); });
  bind('rng-circn', 'out-circn', (v) => { state.circN = v; markDirty(true); resetSand(); });
  bind('rng-circs', 'out-circs', (v) => { state.circS = v; markDirty(true); resetSand(); });
  bind('rng-circphase', 'out-circphase', (v) => { state.circPhase = v; markDirty(true); }, (v) => v.toFixed(2));
  bind('rng-p', 'out-p', (v) => { state.p = v; markDirty(true); });
  bind('rng-q', 'out-q', (v) => { state.q = v; markDirty(true); });
  bind('rng-phase', 'out-phase', (v) => { state.phase = v; markDirty(true); }, (v) => v.toFixed(2));
  bind('rng-decay', 'out-decay', (v) => { state.decay = v; markDirty(true); });
  bind('rng-sfm', 'out-sfm', (v) => { state.sf.m = v; markDirty(true); });
  bind('rng-sfn1', 'out-sfn1', (v) => { state.sf.n1 = v; markDirty(true); }, (v) => v.toFixed(1));
  bind('rng-sfn2', 'out-sfn2', (v) => { state.sf.n2 = v; state.sf.n3 = v; markDirty(true); }, (v) => v.toFixed(1));

  $('chk-heat').addEventListener('change', (e) => { state.showHeat = e.target.checked; });
  $('chk-contour').addEventListener('change', (e) => { state.showContour = e.target.checked; });
  $('chk-sand').addEventListener('change', (e) => { state.showSand = e.target.checked; });

  for (const b of document.querySelectorAll('.mode-btn')) {
    b.addEventListener('click', () => { setActivePreset(-1); setMode(b.dataset.mode); });
  }

  const wrap = $('presets');
  PRESETS.forEach((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'preset-btn';
    b.title = `${p.name} (key ${i + 1})`;
    const key = document.createElement('span');
    key.className = 'preset-key';
    key.textContent = String(i + 1);
    const name = document.createElement('span');
    name.className = 'preset-name';
    name.textContent = p.name;
    b.append(key, name);
    b.addEventListener('click', () => {
      p.apply();
      setActivePreset(i);
    });
    wrap.appendChild(b);
  });

  $('btn-scatter').addEventListener('click', () => { if (sand) sand.scatter(Math.floor(Math.random() * 1e9)); });
  $('btn-pause').addEventListener('click', togglePause);
  $('btn-svg').addEventListener('click', exportSvg);
  $('btn-stl').addEventListener('click', exportStl);
  $('btn-tone').addEventListener('click', playTone);
  $('btn-judge').addEventListener('click', runJudgeDemo);

  canvas.addEventListener('keydown', (e) => {
    const k = e.key;
    const handled = (k >= '1' && k <= '8') || ['s', 'S', 't', 'T', 'a', 'A', 'r', 'R', ' ', 'h', 'H', 'c', 'C'].includes(k);
    if (!handled) return;
    e.preventDefault();
    if (k >= '1' && k <= '8') { PRESETS[+k - 1].apply(); setActivePreset(+k - 1); }
    else if (k === 's' || k === 'S') exportSvg();
    else if (k === 't' || k === 'T') exportStl();
    else if (k === 'a' || k === 'A') playTone();
    else if (k === 'r' || k === 'R') { if (sand) sand.scatter(Math.floor(Math.random() * 1e9)); }
    else if (k === ' ') togglePause();
    else if (k === 'h' || k === 'H') { state.showHeat = !state.showHeat; $('chk-heat').checked = state.showHeat; }
    else if (k === 'c' || k === 'C') { state.showContour = !state.showContour; $('chk-contour').checked = state.showContour; }
  });
}

function togglePause() {
  state.paused = !state.paused;
  $('btn-pause').textContent = state.paused ? 'Resume' : 'Pause';
  $('overlay-status').textContent = state.paused ? 'paused' : 'running';
}

// ---------- Judge demo ----------

const JUDGE_SCENARIO = {
  m: 4, n: 7, a: 1, b: 1,
  material: 'brass', grains: 8000, seed: 7,
  excitation: 0.0025, seconds: 30, fps: 60,
};

function judgeField(x, y) {
  return chladniZ(x, y, JUDGE_SCENARIO);
}

function runJudgeDemo() {
  const steps = JUDGE_SCENARIO.seconds * JUDGE_SCENARIO.fps;
  const sim = new SandSimulator({
    count: JUDGE_SCENARIO.grains,
    seed: JUDGE_SCENARIO.seed,
    fieldFn: judgeField,
    excitation: JUDGE_SCENARIO.excitation,
  });
  const startMean = sim.meanAbsZ();
  sim.step(steps);
  const endMean = sim.meanAbsZ();
  let bounded = true;
  for (let i = 0; i < sim.count; i++) {
    if (sim.x[i] < 0 || sim.x[i] > 1 || sim.y[i] < 0 || sim.y[i] > 1) {
      bounded = false;
      break;
    }
  }
  const reduction = Math.max(0, (1 - endMean / startMean) * 100);
  const hz = resonanceHz(PLATE_MATERIALS[JUDGE_SCENARIO.material], JUDGE_SCENARIO.m, JUDGE_SCENARIO.n);
  const coverage = nodalCoverage(judgeField, 90, 0.08) * 100;
  const passed = bounded && endMean < startMean * 0.2 && sim.steps === steps;

  $('judge-grains').textContent = sim.count.toLocaleString();
  $('judge-steps').textContent = sim.steps.toLocaleString();
  $('judge-start').textContent = startMean.toFixed(4);
  $('judge-end').textContent = endMean.toFixed(4);
  $('judge-verdict').textContent = passed ? 'PASS' : 'CHECK';
  $('judge-verdict').classList.toggle('judge-pass', passed);
  $('judge-verdict').classList.toggle('judge-fail', !passed);
  $('judge-summary').textContent = `Measured ${sim.count.toLocaleString()} deterministic grains through ${sim.steps.toLocaleString()} real simulation steps: mean |Z| fell by ${reduction.toFixed(1)}% on the brass (${JUDGE_SCENARIO.m},${JUDGE_SCENARIO.n}) eigenmode, with ${coverage.toFixed(1)}% nodal coverage and a calculated ${hz.toFixed(1)} Hz resonance.`;

  setMode('square', {
    m: JUDGE_SCENARIO.m,
    n: JUDGE_SCENARIO.n,
    a: JUDGE_SCENARIO.a,
    b: JUDGE_SCENARIO.b,
    material: JUDGE_SCENARIO.material,
    excitation: JUDGE_SCENARIO.excitation,
    grains: JUDGE_SCENARIO.grains,
  });
  setActivePreset(1);
  if (state.paused) togglePause();
}

// ---------- Exports ----------

function download(name, mime, payload) {
  const blob = payload instanceof Blob ? payload : new Blob([payload], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function exportSlug() {
  if (state.mode === 'square') return `square-m${state.m}-n${state.n}`;
  if (state.mode === 'circular') return `circular-n${state.circN}-s${state.circS}`;
  if (state.mode === 'superformula') return `gielis-m${state.sf.m}`;
  return `${state.mode}-p${state.p}-q${state.q}`;
}

function exportSvg() {
  const params = artworkProvenanceParams(state);
  const svg = buildSvg({
    polylines: artworkPolylines(),
    sizeMm: 100,
    params: { generator: 'ChladniLoom 1.0', params },
    title: `ChladniLoom ${state.mode} plate`,
  });
  download(`chladniloom-${exportSlug()}.svg`, 'image/svg+xml', svg);
}

function exportStl() {
  const { triangles } = buildReliefTriangles({
    heightFn: reliefHeightFn(), grid: STL_GRID, sizeMm: 60, baseMm: 2, reliefMm: 4,
  });
  const buf = encodeBinaryStl(triangles, { name: `${state.mode} medallion` });
  download(`chladniloom-${state.mode}-medallion.stl`, 'model/stl', new Blob([buf], { type: 'model/stl' }));
}

// ---------- Audio ----------

const resonator = new PlateResonator();
function playTone() {
  const spec = eigenmodeFrequencies({
    mode: state.mode,
    material: PLATE_MATERIALS[state.material],
    m: state.m, n: state.n, s: state.circS, circN: state.circN,
    p: state.p, q: state.q, sfM: state.sf.m,
  });
  resonator.play(spec, { seconds: 4 });
  $('overlay-status').textContent = `tone ${spec.fundamental.toFixed(0)} Hz`;
  setTimeout(() => { if (!state.paused) $('overlay-status').textContent = 'running'; }, 4200);
}

// ---------- Boot ----------

function resize() {
  const size = Math.min(1600, Math.round(canvas.clientWidth * (window.devicePixelRatio || 1)));
  if (size > 0 && canvas.width !== size) {
    canvas.width = size;
    canvas.height = size;
  }
}

window.addEventListener('resize', resize);

buildControls();
syncControls();
updateModeUI();
setActivePreset(0); // the default state is preset 1
resetSand();
resize();
markDirty(true);
requestAnimationFrame(tick);
