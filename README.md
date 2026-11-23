# ChladniLoom

An interactive acoustic-sculpture web studio. It simulates the physics of a
vibrating Chladni plate in real time, drives thousands of virtual sand grains
onto the nodal curves, and turns the resulting figures into fabrication-ready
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
- Deterministic sand-grain advection (8,000+ grains) with material-driven
  excitation: brass, aluminum, spruce tonewood, glass.
- Marching-squares nodal contour extraction into clean vector polylines.
- Pen-plotter SVG export: real millimeter viewBox, `cut-border` and
  `engrave-nodal` layers, SHA-256 provenance stamp.
- Watertight 2-manifold binary STL relief medallion export (60x60 mm
  baseplate, raised nodal ridges, positive signed volume, zero open edges).
- Pure-tone WebAudio resonator (muted by default).
- Live telemetry: nodal coverage, mirror symmetry order, derived resonance
  in Hz, STL triangle count, estimated filament mass.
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

## License

MIT. See `LICENSE`.
