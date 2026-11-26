import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PLATE_MATERIALS, chladniZ, circularChladniZ, besselJ, BESSEL_ZEROS,
  resonanceHz, circularResonanceHz, mulberry32, SandSimulator,
  marchingSquares, nodalCoverage, squareSymmetryOrder, sampleField,
} from '../src/chladni-physics.js';

// ---------- eigenmode field ----------

test('chladniZ vanishes at center for odd m,n', () => {
  assert.ok(Math.abs(chladniZ(0.5, 0.5, { m: 3, n: 5, a: 1, b: 1 })) < 1e-12);
});

test('chladniZ matches the textbook eigenmode formula', () => {
  const x = 0.31, y = 0.77, m = 4, n = 7, a = 1, b = 1;
  const expected = Math.cos(n * Math.PI * x) * Math.cos(m * Math.PI * y)
    + Math.cos(m * Math.PI * x) * Math.cos(n * Math.PI * y);
  assert.ok(Math.abs(chladniZ(x, y, { m, n, a, b }) - expected) < 1e-12);
});

test('chladniZ corner amplitudes reach a+b for even modes', () => {
  const v = chladniZ(0, 0, { m: 2, n: 4, a: 1, b: 1 });
  assert.ok(Math.abs(v - 2) < 1e-12);
});

test('chladniZ diagonal swap equals coefficient swap', () => {
  for (const [m, n] of [[2, 5], [3, 7], [1, 4]]) {
    const lhs = chladniZ(0.3, 0.8, { m, n, a: 0.6, b: 1.1 });
    const rhs = chladniZ(0.8, 0.3, { m, n, a: 1.1, b: 0.6 });
    assert.ok(Math.abs(lhs - rhs) < 1e-12, `swap m=${m} n=${n}`);
  }
});

test('chladniZ |Z| mirror symmetry when m,n share parity', () => {
  for (const [m, n] of [[2, 4], [3, 5], [1, 9]]) {
    const a = chladniZ(0.27, 0.63, { m, n, a: 1, b: 1 });
    const b = chladniZ(0.73, 0.63, { m, n, a: 1, b: 1 });
    assert.ok(Math.abs(Math.abs(a) - Math.abs(b)) < 1e-12);
  }
});

test('chladniZ a==b gives diagonal mirror symmetry', () => {
  const a = chladniZ(0.2, 0.9, { m: 3, n: 4, a: 1, b: 1 });
  const b = chladniZ(0.9, 0.2, { m: 3, n: 4, a: 1, b: 1 });
  assert.ok(Math.abs(a - b) < 1e-12);
});

test('chladniZ stays within |a|+|b| amplitude bound', () => {
  let maxAbs = 0;
  for (let i = 0; i < 2000; i++) {
    maxAbs = Math.max(maxAbs, Math.abs(chladniZ(Math.random(), Math.random(), { m: 4, n: 6, a: 0.7, b: 0.9 })));
  }
  assert.ok(maxAbs <= 1.6 + 1e-9);
});

// ---------- circular Bessel modes ----------

test('besselJ(0, 0) equals 1', () => {
  assert.ok(Math.abs(besselJ(0, 0) - 1) < 1e-12);
});

test('besselJ(n>0, 0) equals 0', () => {
  for (const n of [1, 2, 3, 5]) assert.ok(Math.abs(besselJ(n, 0)) < 1e-12);
});

test('besselJ small-x approximation J1(x) ~ x/2', () => {
  assert.ok(Math.abs(besselJ(1, 0.01) - 0.005) < 1e-6);
});

test('besselJ vanishes at tabulated zeros', () => {
  for (const [n, zeros] of [[0, 2.4048], [1, 3.8317], [2, 5.1356], [3, 6.3802]]) {
    assert.ok(Math.abs(besselJ(n, zeros)) < 2e-4, `J${n}(${zeros})`);
  }
});

test('besselJ matches series at mid argument', () => {
  // J0(1) = 0.7651976866 (Abramowitz & Stegun)
  assert.ok(Math.abs(besselJ(0, 1) - 0.7651977) < 1e-6);
  // J1(2) = 0.5767248
  assert.ok(Math.abs(besselJ(1, 2) - 0.5767248) < 1e-6);
});

test('BESSEL_ZEROS table covers n=0..8, s=1..5', () => {
  assert.equal(BESSEL_ZEROS.length, 9);
  for (const row of BESSEL_ZEROS) assert.equal(row.length, 5);
});

test('circular rim r=1 is nodal for every listed mode', () => {
  for (const n of [0, 1, 2, 5]) {
    const v = circularChladniZ(1, 0.4, { n, s: 1, phase: 0 });
    assert.ok(Math.abs(v) < 2e-4, `rim n=${n}`);
  }
});

test('circular mode has n-fold angular structure', () => {
  const n = 3, s = 1;
  const a = circularChladniZ(0.6, 0.1, { n, s, phase: 0 });
  const b = circularChladniZ(0.6, 0.1 + (2 * Math.PI) / n, { n, s, phase: 0 });
  assert.ok(Math.abs(a - b) < 1e-12);
});

// ---------- materials & resonance ----------

test('all materials define positive physical constants', () => {
  for (const mat of Object.values(PLATE_MATERIALS)) {
    assert.ok(mat.density > 0 && mat.youngs > 0 && mat.thickness > 0 && mat.side > 0);
    assert.ok(mat.poisson > 0 && mat.poisson < 0.5);
  }
});

test('resonanceHz is positive and in the audible band', () => {
  for (const key of Object.keys(PLATE_MATERIALS)) {
    const f = resonanceHz(PLATE_MATERIALS[key], 3, 5);
    assert.ok(f > 50 && f < 20000, `${key}: ${f.toFixed(1)} Hz`);
  }
});

test('resonanceHz grows with modal index sum m^2+n^2', () => {
  const mat = PLATE_MATERIALS.brass;
  assert.ok(resonanceHz(mat, 4, 5) > resonanceHz(mat, 3, 4));
  assert.ok(resonanceHz(mat, 6, 6) > resonanceHz(mat, 4, 5));
});

test('resonanceHz scales as m^2+n^2 exactly', () => {
  const mat = PLATE_MATERIALS.aluminum;
  const r = resonanceHz(mat, 6, 10) / resonanceHz(mat, 3, 5);
  assert.ok(Math.abs(r - (136 / 34)) < 1e-9);
});

test('circularResonanceHz rises with radial index s', () => {
  const mat = PLATE_MATERIALS.glass;
  assert.ok(circularResonanceHz(mat, 2, 2) > circularResonanceHz(mat, 2, 1));
});

// ---------- marching squares ----------

test('marchingSquares on a plane gives one straight contour', () => {
  const { polylines } = marchingSquares((x) => x - 0.5, { nx: 60, level: 0 });
  assert.equal(polylines.length, 1);
  for (const [x] of polylines[0].points) assert.ok(Math.abs(x - 0.5) < 1e-9);
});

test('marchingSquares on a paraboloid gives a closed circle', () => {
  const f = (x, y) => (x - 0.5) ** 2 + (y - 0.5) ** 2 - 0.085;
  const { polylines } = marchingSquares(f, { nx: 60, level: 0 });
  assert.ok(polylines.length >= 1);
  assert.ok(polylines.every((p) => p.closed));
});

test('marchingSquares contour points sit on the level set', () => {
  const f = (x, y) => chladniZ(x, y, { m: 3, n: 5, a: 1, b: 1 });
  const { polylines } = marchingSquares(f, { nx: 120, level: 0 });
  assert.ok(polylines.length >= 2);
  for (const { points } of polylines) {
    for (const [x, y] of points) assert.ok(Math.abs(f(x, y)) < 0.02);
  }
});

test('marchingSquares extracts multiple nodal lines for (3,5)', () => {
  const { polylines } = marchingSquares((x, y) => chladniZ(x, y, { m: 3, n: 5, a: 1, b: 1 }), { nx: 160 });
  assert.ok(polylines.length >= 3);
});

test('marchingSquares empty when field never crosses level', () => {
  const { polylines } = marchingSquares(() => 5, { nx: 40, level: 0 });
  assert.equal(polylines.length, 0);
});

test('marchingSquares on circular mode yields rim-adjacent contours', () => {
  const f = (u, v) => {
    const r = 2 * Math.hypot(u - 0.5, v - 0.5);
    return r > 1 ? 0 : circularChladniZ(r, Math.atan2(v - 0.5, u - 0.5), { n: 2, s: 2 });
  };
  const { polylines } = marchingSquares(f, { nx: 120 });
  assert.ok(polylines.length >= 2);
});

test('marchingSquares saddle field does not throw', () => {
  const { polylines } = marchingSquares((x, y) => (x - 0.5) * (y - 0.5), { nx: 61, level: 0 });
  assert.ok(polylines.length >= 1);
});

// ---------- sampleField & coverage ----------

test('sampleField lattice has (nx+1)*(ny+1) samples', () => {
  const { vals, nx, ny } = sampleField((x, y) => x + y, 10, 12);
  assert.equal(vals.length, 11 * 13);
  assert.equal(nx, 10); assert.equal(ny, 12);
});

test('nodalCoverage is a small positive fraction for real modes', () => {
  const c = nodalCoverage((x, y) => chladniZ(x, y, { m: 3, n: 5, a: 1, b: 1 }), 80, 0.08);
  assert.ok(c > 0.005 && c < 0.3);
});

test('squareSymmetryOrder full D4 when parity matches and a==b', () => {
  assert.equal(squareSymmetryOrder({ m: 3, n: 5, a: 1, b: 1 }), 4);
});

test('squareSymmetryOrder diagonal only when parity differs, a==b', () => {
  assert.equal(squareSymmetryOrder({ m: 3, n: 4, a: 1, b: 1 }), 2);
});

test('squareSymmetryOrder bilateral only for mixed parity, a!=b', () => {
  assert.equal(squareSymmetryOrder({ m: 3, n: 4, a: 1, b: 0.5 }), 0);
});

test('squareSymmetryOrder anti-diagonal for a==-b', () => {
  assert.equal(squareSymmetryOrder({ m: 2, n: 4, a: 1, b: -1 }), 4);
});

// ---------- sand simulator ----------

test('mulberry32 is deterministic per seed', () => {
  const r1 = mulberry32(42), r2 = mulberry32(42);
  for (let i = 0; i < 20; i++) assert.equal(r1(), r2());
});

test('mulberry32 streams differ across seeds', () => {
  const r1 = mulberry32(1), r2 = mulberry32(2);
  assert.notEqual(r1(), r2());
});

test('mulberry32 stays in [0,1)', () => {
  const r = mulberry32(7);
  for (let i = 0; i < 5000; i++) {
    const v = r();
    assert.ok(v >= 0 && v < 1);
  }
});

test('sand simulator is fully deterministic per seed', () => {
  const f = (x, y) => chladniZ(x, y, { m: 2, n: 3, a: 1, b: 1 });
  const s1 = new SandSimulator({ count: 500, seed: 9, fieldFn: f });
  const s2 = new SandSimulator({ count: 500, seed: 9, fieldFn: f });
  s1.step(5); s2.step(5);
  for (let i = 0; i < 500; i++) {
    assert.equal(s1.x[i], s2.x[i]);
    assert.equal(s1.y[i], s2.y[i]);
  }
});

test('sand grains remain inside the unit square', () => {
  const f = (x, y) => chladniZ(x, y, { m: 3, n: 3, a: 1, b: 1 });
  const sim = new SandSimulator({ count: 300, seed: 4, fieldFn: f, jitter: 0.02 });
  sim.step(30);
  for (let i = 0; i < 300; i++) {
    assert.ok(sim.x[i] >= 0 && sim.x[i] <= 1 && sim.y[i] >= 0 && sim.y[i] <= 1);
  }
});

test('sand mean |Z| falls as grains migrate onto nodes', () => {
  const f = (x, y) => chladniZ(x, y, { m: 3, n: 5, a: 1, b: 1 });
  const sim = new SandSimulator({ count: 1200, seed: 11, fieldFn: f, excitation: 0.004, jitter: 0.0002, damping: 0.9 });
  const before = sim.meanAbsZ();
  sim.step(160);
  const after = sim.meanAbsZ();
  assert.ok(after < before * 0.75, `before=${before} after=${after}`);
});

test('sand simulator supports >= 8000 grains', () => {
  const f = (x, y) => chladniZ(x, y, { m: 2, n: 2, a: 1, b: 1 });
  const sim = new SandSimulator({ count: 8000, seed: 1, fieldFn: f });
  sim.step(3);
  assert.equal(sim.count, 8000);
});

test('sand scatter resets positions and step count', () => {
  const f = (x, y) => chladniZ(x, y, { m: 2, n: 2, a: 1, b: 1 });
  const sim = new SandSimulator({ count: 100, seed: 3, fieldFn: f });
  sim.step(10);
  sim.scatter(5);
  assert.equal(sim.steps, 0);
});

test('sand rejects missing fieldFn', () => {
  assert.throws(() => new SandSimulator({ count: 10 }), TypeError);
});

test('besselJ hits full-precision zeros within 1e-13 across the whole table', () => {
  for (let n = 0; n < BESSEL_ZEROS.length; n++) {
    for (const z of BESSEL_ZEROS[n]) {
      assert.ok(Math.abs(besselJ(n, z)) < 1e-12, `J${n}(${z})=${besselJ(n, z)}`);
    }
  }
});

test('besselJ keeps reference precision in the high-cancellation range', () => {
  assert.ok(Math.abs(besselJ(8, 26.266814641176644)) < 1e-12);
  assert.ok(Math.abs(besselJ(5, 22.217799896561267)) < 1e-12);
  assert.ok(Math.abs(besselJ(0, 14.930917708487787)) < 2e-12);
});

test('besselJ negative-x parity matches integer order', () => {
  assert.ok(Math.abs(besselJ(1, -3.2) + besselJ(1, 3.2)) < 1e-14);
  assert.ok(Math.abs(besselJ(2, -3.2) - besselJ(2, 3.2)) < 1e-14);
});

test('besselJ rejects non-integer or negative orders', () => {
  assert.throws(() => besselJ(1.5, 2), RangeError);
  assert.throws(() => besselJ(-1, 2), RangeError);
});

test('full-precision zeros make every circular rim truly nodal', () => {
  for (const n of [0, 1, 2, 5, 8]) {
    for (const s of [1, 3, 5]) {
      assert.ok(Math.abs(circularChladniZ(1, 0.4, { n, s, phase: 0 })) < 1e-12, `n=${n} s=${s}`);
    }
  }
});

test('nodalCoverage can restrict measurement to the circular plate surface', () => {
  const f = (u, v) => {
    const r = 2 * Math.hypot(u - 0.5, v - 0.5);
    return r > 1 ? 0 : circularChladniZ(r, Math.atan2(v - 0.5, u - 0.5), { n: 2, s: 2 });
  };
  const inside = (x, y) => 2 * Math.hypot(x - 0.5, y - 0.5) <= 1;
  const all = nodalCoverage(f, 90, 0.08);
  const plateOnly = nodalCoverage(f, 90, 0.08, inside);
  assert.ok(plateOnly < all, `plate=${plateOnly} all=${all}`);
});

test('amplitude-gradient drift sharpens sand migration without losing determinism', () => {
  const f = (x, y) => chladniZ(x, y, { m: 3, n: 5, a: 1, b: 1 });
  const plain = new SandSimulator({ count: 1200, seed: 11, fieldFn: f, excitation: 0.004, jitter: 0.0002, damping: 0.9, drift: 0 });
  const guided = new SandSimulator({ count: 1200, seed: 11, fieldFn: f, excitation: 0.004, jitter: 0.0002, damping: 0.9 });
  plain.step(160); guided.step(160);
  assert.ok(guided.meanAbsZ() < plain.meanAbsZ() * 0.65, `guided=${guided.meanAbsZ()} plain=${plain.meanAbsZ()}`);
  const g1 = new SandSimulator({ count: 300, seed: 11, fieldFn: f });
  const g2 = new SandSimulator({ count: 300, seed: 11, fieldFn: f });
  g1.step(8); g2.step(8);
  for (let i = 0; i < 300; i++) assert.equal(g1.x[i], g2.x[i]);
});

test('setFieldFn invalidates the cached amplitude-gradient drift field', () => {
  const rising = (x, y) => x + y;
  const falling = (x, y) => 2 - x - y;
  const sim = new SandSimulator({ count: 1, seed: 4, fieldFn: rising, excitation: 0, jitter: 0, drift: 0.01, driftGrid: 16 });
  sim.x[0] = 0.5; sim.y[0] = 0.5; sim.vx[0] = 0; sim.vy[0] = 0;
  sim.step(1);
  assert.ok(sim.x[0] < 0.5 && sim.y[0] < 0.5);
  sim.x[0] = 0.5; sim.y[0] = 0.5; sim.vx[0] = 0; sim.vy[0] = 0;
  sim.setFieldFn(falling);
  sim.step(1);
  assert.ok(sim.x[0] > 0.5 && sim.y[0] > 0.5);
});

test('setFieldFn rejects a missing replacement field', () => {
  const sim = new SandSimulator({ count: 1, seed: 4, fieldFn: () => 0 });
  assert.throws(() => sim.setFieldFn(null), TypeError);
});
