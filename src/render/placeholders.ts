import * as THREE from 'three';
import type { EnemyKind, TowerKind } from '../logic/types';

/**
 * Cheap placeholder models built from shared unit geometries.
 * Everything faces +X and stands on y = 0. Real models come from Blender later.
 */

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 12);

function mat(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0.05 });
}

// Shared materials (created once, reused by every placeholder).
const M = {
  germanGrey: mat(0x4b5052),
  dunkelgelb: mat(0xb59a5b),
  infantry: mat(0x5d6152),
  track: mat(0x3a3a3a),
  barrel: mat(0x333333),
  olive: mat(0x4b5320),
  oliveDark: mat(0x39401a),
  sandbag: mat(0x8a7a5a),
  gold: mat(0xd4af37),
  post: mat(0x3a3226),
  wire: mat(0x9a9a9a),
  wall: mat(0x77736b),
};

function box(
  material: THREE.Material,
  sx: number,
  sy: number,
  sz: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(UNIT_BOX, material);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

function cyl(
  material: THREE.Material,
  radius: number,
  height: number,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(UNIT_CYL, material);
  m.scale.set(radius, height, radius);
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

/** A cylinder barrel pointing along +X. `up` tilts the tip upward (radians). */
function barrelMesh(
  radius: number,
  length: number,
  x: number,
  y: number,
  z: number,
  up = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(UNIT_CYL, M.barrel);
  m.scale.set(radius, length, radius);
  m.rotation.z = -Math.PI / 2 + up;
  m.position.set(x, y, z);
  m.castShadow = true;
  m.name = 'barrel';
  return m;
}

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------

interface TankParams {
  hull: number;
  color: THREE.Material;
  protrude: number;
  barrelLen: number;
  barrelR: number;
}

const TANKS: Record<string, TankParams> = {
  lightTank: { hull: 1.0, color: M.germanGrey, protrude: 0.5, barrelLen: 0.9, barrelR: 0.06 },
  mediumTank: { hull: 1.3, color: M.germanGrey, protrude: 0.4, barrelLen: 1.0, barrelR: 0.065 },
  tiger: { hull: 1.5, color: M.dunkelgelb, protrude: 0.3, barrelLen: 1.1, barrelR: 0.07 },
  kingTiger: { hull: 1.7, color: M.dunkelgelb, protrude: 0.15, barrelLen: 1.2, barrelR: 0.08 },
  maus: { hull: 1.9, color: M.dunkelgelb, protrude: 0.04, barrelLen: 1.3, barrelR: 0.09 },
};

function createTank(kind: EnemyKind, p: TankParams): THREE.Group {
  const g = new THREE.Group();
  g.name = kind;

  // Hull, centered on the tile so the bounding box stays within the tile.
  g.add(box(p.color, p.hull, 0.4, 0.8, 0, 0.2, 0));
  // Tracks on both sides.
  g.add(box(M.track, p.hull, 0.3, 0.25, 0, 0.15, -0.5));
  g.add(box(M.track, p.hull, 0.3, 0.25, 0, 0.15, 0.5));

  // Turret (the rotating part) with its barrel.
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.set(0, 0.4, 0);
  const turretBody = box(p.color, 0.42, 0.24, 0.42, 0, 0.12, 0);
  turretBody.name = 'turretBody';
  turret.add(turretBody);
  // Barrel tip sits `protrude` past the hull front; the rest lies over the hull.
  const centerX = p.hull / 2 + p.protrude - p.barrelLen / 2;
  turret.add(barrelMesh(p.barrelR, p.barrelLen, centerX, 0.2, 0));
  g.add(turret);

  return g;
}

function createEnemy(kind: EnemyKind): THREE.Group {
  switch (kind) {
    case 'infantry': {
      const g = new THREE.Group();
      g.name = kind;
      // Three small figures, side by side across the path.
      g.add(box(M.infantry, 0.25, 0.8, 0.2, 0, 0.4, -0.3));
      g.add(box(M.infantry, 0.25, 0.8, 0.2, 0, 0.4, 0));
      g.add(box(M.infantry, 0.25, 0.8, 0.2, 0, 0.4, 0.3));
      return g;
    }
    case 'motorcycle': {
      const g = new THREE.Group();
      g.name = kind;
      g.add(box(M.germanGrey, 0.9, 0.3, 0.3, 0, 0.15, 0));
      return g;
    }
    case 'halftrack': {
      const g = new THREE.Group();
      g.name = kind;
      g.add(box(M.germanGrey, 1.3, 0.5, 0.7, 0, 0.25, 0));
      return g;
    }
    case 'artillery': {
      const g = new THREE.Group();
      g.name = kind;
      g.add(box(M.dunkelgelb, 0.6, 0.4, 0.5, 0, 0.2, 0));
      const turret = new THREE.Group();
      turret.name = 'turret';
      turret.position.set(0, 0.4, 0);
      // Long thin barrel reaching forward over the ground.
      turret.add(barrelMesh(0.05, 1.0, 0.5, 0.05, 0));
      g.add(turret);
      return g;
    }
    default: {
      const p = TANKS[kind];
      if (!p) throw new Error(`Unknown enemy kind: ${kind}`);
      return createTank(kind, p);
    }
  }
}

/** Placeholder model for an enemy of `kind`. */
export function createEnemyPlaceholder(kind: EnemyKind): THREE.Group {
  return createEnemy(kind);
}

// ---------------------------------------------------------------------------
// Towers
// ---------------------------------------------------------------------------

interface TowerParams {
  barrelR: number;
  barrelLen: number;
  up: number;
}

const TOWERS: Record<TowerKind, TowerParams> = {
  mg: { barrelR: 0.04, barrelLen: 0.5, up: 0 },
  mortar: { barrelR: 0.1, barrelLen: 0.4, up: 0.7 },
  atGun: { barrelR: 0.06, barrelLen: 0.9, up: 0 },
  howitzer: { barrelR: 0.09, barrelLen: 1.1, up: 0 },
  rocket: { barrelR: 0.11, barrelLen: 1.3, up: 0.15 },
  // Thin rifle barrel until the real infantry squad model arrives.
  squad: { barrelR: 0.03, barrelLen: 0.4, up: 0 },
};

/** Placeholder model for a tower of `kind` at `level` (0-based). */
export function createTowerPlaceholder(kind: TowerKind, level: number): THREE.Group {
  const g = new THREE.Group();
  g.name = kind;

  // Olive base (the emplacement).
  g.add(cyl(M.olive, 0.5, 0.3, 0, 0.15, 0));
  // Sandbag ring around the top edge.
  const ring = new THREE.Mesh(UNIT_CYL, M.sandbag);
  ring.scale.set(0.56, 0.12, 0.56);
  ring.position.set(0, 0.32, 0);
  ring.castShadow = true;
  g.add(ring);

  // Turret (rotating part) with the kind-specific barrel.
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.position.set(0, 0.36, 0);
  const mount = box(M.oliveDark, 0.34, 0.2, 0.34, 0, 0.1, 0);
  mount.name = 'mount';
  turret.add(mount);
  const p = TOWERS[kind];
  turret.add(barrelMesh(p.barrelR, p.barrelLen, p.barrelLen / 2 - 0.05, 0.16, 0, p.up));
  g.add(turret);

  // One gold rank marker per level above level 0, along the front edge.
  for (let i = 0; i < level; i++) {
    const z = (i - (level - 1) / 2) * 0.2;
    g.add(box(M.gold, 0.12, 0.12, 0.12, 0.42, 0.36, z));
  }

  return g;
}

// ---------------------------------------------------------------------------
// Sandbag wall
// ---------------------------------------------------------------------------

/**
 * Sandbag wall placeholder: one gray box, 2 world units long along X (exactly
 * one tile edge), 0.35 deep and 0.55 tall, standing on y = 0. The world
 * rotates it 90 degrees for walls on west-facing edges.
 */
export function createWallPlaceholder(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'wall_sandbag';
  g.add(box(M.wall, 2.0, 0.55, 0.35, 0, 0.275, 0));
  return g;
}

// ---------------------------------------------------------------------------
// Barbed wire
// ---------------------------------------------------------------------------

/**
 * Barbed wire obstacle. Spans across the path along Z by default; the world
 * rotates it 90 degrees when the path runs vertically at that tile.
 */
export function createWirePlaceholder(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'wire';
  // Two dark posts.
  g.add(cyl(M.post, 0.05, 0.6, 0, 0.3, -0.8));
  g.add(cyl(M.post, 0.05, 0.6, 0, 0.3, 0.8));
  // Three thin grey strands between them.
  for (const y of [0.2, 0.35, 0.5]) {
    const strand = new THREE.Mesh(UNIT_CYL, M.wire);
    strand.scale.set(0.02, 1.6, 0.02);
    strand.rotation.x = Math.PI / 2;
    strand.position.set(0, y, 0);
    strand.castShadow = true;
    g.add(strand);
  }
  return g;
}