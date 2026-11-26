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

// Bessel function of the first kind J_n(x). Small arguments use the power
// series; larger arguments use Miller's backward recurrence so cancellation
// near x = 20..27 does not cost digits in the high radial modes.
export function besselJ(n, x) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a non-negative integer');
  if (!Number.isFinite(x)) return NaN;
  if (x === 0) return n === 0 ? 1 : 0;
  const sign = x < 0 && n % 2 === 1 ? -1 : 1;
  const ax = Math.abs(x);
  return sign * (ax < 8 ? besselSeries(n, ax) : besselMiller(n, ax));
}

function besselSeries(n, x) {
  const half = x / 2;
  let term = Math.pow(half, n) / factorial(n);
  let sum = term;
  for (let k = 1; k < 120; k++) {
    term *= -(half * half) / (k * (n + k));
    sum += term;
    if (Math.abs(term) < 1e-18) break;
  }
  return sum;
}

function besselMiller(n, x) {
  const top = Math.max(n + 24, Math.ceil(x + 8 * Math.sqrt(x) + 24));
  const b = new Float64Array(top + 2);
  b[top] = 1e-300;
  for (let k = top; k >= 1; k--) b[k - 1] = (2 * k / x) * b[k] - b[k + 1];
  let norm = b[0];
  for (let k = 2; k <= top; k += 2) norm += 2 * b[k];
  return b[n] / norm;
}

function factorial(k) {
  let f = 1;
  for (let i = 2; i <= k; i++) f *= i;
  return f;
}

// First positive zeros of J_n for n = 0..8 (Abramowitz & Stegun table 9.5).
export const BESSEL_ZEROS = [
  [2.404825557695772, 5.520078110286311, 8.653727912911013, 11.791534439014281, 14.930917708487787],
  [3.831705970207512, 7.015586669815619, 10.173468135062722, 13.323691936314223, 16.470630050877634],
  [5.135622301840683, 8.417244140399864, 11.619841172149059, 14.795951782351260, 17.959819494987826],
  [6.380161895923983, 9.761023129981670, 13.015200721698434, 16.223466160318768, 19.409415226435012],
  [7.588342434503804, 11.064709488501185, 14.372536671617590, 17.615966049804832, 20.826932956962388],
  [8.771483815959954, 12.338604197466944, 15.700174079711671, 18.980133875179920, 22.217799896561267],
  [9.936109524217684, 13.589290170541217, 17.003819667816014, 20.320789213566506, 23.586084435581391],
  [11.086370019245084, 14.821268727013171, 18.287582832481725, 21.641541019848400, 24.934927887673023],
  [12.225092264004655, 16.037774190887710, 19.554536430997054, 22.945173131874618, 26.266814641176644],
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
  constructor({ count = 8000, seed = 1, fieldFn, excitation = 0.0025, damping = 0.92, jitter = 0.0006, drift = 0.000004, driftGrid = 64 } = {}) {
    if (typeof fieldFn !== 'function') throw new TypeError('fieldFn required');
    this.count = count;
    this.fieldFn = fieldFn;
    this.excitation = excitation;
    this.damping = damping;
    this.jitter = jitter;
    this.drift = drift;
    this.driftGrid = driftGrid;
    this._grad = null;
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

  setFieldFn(fieldFn) {
    if (typeof fieldFn !== 'function') throw new TypeError('fieldFn required');
    this.fieldFn = fieldFn;
    this._grad = null;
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
        if (this.drift > 0) {
          const g = this._gradientAt(x[i], y[i]);
          vx[i] -= g[0] * this.drift;
          vy[i] -= g[1] * this.drift;
        }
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

  _gradientGrid() {
    if (this._grad) return this._grad;
    const n = this.driftGrid;
    const w = n + 1;
    const amp = new Float64Array(w * w);
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) amp[j * w + i] = Math.abs(this.fieldFn(i / n, j / n)) || 0;
    }
    const gx = new Float64Array(w * w);
    const gy = new Float64Array(w * w);
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const il = Math.max(0, i - 1), ir = Math.min(n, i + 1);
        const jd = Math.max(0, j - 1), ju = Math.min(n, j + 1);
        gx[j * w + i] = (amp[j * w + ir] - amp[j * w + il]) * n / Math.max(1, ir - il);
        gy[j * w + i] = (amp[ju * w + i] - amp[jd * w + i]) * n / Math.max(1, ju - jd);
      }
    }
    this._grad = { n, w, gx, gy };
    return this._grad;
  }

  _gradientAt(x, y) {
    const { n, w, gx, gy } = this._gradientGrid();
    const i = Math.max(0, Math.min(n, Math.round(x * n)));
    const j = Math.max(0, Math.min(n, Math.round(y * n)));
    return [gx[j * w + i], gy[j * w + i]];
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
export function nodalCoverage(fieldFn, nx = 100, eps = 0.08, insideFn = null) {
  let hit = 0;
  let inside = 0;
  for (let j = 0; j <= nx; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = i / nx, y = j / nx;
      if (insideFn && !insideFn(x, y)) continue;
      inside++;
      if (Math.abs(fieldFn(x, y)) < eps) hit++;
    }
  }
  return inside === 0 ? 0 : hit / inside;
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
