# ChladniLoom demo video script

`demo/chladniloom-demo.mp4` - 1920x1080, 30 fps, h264 + aac voiceover, burned-in
captions with a companion `chladniloom-demo.srt`. Recorded by
`scripts/record-demo.mjs`, which replays `steps.json` against a live local
serve of this repo in a throwaway headless Chrome (empty profile, ephemeral
debug port, downloads routed into the run's temp dir). No network, no API
keys, no signed-in browser.

## Voiceover and beats

Voice: macOS `say`, Samantha at 170 wpm. `narration.txt` is the source;
`timing.json` maps each sentence to a start second, and `steps.json` anchors
UI actions to those marks (`at` steps) so cursor moves land on the words.

| Para | Beat | On screen |
| --- | --- | --- |
| 0 | Cold open | Stradivari Spruce (3,5) on the plinth, sand settling onto nodal curves, cursor glides over the plate then the wall label |
| 1 | Eigenmode controls | Real drags on `Mode m` (3 to 4) and `Mode n` (5 to 7); sand re-settles; cursor parks on the Resonance readout |
| 2 | Superposition | `Weight a` dragged 1.00 to 0.15 and back while `b` holds; contour redraws live |
| 3 | Material + tone | `Material` select spruce to brass, plate re-tints; `Eigenmode tone` clicked; Resonance readout shown |
| 4 | Circular Diatom | Preset 5 clicked; `Diameters n` dragged 6 to 4, `Circle s` 2 to 3; rosette rings rebuild |
| 5 | Companion modes | Preset 6 pendulum trace draws; preset 7 Lissajous knot; preset 8 Gielis star orchid |
| 6 | Fabrication exports | `Plotter SVG` and `Relief STL` clicked (downloads land in the run temp dir); cursor on STL triangles and filament telemetry |
| 7 | Engineering close | Preset 2 Brass Hex-Node (4,7) returns as the hero; keyboard legend shown; cursor rests on the title |

## Rebuild

```
node scripts/record-demo.mjs synth     # narration.wav, timing.json, captions.ass, .srt
node scripts/record-demo.mjs capture   # steps.json drive -> chladniloom-demo.mp4
node scripts/record-demo.mjs check     # ffprobe + volumedetect report
```

Temp files (Chrome profile, frames, TTS cache, downloads) live under
`CHLADNILOOM_DEMO_TMP` or a fresh mkdtemp dir and are always deleted on exit.
