/**
 * Adaptive resolution "frame governor".
 *
 * Keeps one second of frame times and, once per second, looks at the 70th
 * percentile frame cost. Slow frames (p70 above `slowMs`) step the render
 * scale down; three consecutive fast seconds (p70 below `fastMs`) step it
 * back up. It returns the new scale only on a step, otherwise null, so the
 * caller can skip work when nothing changed.
 */
export class FrameGovernor {
  /** Render scales, best (1) first. */
  private readonly steps: number[];
  /** Current index into `steps`. */
  private index = 0;
  /** Frame times (ms) collected for the current one-second window. */
  private window: number[] = [];
  /** Accumulated milliseconds in the current window. */
  private windowMs = 0;
  /** Consecutive one-second windows that were fast enough to step up. */
  private fastStreak = 0;

  private readonly slowMs: number;
  private readonly fastMs: number;

  constructor(
    steps: number[] = [1, 0.85, 0.7, 0.6, 0.5],
    slowMs = 20,
    fastMs = 12,
  ) {
    this.steps = steps;
    this.slowMs = slowMs;
    this.fastMs = fastMs;
  }

  /** The current render scale. */
  get scale(): number {
    return this.steps[this.index];
  }

  /**
   * Feed one frame's duration in milliseconds. Returns the new scale when a
   * step happened this call, otherwise null.
   */
  sample(frameMs: number): number | null {
    // A gap this long is a hidden or throttled tab (or a debugger pause),
    // not slow rendering: ignore it so the scale is not dropped for nothing.
    if (frameMs > 250) return null;
    this.window.push(frameMs);
    this.windowMs += frameMs;
    if (this.windowMs < 1000) return null;

    // One second of frames collected: evaluate and reset the window.
    const p70 = this.percentile(this.window, 0.7);
    this.window = [];
    this.windowMs = 0;

    if (p70 > this.slowMs) {
      this.fastStreak = 0;
      if (this.index < this.steps.length - 1) {
        this.index++;
        return this.steps[this.index];
      }
      return null;
    }

    if (p70 < this.fastMs) {
      this.fastStreak++;
      if (this.fastStreak >= 3) {
        this.fastStreak = 0;
        if (this.index > 0) {
          this.index--;
          return this.steps[this.index];
        }
      }
      return null;
    }

    // In the dead band: neither slow nor fast. Reset the fast streak.
    this.fastStreak = 0;
    return null;
  }

  /** The `q` (0..1) percentile of a sample array, by linear interpolation. */
  private percentile(values: number[], q: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    const frac = pos - lo;
    return sorted[lo] * (1 - frac) + sorted[hi] * frac;
  }
}