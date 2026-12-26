// @ts-check
import http from 'node:http';
import { getCache } from '@vercel/functions';
import { WebSocketServer } from 'ws';
import { createRelay, memoryCache } from './relay.mjs';

const CONTEXT = Symbol.for('@vercel/request-context');

/**
 * The relay as a Vercel function: `export default serve({ prefix: 'my-game' })` in a file under api/.
 * Opened in a browser, it says how it is doing.
 * @param {{ prefix: string }} o prefix: keeps this game's notes in the shared cache apart from any other's
 */
export function serve({ prefix }) {
  const instance = Math.random().toString(36).slice(2, 8);
  // Vercel's shared cache is only reachable from inside a live request. The relay
  // also uses it from timers, so remember it each time a request comes in.
  /** @type {any} */
  let shared = null;
  const remember = () => {
    const ctx = /** @type {any} */ (globalThis)[CONTEXT]?.get?.()?.cache;
    if (ctx || process.env.RUNTIME_CACHE_ENDPOINT) shared = ctx ?? getCache();
  };
  const local = memoryCache();
  const pick = () => shared ?? local;
  const key = (/** @type {string} */ k) => `${prefix}$${k}`;

  const relay = createRelay({
    cache: {
      get: (k) => pick().get(key(k)),
      set: (k, v, o) => pick().set(key(k), v, o),
      delete: (k) => pick().delete(key(k)),
    },
    info: () => ({ instance, shared: shared !== null }),
    log: (...a) => console.log('[relay]', instance, ...a),
  });

  const server = http.createServer(async (_req, res) => {
    remember();
    const started = Date.now(), health = key(`health:${instance}`);
    let roundTrip = null;
    try {
      await pick().set(health, started, { ttl: 60 });
      roundTrip = (await pick().get(health)) === started ? Date.now() - started : null;
    } catch (err) {
      console.error('[relay] health check failed', err);
    }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ok: true, instance, sharedCache: shared !== null, cacheRoundTripMs: roundTrip, rooms: relay.rooms.size }));
  });

  const wss = new WebSocketServer({ server, maxPayload: 64 * 1024, perMessageDeflate: false });
  // The game's own addresses. Any other website is turned away.
  const ours = ['VERCEL_URL', 'VERCEL_BRANCH_URL', 'VERCEL_PROJECT_PRODUCTION_URL'].map((k) => process.env[k]);
  wss.on('connection', (ws, req) => {
    remember();
    const { origin, host } = req.headers;
    if (origin && host && URL.canParse(origin) && ![host, req.headers['x-forwarded-host'], ...ours].includes(new URL(origin).host)) {
      ws.close(4003, 'wrong site');
      return;
    }
    relay.connect(ws, new URL(req.url ?? '/', 'http://x').searchParams).catch((err) => {
      console.error('[relay] connect failed', err);
      ws.close(1011, 'error');
    });
  });
  return server;
}
