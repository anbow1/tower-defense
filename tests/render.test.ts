import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_MAP } from '../src/logic/map';
import { ENEMIES } from '../src/logic/data';
import type { EnemyKind, TowerKind } from '../src/logic/types';
import { Game } from '../src/logic/game';
import { TILE, tileToWorld, worldToTile, headingAt } from '../src/render/coords';
import { diffIds } from '../src/render/sync';
import {
  createEnemyPlaceholder,
  createTowerPlaceholder,
} from '../src/render/placeholders';
import { World } from '../src/render/world';

const ENEMY_KINDS = Object.keys(ENEMIES) as EnemyKind[];
const TANK_KINDS: EnemyKind[] = ['lightTank', 'mediumTank', 'tiger', 'kingTiger', 'maus'];
const TOWER_KINDS: TowerKind[] = ['mg', 'mortar', 'atGun', 'howitzer'];

describe('coords', () => {
  it('round-trips tile <-> world for sample tiles', () => {
    for (const [x, y] of [
      [0, 0],
      [23, 15],
      [6, 11],
      [12, 7],
    ]) {
      const world = tileToWorld(x, y, DEFAULT_MAP);
      const back = worldToTile(world, DEFAULT_MAP);
      expect(back.x).toBe(x);
      expect(back.y).toBe(y);
    }
  });

  it('TILE is 2 world units', () => {
    expect(TILE).toBe(2);
  });

  it('headingAt follows the path direction', () => {
    // Distance 1 is on the first segment, moving +x.
    expect(headingAt(DEFAULT_MAP, 1)).toBeCloseTo(0);
    // Distance 7 is on the second segment, moving +y (which is +z in world).
    expect(headingAt(DEFAULT_MAP, 7)).toBeCloseTo(-Math.PI / 2);
  });
});

describe('diffIds', () => {
  it('reports added and removed ids, sorted', () => {
    expect(diffIds([1, 2, 3], [2, 3, 4])).toEqual({ added: [4], removed: [1] });
  });
});

describe('enemy placeholders', () => {
  it.each(ENEMY_KINDS)('%s fits the tile and stands on the ground', (kind) => {
    const group = createEnemyPlaceholder(kind);
    expect(group.name).toBe(kind);
    const box = new THREE.Box3().setFromObject(group);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeLessThanOrEqual(1.95);
    expect(box.min.y).toBeGreaterThanOrEqual(-0.01);
  });

  it.each(TANK_KINDS)('%s has a turret and a barrel', (kind) => {
    const group = createEnemyPlaceholder(kind);
    expect(group.getObjectByName('turret')).toBeDefined();
    expect(group.getObjectByName('barrel')).toBeDefined();
  });
});

describe('tower placeholders', () => {
  it.each(TOWER_KINDS)('%s has a turret and a barrel', (kind) => {
    const group = createTowerPlaceholder(kind, 1);
    expect(group.getObjectByName('turret')).toBeDefined();
    expect(group.getObjectByName('barrel')).toBeDefined();
  });
});

describe('World', () => {
  it('builds without throwing and syncs towers in and out', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    let built: World | undefined;
    expect(() => {
      built = new World(scene, game);
    }).not.toThrow();
    const world = built!;

    const before = scene.children.length;

    const tower = game.buildTower('mg', 1, 1);
    expect(tower).not.toBeNull();
    world.sync();
    expect(scene.children.length).toBe(before + 1);

    game.sellTower(tower!);
    world.sync();
    expect(scene.children.length).toBe(before);
  });
});