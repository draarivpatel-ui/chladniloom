// Harmonic companion modes: Lissajous figures, damped dual-pendulum
// harmonographs, and the Gielis superformula. All curves are returned as
// unit-square coordinates so they share the SVG/STL pipeline with the
// Chladni contours.

// Lissajous curve x = sin(p t + phase), y = sin(q t), t in [0, 2*pi].
// For coprime p:q the curve is closed and has exactly the classic knot.
export function lissajousPoint(t, { p = 3, q = 2, phase = 0 } = {}) {
  return [
    0.5 + 0.48 * Math.sin(p * t + phase),
    0.5 + 0.48 * Math.sin(q * t),
  ];
}

// Closed when p/q is rational and the phase drift is periodic; for integer
// p, q the curve always closes at t = 2*pi regardless of phase.
export function lissajousPeriod({ p = 3, q = 2 }) {
  const g = gcd(p, q);
  const p2 = p / g, q2 = q / g;
  // x completes p2 cycles, y completes q2 cycles in t = 2*pi
  return { period: 2 * Math.PI, lobes: p2, verticals: q2 };
}

export function lissajousPolyline({ p = 3, q = 2, phase = 0, samples = 1200 } = {}) {
  const pts = [];
  for (let i = 0; i <= samples; i++) {
    pts.push(lissajousPoint((i / samples) * 2 * Math.PI, { p, q, phase }));
  }
  return [{ points: pts, closed: true }];
}

// Harmonograph: two damped pendulums per axis.
// x = A1 sin(f1 t + phi1) e^{-d1 t} + A2 sin(f2 t + phi2) e^{-d2 t}
// y = A3 sin(f3 t + phi3) e^{-d3 t} + A4 sin(f4 t + phi4) e^{-d4 t}
// The classic "ratio" machine sets f1 = f3 = p, f2 = f4 = q with a phase
// offset phi between the axes, tracing a decaying Lissajous p:q.
export function harmonographPoint(t, {
  p = 3, q = 2, phase = Math.PI / 2,
  d1 = 0.012, d2 = 0.014, d3 = 0.012, d4 = 0.014,
  a1 = 0.5, a2 = 0.5, a3 = 0.5, a4 = 0.5,
  phi1 = 0, phi2 = 0, phi3 = 0, phi4 = 0,
} = {}) {
  const x = a1 * Math.sin(p * t + phi1) * Math.exp(-d1 * t) +
            a2 * Math.sin(q * t + phi2) * Math.exp(-d2 * t);
  const y = a3 * Math.sin(p * t + phase + phi3) * Math.exp(-d3 * t) +
            a4 * Math.sin(q * t + phase + phi4) * Math.exp(-d4 * t);
  return [0.5 + 0.45 * x, 0.5 + 0.45 * y];
}

export function harmonographPolyline({ turns = 40, samplesPerTurn = 60, ...cfg } = {}) {
  const total = turns * samplesPerTurn;
  const pts = [];
  for (let i = 0; i <= total; i++) {
    pts.push(harmonographPoint((i / samplesPerTurn) * 2 * Math.PI, cfg));
  }
  return [{ points: pts, closed: false }];
}

// Decay envelope: fraction of initial amplitude remaining at time t.
export function harmonographEnvelope(t, { d = 0.012 } = {}) {
  return Math.exp(-d * t);
}

// Gielis superformula radius:
// r(theta) = ( |cos(m theta/4)/a|^n2 + |sin(m theta/4)/b|^n3 )^(-1/n1)
export function superformulaRadius(theta, {
  m = 5, a = 1, b = 1, n1 = 2, n2 = 7, n3 = 7,
} = {}) {
  const c = Math.abs(Math.cos((m * theta) / 4) / a) ** n2;
  const s = Math.abs(Math.sin((m * theta) / 4) / b) ** n3;
  const sum = c + s;
  if (sum === 0) return 0;
  return Math.pow(sum, -1 / n1);
}

// m-fold rotational symmetry of the superformula shape.
export function superformulaSymmetry(m) {
  return Math.abs(Math.round(m));
}

export function superformulaPolyline({ samples = 1440, scale = 0.46, ...cfg } = {}) {
  // Normalize: find rmax then scale so the shape fits the unit square.
  let rmax = 0;
  const radii = new Float64Array(samples);
  for (let i = 0; i < samples; i++) {
    const th = (i / samples) * 2 * Math.PI;
    radii[i] = superformulaRadius(th, cfg);
    if (radii[i] > rmax) rmax = radii[i];
  }
  if (rmax === 0) rmax = 1;
  const pts = [];
  for (let i = 0; i <= samples; i++) {
    const th = (i / samples) * 2 * Math.PI;
    const r = (superformulaRadius(th, cfg) / rmax) * scale;
    pts.push([0.5 + r * Math.cos(th), 0.5 + r * Math.sin(th)]);
  }
  return [{ points: pts, closed: true }];
}

// Radial heightfield from the superformula for the STL medallion: the
// normalized radius r/rmax at the vertex's polar angle becomes relief height.
export function superformulaHeightFn(cfg = {}) {
  let rmax = 0;
  for (let i = 0; i < 720; i++) {
    const r = superformulaRadius((i / 720) * 2 * Math.PI, cfg);
    if (r > rmax) rmax = r;
  }
  if (rmax === 0) rmax = 1;
  return (u, v) => {
    const dx = u - 0.5, dy = v - 0.5;
    const rho = Math.hypot(dx, dy);
    const theta = Math.atan2(dy, dx);
    const r = superformulaRadius(theta, cfg) / rmax;
    // Ridge where the superformula boundary passes: peak at rho = r*0.46.
    const d = Math.abs(rho - r * 0.46);
    return Math.exp(-(d * d) / (2 * 0.02 * 0.02));
  };
}

function gcd(a, b) {
  a = Math.abs(a); b = Math.abs(b);
  while (b) { const t = b; b = a % b; a = t; }
  return a || 1;
}
