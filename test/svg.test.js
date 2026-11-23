import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSvg, readProvenance, polylinesToPath, provenanceStamp } from '../src/exporters.js';
import { marchingSquares, chladniZ } from '../src/chladni-physics.js';
import { lissajousPolyline, superformulaPolyline } from '../src/harmonic-modes.js';

const samplePolylines = () => marchingSquares(
  (x, y) => chladniZ(x, y, { m: 3, n: 5, a: 1, b: 1 }), { nx: 120 },
).polylines;

test('polylinesToPath emits M/L/Z commands', () => {
  const d = polylinesToPath([{ points: [[0, 0], [0.5, 0.5], [1, 1]], closed: true }], 100);
  assert.match(d, /^M0,0L50,50L100,100Z$/);
});

test('polylinesToPath skips degenerate lines', () => {
  const d = polylinesToPath([{ points: [[0, 0]], closed: false }], 100);
  assert.equal(d, '');
});

test('buildSvg has a real millimeter viewBox', () => {
  const svg = buildSvg({ polylines: samplePolylines(), sizeMm: 100 });
  assert.match(svg, /viewBox="0 0 100 100"/);
  assert.match(svg, /width="100mm"/);
  assert.match(svg, /height="100mm"/);
});

test('buildSvg contains cut-border and engrave-nodal layers', () => {
  const svg = buildSvg({ polylines: samplePolylines() });
  assert.match(svg, /<g id="cut-border"/);
  assert.match(svg, /<g id="engrave-nodal"/);
  assert.match(svg, /<rect x="0" y="0" width="100" height="100"\/>/);
});

test('buildSvg stamps a 64-hex SHA-256 provenance hash', () => {
  const svg = buildSvg({ polylines: samplePolylines(), params: { m: 3, n: 5 } });
  assert.match(svg, /sha256=[0-9a-f]{64}/);
});

test('readProvenance round-trips the stamped hash', () => {
  const params = { mode: 'square', m: 3, n: 5 };
  const svg = buildSvg({ polylines: samplePolylines(), params });
  assert.equal(readProvenance(svg), provenanceStamp(params).sha256);
});

test('buildSvg is deterministic for identical params', () => {
  const a = buildSvg({ polylines: samplePolylines(), params: { m: 3, n: 5 } });
  const b = buildSvg({ polylines: samplePolylines(), params: { n: 5, m: 3 } });
  assert.equal(a, b);
});

test('buildSvg provenance differs across modes', () => {
  const a = buildSvg({ polylines: samplePolylines(), params: { m: 3, n: 5 } });
  const b = buildSvg({ polylines: samplePolylines(), params: { m: 4, n: 5 } });
  assert.notEqual(readProvenance(a), readProvenance(b));
});

test('buildSvg escapes titles', () => {
  const svg = buildSvg({ polylines: samplePolylines(), title: 'a<b"c' });
  assert.match(svg, /<title>a&lt;b&quot;c<\/title>/);
});

test('buildSvg output is valid XML (xmllint)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'loom-svg-'));
  const file = join(dir, 'plate.svg');
  writeFileSync(file, buildSvg({ polylines: samplePolylines(), params: { m: 3 } }));
  execFileSync('xmllint', ['--noout', file]);
});

test('buildSvg path data stays inside the plate bounds', () => {
  const svg = buildSvg({ polylines: lissajousPolyline({ p: 5, q: 4 }), sizeMm: 100 });
  // Every coordinate in the artwork path must be within [0, 100] mm.
  const d = svg.match(/<path d="([^"]+)"/)[1];
  const coords = d.match(/-?\d+(\.\d+)?/g).map(Number);
  for (const c of coords) assert.ok(c >= 0 && c <= 100);
});

test('SVG export works for every mode polyline source', () => {
  const sources = [
    samplePolylines(),
    lissajousPolyline({ p: 4, q: 3 }),
    superformulaPolyline({ m: 6, a: 1, b: 1, n1: 2, n2: 8, n3: 8 }),
  ];
  for (const lines of sources) {
    const svg = buildSvg({ polylines: lines });
    assert.match(svg, /<path d="M/);
    assert.match(svg, /sha256=[0-9a-f]{64}/);
  }
});

test('single-stroke output: one path element for the artwork', () => {
  const svg = buildSvg({ polylines: samplePolylines() });
  const paths = svg.match(/<path /g);
  assert.equal(paths.length, 1);
});
