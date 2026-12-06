import { describe, it, expect, beforeEach } from 'vitest';
import {
  applyHit,
  distance,
  effectiveDamage,
  findTarget,
  updateTowers,
  wireEffect,
} from '../src/logic/combat';
import { Buildings } from '../src/logic/buildings';
import { Wallet } from '../src/logic/economy';
import { createEnemy } from '../src/logic/enemy';
import { BARBED_WIRE, ENEMIES, TOWERS } from '../src/logic/data';
import { DEFAULT_MAP } from '../src/logic/map';
import type { Enemy } from '../src/logic/enemy';

let wallet: Wallet;
let buildings: Buildings;

beforeEach(() => {
  wallet = new Wallet(10000);
  buildings = new Buildings(DEFAULT_MAP);
});

/** Enemy standing `along` tiles down the default path. */
function enemyAt(id: number, along: number, kind: Enemy['kind'] = 'infantry'): Enemy {
  const enemy = createEnemy(id, kind);
  enemy.distance = along;
  return enemy;
}

/** A weak enough enemy that one shot is a kill. */
function frailEnemyAt(id: number, along: number, kind: Enemy['kind'] = 'infantry'): Enemy {
  const enemy = createEnemy(id, kind, 0.1);
  enemy.distance = along;
  return enemy;
}

describe('effectiveDamage', () => {
  it('does full damage when there is no armor', () => {
    expect(effectiveDamage(30, 15, 0)).toBe(30);
    expect(effectiveDamage(30, 0, 0)).toBe(30);
    expect(effectiveDamage(8, 5, -3)).toBe(8);
  });

  it('does full damage when penetration reaches the armor', () => {
    expect(effectiveDamage(90, 40, 40)).toBe(90);
    expect(effectiveDamage(90, 41, 40)).toBe(90);
  });

  it('an MG L1 barely scratches a Tiger', () => {
    const mg = TOWERS.mg.levels[0];
    const hit = effectiveDamage(mg.damage, mg.penetration, ENEMIES.tiger.armor);
    expect(hit).toBeLessThan(0.1);
  });

  it('an AT gun L1 does full damage to a medium tank', () => {
    const atGun = TOWERS.atGun.levels[0];
    const hit = effectiveDamage(atGun.damage, atGun.penetration, ENEMIES.mediumTank.armor);
    expect(hit).toBe(90);
  });

  it('falls off steeply below the armor threshold', () => {
    // Squared falloff: half the needed penetration quarters the damage.
    expect(effectiveDamage(100, 50, 100)).toBeCloseTo(12.5);
    expect(effectiveDamage(100, 25, 100)).toBeCloseTo(3.125);
  });
});

describe('distance', () => {
  it('is euclidean', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(distance({ x: 2, y: 2 }, { x: 2, y: 2 })).toBe(0);
    expect(distance({ x: 1, y: 1 }, { x: 4, y: 5 })).toBe(5);
  });
});

describe('findTarget', () => {
  it('picks the enemy furthest along the path', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const near = enemyAt(1, 1);
    const far = enemyAt(2, 3);

    expect(findTarget(tower, [near, far], DEFAULT_MAP)).toBe(far);
    expect(findTarget(tower, [far, near], DEFAULT_MAP)).toBe(far);
  });

  it('ignores enemies that are already dead', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const dead = enemyAt(1, 3);
    dead.alive = false;

    expect(findTarget(tower, [dead], DEFAULT_MAP)).toBeNull();
  });

  it('ignores enemies out of range', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const outOfRange = enemyAt(1, 30);

    expect(findTarget(tower, [outOfRange], DEFAULT_MAP)).toBeNull();
  });

  it('breaks ties on the lower id', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const first = enemyAt(7, 3);
    const second = enemyAt(3, 3);

    expect(findTarget(tower, [first, second], DEFAULT_MAP)).toBe(second);
    expect(findTarget(tower, [second, first], DEFAULT_MAP)).toBe(second);
  });

  it('returns null with no enemies at all', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    expect(findTarget(tower, [], DEFAULT_MAP)).toBeNull();
  });
});

describe('applyHit', () => {
  it('reports the killing blow and zeroes hp', () => {
    const enemy = createEnemy(1, 'infantry', 0.1);
    expect(enemy.hp).toBe(4);

    expect(applyHit(enemy, 8, 5)).toBe(true);
    expect(enemy.hp).toBe(0);
    expect(enemy.alive).toBe(false);
  });

  it('reports false when the enemy survives', () => {
    const enemy = createEnemy(1, 'infantry');
    expect(applyHit(enemy, 8, 5)).toBe(false);
    expect(enemy.hp).toBe(32);
    expect(enemy.alive).toBe(true);
  });

  it('does nothing to an enemy that is already dead', () => {
    const enemy = createEnemy(1, 'infantry');
    enemy.alive = false;
    enemy.hp = 0;

    expect(applyHit(enemy, 8, 5)).toBe(false);
    expect(enemy.hp).toBe(0);
  });

  it('never leaves hp below zero', () => {
    const enemy = createEnemy(1, 'infantry');
    applyHit(enemy, 1000, 1000);
    expect(enemy.hp).toBe(0);
  });
});

describe('updateTowers', () => {
  it('waits for the cooldown to run out before firing', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const enemy = enemyAt(1, 3);
    tower.cooldown = 1;

    const waiting = updateTowers(buildings, [enemy], DEFAULT_MAP, 0.5);
    expect(waiting.shots).toHaveLength(0);
    expect(enemy.hp).toBe(enemy.maxHp);

    const fired = updateTowers(buildings, [enemy], DEFAULT_MAP, 0.5);
    expect(fired.shots).toHaveLength(1);
    expect(tower.cooldown).toBeCloseTo(1 / TOWERS.mg.levels[0].fireRate);
  });

  it('fires at most one shot per tower per call', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const enemy = frailEnemyAt(1, 3);
    tower.cooldown = 0;

    const first = updateTowers(buildings, [enemy], DEFAULT_MAP, 10);
    expect(first.shots).toHaveLength(1);
    expect(tower.cooldown).toBeCloseTo(1 / TOWERS.mg.levels[0].fireRate);
    expect(tower.kills).toBe(1);

    // Cooldown is now set, so the very next call cannot fire again.
    const second = updateTowers(buildings, [enemy], DEFAULT_MAP, 0);
    expect(second.shots).toHaveLength(0);
    expect(tower.kills).toBe(1);
  });

  it('emits a shot with the tower muzzle and the target position', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const enemy = enemyAt(1, 3);

    const { shots } = updateTowers(buildings, [enemy], DEFAULT_MAP, 0);
    expect(shots).toHaveLength(1);
    expect(shots[0].towerId).toBe(tower.id);
    expect(shots[0].towerKind).toBe('mg');
    expect(shots[0].targetId).toBe(1);
    expect(shots[0].from).toEqual({ x: 3, y: 4 });
    expect(shots[0].to).toEqual({ x: 3, y: 3 });
    expect(shots[0].splashRadius).toBe(0);
  });

  it('does not fire when nothing is in range', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const enemy = enemyAt(1, 30);

    const { shots, kills } = updateTowers(buildings, [enemy], DEFAULT_MAP, 0);
    expect(shots).toHaveLength(0);
    expect(kills).toHaveLength(0);
    expect(tower.cooldown).toBe(0);
  });

  it('reports a kill with the right reward and counts it', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const enemy = frailEnemyAt(1, 3);
    expect(enemy.hp).toBe(4);

    const { kills } = updateTowers(buildings, [enemy], DEFAULT_MAP, 0);
    expect(kills).toHaveLength(1);
    expect(kills[0].enemyId).toBe(1);
    expect(kills[0].enemyKind).toBe('infantry');
    expect(kills[0].towerId).toBe(tower.id);
    expect(kills[0].reward).toBe(ENEMIES.infantry.reward);
    expect(kills[0].reward).toBe(5);
    expect(kills[0].position).toEqual({ x: 3, y: 3 });
    expect(tower.kills).toBe(1);
  });

  it('splash hits two enemies standing close together', () => {
    const tower = buildings.placeTower('mortar', 5, 5, wallet)!;
    const close = enemyAt(1, 3);
    const touching = enemyAt(2, 4);

    const { shots, kills } = updateTowers(buildings, [close, touching], DEFAULT_MAP, 0);
    expect(shots).toHaveLength(1);
    expect(shots[0].splashRadius).toBeGreaterThan(0);
    expect(kills).toHaveLength(0);
    expect(close.hp).toBe(close.maxHp - TOWERS.mortar.levels[0].damage);
    expect(touching.hp).toBe(touching.maxHp - TOWERS.mortar.levels[0].damage);
  });

  it('splash counts every kill in the blast', () => {
    const tower = buildings.placeTower('mortar', 5, 5, wallet)!;
    const first = enemyAt(1, 3, 'infantry');
    const second = enemyAt(2, 4, 'infantry');
    first.hp = 10;
    second.hp = 10;

    const { kills } = updateTowers(buildings, [first, second], DEFAULT_MAP, 0);
    expect(kills).toHaveLength(2);
    expect(tower.kills).toBe(2);
  });

  it('a single target gun leaves the neighbour alone', () => {
    const tower = buildings.placeTower('mg', 5, 5, wallet)!;
    const close = enemyAt(1, 3);
    const touching = enemyAt(2, 4);

    const { shots } = updateTowers(buildings, [close, touching], DEFAULT_MAP, 0);
    expect(shots).toHaveLength(1);
    expect(shots[0].splashRadius).toBe(0);
    expect(shots[0].targetId).toBe(2);
    expect(touching.hp).toBe(touching.maxHp - TOWERS.mg.levels[0].damage);
    expect(close.hp).toBe(close.maxHp);
  });

  it('each tower fires on its own cadence', () => {
    const first = buildings.placeTower('mg', 3, 4, wallet)!;
    const second = buildings.placeTower('atGun', 3, 5, wallet)!;
    const enemy = enemyAt(1, 3);

    updateTowers(buildings, [enemy], DEFAULT_MAP, 0);
    expect(first.cooldown).toBeCloseTo(1 / TOWERS.mg.levels[0].fireRate);
    expect(second.cooldown).toBeCloseTo(1 / TOWERS.atGun.levels[0].fireRate);
  });
});

describe('wireEffect', () => {
  it('slows infantry on a wire tile and wears the wire down', () => {
    const wire = buildings.placeWire(3, 3, wallet)!;
    const enemy = enemyAt(1, 3);

    expect(wireEffect(enemy, buildings, DEFAULT_MAP, 1)).toBe(BARBED_WIRE.slowFactor);
    expect(wire.hp).toBe(BARBED_WIRE.hp - 10);
    expect(buildings.wireAt(3, 3)).toBe(wire);
  });

  it('slows light armor and keeps wearing the wire', () => {
    const wire = buildings.placeWire(3, 3, wallet)!;
    const halftrack = enemyAt(1, 3, 'halftrack');

    expect(wireEffect(halftrack, buildings, DEFAULT_MAP, 2)).toBe(BARBED_WIRE.slowFactor);
    expect(wire.hp).toBe(BARBED_WIRE.hp - 20);
  });

  it('a tank crushes the wire and is not slowed', () => {
    const wire = buildings.placeWire(3, 3, wallet)!;
    const tank = enemyAt(1, 3, 'lightTank');
    expect(tank.armor).toBe(20);

    expect(wireEffect(tank, buildings, DEFAULT_MAP, 1)).toBe(1);
    expect(buildings.wires).toHaveLength(0);
    expect(buildings.wireAt(3, 3)).toBeUndefined();
  });

  it('an enemy off the wire tile is unaffected', () => {
    buildings.placeWire(3, 3, wallet)!;
    const enemy = enemyAt(1, 10);

    expect(wireEffect(enemy, buildings, DEFAULT_MAP, 1)).toBe(1);
    expect(buildings.wires).toHaveLength(1);
  });

  it('a dead enemy does not touch the wire', () => {
    const wire = buildings.placeWire(3, 3, wallet)!;
    const enemy = enemyAt(1, 3);
    enemy.alive = false;

    expect(wireEffect(enemy, buildings, DEFAULT_MAP, 1)).toBe(1);
    expect(wire.hp).toBe(BARBED_WIRE.hp);
  });
});