import * as THREE from 'three';
import type { GameEvents } from '../logic/game';
import type { EnemyShotEvent, KillEvent, ShotEvent, TowerDestroyedEvent } from '../logic/combat';
import type { EnemyKind } from '../logic/types';
import type { GameMap } from '../logic/map';
import { TILE, tileToWorld } from './coords';
import { groundHeight } from './terrain';
import type { World } from './world';
import { EffectPool } from './effectPool';

/** Hard cap on simultaneously live effects; the oldest is dropped first. */
const MAX_EFFECTS = 300;
/** Most explosion flash lights that may burn at once; they are reused. */
const MAX_FLASH_LIGHTS = 4;

// Shared geometries, created once and reused by every effect.
const SPHERE_GEO = new THREE.SphereGeometry(1, 10, 8);
const BOX_GEO = new THREE.BoxGeometry(1, 1, 1);
const CIRCLE_GEO = new THREE.CircleGeometry(1, 20);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * One live effect. `objects` are added to the scene when the effect starts and
 * removed when it ends. `animate` runs every frame while it is alive;
 * `onExpire` runs once at the end (used to schedule delayed explosions).
 */
interface Effect {
  objects: THREE.Object3D[];
  animate?: (age: number, life: number) => void;
  onExpire?: () => void;
}

/** A transparent, unlit material that fades out on its own. */
function fadeMat(color: number, opacity = 1): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  mat.userData.disposable = true;
  return mat;
}

/**
 * Turns the game's combat events into short-lived visual effects: tracers,
 * muzzle flashes, explosions, smoke and scorch marks. Owns nothing persistent;
 * every object it adds is removed again when its effect expires.
 */
export class Effects {
  private readonly scene: THREE.Scene;
  private readonly map: GameMap;
  private readonly pool = new EffectPool<Effect>();
  private readonly lightPool: THREE.PointLight[] = [];

  constructor(scene: THREE.Scene, map: GameMap) {
    this.scene = scene;
    this.map = map;
  }

  /** Enemy kinds whose shots are light (small tracer, no shell smoke). */
  private static readonly LIGHT_ENEMY_KINDS: ReadonlySet<EnemyKind> = new Set<EnemyKind>([
    'infantry',
    'motorcycle',
    'halftrack',
  ]);

  // Timers for the burning-wreck effect, advanced inside update(dt).
  private burningTimers = new Map<number, { smoke: number; fire: number }>();

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /** React to one tick of game events. */
  handle(events: GameEvents, world: World): void {
    for (const shot of events.shots) {
      world.aimTower(shot.towerId, shot.to);
      this.spawnShot(shot);
    }
    for (const kill of events.kills) {
      this.spawnKill(kill);
    }
    for (const shot of events.enemyShots) {
      this.spawnEnemyShot(shot);
    }
    for (const destroyed of events.towersDestroyed) {
      this.spawnTowerDestroyed(destroyed);
    }
  }

  /** Advance every effect by `dt`, removing the ones whose life ran out. */
  update(dt: number): void {
    const expired = this.pool.update(dt);

    const followUps: Array<() => void> = [];
    for (const effect of expired) {
      this.detach(effect);
      if (effect.onExpire) followUps.push(effect.onExpire);
    }
    for (const run of followUps) run();

    for (const entry of this.pool.items) {
      entry.item.animate?.(entry.age, entry.life);
    }

    this.advanceBurning(dt);
  }

  /**
   * Keep the burning-wreck effect in sync with the set of destroyed towers.
   * While an id stays in `positions`, dark smoke and small fire puffs keep
   * spawning at its position; ids that leave stop.
   */
  syncBurning(positions: Map<number, THREE.Vector3>): void {
    for (const id of [...this.burningTimers.keys()]) {
      if (!positions.has(id)) {
        this.burningTimers.delete(id);
        this.burningPositions.delete(id);
      }
    }
    for (const [id, pos] of positions) {
      if (!this.burningTimers.has(id)) {
        this.burningTimers.set(id, { smoke: 0, fire: 0 });
        this.burningPositions.set(id, new THREE.Vector3());
      }
      this.burningPositions.get(id)!.copy(pos);
    }
  }

  private readonly burningPositions = new Map<number, THREE.Vector3>();

  private advanceBurning(dt: number): void {
    const SMOKE_INTERVAL = 0.3;
    const FIRE_INTERVAL = 0.15;
    for (const [id, timers] of this.burningTimers) {
      const pos = this.burningPositions.get(id);
      if (!pos) continue;
      timers.smoke += dt;
      timers.fire += dt;
      if (timers.smoke >= SMOKE_INTERVAL) {
        timers.smoke -= SMOKE_INTERVAL;
        const p = pos.clone();
        p.y += 0.5;
        this.spawnPuff(p, 0x222222, 0.2, 0.8, 2.5, 3);
      }
      if (timers.fire >= FIRE_INTERVAL) {
        timers.fire -= FIRE_INTERVAL;
        const p = pos.clone();
        p.y += 0.4;
        this.spawnPuff(p, 0xff6622, 0.15, 0.3, 0.35, 0.2);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Pool plumbing
  // ---------------------------------------------------------------------------

  /** Remove an effect's objects from the scene (without running onExpire). */
  private detach(effect: Effect): void {
    for (const object of effect.objects) {
      this.scene.remove(object);
      // Per-effect materials are freed here; shared ones are left alone.
      object.traverse((child) => {
        const mat = (child as THREE.Mesh).material as THREE.Material | undefined;
        if (mat && !Array.isArray(mat) && mat.userData.disposable) mat.dispose();
      });
    }
  }

  /** Register an effect, dropping the oldest one if the cap is reached. */
  private add(effect: Effect, life: number): void {
    while (this.pool.size >= MAX_EFFECTS) {
      const oldest = this.pool.items.shift();
      if (oldest) this.detach(oldest.item);
    }
    this.pool.add(effect, life);
    effect.animate?.(0, life);
  }

  /** A free flash light, or null when all four are already burning. */
  private acquireLight(): THREE.PointLight | null {
    for (const light of this.lightPool) {
      if (!light.parent) return light;
    }
    if (this.lightPool.length < MAX_FLASH_LIGHTS) {
      const light = new THREE.PointLight(0xffaa33, 0, 14, 2);
      this.lightPool.push(light);
      return light;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Effects
  // ---------------------------------------------------------------------------

  private spawnShot(shot: ShotEvent): void {
    const from = tileToWorld(shot.from.x, shot.from.y, this.map);
    const to = tileToWorld(shot.to.x, shot.to.y, this.map);

    if (shot.splashRadius > 0) {
      this.spawnSplash(shot, from, to);
    } else if (shot.towerKind === 'atGun') {
      // Brighter, thicker tracer, bigger flash, dust kicked up at the target.
      this.spawnDirect(from, to, 0.06, 0.25, 0xffee88, 0.1, true);
    } else {
      // Machine gun: thin yellow tracer, small flash.
      this.spawnDirect(from, to, 0.03, 0.12, 0xffff66, 0.06, false);
    }
  }

  /** A direct-fire gun: tracer line plus muzzle flash (and optional dust). */
  private spawnDirect(
    from: THREE.Vector3,
    to: THREE.Vector3,
    thickness: number,
    flashSize: number,
    color: number,
    life: number,
    dust: boolean,
  ): void {
    // `from`/`to` already sit on the terrain, so offsets are added on top.
    const start = from.clone();
    start.y += 0.6;
    const end = to.clone();
    end.y += 0.4;

    const dir = end.clone().sub(start);
    const len = dir.length();

    const tracerMat = fadeMat(color);
    const tracer = new THREE.Mesh(BOX_GEO, tracerMat);
    tracer.scale.set(thickness, thickness, Math.max(len, 0.001));
    tracer.position.copy(start).add(end).multiplyScalar(0.5);
    if (len > 0.0001) tracer.quaternion.setFromUnitVectors(Z_AXIS, dir.clone().normalize());
    this.scene.add(tracer);

    const flashMat = fadeMat(0xffffee);
    const flash = new THREE.Mesh(SPHERE_GEO, flashMat);
    flash.scale.setScalar(flashSize);
    flash.position.copy(start);
    this.scene.add(flash);

    this.add(
      {
        objects: [tracer, flash],
        animate: (age, l) => {
          tracerMat.opacity = Math.max(0, 1 - age / l);
          flashMat.opacity = Math.max(0, 1 - age / 0.05);
        },
      },
      life,
    );

    if (dust) {
      const p = to.clone();
      p.y += 0.2;
      this.spawnPuff(p, 0x8a7a5a, 0.08, 0.35, 0.4, 0.15);
    }
  }

  /** An enemy firing at a tower: light tracer or heavy shell + explosion. */
  private spawnEnemyShot(shot: EnemyShotEvent): void {
    const from = tileToWorld(shot.from.x, shot.from.y, this.map);
    const to = tileToWorld(shot.to.x, shot.to.y, this.map);
    const isLight = Effects.LIGHT_ENEMY_KINDS.has(shot.enemyKind);
    const start = from.clone();
    start.y += isLight ? 0.8 : 1.2;
    const end = to.clone();
    end.y += 0.8;

    const dir = end.clone().sub(start);
    const len = dir.length();

    if (isLight) {
      // Thin, fast reddish-orange tracer plus a small dust puff at the tower.
      const tracerMat = fadeMat(0xff8844);
      const tracer = new THREE.Mesh(BOX_GEO, tracerMat);
      tracer.scale.set(0.03, 0.03, Math.max(len, 0.001));
      tracer.position.copy(start).add(end).multiplyScalar(0.5);
      if (len > 0.0001) tracer.quaternion.setFromUnitVectors(Z_AXIS, dir.clone().normalize());
      this.scene.add(tracer);

      this.add(
        {
          objects: [tracer],
          animate: (age, l) => {
            tracerMat.opacity = Math.max(0, 1 - age / l);
          },
        },
        0.08,
      );

      const p = end.clone();
      p.y += 0.15;
      this.spawnPuff(p, 0x8a7a5a, 0.06, 0.3, 0.3, 0.15);
      return;
    }

    // Heavy weapon: muzzle smoke at the enemy, shell tracer, small impact.
    const muzzle = from.clone();
    muzzle.y += 1.0;
    this.spawnPuff(muzzle, 0x999999, 0.12, 0.5, 0.5, 0.4);

    const tracerMat = fadeMat(0xffaa55);
    const tracer = new THREE.Mesh(BOX_GEO, tracerMat);
    tracer.scale.set(0.05, 0.05, Math.max(len, 0.001));
    tracer.position.copy(start).add(end).multiplyScalar(0.5);
    if (len > 0.0001) tracer.quaternion.setFromUnitVectors(Z_AXIS, dir.clone().normalize());
    this.scene.add(tracer);

    this.add(
      {
        objects: [tracer],
        animate: (age, l) => {
          tracerMat.opacity = Math.max(0, 1 - age / l);
        },
      },
      0.15,
    );

    this.spawnExplosion(end, 0.5, false, false);
  }

  /** A tower was destroyed: big explosion plus a burning wreck. */
  private spawnTowerDestroyed(destroyed: TowerDestroyedEvent): void {
    const pos = tileToWorld(destroyed.x, destroyed.y, this.map);
    this.spawnExplosion(pos, 1.5, true, true);
    this.spawnWreck(pos);
  }

  /** Mortar / howitzer: muzzle smoke now, explosion after a flight delay. */
  private spawnSplash(shot: ShotEvent, from: THREE.Vector3, to: THREE.Vector3): void {
    const isHowitzer = shot.towerKind === 'howitzer';
    const flight = isHowitzer ? 0.5 : 0.35;

    const muzzle = from.clone();
    muzzle.y += 0.5;
    this.spawnPuff(muzzle, 0x999999, 0.15, 0.6, 0.6, 0.3);

    const splashRadius = shot.splashRadius;
    const impact = to.clone();
    this.add(
      {
        objects: [],
        onExpire: () => this.spawnExplosion(impact, splashRadius, isHowitzer),
      },
      flight,
    );
  }

  /** Fireball, rising smoke, scorch decal and a light flash (all optional). */
  private spawnExplosion(
    pos: THREE.Vector3,
    splashRadius: number,
    withLight: boolean,
    withScorch = true,
  ): void {
    const center = pos.clone();
    center.y += 0.3;
    const maxScale = splashRadius * TILE * 0.6;

    // Fireball.
    const fireMat = fadeMat(0xffaa33);
    const fire = new THREE.Mesh(SPHERE_GEO, fireMat);
    fire.scale.setScalar(0.2);
    fire.position.copy(center);
    this.scene.add(fire);
    const objects: THREE.Object3D[] = [fire];

    let light: THREE.PointLight | null = null;
    if (withLight) {
      light = this.acquireLight();
      if (light) {
        light.position.copy(center);
        light.intensity = 4;
        this.scene.add(light);
        objects.push(light);
      }
    }

    this.add(
      {
        objects,
        animate: (age, l) => {
          const t = age / l;
          fire.scale.setScalar(0.2 + (maxScale - 0.2) * t);
          fireMat.opacity = Math.max(0, 1 - t);
          if (light) light.intensity = Math.max(0, 4 * (1 - t));
        },
      },
      0.35,
    );

    // Dark smoke rising and fading.
    const smokeMat = fadeMat(0x333333, 0.7);
    const smoke = new THREE.Mesh(SPHERE_GEO, smokeMat);
    smoke.scale.setScalar(Math.max(maxScale * 0.5, 0.2));
    smoke.position.copy(center);
    this.scene.add(smoke);
    const baseY = center.y;
    this.add(
      {
        objects: [smoke],
        animate: (age, l) => {
          const t = age / l;
          smoke.position.y = baseY + 1.2 * t;
          smoke.scale.setScalar(Math.max(maxScale * 0.5, 0.2) * (1 + t));
          smokeMat.opacity = Math.max(0, 0.7 * (1 - t));
        },
      },
      1.2,
    );

    // Scorch decal burned into the ground.
    if (withScorch) {
      const scorchMat = fadeMat(0x111111, 0.8);
      scorchMat.polygonOffset = true;
      scorchMat.polygonOffsetFactor = -2;
      scorchMat.polygonOffsetUnits = -2;
      const scorch = new THREE.Mesh(CIRCLE_GEO, scorchMat);
      scorch.rotation.x = -Math.PI / 2;
      scorch.position.set(pos.x, groundHeight(pos.x, pos.z) + 0.04, pos.z);
      scorch.scale.setScalar(splashRadius * TILE * 0.8);
      this.scene.add(scorch);
      this.add(
        {
          objects: [scorch],
          animate: (age, l) => {
            scorchMat.opacity = Math.max(0, 0.8 * (1 - age / l));
          },
        },
        8,
      );
    }
  }

  private spawnKill(kill: KillEvent): void {
    const pos = tileToWorld(kill.position.x, kill.position.y, this.map);
    if (kill.enemyKind === 'infantry') {
      const p = pos.clone();
      p.y += 0.3;
      this.spawnPuff(p, 0xb0a080, 0.1, 0.4, 0.5, 0.2);
    } else {
      this.spawnWreck(pos);
    }
  }

  /** Burning wreck: a fire plus a column of dark smoke for three seconds. */
  private spawnWreck(pos: THREE.Vector3): void {
    const center = pos.clone();
    center.y += 0.3;
    const objects: THREE.Object3D[] = [];

    const fireMat = fadeMat(0xff6622, 0.9);
    const fire = new THREE.Mesh(SPHERE_GEO, fireMat);
    fire.scale.setScalar(0.4);
    fire.position.copy(center);
    this.scene.add(fire);
    objects.push(fire);

    const puffs: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; delay: number; drift: number }> = [];
    for (let i = 0; i < 4; i++) {
      const mat = fadeMat(0x222222, 0);
      const mesh = new THREE.Mesh(SPHERE_GEO, mat);
      mesh.scale.setScalar(0.3);
      mesh.position.copy(center);
      this.scene.add(mesh);
      objects.push(mesh);
      puffs.push({ mesh, mat, delay: i * 0.3, drift: (i - 1.5) * 0.15 });
    }

    this.add(
      {
        objects,
        animate: (age, l) => {
          const ft = Math.min(1, age / 1);
          fireMat.opacity = Math.max(0, 0.9 * (1 - ft));
          fire.scale.setScalar(0.4 * (1 + 0.2 * Math.sin(age * 20)));
          for (const puff of puffs) {
            if (age < puff.delay) {
              puff.mat.opacity = 0;
              continue;
            }
            const t = Math.min(1, (age - puff.delay) / (l - puff.delay));
            puff.mesh.position.y = center.y + 2 * t;
            puff.mesh.position.x = center.x + puff.drift * t;
            puff.mesh.scale.setScalar(0.3 + 0.5 * t);
            puff.mat.opacity = Math.max(0, 0.75 * (1 - t));
          }
        },
      },
      3,
    );
  }

  /** A small sphere that grows, rises and fades: dust or muzzle smoke. */
  private spawnPuff(
    pos: THREE.Vector3,
    color: number,
    startScale: number,
    endScale: number,
    life: number,
    rise: number,
  ): void {
    const mat = fadeMat(color, 0.8);
    const mesh = new THREE.Mesh(SPHERE_GEO, mat);
    mesh.scale.setScalar(startScale);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    const baseY = pos.y;

    this.add(
      {
        objects: [mesh],
        animate: (age, l) => {
          const t = age / l;
          mesh.scale.setScalar(startScale + (endScale - startScale) * t);
          mat.opacity = Math.max(0, 0.8 * (1 - t));
          mesh.position.y = baseY + rise * t;
        },
      },
      life,
    );
  }
}