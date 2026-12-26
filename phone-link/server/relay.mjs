// @ts-check
/**
 * Room relay. Passes small JSON messages between one TV ("host") and its phones.
 *
 * Phones only need this to find the TV; after that they talk to it directly over
 * Wi-Fi. If a direct connection is impossible the game keeps using the relay.
 *
 * Two sockets for the same room can land on different server instances. When that
 * happens, messages go through a shared cache. Every cache key has exactly one
 * writer, so there are no read-modify-write races:
 *   k:ROOM:<bucket>   a phone's instance announcing "phone X is looking for the TV"
 *   b:ROOM:<from>>h   phone -> TV outbox (written by the phone's instance)
 *   b:ROOM:h><id>     TV -> phone outbox (written by the TV's instance)
 *   h:ROOM            which TV owns the code
 *
 * Each time a phone looks for the TV it makes up a new nonce, and every box carries
 * the nonce it belongs to. Boxes left behind by an earlier connection are ignored.
 */

import { ROOM_RE } from '../codes.mjs';

/**
 * @typedef {{ get(key: string): Promise<any>, set(key: string, value: any, opts?: { ttl?: number }): Promise<void>, delete(key: string): Promise<void> }} Cache
 * @typedef {{ send(data: string): void, close(code?: number, reason?: string): void, readyState: number, on(ev: string, fn: (...a: any[]) => void): any }} Sock
 * @typedef {{ epoch: string, seq: number, msgs: [number, any][], dirty: boolean, writing: boolean, key: string, nonce: string }} Outbox
 * @typedef {{ out: Outbox, inKey: string, inEpoch: string, last: number, activeAt: number, nextPoll: number, polling: boolean, deliver(d: any): void }} Bridge
 * @typedef {{ ws: Sock, id: string, bridge: Bridge | null, nonce: string, nextKnock: number }} Phone
 * @typedef {{ host: Sock | null, hostKey: string, seek: boolean, phones: Map<string, Phone>, remote: Map<string, Bridge & { at: number }>, timer: any, nextScan: number }} Room
 */

const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
const BUCKETS = 4;
const MAX_PHONES = 8;
const MAX_MSG = 24 * 1024;
const KEEP = 60;
const BOX_TTL = 180;

const rid = () => Math.random().toString(36).slice(2, 12);

/** @param {{ cache: Cache, tick?: number, log?: (...a: any[]) => void, info?: () => object }} opts */
export function createRelay({ cache, tick = 40, log = () => {}, info = () => ({}) }) {
  /** @type {Map<string, Room>} */
  const rooms = new Map();

  /** @param {Sock | null} ws @param {any} msg */
  const send = (ws, msg) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  };

  /** @param {string} code */
  const room = (code) => {
    let r = rooms.get(code);
    if (!r) {
      r = { host: null, hostKey: '', seek: true, phones: new Map(), remote: new Map(), timer: null, nextScan: 0 };
      rooms.set(code, r);
      const self = r;
      r.timer = setInterval(() => pump(code, self), tick);
    }
    return r;
  };

  /** @param {string} code @param {Room} r */
  const reap = (code, r) => {
    if (r.host || r.phones.size) return;
    clearInterval(r.timer);
    rooms.delete(code);
  };

  /** @param {string} key @param {string} nonce @returns {Outbox} */
  const outbox = (key, nonce) => ({ epoch: rid(), seq: 0, msgs: [], dirty: false, writing: false, key, nonce });

  /** @param {Outbox} o */
  const flush = async (o) => {
    if (o.writing) return;
    o.writing = true;
    try {
      while (o.dirty) {
        o.dirty = false;
        await cache.set(o.key, { n: o.nonce, e: o.epoch, m: o.msgs }, { ttl: BOX_TTL });
      }
    } catch (err) {
      log('cache write failed', String(err));
      o.dirty = true;
    } finally {
      o.writing = false;
    }
  };

  /** @param {Bridge} b @param {any} d */
  const push = (b, d) => {
    b.out.msgs.push([++b.out.seq, d]);
    if (b.out.msgs.length > KEEP) b.out.msgs.splice(0, b.out.msgs.length - KEEP);
    b.out.dirty = true;
    b.activeAt = Date.now();
    b.nextPoll = 0;
    void flush(b.out);
  };

  /** @param {Bridge} b */
  const poll = async (b) => {
    const now = Date.now();
    if (b.polling || now < b.nextPoll) return;
    b.polling = true;
    try {
      const box = await cache.get(b.inKey);
      if (box && box.n === b.out.nonce) {
        if (box.e !== b.inEpoch) {
          b.inEpoch = box.e;
          b.last = 0;
        }
        for (const [n, d] of box.m) {
          if (n <= b.last) continue;
          b.last = n;
          b.activeAt = Date.now();
          b.deliver(d);
        }
      }
    } catch (err) {
      log('cache read failed', String(err));
    } finally {
      const idle = Date.now() - b.activeAt;
      b.nextPoll = Date.now() + (idle < 8000 ? 0 : idle < 30000 ? 400 : 2500);
      b.polling = false;
    }
  };

  /** @param {string} code @param {Room} r */
  const scan = async (code, r) => {
    const found = await Promise.all(
      Array.from({ length: BUCKETS }, (_, i) => cache.get(`k:${code}:${i}`).catch(() => null)),
    );
    if (!r.host) return;
    // Oldest first: a phone that reconnected may have two calls up, and only the newest counts.
    for (const k of found.filter(Boolean).sort((x, y) => x.at - y.at)) {
      if (!ID_RE.test(k.id ?? '') || Date.now() - k.at > 12000 || r.phones.has(k.id)) continue;
      const had = r.remote.get(k.id);
      if (had && (had.out.nonce === k.nonce || k.at <= had.at)) continue;
      if (!had && r.remote.size >= MAX_PHONES) continue;
      const id = k.id;
      const out = outbox(`b:${code}:h>${id}`, k.nonce);
      out.dirty = true;
      void flush(out); // an empty box tells the phone's instance that the TV exists
      r.remote.set(id, {
        out, at: k.at, inKey: `b:${code}:${id}>h`, inEpoch: '', last: 0,
        activeAt: Date.now(), nextPoll: 0, polling: false,
        deliver: (d) => send(r.host, { f: id, d }),
      });
      log('bridged phone from another instance');
    }
  };

  /** @param {string} code @param {Room} r */
  const pump = (code, r) => {
    const now = Date.now();
    if (r.host) {
      if (now >= r.nextScan) {
        r.nextScan = now + (r.seek ? 900 : 5000);
        void scan(code, r);
      }
      for (const b of r.remote.values()) void poll(b);
    } else {
      for (const p of r.phones.values()) {
        if (!p.bridge) continue;
        if (!p.bridge.inEpoch && now >= p.nextKnock) {
          p.nextKnock = now + 1300 + Math.random() * 500;
          const bucket = Math.floor(Math.random() * BUCKETS);
          cache.set(`k:${code}:${bucket}`, { id: p.id, nonce: p.nonce, at: now }, { ttl: 20 })
            .catch((err) => log('knock failed', String(err)));
        }
        void poll(p.bridge);
      }
    }
  };

  /** @param {string} code @param {Phone} p */
  const bridgePhone = (code, p) => {
    p.nonce = rid();
    p.nextKnock = 0;
    let seen = false;
    p.bridge = {
      out: outbox(`b:${code}:${p.id}>h`, p.nonce), inKey: `b:${code}:h>${p.id}`, inEpoch: '', last: 0,
      activeAt: Date.now(), nextPoll: 0, polling: false,
      deliver: (d) => {
        if (!seen) { seen = true; send(p.ws, { s: 'host', local: false }); }
        send(p.ws, { d });
      },
    };
  };

  /**
   * @param {Sock} ws
   * @param {URLSearchParams} q
   */
  const connect = async (ws, q) => {
    const code = (q.get('room') ?? '').toUpperCase();
    const role = q.get('role');
    const id = q.get('id') ?? '';
    if (!ROOM_RE.test(code) || !ID_RE.test(id) || (role !== 'host' && role !== 'phone')) {
      ws.close(4000, 'bad request');
      return;
    }

    /** @type {string[]} */
    const early = [];
    /** @type {((raw: string) => void) | null} */
    let handle = null;
    let closed = false;
    /** @type {() => void} */
    let onClose = () => {};
    ws.on('message', (raw) => {
      const text = raw.toString();
      if (text.length > MAX_MSG) return;
      if (handle) handle(text);
      else if (early.length < 50) early.push(text);
    });
    ws.on('close', () => { closed = true; onClose(); });
    ws.on('error', () => {});

    if (role === 'host') {
      const owner = await cache.get(`h:${code}`).catch(() => null);
      if (closed) return;
      const r0 = rooms.get(code);
      if ((owner && owner !== id) || (r0?.host && r0.hostKey !== id)) {
        send(ws, { s: 'taken' });
        ws.close(4009, 'taken');
        return;
      }
      cache.set(`h:${code}`, id, { ttl: 12 * 3600 }).catch(() => {});
      const r = room(code);
      const old = r.host;
      r.host = ws;
      r.hostKey = id;
      if (old && old !== ws) old.close(4001, 'replaced');
      send(ws, { s: 'ready', ...info() });
      for (const p of r.phones.values()) {
        // Hand over what the phone said while it was waiting for a TV to appear.
        const waiting = p.bridge && !p.bridge.inEpoch ? p.bridge.out.msgs : [];
        p.bridge = null;
        for (const [, d] of waiting) send(ws, { f: p.id, d });
        send(p.ws, { s: 'host', local: true });
      }
      handle = (text) => {
        let m;
        try { m = JSON.parse(text); } catch { return; }
        if (m.s === 'seek') { r.seek = !!m.on; return; }
        if (m.s === 'hi') return;
        const p = r.phones.get(m.to);
        if (p) send(p.ws, { d: m.d });
        else {
          const b = r.remote.get(m.to);
          if (b) push(b, m.d);
        }
      };
      onClose = () => {
        if (r.host !== ws) return;
        r.host = null;
        r.remote.clear();
        for (const p of r.phones.values()) bridgePhone(code, p);
        reap(code, r);
      };
    } else {
      const r = room(code);
      if (!r.phones.has(id) && r.phones.size >= MAX_PHONES) {
        send(ws, { s: 'full' });
        ws.close(4010, 'full');
        reap(code, r);
        return;
      }
      const old = r.phones.get(id);
      /** @type {Phone} */
      const p = { ws, id, bridge: null, nonce: '', nextKnock: 0 };
      r.phones.set(id, p);
      if (old) old.ws.close(4001, 'replaced');
      r.remote.delete(id);
      if (!r.host) bridgePhone(code, p);
      send(ws, { s: 'ready', ...info() });
      if (r.host) send(ws, { s: 'host', local: true });
      handle = (text) => {
        let m;
        try { m = JSON.parse(text); } catch { return; }
        if (m.s) {
          // Silence from the TV: it may have moved to another server, so look for it again.
          if (m.s === 'lost' && !r.host) {
            const unread = p.bridge && !p.bridge.inEpoch ? p.bridge.out.msgs : [];
            bridgePhone(code, p);
            for (const [, d] of unread) if (p.bridge) push(p.bridge, d);
          }
          return;
        }
        if (r.host) send(r.host, { f: id, d: m.d });
        else if (p.bridge) push(p.bridge, m.d);
      };
      onClose = () => {
        if (r.phones.get(id) !== p) return;
        r.phones.delete(id);
        reap(code, r);
      };
    }
    for (const t of early) handle(t);
  };

  return { connect, rooms };
}

/** In-memory stand-in for Vercel's Runtime Cache, for local play and tests. */
export function memoryCache({ delay = 0 } = {}) {
  /** @type {Map<string, { v: string, until: number }>} */
  const m = new Map();
  const wait = () => (delay ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());
  return {
    /** @param {string} k */
    async get(k) {
      await wait();
      const e = m.get(k);
      return e && e.until > Date.now() ? JSON.parse(e.v) : null;
    },
    /** @param {string} k @param {any} v @param {{ ttl?: number }} [o] */
    async set(k, v, o) {
      const s = JSON.stringify(v);
      await wait();
      m.set(k, { v: s, until: Date.now() + (o?.ttl ?? 900) * 1000 });
    },
    /** @param {string} k */
    async delete(k) { m.delete(k); },
  };
}
