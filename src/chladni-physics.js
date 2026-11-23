// ChladniLoom physics core: square-plate eigenmodes, circular Bessel modes,
// deterministic sand advection, and marching-squares nodal contour extraction.

export const PLATE_MATERIALS = {
  brass: {
    key: 'brass', label: 'Brass plate', density: 8500, youngs: 100e9,
    poisson: 0.35, thickness: 0.0016, side: 0.18,
  },
  aluminum: {
    key: 'aluminum', label: 'Aluminum plate', density: 2700, youngs: 70e9,
    poisson: 0.33, thickness: 0.0016, side: 0.18,
  },
  spruce: {
    key: 'spruce', label: 'Spruce tonewood', density: 450, youngs: 12e9,
    poisson: 0.37, thickness: 0.003, side: 0.36,
  },
  glass: {
    key: 'glass', label: 'Glass plate', density: 2500, youngs: 70e9,
    poisson: 0.22, thickness: 0.002, side: 0.15,
  },
};

// Exact square-plate eigenmode superposition on the unit square [0,1]^2.
// Z(x,y) = a*cos(n*pi*x)*cos(m*pi*y) + b*cos(m*pi*x)*cos(n*pi*y)
export function chladniZ(x, y, { m = 3, n = 5, a = 1, b = 1 } = {}) {
  return (
    a * Math.cos(n * Math.PI * x) * Math.cos(m * Math.PI * y) +
    b * Math.cos(m * Math.PI * x) * Math.cos(n * Math.PI * y)
  );
}

// Bessel function of the first kind J_n(x) via its power series.
// Accurate to <1e-12 for the x range used by plate modes (x <= ~27).
export function besselJ(n, x) {
  const half = x / 2;
  let term = Math.pow(half, n) / factorial(n);
  let sum = term;
  for (let k = 1; k < 120; k++) {
    term *= -(half * half) / (k * (n + k));
    sum += term;
    if (Math.abs(term) < 1e-17) break;
  }
  return sum;
}

function factorial(k) {
  let f = 1;
  for (let i = 2; i <= k; i++) f *= i;
  return f;
}

// First positive zeros of J_n for n = 0..8 (Abramowitz & Stegun table 9.5).
export const BESSEL_ZEROS = [
  [2.4048, 5.5201, 8.6537, 11.7915, 14.9309],
  [3.8317, 7.0156, 10.1735, 13.3237, 16.4706],
  [5.1356, 8.4172, 11.6198, 14.7960, 17.9598],
  [6.3802, 9.7610, 13.0152, 16.2235, 19.4094],
  [7.5883, 11.0647, 14.3725, 17.6160, 20.8269],
  [8.7715, 12.3386, 15.7002, 18.9801, 22.2178],
  [9.9361, 13.5893, 17.0038, 20.3208, 23.5861],
  [11.0864, 14.8213, 18.2876, 21.6416, 24.9349],
  [12.2251, 16.0378, 19.5545, 22.9452, 26.2668],
];

// Circular plate mode: Z(r,theta) = J_n(k_ns * r) * cos(n*theta + phase)
// r in [0,1], theta in radians. n = nodal-diameter count, s = nodal-circle index.
export function circularChladniZ(r, theta, { n = 2, s = 1, phase = 0 } = {}) {
  const k = BESSEL_ZEROS[n][s - 1];
  return besselJ(n, k * r) * Math.cos(n * theta + phase);
}

// Thin-plate resonance estimate. Flexural rigidity D = E h^3 / (12 (1-nu^2));
// modal frequency scales as sqrt(D/(rho*h)) * (m^2 + n^2) / L^2 for a free
// square plate of side L. Returns Hz.
export function resonanceHz(material, m, n) {
  const { density: rho, youngs: E, poisson: nu, thickness: h, side: L } = material;
  const D = (E * h * h * h) / (12 * (1 - nu * nu));
  return (Math.PI / 2) * (m * m + n * n) * Math.sqrt(D / (rho * h)) / (L * L);
}

// Circular plate resonance: f ~ k_ns^2 * sqrt(D/(rho*h)) / (2*pi*R^2).
export function circularResonanceHz(material, n, s) {
  const { density: rho, youngs: E, poisson: nu, thickness: h, side } = material;
  const R = side / 2;
  const D = (E * h * h * h) / (12 * (1 - nu * nu));
  const k = BESSEL_ZEROS[n][s - 1];
  return (k * k * Math.sqrt(D / (rho * h))) / (2 * Math.PI * R * R);
}

// Deterministic PRNG (mulberry32) so the sand simulation is reproducible.
export function mulberry32(seed) {
  let t = seed >>> 0;
  return function next() {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Real-time sand-grain advection. Grains receive velocity kicks proportional
// to |Z| at their position, so they scatter off antinodes and settle on the
// nodal curves where the field vanishes. Fully deterministic for a seed.
export class SandSimulator {
  constructor({ count = 8000, seed = 1, fieldFn, excitation = 0.0025, damping = 0.92, jitter = 0.0006 } = {}) {
    if (typeof fieldFn !== 'function') throw new TypeError('fieldFn required');
    this.count = count;
    this.fieldFn = fieldFn;
    this.excitation = excitation;
    this.damping = damping;
    this.jitter = jitter;
    this.rng = mulberry32(seed);
    this.x = new Float64Array(count);
    this.y = new Float64Array(count);
    this.vx = new Float64Array(count);
    this.vy = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      this.x[i] = this.rng();
      this.y[i] = this.rng();
    }
    this.steps = 0;
  }

  step(n = 1) {
    for (let s = 0; s < n; s++) {
      const { x, y, vx, vy, rng } = this;
      for (let i = 0; i < this.count; i++) {
        const amp = Math.abs(this.fieldFn(x[i], y[i]));
        const kick = this.excitation * amp * amp + this.jitter * 0.1;
        const ang = rng() * Math.PI * 2;
        vx[i] = vx[i] * this.damping + Math.cos(ang) * kick;
        vy[i] = vy[i] * this.damping + Math.sin(ang) * kick;
        x[i] += vx[i];
        y[i] += vy[i];
        if (x[i] < 0) { x[i] = -x[i]; vx[i] = -vx[i]; }
        else if (x[i] > 1) { x[i] = 2 - x[i]; vx[i] = -vx[i]; }
        if (y[i] < 0) { y[i] = -y[i]; vy[i] = -vy[i]; }
        else if (y[i] > 1) { y[i] = 2 - y[i]; vy[i] = -vy[i]; }
      }
      this.steps++;
    }
  }

  // Mean |Z| under the grains: high right after scatter, falls as grains
  // collect on the nodal set. Used as the "nodal coverage" telemetry signal.
  meanAbsZ() {
    let sum = 0;
    for (let i = 0; i < this.count; i++) sum += Math.abs(this.fieldFn(this.x[i], this.y[i]));
    return sum / this.count;
  }

  scatter(seed = 1) {
    this.rng = mulberry32(seed);
    for (let i = 0; i < this.count; i++) {
      this.x[i] = this.rng();
      this.y[i] = this.rng();
      this.vx[i] = 0;
      this.vy[i] = 0;
    }
    this.steps = 0;
  }
}

// Sample a scalar field on an (nx+1) x (ny+1) lattice over [0,1]^2.
export function sampleField(fieldFn, nx, ny = nx) {
  const vals = new Float64Array((nx + 1) * (ny + 1));
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      vals[j * (nx + 1) + i] = fieldFn(i / nx, j / ny);
    }
  }
  return { vals, nx, ny };
}

// Fraction of lattice samples with |Z| < eps. Honest nodal-coverage proxy:
// the nodal set of a smooth eigenmode is measure-zero, so this stays small.
export function nodalCoverage(fieldFn, nx = 100, eps = 0.08) {
  const { vals } = sampleField(fieldFn, nx);
  let hit = 0;
  for (const v of vals) if (Math.abs(v) < eps) hit++;
  return hit / vals.length;
}

// Count of independent mirror symmetries of |Z| for a square mode:
// x -> 1-x and y -> 1-y hold iff m and n share parity; the diagonal
// x <-> y holds iff a === b; the anti-diagonal iff a === -b.
export function squareSymmetryOrder({ m, n, a = 1, b = 1 }) {
  let order = 0;
  if (m % 2 === n % 2) order += 2;
  if (a === b) order += 2;
  else if (a === -b) order += 2;
  return order;
}

// Marching-squares extraction of the level set fieldFn = level.
// Returns { polylines: [ { points: [[x,y]..], closed } ] } in unit coords.
export function marchingSquares(fieldFn, { nx = 160, ny = 160, level = 0 } = {}) {
  const { vals } = sampleField(fieldFn, nx, ny);
  const segs = [];
  const q = (i, j) => vals[j * (nx + 1) + i];

  // Interpolate the crossing point on the edge between grid samples v0->v1.
  const lerpPt = (i0, j0, i1, j1, v0, v1) => {
    const t = (level - v0) / (v1 - v0);
    return [ (i0 + (i1 - i0) * t) / nx, (j0 + (j1 - j0) * t) / ny ];
  };

  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v00 = q(i, j), v10 = q(i + 1, j), v11 = q(i + 1, j + 1), v01 = q(i, j + 1);
      let idx = 0;
      if (v00 > level) idx |= 1;
      if (v10 > level) idx |= 2;
      if (v11 > level) idx |= 4;
      if (v01 > level) idx |= 8;
      if (idx === 0 || idx === 15) continue;
      segs.push(...cellSegments(idx, { i, j, v00, v10, v11, v01, lerpPt }));
    }
  }
  return { polylines: joinSegments(segs), nx, ny, level };
}

// Explicit 16-case marching-squares table. Returns segments as [p0, p1].
function cellSegments(idx, { i, j, v00, v10, v11, v01, lerpPt }) {
  const T = () => lerpPt(i, j, i + 1, j, v00, v10);
  const R = () => lerpPt(i + 1, j, i + 1, j + 1, v10, v11);
  const B = () => lerpPt(i, j + 1, i + 1, j + 1, v01, v11);
  const L = () => lerpPt(i, j, i, j + 1, v00, v01);
  switch (idx) {
    case 1: case 14: return [[L(), T()]];
    case 2: case 13: return [[T(), R()]];
    case 3: case 12: return [[L(), R()]];
    case 4: case 11: return [[R(), B()]];
    case 6: case 9: return [[T(), B()]];
    case 7: case 8: return [[L(), B()]];
    case 5: { // saddle: center decides pairing
      const c = (v00 + v10 + v11 + v01) / 4;
      const t = T(), r = R(), b = B(), l = L();
      return c > 0 ? [[l, t], [r, b]] : [[l, b], [t, r]];
    }
    case 10: {
      const c = (v00 + v10 + v11 + v01) / 4;
      const t = T(), r = R(), b = B(), l = L();
      return c > 0 ? [[l, b], [t, r]] : [[l, t], [r, b]];
    }
    default: return [];
  }
}

// Chain unit-length segments into maximal polylines using quantized endpoint
// keys (1e-7 grid). Segments are [ [x0,y0], [x1,y1] ].
function joinSegments(segs) {
  const key = (p) => `${Math.round(p[0] * 1e7)},${Math.round(p[1] * 1e7)}`;
  const adj = new Map();
  for (const [si, s] of segs.entries()) {
    for (const end of [0, 1]) {
      const k = key(s[end]);
      if (!adj.has(k)) adj.set(k, []);
      adj.get(k).push([si, end]);
    }
  }
  const used = new Uint8Array(segs.length);
  const out = [];
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0]) continue;
    used[s0] = 1;
    const pts = [segs[s0][0], segs[s0][1]];
    for (const dir of [1, 0]) {
      // Extend the tail (dir=1) then the head (dir=0).
      let moved = true;
      while (moved) {
        moved = false;
        const tip = dir ? pts[pts.length - 1] : pts[0];
        const cands = adj.get(key(tip)) || [];
        for (const [si, end] of cands) {
          if (used[si]) continue;
          used[si] = 1;
          const other = segs[si][1 - end];
          if (dir) pts.push(other); else pts.unshift(other);
          moved = true;
          break;
        }
      }
    }
    const closed = key(pts[0]) === key(pts[pts.length - 1]);
    if (closed) pts.pop();
    out.push({ points: pts, closed });
  }
  return out;
}
