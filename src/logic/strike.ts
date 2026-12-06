import { distance } from './combat';
import type { KillEvent } from './combat';
import type { Wallet } from './economy';
import { enemyPosition } from './enemy';
import type { Enemy } from './enemy';
import type { GameMap, Vec2 } from './map';
import { ENEMIES } from './data';

/**
 * The V2 rocket: a super weapon the player buys one at a time and fires at any
 * tile on the map. It flies for a fixed time, then kills everything inside its
 * blast outright, armour or no armour. Towers are never touched.
 */

/** Price of one V2 rocket, in points. */
export const ROCKET_COST = 800;

/** Seconds of game time from the launch to the impact. */
export const ROCKET_FLIGHT_TIME = 3;

/** Blast radius in tiles (1 tile = 2 world units, so 4 light-tank lengths). */
export const ROCKET_RADIUS = 6;

/** `KillEvent.towerId` of a strike kill: no tower fired it. */
export const STRIKE_TOWER_ID = -1;

/** A launch or a landing, reported to the renderer and the HUD. */
export interface StrikeEvent {
  x: number;
  y: number;
  phase: 'launch' | 'impact';
}

/** A rocket on its way. `remaining` is game time left until it lands. */
export interface PendingStrike {
  x: number;
  y: number;
  remaining: number;
}

/** What one `update` of the system produced. */
export interface StrikeUpdate {
  /** Rockets fired since the last update, reported once as 'launch'. */
  launched: PendingStrike[];
  /** Rockets that landed this update, reported once as 'impact'. */
  impacts: PendingStrike[];
}

/**
 * The rocket on the launcher and the rockets in the air. Owned by `Game`:
 * `buy` spends the wallet, `fire` spends the loaded rocket, and `update`
 * advances every flight by `dt` game seconds.
 */
export class StrikeSystem {
  private rocketLoaded = false;
  private pending: PendingStrike[] = [];
  /** Fired since the last update, so the launch is reported exactly once. */
  private justLaunched: PendingStrike[] = [];

  /** True while a bought rocket is waiting to be fired. */
  get loaded(): boolean {
    return this.rocketLoaded;
  }

  /** Rockets still in the air. */
  get inFlight(): number {
    return this.pending.length;
  }

  /**
   * Buy one rocket. False when one is already loaded or the wallet cannot pay
   * `ROCKET_COST`; nothing is spent when it returns false.
   */
  buy(wallet: Wallet): boolean {
    if (this.loaded) return false;
    if (!wallet.spend(ROCKET_COST)) return false;
    this.rocketLoaded = true;
    return true;
  }

  /**
   * Spend the loaded rocket on tile (`x`, `y`); fractional tiles are fine.
   * False when no rocket is loaded or the point is not a number.
   */
  fire(x: number, y: number): boolean {
    if (!this.loaded) return false;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    this.rocketLoaded = false;
    const strike: PendingStrike = { x, y, remaining: ROCKET_FLIGHT_TIME };
    this.pending.push(strike);
    this.justLaunched.push(strike);
    return true;
  }

  /**
   * Advance every rocket by `dt` seconds. A rocket lands the moment its time
   * runs out and is returned once, in `impacts`.
   */
  update(dt: number): StrikeUpdate {
    const launched = this.justLaunched;
    this.justLaunched = [];

    const impacts: PendingStrike[] = [];
    for (const strike of this.pending) {
      strike.remaining -= dt;
      if (strike.remaining <= 0) {
        strike.remaining = 0;
        impacts.push(strike);
      }
    }
    if (impacts.length > 0) {
      this.pending = this.pending.filter((strike) => strike.remaining > 0);
    }

    return { launched, impacts };
  }
}

/**
 * Kill every living enemy within `radius` tiles of (`x`, `y`), whatever its hp
 * or armour. Returns one `KillEvent` per victim so the caller can pay the
 * reward and the renderer can play the death animation and leave a corpse.
 */
export function strikeKills(
  enemies: Enemy[],
  map: GameMap,
  x: number,
  y: number,
  radius: number,
): KillEvent[] {
  const point: Vec2 = { x, y };
  const kills: KillEvent[] = [];

  for (const enemy of enemies) {
    if (!enemy.alive) continue;
    const position = enemyPosition(enemy, map);
    if (distance(position, point) > radius) continue;

    enemy.hp = 0;
    enemy.alive = false;
    kills.push({
      enemyId: enemy.id,
      enemyKind: enemy.kind,
      towerId: STRIKE_TOWER_ID,
      reward: ENEMIES[enemy.kind].reward,
      position,
    });
  }

  return kills;
}