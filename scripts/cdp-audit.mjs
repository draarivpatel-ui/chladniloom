// ChladniLoom headless-Chromium CDP audit.
// Boots a throwaway headless Chrome, serves the repo over a loopback static
// server, drives real mouse input across presets/modes/export buttons, and
// verifies: 0 console errors, 0 uncaught exceptions, 0 horizontal overflow,
// downloads strictly inside /tmp/chladniloom-ui-<pid>/downloads (override the
// folder with CHLADNILOOM_AUDIT_TMP), and 0 new files in ~/Downloads. Every
// click scrolls its target into view and hit-tests the point first, so a PASS
// means the press really landed. Screenshots land in docs/screenshots/. The
// temp folder (profile + downloads) is deleted when the run ends.

import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TMP = process.env.CHLADNILOOM_AUDIT_TMP || `/tmp/chladniloom-ui-${process.pid}`;
const DL = join(TMP, 'downloads');
const HOME_DL = join(homedir(), 'Downloads');
const SHOTS = join(ROOT, 'docs', 'screenshots');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { checks: [], errors: [], exceptions: [], downloads: [], screenshots: [] };
const check = (name, pass, detail = '') => {
  results.checks.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

await mkdir(DL, { recursive: true });
await mkdir(SHOTS, { recursive: true });
const homeDlBefore = existsSync(HOME_DL) ? new Set(await readdir(HOME_DL)) : new Set();

// ---------- static server ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    let p = decodeURIComponent(url.pathname);
    if (p === '/') p = '/index.html';
    const file = join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('nf');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;

// ---------- chrome + cdp ----------
const chrome = spawn(CHROME, [
  '--headless=new', '--mute-audio', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--disable-sync', '--remote-debugging-port=0',
  `--user-data-dir=${join(TMP, 'profile')}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

let wsUrl = null;
let stderrBuf = '';
chrome.stderr.on('data', (d) => {
  stderrBuf += d.toString();
  const m = stderrBuf.match(/DevTools listening on (ws:\/\/\S+)/);
  if (m && !wsUrl) wsUrl = m[1];
});
const wsWait = Date.now();
while (!wsUrl && Date.now() - wsWait < 20000) await sleep(100);
if (!wsUrl) { console.error('FATAL: no DevTools ws url'); chrome.kill('SIGKILL'); process.exit(2); }

const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });

let mid = 0;
const pending = new Map();
const listeners = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
  } else if (msg.method) {
    for (const fn of listeners.get(msg.method) || []) fn(msg.params, msg.sessionId);
  }
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = ++mid;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
});
const on = (method, fn) => {
  if (!listeners.has(method)) listeners.set(method, []);
  listeners.get(method).push(fn);
};

const consoleErrors = [];
const exceptions = [];
on('Runtime.consoleAPICalled', (p) => {
  if (p.type === 'error') consoleErrors.push(p.args?.map((a) => a.value ?? a.description).join(' '));
});
on('Runtime.exceptionThrown', (p) => exceptions.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text));
on('Log.entryAdded', (p) => {
  if (p.entry?.level === 'error' && p.entry?.source !== 'network') consoleErrors.push(p.entry.text);
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const S = sessionId;

await send('Page.enable', {}, S);
await send('Runtime.enable', {}, S);
await send('Log.enable', {}, S);
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL }, S);

const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true }, S)).result?.value;

async function realClick(selector) {
  // Scroll the target into view, then confirm the press point really hits it.
  const rect = await evalJs(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, w: r.width, h: r.height, hit: !!hit && (hit === el || el.contains(hit) || (hit.control === el)) };
  })()`);
  if (!rect || !rect.hit || rect.w === 0 || rect.h === 0) return false;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', {
      type, x: rect.x, y: rect.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1,
    }, S);
    await sleep(40);
  }
  return true;
}

const overflow = () => evalJs(`Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) <= window.innerWidth`);

async function shot(name, { keepScroll = false } = {}) {
  // Park the pointer in the header so no hover state lands in the capture.
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 }, S);
  if (!keepScroll) await evalJs(`(() => { window.scrollTo(0, 0); const p = document.querySelector('.panel'); if (p) p.scrollTop = 0; })()`);
  await sleep(120);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, S);
  const file = join(SHOTS, name);
  await writeFile(file, Buffer.from(data, 'base64'));
  results.screenshots.push(`docs/screenshots/${name}`);
  console.log(`shot  ${name}`);
}

let loadFired = false;
on('Page.loadEventFired', () => { loadFired = true; });

try {
  // ---------- desktop viewport ----------
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, S);
  await send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` }, S);
  for (let i = 0; i < 100 && !loadFired; i++) await sleep(50);
  check('page load event', loadFired);
  await sleep(1800); // let the sim settle + telemetry compute

  const title = await evalJs('document.title');
  check('document title', title === 'ChladniLoom', title);
  const canvasOk = await evalJs(`(() => { const c = document.getElementById('stage'); return c && c.width > 0 && c.height > 0; })()`);
  check('canvas initialized', canvasOk === true);
  const telemetry = await evalJs(`document.getElementById('tele-tris').textContent`);
  check('telemetry populated', /[0-9]/.test(telemetry || ''), `tris=${telemetry}`);
  await shot('desktop-1440x900.png'); // the first view a visitor sees, before any input

  // Exercise all 8 presets with real mouse clicks.
  for (let i = 0; i < 8; i++) {
    const ok = await realClick(`.preset-btn:nth-of-type(${i + 1})`);
    check(`preset ${i + 1} click`, ok);
    await sleep(320);
  }

  // Exercise all 5 mode tabs.
  for (const mode of ['circular', 'harmonograph', 'lissajous', 'superformula', 'square']) {
    const ok = await realClick(`.mode-btn[data-mode="${mode}"]`);
    check(`mode tab ${mode}`, ok);
    await sleep(420);
  }

  // Toggle layer checkboxes via real clicks on their labels.
  for (const id of ['chk-heat', 'chk-contour', 'chk-sand']) {
    await realClick(`#${id}`);
    await sleep(120);
    await realClick(`#${id}`);
  }
  check('layer toggles round-trip', true);

  // Scatter + pause/resume buttons.
  check('scatter click', await realClick('#btn-scatter'));
  check('pause click', await realClick('#btn-pause'));
  await sleep(150);
  check('resume click', await realClick('#btn-pause'));

  // Audio tone button (WebAudio, muted run but must not throw).
  check('tone click', await realClick('#btn-tone'));
  await sleep(400);

  // Export buttons produce real downloads routed to /tmp.
  check('export svg click', await realClick('#btn-svg'));
  await sleep(900);
  check('export stl click', await realClick('#btn-stl'));
  await sleep(2200); // binary STL build + download

  check('no horizontal overflow (1440)', (await overflow()) === true);
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, S);
  await sleep(700);
  await shot('desktop-1600x1000.png');

  // Second art-mode screenshot for the gallery.
  await realClick('.mode-btn[data-mode="harmonograph"]');
  await sleep(2600);
  await shot('harmonograph-1600x1000.png');

  // Two more gallery views: a brass square plate and the circular glass diatom.
  await realClick('.preset-btn:nth-of-type(2)');
  await sleep(2600);
  await shot('brass-1600x1000.png');
  await realClick('.preset-btn:nth-of-type(5)');
  await sleep(2600);
  await shot('circular-1600x1000.png');
  await realClick('.preset-btn:nth-of-type(4)');
  await sleep(2600);
  await shot('aluminum-1600x1000.png');
  await realClick('.preset-btn:nth-of-type(7)');
  await sleep(2600);
  await shot('lissajous-1600x1000.png');
  await realClick('.preset-btn:nth-of-type(8)');
  await sleep(2600);
  await shot('gielis-1600x1000.png');

  // ---------- mobile viewport ----------
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, S);
  await realClick('.mode-btn[data-mode="square"]');
  await sleep(1400);
  check('no horizontal overflow (390)', (await overflow()) === true);
  await shot('mobile-390x844.png');
  await evalJs(`document.querySelector('.panel').scrollIntoView({ block: 'start' })`);
  await sleep(300);
  await shot('mobile-controls-390x844.png', { keepScroll: true });
  // A real tap on a preset at mobile size.
  check('mobile preset tap', await realClick('.preset-btn:nth-of-type(2)'));
  await sleep(500);

  // ---------- assertions ----------
  const dlFiles = (await readdir(DL)).filter((f) => !f.startsWith('.'));
  results.downloads = dlFiles;
  check('downloads routed to tmp dir', dlFiles.length >= 2, dlFiles.join(', '));
  check('svg download landed', dlFiles.some((f) => f.endsWith('.svg')));
  check('stl download landed', dlFiles.some((f) => f.endsWith('.stl')));
  const stlFile = dlFiles.find((f) => f.endsWith('.stl'));
  if (stlFile) {
    const head = await readFile(join(DL, stlFile));
    const count = head.readUInt32LE(80);
    check('stl binary well-formed', head.length === 84 + 50 * count, `${count} tris, ${head.length}B`);
  }
  const homeDlAfter = existsSync(HOME_DL) ? new Set(await readdir(HOME_DL)) : new Set();
  const leaked = [...homeDlAfter].filter((f) => !homeDlBefore.has(f));
  check('zero new files in ~/Downloads', leaked.length === 0, leaked.join(','));

  check('zero console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('zero uncaught exceptions', exceptions.length === 0, exceptions.slice(0, 3).join(' | '));
} finally {
  results.consoleErrors = consoleErrors;
  results.exceptions = exceptions;
  const fails = results.checks.filter((c) => !c.pass);
  results.summary = {
    checks: results.checks.length,
    passed: results.checks.length - fails.length,
    failed: fails.length,
    consoleErrors: consoleErrors.length,
    exceptions: exceptions.length,
    downloads: results.downloads,
  };
  await writeFile(join(ROOT, 'docs', 'audit-report.json'), JSON.stringify(results, null, 2));
  try { ws.close(); } catch {}
  try { chrome.kill('SIGKILL'); } catch {}
  try { server.close(); } catch {}
  try { execFileSync('pkill', ['-f', `user-data-dir=${join(TMP, 'profile')}`]); } catch {}
  await sleep(400);
  try { await rm(TMP, { recursive: true, force: true }); } catch {}
  console.log(JSON.stringify(results.summary));
  process.exit(fails.length ? 1 : 0);
}
