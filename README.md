# ChladniLoom

An interactive acoustic-sculpture web studio. It simulates the physics of a
vibrating Chladni plate in real time, drives thousands of virtual sand grains
onto the nodal curves, and turns the resulting figures into fabrication
artifacts: pen-plotter/laser-cutter SVG and watertight binary STL relief
medallions for 3D printing. Companion modes cover circular plate eigenmodes,
Lissajous figures, damped harmonograph pendulums, and the Gielis superformula.
An optional WebAudio resonator plays the mathematically derived eigenmode
tone of the current plate.

Built for InnovArt 2027: Art and Technology Hack Day.

## Run

No build step, no dependencies, no external APIs. Serve the folder with any
static file server and open `index.html`:

```
npx serve .
# or
python3 -m http.server 8000
```

Then visit the printed URL. ES modules require http(s), so opening the file
directly with `file://` will not work.

## Features

- Real eigenmode field solver `Z(x,y) = a*cos(n*pi*x)*cos(m*pi*y) + b*cos(m*pi*x)*cos(n*pi*y)`
  for square plates plus Bessel radial-angular modes for circular plates.
- Deterministic sand-grain advection (8,000+ grains) with amplitude-gradient
  transport and material-driven excitation: brass, aluminum, spruce tonewood, glass.
- Marching-squares nodal contour extraction into clean vector polylines.
- Pen-plotter SVG export: real millimeter viewBox, `cut-border` and
  `engrave-nodal` layers, SHA-256 provenance stamp.
- Watertight 2-manifold binary STL relief medallion export (60x60 mm
  baseplate, raised nodal ridges, positive signed volume, zero open edges).
- Pure-tone WebAudio resonator (muted by default).
- Live telemetry: nodal coverage, mirror symmetry order, derived resonance
  in Hz, STL triangle count, estimated filament mass.
- One-click **Run 30s Judge Demo** proof: drives the deterministic sand engine
  through 30 virtual seconds on a brass `(4,7)` eigenmode and reports measured
  mean-amplitude migration, nodal coverage, resonance and a measured verdict.
- Eight curated scientific-art presets and full keyboard control.

## Repository layout

| Path | Purpose |
| --- | --- |
| `index.html`, `styles.css`, `src/app.js` | Studio UI and canvas renderer |
| `src/chladni-physics.js` | Eigenmode fields, materials, sand simulator, marching squares |
| `src/harmonic-modes.js` | Lissajous, harmonograph, superformula generators |
| `src/exporters.js` | SVG and binary STL exporters |
| `src/mesh-analysis.js` | Directed half-edge watertightness checker |
| `src/sha256.js` | Dependency-free SHA-256 for provenance stamps |
| `src/audio-synth.js` | Eigenmode frequency math + WebAudio resonator |
| `test/` | Node test suite (`npm test`, no dependencies) |
| `scripts/cdp-audit.mjs` | Headless Chromium CDP audit harness |


## Physics, numerical craft and runtime performance

- Circular modes use 15-digit Bessel zeros for `n = 0..8` and `s = 1..5`.
- `besselJ` combines the power series at small arguments with Miller backward
  recurrence in the high-cancellation range, so `J_n` stays accurate at the
  outer radial zeros instead of degrading to about `1e-8` there.
- Nodal coverage for circular plates is measured only over the physical disk,
  not over the square canvas corners outside the plate.
- Sand motion is deterministic for a seed. It combines amplitude-proportional
  agitation with a small drift down the discrete amplitude gradient, an
  effective model of vibrational transport that sharpens nodal lines quickly
  while keeping the random grain texture physical in feel.
- Resonance readouts are engineering estimates from the stated thin-plate
  scaling law and material constants, not bench measurements of a specific
  plate. The art pipeline uses the same field math as the telemetry.
- Cached heat and contour layers are reused across frames. When paused, the
  static frame repaints at one tenth of display rate instead of recomputing
  and drawing 8,000 identical grains sixty times per second.

## Honest fabrication status

The SVG and STL outputs are generated CAD artifacts, not physically validated
production parts. No medallion, plotter sheet, laser-cut plate, or acoustic
plate built from this exact repository has been fabricated or bench tested by
the author. Watertightness and manifold claims are computational mesh checks.
Resonance, filament mass and sand-transport numbers are model estimates. Before
cutting or printing, a human operator must inspect the exported geometry and
verify machine-specific material, thickness, speed, power, slicing and safety
settings.

## Verification

`npm test` runs dependency-free Node tests covering eigenmode identities,
full-precision Bessel zeros, recurrence behavior at high arguments, circular
rim nodality, deterministic sand transport, disk-masked coverage, SVG XML and
provenance integrity, binary STL structure, manifold edges, signed volume and
filament estimates.

`npm run audit` boots headless Chromium, drives real pointer input through all
presets and modes, downloads real SVG and STL artifacts into a throwaway temp
folder, verifies that nothing reaches the user's Downloads folder, captures
responsive screenshots, and fails on console errors or uncaught exceptions.

## Export contract

The SVG provenance hash binds both canonical parameters and quantized artwork
geometry. Two exports with identical visible geometry share a hash; changing a
control or the nodal geometry changes it. The STL exporter builds a closed
heightfield solid with a flat bottom and four skirt walls, then the test suite
round-trips the binary and verifies watertight directed half-edges.

## License

MIT. See `LICENSE`.
