import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSvg, readProvenance, polylinesToPath, provenanceStamp, artworkProvenanceParams, canonicalJson } from '../src/exporters.js';
import { marchingSquares, chladniZ } from '../src/chladni-physics.js';
import { lissajousPolyline, superformulaPolyline } from '../src/harmonic-modes.js';
import { assertSvgXmlWellFormed, parseXmlDocument } from './xml-check.js';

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
  assert.equal(readProvenance(svg), provenanceStamp(params, samplePolylines()).sha256);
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

test('XML checker validates buildSvg output and rejects malformed XML', () => {
  const svg = buildSvg({ polylines: samplePolylines(), params: { m: 3 } });
  const document = assertSvgXmlWellFormed(svg);
  assert.equal(document.root, 'svg');
  assert.equal(document.hasDeclaration, true);

  assert.doesNotThrow(() => parseXmlDocument(
    '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><title>&lt;&amp;&#65;&#x42;</title><empty answer=\'yes\'/></svg>',
    { requireDeclaration: true, rootElement: 'svg' },
  ));

  const malformed = [
    ['mismatched nesting', '<?xml version="1.0"?><svg><g></svg>'],
    ['unclosed element', '<?xml version="1.0"?><svg><g>'],
    ['multiple root elements', '<?xml version="1.0"?><svg/><svg/>'],
    ['missing root element', '<?xml version="1.0"?>'],
    ['missing XML declaration', '<svg/>'],
    ['malformed XML declaration', '<?xml encoding="UTF-8"?><svg/>'],
    ['unquoted attribute', '<?xml version="1.0"?><svg width=100/>'],
    ['unterminated attribute quote', '<?xml version="1.0"?><svg width="100/>'],
    ['duplicate attribute', '<?xml version="1.0"?><svg width="1" width="2"/>'],
    ['raw ampersand', '<?xml version="1.0"?><svg><title>a & b</title></svg>'],
    ['unknown entity', '<?xml version="1.0"?><svg><title>a&nbsp;</title></svg>'],
    ['unescaped less-than in text', '<?xml version="1.0"?><svg><title>a < b</title></svg>'],
    ['comment with double hyphen', '<?xml version="1.0"?><svg><!-- bad -- comment --></svg>'],
    ['character data outside root', '<?xml version="1.0"?>text<svg/>'],
    ['CDATA terminator in text', '<?xml version="1.0"?><svg><title>a ]]> b</title></svg>'],
    ['numeric reference to a control character', '<?xml version="1.0"?><svg><title>&#1;</title></svg>'],
  ];
  for (const [label, text] of malformed) {
    assert.throws(
      () => parseXmlDocument(text, { requireDeclaration: true, rootElement: 'svg' }),
      SyntaxError,
      label,
    );
  }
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

test('provenance hash binds the geometry as well as the parameter object', () => {
  const a = [{ points: [[0, 0], [0.5, 0.5]], closed: false }];
  const b = [{ points: [[0, 0], [0.50000001, 0.5]], closed: false }];
  const c = [{ points: [[0, 0], [0.51, 0.5]], closed: false }];
  const params = { mode: 'square', m: 3, n: 5 };
  assert.equal(provenanceStamp(params, a).sha256, provenanceStamp(params, b).sha256); // quantized to plotter resolution
  assert.notEqual(provenanceStamp(params, a).sha256, provenanceStamp(params, c).sha256);
  assert.notEqual(provenanceStamp(params, a).sha256, provenanceStamp(params).sha256);
});

test('artworkProvenanceParams excludes transient UI state per mode', () => {
  const square = { mode: 'square', m: 3, n: 5, a: 1, b: -1, contourEps: 0, paused: true, dirtyMesh: true, showHeat: false };
  const same = artworkProvenanceParams({ ...square, paused: false, dirtyMesh: false, showHeat: true, grains: 9000 });
  assert.deepEqual(same, artworkProvenanceParams(square));
  const circularState = { mode: 'circular', circN: 2, circS: 3, circPhase: 1, n: 9, s: 99, phase: 0.2, contourEps: 0, paused: true };
  assert.deepEqual(artworkProvenanceParams(circularState), { mode: 'circular', n: 2, s: 3, phase: 1 });
  assert.notDeepEqual(
    artworkProvenanceParams({ ...circularState, circN: 6 }),
    artworkProvenanceParams(circularState),
  );
  assert.deepEqual(
    artworkProvenanceParams({ ...circularState, n: 1, s: 1, phase: 0 }),
    artworkProvenanceParams(circularState),
  );
  const sf = { m: 5, n1: 1, n2: 2, n3: 3, a: 1, b: 1 };
  const provenanceSf = artworkProvenanceParams({ mode: 'superformula', sf, contourEps: 0 });
  assert.deepEqual(provenanceSf.sf, sf);
  assert.notEqual(provenanceSf.sf, sf);
});

test('artworkProvenanceParams carries harmonograph decay and emits valid canonical JSON', () => {
  const params = artworkProvenanceParams({ mode: 'harmonograph', p: 3, q: 2, phase: 1.2, decay: 0.03 });
  assert.deepEqual(params, { mode: 'harmonograph', p: 3, q: 2, phase: 1.2, decay: 0.03 });
  const parsed = JSON.parse(canonicalJson(params));
  assert.deepEqual(parsed, params);
  assert.notDeepEqual(
    artworkProvenanceParams({ mode: 'harmonograph', p: 3, q: 2, phase: 1.2, decay: 0.04 }),
    params,
  );
});

test('artworkProvenanceParams has no undefined generative fields for studio state', () => {
  const states = [
    { mode: 'square', m: 3, n: 5, a: 1, b: 1 },
    { mode: 'circular', circN: 2, circS: 1, circPhase: 0 },
    { mode: 'lissajous', p: 4, q: 3, phase: 0.8 },
    { mode: 'harmonograph', p: 3, q: 2, phase: 1.57, decay: 0.012 },
    { mode: 'superformula', sf: { m: 5, a: 1, b: 1, n1: 2, n2: 7, n3: 7 } },
  ];
  for (const state of states) {
    const text = canonicalJson(artworkProvenanceParams(state));
    assert.doesNotMatch(text, /undefined/);
    assert.doesNotThrow(() => JSON.parse(text));
  }
});
