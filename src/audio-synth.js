// Pure-tone WebAudio resonator. Frequencies come from the plate eigenmode
// math in chladni-physics.js plus Chladni's historical law f ~ (m + 2n)^2
// for the overtone series. No audio files; everything is synthesized.

import { resonanceHz, circularResonanceHz } from './chladni-physics.js';

// Chladni's law ratio between two square-plate eigenmodes:
// f(m2,n2) / f(m1,n1) = ((m2 + 2 n2) / (m1 + 2 n1))^2
export function chladniLawRatio(m1, n1, m2, n2) {
  return ((m2 + 2 * n2) / (m1 + 2 * n1)) ** 2;
}

// Partial series for a square mode: the fundamental plus the next three
// eigenmodes ordered by the Chladni-law frequency ladder.
export function squarePartials(m, n, count = 4) {
  const modes = [];
  for (let dm = 0; dm <= 2; dm++) {
    for (let dn = 0; dn <= 2; dn++) {
      if (dm === 0 && dn === 0) continue;
      if ((m + dm) >= 1 && (n + dn) >= 1) modes.push([m + dm, n + dn]);
    }
  }
  modes.sort((A, B) => (A[0] + 2 * A[1]) - (B[0] + 2 * B[1]));
  const out = [{ ratio: 1, mode: [m, n] }];
  for (const [mm, nn] of modes.slice(0, count - 1)) {
    out.push({ ratio: chladniLawRatio(m, n, mm, nn), mode: [mm, nn] });
  }
  return out;
}

// Musical interval partials for the pendulum/Lissajous modes: the two
// pendulum frequencies in their reduced p:q ratio, sounded together.
export function intervalPartials(p, q, base = 110) {
  let g = 1;
  for (let a = Math.max(p, q), b = Math.min(p, q); b;) { const t = b; b = a % b; a = t; g = a; }
  return {
    fundamental: base * (q / g),
    partials: [
      { freq: base * (p / g), ratio: p / q, gain: 0.8 },
      { freq: base * (q / g), ratio: 1, gain: 1 },
      { freq: base * (p / g) * 2, ratio: 2 * p / q, gain: 0.15 },
    ],
  };
}

// Symmetry partials for the Gielis mode: m harmonically spread tones.
export function superformulaPartials(m, base = 196) {
  const count = Math.max(2, Math.min(6, Math.round(Math.abs(m)) || 2));
  const partials = [];
  for (let k = 0; k < count; k++) {
    partials.push({ freq: base * (1 + k / count), ratio: 1 + k / count, gain: k === 0 ? 1 : 0.3 / k });
  }
  return { fundamental: base, partials };
}

// Resolve the audible frequency set for the current studio state.
// Returns { fundamental, partials: [{freq, ratio, gain}] }.
export function eigenmodeFrequencies({ mode, material, m, n, s = 1, circN = 2, p = 3, q = 2, sfM = 5 } = {}) {
  if (mode === 'lissajous' || mode === 'harmonograph') return intervalPartials(p, q);
  if (mode === 'superformula') return superformulaPartials(sfM);
  const fundamental = mode === 'circular'
    ? circularResonanceHz(material, circN, s)
    : resonanceHz(material, m, n);
  if (mode === 'circular') {
    // Radial overtones of the same angular family: s, s+1, s+2.
    const partials = [{ freq: fundamental, ratio: 1, gain: 1 }];
    for (let ds = 1; ds <= 2; ds++) {
      if (s + ds <= 5) {
        const f = circularResonanceHz(material, circN, s + ds);
        partials.push({ freq: f, ratio: f / fundamental, gain: 0.35 / ds });
      }
    }
    return { fundamental, partials };
  }
  const partials = squarePartials(m, n, 4).map(({ ratio }, i) => ({
    freq: fundamental * ratio, ratio, gain: i === 0 ? 1 : 0.3 / i,
  }));
  return { fundamental, partials };
}

// WebAudio resonator. Muted by default: the context is created lazily on the
// first user gesture, per autoplay policy.
export class PlateResonator {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.voices = [];
    this.playing = false;
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) throw new Error('WebAudio not supported');
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  // Play the eigenmode tone: fundamental + derived partials, exponential
  // decay envelope like a struck plate. Returns the fundamental Hz.
  play({ fundamental, partials }, { seconds = 4, level = 0.18 } = {}) {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') ctx.resume();
    this.stop();
    const t0 = ctx.currentTime + 0.02;
    for (const p of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = Math.min(p.freq, 14000);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(p.gain * level, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0004, t0 + seconds);
      osc.connect(g).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + seconds + 0.05);
      this.voices.push(osc);
    }
    this.master.gain.setTargetAtTime(1, t0, 0.01);
    this.playing = true;
    return fundamental;
  }

  stop() {
    if (this.master) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
    for (const o of this.voices) {
      try { o.stop(this.ctx.currentTime + 0.08); } catch { /* already stopped */ }
    }
    this.voices = [];
    this.playing = false;
  }
}
