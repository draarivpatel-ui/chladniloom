#!/usr/bin/env node
// record-demo.mjs - deterministic narrated demo capture for ChladniLoom.
//
//   node scripts/record-demo.mjs synth     narration.txt -> narration.wav,
//                                          timing.json, captions.ass,
//                                          chladniloom-demo.srt
//   node scripts/record-demo.mjs capture   serve + headless Chrome drive ->
//                                          chladniloom-demo.mp4
//   node scripts/record-demo.mjs all       synth (if stale) then capture
//   node scripts/record-demo.mjs check     ffprobe report on the mp4
//
// Voiceover uses a local OmniVoice clone (mlx-community/OmniVoice-bf16,
// voice-ref.wav + voice-ref.txt) via scripts/omnivoice_say.py - never macOS
// `say`. No API keys, no network. The video
// is recorded by a throwaway headless Chrome with an empty profile inside
// CHLADNILOOM_DEMO_TMP (default: a fresh mkdtemp dir that is always deleted).
// It never touches a signed-in browser, routes SVG/STL downloads into the
// temp dir instead of ~/Downloads, and aborts if the page navigates off the
// demo origin.
//
// steps.json vocabulary (times in ms unless noted):
//   { "do": "at", "s": 12.5 }            wait until 12.5 s after record start
//   { "do": "at", "mark": "2.1" }        wait until sentence para 2 sent 1
//                                        starts (resolved via demo/timing.json)
//   { "do": "at", "mark": "end" }        wait until narration end
//   { "do": "wait", "ms": 1500 }
//   { "do": "move", "selector": "#x", "ms": 700 }
//   { "do": "click", "selector": "#x" }
//   { "do": "drag", "selector": "#rng-m", "to": 4 }   real mouse drag on a range
//   { "do": "select", "selector": "#sel-material", "value": "brass" }
//   { "do": "type", "selector": "#x", "text": "hi", "cps": 16 }
//   { "do": "key", "key": "ArrowDown" }
//   { "do": "eval", "js": "..." }
//
// `drag` performs a real Input.dispatchMouseEvent press-glide-release on the
// slider thumb, then lands the exact target value through the input event if
// track geometry left it off by a step. `select` focuses the element and
// drives the real change handler (native popup does not render headless).

import { spawn, execFileSync, execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, linkSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEMO = join(ROOT, 'demo');
const NARRATION_TXT = join(DEMO, 'narration.txt');
const NARRATION_WAV = join(DEMO, 'narration.wav');
const TIMING_JSON = join(DEMO, 'timing.json');
const CAPTIONS_ASS = join(DEMO, 'captions.ass');
const OUT_SRT = join(DEMO, 'chladniloom-demo.srt');
const OUT_MP4 = join(DEMO, 'chladniloom-demo.mp4');
const STEPS_JSON = join(DEMO, 'steps.json');
const STEPS_MD = join(DEMO, 'SCRIPT.md');

const OMNI_PY = process.env.CHLADNILOOM_OMNI_PY || join(homedir(), 'mlx-audio-venv', 'bin', 'python');
const OMNI_HELPER = join(ROOT, 'scripts', 'omnivoice_say.py');
const OMNI_SEED = Number(process.env.CHLADNILOOM_OMNI_SEED || 1);
const ATEMPO = Number(process.env.CHLADNILOOM_ATEMPO || 1.03); // pace factor so the video stays <= 180 s
const SR = 24000;
const LEAD = 0.6, GAP_SENT = 0.3, GAP_PARA = 0.75, TAIL = 1.0;
const FPS = 30, W = 1920, H = 1080;

const work = process.env.CHLADNILOOM_DEMO_TMP || mkdtempSync(join(tmpdir(), 'chladniloom-demo-'));
mkdirSync(work, { recursive: true });
process.on('exit', () => rmSync(work, { recursive: true, force: true }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- synth ---------------------------------------------------------

function parseNarration(text) {
  const paras = [];
  for (const raw of text.split(/\n\s*\n/)) {
    const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length) paras.push(lines);
  }
  return paras;
}

async function afDuration(file) {
  const { stdout } = await run('afinfo', [file]);
  const m = stdout.match(/estimated duration:\s*([\d.]+)/);
  if (!m) throw new Error(`afinfo could not read duration of ${file}`);
  return Number(m[1]);
}

async function synth() {
  const paras = parseNarration(readFileSync(NARRATION_TXT, 'utf8'));
  const cache = process.env.CHLADNILOOM_TTS_CACHE || join(work, 'tts');
  mkdirSync(cache, { recursive: true });
  const units = [];
  for (let p = 0; p < paras.length; p++)
    for (let s = 0; s < paras[p].length; s++)
      units.push({ id: `s${p}-${s}`, text: paras[p][s], para: p, sent: s });
  // One OmniVoice batch job covers every missing sentence (one model load).
  // A unit is synthesised only when neither its normalised wav nor its raw
  // model-rate src.wav already sits in the cache.
  const missing = units.filter((u) => !existsSync(join(cache, `${u.id}.wav`)) && !existsSync(join(cache, `${u.id}.src.wav`)));
  if (missing.length) {
    const job = join(work, 'omnivoice-job.json');
    writeFileSync(job, JSON.stringify({ seed: OMNI_SEED, units: missing.map((u) => ({ id: u.id, text: u.text, out: join(cache, `${u.id}.src.wav`) })) }, null, 1) + '\n');
    execFileSync('nice', ['-n', '15', OMNI_PY, OMNI_HELPER, job], { stdio: 'inherit' });
  }
  const sents = [];
  const inputs = [];
  let t = LEAD;
  let prevPara = -1;
  inputs.push(['-f', 'lavfi', '-i', `aevalsrc=0:d=${LEAD}:s=${SR}`]);
  for (const u of units) {
    const src = join(cache, `${u.id}.src.wav`);
    const wav = join(cache, `${u.id}.wav`);
    if (!existsSync(wav)) {
      await run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-af', `atempo=${ATEMPO}`, '-ar', String(SR), '-ac', '1', wav]);
    }
    const dur = await afDuration(wav);
    const gap = prevPara === -1 ? 0 : (u.para !== prevPara ? GAP_PARA : GAP_SENT);
    if (gap > 0) inputs.push(['-f', 'lavfi', '-i', `aevalsrc=0:d=${gap}:s=${SR}`]);
    t += gap;
    sents.push({ para: u.para, sent: u.sent, text: u.text, dur: Math.round(dur * 1000) / 1000, start: Math.round(t * 1000) / 1000 });
    inputs.push(['-i', wav]);
    t += dur;
    prevPara = u.para;
  }
  inputs.push(['-f', 'lavfi', '-i', `aevalsrc=0:d=${TAIL}:s=${SR}`]);
  const total = Math.round((t + TAIL) * 1000) / 1000;

  const flat = inputs.flat();
  const labels = inputs.map((_, i) => `[${i}:a]`).join('');
  await run('ffmpeg', ['-v', 'error', '-y', ...flat, '-filter_complex', `${labels}concat=n=${inputs.length}:v=0:a=1[a]`, '-map', '[a]', '-ar', String(SR), '-ac', '1', NARRATION_WAV]);
  const actual = await afDuration(NARRATION_WAV);
  const timing = {
    voice: 'OmniVoice-bf16 (local voice clone)', seed: OMNI_SEED, sr: SR, lead: LEAD, gap_sent: GAP_SENT, gap_para: GAP_PARA, tail: TAIL,
    total, wav_seconds: Math.round(actual * 1000) / 1000,
    words: sents.reduce((a, e) => a + e.text.split(/\s+/).length, 0),
    sentences: sents,
  };
  writeFileSync(TIMING_JSON, JSON.stringify(timing, null, 1) + '\n');
  writeCaptions(timing);
  writeSrt(timing);
  console.log(`synth: ${sents.length} sentences, ${timing.words} words, narration ${timing.wav_seconds}s -> ${NARRATION_WAV}`);
}

const tsAss = (t) => {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  let cs = Math.round((t - Math.floor(t)) * 100);
  if (cs === 100) { cs = 0; }
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
};
const tsSrt = (t) => {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  const ms = Math.round((t - Math.floor(t)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
};

function captionWindows(sents) {
  // Same windowing as the station's captions_hark.py: LEAD_IN 0.08, TAIL_PAD 0.05, MIN_GAP 0.04.
  const wins = sents.map((e) => ({ start: e.start - 0.08, end: e.start + e.dur + 0.05, text: e.text }));
  for (let i = 1; i < wins.length; i++) {
    if (wins[i].start < wins[i - 1].end + 0.04) wins[i].start = wins[i - 1].end + 0.04;
  }
  return wins;
}

function writeCaptions(timing) {
  const header = `[Script Info]
Title: chladniloom demo captions
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Helvetica,42,&H00FFFFFF,&H000019FF,&H88141414,&H00000000,-1,0,0,0,100,100,0,0,3,14,0,2,120,120,46,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines = captionWindows(timing.sentences).map(
    (w) => `Dialogue: 0,${tsAss(w.start)},${tsAss(w.end)},Cap,,0,0,0,,${w.text}`
  );
  writeFileSync(CAPTIONS_ASS, header + lines.join('\n') + '\n');
}

function writeSrt(timing) {
  const out = captionWindows(timing.sentences).map(
    (w, i) => `${i + 1}\n${tsSrt(w.start)} --> ${tsSrt(w.end)}\n${w.text}\n`
  );
  writeFileSync(OUT_SRT, out.join('\n'));
}

// ---------- capture --------------------------------------------------------

async function servePort() {
  const proc = spawn('node', [join(ROOT, 'scripts', 'serve.mjs'), '--port', '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((res, rej) => {
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d;
      const m = buf.match(/PORT=(\d+)/);
      if (m) res(Number(m[1]));
    });
    proc.on('exit', () => rej(new Error('serve.mjs exited early')));
    setTimeout(() => rej(new Error('serve.mjs port timeout')), 8000);
  });
  return { proc, port };
}

async function capture() {
  const steps = JSON.parse(readFileSync(STEPS_JSON, 'utf8'));
  const timing = JSON.parse(readFileSync(TIMING_JSON, 'utf8'));
  const sentStart = (mark) => {
    if (mark === 'end') return timing.wav_seconds;
    const [p, s] = mark.split('.').map(Number);
    const e = timing.sentences.find((x) => x.para === p && x.sent === s);
    if (!e) throw new Error(`no sentence ${mark} in timing.json`);
    return e.start;
  };

  const server = await servePort();
  const url = `http://127.0.0.1:${server.port}/`;
  const allowedOrigin = new URL(url).origin;
  const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const profile = join(work, 'chrome-profile');
  const framesDir = join(work, 'frames');
  const dlDir = join(work, 'downloads');
  mkdirSync(profile, { recursive: true });
  mkdirSync(framesDir, { recursive: true });
  mkdirSync(dlDir, { recursive: true });

  const chrome = spawn(CHROME, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
    '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars',
    `--window-size=${W},${H}`, '--force-color-profile=srgb', 'about:blank',
  ], { stdio: 'ignore' });

  async function shutdown(code) {
    if (chrome.exitCode === null) {
      const gone = new Promise((r) => chrome.once('exit', r));
      chrome.kill('SIGTERM');
      await Promise.race([gone, new Promise((r) => setTimeout(r, 3000))]);
      if (chrome.exitCode === null) chrome.kill('SIGKILL');
    }
    server.proc.kill('SIGTERM');
    rmSync(profile, { recursive: true, force: true });
    rmSync(framesDir, { recursive: true, force: true });
    rmSync(dlDir, { recursive: true, force: true });
    process.exit(code);
  }
  process.on('unhandledRejection', (e) => { console.error(e); shutdown(1); });

  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await sleep(100);
    const f = join(profile, 'DevToolsActivePort');
    if (existsSync(f)) port = readFileSync(f, 'utf8').split('\n')[0].trim();
  }
  if (!port) { console.error('Chrome did not start'); await shutdown(1); }
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();

  const ws = new WebSocket(webSocketDebuggerUrl);
  let msgId = 0;
  const pending = new Map();
  const listeners = [];
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    const i = ++msgId;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      m.error ? p.rej(new Error(`${m.error.message}`)) : p.res(m.result);
    } else if (m.method) listeners.forEach((l) => l(m));
  };
  await new Promise((r, x) => { ws.onopen = r; ws.onerror = x; });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sid);
  await page('Page.enable');
  await page('Runtime.enable');
  // Route every download (SVG, STL) into the temp dir, never ~/Downloads.
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir });
  await page('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page('Emulation.setFocusEmulationEnabled', { enabled: true });

  let offOrigin = null;
  listeners.push((m) => {
    if (m.sessionId !== sid || m.method !== 'Page.frameNavigated' || m.params.frame.parentId) return;
    const u = m.params.frame.url;
    if (u !== 'about:blank' && new URL(u).origin !== allowedOrigin) offOrigin = u;
  });

  await page('Page.navigate', { url });
  await sleep(2500);
  await page('Runtime.evaluate', { expression: 'document.fonts.ready', awaitPromise: true });
  if (offOrigin) { console.error(`page left ${allowedOrigin}: ${offOrigin}`); await shutdown(1); }

  await page('Runtime.evaluate', { expression: `(() => {
    const c = document.createElement('div');
    c.id = '__demo_cursor';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '28'); svg.setAttribute('height', '28'); svg.setAttribute('viewBox', '0 0 28 28');
    const pth = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pth.setAttribute('d', 'M5 3l16 10-7 1.6L10.4 22z');
    pth.setAttribute('fill', '#111'); pth.setAttribute('stroke', '#fff');
    pth.setAttribute('stroke-width', '1.6'); pth.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(pth); c.appendChild(svg);
    Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: 2147483647, pointerEvents: 'none',
      transform: 'translate(${W * 0.62}px, ${H * 0.72}px)', filter: 'drop-shadow(0 2px 3px rgba(0,0,0,.35))',
      transition: 'scale .12s ease' });
    document.documentElement.appendChild(c);
    window.__cursor = { x: ${W * 0.62}, y: ${H * 0.72} };
  })()` });
  {
    const ok = await page('Runtime.evaluate', { expression: `!!(window.__cursor && document.getElementById('__demo_cursor'))`, returnByValue: true });
    if (!ok.result.value) { console.error('cursor injection failed (CSP?); aborting'); await shutdown(1); }
  }

  const frames = [];
  listeners.push(async (m) => {
    if (m.sessionId !== sid || m.method !== 'Page.screencastFrame') return;
    const n = frames.length;
    const file = join(framesDir, `f${String(n).padStart(6, '0')}.jpg`);
    writeFileSync(file, Buffer.from(m.params.data, 'base64'));
    frames.push({ file, t: m.params.metadata.timestamp });
    try { await page('Page.screencastFrameAck', { sessionId: m.params.sessionId }); } catch {}
  });
  await page('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  const t0 = Date.now();

  const js = async (expression) => {
    const r = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  };
  const center = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
    if (!e) throw new Error('no element ${sel.replace(/'/g, '')}');
    e.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width }; })()`);
  const glide = (x, y, ms) => js(`new Promise((done) => {
    const c = document.getElementById('__demo_cursor'), s = window.__cursor, t0 = performance.now();
    const ease = (p) => p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    (function f() { const p = Math.min(1, (performance.now() - t0) / ${ms}), e = ease(p);
      const cx = s.x + (${x} - s.x) * e, cy = s.y + (${y} - s.y) * e;
      c.style.transform = 'translate(' + (cx - 5) + 'px,' + (cy - 3) + 'px)';
      if (p < 1) requestAnimationFrame(f); else { window.__cursor = { x: ${x}, y: ${y} }; done(); } })();
  })`);
  const cursorSet = (x, y) => js(`(function(){const c=document.getElementById('__demo_cursor');c.style.transform='translate('+(${x}-5)+'px,'+(${y}-3)+'px)';window.__cursor={x:${x},y:${y}}})()`);
  const mouse = (type, x, y, buttons = 1) => page('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });

  try {
  for (const st of steps) {
    if (offOrigin) break;
    switch (st.do) {
      case 'at': {
        const target = st.mark !== undefined ? sentStart(st.mark) : st.s;
        const wait = target * 1000 - (Date.now() - t0);
        if (wait > 0) await sleep(wait);
        else if (wait < -400) console.warn(`late by ${(-wait / 1000).toFixed(1)} s at mark ${st.mark ?? st.s}`);
        break;
      }
      case 'wait': await sleep(st.ms); break;
      case 'move': { const p = await center(st.selector); await glide(p.x, p.y, st.ms ?? 700); break; }
      case 'click': {
        const p = await center(st.selector); await glide(p.x, p.y, st.ms ?? 700); await sleep(120);
        await js(`document.getElementById('__demo_cursor').style.scale = '.82'`);
        await mouse('mouseMoved', p.x, p.y, 0); await mouse('mousePressed', p.x, p.y); await mouse('mouseReleased', p.x, p.y, 0);
        await sleep(110); await js(`document.getElementById('__demo_cursor').style.scale = '1'`); break;
      }
      case 'drag': {
        // Real press-glide-release on a range input, then an exact-value
        // settle through the same input event a user drag would fire.
        const info = await js(`(() => { const e = document.querySelector(${JSON.stringify(st.selector)});
          if (!e) throw new Error('no element ${st.selector.replace(/'/g, '')}');
          e.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
          const r = e.getBoundingClientRect();
          return { x: r.left, y: r.top + r.height / 2, w: r.width, min: +e.min, max: +e.max, v: +e.value }; })()`);
        const PAD = 8;
        const pos = (v) => info.x + PAD + ((v - info.min) / (info.max - info.min)) * (info.w - 2 * PAD);
        const x0 = pos(info.v), x1 = pos(st.to), y = info.y;
        await glide(x0, y, 450);
        await mouse('mouseMoved', x0, y, 0);
        await mouse('mousePressed', x0, y);
        const N = 18;
        for (let i = 1; i <= N; i++) {
          const xi = x0 + ((x1 - x0) * i) / N;
          await cursorSet(xi, y);
          await page('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xi, y, button: 'left', buttons: 1 });
          await sleep(35);
        }
        await mouse('mouseReleased', x1, y, 0);
        await js(`(() => { const e = document.querySelector(${JSON.stringify(st.selector)});
          if (+e.value !== ${st.to}) { e.value = ${st.to}; e.dispatchEvent(new Event('input', { bubbles: true })); }
          return +e.value; })()`);
        break;
      }
      case 'select': {
        const p = await center(st.selector); await glide(p.x, p.y, st.ms ?? 700); await sleep(150);
        await js(`(() => { const e = document.querySelector(${JSON.stringify(st.selector)});
          e.focus(); e.value = ${JSON.stringify(st.value)};
          e.dispatchEvent(new Event('change', { bubbles: true })); return e.value; })()`);
        break;
      }
      case 'type': {
        const p = await center(st.selector); await glide(p.x, p.y, 600);
        await js(`document.querySelector(${JSON.stringify(st.selector)}).focus()`);
        for (const ch of st.text) { await page('Input.insertText', { text: ch }); await sleep(1000 / (st.cps ?? 14)); }
        break;
      }
      case 'key': {
        const KEYCODES = { Enter: 13, ArrowUp: 38, ArrowDown: 40, ' ': 32 };
        const vkc = KEYCODES[st.key] ?? (st.key.length === 1 ? st.key.toUpperCase().charCodeAt(0) : 0);
        const code = /^[a-zA-Z]$/.test(st.key) ? `Key${st.key.toUpperCase()}` : /^[0-9]$/.test(st.key) ? `Digit${st.key}` : st.key;
        const params = { key: st.key, code, windowsVirtualKeyCode: vkc, nativeVirtualKeyCode: vkc };
        await page('Input.dispatchKeyEvent', { type: 'keyDown', ...params });
        await page('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
        break;
      }
      case 'eval': await js(st.js); break;
      default: throw new Error(`unknown step ${st.do}`);
    }
  }
  } catch (e) {
    console.error(`step failed: ${e.message || e}`);
    await shutdown(1);
  }
  const tEnd = Date.now();
  await page('Page.stopScreencast');
  await sleep(400);
  ws.close();
  if (offOrigin) { console.error(`ABORTED: the page left ${allowedOrigin} for ${offOrigin}; nothing was written.`); await shutdown(1); }
  if (frames.length < 2) { console.error('no frames captured'); await shutdown(1); }

  const downloads = readdirSync(dlDir).filter((f) => !f.startsWith('.'));
  console.log(`downloads routed to tmp: ${downloads.join(', ') || 'none'}`);
  if (!downloads.some((f) => f.endsWith('.svg'))) { console.error('no SVG export landed during capture'); await shutdown(1); }
  if (!downloads.some((f) => f.endsWith('.stl'))) { console.error('no STL export landed during capture'); await shutdown(1); }

  // Resample to constant fps on the real clock (same model as the station's
  // make-video.mjs): output frame k shows the newest captured frame at t0 + k/FPS.
  const total = Math.round(((tEnd - t0) / 1000) * FPS);
  let j = 0;
  for (let k = 0; k < total; k++) {
    const at = t0 / 1000 + k / FPS;
    while (j + 1 < frames.length && frames[j + 1].t <= at) j++;
    linkSync(frames[j].file, join(framesDir, `o${String(k).padStart(6, '0')}.jpg`));
  }

  mkdirSync(dirname(OUT_MP4), { recursive: true });
  const ass = CAPTIONS_ASS.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
  const ff = ['-v', 'error', '-y', '-framerate', String(FPS), '-i', join(framesDir, 'o%06d.jpg'), '-i', NARRATION_WAV,
    '-vf', `scale=in_range=pc:out_range=tv,format=yuv420p,tpad=stop_mode=clone:stop_duration=30,subtitles='${ass}'`,
    '-threads', '6', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-b:v', '1400k', '-maxrate', '1900k', '-bufsize', '2800k', '-movflags', '+faststart',
    '-c:a', 'aac', '-b:a', '192k', '-shortest', OUT_MP4];
  execFileSync('nice', ['-n', '15', 'ffmpeg', ...ff], { stdio: 'inherit' });
  console.log(`capture: frames ${frames.length}, drive ${((tEnd - t0) / 1000).toFixed(1)} s -> ${OUT_MP4}`);
  await shutdown(0);
}

// ---------- check -----------------------------------------------------------

async function check() {
  const { stdout } = await run('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', OUT_MP4]);
  const d = JSON.parse(stdout);
  const v = d.streams.find((s) => s.codec_type === 'video');
  const a = d.streams.find((s) => s.codec_type === 'audio');
  const { stdout: vol } = await run('ffmpeg', ['-i', OUT_MP4, '-af', 'volumedetect', '-f', 'null', '-'], { timeout: 120000 }).catch((e) => ({ stdout: e.stderr || '' }));
  console.log(`video: ${v.codec_name} ${v.width}x${v.height} ${eval(v.r_frame_rate).toFixed(0)}fps pix=${v.pix_fmt}`);
  console.log(`audio: ${a.codec_name} ${a.sample_rate}Hz ${a.channels}ch`);
  console.log(`duration: ${d.format.duration}s size: ${(d.format.size / 1e6).toFixed(1)}MB`);
  const mv = (vol.match(/mean_volume:\s*([-\d.]+ dB)/) || [])[1];
  console.log(`audio level: ${mv || 'unknown'}`);
}

// ---------- main ------------------------------------------------------------

const cmd = process.argv[2];
try {
  if (cmd === 'synth') await synth();
  else if (cmd === 'capture') await capture();
  else if (cmd === 'check') await check();
  else if (cmd === 'all') { await synth(); await capture(); }
  else {
    console.log('usage: node scripts/record-demo.mjs synth|capture|check|all');
    process.exit(2);
  }
} catch (e) {
  console.error(e.message || e);
  process.exit(1);
}
