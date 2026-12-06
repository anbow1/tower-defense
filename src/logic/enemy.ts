import { ENEMIES } from './data';
import type { EnemyKind } from './types';
import { pathLength, positionAt } from './map';
import type { GameMap, Vec2 } from './map';

export interface Enemy {
  id: number;
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  armor: number;
  /** Movement speed in tiles per second. */
  speed: number;
  /** Tiles travelled along the path from the spawn point. */
  distance: number;
  /** Game time (seconds) until which the enemy is slowed; 0 means not slowed. */
  slowedUntil: number;
  /** Seconds until the enemy can shoot a tower again; 0 means ready. */
  attackCooldown: number;
  alive: boolean;
  reachedBase: boolean;
}

/** Create an enemy of `kind`; `hpMultiplier` scales its hit points. */
export function createEnemy(id: number, kind: EnemyKind, hpMultiplier = 1): Enemy {
  const stats = ENEMIES[kind];
  const hp = Math.round(stats.hp * hpMultiplier);
  return {
    id,
    kind,
    hp,
    maxHp: hp,
    armor: stats.armor,
    speed: stats.speed,
    distance: 0,
    slowedUntil: 0,
    // The first shot comes a little after spawning, not instantly.
    attackCooldown: 0.5 / stats.attack.fireRate,
    alive: true,
    reachedBase: false,
  };
}

/**
 * Advance the enemy by `dt` seconds. `speedFactor` multiplies its speed
 * (used for slow effects). Does nothing if the enemy is not alive.
 */
export function moveEnemy(enemy: Enemy, map: GameMap, dt: number, speedFactor = 1): void {
  if (!enemy.alive) return;
  enemy.distance += enemy.speed * speedFactor * dt;
  if (enemy.distance >= pathLength(map)) {
    enemy.reachedBase = true;
    enemy.alive = false;
  }
}

/** Current position of the enemy on the map. */
export function enemyPosition(enemy: Enemy, map: GameMap): Vec2 {
  return positionAt(map, enemy.distance);
}

/**
 * Body length at or above which a vehicle is too wide for the three road
 * lanes and has to take the middle one.
 */
export const HEAVY_LENGTH = 1.5;

/** True when `kind` is too wide to share the road with anything else. */
export function isHeavy(kind: EnemyKind): boolean {
  return ENEMIES[kind].length >= HEAVY_LENGTH;
}

/**
 * Lane of enemy `id`, as an index into `[-0.9, 0, 0.9]`: 0, 1 or 2.
 * Light units spread over the three lanes by id; a heavy vehicle fills the
 * middle lane, where it overlaps the side lanes anyway.
 */
export function enemyLane(id: number, kind: EnemyKind): number {
  if (isHeavy(kind)) return 1;
  return ((id * 7) % 3 + 3) % 3;
}