import { library, LibraryLine, type Wire } from './library.ts';

export type RelayStatus = 'connecting' | 'open' | 'closed';
export interface RelayInfo { instance: string; shared: boolean }

export interface RelayOptions {
  /** Where the relay is: a path on this site, or a whole wss:// address */
  url?: string;
  room: string;
  role: 'host' | 'phone';
  id: string;
  onData(from: string, d: unknown): void;
  onControl?(m: { s: string; local?: boolean }): void;
  onStatus?(s: RelayStatus, info: RelayInfo | null): void;
}

/** Server connections are cut after 5 minutes, so swap to a fresh one before that. */
const ROLLOVER_MS = 235_000;

/** Connection to the relay that comes back by itself. Inside the library, the page around this one takes the place of the relay. */
export class RelaySocket {
  private ws: Wire | null = null;
  private ready = false;
  private queue: string[] = [];
  private retry = 400;
  private timer = 0;
  private roll = 0;
  private stopped = false;
  private gen = 0;
  /** Attempts older than this were called off */
  private floor = 0;
  private resting = false;
  private o: RelayOptions;

  constructor(o: RelayOptions) {
    this.o = o;
    this.open();
  }

  private open() {
    if (this.stopped || this.resting) return;
    clearTimeout(this.timer);
    clearTimeout(this.roll);
    const gen = ++this.gen;
    if (!this.ready) this.o.onStatus?.('connecting', null);
    const { url = '/api/ws', room, role, id } = this.o;
    const at = /^wss?:/.test(url) ? url : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${url}`;
    const ws: Wire = library ? new LibraryLine(role, id) : new WebSocket(`${at}?room=${room}&role=${role}&id=${id}`);
    const previous = this.ws;
    const giveUp = window.setTimeout(() => ws.close(), 8000);
    ws.onmessage = (ev) => {
      if (gen < this.floor) { ws.close(); return; }
      const m = JSON.parse(ev.data as string);
      if (m.s === 'ready') {
        clearTimeout(giveUp);
        this.ws = ws;
        this.ready = true;
        this.retry = 400;
        if (previous && previous !== ws) previous.close(1000);
        for (const q of this.queue.splice(0)) ws.send(q);
        this.o.onStatus?.('open', { instance: m.instance ?? '?', shared: !!m.shared });
        clearTimeout(this.roll);
        if (!library) this.roll = window.setTimeout(() => this.open(), ROLLOVER_MS + Math.random() * 15_000);
      }
      if (m.s) {
        if (m.s === 'taken' || m.s === 'full') this.stopped = true;
        this.o.onControl?.(m);
      } else this.o.onData(m.f ?? 'host', m.d);
    };
    ws.onclose = (ev) => {
      clearTimeout(giveUp);
      if (this.ws === ws) { this.ws = null; this.ready = false; }
      if (gen !== this.gen) return; // a newer attempt is already under way
      if (ev.code === 4001) {
        this.stopped = true;
        this.o.onControl?.({ s: 'replaced' });
      }
      if (this.stopped) { this.o.onStatus?.('closed', null); return; }
      if (this.ready) {
        // The replacement failed but the old connection still works: try again soon.
        this.timer = window.setTimeout(() => this.open(), 5000);
        return;
      }
      this.o.onStatus?.('connecting', null);
      this.timer = window.setTimeout(() => this.open(), this.retry);
      this.retry = Math.min(this.retry * 1.8, 8000);
    };
  }

  /** Reconnect right away, e.g. after the phone wakes up. */
  nudge() {
    if (this.stopped || this.resting) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) { this.retry = 400; this.open(); }
  }

  /** Swap to a fresh connection, which may land on another copy of the server. The old one works until then. */
  renew() { if (this.ready) this.open(); }

  /** Let go of the server for now, e.g. once a direct line has taken over. `wake` comes back. */
  rest() {
    if (this.resting || this.stopped) return;
    this.resting = true;
    this.letGo();
  }
  wake() {
    if (!this.resting) { this.nudge(); return; }
    this.resting = false;
    this.retry = 400;
    this.open();
  }

  /** How many bytes are still waiting to go out. Endless while there is no connection. */
  get backlog() { return this.ready && this.ws?.readyState === WebSocket.OPEN ? this.ws.bufferedAmount : Infinity; }

  private letGo() {
    this.floor = ++this.gen;
    clearTimeout(this.timer);
    clearTimeout(this.roll);
    const ws = this.ws;
    this.ws = null;
    this.ready = false;
    this.queue = [];
    ws?.close();
  }

  send(d: unknown, to?: string) { this.raw(to ? { to, d } : { d }); }
  control(m: object) { this.raw(m); }

  private raw(m: object) {
    const s = JSON.stringify(m);
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
    else if (!this.resting && !this.stopped && this.queue.length < 200) this.queue.push(s);
  }

  stop() {
    this.stopped = true;
    this.letGo();
    this.o.onStatus?.('closed', null);
  }
}
