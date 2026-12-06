import { describe, it, expect } from 'vitest';
import { DEFAULT_MAP, distanceToRoute, pathLength } from '../src/logic/map';
import { createEnemy, moveEnemy, enemyPosition } from '../src/logic/enemy';
import { ENEMIES } from '../src/logic/data';

describe('createEnemy', () => {
  it('builds an enemy from the ENEMIES data', () => {
    const e = createEnemy(7, 'infantry');
    expect(e.id).toBe(7);
    expect(e.kind).toBe('infantry');
    expect(e.hp).toBe(ENEMIES.infantry.hp);
    expect(e.maxHp).toBe(ENEMIES.infantry.hp);
    expect(e.armor).toBe(ENEMIES.infantry.armor);
    expect(e.speed).toBe(ENEMIES.infantry.speed);
    expect(e.distance).toBe(0);
    expect(e.slowedUntil).toBe(0);
    expect(e.alive).toBe(true);
    expect(e.reachedBase).toBe(false);
  });

  it('applies the hp multiplier and rounds', () => {
    const e = createEnemy(1, 'maus', 1.5);
    expect(e.hp).toBe(Math.round(ENEMIES.maus.hp * 1.5));
    expect(e.maxHp).toBe(e.hp);
  });
});

describe('moveEnemy', () => {
  it('moves infantry 1.2 tiles per second', () => {
    const e = createEnemy(1, 'infantry');
    moveEnemy(e, DEFAULT_MAP, 1);
    expect(e.distance).toBeCloseTo(1.2);
    expect(e.alive).toBe(true);
    expect(e.reachedBase).toBe(false);
  });

  it('applies the speed factor', () => {
    const e = createEnemy(1, 'infantry');
    moveEnemy(e, DEFAULT_MAP, 1, 0.5);
    expect(e.distance).toBeCloseTo(0.6);
  });

  it('accumulates over several steps', () => {
    const e = createEnemy(1, 'infantry');
    for (let i = 0; i < 10; i++) moveEnemy(e, DEFAULT_MAP, 0.1);
    expect(e.distance).toBeCloseTo(1.2);
  });

  it('marks an enemy that reaches the end as reachedBase and dead', () => {
    const e = createEnemy(1, 'infantry');
    e.distance = pathLength(DEFAULT_MAP) - 0.1;
    moveEnemy(e, DEFAULT_MAP, 1);
    expect(e.reachedBase).toBe(true);
    expect(e.alive).toBe(false);
  });

  it('does not move dead enemies', () => {
    const e = createEnemy(1, 'infantry');
    e.alive = false;
    moveEnemy(e, DEFAULT_MAP, 1);
    expect(e.distance).toBe(0);
    expect(e.reachedBase).toBe(false);
  });
});

describe('enemyPosition', () => {
  it('follows the rounded route', () => {
    const e = createEnemy(1, 'infantry');
    expect(enemyPosition(e, DEFAULT_MAP)).toEqual({ x: 0, y: 3 });
    e.distance = 3;
    expect(enemyPosition(e, DEFAULT_MAP)).toEqual({ x: 3, y: 3 });
    // Past the cut corner the enemy is already on the bend, and always exactly
    // on the walked route rather than the old sharp polyline.
    e.distance = 7;
    const p = enemyPosition(e, DEFAULT_MAP);
    expect(distanceToRoute(DEFAULT_MAP, p.x, p.y)).toBeLessThan(1e-9);
    expect(p.x).toBeGreaterThan(4);
    expect(p.y).toBeGreaterThan(3);
  });
});