import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const css = readFileSync(join(root, 'styles.css'), 'utf8');
const app = readFileSync(join(root, 'src/app.js'), 'utf8');

test('circular SVG export slug uses circular state fields', () => {
  assert.match(app, /circular-n\$\{state\.circN\}-s\$\{state\.circS\}/);
  assert.doesNotMatch(app, /circular-n\$\{state\.n\}-s\$\{state\.s\}/);
});

test('character shortcuts are scoped to the focusable canvas', () => {
  const canvas = (html.match(/<canvas[^>]*>/) || [''])[0];
  assert.match(canvas, /tabindex="0"/);
  assert.match(canvas, /aria-describedby="shortcut-keys"/);
  assert.match(app, /canvas\.addEventListener\('keydown'/);
  assert.doesNotMatch(app, /document\.addEventListener\('keydown'|window\.addEventListener\('keydown'/);
});

test('canvas keyboard focus has a visible outline', () => {
  assert.match(css, /canvas:focus-visible/);
});

test('portrait tablet widths stack the studio instead of squeezing the plate', () => {
  assert.match(css, /@media \(max-width: 900px\) \{[\s\S]*?\.studio \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(css, /@media \(max-width: 900px\) \{[\s\S]*?\.plinth \{ width: 100%; \}/);
});

test('interactive controls keep a 44px touch floor', () => {
  assert.match(css, /\.btn \{[\s\S]*?min-height: 44px/);
  assert.match(css, /\.mode-btn \{[\s\S]*?min-height: 44px/);
  assert.match(css, /\.preset-btn \{[\s\S]*?min-height: 44px/);
  assert.match(css, /\.row select \{[\s\S]*?min-height: 44px/);
  assert.match(css, /input\[type="range"\] \{[\s\S]*?height: 44px/);
  assert.match(css, /\.check \{[\s\S]*?min-height: 44px/);
});

test('control border token meets 3 to 1 non-text contrast', () => {
  const match = css.match(/--line-strong: rgba\(212, 180, 131, ([0-9.]+)\)/);
  assert.ok(match, 'line-strong token missing');
  const alpha = Number(match[1]);
  const fg = [212, 180, 131].map((v, i) => v * alpha + [19, 20, 24][i] * (1 - alpha));
  const lum = (rgb) => {
    const linear = rgb.map((v) => {
      const x = v / 255;
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const bgLum = lum([19, 20, 24]);
  const ratio = (lum(fg) + 0.05) / (bgLum + 0.05);
  assert.ok(ratio >= 3, `line-strong contrast ${ratio}`);
  assert.match(css, /\.row select \{[\s\S]*?border: 1px solid var\(--line-strong\)/);
  assert.match(css, /\.btn-quiet \{ border-color: var\(--line-strong\)/);
});

test('print stylesheet makes a light noninteractive fabrication sheet', () => {
  const print = css.slice(css.indexOf('@media print'));
  assert.match(print, /@page\s*\{[^}]*size:\s*letter/);
  assert.match(print, /\.topbar-actions,[\s\S]*?\.panel,[\s\S]*?display:\s*none !important/);
  assert.match(print, /#stage \{[\s\S]*?filter:\s*invert\(1\) hue-rotate\(180deg\)/);
  assert.match(print, /--ink: #17130c/);
  assert.match(print, /\.placard \{[\s\S]*?break-inside:\s*avoid/);
});

test('field edits replace the live sand field and invalidate its cached gradient', () => {
  assert.match(app, /if \(all\) \{[\s\S]{0,160}sand\.setFieldFn\(fieldFn\(\)\)/);
});

test('paused plate repaint is throttled instead of full-rate canvas churn', () => {
  assert.match(app, /lastPausedPaint/);
  assert.match(app, /now - lastPausedPaint >= 100/);
  assert.match(app, /if \(pausedPlate\) lastPausedPaint = now/);
});

test('dim parametric guide starts at the first curve point', () => {
  assert.match(app, /ctx\.moveTo\(trace\.pts\[0\]\[0\] \* W, trace\.pts\[0\]\[1\] \* H\);\s*for \(const \[x, y\] of trace\.pts\.slice\(1\)\)/);
});

test('fabrication outputs carry an explicit unvalidated prototype disclaimer', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(readme, /not physically validated\s+production parts/i);
  assert.match(readme, /has been fabricated or bench tested/i);
  assert.match(readme, /model estimates/i);
});
