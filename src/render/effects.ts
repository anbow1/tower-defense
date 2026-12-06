import * as THREE from 'three';
import type { GameEvents } from '../logic/game';
import type {
  BazookaShotEvent,
  EnemyShotEvent,
  KillEvent,
  ShotEvent,
  TowerDestroyedEvent,
} from '../logic/combat';
import { ROCKET_FLIGHT_TIME, ROCKET_RADIUS } from '../logic/strike';
import type { StrikeEvent } from '../logic/strike';
import type { EnemyKind } from '../logic/types';
import { pathLength, positionAt } from '../logic/map';
import type { GameMap } from '../logic/map';
import { TILE, tileToWorld } from './coords';
import { DECOR_LAYOUT } from './decor';
import { groundHeight } from './terrain';
import type { World } from './world';
import { EffectPool } from './effectPool';
import { makeSoftTexture, ParticleSystem } from './particles';

/** Hard cap on simultaneously live effects; the oldest is dropped first. */
const MAX_EFFECTS = 300;
/**
 * Explosion flash lights that live in the scene for the whole game, dimmed
 * to intensity 0 when idle. Adding or removing lights at runtime would force
 * every material to recompile its shader (a visible flash), so the count
 * stays fixed and a light is only "busy" while a flash burns.
 */
export const MAX_FLASH_LIGHTS = 4;
/** Smoke puffs a rocket leaves along its flight path. */
const ROCKET_TRAIL_PUFFS = 10;

/** Scenery key of the V2 launch site the super weapon flies out of. */
const V2_PAD_KEY = 'decor_v2Base';
/** World units above the ground where the V2 leaves the launch site. */
const STRIKE_LAUNCH_HEIGHT = 6;
/** Seconds before the impact that the falling streak becomes visible. */
const STRIKE_STREAK_TIME = 0.8;
/** World units above the target the streak falls from. */
const STRIKE_STREAK_HEIGHT = 30;
/** How often the launch pad spits out smoke and flame, in seconds. */
const STRIKE_PAD_STEP = 0.05;
/** Seconds the launch pad keeps burning after the rocket is gone. */
const STRIKE_PAD_TIME = 1.2;
/** How long the V2 scorch mark stays on the ground, in seconds. */
const STRIKE_SCORCH_LIFE = 14;

// Shared geometries, created once and reused by every effect.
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
  /** Objects (lights) that stay in the scene but must be freed when done. */
  busy?: THREE.PointLight[];
  animate?: (age: number, life: number) => void;
  onExpire?: () => void;
}

/** A transparent, unlit material that fades out on its own. */
function fadeMat(color: number, opacity = 1): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  mat.userData.disposable = true;
  return mat;
}

/** Scorch decal: colour, starting opacity and the soft-edge sprite it uses. */
const SCORCH_COLOR = 0x1a1612;
const SCORCH_OPACITY = 0.55;

/** Small helper for particle colours without long constructor calls. */
function color(r: number, g: number, b: number): THREE.Color {
  return new THREE.Color(r, g, b);
}

/**
 * Turns the game's combat events into short-lived visual effects: tracers,
 * muzzle blasts, explosions, smoke and scorch marks. Fire, smoke and sparks
 * are drawn by three pooled GPU particle systems; tracers and scorch decals
 * are still plain meshes owned by the effect pool.
 */
export class Effects {
  private readonly scene: THREE.Scene;
  private readonly map: GameMap;
  private readonly pool = new EffectPool<Effect>();
  /** All MAX_FLASH_LIGHTS lights, in the scene from the start, idle at 0. */
  private readonly lightPool: THREE.PointLight[] = [];
  /** Lights currently held by a live effect. */
  private readonly busyLights = new Set<THREE.PointLight>();

  /** Dark smoke: explosion columns, muzzle smoke, burning wrecks. */
  private readonly smokeSystem: ParticleSystem;
  /** Additive flames: fireballs, muzzle blasts, burning wrecks. */
  private readonly fireSystem: ParticleSystem;
  /** Additive bright specks: explosion debris. */
  private readonly sparksSystem: ParticleSystem;
  /** Soft blob sprite for scorch decals, so they fade out instead of cutting a hole. */
  private readonly scorchTexture: THREE.Texture;

  constructor(scene: THREE.Scene, map: GameMap) {
    this.scene = scene;
    this.map = map;
    this.smokeSystem = new ParticleSystem(scene, {
      max: 3000,
      texture: makeSoftTexture(64, 0.6, 7),
      blending: THREE.NormalBlending,
    });
    this.fireSystem = new ParticleSystem(scene, {
      max: 1500,
      texture: makeSoftTexture(64, 0.3, 13),
      blending: THREE.AdditiveBlending,
    });
    this.sparksSystem = new ParticleSystem(scene, {
      max: 800,
      texture: makeSoftTexture(32, 0, 3),
      blending: THREE.AdditiveBlending,
    });
    this.scorchTexture = makeSoftTexture(64, 0.6, 7);
    // Create every flash light up front and add it to the scene once, dark.
    // The scene's light count never changes, so no material recompiles.
    for (let i = 0; i < MAX_FLASH_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffaa33, 0, 14, 2);
      this.lightPool.push(light);
      this.scene.add(light);
    }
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

  /** Live particles across all three systems (used by tests and debugging). */
  get activeParticles(): number {
    return (
      this.smokeSystem.activeCount + this.fireSystem.activeCount + this.sparksSystem.activeCount
    );
  }

  /** Tell the particle systems the renderer's viewport height in pixels. */
  setViewportHeight(px: number): void {
    this.smokeSystem.setViewportHeight(px);
    this.fireSystem.setViewportHeight(px);
    this.sparksSystem.setViewportHeight(px);
  }

  /** React to one tick of game events. */
  handle(events: GameEvents, world: World): void {
    for (const shot of events.shots) {
      world.aimTower(shot.towerId, shot.to);
      this.spawnShot(shot);
    }
    for (const shot of events.bazookaShots) {
      world.aimTower(shot.towerId, { x: shot.tx, y: shot.ty });
      this.spawnBazookaShot(shot);
    }
    for (const kill of events.kills) {
      this.spawnKill(kill);
    }
    for (const shot of events.enemyShots) {
      // The enemy's turret starts tracking the tower it shot at.
      world.enemyFired(shot.enemyId, shot.towerId, shot.enemyKind);
      this.spawnEnemyShot(shot, world);
    }
    for (const destroyed of events.towersDestroyed) {
      this.spawnTowerDestroyed(destroyed);
    }
    for (const strike of events.strikes) {
      if (strike.phase === 'launch') this.spawnStrikeLaunch(strike);
      else this.spawnStrikeImpact(strike);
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
    this.smokeSystem.update(dt);
    this.fireSystem.update(dt);
    this.sparksSystem.update(dt);
  }

  /**
   * Keep the burning-wreck effect in sync with the set of destroyed towers.
   * While an id stays in `positions`, dark smoke and small flames keep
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
        this.emitBurningSmoke(p);
      }
      if (timers.fire >= FIRE_INTERVAL) {
        timers.fire -= FIRE_INTERVAL;
        const p = pos.clone();
        p.y += 0.4;
        this.emitBurningFire(p);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Pool plumbing
  // ---------------------------------------------------------------------------

  /**
   * Remove an effect's objects from the scene (without running onExpire) and
   * free any flash lights it held. Lights are never removed from the scene:
   * the light count must stay constant or every material recompiles.
   */
  private detach(effect: Effect): void {
    for (const object of effect.objects) {
      this.scene.remove(object);
      // Per-effect materials are freed here; shared ones are left alone.
      object.traverse((child) => {
        const mat = (child as THREE.Mesh).material as THREE.Material | undefined;
        if (mat && !Array.isArray(mat) && mat.userData.disposable) mat.dispose();
      });
    }
    for (const light of effect.busy ?? []) this.releaseLight(light);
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

  /** A free flash light, or null when all are already burning. */
  private acquireLight(): THREE.PointLight | null {
    for (const light of this.lightPool) {
      if (!this.busyLights.has(light)) return light;
    }
    return null;
  }

  /**
   * Run an effect whose only job is fading a flash light. The light stays in
   * the scene the whole time; when the effect ends it is dimmed to 0 and
   * marked free. The effect carries the light in `busy` so a drop by the
   * MAX_EFFECTS cap releases it even though onExpire does not run.
   */
  private addLightFlash(light: THREE.PointLight, peakIntensity: number, life: number): void {
    this.busyLights.add(light);
    light.intensity = peakIntensity;
    this.add(
      {
        objects: [],
        busy: [light],
        animate: (age, l) => {
          light.intensity = Math.max(0, peakIntensity * (1 - age / l));
        },
      },
      life,
    );
  }

  /** Dim a flash light back to nothing and free it for the next effect. */
  private releaseLight(light: THREE.PointLight): void {
    light.intensity = 0;
    this.busyLights.delete(light);
  }

  // ---------------------------------------------------------------------------
  // Particle emitters
  // ---------------------------------------------------------------------------

  /**
   * Muzzle blast at `pos` along the shot direction `dir`. Heavy guns (cannon,
   * mortar, howitzer, heavy enemy fire) get a burst of flame and drifting
   * smoke; machine guns get a single quick flash and a wisp of smoke, scaled
   * down further by `scale` for smaller weapons like squad rifles.
   */
  private spawnMuzzleBlast(
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    heavy: boolean,
    scale = 1,
  ): void {
    const n = dir.lengthSq() > 1e-8 ? dir.clone().normalize() : new THREE.Vector3(0, 0, 1);

    if (heavy) {
      for (let i = 0; i < 4; i++) {
        const velocity = n
          .clone()
          .multiplyScalar(0.5 + Math.random())
          .add(
            new THREE.Vector3(
              (Math.random() - 0.5) * 0.8,
              (Math.random() - 0.5) * 0.8,
              (Math.random() - 0.5) * 0.8,
            ),
          );
        this.fireSystem.emit({
          position: pos,
          velocity,
          life: 0.08 + Math.random() * 0.04,
          size0: 0.6,
          size1: 1.2,
          color0: color(1, 0.9, 0.55),
          color1: color(1, 0.45, 0.1),
          alpha0: 1,
          alpha1: 0,
          drag: 2,
        });
      }
      for (let i = 0; i < 8; i++) {
        const velocity = n
          .clone()
          .multiplyScalar(0.5 + Math.random())
          .add(
            new THREE.Vector3(
              (Math.random() - 0.5) * 0.4,
              (Math.random() - 0.5) * 0.4 + 0.15,
              (Math.random() - 0.5) * 0.4,
            ),
          );
        this.smokeSystem.emit({
          position: pos,
          velocity,
          life: 1.2 + Math.random() * 0.8,
          size0: 0.4,
          size1: 1.8,
          color0: color(0.6, 0.6, 0.58),
          color1: color(0.3, 0.3, 0.3),
          alpha0: 0.5,
          alpha1: 0,
          drag: 1.2,
        });
      }
      return;
    }

    // Machine gun / small arms: one quick flash, one thin smoke wisp.
    this.fireSystem.emit({
      position: pos,
      velocity: n.clone().multiplyScalar(0.8),
      life: 0.05,
      size0: 0.3 * scale,
      size1: 0.15 * scale,
      color0: color(1, 0.95, 0.7),
      color1: color(1, 0.6, 0.2),
      alpha0: 1,
      alpha1: 0,
    });
    this.smokeSystem.emit({
      position: pos,
      velocity: n.clone().multiplyScalar(0.6),
      life: 0.6,
      size0: 0.2 * scale,
      size1: 0.6 * scale,
      color0: color(0.6, 0.6, 0.58),
      color1: color(0.35, 0.35, 0.33),
      alpha0: 0.3,
      alpha1: 0,
      drag: 1,
    });
  }

  /** A few soft dust puffs kicked up around `pos` (impacts, kills). */
  private spawnDust(pos: THREE.Vector3, tint: THREE.Color, count: number): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.3 + Math.random() * 0.5;
      this.smokeSystem.emit({
        position: pos,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed,
          0.2 + Math.random() * 0.3,
          Math.sin(angle) * speed,
        ),
        life: 0.35 + Math.random() * 0.2,
        size0: 0.15,
        size1: 0.55,
        color0: tint,
        color1: color(0.4, 0.36, 0.27),
        alpha0: 0.55,
        alpha1: 0,
        drag: 2,
      });
    }
  }

  /** One dark smoke column particle from a burning wreck. */
  private emitBurningSmoke(p: THREE.Vector3): void {
    const angle = Math.random() * Math.PI * 2;
    this.smokeSystem.emit({
      position: p,
      velocity: new THREE.Vector3(
        Math.cos(angle) * 0.25,
        1 + Math.random() * 0.5,
        Math.sin(angle) * 0.25,
      ),
      life: 3 + Math.random(),
      size0: 0.6,
      size1: 2.4,
      color0: color(0.16, 0.15, 0.14),
      color1: color(0.08, 0.08, 0.08),
      alpha0: 0.7,
      alpha1: 0,
      drag: 0.6,
    });
  }

  /** One small flame particle from a burning wreck. */
  private emitBurningFire(p: THREE.Vector3): void {
    this.fireSystem.emit({
      position: p,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 0.4,
        0.8 + Math.random() * 0.8,
        (Math.random() - 0.5) * 0.4,
      ),
      life: 0.25 + Math.random() * 0.2,
      size0: 0.35,
      size1: 0.12,
      color0: color(1, 0.6, 0.15),
      color1: color(0.8, 0.2, 0.02),
      alpha0: 0.9,
      alpha1: 0,
      drag: 1.5,
    });
  }

  /**
   * The particle part of an explosion: fireball, rising smoke column,
   * debris sparks and a ground dust ring. `k` scales the burst with the
   * splash radius.
   */
  private spawnExplosionBurst(center: THREE.Vector3, k: number): void {
    const fireCount = Math.round(30 * k);
    for (let i = 0; i < fireCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (2 + Math.random() * 4) * k;
      this.fireSystem.emit({
        position: center,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed * 0.6,
          speed * 0.35 + (0.5 + Math.random() * 0.9) * k,
          Math.sin(angle) * speed * 0.6,
        ),
        life: 0.35 + Math.random() * 0.35,
        size0: 0.8 * k,
        size1: 2.2 * k,
        color0: color(1, 0.85, 0.5),
        color1: color(0.6, 0.15, 0.02),
        alpha0: 1,
        alpha1: 0,
        drag: 3,
      });
    }

    const smokeCount = Math.round(25 * k);
    for (let i = 0; i < smokeCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const drift = 0.3 + Math.random() * 0.7;
      this.smokeSystem.emit({
        position: center,
        velocity: new THREE.Vector3(
          Math.cos(angle) * drift,
          0.6 + Math.random() * 0.9,
          Math.sin(angle) * drift,
        ),
        life: 2.5 + Math.random() * 2,
        size0: 0.8 * k,
        size1: 3.5 * k,
        color0: color(0.42, 0.4, 0.37),
        color1: color(0.22, 0.21, 0.2),
        alpha0: 0.5,
        alpha1: 0,
        drag: 1,
      });
    }

    const sparkCount = Math.round(20 * k);
    for (let i = 0; i < sparkCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 4 + Math.random() * 5;
      this.sparksSystem.emit({
        position: center,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed * 0.8,
          speed * (0.6 + Math.random() * 0.5),
          Math.sin(angle) * speed * 0.8,
        ),
        life: 0.6 + Math.random() * 0.6,
        size0: 0.15,
        size1: 0.05,
        color0: color(1, 0.95, 0.55),
        color1: color(1, 0.45, 0.08),
        alpha0: 1,
        alpha1: 0,
      });
    }

    const dustCount = Math.round(14 * k);
    for (let i = 0; i < dustCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 2;
      const p = new THREE.Vector3(
        center.x + Math.cos(angle) * 0.3 * k,
        center.y - 0.2,
        center.z + Math.sin(angle) * 0.3 * k,
      );
      this.smokeSystem.emit({
        position: p,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed,
          0.3 + Math.random() * 0.4,
          Math.sin(angle) * speed,
        ),
        life: 1 + Math.random() * 0.8,
        size0: 0.8,
        size1: 2.5,
        color0: color(0.45, 0.38, 0.28),
        color1: color(0.3, 0.26, 0.2),
        alpha0: 0.6,
        alpha1: 0,
        drag: 2.5,
      });
    }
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
      // Brighter, thicker tracer and a heavy cannon muzzle blast.
      this.spawnDirect(from, to, 0.06, 0xffee88, 0.1, true);
    } else if (shot.towerKind === 'squad') {
      // Rifle volley: thinner tracer and a smaller flash than the MG's.
      this.spawnDirect(from, to, 0.02, 0xffff88, 0.05, false, 0.6);
    } else {
      // Machine gun: thin yellow tracer, small flash.
      this.spawnDirect(from, to, 0.03, 0xffff66, 0.06, false);
    }
  }

  /** A direct-fire gun: tracer line plus muzzle blast (and optional dust). */
  private spawnDirect(
    from: THREE.Vector3,
    to: THREE.Vector3,
    thickness: number,
    tracerColor: number,
    life: number,
    heavy: boolean,
    muzzleScale = 1,
  ): void {
    // `from`/`to` already sit on the terrain, so offsets are added on top.
    const start = from.clone();
    start.y += 0.6;
    const end = to.clone();
    end.y += 0.4;

    const dir = end.clone().sub(start);
    const len = dir.length();

    const tracerMat = fadeMat(tracerColor);
    const tracer = new THREE.Mesh(BOX_GEO, tracerMat);
    tracer.scale.set(thickness, thickness, Math.max(len, 0.001));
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
      life,
    );

    this.spawnMuzzleBlast(start, dir, heavy, muzzleScale);

    if (heavy) {
      const p = to.clone();
      p.y += 0.2;
      this.spawnDust(p, color(0.54, 0.48, 0.35), 3);
    }
  }

  /** An enemy firing at a tower: light tracer or heavy shell + explosion. */
  private spawnEnemyShot(shot: EnemyShotEvent, world: World): void {
    const from = tileToWorld(shot.from.x, shot.from.y, this.map);
    const to = tileToWorld(shot.to.x, shot.to.y, this.map);
    const isLight = Effects.LIGHT_ENEMY_KINDS.has(shot.enemyKind);
    // Start the tracer at the model's barrel when it has one; the tile anchor
    // plus a height offset stays as the fallback.
    const barrel = world.enemyMuzzle(shot.enemyId);
    const start = barrel ? barrel.clone() : from.clone();
    if (!barrel) start.y += isLight ? 0.8 : 1.2;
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
      this.spawnDust(p, color(0.54, 0.48, 0.35), 2);
      return;
    }

    // Heavy weapon: muzzle blast at the enemy, shell tracer, small impact.
    const muzzle = barrel ? barrel.clone() : from.clone();
    if (!barrel) muzzle.y += 1.0;
    this.spawnMuzzleBlast(muzzle, dir, true);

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

  // ---------------------------------------------------------------------------
  // V2 rocket strike
  // ---------------------------------------------------------------------------

  /**
   * Where the V2 flies out of: the launch site scenery when the layout has
   * one, otherwise the end of the road.
   */
  private strikeSite(): THREE.Vector3 {
    const pad = DECOR_LAYOUT.find((entry) => entry.key === V2_PAD_KEY);
    if (pad) return new THREE.Vector3(pad.x, groundHeight(pad.x, pad.z), pad.z);
    const end = positionAt(this.map, pathLength(this.map));
    return tileToWorld(end.x, end.y, this.map);
  }

  /**
   * The V2 leaving its launch site: an exhaust flame and a thick column of
   * smoke off the pad, then a bright streak falling onto the target during the
   * last `STRIKE_STREAK_TIME` seconds of the flight.
   */
  private spawnStrikeLaunch(strike: StrikeEvent): void {
    const site = this.strikeSite();
    const pad = site.clone();
    pad.y += STRIKE_LAUNCH_HEIGHT;

    const target = tileToWorld(strike.x, strike.y, this.map);
    const streakTop = target.clone();
    streakTop.y += STRIKE_STREAK_HEIGHT;
    const streakAt = Math.max(0, ROCKET_FLIGHT_TIME - STRIKE_STREAK_TIME);
    const streakFall = Math.max(ROCKET_FLIGHT_TIME - streakAt, 1e-6);

    const streakMat = fadeMat(0xffe6b0);
    const streak = new THREE.Mesh(BOX_GEO, streakMat);
    streak.scale.set(0.25, 2.6, 0.25);
    streak.visible = false;
    this.scene.add(streak);

    const padPuffs = Math.floor(STRIKE_PAD_TIME / STRIKE_PAD_STEP);
    const trailPuffs = Math.floor(STRIKE_STREAK_TIME / STRIKE_PAD_STEP);
    let emittedPad = 0;
    let emittedTrail = 0;

    this.add(
      {
        objects: [streak],
        animate: (age) => {
          // 1. The pad burns while the rocket climbs away from it.
          while (emittedPad < padPuffs && age >= (emittedPad + 1) * STRIKE_PAD_STEP) {
            this.emitLaunchPuff(pad);
            emittedPad += 1;
          }
          if (age < streakAt) return;

          // 2. The last stretch: a bright streak drops out of the sky.
          const t = THREE.MathUtils.clamp((age - streakAt) / streakFall, 0, 1);
          streak.visible = true;
          streak.position.lerpVectors(streakTop, target, t);
          streakMat.opacity = Math.min(1, (age - streakAt) * 8);
          while (emittedTrail < trailPuffs) {
            const due = streakAt + (emittedTrail + 1) * STRIKE_PAD_STEP;
            if (age < due) break;
            this.emitStreakPuff(streak.position);
            emittedTrail += 1;
          }
        },
      },
      ROCKET_FLIGHT_TIME,
    );
  }

  /** One smoke puff and one flame off the burning launch pad. */
  private emitLaunchPuff(pad: THREE.Vector3): void {
    const angle = Math.random() * Math.PI * 2;
    this.smokeSystem.emit({
      position: pad,
      velocity: new THREE.Vector3(
        Math.cos(angle) * (0.4 + Math.random() * 0.6),
        7 + Math.random() * 4,
        Math.sin(angle) * (0.4 + Math.random() * 0.6),
      ),
      life: 1.6 + Math.random() * 1.2,
      size0: 1.2,
      size1: 4.5,
      color0: color(0.62, 0.6, 0.57),
      color1: color(0.26, 0.25, 0.24),
      alpha0: 0.6,
      alpha1: 0,
      drag: 0.8,
    });
    this.fireSystem.emit({
      position: pad,
      velocity: new THREE.Vector3(
        (Math.random() - 0.5) * 2,
        3 + Math.random() * 4,
        (Math.random() - 0.5) * 2,
      ),
      life: 0.18 + Math.random() * 0.16,
      size0: 1.8,
      size1: 0.6,
      color0: color(1, 0.92, 0.6),
      color1: color(1, 0.45, 0.1),
      alpha0: 1,
      alpha1: 0,
      drag: 2,
    });
  }

  /** A wisp of smoke and a spark left by the falling streak. */
  private emitStreakPuff(at: THREE.Vector3): void {
    this.smokeSystem.emit({
      position: at,
      velocity: new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.4, (Math.random() - 0.5) * 0.6),
      life: 0.7 + Math.random() * 0.5,
      size0: 0.5,
      size1: 2,
      color0: color(0.7, 0.68, 0.64),
      color1: color(0.35, 0.34, 0.32),
      alpha0: 0.5,
      alpha1: 0,
      drag: 1.2,
    });
    this.fireSystem.emit({
      position: at,
      velocity: new THREE.Vector3((Math.random() - 0.5) * 0.8, -1, (Math.random() - 0.5) * 0.8),
      life: 0.12 + Math.random() * 0.1,
      size0: 1.1,
      size1: 0.3,
      color0: color(1, 0.95, 0.7),
      color1: color(1, 0.5, 0.1),
      alpha0: 1,
      alpha1: 0,
    });
  }

  /**
   * The V2 landing: a fireball far bigger and longer than a howitzer's, a ring
   * of dust rolling out to the blast radius, a tall smoke mushroom that lingers
   * and a scorch mark the size of the blast.
   */
  private spawnStrikeImpact(strike: StrikeEvent): void {
    const ground = tileToWorld(strike.x, strike.y, this.map);
    const center = ground.clone();
    center.y += 0.6;
    const radius = ROCKET_RADIUS * TILE;

    const light = this.acquireLight();
    if (light) {
      light.position.copy(center);
      this.addLightFlash(light, 60, 0.8);
    }

    // Fireball: several times the size of the biggest tower shell.
    for (let i = 0; i < 220; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 7 + Math.random() * 16;
      this.fireSystem.emit({
        position: center,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed * 0.7,
          speed * 0.4 + 2 + Math.random() * 5,
          Math.sin(angle) * speed * 0.7,
        ),
        life: 1.0 + Math.random() * 1.0,
        size0: 5,
        size1: 15,
        color0: color(1, 0.9, 0.55),
        color1: color(0.65, 0.16, 0.02),
        alpha0: 1,
        alpha1: 0,
        drag: 2,
        gravity: 3,
      });
    }

    // Dust ring rolling out to the blast radius (drag 1.2 rolls it that far).
    const ringCount = 110;
    for (let i = 0; i < ringCount; i++) {
      const angle = (i / ringCount) * Math.PI * 2 + Math.random() * 0.2;
      const speed = radius * 1.5 * (0.8 + Math.random() * 0.4);
      const p = new THREE.Vector3(
        center.x + Math.cos(angle) * 0.5,
        ground.y + 0.2,
        center.z + Math.sin(angle) * 0.5,
      );
      this.smokeSystem.emit({
        position: p,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed,
          0.5 + Math.random() * 0.8,
          Math.sin(angle) * speed,
        ),
        life: 1.6 + Math.random() * 1,
        size0: 3,
        size1: 10,
        color0: color(0.5, 0.42, 0.3),
        color1: color(0.32, 0.28, 0.22),
        alpha0: 0.65,
        alpha1: 0,
        drag: 1.2,
      });
    }

    // Tall smoke mushroom, lingering for about six seconds.
    for (let i = 0; i < 110; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spread = Math.random() * 3;
      this.smokeSystem.emit({
        position: new THREE.Vector3(
          center.x + Math.cos(angle) * spread,
          center.y,
          center.z + Math.sin(angle) * spread,
        ),
        velocity: new THREE.Vector3(
          Math.cos(angle) * (0.4 + Math.random() * 0.9),
          7 + Math.random() * 8,
          Math.sin(angle) * (0.4 + Math.random() * 0.9),
        ),
        life: 5 + Math.random() * 1.5,
        size0: 4,
        size1: 18,
        color0: color(0.36, 0.34, 0.31),
        color1: color(0.15, 0.14, 0.14),
        alpha0: 0.75,
        alpha1: 0,
        drag: 0.5,
      });
    }

    // Debris thrown up and out.
    for (let i = 0; i < 70; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 8 + Math.random() * 10;
      this.sparksSystem.emit({
        position: center,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed * 0.7,
          speed * (0.7 + Math.random() * 0.6),
          Math.sin(angle) * speed * 0.7,
        ),
        life: 1 + Math.random() * 1,
        size0: 0.25,
        size1: 0.06,
        color0: color(1, 0.95, 0.55),
        color1: color(1, 0.45, 0.08),
        alpha0: 1,
        alpha1: 0,
        gravity: 6,
      });
    }

    // Scorch mark covering the whole blast. The ground is not flat, so the
    // flat disc is lifted above the highest point it covers and never sinks in.
    let high = ground.y;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      high = Math.max(high, groundHeight(center.x + Math.cos(a) * radius, center.z + Math.sin(a) * radius));
    }
    const scorchMat = fadeMat(SCORCH_COLOR, 0.7);
    scorchMat.map = this.scorchTexture;
    scorchMat.polygonOffset = true;
    scorchMat.polygonOffsetFactor = -2;
    scorchMat.polygonOffsetUnits = -2;
    const scorch = new THREE.Mesh(CIRCLE_GEO, scorchMat);
    scorch.rotation.x = -Math.PI / 2;
    scorch.position.set(ground.x, high + 0.06, ground.z);
    scorch.scale.setScalar(radius * 0.85);
    this.scene.add(scorch);
    this.add(
      {
        objects: [scorch],
        animate: (age, l) => {
          scorchMat.opacity = Math.max(0, 0.7 * (1 - age / l));
        },
      },
      STRIKE_SCORCH_LIFE,
    );
  }

  /**
   * A squad bazooka shot: heavy muzzle blast at the tower, a short smoke
   * trail along the flight (like the rocket's), then a medium explosion at
   * the target.
   */
  private spawnBazookaShot(shot: BazookaShotEvent): void {
    const from = tileToWorld(shot.x, shot.y, this.map);
    const to = tileToWorld(shot.tx, shot.ty, this.map);
    const flight = 0.3;

    const muzzle = from.clone();
    muzzle.y += 0.5;
    const dir = to.clone().sub(from);
    this.spawnMuzzleBlast(muzzle, dir, true);
    this.spawnRocketTrail(muzzle, dir, flight);

    const impact = to.clone();
    this.add(
      {
        objects: [],
        onExpire: () => this.spawnExplosion(impact, 1, true),
      },
      flight,
    );
  }

  /** Mortar / howitzer / rocket launcher: muzzle blast now, explosion later. */
  private spawnSplash(shot: ShotEvent, from: THREE.Vector3, to: THREE.Vector3): void {
    const heavy = shot.towerKind === 'howitzer' || shot.towerKind === 'rocket';
    const flight = heavy ? 0.5 : 0.35;

    const muzzle = from.clone();
    muzzle.y += 0.5;
    const dir = to.clone().sub(from);
    this.spawnMuzzleBlast(muzzle, dir, true);

    // The rocket launcher leaves a line of smoke along its flight path.
    if (shot.towerKind === 'rocket') this.spawnRocketTrail(muzzle, dir, flight);

    const splashRadius = shot.splashRadius;
    const impact = to.clone();
    this.add(
      {
        objects: [],
        onExpire: () => this.spawnExplosion(impact, splashRadius, heavy),
      },
      flight,
    );
  }

  /**
   * Smoke trail for a rocket shot: `ROCKET_TRAIL_PUFFS` puffs dropped evenly
   * along the flight, from the muzzle to the target, drifting upwards.
   */
  private spawnRocketTrail(from: THREE.Vector3, dir: THREE.Vector3, life: number): void {
    const to = from.clone().add(dir);
    const step = life / ROCKET_TRAIL_PUFFS;
    let emitted = 0;

    this.add(
      {
        objects: [],
        animate: (age) => {
          while (emitted < ROCKET_TRAIL_PUFFS && age >= (emitted + 1) * step) {
            const t = (emitted + 1) / (ROCKET_TRAIL_PUFFS + 1);
            const p = from.clone().lerp(to, t);
            p.y += 0.4 + t;
            this.smokeSystem.emit({
              position: p,
              velocity: new THREE.Vector3(0, 0.3 + Math.random() * 0.3, 0),
              life: 0.8 + Math.random() * 0.5,
              size0: 0.25,
              size1: 1.1,
              color0: color(0.62, 0.6, 0.57),
              color1: color(0.32, 0.32, 0.3),
              alpha0: 0.45,
              alpha1: 0,
              drag: 1.5,
            });
            emitted += 1;
          }
        },
      },
      life,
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
    const k = THREE.MathUtils.clamp(splashRadius, 0.5, 2);

    if (withLight) {
      const light = this.acquireLight();
      if (light) {
        light.position.copy(center);
        this.addLightFlash(light, 4, 0.35);
      }
    }

    this.spawnExplosionBurst(center, k);

    // Scorch decal burned into the ground.
    if (withScorch) {
      const scorchMat = fadeMat(SCORCH_COLOR, SCORCH_OPACITY);
      scorchMat.map = this.scorchTexture;
      scorchMat.polygonOffset = true;
      scorchMat.polygonOffsetFactor = -2;
      scorchMat.polygonOffsetUnits = -2;
      const scorch = new THREE.Mesh(CIRCLE_GEO, scorchMat);
      scorch.rotation.x = -Math.PI / 2;
      scorch.position.set(pos.x, groundHeight(pos.x, pos.z) + 0.04, pos.z);
      scorch.scale.setScalar(splashRadius * TILE * 0.8 * 0.55);
      this.scene.add(scorch);
      this.add(
        {
          objects: [scorch],
          animate: (age, l) => {
            scorchMat.opacity = Math.max(0, SCORCH_OPACITY * (1 - age / l));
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
      this.spawnDust(p, color(0.69, 0.63, 0.5), 2);
    } else {
      this.spawnWreck(pos);
    }
  }

  /** Burning wreck: an initial burst of flame and a column of dark smoke. */
  private spawnWreck(pos: THREE.Vector3): void {
    const center = pos.clone();
    center.y += 0.3;

    for (let i = 0; i < 10; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.5 + Math.random() * 1.5;
      this.fireSystem.emit({
        position: center,
        velocity: new THREE.Vector3(
          Math.cos(angle) * speed * 0.5,
          0.8 + Math.random() * 1.2,
          Math.sin(angle) * speed * 0.5,
        ),
        life: 0.4 + Math.random() * 0.5,
        size0: 0.5,
        size1: 0.15,
        color0: color(1, 0.65, 0.2),
        color1: color(0.7, 0.2, 0.02),
        alpha0: 0.9,
        alpha1: 0,
        drag: 2,
      });
    }

    for (let i = 0; i < 8; i++) {
      const angle = Math.random() * Math.PI * 2;
      const p = center.clone();
      p.x += Math.cos(angle) * 0.2;
      p.z += Math.sin(angle) * 0.2;
      this.smokeSystem.emit({
        position: p,
        velocity: new THREE.Vector3(
          Math.cos(angle) * 0.2,
          1 + Math.random() * 0.5,
          Math.sin(angle) * 0.2,
        ),
        life: 3 + Math.random(),
        size0: 0.6,
        size1: 2.2,
        color0: color(0.18, 0.17, 0.16),
        color1: color(0.08, 0.08, 0.08),
        alpha0: 0.7,
        alpha1: 0,
        drag: 0.6,
      });
    }
  }
}