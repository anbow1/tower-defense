import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { EffectPool } from '../src/render/effectPool';
import { Effects } from '../src/render/effects';
import { World } from '../src/render/world';
import { Game } from '../src/logic/game';
import type { GameEvents } from '../src/logic/game';
import type { EnemyShotEvent, KillEvent, ShotEvent, TowerDestroyedEvent } from '../src/logic/combat';

describe('EffectPool', () => {
  it('expires two items with different lives at the right step', () => {
    const pool = new EffectPool<string>();
    pool.add('short', 0.1);
    pool.add('long', 0.3);
    expect(pool.size).toBe(2);

    expect(pool.update(0.1)).toEqual(['short']);
    expect(pool.size).toBe(1);

    expect(pool.update(0.1)).toEqual([]);
    expect(pool.size).toBe(1);

    expect(pool.update(0.2)).toEqual(['long']);
    expect(pool.size).toBe(0);
  });

  it('grows the age of live items', () => {
    const pool = new EffectPool<number>();
    pool.add(42, 1);
    pool.update(0.25);
    expect(pool.items).toHaveLength(1);
    expect(pool.items[0].item).toBe(42);
    expect(pool.items[0].age).toBeCloseTo(0.25);
    pool.update(0.25);
    expect(pool.items[0].age).toBeCloseTo(0.5);
  });
});

describe('Effects', () => {
  function fakeEvents(towerId: number): GameEvents {
    const shots: ShotEvent[] = [
      { towerId, towerKind: 'mg', targetId: 1, from: { x: 1, y: 1 }, to: { x: 5, y: 5 }, splashRadius: 0 },
      {
        towerId,
        towerKind: 'howitzer',
        targetId: 1,
        from: { x: 1, y: 1 },
        to: { x: 6, y: 6 },
        splashRadius: 2,
      },
    ];
    const kills: KillEvent[] = [
      { enemyId: 1, enemyKind: 'tiger', towerId, reward: 10, position: { x: 5, y: 5 } },
    ];
    return {
      shots,
      kills,
      enemyShots: [],
      towersDestroyed: [],
      spawned: [],
      leaked: [],
      waveCleared: null,
    };
  }

  it('adds temporary objects on handle and removes them all after enough updates', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const tower = game.buildTower('mg', 1, 1);
    expect(tower).not.toBeNull();
    world.sync();

    const effects = new Effects(scene, game.map);
    const before = scene.children.length;

    effects.handle(fakeEvents(tower!.id), world);
    expect(scene.children.length).toBeGreaterThan(before);

    for (let i = 0; i < 200; i++) effects.update(0.1);
    expect(scene.children.length).toBe(before);
  });

  it('handles enemy shots and a destroyed tower without throwing', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const tower = game.buildTower('mg', 5, 5);
    expect(tower).not.toBeNull();
    world.sync();

    const effects = new Effects(scene, game.map);
    const before = scene.children.length;

    const enemyShots: EnemyShotEvent[] = [
      { enemyId: 1, enemyKind: 'infantry', towerId: tower!.id, from: { x: 1, y: 1 }, to: { x: 5, y: 5 } },
      { enemyId: 2, enemyKind: 'tiger', towerId: tower!.id, from: { x: 2, y: 1 }, to: { x: 5, y: 5 } },
    ];
    const towersDestroyed: TowerDestroyedEvent[] = [
      { towerId: tower!.id, towerKind: 'mg', x: 5, y: 5, enemyId: 2 },
    ];
    const events = fakeEvents(tower!.id);
    events.enemyShots = enemyShots;
    events.towersDestroyed = towersDestroyed;

    expect(() => effects.handle(events, world)).not.toThrow();
    expect(scene.children.length).toBeGreaterThan(before);

    // Scorch marks and wrecks eventually fade away.
    for (let i = 0; i < 400; i++) effects.update(0.1);
    expect(scene.children.length).toBe(before);
  });

  it('syncBurning spawns smoke over time and stops after the id is removed', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const effects = new Effects(scene, game.map);
    const before = scene.children.length;
    const pos = new THREE.Vector3(10, 0, 10);

    // One burning tower: smoke and fire particles keep appearing. Burning
    // uses the particle systems, so no new scene objects are added.
    effects.syncBurning(new Map([[1, pos]]));
    for (let i = 0; i < 20; i++) effects.update(0.1);
    expect(effects.activeParticles).toBeGreaterThan(0);
    expect(scene.children.length).toBe(before);

    // The id is gone: no more spawns, and everything eventually expires.
    effects.syncBurning(new Map());
    for (let i = 0; i < 100; i++) effects.update(0.1);
    expect(effects.activeParticles).toBe(0);
    expect(scene.children.length).toBe(before);
  });
});

describe('World.aimTower', () => {
  function towerTurret(): { world: World; turret: THREE.Object3D; towerId: number } {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const tower = game.buildTower('mg', 5, 5);
    expect(tower).not.toBeNull();
    world.sync();
    const group = scene.children.find((c) => c.name === 'mg') as THREE.Group;
    const turret = group.getObjectByName('turret')!;
    return { world, turret, towerId: tower!.id };
  }

  it('points the turret at +X with rotation close to 0', () => {
    const { world, turret, towerId } = towerTurret();
    world.aimTower(towerId, { x: 6, y: 5 });
    expect(turret.rotation.y).toBeCloseTo(0);
  });

  it('points the turret at +y tiles (world +Z) with rotation -PI/2', () => {
    const { world, turret, towerId } = towerTurret();
    world.aimTower(towerId, { x: 5, y: 6 });
    expect(turret.rotation.y).toBeCloseTo(-Math.PI / 2);
  });
});