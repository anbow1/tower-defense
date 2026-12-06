import * as THREE from 'three';
import type { Game } from '../logic/game';
import { enemyPosition } from '../logic/enemy';
import { pathTiles } from '../logic/map';
import type { GameMap, Vec2 } from '../logic/map';
import { TILE, headingAt, tileToWorld } from './coords';
import { Terrain, setActiveTerrain } from './terrain';
import { ModelLibrary } from './models';
import { diffIds } from './sync';
import type { EnemyKind } from '../logic/types';

// Shared geometries and materials, created once for the whole game.
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 10);
const CONE = new THREE.ConeGeometry(1, 1, 8);

// Enemy health bars: a dark background plane and a coloured foreground plane
// whose origin sits on the left edge, so scaling x drains it to the right.
const BAR_WIDTH = 0.8;
const BAR_HEIGHT = 0.12;
const BAR_BG_GEO = new THREE.PlaneGeometry(1, 1);
const BAR_FG_GEO = new THREE.PlaneGeometry(1, 1);
BAR_FG_GEO.translate(0.5, 0, 0);
const BAR_BG_MAT = new THREE.MeshBasicMaterial({ color: 0x1a1a1a });
const BAR_GREEN = new THREE.MeshBasicMaterial({ color: 0x3fc93f });
const BAR_YELLOW = new THREE.MeshBasicMaterial({ color: 0xd9c531 });
const BAR_RED = new THREE.MeshBasicMaterial({ color: 0xd93a2b });

const MAT = {
  ground: new THREE.MeshStandardMaterial({ color: 0x4f6b32, roughness: 1 }),
  path: new THREE.MeshStandardMaterial({ color: 0x6b5434, roughness: 1 }),
  trunk: new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 1 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x2f5d2f, roughness: 1 }),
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

/** Deterministic little LCG so the tree layout is the same every run. */
function makeRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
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
  level: number;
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
  private readonly pathSet: Set<string>;
  private readonly terrain: Terrain;

  private readonly enemies = new Map<number, THREE.Object3D>();
  private readonly towers = new Map<number, TowerEntry>();
  private readonly wires = new Map<number, THREE.Object3D>();
  private readonly healthBars = new Map<number, HealthBar>();
  private readonly models: ModelLibrary;

  constructor(scene: THREE.Scene, game: Game, models: ModelLibrary = new ModelLibrary()) {
    this.scene = scene;
    this.game = game;
    this.models = models;
    this.map = game.map;
    this.pathSet = pathTiles(this.map);
    this.terrain = new Terrain(this.map);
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
    this.buildSpawnMarker();
    this.buildBaseMarker();
    this.buildTrees();
  }

  /**
   * One displaced plane covering the map plus a margin: vertex heights come
   * from the terrain, vertex colours paint grass, the dirt road and rock on
   * steep slopes.
   */
  private buildTerrainMesh(): THREE.Mesh {
    const size = Math.max(this.map.width, this.map.height) * TILE + 140;
    const segs = 280;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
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
      mixColor(c, [0.22, 0.16, 0.09], 1 - smoothstep(0.7, 1.4, d));

      colors[i * 3] = c[0];
      colors[i * 3 + 1] = c[1];
      colors[i * 3 + 2] = c[2];
    }

    geo.computeVertexNormals();
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
    });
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

  private buildTrees(): void {
    const rand = makeRandom(0x5eed1234);

    // Candidate tiles: at least one tile away from any path tile.
    const candidates: Array<[number, number]> = [];
    for (let x = 0; x < this.map.width; x++) {
      for (let y = 0; y < this.map.height; y++) {
        let nearPath = false;
        for (let dx = -1; dx <= 1 && !nearPath; dx++) {
          for (let dy = -1; dy <= 1 && !nearPath; dy++) {
            if (this.pathSet.has(`${x + dx},${y + dy}`)) nearPath = true;
          }
        }
        if (!nearPath) candidates.push([x, y]);
      }
    }
    // Fisher-Yates shuffle, then take up to 40.
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }

    for (const [x, y] of candidates.slice(0, 40)) {
      const c = this.tileCenter(x, y);
      const tree = new THREE.Group();
      tree.add(mesh(UNIT_CYL, MAT.trunk, 0.13, 0.5, 0.13, 0, 0.25, 0));
      tree.add(mesh(CONE, MAT.leaf, 0.55, 1.3, 0.55, 0, 1.1, 0));
      tree.position.set(
        c.x + (rand() - 0.5) * 0.6,
        this.terrain.heightAt(c.x, c.z),
        c.z + (rand() - 0.5) * 0.6,
      );
      tree.rotation.y = rand() * Math.PI * 2;
      tree.scale.setScalar(0.8 + rand() * 0.5);
      this.scene.add(tree);
    }
  }

  // -------------------------------------------------------------------------
  // Live entities
  // -------------------------------------------------------------------------

  /** Call once per frame after `game.update` to mirror the game state. */
  sync(): void {
    this.syncEnemies();
    this.syncTowers();
    this.syncWires();
  }

  private syncEnemies(): void {
    const current = this.game.enemies;
    const { added, removed } = diffIds(
      this.enemies.keys(),
      current.map((e) => e.id),
    );
    for (const id of removed) {
      const obj = this.enemies.get(id);
      if (obj) this.scene.remove(obj);
      this.enemies.delete(id);
      const bar = this.healthBars.get(id);
      if (bar) this.scene.remove(bar.group);
      this.healthBars.delete(id);
    }
    for (const id of added) {
      const enemy = current.find((e) => e.id === id);
      if (!enemy) continue;
      const obj = this.models.enemy(enemy.kind);
      this.scene.add(obj);
      this.enemies.set(id, obj);
      this.healthBars.set(id, this.createHealthBar(enemy.kind));
    }
    for (const enemy of current) {
      const obj = this.enemies.get(enemy.id);
      if (!obj) continue;
      const pos = enemyPosition(enemy, this.map);
      const w = tileToWorld(pos.x, pos.y, this.map);
      obj.position.copy(w);
      obj.rotation.y = headingAt(this.map, enemy.distance);
      this.updateHealthBar(enemy, w);
    }
  }

  /** Build the two-plane billboard bar for one enemy and attach it to the scene. */
  private createHealthBar(kind: EnemyKind): HealthBar {
    const group = new THREE.Group();
    const bg = new THREE.Mesh(BAR_BG_GEO, BAR_BG_MAT);
    bg.scale.set(BAR_WIDTH, BAR_HEIGHT, 1);
    group.add(bg);
    const fg = new THREE.Mesh(BAR_FG_GEO, BAR_GREEN);
    fg.position.x = -BAR_WIDTH / 2;
    fg.scale.set(BAR_WIDTH, BAR_HEIGHT, 1);
    group.add(fg);
    this.scene.add(group);
    return { group, fg, height: kind === 'infantry' ? 1.1 : 1.4 };
  }

  /** Position the bar over the enemy, drain it by hp and recolour it. */
  private updateHealthBar(enemy: { id: number; hp: number; maxHp: number }, world: THREE.Vector3): void {
    const bar = this.healthBars.get(enemy.id);
    if (!bar) return;
    bar.group.position.set(world.x, world.y + bar.height, world.z);
    const fraction = enemy.maxHp > 0 ? Math.max(0, Math.min(1, enemy.hp / enemy.maxHp)) : 0;
    const damaged = enemy.hp < enemy.maxHp;
    bar.group.visible = damaged;
    if (!damaged) return;
    bar.fg.scale.set(BAR_WIDTH * fraction, BAR_HEIGHT, 1);
    bar.fg.material = fraction > 0.5 ? BAR_GREEN : fraction > 0.25 ? BAR_YELLOW : BAR_RED;
  }

  /** Point a tower's turret at `target` (tile coords) by rotating its 'turret' child. */
  aimTower(towerId: number, target: Vec2): void {
    const entry = this.towers.get(towerId);
    if (!entry) return;
    const turret = entry.object.getObjectByName('turret');
    if (!turret) return;
    const from = entry.object.position;
    const to = tileToWorld(target.x, target.y, this.map);
    const angle = Math.atan2(-(to.z - from.z), to.x - from.x) - entry.object.rotation.y;
    turret.rotation.y = angle;
  }

  /** Face every health bar towards the camera. Call once per frame. */
  updateBillboards(camera: THREE.Camera): void {
    for (const bar of this.healthBars.values()) {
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
    }
    for (const tower of current) {
      let entry = this.towers.get(tower.id);
      if (!entry) {
        const object = this.models.tower(tower.kind, tower.level);
        this.scene.add(object);
        entry = { object, level: tower.level };
        this.towers.set(tower.id, entry);
      } else if (entry.level !== tower.level) {
        // Level changed: swap in a model with the new rank markers.
        this.scene.remove(entry.object);
        entry.object = this.models.tower(tower.kind, tower.level);
        entry.level = tower.level;
        this.scene.add(entry.object);
      }
      const c = this.tileCenter(tower.x, tower.y);
      entry.object.position.copy(c);
    }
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
    for (const wire of current) {
      let obj = this.wires.get(wire.id);
      if (!obj) {
        obj = this.models.wire();
        this.scene.add(obj);
        this.wires.set(wire.id, obj);
      }
      const c = this.tileCenter(wire.x, wire.y);
      obj.position.copy(c);
      obj.rotation.y = this.isVerticalPath(wire.x, wire.y) ? Math.PI / 2 : 0;
    }
  }

  /** True when the path runs north-south through tile (x, y). */
  private isVerticalPath(x: number, y: number): boolean {
    return this.pathSet.has(`${x},${y - 1}`) || this.pathSet.has(`${x},${y + 1}`);
  }
}