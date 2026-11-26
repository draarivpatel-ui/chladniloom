// Fabrication exporters: pen-plotter/laser-cutter SVG with SHA-256 artwork
// provenance, and a watertight 2-manifold binary STL relief medallion.

import { sha256Hex } from './sha256.js';
import { triNormal } from './mesh-analysis.js';

// Canonical JSON: object keys sorted recursively so identical parameter
// objects always serialize to identical strings.
export function canonicalJson(value) {
  const encode = (v) => {
    if (v === null || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'number') return Number.isFinite(v) ? JSON.stringify(v) : 'null';
    if (typeof v === 'string') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(encode).join(',')}]`;
    if (typeof v === 'object') {
      const keys = Object.keys(v)
        .filter((k) => v[k] !== undefined && typeof v[k] !== 'function')
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${encode(v[k])}`).join(',')}}`;
    }
    return 'null';
  };
  return encode(value);
}

// Deterministic artwork provenance stamp: SHA-256 of the canonical params.
export function provenanceStamp(params, polylines = null) {
  const canon = canonicalJson(params);
  const art = polylines
    ? canonicalJson(polylines.map((line) => ({
        closed: Boolean(line.closed),
        points: line.points.map((pt) => pt.map((v) => Math.round(v * 1e6) / 1e6)),
      })))
    : '';
  return { canon, artwork: art, sha256: sha256Hex(canon + '\n' + art) };
}

const fmt = (n) => {
  const s = n.toFixed(3);
  return s.replace(/\.?0+$/, '') || '0';
};


// Explicit generative provenance parameters. Transient UI state (paused,
// dirty flags, visibility toggles, grain count and material) must not alter
// the identity of an unchanged artwork.
export function artworkProvenanceParams(state) {
  const base = { mode: state.mode };
  if (state.mode === 'square') return { ...base, m: state.m, n: state.n, a: state.a, b: state.b };
  if (state.mode === 'circular') return { ...base, n: state.circN, s: state.circS, phase: state.circPhase };
  if (state.mode === 'harmonograph') {
    return { ...base, p: state.p, q: state.q, phase: state.phase, decay: state.decay };
  }
  if (state.mode === 'lissajous') return { ...base, p: state.p, q: state.q, phase: state.phase };
  if (state.mode === 'superformula') return { ...base, sf: { ...state.sf } };
  return base;
}

// Polyline array -> SVG path data string. Coordinates in [0,1] map onto the
// mm-sized canvas. Y stays unflipped so the plotter output matches the screen.
export function polylinesToPath(polylines, sizeMm) {
  const parts = [];
  for (const { points, closed } of polylines) {
    if (points.length < 2) continue;
    let d = `M${fmt(points[0][0] * sizeMm)},${fmt(points[0][1] * sizeMm)}`;
    for (let i = 1; i < points.length; i++) {
      d += `L${fmt(points[i][0] * sizeMm)},${fmt(points[i][1] * sizeMm)}`;
    }
    if (closed) d += 'Z';
    parts.push(d);
  }
  return parts.join('');
}

// Clean single-stroke SVG for pen plotters and laser cutters.
// Layer groups: `cut-border` (outer rect) and `engrave-nodal` (artwork).
export function buildSvg({ polylines, sizeMm = 100, params = {}, strokeMm = 0.2, title = 'ChladniLoom plate' } = {}) {
  const { sha256 } = provenanceStamp(params, polylines);
  const d = polylinesToPath(polylines, sizeMm);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sizeMm}mm" height="${sizeMm}mm" viewBox="0 0 ${sizeMm} ${sizeMm}">`,
    `  <title>${esc(title)}</title>`,
    `  <metadata>{&quot;generator&quot;:&quot;ChladniLoom&quot;,&quot;sha256&quot;:&quot;${sha256}&quot;}</metadata>`,
    `  <!-- provenance: sha256=${sha256} -->`,
    `  <g id="cut-border" fill="none" stroke="#000000" stroke-width="${fmt(strokeMm)}">`,
    `    <rect x="0" y="0" width="${sizeMm}" height="${sizeMm}"/>`,
    `  </g>`,
    `  <g id="engrave-nodal" fill="none" stroke="#000000" stroke-width="${fmt(strokeMm / 2)}" stroke-linecap="round" stroke-linejoin="round">`,
    `    <path d="${d}"/>`,
    `  </g>`,
    `</svg>`,
    '',
  ].join('\n');
}

// Extract the provenance hash back out of a generated SVG string.
export function readProvenance(svg) {
  const m = svg.match(/sha256=([0-9a-f]{64})/);
  return m ? m[1] : null;
}

// Watertight relief medallion: (N+1)x(N+1) heightfield at z = base + relief*h
// over a flat bottom at z = 0, joined by four skirt walls. Every undirected
// edge is shared by exactly two triangles with opposite half-edges, so the
// solid is a closed 2-manifold with positive signed volume.
//
// heightFn(u, v) must return a relief height in [0,1] at unit coords.
export function buildReliefTriangles({
  heightFn, sizeMm = 60, grid = 48, baseMm = 2, reliefMm = 4,
} = {}) {
  if (typeof heightFn !== 'function') throw new TypeError('heightFn required');
  const N = grid;
  const W = N + 1;
  const verts = new Float64Array(2 * W * W * 3);
  const vid = (layer, i, j) => (layer * W * W + j * W + i) * 3;
  const step = sizeMm / N;

  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const x = i * step, y = j * step;
      const h = Math.max(0, Math.min(1, heightFn(i / N, j / N)));
      let o = vid(1, i, j);
      verts[o] = x; verts[o + 1] = y; verts[o + 2] = baseMm + reliefMm * h;
      o = vid(0, i, j);
      verts[o] = x; verts[o + 1] = y; verts[o + 2] = 0;
    }
  }

  const tris = [];
  const push = (a, b, c) => tris.push([a, b, c].flatMap((id) => [verts[id], verts[id + 1], verts[id + 2]]));
  const T = (i, j) => (1 * W * W + j * W + i) * 3;
  const B = (i, j) => (0 * W * W + j * W + i) * 3;

  // Top surface: two CCW tris per cell (normal +z).
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      push(T(i, j), T(i + 1, j), T(i + 1, j + 1));
      push(T(i, j), T(i + 1, j + 1), T(i, j + 1));
    }
  }
  // Bottom surface: reversed winding (normal -z).
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      push(B(i, j), B(i + 1, j + 1), B(i + 1, j));
      push(B(i, j), B(i, j + 1), B(i + 1, j + 1));
    }
  }
  // Skirt walls: boundary traversed CCW seen from +z so normals face out.
  for (let i = 0; i < N; i++) {           // y = 0 wall (outward -y)
    push(T(i, 0), B(i, 0), B(i + 1, 0));
    push(T(i, 0), B(i + 1, 0), T(i + 1, 0));
  }
  for (let j = 0; j < N; j++) {           // x = max wall (outward +x)
    push(T(N, j), B(N, j), B(N, j + 1));
    push(T(N, j), B(N, j + 1), T(N, j + 1));
  }
  for (let i = N; i > 0; i--) {           // y = max wall (outward +y)
    push(T(i, N), B(i, N), B(i - 1, N));
    push(T(i, N), B(i - 1, N), T(i - 1, N));
  }
  for (let j = N; j > 0; j--) {           // x = 0 wall (outward -x)
    push(T(0, j), B(0, j), B(0, j - 1));
    push(T(0, j), B(0, j - 1), T(0, j - 1));
  }
  return { triangles: tris, sizeMm, grid: N, baseMm, reliefMm };
}

// Encode triangles as a binary STL (little-endian): 80-byte header,
// uint32 count, then 50 bytes per facet (normal + 3 verts + attr).
export function encodeBinaryStl(triangles, { name = 'ChladniLoom relief' } = {}) {
  const count = triangles.length;
  const buf = new ArrayBuffer(84 + count * 50);
  const dv = new DataView(buf);
  const header = `ChladniLoom binary STL - ${name}`.slice(0, 79);
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i) & 0x7f);
  dv.setUint32(80, count, true);
  let off = 84;
  for (const t of triangles) {
    const n = triNormal(t);
    for (const v of n) { dv.setFloat32(off, v, true); off += 4; }
    for (let i = 0; i < 9; i++) { dv.setFloat32(off, t[i], true); off += 4; }
    dv.setUint16(off, 0, true); off += 2;
  }
  return buf;
}

// Decode a binary STL back into triangles (used by the audit and tests).
export function decodeBinaryStl(buf) {
  const ab = buf instanceof ArrayBuffer
    ? buf
    : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const dv = new DataView(ab);
  const count = dv.getUint32(80, true);
  const tris = [];
  let off = 84;
  for (let k = 0; k < count; k++) {
    const t = new Array(9);
    for (let i = 0; i < 12; i++) {
      const v = dv.getFloat32(off + i * 4, true);
      if (i >= 3) t[i - 3] = v; // skip stored normal, recompute if needed
    }
    t.storedNormal = [dv.getFloat32(off, true), dv.getFloat32(off + 4, true), dv.getFloat32(off + 8, true)];
    tris.push(t);
    off += 50;
  }
  return tris;
}

// One-call helper: heightFn -> binary STL ArrayBuffer + stats.
export function buildReliefStl(opts = {}) {
  const { triangles, ...meta } = buildReliefTriangles(opts);
  return { buffer: encodeBinaryStl(triangles, { name: opts.name || 'ChladniLoom relief' }), triangles, ...meta };
}

// Estimated filament mass for the solid volume (mm^3) at the given infill
// fraction and filament density (default PLA 1.24 g/cm^3).
export function filamentGrams(volumeMm3, { infill = 0.25, density = 1.24 } = {}) {
  return (volumeMm3 / 1000) * density * infill;
}
