/** Learns the difference between this device's clock and the one at the other end. */
export class Clock {
  private seen: { rtt: number; off: number; at: number }[] = [];
  offset = 0;
  rtt = 0;
  /** @param p our time when asking, @param h their time when answering */
  sample(p: number, h: number) {
    const now = performance.now();
    this.seen.push({ rtt: now - p, off: h - (p + now) / 2, at: now });
    this.seen = this.seen.filter((s) => now - s.at < 30_000).slice(-40);
    // The quickest exchange has the least waiting in it, so its offset is the most accurate.
    this.offset = this.seen.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off;
    const recent = this.seen.slice(-7).map((s) => s.rtt).sort((a, b) => a - b);
    this.rtt = recent[recent.length >> 1]!;
  }
  /** The route changed, so old timings no longer apply. */
  reset() { this.seen = []; }
  /** There has been an answer, so the numbers mean something */
  get known() { return this.seen.length > 0; }
  toTheirs(t: number) { return t + this.offset; }
  toOurs(t: number) { return t - this.offset; }
}
