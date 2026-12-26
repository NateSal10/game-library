/**
 * A game that is opened inside the library. The library's page stays open on the TV and on every
 * phone, and shows each game in a frame. It has the phones already, so a game in there gets its
 * line from the page around it instead of from a server. `RelaySocket` does that by itself.
 *
 * The library opens a game with ?library=CODE. The same address outside a frame changes nothing.
 */
const framed = typeof window !== 'undefined' && window.parent !== window;
const code = framed ? new URLSearchParams(location.search).get('library') : null;

/** Set while this page is open inside the library: the code of its room, and the address that brings another phone in. */
export const library = code ? { code, join: `${location.origin}/${code}` } : null;

/** Ask the library to close this game and show the shelf. The library may first ask the player. */
export function leaveGame() { window.parent.postMessage({ library: 'leave' }, location.origin); }

/** What RelaySocket needs from a connection. A WebSocket has all of it. */
export interface Wire {
  readonly readyState: number;
  readonly bufferedAmount: number;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  send(s: string): void;
  close(code?: number): void;
}

/** A line to the page around this one. It carries the same messages as the server's. */
export class LibraryLine implements Wire {
  readyState = 0;
  /** Bytes that wait in the library because the phone's connection is busy */
  bufferedAmount = 0;
  onmessage: Wire['onmessage'] = null;
  onclose: Wire['onclose'] = null;
  private port: MessagePort;

  constructor(role: 'host' | 'phone', id: string) {
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    port1.onmessage = (ev) => {
      if (this.readyState === 3) return;
      if (typeof ev.data === 'string') { this.readyState = 1; this.onmessage?.(ev); return; }
      if (ev.data.waiting !== undefined) this.bufferedAmount = ev.data.waiting;
      if (ev.data.close) this.shut(ev.data.close);
    };
    window.parent.postMessage({ library: 'line', role, id }, location.origin, [port2]);
  }
  send(s: string) { this.port.postMessage(s); }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.port.postMessage({ close: code });
    this.shut(code);
  }
  private shut(code: number) {
    this.readyState = 3;
    // Later, as a WebSocket does it, and so that the last words still get out.
    setTimeout(() => { this.port.close(); this.onclose?.({ code } as CloseEvent); });
  }
}
