// The TV's side of the room: which phones are here, and what the game on the screen and the phones say to each other.
// The room stays the same while games come and go, so nobody has to scan again.
import { newCode, Peer, RelaySocket, uid } from './connect.js';

export const COLOURS = ['#d8361f', '#2f6db4', '#2e8b57', '#8a4fbf', '#e8741c', '#0f8b8d', '#c2387f', '#6b5a2e'];
const QUIET = 5000, GONE = 60_000;      // ms without a word: asleep, and then out of the room
/** Of what a game says, these may get lost on the way. The game sends them again, or has newer ones. */
const loose = (d) => d && ['f', 'b', 'k'].includes(d.k);

export class Room {
  phones = new Map(); online = false;
  /** The game that is on: { id, n, max, host, holders, lines } */
  game = null; #n = Date.now() % 1e6;
  /** @param on { change(), ask(phone, message) } @param tell what every phone should know, apart from who it is */
  constructor(on, tell) {
    this.on = on; this.tell = tell;
    // A refresh of this page keeps the room.
    const kept = JSON.parse(sessionStorage.getItem('library.room') ?? 'null'); this.code = kept?.code ?? newCode(); this.key = kept?.key ?? uid();
    this.#connect(); setInterval(() => this.#sweep(), 1000);
    addEventListener('message', (e) => this.#hail(e));
  }
  get join() { return `${location.origin}/${this.code}`; }
  get here() { return [...this.phones.values()].filter((p) => p.seat).sort((a, b) => a.seat - b.seat); }

  #connect() {
    sessionStorage.setItem('library.room', JSON.stringify({ code: this.code, key: this.key }));
    let relay = null; relay = this.relay = new RelaySocket({
      room: this.code, role: 'host', id: this.key,
      onData: (from, d) => this.#phone(from).peer.receive(d),
      onControl: (m) => { if (m.s === 'taken') { this.code = newCode(); this.key = uid(); this.#connect(); this.on.change(); } },
      onStatus: (s) => { if (relay && relay !== this.relay) return; this.online = s === 'open'; this.on.change(); },
    });
  }
  #phone(id) {
    let p = this.phones.get(id); if (p) return p;
    p = { id, seat: 0, here: false };
    p.peer = new Peer({ caller: false, relay: (d) => this.relay.send(d, id), relayBacklog: () => this.relay.backlog, onMessage: (m) => this.#hear(p, m) });
    this.phones.set(id, p); return p;
  }
  #hear(p, m) {
    if (m.t === 'ping') { p.peer.send({ t: 'pong' }, 'fast'); if (p.seat && !p.here) { p.here = true; this.share(); } return; }
    if (m.t === 'hello') {
      if (!p.seat) { const taken = new Set(this.here.map((q) => q.seat)); p.seat = 1; while (taken.has(p.seat)) p.seat++; }
      p.here = true; p.sent = ''; this.#deal(); return this.share();
    }
    if (!p.seat) return;
    if (m.t === 'bye') return this.#out(p);
    const g = this.game;
    // Only a game for one phone changes hands like this. With more of them somebody would be thrown out in the middle of it.
    if (m.t === 'take' && g?.max === 1) { g.holders = [...g.holders.filter((q) => q !== p).slice(g.holders.length >= g.max ? 1 : 0), p]; return this.share(); }
    if (m.t === 'line' || m.t === 'cut' || m.t === 'd') {
      if (!g || m.n !== g.n) return;
      if (m.t === 'cut') { if (g.lines.get(m.id)?.phone === p) g.lines.delete(m.id); return; }
      if (m.t === 'line') { g.lines.set(m.id, { phone: p, early: [] }); if (g.host) p.peer.send({ t: 'host', n: g.n, id: m.id }); return; }
      const line = g.lines.get(m.id); if (!line) return;
      if (g.host) g.host.postMessage(JSON.stringify({ f: m.id, d: m.d })); else if (line.early.length < 200) line.early.push(m.d);
      return;
    }
    this.on.ask(p, m);
  }
  #out(p) { this.phones.delete(p.id); setTimeout(() => p.peer.close(), 300); this.#deal(); this.share(); }
  #sweep() {
    const t = performance.now();
    for (const p of [...this.phones.values()]) {
      const still = t - p.peer.lastHeard;
      if (still > GONE) this.#out(p); else if (p.here && still > QUIET) { p.here = false; this.share(); }
    }
  }
  /** Tell every phone where we are. */
  share() {
    const g = this.game, all = this.tell(), here = this.here;
    for (const p of here) {
      const m = { t: 'at', ...all, seat: p.seat, others: here.filter((q) => q !== p && q.here).length, game: g && { id: g.id, n: g.n, in: g.holders.includes(p) } }, s = JSON.stringify(m);
      if (p.sent !== s) { p.sent = s; p.peer.send(m); }
    }
    this.on.change();
  }

  /* ---------- the game ---------- */
  /** @param max how many phones it can use @param first the phone that chose it */
  open(id, max, frame, first) {
    const here = this.here.filter((p) => p.here);
    this.game = { id, n: ++this.#n, max, frame, host: null, lines: new Map(), holders: (first ? [first, ...here.filter((p) => p !== first)] : here).slice(0, max) };
    this.relay.control({ s: 'seek', on: false }); this.share();
  }
  close() { this.game?.host?.close(); this.game = null; this.relay.control({ s: 'seek', on: true }); this.share(); }
  /** Phones that came later get a place while there is one. */
  #deal() {
    const g = this.game; if (!g) return;
    g.holders = g.holders.filter((p) => this.phones.get(p.id) === p);
    for (const p of this.here) if (g.holders.length < g.max && !g.holders.includes(p)) g.holders.push(p);
  }
  // The game on this screen asks for its line to the phones, as it would ask a server.
  #hail(e) {
    const g = this.game; if (e.origin !== location.origin || !g || e.source !== g.frame.contentWindow || !e.data?.library) return;
    if (e.data.library === 'leave') return this.on.ask(null, { t: 'home' });
    if (e.data.library !== 'line' || e.data.role !== 'host') return;
    const port = g.host = e.ports[0];
    port.onmessage = ({ data }) => {
      if (typeof data !== 'string') { if (data.close && g.host === port) g.host = null; return; }
      const m = JSON.parse(data), line = m.to && g.lines.get(m.to); if (line) line.phone.peer.send({ t: 'd', n: g.n, id: m.to, d: m.d }, loose(m.d) ? 'fast' : 'sure');
    };
    port.postMessage(JSON.stringify({ s: 'ready' }));
    for (const [id, line] of g.lines) { line.phone.peer.send({ t: 'host', n: g.n, id }); for (const d of line.early.splice(0)) port.postMessage(JSON.stringify({ f: id, d })); }
    this.on.ask(null, { t: 'ready' });
  }
}
