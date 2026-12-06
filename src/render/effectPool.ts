/**
 * Lifetime bookkeeping for short-lived visual effects. Pure logic, no
 * three.js: the caller owns the objects and decides what to do when an item
 * expires.
 */
export class EffectPool<T> {
  private entries: Array<{ item: T; age: number; life: number }> = [];

  /** Start a new effect that lives for `life` seconds. */
  add(item: T, life: number): void {
    this.entries.push({ item, age: 0, life });
  }

  /**
   * Advance every lifetime by `dt` seconds. Returns the items whose life ran
   * out this step; they are removed from the pool.
   */
  update(dt: number): T[] {
    const expired: T[] = [];
    const alive: Array<{ item: T; age: number; life: number }> = [];
    for (const entry of this.entries) {
      entry.age += dt;
      if (entry.age >= entry.life) {
        expired.push(entry.item);
      } else {
        alive.push(entry);
      }
    }
    this.entries = alive;
    return expired;
  }

  /**
   * The alive entries with their current age (seconds since added). Returns
   * the internal array, so callers may also remove the oldest entry from
   * index 0 (used for the global effect cap).
   */
  get items(): Array<{ item: T; age: number; life: number }> {
    return this.entries;
  }

  /** Number of alive effects. */
  get size(): number {
    return this.entries.length;
  }
}