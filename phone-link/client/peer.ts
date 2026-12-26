/**
 * One phone <-> TV link. Prefers a direct WebRTC connection over home Wi-Fi and
 * falls back to the relay, without the rest of the game noticing.
 *
 * send(msg)            arrives exactly once, in order
 * send(msg, 'fast')    may be lost, never delays anything else
 * stream(bytes)        the same for raw bytes, many times a second; skipped while the line is busy
 */

const ICE: RTCConfiguration = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }],
};

export const uid = (n = 16) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

export type Path = 'connecting' | 'direct' | 'relay';

type Wire =
  // e: sender's session, r: which session of ours the sender believes it is talking to
  // v is missing from a message that got too old before it could be delivered
  | { k: 'm'; e: string; r: string; n: number; v?: unknown }
  | { k: 'f'; e: string; v: unknown }
  // bytes, as base64, when they have to go through the relay
  | { k: 'b'; e: string; v: string }
  | { k: 'k'; e: string; r: string; n: number }
  | { k: 'o'; e: string; c: string; v: RTCSessionDescriptionInit }
  | { k: 'a'; e: string; c: string; v: RTCSessionDescriptionInit }
  | { k: 'i'; e: string; c: string; v: RTCIceCandidateInit };

export interface PeerOptions {
  caller: boolean;
  relay(d: unknown): void;
  onMessage(msg: unknown): void;
  onBytes?(b: ArrayBuffer): void;
  /** Bytes waiting to leave through the relay, so that `stream` can hold back */
  relayBacklog?(): number;
  onPath?(p: Path): void;
  /** The other side reloaded and has forgotten everything: introduce yourself again. */
  onReset?(): void;
  /** Tests only: pretend the router blocks direct connections. */
  noDirect?: boolean;
}

export class Peer {
  path: Path = 'connecting';
  private epoch = uid(8);
  private theirs = '';
  private retired = new Set<string>();
  private pc: RTCPeerConnection | null = null;
  private call = '';
  private ctl: RTCDataChannel | null = null;
  private fast: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private out: { n: number; v: unknown; at: number; until: number }[] = [];
  private seq = 0;
  private got = 0;
  private held = new Map<number, unknown>();
  private timers = new Set<number>();
  private attempt = 0;
  private dead = false;
  lastHeard = performance.now();

  private o: PeerOptions;

  constructor(o: PeerOptions) {
    this.o = o;
    const id = window.setInterval(() => this.resend(), 150);
    this.timers.add(id);
  }

  /** Phone side: try to connect directly. Safe to call again after waking up. */
  async dial() {
    if (!this.o.caller || this.dead) return;
    if (this.o.noDirect || typeof RTCPeerConnection === 'undefined') { this.setPath('relay'); return; }
    if (this.path === 'direct' && this.ctl?.readyState === 'open') return;
    this.hangUp();
    const call = (this.call = uid(6));
    const pc = this.newPc(call);
    this.adopt(pc.createDataChannel('ctl', { ordered: true }));
    this.adopt(pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 }));
    try {
      await pc.setLocalDescription(await pc.createOffer());
    } catch { this.failed(call); return; }
    if (this.call !== call) return;
    this.signal({ k: 'o', e: this.epoch, c: call, v: pc.localDescription!.toJSON() });
    this.later(7000, () => { if (this.call === call && this.ctl?.readyState !== 'open') this.failed(call); });
  }

  private newPc(call: string) {
    const pc = new RTCPeerConnection(ICE);
    this.pc = pc;
    this.pendingIce = [];
    pc.onicecandidate = (e) => {
      if (e.candidate && this.call === call) this.signal({ k: 'i', e: this.epoch, c: call, v: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (this.call === call && pc.connectionState === 'failed') this.failed(call);
    };
    pc.ondatachannel = (e) => this.adopt(e.channel);
    return pc;
  }

  private adopt(ch: RTCDataChannel) {
    if (ch.label === 'ctl') this.ctl = ch; else this.fast = ch;
    ch.binaryType = 'arraybuffer';
    ch.onmessage = (e) => {
      if (typeof e.data === 'string') { this.receive(JSON.parse(e.data)); return; }
      this.lastHeard = performance.now();
      this.o.onBytes?.(e.data as ArrayBuffer);
    };
    ch.onopen = () => { if (ch === this.ctl) { this.attempt = 0; this.setPath('direct'); this.resend(true); } };
    ch.onclose = () => { if (ch === this.ctl) this.failed(this.call); };
  }

  private failed(call: string) {
    if (call !== this.call || this.dead) return;
    this.hangUp();
    this.setPath('relay');
    this.resend(true);
    if (this.o.caller) {
      const wait = [1500, 6000, 20_000, 60_000][Math.min(this.attempt++, 3)]!;
      this.later(wait, () => void this.dial());
    }
  }

  /** The direct line has gone quiet. Browsers take long to notice: go on through the relay now. */
  drop() { if (this.path === 'direct') this.failed(this.call); }

  private hangUp() {
    this.call = '';
    const { pc, ctl, fast } = this;
    this.pc = this.ctl = this.fast = null;
    for (const c of [ctl, fast]) if (c) { c.onclose = c.onopen = c.onmessage = null; }
    pc?.close();
  }

  private setPath(p: Path) {
    if (this.path === p) return;
    this.path = p;
    this.o.onPath?.(p);
  }

  private later(ms: number, fn: () => void) {
    const id = window.setTimeout(() => { this.timers.delete(id); if (!this.dead) fn(); }, ms);
    this.timers.add(id);
  }

  private signal(w: Wire) { this.o.relay(w); }

  private wire(w: Wire, ch: RTCDataChannel | null) {
    if (ch?.readyState === 'open') ch.send(JSON.stringify(w));
    else this.o.relay(w);
  }

  /** @param within ms after which a 'sure' message is no longer worth delivering */
  send(msg: unknown, how: 'sure' | 'fast' = 'sure', within = Infinity) {
    if (this.dead) return;
    if (how === 'fast') { this.wire({ k: 'f', e: this.epoch, v: msg }, this.fast); return; }
    const at = performance.now(), m = { n: ++this.seq, v: msg, at, until: at + within };
    this.out.push(m);
    if (this.out.length > 400) this.out.shift();
    this.wire({ k: 'm', e: this.epoch, r: this.theirs, n: m.n, v: m.v }, this.ctl);
  }

  stream(b: ArrayBuffer) {
    if (this.dead) return;
    if (this.fast?.readyState === 'open') { if (this.fast.bufferedAmount < 4000) this.fast.send(b); return; }
    if ((this.o.relayBacklog?.() ?? 0) < 2000) this.o.relay({ k: 'b', e: this.epoch, v: btoa(String.fromCharCode(...new Uint8Array(b))) } satisfies Wire);
  }

  /** Repeat anything the other side has not confirmed. */
  private resend(now = false) {
    const t = performance.now();
    const wait = this.path === 'direct' ? 900 : 1300;
    let sent = 0;
    for (const m of this.out) {
      if (!now && t - m.at < wait) break;
      m.at = t;
      if (t > m.until) m.v = undefined; // still sent, so that the count stays whole
      this.wire({ k: 'm', e: this.epoch, r: this.theirs, n: m.n, v: m.v }, this.ctl);
      if (++sent >= 25) break;
    }
  }

  /** Feed in anything that arrived through the relay. */
  receive(d: unknown) {
    const w = d as Wire;
    if (!w || typeof w !== 'object' || this.dead || this.retired.has(w.e)) return;
    this.lastHeard = performance.now();
    if (w.e !== this.theirs) {
      const reloaded = this.theirs !== '';
      if (reloaded) this.retired.add(this.theirs);
      this.theirs = w.e;
      this.got = 0;
      this.held.clear();
      if (reloaded) {
        this.out = [];
        this.seq = 0;
        // The relay may have handed the new page some of our old messages. Under a new name,
        // what we say next cannot be mistaken for a repeat of those. Only one side may do this,
        // or the two would keep resetting each other.
        if (this.o.caller) this.epoch = uid(8);
        this.o.onReset?.();
      }
    }
    switch (w.k) {
      case 'f': this.o.onMessage(w.v); break;
      case 'b': this.o.onBytes?.(Uint8Array.from(atob(w.v), (c) => c.charCodeAt(0)).buffer); break;
      case 'k':
        if (w.r === this.epoch) while (this.out[0] && this.out[0].n <= w.n) this.out.shift();
        break;
      case 'm':
        // Meant for an earlier load of this page: the acknowledgement below tells the sender.
        if (w.r === '' || w.r === this.epoch) {
          if (w.n > this.got) this.held.set(w.n, w.v);
          while (this.held.has(this.got + 1)) {
            const v = this.held.get(++this.got);
            this.held.delete(this.got);
            if (v !== undefined) this.o.onMessage(v);
          }
        }
        this.wire({ k: 'k', e: this.epoch, r: this.theirs, n: this.got }, this.ctl);
        break;
      default: void this.onSignal(w);
    }
  }

  private async onSignal(w: Extract<Wire, { c: string }>) {
    try {
      if (w.k === 'o') {
        if (this.o.caller || this.o.noDirect) return;
        this.hangUp();
        this.call = w.c;
        const pc = this.newPc(w.c);
        await pc.setRemoteDescription(w.v);
        await this.flushIce(pc);
        await pc.setLocalDescription(await pc.createAnswer());
        if (this.call === w.c) this.signal({ k: 'a', e: this.epoch, c: w.c, v: pc.localDescription!.toJSON() });
        return;
      }
      if (w.c !== this.call || !this.pc) return;
      if (w.k === 'a') {
        if (this.pc.signalingState !== 'have-local-offer') return;
        await this.pc.setRemoteDescription(w.v);
        await this.flushIce(this.pc);
      } else if (this.pc.remoteDescription) await this.pc.addIceCandidate(w.v);
      else this.pendingIce.push(w.v);
    } catch (err) {
      console.warn('direct connection step failed', err);
    }
  }

  private async flushIce(pc: RTCPeerConnection) {
    for (const c of this.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
  }

  close() {
    this.dead = true;
    for (const t of this.timers) { clearTimeout(t); clearInterval(t); }
    this.hangUp();
  }
}
