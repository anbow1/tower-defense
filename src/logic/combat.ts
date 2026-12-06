import { BARBED_WIRE, ENEMIES, WALL_INFANTRY_FACTOR } from './data';
import { enemyPosition } from './enemy';
import type { Enemy } from './enemy';
import { blockingWall, towerStats } from './buildings';
import type { Buildings, Tower } from './buildings';
import type { GameMap, Vec2 } from './map';
import type { EnemyKind, TowerKind } from './types';

/**
 * Armor at or above which a vehicle rolls over wire instead of being stopped
 * by it. Light tanks and up crush it; soft skins and halftracks do not.
 */
export const WIRE_CRUSH_ARMOR = 20;

/** How much one second of dragging along a wire costs it, in hp. */
export const WIRE_WEAR_PER_SECOND = 10;

/**
 * Flat damage reduction is a threshold, not a subtraction: a shell only bites
 * once its penetration matches the plate. Below that threshold a hit still
 * does something, but very little.
 */
export function effectiveDamage(damage: number, penetration: number, armor: number): number {
  if (armor <= 0 || penetration >= armor) return damage;
  return damage * 0.5 * (penetration / armor) ** 2;
}

/** Straight-line distance between two points, in tiles. */
export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/**
 * The enemy the tower should shoot: alive, in range, and furthest along the
 * path, so the threat nearest the base goes first. Ties break on lower id.
 */
export function findTarget(tower: Tower, enemies: Enemy[], map: GameMap): Enemy | null {
  const { range } = towerStats(tower);
  let best: Enemy | null = null;

  for (const enemy of enemies) {
    if (!enemy.alive) continue;
    if (distance(enemyPosition(enemy, map), tower) > range) continue;
    if (
      best === null ||
      enemy.distance > best.distance ||
      (enemy.distance === best.distance && enemy.id < best.id)
    ) {
      best = enemy;
    }
  }

  return best;
}

export interface ShotEvent {
  towerId: number;
  towerKind: TowerKind;
  targetId: number;
  /** Muzzle of the tower, in tile space. */
  from: Vec2;
  /** Where the shot landed. */
  to: Vec2;
  splashRadius: number;
}

/** An enemy shot at a tower. `from` is the enemy, `to` where the shot landed. */
export interface EnemyShotEvent {
  enemyId: number;
  enemyKind: EnemyKind;
  towerId: number;
  from: Vec2;
  to: Vec2;
  /** Set when a wall stopped the shot: `to` is then the wall, not the tower. */
  wallId?: number;
}

/** A bazooka shot fired by an infantry squad at an armoured vehicle. */
export interface BazookaShotEvent {
  towerId: number;
  targetId: number;
  /** The firing tower's tile. */
  x: number;
  y: number;
  /** The target's tile where the shot was aimed. */
  tx: number;
  ty: number;
}

/**
 * Vehicle armour at or above which a squad spends a bazooka shot. Infantry
 * and motorcycles (and light softskins) are not worth an anti-tank rocket.
 */
export const BAZOOKA_MIN_ARMOR = 8;

/** A tower whose hit points reached zero from enemy fire. */
export interface TowerDestroyedEvent {
  towerId: number;
  towerKind: TowerKind;
  x: number;
  y: number;
  enemyId: number;
}

/** A sandbag wall whose hit points reached zero from enemy fire. */
export interface WallDestroyedEvent {
  wallId: number;
  /** Canonical tile of the edge the wall stood on. */
  x: number;
  y: number;
  side: 'N' | 'W';
  enemyId: number;
}

/** Everything one tick of enemy fire produced. */
export interface EnemyAttackResult {
  enemyShots: EnemyShotEvent[];
  towersDestroyed: TowerDestroyedEvent[];
  wallsDestroyed: WallDestroyedEvent[];
}

export interface KillEvent {
  enemyId: number;
  enemyKind: EnemyKind;
  towerId: number;
  /** Points the player earns for this kill. */
  reward: number;
  position: Vec2;
}

/** Everything one tick of tower fire produced. */
export interface CombatResult {
  shots: ShotEvent[];
  kills: KillEvent[];
  /** Bazooka shots fired by squads this tick. */
  bazookaShots: BazookaShotEvent[];
}

/**
 * Hit `enemy` for `damage`. Returns true when this hit is the killing blow.
 * An already dead enemy takes nothing more.
 */
export function applyHit(enemy: Enemy, damage: number, penetration: number): boolean {
  if (!enemy.alive) return false;

  enemy.hp -= effectiveDamage(damage, penetration, enemy.armor);
  if (enemy.hp > 0) return false;

  enemy.hp = 0;
  enemy.alive = false;
  return true;
}

/**
 * The vehicle a squad's bazooka should shoot: alive, a vehicle with armor at
 * least `BAZOOKA_MIN_ARMOR`, and within `range`. The highest armor goes
 * first; ties break on the one furthest along the path, then the lower id.
 */
export function findBazookaTarget(
  tower: Tower,
  enemies: Enemy[],
  map: GameMap,
  range: number,
): Enemy | null {
  let best: Enemy | null = null;

  for (const enemy of enemies) {
    if (!enemy.alive) continue;
    if (!ENEMIES[enemy.kind].isVehicle) continue;
    if (enemy.armor < BAZOOKA_MIN_ARMOR) continue;
    if (distance(enemyPosition(enemy, map), tower) > range) continue;
    if (
      best === null ||
      enemy.armor > best.armor ||
      (enemy.armor === best.armor &&
        (enemy.distance > best.distance ||
          (enemy.distance === best.distance && enemy.id < best.id)))
    ) {
      best = enemy;
    }
  }

  return best;
}

/**
 * Advance every tower by `dt` and fire whatever is ready. Each tower fires at
 * most once per call. Splash towers hurt everyone near the target, and each
 * victim is measured against its own armor. A squad's bazooka runs on its own
 * cadence and its own per-wave ammo, independent of the rifles.
 */
export function updateTowers(
  buildings: Buildings,
  enemies: Enemy[],
  map: GameMap,
  dt: number,
): CombatResult {
  const shots: ShotEvent[] = [];
  const kills: KillEvent[] = [];
  const bazookaShots: BazookaShotEvent[] = [];

  for (const tower of buildings.towers) {
    if (tower.destroyed) continue;
    tower.cooldown = Math.max(0, tower.cooldown - dt);
    tower.bazookaCooldown = Math.max(0, tower.bazookaCooldown - dt);

    // Bazooka: only squads have one; it fires at armoured vehicles on its
    // own reload, spending one of the wave's limited shots.
    const bazooka = towerStats(tower).bazooka;
    if (bazooka && tower.bazookaShots > 0 && tower.bazookaCooldown <= 0) {
      const vehicle = findBazookaTarget(tower, enemies, map, bazooka.range);
      if (vehicle) {
        const vehiclePos = enemyPosition(vehicle, map);
        bazookaShots.push({
          towerId: tower.id,
          targetId: vehicle.id,
          x: tower.x,
          y: tower.y,
          tx: vehiclePos.x,
          ty: vehiclePos.y,
        });
        tower.bazookaShots -= 1;
        tower.bazookaCooldown = bazooka.reload;
        if (applyHit(vehicle, bazooka.damage, bazooka.penetration)) {
          tower.kills += 1;
          kills.push({
            enemyId: vehicle.id,
            enemyKind: vehicle.kind,
            towerId: tower.id,
            reward: ENEMIES[vehicle.kind].reward,
            position: enemyPosition(vehicle, map),
          });
        }
      }
    }

    if (tower.cooldown > 0) continue;

    const target = findTarget(tower, enemies, map);
    if (!target) continue;

    const stats = towerStats(tower);
    const targetPos = enemyPosition(target, map);

    shots.push({
      towerId: tower.id,
      towerKind: tower.kind,
      targetId: target.id,
      from: { x: tower.x, y: tower.y },
      to: targetPos,
      splashRadius: stats.splashRadius,
    });
    tower.cooldown = 1 / stats.fireRate;

    for (const victim of victimsOf(stats.splashRadius, target, enemies, map, targetPos)) {
      if (!applyHit(victim, stats.damage, stats.penetration)) continue;
      tower.kills += 1;
      kills.push({
        enemyId: victim.id,
        enemyKind: victim.kind,
        towerId: tower.id,
        reward: ENEMIES[victim.kind].reward,
        position: enemyPosition(victim, map),
      });
    }
  }

  return { shots, kills, bazookaShots };
}

/**
 * Who a shot damages: the target alone for a direct-hit gun, or every living
 * enemy inside the blast for a mortar or howitzer.
 */
function victimsOf(
  splashRadius: number,
  target: Enemy,
  enemies: Enemy[],
  map: GameMap,
  targetPos: Vec2,
): Enemy[] {
  if (splashRadius <= 0) return [target];
  return enemies.filter(
    (enemy) => enemy.alive && distance(enemyPosition(enemy, map), targetPos) <= splashRadius,
  );
}

/**
 * The tower the enemy should shoot: not destroyed and within its attack
 * range, nearest to the enemy first. Ties break on lower tower id.
 */
export function findTowerTarget(enemy: Enemy, buildings: Buildings, map: GameMap): Tower | null {
  const { range } = ENEMIES[enemy.kind].attack;
  const position = enemyPosition(enemy, map);
  let best: Tower | null = null;
  let bestDist = Infinity;

  for (const tower of buildings.towers) {
    if (tower.destroyed) continue;
    const dist = distance(position, tower);
    if (dist > range) continue;
    if (dist < bestDist || (dist === bestDist && best !== null && tower.id < best.id)) {
      best = tower;
      bestDist = dist;
    }
  }

  return best;
}

/**
 * Advance every alive enemy's attack cooldown by `dt` and fire whatever is
 * ready at the nearest tower in range. An enemy with no target keeps its
 * cooldown at 0, so it fires as soon as something comes in range. Enemies
 * killed this tick are already `alive === false` and never shoot.
 *
 * A standing sandbag wall across the line of fire takes the shot instead of
 * the tower. Non-vehicle enemies only scratch it for
 * `WALL_INFANTRY_FACTOR` of their damage; vehicles do full damage.
 */
export function updateEnemyAttacks(
  enemies: Enemy[],
  buildings: Buildings,
  map: GameMap,
  dt: number,
): EnemyAttackResult {
  const enemyShots: EnemyShotEvent[] = [];
  const towersDestroyed: TowerDestroyedEvent[] = [];
  const wallsDestroyed: WallDestroyedEvent[] = [];

  for (const enemy of enemies) {
    if (!enemy.alive) continue;
    enemy.attackCooldown = Math.max(0, enemy.attackCooldown - dt);
    if (enemy.attackCooldown > 0) continue;

    const target = findTowerTarget(enemy, buildings, map);
    if (!target) continue;

    const { damage, fireRate } = ENEMIES[enemy.kind].attack;
    const from = enemyPosition(enemy, map);
    const towerPoint: Vec2 = { x: target.x, y: target.y };

    const blocker = blockingWall(buildings.walls, from, towerPoint);
    if (blocker) {
      const wallDamage = ENEMIES[enemy.kind].isVehicle
        ? damage
        : damage * WALL_INFANTRY_FACTOR;

      enemyShots.push({
        enemyId: enemy.id,
        enemyKind: enemy.kind,
        towerId: target.id,
        from,
        to: blocker.point,
        wallId: blocker.wall.id,
      });
      enemy.attackCooldown = 1 / fireRate;

      if (buildings.damageWall(blocker.wall, wallDamage)) {
        wallsDestroyed.push({
          wallId: blocker.wall.id,
          x: blocker.wall.x,
          y: blocker.wall.y,
          side: blocker.wall.side,
          enemyId: enemy.id,
        });
      }
      continue;
    }

    enemyShots.push({
      enemyId: enemy.id,
      enemyKind: enemy.kind,
      towerId: target.id,
      from,
      to: towerPoint,
    });
    enemy.attackCooldown = 1 / fireRate;

    if (buildings.damageTower(target, damage)) {
      towersDestroyed.push({
        towerId: target.id,
        towerKind: target.kind,
        x: target.x,
        y: target.y,
        enemyId: enemy.id,
      });
    }
  }

  return { enemyShots, towersDestroyed, wallsDestroyed };
}

/**
 * The speed factor to hand `moveEnemy` for this tick.
 *
 * Wire only acts on the tile the enemy is standing on. Armored vehicles crush
 * it outright; everyone else is slowed while the wire wears out under them.
 */
export function wireEffect(
  enemy: Enemy,
  buildings: Buildings,
  map: GameMap,
  dt: number,
): number {
  if (!enemy.alive) return 1;

  const position = enemyPosition(enemy, map);
  const wire = buildings.wireAt(Math.round(position.x), Math.round(position.y));
  if (!wire) return 1;

  if (enemy.armor >= WIRE_CRUSH_ARMOR) {
    buildings.removeWire(wire);
    return 1;
  }

  buildings.damageWire(wire, WIRE_WEAR_PER_SECOND * dt);
  return BARBED_WIRE.slowFactor;
}