import * as THREE from 'three';
import type { Game } from '../logic/game';
import { ENEMIES } from '../logic/data';
import { enemyLane, enemyPosition } from '../logic/enemy';
import { route } from '../logic/map';
import type { GameMap, Vec2 } from '../logic/map';
import { TILE, headingAt, tileToWorld } from './coords';
import { ROAD_HALF_WIDTH, Terrain, setActiveTerrain, groundHeight } from './terrain';
import { ModelLibrary } from './models';
import { DECOR_PADS, buildDecor } from './decor';
import { getGroundTexture } from './groundTextures';
import { createLakeWater } from './lake';
import { createGrass } from './vegetation/grass';
import { createTrees } from './vegetation/trees';
import { diffIds } from './sync';
import type { EnemyKind, TowerKind } from '../logic/types';

// Shared geometries and materials, created once for the whole game.
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 10);

/** Visual scale factor for every enemy model (game logic is unaffected). */
export const ENEMY_SCALE = 3;

/** Base walking speed of infantry in tiles/s; walk animation speed scales against it. */
const INFANTRY_BASE_SPEED = 1.2;

/** Max enemy turret yaw speed, radians per second (90 degrees/s). */
const ENEMY_TURRET_TURN_RATE = Math.PI / 2;

/** Max tower turret yaw speed, radians per second (120 degrees/s). */
const TOWER_TURRET_TURN_RATE = (2 * Math.PI) / 3;

/** Max squad rifleman yaw speed, radians per second (180 degrees/s). */
const CREW_TURN_RATE = Math.PI;

/** Number of riflemen (crew_0..crew_5) in the squad model. */
const CREW_COUNT = 6;

/** Latest reaction delay among the squad riflemen, in seconds. */
const CREW_MAX_DELAY = 0.3;

/**
 * Turn `current` towards `desired` by at most `maxStep` radians, taking the
 * shortest way around the circle. Never overshoots: when `desired` is within
 * `maxStep`, returns `desired` exactly. Angles may be unwrapped radians.
 */
export function turnToward(current: number, desired: number, maxStep: number): number {
  const twoPi = Math.PI * 2;
  // Wrap the difference to [-PI, PI] so the turn always takes the short way.
  let delta = (desired - current) % twoPi;
  if (delta > Math.PI) delta -= twoPi;
  if (delta < -Math.PI) delta += twoPi;
  if (Math.abs(delta) <= maxStep) return desired;
  return current + Math.sign(delta) * maxStep;
}

/** Seconds a corpse stays in the scene after its death clip has finished. */
const CORPSE_LINGER = 4;

/** Sideways lane offset (world units) of an enemy of `kind` with id `id`. */
const LANE_OFFSETS = [-0.9, 0, 0.9];

/**
 * Sideways lane offset (world units) for enemy `id` of `kind`, so enemies
 * sharing a road stretch do not drive through each other. Deterministic per
 * id; heavy vehicles always take the middle lane.
 */
export function laneOffset(id: number, kind: EnemyKind): number {
  return LANE_OFFSETS[enemyLane(id, kind)];
}

/**
 * Where a sandbag wall stands: the tile-space midpoint of its edge and the
 * yaw that lays the wall model (2 world units along local X, one tile edge)
 * on that edge. 'N' of (x, y) is the edge running east-west at y - 0.5
 * (midpoint (x, y - 0.5), yaw 0); 'W' is the edge running north-south at
 * x - 0.5 (midpoint (x - 0.5, y), yaw 90 degrees).
 */
export function wallTransform(wall: { x: number; y: number; side: 'N' | 'W' }): {
  tileX: number;
  tileY: number;
  rotationY: number;
} {
  if (wall.side === 'N') return { tileX: wall.x, tileY: wall.y - 0.5, rotationY: 0 };
  return { tileX: wall.x - 0.5, tileY: wall.y, rotationY: Math.PI / 2 };
}

/** How far a wall sinks into the ground, world units. */
const WALL_SINK = 0.05;

/** Intact wall scale: the model is thin, so it is drawn taller and thicker to read from the camera. */
const WALL_SCALE = { y: 1.5, z: 1.8 };
/** Rubble scale: flat and spread wide. */
const WALL_RUBBLE_SCALE = { y: 0.4, z: 2.4 };

/**
 * Nearest point on the polyline `pts` to (x, y), in tile space, plus the unit
 * direction of the segment that holds it. Pure geometry: pass `route(map)` to
 * get the walked road, whose corners are arcs, so the answer sits on the road
 * instead of on a tile centre that the rounding has cut off. Segments of zero
 * length carry no direction and are skipped; an empty or single-point `pts`
 * answers with that point (or the query point) and a +x direction.
 */
export function nearestOnRoute(
  pts: Vec2[],
  x: number,
  y: number,
): { point: Vec2; dir: Vec2 } {
  let bestDistSq = Infinity;
  let bestPoint: Vec2 = pts.length > 0 ? { x: pts[0].x, y: pts[0].y } : { x, y };
  let bestDir: Vec2 = { x: 1, y: 0 };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    if (lenSq === 0) continue;
    let t = ((x - a.x) * abx + (y - a.y) * aby) / lenSq;
    t = Math.min(1, Math.max(0, t));
    const px = a.x + abx * t;
    const py = a.y + aby * t;
    const distSq = (x - px) * (x - px) + (y - py) * (y - py);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestPoint = { x: px, y: py };
      const len = Math.sqrt(lenSq);
      bestDir = { x: abx / len, y: aby / len };
    }
  }
  return { point: bestPoint, dir: bestDir };
}

/**
 * Stretch a freshly built barbed wire across the whole road: its extent along
 * local Z is measured once here and scaled so the model spans the flat dirt
 * corridor (2 * ROAD_HALF_WIDTH) plus 0.3 units of overhang in total, so the
 * posts stand just outside the shoulders. `obj` has to still be at the origin
 * with no rotation and scale 1, which is the pose `syncWires` has not given it
 * yet. Only z is scaled; the posts keep their proportions.
 */
function fitWireToRoad(obj: THREE.Object3D): void {
  const size = new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3());
  if (size.z <= 0) return;
  obj.scale.z = (2 * ROAD_HALF_WIDTH + 0.3) / size.z;
}

// Enemy health bars: a dark background plane and a coloured foreground plane
// whose origin sits on the left edge, so scaling x drains it to the right.
const BAR_WIDTH = 1.2;
const BAR_HEIGHT = 0.12;
const BAR_BG_GEO = new THREE.PlaneGeometry(1, 1);
const BAR_FG_GEO = new THREE.PlaneGeometry(1, 1);
BAR_FG_GEO.translate(0.5, 0, 0);
const BAR_BG_MAT = new THREE.MeshBasicMaterial({ color: 0x1a1a1a });
const BAR_GREEN = new THREE.MeshBasicMaterial({ color: 0x3fc93f });
const BAR_YELLOW = new THREE.MeshBasicMaterial({ color: 0xd9c531 });
const BAR_RED = new THREE.MeshBasicMaterial({ color: 0xd93a2b });

const MAT = {
  sandbag: new THREE.MeshStandardMaterial({ color: 0x8f7f55, roughness: 1 }),
  pole: new THREE.MeshStandardMaterial({ color: 0x6e6e6e, roughness: 0.6, metalness: 0.4 }),
  flag: new THREE.MeshStandardMaterial({ color: 0x4b5320, roughness: 0.9, side: THREE.DoubleSide }),
  spawn: new THREE.MeshStandardMaterial({ color: 0x8b2f2f, roughness: 0.8 }),
};

/** Clamped smoothstep: 0 below e0, 1 above e1, smooth in between. */
function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Blend `c` towards `to` by `m` (clamped to 0..1), in place. */
function mixColor(c: [number, number, number], to: [number, number, number], m: number): void {
  const t = Math.min(1, Math.max(0, m));
  c[0] += (to[0] - c[0]) * t;
  c[1] += (to[1] - c[1]) * t;
  c[2] += (to[2] - c[2]) * t;
}

/** Fractional part of x. */
function fract(x: number): number {
  return x - Math.floor(x);
}

function mesh(
  geo: THREE.BufferGeometry,
  material: THREE.Material,
  sx: number,
  sy: number,
  sz: number,
  x: number,
  y: number,
  z: number,
  receive = false,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.castShadow = !receive;
  m.receiveShadow = receive;
  return m;
}

interface TowerEntry {
  object: THREE.Object3D;
  kind: TowerKind;
  level: number;
  /** Last known `tower.destroyed` flag, so the look swap runs only on change. */
  destroyed: boolean;
  /**
   * Hull-relative yaw the turret turns towards, stored by `aimTower`; null
   * until the tower has aimed. Squad towers with crew nodes never use it.
   */
  desiredYaw: number | null;
  /** The squad's riflemen (crew_0..crew_5), in index order; empty otherwise. */
  crew: CrewState[];
}

/** One squad rifleman's aim state. */
interface CrewState {
  node: THREE.Object3D;
  /** Seconds until this rifleman reacts to the latest aim order. */
  wait: number;
  /** Crew-relative yaw the rifleman turns towards. */
  desired: number;
}

/** Per-enemy turret tracking state, keyed by enemy id. */
interface EnemyAim {
  kind: EnemyKind;
  /** Current turret yaw, relative to the hull, radians. */
  yaw: number;
  /** Tower the turret tracks, or null when it has none. */
  targetId: number | null;
  /** The enemy's 'turret' node; undefined until resolved, null when it has none. */
  turret: THREE.Object3D | null | undefined;
}

/**
 * World yaw of `node`'s parent space: the angle of the parent's local +X
 * axis in world space. The models face +X and carry no roll or pitch, so
 * subtracting this from a world angle gives the matching local rotation.y.
 */
function crewParentYaw(node: THREE.Object3D): number {
  const parent = node.parent;
  if (!parent) return 0;
  const quaternion = new THREE.Quaternion();
  parent.getWorldQuaternion(quaternion);
  const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion);
  return Math.atan2(-forward.z, forward.x);
}

/**
 * Copy the aim pose (turret and crew y rotations) from `previous` onto the
 * replacement model, so an upgrade does not snap it back to zero.
 */
function carryAimPose(previous: THREE.Object3D, next: THREE.Object3D): void {
  const fromTurret = previous.getObjectByName('turret');
  const toTurret = next.getObjectByName('turret');
  if (fromTurret && toTurret) toTurret.rotation.y = fromTurret.rotation.y;
  for (let i = 0; i < CREW_COUNT; i++) {
    const a = previous.getObjectByName(`crew_${i}`);
    const b = next.getObjectByName(`crew_${i}`);
    if (a && b) b.rotation.y = a.rotation.y;
  }
}

/** Height of the tower health bar above the tower's position. */
const TOWER_BAR_HEIGHT = 2.6;

/** Height of an enemy health bar above the enemy's position. */
function enemyBarHeight(kind: EnemyKind): number {
  return kind === 'infantry' ? 1.4 : 2.4;
}

/** A billboarded health bar floating above one enemy. */
interface HealthBar {
  group: THREE.Group;
  fg: THREE.Mesh;
  height: number;
}

/**
 * Owns every three.js object that mirrors the game state: the static map plus
 * the live enemies, towers and wires. `sync()` is called once per frame.
 */
export class World {
  private readonly scene: THREE.Scene;
  private readonly game: Game;
  private readonly map: GameMap;
  private readonly terrain: Terrain;

  private readonly enemies = new Map<number, THREE.Object3D>();
  /** Animation mixers of the living enemies, keyed by enemy id. */
  private readonly mixers = new Map<number, THREE.AnimationMixer>();
  /** Turret tracking state of the enemies that fired, keyed by enemy id. */
  private readonly enemyAim = new Map<number, EnemyAim>();
  /** Enemy ids killed this frame; consumed by the next `sync`. */
  private readonly killed = new Set<number>();
  /** Dead enemies still lying in the scene, with their remaining lifetime. */
  private readonly corpses: {
    object: THREE.Object3D;
    mixer: THREE.AnimationMixer;
    timeLeft: number;
  }[] = [];
  private readonly towers = new Map<number, TowerEntry>();
  private readonly wires = new Map<number, THREE.Object3D>();
  /** Sandbag walls, keyed by wall id; `destroyed` tracks the last drawn look. */
  private readonly walls = new Map<number, { object: THREE.Object3D; destroyed: boolean }>();
  private readonly healthBars = new Map<number, HealthBar>();
  private readonly towerHealthBars = new Map<number, HealthBar>();
  /** One burnt clone per original material, created lazily. */
  private readonly burntCache = new Map<THREE.Material, THREE.Material>();
  private readonly models: ModelLibrary;

  constructor(scene: THREE.Scene, game: Game, models: ModelLibrary = new ModelLibrary()) {
    this.scene = scene;
    this.game = game;
    this.models = models;
    this.map = game.map;
    this.terrain = new Terrain(this.map, undefined, DECOR_PADS);
    setActiveTerrain(this.terrain);
    this.buildStatic();
  }

  /** World position of the center of tile (x, y). */
  tileCenter(x: number, y: number): THREE.Vector3 {
    return tileToWorld(x, y, this.map);
  }

  // -------------------------------------------------------------------------
  // Static map
  // -------------------------------------------------------------------------

  private buildStatic(): void {
    this.scene.add(this.buildTerrainMesh());
    this.scene.add(createGrass(this.terrain));
    // Keep vegetation out of the scenery footprints (buildings and wrecks).
    this.scene.add(createTrees(this.terrain, 5, DECOR_PADS));
    // Ruined buildings and wrecks on the hills around the fight.
    buildDecor(this.scene, this.terrain, this.models);
    // Lake water surfaces (the bowls are carved in the terrain itself).
    this.scene.add(createLakeWater(this.scene, this.terrain));
    this.buildSpawnMarker();
    this.buildBaseMarker();
  }

  /**
   * One displaced plane covering the map plus a margin: vertex heights come
   * from the terrain, vertex colours paint grass, the dirt road and rock on
   * steep slopes, and an `aLayers` attribute weights four ground texture
   * layers (meadow, dry grass/soil, mud, forest floor) per vertex.
   */
  private buildTerrainMesh(): THREE.Mesh {
    const size = Math.max(this.map.width, this.map.height) * TILE + 140;
    const segs = 280;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const layers = new Float32Array(pos.count * 4);
    const c: [number, number, number] = [0, 0, 0];

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = this.terrain.heightAt(x, z);
      pos.setY(i, h);

      // Grass, varied per vertex, drier (yellower) on high ground.
      const v = 0.85 + 0.3 * fract(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453);
      c[0] = 0.16 * v;
      c[1] = 0.26 * v;
      c[2] = 0.07 * v;
      mixColor(c, [0.3, 0.3, 0.1], 0.35 * Math.min(1, Math.max(0, h * 0.5 + 0.3)));

      // Rock on steep slopes (before road dirt, so the road always looks like dirt).
      const n = this.terrain.normalAt(x, z);
      mixColor(c, [0.28, 0.27, 0.25], 1 - smoothstep(0.65, 0.85, n[1]));

      // Dirt road.
      const d = this.terrain.distanceToRoad(x, z);
      mixColor(c, [0.22, 0.16, 0.09], 1 - smoothstep(1.8, 2.8, d));

      // Large-scale patch field (features ~30 units across, so they read from
      // the default camera): high values turn the meadow dry yellow-olive,
      // low values lush dark green, instead of one flat green everywhere.
      const patch = this.terrain.groundPatch(x, z);
      const dry = smoothstep(0.6, 0.7, patch);
      mixColor(c, [0.254, 0.254, 0.068], dry * 0.55);
      const lush = 1 - smoothstep(0.48, 0.56, patch);
      mixColor(c, [0.045, 0.103, 0.023], lush * 0.5);

      // Damp, slightly darker ground on the narrow lake shore band and bed
      // (x0.8 at the wettest, never near-black).
      const damp = this.terrain.lakeDamp(x, z);
      const dampShade = 1 - 0.2 * damp;
      c[0] *= dampShade;
      c[1] *= dampShade;
      c[2] *= dampShade;

      colors[i * 3] = c[0];
      colors[i * 3 + 1] = c[1];
      colors[i * 3 + 2] = c[2];

      // Ground layer weights, normalised to sum 1:
      //  - large fbm patches turn meadow into dry grass/soil,
      //  - a mud band hugs the road edge (the road itself keeps its dirt
      //    vertex colour),
      //  - the lake shore and bed get a slight muddy hint,
      //  - the forest ring outside the play area gets dark forest floor.
      const dryClaim = smoothstep(0.58, 0.8, patch) * 0.85 * (1 - damp);
      const roadMud = (1 - smoothstep(3.2, 5.5, d)) * smoothstep(1.2, 2.4, d);
      // The damp shore band only hints at mud (the near-black mud layer would
      // swallow the "slightly darker meadow" look); the road keeps its mud.
      const mudClaim = Math.min(1, roadMud + damp * 0.3) * 0.95;
      const out = Math.hypot(
        Math.max(0, Math.abs(x) - this.terrain.halfW),
        Math.max(0, Math.abs(z) - this.terrain.halfH),
      );
      const forestClaim =
        smoothstep(2, 5, out) *
        (1 - smoothstep(12, 15, out)) *
        0.85 *
        (1 - damp) *
        smoothstep(2.5, 4.5, d);
      const meadowClaim = 1 - damp * 0.5;
      const sum = meadowClaim + dryClaim + mudClaim + forestClaim;
      layers[i * 4] = meadowClaim / sum;
      layers[i * 4 + 1] = dryClaim / sum;
      layers[i * 4 + 2] = mudClaim / sum;
      layers[i * 4 + 3] = forestClaim / sum;
    }

    geo.computeVertexNormals();
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aLayers', new THREE.BufferAttribute(layers, 4));

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
    });
    // Ground detail: sample the 4-layer array texture at world-space UVs
    // (one repeat per 4 units, plus a second, rotated and larger sample to
    // break the tiling), blend by the per-vertex layer weights and multiply
    // the vertex colour by the result. The texture stores each layer's colour
    // divided by twice the meadow mean, so a pure-meadow patch reproduces the
    // plain vertex colour exactly and the other layers tint it from there.
    const groundTex = getGroundTexture();
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uGroundTex = { value: groundTex };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 aLayers;
varying vec3 vGroundPos;
varying vec4 vGroundLayers;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vGroundPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vGroundLayers = aLayers;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2DArray uGroundTex;
varying vec3 vGroundPos;
varying vec4 vGroundLayers;
// One UV set blended by the layer weights; rgb are ratios around the meadow
// mean (the shader decodes them with * 2), a is the cavity height.
vec4 groundDetail(vec2 uv) {
  vec4 s = texture(uGroundTex, vec3(uv, 0.0)) * vGroundLayers.x
         + texture(uGroundTex, vec3(uv, 1.0)) * vGroundLayers.y
         + texture(uGroundTex, vec3(uv, 2.0)) * vGroundLayers.z
         + texture(uGroundTex, vec3(uv, 3.0)) * vGroundLayers.w;
  return vec4(s.rgb * 2.0, s.a);
}`,
        )
        .replace(
          '#include <color_fragment>',
          `vec2 guvA = vGroundPos.xz * 0.25;
vec2 guvB = mat2(0.825, -0.565, 0.565, 0.825) * vGroundPos.xz * 0.107 + vec2(37.1, 11.3);
vec4 detA = groundDetail(guvA);
vec4 detB = groundDetail(guvB);
// Fade the detail contrast out with distance (on top of the texture's mip
// chain) so far ground stays smooth instead of shimmering.
float gFade = 1.0 - smoothstep(35.0, 80.0, length(cameraPosition - vGroundPos));
vec3 detail = mix(vec3(1.0), mix(detA.rgb, detB.rgb, 0.45) * (0.85 + 0.3 * mix(detA.a, detB.a, 0.45)), gFade);
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
diffuseColor.rgb *= vColor.rgb * detail;
#endif`,
        );
    };
    const ground = new THREE.Mesh(geo, material);
    ground.receiveShadow = true;
    ground.castShadow = false;
    ground.name = 'terrain';
    return ground;
  }

  private buildSpawnMarker(): void {
    const first = this.map.path[0];
    if (!first) return;
    const c = this.tileCenter(first.x, first.y);
    const g = new THREE.Group();
    g.position.copy(c);
    g.add(mesh(UNIT_CYL, MAT.spawn, 0.08, 1.0, 0.08, 0, 0.5, 0));
    g.add(mesh(UNIT_BOX, MAT.spawn, 0.22, 0.22, 0.22, 0, 1.1, 0));
    this.scene.add(g);
  }

  private buildBaseMarker(): void {
    const last = this.map.path[this.map.path.length - 1];
    if (!last) return;
    const c = this.tileCenter(last.x, last.y);
    const g = new THREE.Group();
    g.position.copy(c);
    // Stack of sandbag boxes.
    g.add(mesh(UNIT_BOX, MAT.sandbag, 1.0, 0.28, 1.0, 0, 0.14, 0));
    const mid = mesh(UNIT_BOX, MAT.sandbag, 0.8, 0.28, 0.8, 0, 0.42, 0);
    mid.rotation.y = 0.5;
    g.add(mid);
    const top = mesh(UNIT_BOX, MAT.sandbag, 0.6, 0.24, 0.6, 0, 0.68, 0);
    top.rotation.y = -0.3;
    g.add(top);
    // Flag pole with a small olive flag.
    g.add(mesh(UNIT_CYL, MAT.pole, 0.035, 2.2, 0.035, 0.55, 1.1, 0.55));
    g.add(mesh(UNIT_BOX, MAT.flag, 0.45, 0.28, 0.03, 0.55 + 0.24, 2.0, 0.55));
    this.scene.add(g);
  }

  // -------------------------------------------------------------------------
  // Live entities
  // -------------------------------------------------------------------------

  /** Call once per frame after `game.update` to mirror the game state. */
  sync(): void {
    this.syncEnemies();
    this.syncTowers();
    this.syncWires();
    this.syncWalls();
  }

  /** Remember which enemies died this frame, so `sync` plays their death. */
  markKilled(enemyIds: number[]): void {
    for (const id of enemyIds) this.killed.add(id);
  }

  /**
   * Advance every animation mixer (living enemies and corpses), the corpse
   * timers and the smooth turret aim (enemies and towers). Call once per
   * frame.
   */
  update(dt: number): void {
    for (const mixer of this.mixers.values()) mixer.update(dt);
    this.updateEnemyTurrets(dt);
    this.updateTowerAim(dt);
    for (let i = this.corpses.length - 1; i >= 0; i--) {
      const corpse = this.corpses[i];
      corpse.mixer.update(dt);
      corpse.timeLeft -= dt;
      if (corpse.timeLeft <= 0) {
        this.scene.remove(corpse.object);
        this.corpses.splice(i, 1);
      }
    }
  }

  /**
   * Remember that enemy `id` (of `kind`) shot at tower `towerId`: its turret
   * starts tracking that tower. Driven by the `GameEvents.enemyShots` list.
   */
  enemyFired(enemyId: number, towerId: number, kind: EnemyKind): void {
    const aim = this.enemyAim.get(enemyId);
    if (aim) {
      aim.targetId = towerId;
      return;
    }
    this.enemyAim.set(enemyId, { kind, yaw: 0, targetId: towerId, turret: undefined });
  }

  /**
   * World position of enemy `id`'s barrel muzzle, or null when the enemy or
   * its model has no 'barrel' node. Callers fall back to their own anchor.
   */
  enemyMuzzle(id: number): THREE.Vector3 | null {
    const obj = this.enemies.get(id);
    const barrel = obj?.getObjectByName('barrel');
    if (!barrel) return null;
    return barrel.getWorldPosition(new THREE.Vector3());
  }

  /**
   * Turn every enemy turret towards the tower it last shot at. The turret node
   * hangs directly under the model's hull root (identity rotation), and after
   * the glTF import the model's up axis is +Y in three.js, so the turret yaws
   * about its local Y: `rotation.y` is the yaw relative to the hull. The
   * turret holds that yaw at most 90 degrees/s, shortest way around, and
   * returns to 0 (forward) when the target is gone, destroyed or out of 1.5x
   * the enemy's attack range.
   */
  private updateEnemyTurrets(dt: number): void {
    const step = ENEMY_TURRET_TURN_RATE * dt;
    for (const [id, aim] of this.enemyAim) {
      const obj = this.enemies.get(id);
      if (!obj) continue;
      if (aim.turret === undefined) aim.turret = obj.getObjectByName('turret') ?? null;
      const turret = aim.turret;
      if (!turret) continue;

      let desired = 0; // forward along the hull
      const target =
        aim.targetId !== null
          ? this.game.buildings.towers.find((t) => t.id === aim.targetId)
          : undefined;
      const towerEntry = target && !target.destroyed ? this.towers.get(target.id) : undefined;
      if (towerEntry) {
        const towerPos = towerEntry.object.position;
        const maxRange = ENEMIES[aim.kind].attack.range * 1.5 * TILE;
        const dx = towerPos.x - obj.position.x;
        const dz = towerPos.z - obj.position.z;
        if (Math.hypot(dx, dz) <= maxRange) {
          // Same convention as aimTower: the models face +X, so a target at
          // world offset (dx, dz) needs world yaw atan2(-dz, dx); subtract the
          // hull's own yaw to get the angle relative to the hull.
          desired = Math.atan2(-dz, dx) - obj.rotation.y;
        }
      }

      aim.yaw = turnToward(aim.yaw, desired, step);
      turret.rotation.y = aim.yaw;
    }
  }

  private syncEnemies(): void {
    const current = this.game.enemies;
    const { added, removed } = diffIds(
      this.enemies.keys(),
      current.map((e) => e.id),
    );
    for (const id of removed) {
      const obj = this.enemies.get(id);
      this.enemies.delete(id);
      this.enemyAim.delete(id);
      const bar = this.healthBars.get(id);
      if (bar) {
        bar.group.visible = false;
        this.scene.remove(bar.group);
        this.healthBars.delete(id);
      }
      const mixer = this.mixers.get(id);
      this.mixers.delete(id);
      // A killed enemy with a death clip stays as a corpse; a leaked one
      // (reached the base) disappears right away, as before.
      const death =
        obj && mixer && this.killed.has(id)
          ? this.models.clips(obj.name).find((clip) => clip.name === 'death')
          : undefined;
      if (obj && mixer && death) {
        this.makeCorpse(obj, mixer, death);
      } else if (obj) {
        this.scene.remove(obj);
      }
    }
    this.killed.clear();
    for (const id of added) {
      const enemy = current.find((e) => e.id === id);
      if (!enemy) continue;
      const obj = this.models.enemy(enemy.kind);
      obj.scale.setScalar(ENEMY_SCALE);
      this.scene.add(obj);
      this.enemies.set(id, obj);
      this.healthBars.set(id, this.createHealthBar(enemyBarHeight(enemy.kind)));
      this.startWalk(id, obj, enemy.kind, enemy.speed);
    }
    for (const enemy of current) {
      const obj = this.enemies.get(enemy.id);
      if (!obj) continue;
      const pos = enemyPosition(enemy, this.map);
      const w = tileToWorld(pos.x, pos.y, this.map);
      const h = headingAt(this.map, enemy.distance);
      // Shift sideways, perpendicular to the travel direction (cos h, -sin h),
      // so enemies in the same stretch drive in separate lanes. The left
      // normal of (cos h, -sin h) is (sin h, cos h); re-sample the ground at
      // the shifted point so the model stays on the surface.
      const off = laneOffset(enemy.id, enemy.kind);
      w.x += Math.sin(h) * off;
      w.z += Math.cos(h) * off;
      w.y = groundHeight(w.x, w.z);
      obj.position.copy(w);
      obj.rotation.y = h;
      this.updateHealthBar(this.healthBars.get(enemy.id), enemy, w);
    }
  }

  /**
   * Play the `walk` clip on a freshly created enemy, looping. The start time
   * is a deterministic offset from the id so soldiers do not march in sync,
   * and the playback speed follows the enemy's own speed relative to the
   * infantry base speed (slowed enemies walk slower).
   */
  private startWalk(id: number, object: THREE.Object3D, kind: EnemyKind, speed: number): void {
    const walk = this.models.clips(kind).find((clip) => clip.name === 'walk');
    if (!walk) return;
    const mixer = new THREE.AnimationMixer(object);
    const action = mixer.clipAction(walk);
    action.play();
    action.time = fract(Math.sin(id * 12.9898) * 43758.5453) * walk.duration;
    mixer.timeScale = speed / INFANTRY_BASE_SPEED;
    this.mixers.set(id, mixer);
  }

  /** Keep a killed enemy in the scene: stop walking, play the death once. */
  private makeCorpse(
    object: THREE.Object3D,
    mixer: THREE.AnimationMixer,
    death: THREE.AnimationClip,
  ): void {
    mixer.stopAllAction();
    mixer.timeScale = 1;
    const action = mixer.clipAction(death);
    // The repeat hint is ignored for LoopOnce; the typings require it.
    action.setLoop(THREE.LoopOnce, 0);
    action.clampWhenFinished = true;
    action.reset().play();
    this.corpses.push({ object, mixer, timeLeft: death.duration + CORPSE_LINGER });
  }

  /** Build the two-plane billboard bar and attach it to the scene. */
  private createHealthBar(height: number): HealthBar {
    const group = new THREE.Group();
    const bg = new THREE.Mesh(BAR_BG_GEO, BAR_BG_MAT);
    bg.scale.set(BAR_WIDTH, BAR_HEIGHT, 1);
    group.add(bg);
    const fg = new THREE.Mesh(BAR_FG_GEO, BAR_GREEN);
    fg.position.x = -BAR_WIDTH / 2;
    fg.scale.set(BAR_WIDTH, BAR_HEIGHT, 1);
    group.add(fg);
    this.scene.add(group);
    return { group, fg, height };
  }

  /** Position the bar over the entity, drain it by hp and recolour it. */
  private updateHealthBar(
    bar: HealthBar | undefined,
    entity: { hp: number; maxHp: number },
    world: THREE.Vector3,
    hidden = false,
  ): void {
    if (!bar) return;
    bar.group.position.set(world.x, world.y + bar.height, world.z);
    const fraction = entity.maxHp > 0 ? Math.max(0, Math.min(1, entity.hp / entity.maxHp)) : 0;
    const damaged = entity.hp < entity.maxHp;
    bar.group.visible = damaged && !hidden;
    if (!damaged) return;
    bar.fg.scale.set(BAR_WIDTH * fraction, BAR_HEIGHT, 1);
    bar.fg.material = fraction > 0.5 ? BAR_GREEN : fraction > 0.25 ? BAR_YELLOW : BAR_RED;
  }

  /**
   * Point a tower at `target` (tile coords). The turret (or, for a squad,
   * every rifleman from his own spot) does not snap: the desired yaw is
   * stored here and turned towards smoothly in `update`.
   */
  aimTower(towerId: number, target: Vec2): void {
    const entry = this.towers.get(towerId);
    if (!entry) return;
    const tower = this.game.buildings.towers.find((t) => t.id === towerId);
    if (!tower || tower.destroyed) return;
    const to = tileToWorld(target.x, target.y, this.map);

    if (entry.crew.length > 0) {
      this.aimSquadCrew(entry, to);
      return;
    }

    const from = entry.object.position;
    entry.desiredYaw = Math.atan2(-(to.z - from.z), to.x - from.x) - entry.object.rotation.y;
  }

  /**
   * Order the squad's riflemen onto `to`. Each rifleman aims from his own
   * spot, so the six angles differ slightly (parallax), and each gets a
   * fixed per-index reaction delay (0 to CREW_MAX_DELAY seconds) so the line
   * does not turn in sync. The squad's 'turret' node itself never rotates.
   */
  private aimSquadCrew(entry: TowerEntry, to: THREE.Vector3): void {
    const parentYaw = crewParentYaw(entry.crew[0].node);
    const last = Math.max(1, entry.crew.length - 1);
    for (let i = 0; i < entry.crew.length; i++) {
      const soldier = entry.crew[i];
      const from = soldier.node.getWorldPosition(new THREE.Vector3());
      soldier.desired = Math.atan2(-(to.z - from.z), to.x - from.x) - parentYaw;
      soldier.wait = (i / last) * CREW_MAX_DELAY;
    }
  }

  /**
   * Collect the squad's crew_0..crew_5 nodes into the entry. Other kinds (or
   * models without crew nodes) end up with an empty list and fall back to
   * rotating their 'turret' node.
   */
  private collectCrew(entry: TowerEntry): void {
    entry.crew = [];
    if (entry.kind !== 'squad') return;
    for (let i = 0; i < CREW_COUNT; i++) {
      const node = entry.object.getObjectByName(`crew_${i}`);
      if (node) entry.crew.push({ node, wait: 0, desired: 0 });
    }
  }

  /**
   * Turn the towers towards the yaw stored by `aimTower`: turrets at most
   * 120 degrees/s, squad riflemen at most 180 degrees/s after their reaction
   * delay. Destroyed towers keep their burnt tilt and are left alone.
   */
  private updateTowerAim(dt: number): void {
    for (const entry of this.towers.values()) {
      if (entry.destroyed) continue;
      if (entry.crew.length > 0) {
        const step = CREW_TURN_RATE * dt;
        for (const soldier of entry.crew) {
          if (soldier.wait > 0) {
            soldier.wait -= dt;
            continue;
          }
          soldier.node.rotation.y = turnToward(
            soldier.node.rotation.y,
            soldier.desired,
            step,
          );
        }
        continue;
      }
      if (entry.desiredYaw === null) continue;
      const turret = entry.object.getObjectByName('turret');
      if (!turret) continue;
      turret.rotation.y = turnToward(
        turret.rotation.y,
        entry.desiredYaw,
        TOWER_TURRET_TURN_RATE * dt,
      );
    }
  }

  /** World positions of every destroyed tower, keyed by tower id. */
  burningTowers(): Map<number, THREE.Vector3> {
    const result = new Map<number, THREE.Vector3>();
    for (const tower of this.game.buildings.towers) {
      if (!tower.destroyed) continue;
      const entry = this.towers.get(tower.id);
      if (entry) result.set(tower.id, entry.object.position.clone());
    }
    return result;
  }

  /** Face every health bar towards the camera. Call once per frame. */
  updateBillboards(camera: THREE.Camera): void {
    for (const bar of this.healthBars.values()) {
      bar.group.quaternion.copy(camera.quaternion);
    }
    for (const bar of this.towerHealthBars.values()) {
      bar.group.quaternion.copy(camera.quaternion);
    }
  }

  private syncTowers(): void {
    const current = this.game.buildings.towers;
    const { added, removed } = diffIds(
      this.towers.keys(),
      current.map((t) => t.id),
    );
    for (const id of removed) {
      const entry = this.towers.get(id);
      if (entry) this.scene.remove(entry.object);
      this.towers.delete(id);
      const bar = this.towerHealthBars.get(id);
      if (bar) this.scene.remove(bar.group);
      this.towerHealthBars.delete(id);
    }
    for (const tower of current) {
      let entry = this.towers.get(tower.id);
      if (!entry) {
        const object = this.models.tower(tower.kind, tower.level);
        this.scene.add(object);
        entry = {
          object,
          kind: tower.kind,
          level: tower.level,
          destroyed: false,
          desiredYaw: null,
          crew: [],
        };
        this.collectCrew(entry);
        this.towers.set(tower.id, entry);
        this.towerHealthBars.set(tower.id, this.createHealthBar(TOWER_BAR_HEIGHT));
      } else if (entry.level !== tower.level) {
        // Level changed: swap in a model with the new rank markers.
        const previous = entry.object;
        this.scene.remove(previous);
        entry.object = this.models.tower(tower.kind, tower.level);
        entry.level = tower.level;
        this.scene.add(entry.object);
        this.collectCrew(entry);
        // Carry the aim pose over so the swap does not snap it back, and keep
        // the stored crew aim in step with the carried pose.
        carryAimPose(previous, entry.object);
        for (const soldier of entry.crew) soldier.desired = soldier.node.rotation.y;
        // The new model needs the destroyed look applied again if it still is.
        if (tower.destroyed) this.applyBurntLook(entry);
      }
      if (entry.destroyed !== tower.destroyed) {
        entry.destroyed = tower.destroyed;
        if (tower.destroyed) this.applyBurntLook(entry);
        else this.restoreTowerLook(entry);
      }
      const c = this.tileCenter(tower.x, tower.y);
      entry.object.position.copy(c);
      this.updateHealthBar(this.towerHealthBars.get(tower.id), tower, c, tower.destroyed);
    }
  }

  /** Swap every mesh material for a dark burnt clone and tilt the turret. */
  private applyBurntLook(entry: TowerEntry): void {
    entry.object.traverse((child) => {
      const m = child as THREE.Mesh;
      if (!(m as THREE.Mesh).isMesh) return;
      if (!m.userData.originalMaterial) m.userData.originalMaterial = m.material;
      m.material = this.burntMaterial(m.userData.originalMaterial as THREE.Material);
    });
    const turret = entry.object.getObjectByName('turret');
    if (turret) turret.rotation.z = -0.35;
  }

  /** Put the original materials and turret rotation back after a repair. */
  private restoreTowerLook(entry: TowerEntry): void {
    entry.object.traverse((child) => {
      const m = child as THREE.Mesh;
      if (!(m as THREE.Mesh).isMesh) return;
      const original = m.userData.originalMaterial as THREE.Material | undefined;
      if (original) m.material = original;
    });
    const turret = entry.object.getObjectByName('turret');
    if (turret) turret.rotation.z = 0;
  }

  /** A cached clone of `material` darkened to 0.22 with black emissive. */
  private burntMaterial(material: THREE.Material): THREE.Material {
    const cached = this.burntCache.get(material);
    if (cached) return cached;
    const clone = material.clone();
    const withColor = clone as THREE.MeshStandardMaterial;
    if (withColor.color) withColor.color.multiplyScalar(0.22);
    if (withColor.emissive) withColor.emissive.setRGB(0, 0, 0);
    this.burntCache.set(material, clone);
    return clone;
  }

  private syncWires(): void {
    const current = this.game.buildings.wires;
    const { added, removed } = diffIds(
      this.wires.keys(),
      current.map((w) => w.id),
    );
    for (const id of removed) {
      const obj = this.wires.get(id);
      if (obj) this.scene.remove(obj);
      this.wires.delete(id);
    }
    for (const id of added) {
      const wire = current.find((w) => w.id === id);
      if (!wire) continue;
      const obj = this.models.wire();
      fitWireToRoad(obj);
      // Stand the wire on the walked road, not on the tile centre (the corners
      // of the route are arcs, so the two differ), and turn it so its local Z
      // lies across the road: local +X ends up along the road direction, the
      // same convention headingAt uses for a model in motion.
      const on = nearestOnRoute(route(this.map), wire.x, wire.y);
      obj.position.copy(tileToWorld(on.point.x, on.point.y, this.map));
      obj.rotation.y = Math.atan2(-on.dir.y, on.dir.x);
      this.scene.add(obj);
      this.wires.set(wire.id, obj);
    }
  }

  private syncWalls(): void {
    const current = this.game.buildings.walls;
    const { removed } = diffIds(
      this.walls.keys(),
      current.map((w) => w.id),
    );
    for (const id of removed) {
      const entry = this.walls.get(id);
      if (entry) this.scene.remove(entry.object);
      this.walls.delete(id);
    }
    for (const wall of current) {
      let entry = this.walls.get(wall.id);
      if (!entry) {
        const object = this.models.wall();
        object.scale.set(1, WALL_SCALE.y, WALL_SCALE.z);
        // Match the shadow flags loaded models get from the loader, so the
        // placeholder fallback casts and receives shadows too.
        object.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        this.scene.add(object);
        entry = { object, destroyed: false };
        this.walls.set(wall.id, entry);
      }
      if (entry.destroyed !== wall.destroyed) {
        entry.destroyed = wall.destroyed;
        if (wall.destroyed) this.applyWallRubble(entry);
        else this.restoreWallLook(entry);
      }
      const t = wallTransform(wall);
      const w = tileToWorld(t.tileX, t.tileY, this.map);
      entry.object.position.set(w.x, w.y - WALL_SINK, w.z);
      entry.object.rotation.y = t.rotationY;
    }
  }

  /** Flatten and darken a destroyed wall into rubble; runs only on the change. */
  private applyWallRubble(entry: { object: THREE.Object3D }): void {
    entry.object.traverse((child) => {
      const m = child as THREE.Mesh;
      if (!(m as THREE.Mesh).isMesh) return;
      if (!m.userData.originalMaterial) m.userData.originalMaterial = m.material;
      m.material = this.burntMaterial(m.userData.originalMaterial as THREE.Material);
    });
    entry.object.scale.set(1, WALL_RUBBLE_SCALE.y, WALL_RUBBLE_SCALE.z);
  }

  /** Put a repaired wall's original materials and full size back. */
  private restoreWallLook(entry: { object: THREE.Object3D }): void {
    entry.object.traverse((child) => {
      const m = child as THREE.Mesh;
      if (!(m as THREE.Mesh).isMesh) return;
      const original = m.userData.originalMaterial as THREE.Material | undefined;
      if (original) m.material = original;
    });
    entry.object.scale.set(1, WALL_SCALE.y, WALL_SCALE.z);
  }
}