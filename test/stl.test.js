import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReliefTriangles, encodeBinaryStl, decodeBinaryStl, buildReliefStl, filamentGrams,
} from '../src/exporters.js';
import { analyzeMesh, triNormal } from '../src/mesh-analysis.js';
import { chladniZ, circularChladniZ } from '../src/chladni-physics.js';
import { superformulaHeightFn, lissajousPolyline, harmonographPolyline } from '../src/harmonic-modes.js';

const chladniHeight = (m, n) => (u, v) => {
  const z = Math.abs(chladniZ(u, v, { m, n, a: 1, b: 1 }));
  return z >= 0.3 ? 0 : 1 - z / 0.3;
};

const circularHeight = (n, s) => (u, v) => {
  const r = 2 * Math.hypot(u - 0.5, v - 0.5);
  if (r > 1) return 0;
  const z = Math.abs(circularChladniZ(r, Math.atan2(v - 0.5, u - 0.5), { n, s }));
  return z >= 0.3 ? 0 : 1 - z / 0.3;
};

const curveHeight = (lines) => {
  const pts = lines.flatMap((l) => l.points);
  const s2 = 2 * 0.02 * 0.02;
  return (u, v) => {
    let d2 = Infinity;
    for (const [x, y] of pts) {
      const dd = (u - x) * (u - x) + (v - y) * (v - y);
      if (dd < d2) d2 = dd;
    }
    return Math.exp(-d2 / s2);
  };
};

// ---------- geometry construction ----------

test('triangle count follows 4N^2 + 8N for grid N', () => {
  for (const N of [8, 16, 24]) {
    const { triangles } = buildReliefTriangles({ heightFn: () => 0.5, grid: N });
    assert.equal(triangles.length, 4 * N * N + 8 * N);
  }
});

test('flat heightfield volume equals base plate volume', () => {
  const { triangles } = buildReliefTriangles({ heightFn: () => 0, grid: 12, sizeMm: 60, baseMm: 2 });
  const stats = analyzeMesh(triangles);
  assert.ok(Math.abs(stats.signedVolume - 60 * 60 * 2) < 1e-6);
});

test('full relief volume equals base plus relief slab', () => {
  const { triangles } = buildReliefTriangles({ heightFn: () => 1, grid: 10, sizeMm: 60, baseMm: 2, reliefMm: 4 });
  const stats = analyzeMesh(triangles);
  assert.ok(Math.abs(stats.signedVolume - 60 * 60 * 6) < 1e-6);
});

test('vertex coordinates span the requested plate size', () => {
  const { triangles } = buildReliefTriangles({ heightFn: () => 0.5, grid: 8, sizeMm: 60 });
  let minX = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const t of triangles) {
    for (let i = 0; i < 3; i++) {
      minX = Math.min(minX, t[i * 3]); maxX = Math.max(maxX, t[i * 3]);
      maxZ = Math.max(maxZ, t[i * 3 + 2]);
    }
  }
  assert.equal(minX, 0);
  assert.equal(maxX, 60);
  assert.equal(maxZ, 2 + 4 * 0.5);
});

test('all top vertices honor the heightFn', () => {
  const h = (u, v) => u;
  const { triangles } = buildReliefTriangles({ heightFn: h, grid: 8, sizeMm: 60, baseMm: 2, reliefMm: 4 });
  // Corner x=60 top vertex: z must equal base + relief * h(1, .) = 6.
  const hasMax = triangles.some((t) => [t[2], t[5], t[8]].some((z) => z === 6));
  assert.ok(hasMax);
});

// ---------- binary encoding ----------

test('binary STL byte size is 84 + 50 * triangles', () => {
  const { triangles } = buildReliefTriangles({ heightFn: () => 0.4, grid: 10 });
  const buf = encodeBinaryStl(triangles);
  assert.equal(buf.byteLength, 84 + 50 * triangles.length);
});

test('binary STL header and triangle count decode correctly', () => {
  const { triangles } = buildReliefTriangles({ heightFn: () => 0.4, grid: 6 });
  const buf = encodeBinaryStl(triangles, { name: 'unit test' });
  const dv = new DataView(buf);
  assert.equal(dv.getUint32(80, true), triangles.length);
  const header = String.fromCharCode(...new Uint8Array(buf, 0, 28));
  assert.match(header, /ChladniLoom binary STL/);
});

test('stored facet normals match recomputed normals', () => {
  const { triangles } = buildReliefTriangles({ heightFn: () => 0.7, grid: 6 });
  const buf = encodeBinaryStl(triangles);
  const decoded = decodeBinaryStl(buf);
  for (let i = 0; i < decoded.length; i++) {
    const n = triNormal(decoded[i]);
    const s = decoded[i].storedNormal;
    assert.ok(Math.abs(n[0] - s[0]) < 1e-5);
    assert.ok(Math.abs(n[1] - s[1]) < 1e-5);
    assert.ok(Math.abs(n[2] - s[2]) < 1e-5);
  }
});

test('decoded STL remains watertight after round-trip', () => {
  const { triangles } = buildReliefTriangles({ heightFn: chladniHeight(3, 5), grid: 10 });
  const decoded = decodeBinaryStl(encodeBinaryStl(triangles));
  const stats = analyzeMesh(decoded);
  assert.equal(stats.openEdges, 0);
  assert.equal(stats.nonManifoldEdges, 0);
});

// ---------- watertightness across the art space ----------

const flat = buildReliefTriangles({ heightFn: () => 0, grid: 14 }).triangles;

test('flat plate: 0 open edges', () => {
  assert.equal(analyzeMesh(flat).openEdges, 0);
});

test('flat plate: 0 non-manifold edges', () => {
  assert.equal(analyzeMesh(flat).nonManifoldEdges, 0);
});

test('flat plate: 0 degenerate triangles', () => {
  assert.equal(analyzeMesh(flat).degenerate, 0);
});

test('flat plate: positive signed volume', () => {
  assert.ok(analyzeMesh(flat).signedVolume > 0);
});

for (const [m, n] of [[2, 3], [3, 5], [4, 7], [5, 8], [2, 6]]) {
  test(`chladni (${m},${n}) relief is a closed 2-manifold`, () => {
    const { triangles } = buildReliefTriangles({ heightFn: chladniHeight(m, n), grid: 14 });
    const stats = analyzeMesh(triangles);
    assert.equal(stats.openEdges, 0);
    assert.equal(stats.nonManifoldEdges, 0);
    assert.equal(stats.unpairedDirected, 0);
    assert.equal(stats.degenerate, 0);
    assert.ok(stats.signedVolume > 0);
    assert.ok(stats.watertight);
  });
}

for (const [n, s] of [[2, 1], [3, 2], [6, 2]]) {
  test(`circular (n=${n},s=${s}) relief is a closed 2-manifold`, () => {
    const { triangles } = buildReliefTriangles({ heightFn: circularHeight(n, s), grid: 14 });
    const stats = analyzeMesh(triangles);
    assert.equal(stats.openEdges, 0);
    assert.equal(stats.nonManifoldEdges, 0);
    assert.equal(stats.degenerate, 0);
    assert.ok(stats.signedVolume > 0);
  });
}

test('superformula relief is a closed 2-manifold', () => {
  const { triangles } = buildReliefTriangles({
    heightFn: superformulaHeightFn({ m: 5, a: 1, b: 1, n1: 2, n2: 7, n3: 7 }), grid: 14,
  });
  const stats = analyzeMesh(triangles);
  assert.equal(stats.openEdges, 0);
  assert.equal(stats.nonManifoldEdges, 0);
  assert.ok(stats.signedVolume > 0);
});

test('lissajous relief is a closed 2-manifold', () => {
  const { triangles } = buildReliefTriangles({
    heightFn: curveHeight(lissajousPolyline({ p: 4, q: 3 })), grid: 10,
  });
  const stats = analyzeMesh(triangles);
  assert.equal(stats.openEdges, 0);
  assert.equal(stats.nonManifoldEdges, 0);
});

test('harmonograph relief is a closed 2-manifold', () => {
  const { triangles } = buildReliefTriangles({
    heightFn: curveHeight(harmonographPolyline({ turns: 12, samplesPerTurn: 40 })), grid: 10,
  });
  const stats = analyzeMesh(triangles);
  assert.equal(stats.openEdges, 0);
  assert.equal(stats.nonManifoldEdges, 0);
});

test('inverted face winding makes watertight false even when edge counts close', () => {
  const { triangles } = buildReliefTriangles({ heightFn: () => 0.5, grid: 4 });
  const inverted = triangles.map((t) => t.slice());
  const t = inverted[0];
  const middle = t.slice(3, 6);
  t[3] = t[6]; t[4] = t[7]; t[5] = t[8];
  t[6] = middle[0]; t[7] = middle[1]; t[8] = middle[2];
  const stats = analyzeMesh(inverted);
  assert.equal(stats.openEdges, 0);
  assert.equal(stats.nonManifoldEdges, 0);
  assert.ok(stats.unpairedDirected > 0);
  assert.equal(stats.watertight, false);
});

test('production 48-grid medallion: full manifold audit passes', () => {
  const { triangles } = buildReliefTriangles({ heightFn: chladniHeight(3, 5), grid: 48 });
  const stats = analyzeMesh(triangles);
  assert.equal(stats.openEdges, 0);
  assert.equal(stats.nonManifoldEdges, 0);
  assert.equal(stats.unpairedDirected, 0);
  assert.equal(stats.degenerate, 0);
  assert.ok(stats.signedVolume > 0);
  assert.equal(stats.triangles, 4 * 48 * 48 + 8 * 48);
});

test('extreme relief (checkerboard) stays manifold', () => {
  const { triangles } = buildReliefTriangles({ heightFn: (u, v) => ((u * 14 + v * 14) % 2 | 0), grid: 14 });
  const stats = analyzeMesh(triangles);
  assert.equal(stats.openEdges, 0);
  assert.equal(stats.nonManifoldEdges, 0);
});

// ---------- buildReliefStl + filament ----------

test('buildReliefStl returns a decodable binary buffer', () => {
  const { buffer, triangles } = buildReliefStl({ heightFn: chladniHeight(2, 3), grid: 8 });
  assert.equal(decodeBinaryStl(buffer).length, triangles.length);
});

test('filamentGrams computes cm3 * density * infill', () => {
  assert.ok(Math.abs(filamentGrams(7200, { infill: 0.25, density: 1.24 }) - 2.232) < 1e-9);
});

test('filamentGrams scales linearly with infill', () => {
  assert.ok(Math.abs(filamentGrams(1000, { infill: 0.5 }) - 2 * filamentGrams(1000, { infill: 0.25 })) < 1e-9);
});
