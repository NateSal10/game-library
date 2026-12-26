// Runs the built site on this computer the way Vercel does: the pages, the relay, and the games below their folders.
// A game comes from its live address, or from your own copy:   COUCH_TENNIS=http://localhost:5173 npm run dev
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import relay from './api/ws.mjs';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const { rewrites } = JSON.parse(await readFile('vercel.json', 'utf8'));
const games = rewrites.filter((r) => r.destination.startsWith('https:')).map((r) => {
  const folder = r.source.split('/')[1];
  return { folder: `/${folder}/`, at: process.env[folder.toUpperCase().replaceAll('-', '_')] ?? new URL(r.destination).origin };
});

export const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/api/ws')) return relay.emit('request', req, res);
  const game = games.find((g) => req.url.startsWith(g.folder));
  try {
    if (game) {
      const r = await fetch(`${game.at}/${req.url.slice(game.folder.length)}`);
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/octet-stream' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') path = '/index.html'; else if (/^\/[a-z]{4}$/i.test(path)) path = '/join.html'; else if (!extname(path)) path += '.html';
    const f = await readFile(join('dist', normalize(path)));
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    res.end(f);
  } catch { res.writeHead(404); res.end('Not found'); }
});
server.on('upgrade', (req, socket, head) => relay.emit('upgrade', req, socket, head));
server.listen(+process.env.PORT || 4200, () => console.log(`http://localhost:${server.address().port}`));
