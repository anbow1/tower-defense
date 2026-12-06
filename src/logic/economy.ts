/**
 * Spendable currency. Points are earned from kills and wave clears and are
 * spent on towers, upgrades and wire.
 */
export class Wallet {
  private _points: number;

  constructor(startPoints: number) {
    this._points = Number.isFinite(startPoints) ? startPoints : 0;
  }

  get points(): number {
    return this._points;
  }

  canAfford(cost: number): boolean {
    if (!Number.isFinite(cost)) return false;
    return this._points >= cost;
  }

  /**
   * Pay `cost`. Returns false and changes nothing when the wallet cannot
   * afford it.
   */
  spend(cost: number): boolean {
    if (!this.canAfford(cost)) return false;
    this._points -= cost;
    return true;
  }

  /** Add `amount` points. Negative and NaN amounts are ignored. */
  earn(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this._points += amount;
  }
}

/**
 * Lifetime score. Unlike the wallet it never decreases: spending points does
 * not lower the score.
 */
export class Score {
  total = 0;

  /** Add `amount` to the score. Negative and NaN amounts are ignored. */
  add(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.total += amount;
  }
}