import { describe, it, expect } from 'vitest';
import { ENEMIES, TOWERS, BARBED_WIRE } from '../src/logic/data';
import type { EnemyKind, TowerKind } from '../src/logic/types';

const ENEMY_ORDER: EnemyKind[] = [
  'infantry',
  'motorcycle',
  'halftrack',
  'artillery',
  'lightTank',
  'mediumTank',
  'tiger',
  'kingTiger',
  'maus',
];

const TOWER_KINDS: TowerKind[] = ['mg', 'mortar', 'atGun', 'howitzer', 'rocket', 'squad'];

describe('enemy data', () => {
  it('has an entry for every EnemyKind whose kind matches its key', () => {
    for (const [key, enemy] of Object.entries(ENEMIES)) {
      expect(enemy.kind).toBe(key);
    }
    expect(Object.keys(ENEMIES)).toHaveLength(ENEMY_ORDER.length);
    for (const kind of ENEMY_ORDER) {
      expect(ENEMIES[kind]).toBeDefined();
    }
  });

  it('hp strictly increases from infantry to maus in the listed order', () => {
    for (let i = 1; i < ENEMY_ORDER.length; i++) {
      const prev = ENEMIES[ENEMY_ORDER[i - 1]];
      const cur = ENEMIES[ENEMY_ORDER[i]];
      expect(cur.hp).toBeGreaterThan(prev.hp);
    }
  });

  it('maus has the highest armor', () => {
    const maxArmor = Math.max(...Object.values(ENEMIES).map((e) => e.armor));
    expect(ENEMIES.maus.armor).toBe(maxArmor);
  });
});

describe('tower data', () => {
  it('has an entry for every TowerKind whose kind matches its key', () => {
    for (const [key, tower] of Object.entries(TOWERS)) {
      expect(tower.kind).toBe(key);
    }
    expect(Object.keys(TOWERS)).toHaveLength(TOWER_KINDS.length);
  });

  it('every tower has exactly 3 levels', () => {
    for (const kind of TOWER_KINDS) {
      expect(TOWERS[kind].levels).toHaveLength(3);
    }
  });

  it('every level has positive damage, range, fireRate, and cost', () => {
    for (const kind of TOWER_KINDS) {
      for (const level of TOWERS[kind].levels) {
        expect(level.damage).toBeGreaterThan(0);
        expect(level.range).toBeGreaterThan(0);
        expect(level.fireRate).toBeGreaterThan(0);
        expect(level.cost).toBeGreaterThan(0);
      }
    }
  });
});

describe('barbed wire', () => {
  it('has the expected static values', () => {
    expect(BARBED_WIRE).toEqual({ cost: 15, slowFactor: 0.4, hp: 60 });
  });
});