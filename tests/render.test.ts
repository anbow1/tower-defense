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
import { World, laneOffset, wallTransform, nearestOnRoute } from '../src/render/world';
import { ROAD_HALF_WIDTH } from '../src/render/terrain';

const ENEMY_KINDS = Object.keys(ENEMIES) as EnemyKind[];
const TANK_KINDS: EnemyKind[] = ['lightTank', 'mediumTank', 'tiger', 'kingTiger', 'maus'];
const TOWER_KINDS: TowerKind[] = ['mg', 'mortar', 'atGun', 'howitzer', 'rocket', 'squad'];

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
    // Distance 9 is on the vertical run after the first bend, moving +y
    // (which is +z in world).
    expect(headingAt(DEFAULT_MAP, 9)).toBeCloseTo(-Math.PI / 2);
  });
});

describe('diffIds', () => {
  it('reports added and removed ids, sorted', () => {
    expect(diffIds([1, 2, 3], [2, 3, 4])).toEqual({ added: [4], removed: [1] });
  });
});

describe('laneOffset', () => {
  it('returns only -0.9, 0 or 0.9, deterministically per id', () => {
    for (const id of [0, 1, 2, 3, 7, 42, -1, -5, 100, 999]) {
      const off = laneOffset(id, 'infantry');
      expect([-0.9, 0, 0.9]).toContain(off);
      expect(laneOffset(id, 'infantry')).toBe(off);
    }
    expect(laneOffset(0, 'infantry')).toBe(-0.9);
    expect(laneOffset(1, 'infantry')).toBe(0);
    expect(laneOffset(2, 'infantry')).toBeCloseTo(0.9);
  });

  it('puts every heavy vehicle in the middle lane', () => {
    const heavy = [
      'halftrack',
      'artillery',
      'lightTank',
      'mediumTank',
      'tiger',
      'kingTiger',
      'maus',
    ] as const;
    for (const kind of heavy) {
      for (const id of [0, 1, 2, 5, 42, 999]) {
        expect(laneOffset(id, kind), `${kind} id ${id}`).toBe(0);
      }
    }
  });
});

describe('wallTransform', () => {
  it('puts N of (3, 5) on the north edge midpoint, unrotated', () => {
    expect(wallTransform({ x: 3, y: 5, side: 'N' })).toEqual({
      tileX: 3,
      tileY: 4.5,
      rotationY: 0,
    });
  });

  it('puts W of (3, 5) on the west edge midpoint, rotated 90 degrees', () => {
    expect(wallTransform({ x: 3, y: 5, side: 'W' })).toEqual({
      tileX: 2.5,
      tileY: 5,
      rotationY: Math.PI / 2,
    });
  });
});

describe('nearestOnRoute', () => {
  // An L: along +x to (10, 0), then along +y to (10, 10).
  const L = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ];

  it('projects onto the segment the point is closest to', () => {
    const first = nearestOnRoute(L, 4, -3);
    expect(first.point).toEqual({ x: 4, y: 0 });
    expect(first.dir).toEqual({ x: 1, y: 0 });
  });

  it('picks the other leg once past the corner', () => {
    const second = nearestOnRoute(L, 12, 4);
    expect(second.point).toEqual({ x: 10, y: 4 });
    expect(second.dir).toEqual({ x: 0, y: 1 });
  });

  it('clamps to the end of the polyline', () => {
    const past = nearestOnRoute(L, 3, 14);
    expect(past.point).toEqual({ x: 10, y: 10 });
    expect(past.dir).toEqual({ x: 0, y: 1 });
  });

  it('answers with the query point for an empty polyline', () => {
    const empty = nearestOnRoute([], 2, 5);
    expect(empty.point).toEqual({ x: 2, y: 5 });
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
    // Tower model plus its (hidden) health bar.
    expect(scene.children.length).toBe(before + 2);

    game.sellTower(tower!);
    world.sync();
    expect(scene.children.length).toBe(before);
  });

  it('swaps tower materials for burnt ones when destroyed and back after repair', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const tower = game.buildTower('mg', 4, 6);
    expect(tower).not.toBeNull();
    world.sync();
    const group = scene.children.find((c) => c.name === 'mg') as THREE.Group;
    const originalMats = new Set<THREE.Material>();
    group.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m && !Array.isArray(m)) originalMats.add(m);
    });
    expect(originalMats.size).toBeGreaterThan(0);

    game.buildings.damageTower(tower!, tower!.maxHp);
    world.sync();
    let hasBurnt = false;
    group.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m && !Array.isArray(m) && !originalMats.has(m)) hasBurnt = true;
    });
    expect(hasBurnt).toBe(true);

    game.wallet.earn(10000);
    expect(game.repairTower(tower!)).toBe(true);
    world.sync();
    group.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m && !Array.isArray(m)) expect(originalMats.has(m)).toBe(true);
    });
  });

  it('syncs walls in and out on their tile edges', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const before = scene.children.length;

    const wall = game.buildWall(2, 8, 'N');
    expect(wall).not.toBeNull();
    world.sync();
    const obj = scene.children.find((c) => c.name === 'wall_sandbag');
    expect(obj).toBeDefined();
    // The model sits on the north edge midpoint of tile (2, 8), sunk a bit.
    const mid = tileToWorld(2, 7.5, DEFAULT_MAP);
    expect(obj!.position.x).toBeCloseTo(mid.x);
    expect(obj!.position.z).toBeCloseTo(mid.z);
    expect(obj!.position.y).toBeCloseTo(mid.y - 0.05);
    expect(obj!.rotation.y).toBe(0);

    const west = game.buildWall(3, 8, 'W');
    expect(west).not.toBeNull();
    world.sync();
    const westObj = scene.children.filter((c) => c.name === 'wall_sandbag')[1];
    const westMid = tileToWorld(2.5, 8, DEFAULT_MAP);
    expect(westObj.position.x).toBeCloseTo(westMid.x);
    expect(westObj.position.z).toBeCloseTo(westMid.z);
    expect(westObj.rotation.y).toBeCloseTo(Math.PI / 2);

    game.sellWall(wall!);
    game.sellWall(west!);
    world.sync();
    expect(scene.children.length).toBe(before);
  });

  it('shows rubble for destroyed walls and restores them on repair', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const wall = game.buildWall(2, 8, 'N');
    expect(wall).not.toBeNull();
    world.sync();
    const obj = scene.children.find((c) => c.name === 'wall_sandbag')!;

    const originalMats = new Set<THREE.Material>();
    obj.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m && !Array.isArray(m)) originalMats.add(m);
    });
    expect(originalMats.size).toBeGreaterThan(0);

    game.buildings.damageWall(wall!, wall!.maxHp);
    world.sync();
    // Rubble: flattened, spread wider, darkened.
    expect(obj.scale.x).toBe(1);
    expect(obj.scale.y).toBeCloseTo(0.4);
    expect(obj.scale.z).toBeCloseTo(2.4);
    let hasBurnt = false;
    obj.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m && !Array.isArray(m) && !originalMats.has(m)) hasBurnt = true;
    });
    expect(hasBurnt).toBe(true);

    game.wallet.earn(10000);
    expect(game.repairWall(wall!)).toBe(true);
    world.sync();
    expect(obj.scale.x).toBe(1);
    expect(obj.scale.y).toBeCloseTo(1.5);
    expect(obj.scale.z).toBeCloseTo(1.8);
    obj.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (m && !Array.isArray(m)) expect(originalMats.has(m)).toBe(true);
    });
  });

  it('stretches a wire across the whole road on a straight path tile', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const wire = game.buildWire(3, 3);
    expect(wire).not.toBeNull();
    world.sync();

    const obj = scene.children.find((c) => c.name === 'wire');
    expect(obj).toBeDefined();
    // Tile (3, 3) lies on the straight run from (0, 3) to (6, 3), so the road
    // runs along world X and the wire has to cover world Z.
    expect(obj!.rotation.y).toBeCloseTo(0);
    const size = new THREE.Box3().setFromObject(obj!).getSize(new THREE.Vector3());
    expect(size.z).toBeGreaterThanOrEqual(2 * ROAD_HALF_WIDTH);
    // And it stands on the road centre, not off to one side.
    const mid = tileToWorld(3, 3, DEFAULT_MAP);
    expect(obj!.position.x).toBeCloseTo(mid.x);
    expect(obj!.position.z).toBeCloseTo(mid.z);
  });
});