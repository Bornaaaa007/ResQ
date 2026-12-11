/**
 * Shake detection (pure, unit tested) + the Accelerometer hook.
 * A "shake" is a peak above `threshold` g (gravity included, so ~1 g at rest). `count` peaks, each at least `gapMs`
 * apart, inside `windowMs` -> trigger. Then `cooldownMs` of silence so one shake burst never fires twice.
 * Defaults follow the presentation: 3-4 firm shakes.
 */
export type ShakeOptions = { threshold?: number; count?: number; windowMs?: number; gapMs?: number; cooldownMs?: number };

export class ShakeDetector {
  private peaks: number[] = [];
  private last = -Infinity;
  private quietUntil = -Infinity;
  readonly o: Required<ShakeOptions>;
  constructor(o: ShakeOptions = {}) { this.o = { threshold: 2.3, count: 3, windowMs: 1800, gapMs: 220, cooldownMs: 4000, ...o }; }

  /** Feed one accelerometer sample (in g). Returns the number of peaks so far, and `fired` when the burst is complete. */
  sample(x: number, y: number, z: number, t: number): { peaks: number; fired: boolean } {
    if (t < this.quietUntil) return { peaks: 0, fired: false };
    const g = Math.sqrt(x * x + y * y + z * z);
    this.peaks = this.peaks.filter((p) => t - p <= this.o.windowMs);
    if (g >= this.o.threshold && t - this.last >= this.o.gapMs) { this.peaks.push(t); this.last = t; }
    if (this.peaks.length >= this.o.count) { this.peaks = []; this.quietUntil = t + this.o.cooldownMs; return { peaks: this.o.count, fired: true }; }
    return { peaks: this.peaks.length, fired: false };
  }
  reset() { this.peaks = []; this.last = -Infinity; this.quietUntil = -Infinity; }
}

/** Sensitivity 1..5 from the user's settings -> threshold in g (lower = more sensitive). */
export const thresholdFor = (sensitivity = 3) => [3.0, 2.6, 2.3, 2.0, 1.8][Math.min(5, Math.max(1, sensitivity)) - 1];
