import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lissajousPoint, lissajousPeriod, lissajousPolyline,
  harmonographPoint, harmonographPolyline, harmonographEnvelope,
  superformulaRadius, superformulaSymmetry, superformulaPolyline, superformulaHeightFn,
} from '../src/harmonic-modes.js';
import {
  chladniLawRatio, squarePartials, intervalPartials, superformulaPartials, eigenmodeFrequencies,
} from '../src/audio-synth.js';
import { PLATE_MATERIALS, resonanceHz, circularResonanceHz } from '../src/chladni-physics.js';

// ---------- Lissajous ----------

test('lissajous closes after one full period for integer ratios', () => {
  for (const [p, q] of [[3, 2], [4, 3], [5, 4]]) {
    const a = lissajousPoint(0, { p, q, phase: 0.4 });
    const b = lissajousPoint(2 * Math.PI, { p, q, phase: 0.4 });
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-12, `${p}:${q}`);
  }
});

test('lissajous stays inside the unit square', () => {
  for (let i = 0; i < 500; i++) {
    const [x, y] = lissajousPoint(i * 0.05, { p: 5, q: 7, phase: 1 });
    assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1);
  }
});

test('lissajousPeriod reduces ratios via gcd', () => {
  assert.deepEqual(lissajousPeriod({ p: 6, q: 4 }).lobes, 3);
  assert.deepEqual(lissajousPeriod({ p: 6, q: 4 }).verticals, 2);
  assert.deepEqual(lissajousPeriod({ p: 5, q: 5 }).lobes, 1);
});

test('lissajousPolyline returns a closed single stroke', () => {
  const [line] = lissajousPolyline({ p: 3, q: 2 });
  assert.equal(line.closed, true);
  assert.ok(line.points.length >= 1200);
});

// ---------- harmonograph ----------

test('harmonograph decays toward the center', () => {
  const early = harmonographPoint(2, { p: 3, q: 2 });
  const late = harmonographPoint(250, { p: 3, q: 2 });
  const dEarly = Math.hypot(early[0] - 0.5, early[1] - 0.5);
  const dLate = Math.hypot(late[0] - 0.5, late[1] - 0.5);
  assert.ok(dLate < dEarly * 0.2);
});

test('harmonographEnvelope matches exp(-dt)', () => {
  assert.ok(Math.abs(harmonographEnvelope(10, { d: 0.02 }) - Math.exp(-0.2)) < 1e-12);
});

test('harmonographPolyline produces a long open stroke', () => {
  const [line] = harmonographPolyline({ turns: 10 });
  assert.equal(line.closed, false);
  assert.equal(line.points.length, 601);
});

test('harmonograph with zero damping is bounded like lissajous', () => {
  let max = 0;
  for (let i = 0; i < 400; i++) {
    const [x, y] = harmonographPoint(i * 0.1, { p: 3, q: 2, d1: 0, d2: 0, d3: 0, d4: 0 });
    assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1);
    max = Math.max(max, Math.hypot(x - 0.5, y - 0.5));
  }
  assert.ok(max > 0.1 && max <= 0.64);
});

// ---------- superformula ----------

test('superformula radius is 1 at theta=0 for unit a,b', () => {
  assert.ok(Math.abs(superformulaRadius(0, { m: 5, a: 1, b: 1, n1: 2, n2: 7, n3: 7 }) - 1) < 1e-12);
});

test('superformula is always non-negative', () => {
  for (let i = 0; i < 720; i++) {
    const r = superformulaRadius((i / 720) * 2 * Math.PI, { m: 7, a: 1.4, b: 0.9, n1: 3, n2: 5, n3: 4 });
    assert.ok(r >= 0 && Number.isFinite(r));
  }
});

test('superformula symmetry count returns |m|', () => {
  assert.equal(superformulaSymmetry(5), 5);
  assert.equal(superformulaSymmetry(-6), 6);
});

test('superformula m-fold rotational symmetry holds in the radius', () => {
  const cfg = { m: 6, a: 1, b: 1, n1: 2, n2: 8, n3: 8 };
  const r0 = superformulaRadius(0.3, cfg);
  const r1 = superformulaRadius(0.3 + (2 * Math.PI) / 6, cfg);
  assert.ok(Math.abs(r0 - r1) < 1e-9);
});

test('superformulaPolyline stays within the unit square', () => {
  const [line] = superformulaPolyline({ m: 8, a: 1, b: 1, n1: 1.5, n2: 10, n3: 10 });
  assert.equal(line.closed, true);
  for (const [x, y] of line.points) {
    assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1);
  }
});

test('superformulaHeightFn stays within [0,1]', () => {
  const h = superformulaHeightFn({ m: 5, a: 1, b: 1, n1: 2, n2: 7, n3: 7 });
  let peak = 0;
  for (let i = 0; i < 2000; i++) {
    const v = h(Math.random(), Math.random());
    assert.ok(v >= 0 && v <= 1);
    peak = Math.max(peak, v);
  }
  assert.ok(peak > 0.9, 'heightfield must reach its ridge');
});

// ---------- audio math ----------

test('chladniLawRatio doubles correctly for scaled indices', () => {
  assert.ok(Math.abs(chladniLawRatio(1, 1, 2, 2) - 4) < 1e-12);
});

test('squarePartials starts with the fundamental and sorts upward', () => {
  const ps = squarePartials(3, 5, 4);
  assert.equal(ps[0].ratio, 1);
  for (let i = 1; i < ps.length; i++) assert.ok(ps[i].ratio > 1);
});

test('eigenmodeFrequencies square fundamental matches resonanceHz', () => {
  const spec = eigenmodeFrequencies({ mode: 'square', material: PLATE_MATERIALS.brass, m: 3, n: 5 });
  assert.ok(Math.abs(spec.fundamental - resonanceHz(PLATE_MATERIALS.brass, 3, 5)) < 1e-9);
  assert.ok(spec.partials.length >= 2);
});

test('eigenmodeFrequencies circular uses Bessel ladder', () => {
  const spec = eigenmodeFrequencies({ mode: 'circular', material: PLATE_MATERIALS.glass, circN: 2, s: 1 });
  assert.ok(Math.abs(spec.fundamental - circularResonanceHz(PLATE_MATERIALS.glass, 2, 1)) < 1e-9);
  for (const p of spec.partials.slice(1)) assert.ok(p.ratio > 1);
});

test('intervalPartials 3:2 lands on 330/220 Hz', () => {
  const spec = intervalPartials(3, 2);
  assert.equal(spec.fundamental, 220);
  const freqs = spec.partials.map((p) => p.freq).sort((a, b) => a - b);
  assert.deepEqual(freqs.slice(0, 2), [220, 330]);
});

test('intervalPartials reduces by gcd', () => {
  const spec = intervalPartials(6, 4);
  const freqs = spec.partials.map((p) => p.freq).sort((a, b) => a - b);
  assert.deepEqual(freqs.slice(0, 2), [220, 330]);
});

test('superformulaPartials clamps voice count to 2..6', () => {
  assert.ok(superformulaPartials(0).partials.length >= 2);
  assert.ok(superformulaPartials(12).partials.length <= 6);
});

test('eigenmodeFrequencies routes ratio modes to interval partials', () => {
  const spec = eigenmodeFrequencies({ mode: 'harmonograph', p: 4, q: 3 });
  assert.equal(spec.fundamental, 330);
});
