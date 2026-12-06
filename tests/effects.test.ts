import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { EffectPool } from '../src/render/effectPool';
import { Effects, MAX_FLASH_LIGHTS } from '../src/render/effects';
import { World } from '../src/render/world';
import { TILE } from '../src/render/coords';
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
      { towerId, towerKind: 'mg', targetId: 1, from: { x: 1, y: 1 }, to: { x: 4, y: 6 }, splashRadius: 0 },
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
      bazookaShots: [],
      enemyShots: [],
      towersDestroyed: [],
      wallsDestroyed: [],
      spawned: [],
      leaked: [],
      strikes: [],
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
    const tower = game.buildTower('mg', 4, 6);
    expect(tower).not.toBeNull();
    world.sync();

    const effects = new Effects(scene, game.map);
    const before = scene.children.length;

    const enemyShots: EnemyShotEvent[] = [
      { enemyId: 1, enemyKind: 'infantry', towerId: tower!.id, from: { x: 1, y: 1 }, to: { x: 4, y: 6 } },
      { enemyId: 2, enemyKind: 'tiger', towerId: tower!.id, from: { x: 2, y: 1 }, to: { x: 4, y: 6 } },
    ];
    const towersDestroyed: TowerDestroyedEvent[] = [
      { towerId: tower!.id, towerKind: 'mg', x: 4, y: 6, enemyId: 2 },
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

  it('paints a soft scorch decal and light explosion smoke', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const tower = game.buildTower('mg', 4, 6);
    expect(tower).not.toBeNull();
    world.sync();

    const effects = new Effects(scene, game.map);
    const events: GameEvents = {
      shots: [],
      kills: [],
      bazookaShots: [],
      enemyShots: [],
      towersDestroyed: [{ towerId: tower!.id, towerKind: 'mg', x: 4, y: 6, enemyId: 1 }],
      wallsDestroyed: [],
      spawned: [],
      leaked: [],
      strikes: [],
      waveCleared: null,
    };
    effects.handle(events, world);

    // Scorch: a soft sprite (map), dark brown, half transparent, 0.55x the old size.
    const scorch = scene.children.find(
      (o) => o instanceof THREE.Mesh && o.geometry.type === 'CircleGeometry',
    ) as THREE.Mesh | undefined;
    expect(scorch).toBeDefined();
    const mat = scorch!.material as THREE.MeshBasicMaterial;
    expect(mat.map).not.toBeNull();
    expect(mat.color.getHex()).toBe(0x1a1612);
    expect(mat.opacity).toBeCloseTo(0.55, 5);
    expect(scorch!.scale.x).toBeCloseTo(1.5 * TILE * 0.8 * 0.55, 5);

    // Explosion smoke: light grey puffs that start at alpha 0.5, not dark and solid.
    const smokeAlphas: number[] = [];
    for (const child of scene.children) {
      if (!(child instanceof THREE.Points)) continue;
      const colors = child.geometry.getAttribute('color') as THREE.BufferAttribute;
      const alphas = child.geometry.getAttribute('alpha') as THREE.BufferAttribute;
      for (let i = 0; i < alphas.array.length; i++) {
        const [r, g, b] = [colors.array[i * 3], colors.array[i * 3 + 1], colors.array[i * 3 + 2]];
        if (Math.abs(r - 0.42) < 0.001 && Math.abs(g - 0.4) < 0.001 && Math.abs(b - 0.37) < 0.001) {
          smokeAlphas.push(alphas.array[i]);
        }
      }
    }
    expect(smokeAlphas.length).toBeGreaterThan(0);
    for (const alpha of smokeAlphas) expect(alpha).toBeCloseTo(0.5, 5);
  });

  it('keeps a fixed number of flash lights in the scene through explosions', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const tower = game.buildTower('mg', 4, 6);
    expect(tower).not.toBeNull();
    world.sync();

    /** Count THREE.Light objects anywhere in the scene graph. */
    function lightCount(): number {
      let n = 0;
      scene.traverse((o) => {
        if ((o as THREE.Light).isLight) n++;
      });
      return n;
    }

    // All flash lights exist from the start, dimmed.
    const effects = new Effects(scene, game.map);
    expect(lightCount()).toBe(MAX_FLASH_LIGHTS);

    // Several explosions that want a light (destroyed towers, heavy shells).
    const events: GameEvents = {
      shots: [],
      kills: [],
      bazookaShots: [],
      enemyShots: [],
      towersDestroyed: [
        { towerId: tower!.id, towerKind: 'mg', x: 4, y: 6, enemyId: 1 },
        { towerId: tower!.id, towerKind: 'mg', x: 2, y: 6, enemyId: 2 },
        { towerId: tower!.id, towerKind: 'mg', x: 6, y: 6, enemyId: 3 },
      ],
      wallsDestroyed: [],
      spawned: [],
      leaked: [],
      strikes: [],
      waveCleared: null,
    };
    for (let round = 0; round < 5; round++) {
      effects.handle(events, world);
      // The count stays fixed while flashes burn...
      expect(lightCount()).toBe(MAX_FLASH_LIGHTS);
      // ...and after their lives run out.
      for (let i = 0; i < 200; i++) effects.update(0.1);
      expect(lightCount()).toBe(MAX_FLASH_LIGHTS);
      // Idle lights are dimmed again, ready to be reused.
      for (const child of scene.children) {
        if ((child as THREE.Light).isLight) expect((child as THREE.PointLight).intensity).toBe(0);
      }
    }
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
    const tower = game.buildTower('mg', 4, 6);
    expect(tower).not.toBeNull();
    world.sync();
    const group = scene.children.find((c) => c.name === 'mg') as THREE.Group;
    const turret = group.getObjectByName('turret')!;
    return { world, turret, towerId: tower!.id };
  }

  /** Turn the turret until it settles (10 s at the 120 deg/s cap). */
  function settle(world: World): void {
    for (let i = 0; i < 200; i++) world.update(0.05);
  }

  it('turns smoothly instead of snapping to the target', () => {
    const { world, turret, towerId } = towerTurret();
    world.aimTower(towerId, { x: 4, y: 7 });
    // One step at the 120 deg/s cap: clearly moving, far from -PI/2.
    world.update(0.05);
    expect(turret.rotation.y).toBeCloseTo(-((2 * Math.PI) / 3) * 0.05, 6);
    settle(world);
    expect(turret.rotation.y).toBeCloseTo(-Math.PI / 2, 6);
  });

  it('points the turret at +X with rotation close to 0', () => {
    const { world, turret, towerId } = towerTurret();
    world.aimTower(towerId, { x: 4, y: 7 });
    settle(world);
    world.aimTower(towerId, { x: 5, y: 6 });
    settle(world);
    expect(turret.rotation.y).toBeCloseTo(0, 6);
  });

  it('points the turret at +y tiles (world +Z) with rotation -PI/2', () => {
    const { world, turret, towerId } = towerTurret();
    world.aimTower(towerId, { x: 4, y: 7 });
    settle(world);
    expect(turret.rotation.y).toBeCloseTo(-Math.PI / 2, 6);
  });
});