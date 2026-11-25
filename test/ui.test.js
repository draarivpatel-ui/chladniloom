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
