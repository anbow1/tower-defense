import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Game } from '../src/logic/game';
import type { GameEvents } from '../src/logic/game';
import { createEnemy } from '../src/logic/enemy';
import { ENEMIES } from '../src/logic/data';
import { positionAt } from '../src/logic/map';
import { TILE, tileToWorld } from '../src/render/coords';
import { ModelLibrary } from '../src/render/models';
import { Effects } from '../src/render/effects';
import { World, turnToward } from '../src/render/world';

const DT = 0.05;

/** Advance the world's animation and turret logic by `frames` steps of dt. */
function advance(world: World, frames: number, dt = DT): void {
  for (let i = 0; i < frames; i++) world.update(dt);
}

describe('turnToward', () => {
  it('moves at most maxStep per call, towards the target', () => {
    expect(turnToward(0, 1.0, 0.25)).toBeCloseTo(0.25, 10);
    expect(turnToward(0, -1.0, 0.4)).toBeCloseTo(-0.4, 10);
    expect(turnToward(0.5, 1.0, 0.3)).toBeCloseTo(0.8, 10);
  });

  it('lands exactly on the target and never overshoots it', () => {
    expect(turnToward(0, 0.3, 1.0)).toBe(0.3);
    expect(turnToward(1.0, 1.0, 0.5)).toBe(1.0);
    // A step big enough to fly past the target stops on it instead.
    expect(turnToward(0, 0.1, 5)).toBe(0.1);
  });

  it('takes the shortest way around the circle', () => {
    // 3.0 and -3.0 are only ~0.28 apart across the PI wrap, not 6.0 apart.
    expect(turnToward(3.0, -3.0, 1.0)).toBe(-3.0);
    // Just past PI: the short way is backwards; just below: forwards.
    expect(turnToward(0, Math.PI + 0.1, 0.05)).toBeCloseTo(-0.05, 10);
    expect(turnToward(0, Math.PI - 0.1, 0.05)).toBeCloseTo(0.05, 10);
  });

  it('handles unwrapped and full-turn angles', () => {
    // 4 PI is the same angle as 0: one small step reaches it.
    expect(turnToward(0, Math.PI * 4, 0.5)).toBe(Math.PI * 4);
    // -12 and 6 are ~0.85 apart once wrapped.
    expect(turnToward(6.0, -12.0, 1.0)).toBe(-12.0);
  });
});

describe('enemy turrets', () => {
  /** A world with one light tank standing at the road start. */
  function tankWorld(): {
    scene: THREE.Scene;
    game: Game;
    world: World;
    enemy: ReturnType<typeof createEnemy>;
    tank: THREE.Object3D;
    turret: THREE.Object3D;
  } {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    game.wallet.earn(10000);
    const enemy = createEnemy(1, 'lightTank', 1);
    game.enemies.push(enemy);
    world.sync();
    const tank = scene.children.find((c) => c.name === 'lightTank')!;
    const turret = tank.getObjectByName('turret')!;
    return { scene, game, world, enemy, tank, turret };
  }

  /** The first buildable tile within `maxRange` world units of `near`. */
  function towerTileNear(
    game: Game,
    near: THREE.Vector3,
    maxRange: number,
  ): { x: number; y: number } {
    for (let y = 0; y < game.map.height; y++) {
      for (let x = 0; x < game.map.width; x++) {
        if (!game.buildings.canPlaceTower(x, y)) continue;
        const w = tileToWorld(x, y, game.map);
        if (Math.hypot(w.x - near.x, w.z - near.z) <= maxRange) return { x, y };
      }
    }
    throw new Error('no buildable tile within range');
  }

  /** Hull-relative yaw the turret should hold while aiming at `spot`. */
  function expectedYaw(tank: THREE.Object3D, spot: { x: number; y: number }, map: Game['map']): number {
    const to = tileToWorld(spot.x, spot.y, map);
    return (
      Math.atan2(-(to.z - tank.position.z), to.x - tank.position.x) - tank.rotation.y
    );
  }

  it('turns towards the tower it shot at, never faster than the cap', () => {
    const { game, world, enemy, tank, turret } = tankWorld();
    const maxRange = ENEMIES.lightTank.attack.range * 1.5 * TILE;
    const spot = towerTileNear(game, tank.position, maxRange);
    const tower = game.buildTower('mg', spot.x, spot.y);
    expect(tower).not.toBeNull();
    world.sync();

    // Before any shot the turret holds its forward rest yaw.
    advance(world, 10);
    expect(turret.rotation.y).toBe(0);

    world.enemyFired(enemy.id, tower!.id, enemy.kind);

    let previous = turret.rotation.y;
    for (let i = 0; i < 200; i++) {
      world.update(DT);
      const delta = Math.abs(turret.rotation.y - previous);
      expect(delta).toBeLessThanOrEqual((Math.PI / 2) * DT + 1e-9);
      previous = turret.rotation.y;
    }
    expect(turret.rotation.y).toBeCloseTo(expectedYaw(tank, spot, game.map), 6);
  });

  it('returns to forward when the target tower is gone', () => {
    const { game, world, enemy, tank, turret } = tankWorld();
    const maxRange = ENEMIES.lightTank.attack.range * 1.5 * TILE;
    const spot = towerTileNear(game, tank.position, maxRange);
    const tower = game.buildTower('mg', spot.x, spot.y);
    expect(tower).not.toBeNull();
    world.sync();
    world.enemyFired(enemy.id, tower!.id, enemy.kind);
    advance(world, 200);
    expect(turret.rotation.y).not.toBe(0);

    // The tower is sold: the turret swings back to the hull's forward yaw.
    game.sellTower(tower!);
    world.sync();
    advance(world, 200);
    expect(turret.rotation.y).toBeCloseTo(0, 6);
  });

  it('returns to forward when the target leaves the 1.5x range', () => {
    const { game, world, enemy, tank, turret } = tankWorld();
    const maxRange = ENEMIES.lightTank.attack.range * 1.5 * TILE;
    const spot = towerTileNear(game, tank.position, maxRange);
    const tower = game.buildTower('mg', spot.x, spot.y);
    expect(tower).not.toBeNull();
    world.sync();
    world.enemyFired(enemy.id, tower!.id, enemy.kind);
    advance(world, 200);

    // Drive the tank far along the road, out of 1.5x its attack range.
    enemy.distance = 14;
    world.sync();
    const far = positionAt(game.map, 14);
    const farWorld = tileToWorld(far.x, far.y, game.map);
    const towerWorld = tileToWorld(spot.x, spot.y, game.map);
    expect(
      Math.hypot(farWorld.x - towerWorld.x, farWorld.z - towerWorld.z),
    ).toBeGreaterThan(maxRange);
    advance(world, 200);
    expect(turret.rotation.y).toBeCloseTo(0, 6);
  });

  it('enemy shots handed to Effects point the turret at the tower', () => {
    const { scene, game, world, enemy, tank, turret } = tankWorld();
    const maxRange = ENEMIES.lightTank.attack.range * 1.5 * TILE;
    const spot = towerTileNear(game, tank.position, maxRange);
    const tower = game.buildTower('mg', spot.x, spot.y);
    expect(tower).not.toBeNull();
    world.sync();

    const effects = new Effects(scene, game.map);
    const events: GameEvents = {
      shots: [],
      kills: [],
      bazookaShots: [],
      spawned: [],
      leaked: [],
      strikes: [],
      waveCleared: null,
      enemyShots: [
        {
          enemyId: enemy.id,
          enemyKind: 'lightTank',
          towerId: tower!.id,
          from: { x: 0, y: 3 },
          to: { x: spot.x, y: spot.y },
        },
      ],
      towersDestroyed: [],
      wallsDestroyed: [],
    };
    effects.handle(events, world);
    advance(world, 200);
    expect(turret.rotation.y).toBeCloseTo(expectedYaw(tank, spot, game.map), 6);
  });
});

describe('squad crew', () => {
  /** A squad world with a stand-in model: a turret and six spread-out riflemen. */
  function squadWorld(): {
    scene: THREE.Scene;
    game: Game;
    world: World;
    tower: Game['buildings']['towers'][number];
    squad: THREE.Object3D;
  } {
    const scene = new THREE.Scene();
    const game = new Game();
    const template = new THREE.Group();
    template.name = 'squad_0';
    const turret = new THREE.Group();
    turret.name = 'turret';
    template.add(turret);
    for (let i = 0; i < 6; i++) {
      const crew = new THREE.Object3D();
      crew.name = `crew_${i}`;
      // Two staggered rows, so each rifleman's angle to a close target
      // differs from the others'.
      crew.position.set((i % 3) * 0.3 - 0.3, 0, Math.floor(i / 3) * 0.6 - 0.3);
      turret.add(crew);
    }
    const models = new ModelLibrary(new Map([['squad_0', template]]));
    const world = new World(scene, game, models);
    game.wallet.earn(10000);
    const tower = game.buildTower('squad', 4, 6);
    expect(tower).not.toBeNull();
    world.sync();
    const squad = scene.children.find((c) => c.name === 'squad_0')!;
    return { scene, game, world, tower: tower!, squad };
  }

  /** True when `node`'s +X axis points within ~2.5 degrees of `target`. */
  function faces(node: THREE.Object3D, target: THREE.Vector3): boolean {
    const quaternion = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const forward = new THREE.Vector3();
    node.getWorldQuaternion(quaternion);
    node.getWorldPosition(pos);
    forward.set(1, 0, 0).applyQuaternion(quaternion);
    const want = target.clone();
    want.y = 0;
    want.sub(pos);
    want.y = 0;
    want.normalize();
    return forward.dot(want) > 0.999;
  }

  it('each rifleman faces a close target from his own spot', () => {
    const { game, world, tower, squad } = squadWorld();
    // Four world units due east of the tower; the close range makes the
    // per-rifleman parallax big enough to tell apart.
    const to = tileToWorld(6, 6, game.map);
    world.aimTower(tower.id, { x: 6, y: 6 });
    advance(world, 200);

    const turretNode = squad.getObjectByName('turret')!;
    // The squad's turret itself never turns.
    expect(turretNode.rotation.y).toBe(0);
    for (let i = 0; i < 6; i++) {
      const crew = turretNode.getObjectByName(`crew_${i}`)!;
      expect(faces(crew, to), `crew_${i}`).toBe(true);
    }
  });

  it('riflemen react with a fixed per-index delay', () => {
    const { game, world, tower, squad } = squadWorld();
    const turretNode = squad.getObjectByName('turret')!;
    // Two tiles north (world +Z) of the tower.
    world.aimTower(tower.id, { x: 4, y: 8 });

    // First step: only crew_0 (delay 0) may have moved; crew_1 waits 0.06 s
    // and crew_5 waits 0.3 s.
    world.update(DT);
    expect(turretNode.getObjectByName('crew_0')!.rotation.y).not.toBe(0);
    expect(turretNode.getObjectByName('crew_1')!.rotation.y).toBe(0);
    expect(turretNode.getObjectByName('crew_5')!.rotation.y).toBe(0);

    // After a while everyone has reacted and finished turning.
    advance(world, 100);
    const to = tileToWorld(4, 8, game.map);
    for (let i = 0; i < 6; i++) {
      expect(faces(turretNode.getObjectByName(`crew_${i}`)!, to), `crew_${i}`).toBe(true);
    }
  });

  it('re-aims when the target moves to a different direction', () => {
    const { game, world, tower, squad } = squadWorld();
    const turretNode = squad.getObjectByName('turret')!;
    const east = tileToWorld(6, 6, game.map);
    const west = tileToWorld(2, 6, game.map);

    world.aimTower(tower.id, { x: 6, y: 6 });
    advance(world, 200);
    for (let i = 0; i < 6; i++) {
      expect(faces(turretNode.getObjectByName(`crew_${i}`)!, east), `crew_${i}`).toBe(true);
    }

    world.aimTower(tower.id, { x: 2, y: 6 });
    advance(world, 200);
    for (let i = 0; i < 6; i++) {
      expect(faces(turretNode.getObjectByName(`crew_${i}`)!, west), `crew_${i}`).toBe(true);
    }
  });

  it('a squad model without crew nodes rotates its turret instead', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    // The placeholder squad has a turret but no crew children.
    const world = new World(scene, game);
    game.wallet.earn(10000);
    const tower = game.buildTower('squad', 4, 6);
    expect(tower).not.toBeNull();
    world.sync();
    const squad = scene.children.find((c) => c.name === 'squad')!;
    const turret = squad.getObjectByName('turret')!;
    world.aimTower(tower!.id, { x: 4, y: 7 });
    advance(world, 200);
    expect(turret.rotation.y).toBeCloseTo(-Math.PI / 2, 6);
  });
});

describe('enemyMuzzle', () => {
  it('returns the barrel position of a model that has one', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    game.enemies.push(createEnemy(1, 'lightTank', 1));
    world.sync();
    const tank = scene.children.find((c) => c.name === 'lightTank')!;
    const muzzle = world.enemyMuzzle(1);
    expect(muzzle).not.toBeNull();
    // The placeholder barrel sits on the turret, above and ahead of the hull.
    expect(muzzle!.y).toBeGreaterThan(tank.position.y);
    expect(muzzle!.distanceTo(tank.position)).toBeGreaterThan(0);
  });

  it('returns null for enemies without a barrel or unknown ids', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    game.enemies.push(createEnemy(1, 'infantry', 1));
    world.sync();
    // The placeholder infantry has no barrel node.
    expect(world.enemyMuzzle(1)).toBeNull();
    // Not on the field.
    expect(world.enemyMuzzle(999)).toBeNull();
  });
});