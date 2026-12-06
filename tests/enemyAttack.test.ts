import { describe, it, expect, beforeEach } from 'vitest';
import { Buildings } from '../src/logic/buildings';
import type { Tower } from '../src/logic/buildings';
import { findTowerTarget, updateEnemyAttacks } from '../src/logic/combat';
import { Wallet } from '../src/logic/economy';
import { Game } from '../src/logic/game';
import { createEnemy } from '../src/logic/enemy';
import type { Enemy } from '../src/logic/enemy';
import { ENEMIES } from '../src/logic/data';
import { DEFAULT_MAP } from '../src/logic/map';

let wallet: Wallet;
let buildings: Buildings;

beforeEach(() => {
  wallet = new Wallet(10_000);
  buildings = new Buildings(DEFAULT_MAP);
});

/** Infantry standing `along` tiles down the default path. */
function enemyAt(id: number, along: number): Enemy {
  const enemy = createEnemy(id, 'infantry');
  enemy.distance = along;
  return enemy;
}

describe('findTowerTarget', () => {
  it('picks the nearest tower in range', () => {
    // Enemy at distance 3 stands on tile (3, 3).
    const enemy = enemyAt(1, 3);
    const near = buildings.placeTower('mg', 3, 4, wallet)!; // distance 1
    const far = buildings.placeTower('mg', 1, 2, wallet)!; // distance sqrt(5) ~ 2.24
    expect(findTowerTarget(enemy, buildings, DEFAULT_MAP)).toBe(near);
    expect(far.id).not.toBe(near.id);
  });

  it('ignores destroyed towers', () => {
    const enemy = enemyAt(1, 3);
    const near = buildings.placeTower('mg', 3, 4, wallet)!;
    const far = buildings.placeTower('mg', 1, 2, wallet)!;
    expect(buildings.damageTower(near, 1000)).toBe(true);
    expect(findTowerTarget(enemy, buildings, DEFAULT_MAP)).toBe(far);
  });

  it('ignores towers out of range', () => {
    const enemy = enemyAt(1, 3); // (3, 3), infantry range 2.5
    buildings.placeTower('mg', 10, 7, wallet)!; // distance ~8.06
    expect(findTowerTarget(enemy, buildings, DEFAULT_MAP)).toBeNull();

    // The nearest one destroyed, only the out-of-range one left: still null.
    const other = new Buildings(DEFAULT_MAP);
    const near = other.placeTower('mg', 3, 4, wallet)!;
    other.damageTower(near, 1000);
    other.placeTower('mg', 10, 7, wallet)!;
    expect(findTowerTarget(enemy, other, DEFAULT_MAP)).toBeNull();
  });

  it('breaks distance ties on the lower tower id', () => {
    const enemy = enemyAt(1, 3);
    // (3, 2) and (3, 4) are both exactly 1 tile from (3, 3).
    const first = buildings.placeTower('mg', 3, 2, wallet)!; // id 1
    const second = buildings.placeTower('mg', 3, 4, wallet)!; // id 2
    expect(findTowerTarget(enemy, buildings, DEFAULT_MAP)).toBe(first);

    // Placed in the other order, the lower id still wins.
    const other = new Buildings(DEFAULT_MAP);
    const lower = other.placeTower('mg', 3, 4, wallet)!; // id 1
    other.placeTower('mg', 3, 2, wallet)!; // id 2
    expect(findTowerTarget(enemy, other, DEFAULT_MAP)).toBe(lower);
    expect(second.id).toBe(2);
  });
});

describe('updateEnemyAttacks', () => {
  it('fires only when the cooldown reaches 0, then resets it to 1 / fireRate', () => {
    const enemy = enemyAt(1, 3);
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    // Infantry: initial cooldown 0.5 / 1.0 = 0.5 s, fireRate 1.0 -> 1 s between shots.
    expect(enemy.attackCooldown).toBeCloseTo(0.5);

    let result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0.2);
    expect(result.enemyShots).toHaveLength(0);
    expect(enemy.attackCooldown).toBeCloseTo(0.3);

    result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0.3);
    expect(result.enemyShots).toHaveLength(1);
    expect(enemy.attackCooldown).toBeCloseTo(1 / ENEMIES.infantry.attack.fireRate);

    // The shot event points from the enemy at the tower tile.
    expect(result.enemyShots[0]).toEqual({
      enemyId: 1,
      enemyKind: 'infantry',
      towerId: tower.id,
      from: { x: 3, y: 3 },
      to: { x: 3, y: 4 },
    });

    // Not ready again for a full second.
    result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0.9);
    expect(result.enemyShots).toHaveLength(0);
    expect(result.towersDestroyed).toHaveLength(0);
  });

  it('damages the tower by the enemy attack damage', () => {
    const enemy = createEnemy(1, 'maus');
    enemy.distance = 3;
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    enemy.attackCooldown = 0;

    const result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(result.enemyShots).toHaveLength(1);
    expect(result.towersDestroyed).toHaveLength(0);
    expect(tower.hp).toBe(tower.maxHp - ENEMIES.maus.attack.damage);
  });

  it('emits a destroyed event exactly once when the tower dies', () => {
    const enemy = enemyAt(1, 3);
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    buildings.damageTower(tower, tower.maxHp - 1); // one point of hp left
    enemy.attackCooldown = 0;

    const first = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(first.enemyShots).toHaveLength(1);
    expect(first.towersDestroyed).toEqual([
      {
        towerId: tower.id,
        towerKind: 'mg',
        x: tower.x,
        y: tower.y,
        enemyId: 1,
      },
    ]);
    expect(tower.destroyed).toBe(true);
    expect(tower.hp).toBe(0);

    // Later ticks: the wreck is no longer a target, nothing more is emitted.
    for (let i = 0; i < 30; i++) {
      const later = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0.5);
      expect(later.enemyShots).toHaveLength(0);
      expect(later.towersDestroyed).toHaveLength(0);
    }
  });

  it('keeps the cooldown at 0 with no target and fires as soon as one comes in range', () => {
    // Distance 20 puts the enemy at tile (12, 11), far from any tower.
    const enemy = enemyAt(1, 20);
    const far = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 5);
    expect(far.enemyShots).toHaveLength(0);
    expect(enemy.attackCooldown).toBe(0);

    // A tower appears next to the enemy: the enemy fires on the very next tick.
    const tower: Tower = buildings.placeTower('mg', 12, 10, wallet)!;
    const result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(result.enemyShots).toHaveLength(1);
    expect(result.enemyShots[0].towerId).toBe(tower.id);
  });

  it('dead enemies never shoot and never tick their cooldown', () => {
    const enemy = enemyAt(1, 3);
    enemy.alive = false;
    enemy.attackCooldown = 0.7;
    buildings.placeTower('mg', 3, 4, wallet)!;

    const result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 1);
    expect(result.enemyShots).toHaveLength(0);
    expect(result.towersDestroyed).toHaveLength(0);
    expect(enemy.attackCooldown).toBe(0.7);
  });
});

describe('Game integration: enemies shoot at towers', () => {
  it('an MG nest beside the path draws fire during wave 1', () => {
    const game = new Game();
    // The first path segment runs along y = 3 from x = 0 to x = 6.
    const tower = game.buildTower('mg', 3, 2)!;
    expect(tower).not.toBeNull();

    game.startNextWave();
    const step = 0.1;
    let shots = 0;
    let destroyedEvents = 0;
    let cleared = false;
    for (let i = 0; i < 1200 && game.phase === 'wave'; i++) {
      const events = game.update(step);
      shots += events.enemyShots.length;
      destroyedEvents += events.towersDestroyed.length;
      if (events.waveCleared !== null) cleared = true;
    }

    expect(shots).toBeGreaterThan(0);
    expect(tower.hp < tower.maxHp || cleared).toBe(true);
    // Infantry cannot destroy a level 0 MG nest in wave 1.
    expect(destroyedEvents).toBe(0);
    expect(tower.destroyed).toBe(false);
  }, 30_000);
});