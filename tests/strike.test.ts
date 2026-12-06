import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ENEMIES } from '../src/logic/data';
import { Wallet } from '../src/logic/economy';
import { createEnemy, enemyPosition } from '../src/logic/enemy';
import type { Enemy } from '../src/logic/enemy';
import { Game, START_POINTS } from '../src/logic/game';
import type { GameEvents } from '../src/logic/game';
import { DEFAULT_MAP, pathLength, positionAt } from '../src/logic/map';
import type { EnemyKind } from '../src/logic/types';
import {
  ROCKET_COST,
  ROCKET_FLIGHT_TIME,
  ROCKET_RADIUS,
  STRIKE_TOWER_ID,
  StrikeSystem,
  strikeKills,
} from '../src/logic/strike';
import { BuildPreview } from '../src/render/buildPreview';
import { CameraRig } from '../src/render/cameraRig';
import { Effects } from '../src/render/effects';
import { TILE } from '../src/render/coords';
import { World } from '../src/render/world';
import { BuildController } from '../src/ui/buildController';

const STEP = 0.1;

/** Advance `seconds` of game time in `STEP` slices, collecting the events. */
function advance(game: Game, seconds: number): GameEvents[] {
  const events: GameEvents[] = [];
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i++) events.push(game.update(STEP));
  return events;
}

/**
 * An enemy parked at `distance` tiles along the road: it never moves and never
 * shoots, so a test can place it exactly where it wants.
 */
function parked(id: number, kind: EnemyKind, distance: number): Enemy {
  const enemy = createEnemy(id, kind);
  enemy.speed = 0;
  enemy.distance = distance;
  enemy.attackCooldown = 9999;
  return enemy;
}

/** A game in the wave phase, frozen around the given enemies. */
function frozenGame(enemies: Enemy[]): Game {
  const game = new Game();
  game.phase = 'wave';
  game.enemies = enemies;
  return game;
}

/** Maus parked every 2 tiles along the whole road. */
function roadOfMaus(): Enemy[] {
  const enemies: Enemy[] = [];
  for (let d = 2; d < pathLength(DEFAULT_MAP) - 1; d += 2) {
    enemies.push(parked(1 + enemies.length, 'maus', d));
  }
  return enemies;
}

/** Distance along the road of the point nearest to the tile (x, y). */
function roadDistanceNear(x: number, y: number): number {
  let best = 0;
  let bestGap = Infinity;
  for (let d = 0; d <= pathLength(DEFAULT_MAP); d += 0.25) {
    const p = positionAt(DEFAULT_MAP, d);
    const gap = Math.hypot(p.x - x, p.y - y);
    if (gap < bestGap) {
      bestGap = gap;
      best = d;
    }
  }
  return best;
}

/** The strike events of a run, in order. */
function strikePhases(events: GameEvents[]): Array<'launch' | 'impact'> {
  return events.flatMap((tick) => tick.strikes.map((strike) => strike.phase));
}

describe('StrikeSystem', () => {
  it('sells a rocket for exactly the price and keeps one on the launcher', () => {
    const wallet = new Wallet(ROCKET_COST * 3);
    const strikes = new StrikeSystem();

    expect(strikes.loaded).toBe(false);
    expect(strikes.buy(wallet)).toBe(true);
    expect(strikes.loaded).toBe(true);
    expect(wallet.points).toBe(ROCKET_COST * 2);

    // A second one is refused while the first is loaded, and costs nothing.
    expect(strikes.buy(wallet)).toBe(false);
    expect(wallet.points).toBe(ROCKET_COST * 2);

    expect(strikes.fire(1, 1)).toBe(true);
    expect(strikes.loaded).toBe(false);
    expect(strikes.buy(wallet)).toBe(true);
    expect(wallet.points).toBe(ROCKET_COST);
  });

  it('does not take the money when the wallet is short', () => {
    const wallet = new Wallet(ROCKET_COST - 1);
    const strikes = new StrikeSystem();
    expect(strikes.buy(wallet)).toBe(false);
    expect(strikes.loaded).toBe(false);
    expect(wallet.points).toBe(ROCKET_COST - 1);
  });

  it('cannot fire without a rocket and keeps the point when it does', () => {
    const strikes = new StrikeSystem();
    expect(strikes.fire(3, 4)).toBe(false);
    expect(strikes.update(STEP).launched).toHaveLength(0);

    const wallet = new Wallet(ROCKET_COST);
    strikes.buy(wallet);
    expect(strikes.fire(Number.NaN, 0)).toBe(false);
    expect(strikes.loaded).toBe(true);
    expect(strikes.fire(3, 4)).toBe(true);
    expect(strikes.fire(3, 4)).toBe(false);
  });

  it('lands exactly after the flight time, once', () => {
    const strikes = new StrikeSystem();
    const wallet = new Wallet(ROCKET_COST);
    strikes.buy(wallet);
    strikes.fire(6, 7);

    // Tick 1: the launch is reported once, the rocket still has time left.
    const first = strikes.update(STEP);
    expect(first.launched).toEqual([{ x: 6, y: 7, remaining: ROCKET_FLIGHT_TIME - STEP }]);
    expect(first.impacts).toHaveLength(0);

    // Ticks 2..29: still in the air, nothing reported.
    for (let i = 2; i < 30; i++) {
      const tick = strikes.update(STEP);
      expect(tick.impacts).toHaveLength(0);
      expect(tick.launched).toHaveLength(0);
    }

    // Tick 30 is three seconds after the launch: it lands, exactly once.
    const last = strikes.update(STEP);
    expect(last.impacts).toEqual([{ x: 6, y: 7, remaining: 0 }]);
    expect(last.launched).toHaveLength(0);
    expect(strikes.inFlight).toBe(0);
    expect(strikes.update(STEP).impacts).toHaveLength(0);
  });
});

describe('strikeKills', () => {
  it('kills everything in the blast whatever its armour and leaves the rest', () => {
    // A Maus is the toughest thing on the road: 15750 hp behind 220 armour.
    const near = parked(1, 'maus', 10);
    const far = parked(2, 'maus', 40);
    const kills = strikeKills([near, far], DEFAULT_MAP, positionAt(DEFAULT_MAP, 10).x, positionAt(DEFAULT_MAP, 10).y, ROCKET_RADIUS);

    expect(near.alive).toBe(false);
    expect(near.hp).toBe(0);
    expect(far.alive).toBe(true);
    expect(kills).toHaveLength(1);
    expect(kills[0]).toEqual({
      enemyId: 1,
      enemyKind: 'maus',
      towerId: STRIKE_TOWER_ID,
      reward: ENEMIES.maus.reward,
      position: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }),
    });
  });

  it('skips enemies that are already dead', () => {
    const dead = parked(1, 'infantry', 10);
    dead.alive = false;
    expect(strikeKills([dead], DEFAULT_MAP, 0, 3, ROCKET_RADIUS)).toHaveLength(0);
  });
});

describe('Game V2 rocket', () => {
  it('starts without a rocket and buys one for 800 points', () => {
    const game = new Game();
    expect(game.rocketLoaded).toBe(false);
    expect(game.buyRocket()).toBe(false);
    expect(game.wallet.points).toBe(START_POINTS);

    game.wallet.earn(ROCKET_COST);
    expect(game.buyRocket()).toBe(true);
    expect(game.rocketLoaded).toBe(true);
    expect(game.wallet.points).toBe(START_POINTS);

    // One at a time: a second buy is refused and costs nothing.
    expect(game.buyRocket()).toBe(false);
    expect(game.wallet.points).toBe(START_POINTS);
  });

  it('spends the rocket on firing and reports one launch', () => {
    const game = frozenGame([]);
    game.wallet.earn(ROCKET_COST);
    expect(game.buyRocket()).toBe(true);

    // Fractional tiles are allowed.
    expect(game.fireRocket(6.25, 7.5)).toBe(true);
    expect(game.rocketLoaded).toBe(false);
    expect(game.fireRocket(6.25, 7.5)).toBe(false);

    const events = game.update(STEP);
    expect(events.strikes).toEqual([{ x: 6.25, y: 7.5, phase: 'launch' }]);
  });

  it('cannot fire without a rocket', () => {
    const game = frozenGame([]);
    expect(game.fireRocket(6, 7)).toBe(false);
    game.wallet.earn(ROCKET_COST * 2);
    expect(game.fireRocket(6, 7)).toBe(false);
  });

  it('kills every enemy within 6 tiles of the target and none outside', () => {
    const game = new Game();
    game.wallet.earn(ROCKET_COST);
    expect(game.buyRocket()).toBe(true);

    // A line of Maus along the whole road, some inside the blast, some out.
    const enemies = roadOfMaus();
    game.phase = 'wave';
    game.enemies = enemies;

    const target = positionAt(DEFAULT_MAP, 10);
    expect(game.fireRocket(target.x, target.y)).toBe(true);

    // Still in the air just before the flight time is up: nothing is dead.
    advance(game, ROCKET_FLIGHT_TIME - STEP);
    expect(enemies.every((enemy) => enemy.alive)).toBe(true);

    const events = advance(game, STEP);
    const landed = events.flatMap((tick) => tick.strikes).filter((s) => s.phase === 'impact');
    expect(landed).toEqual([{ x: target.x, y: target.y, phase: 'impact' }]);

    const inBlast = enemies.filter((enemy) => {
      const p = enemyPosition(enemy, DEFAULT_MAP);
      return Math.hypot(p.x - target.x, p.y - target.y) <= ROCKET_RADIUS;
    });
    const dead = enemies.filter((enemy) => !enemy.alive);
    expect(inBlast.length).toBeGreaterThan(0);
    expect(dead.length).toBeLessThan(enemies.length);
    expect(dead.map((e) => e.id)).toEqual(inBlast.map((e) => e.id));
    expect(dead.every((enemy) => enemy.hp === 0)).toBe(true);

    // The kills reach the renderer like any other kill.
    const kills = events.flatMap((tick) => tick.kills);
    expect(kills.map((kill) => kill.enemyId)).toEqual(dead.map((e) => e.id));
    expect(kills.every((kill) => kill.towerId === STRIKE_TOWER_ID)).toBe(true);

    // Every victim pays its normal reward, to the wallet and to the score.
    const pay = dead.reduce((sum, enemy) => sum + ENEMIES[enemy.kind].reward, 0);
    expect(pay).toBeGreaterThan(0);
    expect(game.wallet.points).toBe(START_POINTS + ROCKET_COST - ROCKET_COST + pay);
    expect(game.score.total).toBe(pay);
  });

  it('works during the build phase, where it hits nothing', () => {
    const game = new Game();
    game.wallet.earn(ROCKET_COST);
    expect(game.buyRocket()).toBe(true);
    expect(game.fireRocket(6, 7)).toBe(true);

    const events = advance(game, ROCKET_FLIGHT_TIME + STEP);
    expect(strikePhases(events)).toEqual(['launch', 'impact']);
    expect(game.enemies).toHaveLength(0);
    expect(game.phase).toBe('building');
  });

  it('leaves the towers alone, even one standing in the blast', () => {
    const game = new Game();
    // A tower hugging the road, right where the rocket will land.
    let spot: { x: number; y: number } | null = null;
    for (let y = 0; y < DEFAULT_MAP.height && !spot; y++) {
      for (let x = 0; x < DEFAULT_MAP.width; x++) {
        if (game.buildings.canPlaceTower(x, y)) {
          spot = { x, y };
          break;
        }
      }
    }
    expect(spot).not.toBeNull();
    const tower = game.buildTower('mg', spot!.x, spot!.y)!;
    game.buildings.damageTower(tower, 40);

    game.wallet.earn(ROCKET_COST);
    expect(game.buyRocket()).toBe(true);
    const victim = parked(1, 'maus', roadDistanceNear(spot!.x, spot!.y));
    game.phase = 'wave';
    game.enemies = [victim];
    expect(game.fireRocket(spot!.x, spot!.y)).toBe(true);

    advance(game, ROCKET_FLIGHT_TIME + STEP);

    expect(victim.alive).toBe(false);
    expect(tower.hp).toBe(tower.maxHp - 40);
    expect(tower.destroyed).toBe(false);
  });
});

describe('V2 aiming (BuildController)', () => {
  it('V starts targeting only with a rocket loaded, and the click fires it', () => {
    const game = new Game();
    const controller = new BuildController(game);

    expect(controller.handleKey('KeyV')).toBe('No rocket loaded');
    expect(controller.strikeAiming).toBe(false);

    expect(controller.buyRocket()).toBe('Not enough points');
    game.wallet.earn(ROCKET_COST);
    expect(controller.buyRocket()).toBe(`V2 rocket loaded -${ROCKET_COST}`);
    expect(controller.handleKey('KeyV')).toBe('Pick a target for the V2');
    expect(controller.strikeAiming).toBe(true);

    // Aiming drops any build tool.
    controller.selectTool('mg');
    expect(controller.strikeAiming).toBe(false);
    controller.handleKey('KeyV');

    expect(controller.click(6, 7)).toBe('V2 rocket away!');
    expect(controller.strikeAiming).toBe(false);
    expect(game.rocketLoaded).toBe(false);
    expect(game.buildings.towerAt(6, 7)).toBeUndefined();
  });

  it('Escape leaves targeting and keeps the rocket', () => {
    const game = new Game();
    const controller = new BuildController(game);
    game.wallet.earn(ROCKET_COST);
    controller.buyRocket();
    controller.handleKey('KeyV');
    expect(controller.strikeAiming).toBe(true);

    expect(controller.handleKey('Escape')).toBe('');
    expect(controller.strikeAiming).toBe(false);
    expect(game.rocketLoaded).toBe(true);
    expect(game.fireRocket(1, 1)).toBe(true);
  });

  it('buying twice reports that a rocket is already loaded', () => {
    const game = new Game();
    const controller = new BuildController(game);
    game.wallet.earn(ROCKET_COST * 2);
    expect(controller.buyRocket()).toBe(`V2 rocket loaded -${ROCKET_COST}`);
    expect(controller.buyRocket()).toBe('Rocket already loaded');
    expect(game.wallet.points).toBe(START_POINTS + ROCKET_COST);
  });
});

describe('CameraRig.shake', () => {
  const BIG = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 };
  const IDLE = { forward: 0, right: 0, rotate: 0 };

  it('jitters the camera while it shakes and stops once the time is up', () => {
    const rig = new CameraRig(BIG);
    const camera = new THREE.PerspectiveCamera();
    rig.apply(camera);
    const rest = camera.position.clone();

    rig.shake(2, 0.5);
    rig.update(1 / 60, IDLE);
    rig.apply(camera);
    expect(camera.position.distanceTo(rest)).toBeGreaterThan(0);

    for (let i = 0; i < 60; i++) rig.update(1 / 60, IDLE);
    rig.apply(camera);
    expect(camera.position.distanceTo(rest)).toBeLessThan(1e-9);
  });

  it('ignores a shake with no strength or no time', () => {
    const rig = new CameraRig(BIG);
    const camera = new THREE.PerspectiveCamera();
    rig.shake(0, 1);
    rig.shake(1, 0);
    rig.update(1 / 60, IDLE);
    rig.apply(camera);
    expect(camera.position.distanceTo(rig.cameraPosition())).toBeLessThan(1e-9);
  });
});

describe('strike targeting circle', () => {
  it('shows a red blast-wide circle on the hovered tile and hides it again', () => {
    const scene = new THREE.Scene();
    const preview = new BuildPreview(scene);
    expect(scene.children.every((child) => !child.visible)).toBe(true);

    preview.showStrike({ x: 6, y: 7 }, DEFAULT_MAP);
    const shown = scene.children.filter((child) => child.visible) as THREE.Mesh[];
    expect(shown).toHaveLength(2);
    // Red, and exactly as wide as the blast (6 tiles of 2 world units).
    for (const mesh of shown) {
      expect((mesh.material as THREE.MeshBasicMaterial).color.getHex()).toBe(0xff3322);
      expect(mesh.scale.x).toBeCloseTo(ROCKET_RADIUS * TILE, 6);
    }

    // It follows the mouse.
    const first = shown[0].position.clone();
    preview.showStrike({ x: 12, y: 7 }, DEFAULT_MAP);
    expect(shown[0].position.x).not.toBe(first.x);

    preview.showStrike(null, DEFAULT_MAP);
    expect(scene.children.every((child) => !child.visible)).toBe(true);
  });
});

describe('strike effects', () => {
  it('draws the launch and the impact and cleans up after themselves', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const effects = new Effects(scene, game.map);
    const before = scene.children.length;

    game.wallet.earn(ROCKET_COST);
    expect(game.buyRocket()).toBe(true);
    expect(game.fireRocket(6, 7)).toBe(true);

    // Long enough for the flight, the mushroom and the scorch to expire.
    for (let i = 0; i < 250; i++) {
      const events = game.update(STEP);
      effects.handle(events, world);
      effects.update(STEP);
    }
    expect(scene.children.length).toBe(before);
  });
});