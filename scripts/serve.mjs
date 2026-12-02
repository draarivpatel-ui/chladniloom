// serve.mjs - zero-dependency static dev server for ChladniLoom.
// `npm run dev` (default 5173) or `--port N` / `--port 0` for ephemeral.

import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ehpk': 'application/octet-stream',
};

const portIdx = process.argv.indexOf('--port');
const port = portIdx >= 0 ? Number(process.argv[portIdx + 1]) : Number(process.env.PORT || 5173);

const server = http.createServer((req, res) => {
  // Parse the raw origin-form target before decoding. URL parsing normalizes
  // dot segments too early, and malformed percent escapes must never crash
  // the one-process dev server.
  const rawTarget = typeof req.url === 'string' ? req.url : '/';
  const rawPath = rawTarget.split(/[?#]/, 1)[0] || '/';
  let pathname;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    res.writeHead(400).end('bad request');
    return;
  }
  if (pathname === '/') pathname = '/index.html';
  const filePath = resolve(root, `.${pathname}`);
  if (filePath !== root && !filePath.startsWith(root + sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  let st;
  try {
    st = statSync(filePath);
  } catch {
    res.writeHead(404).end('not found');
    return;
  }
  if (st.isDirectory()) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-store',
  });
  createReadStream(filePath).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  const actual = server.address().port;
  console.log(`ChladniLoom dev server: http://localhost:${actual}/`);
  console.log(`PORT=${actual}`);
});
