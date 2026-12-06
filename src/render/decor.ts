import * as THREE from 'three';
import type { Terrain } from './terrain';
import type { ModelLibrary } from './models';

/**
 * War-damaged buildings and wrecks placed around the battlefield as scenery.
 * Everything sits outside the play area rectangle, on the hills that rise
 * beyond it, so it frames the fight without ever blocking a tower slot.
 */

/** One scenery model: which file, where, how it is turned, and how big it is. */
export interface DecorPlacement {
  /** Model key in `DECOR_KEYS`. */
  key: string;
  /** World X of the model origin. */
  x: number;
  /** World Z of the model origin. */
  z: number;
  /** Rotation around Y, in radians. */
  rotation: number;
  /** Rough footprint radius, used to keep trees away from the building. */
  radius: number;
}

/**
 * Scenery for the default 24x16 map (play area X in [-24, 24], Z in [-16, 16]).
 * `decor_wreck` appears twice: one burnt car on the approach from the west,
 * one further out to the south.
 */
export const DECOR_LAYOUT: DecorPlacement[] = [
  { key: 'decor_frenchHouse', x: -33, z: -17, rotation: 0.3, radius: 5 },
  { key: 'decor_townHouse', x: -35, z: 0, rotation: -0.2, radius: 5.5 },
  { key: 'decor_wreck', x: -30, z: -4, rotation: 1.1, radius: 3 },
  { key: 'decor_church', x: 35, z: 21, rotation: 0.2, radius: 7 },
  { key: 'decor_forestRuin', x: 34, z: 3, rotation: -0.4, radius: 5.5 },
  { key: 'decor_wreck', x: 6, z: -21, rotation: 2.0, radius: 3 },
  // V2 launch site guarding the road's end (tile 23,13 = world 23,11),
  // turned by pi so its good side faces the battlefield.
  { key: 'decor_v2Base', x: 21, z: 18, rotation: Math.PI, radius: 4.5 },
];

/** Terrain pads matching every placement, so the ground under each is flat. */
export const DECOR_PADS = DECOR_LAYOUT.map((p) => ({ x: p.x, z: p.z, r: p.radius }));

/** How deep a building sinks into the flattened ground so it never floats. */
const SINK = 0.1;

/**
 * Ground height for a placement: the terrain is flattened under the footprint
 * (via DECOR_PADS), so the centre height is the footprint height, sunk a
 * little so the building never floats.
 */
export function decorGroundY(terrain: Terrain, p: DecorPlacement): number {
  return terrain.heightAt(p.x, p.z) - SINK;
}

/**
 * Scenery group ('decor') holding one clone per loaded layout entry. Placements
 * whose model failed to load, or that fall inside the lake, are skipped
 * silently, so the battlefield just looks emptier instead of showing a
 * placeholder. The group is added to `scene` and returned.
 */
export function buildDecor(
  scene: THREE.Scene,
  terrain: Terrain,
  models: ModelLibrary,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'decor';

  for (const p of DECOR_LAYOUT) {
    // Nothing is placed in the lake (water radius + 0.5).
    if (terrain.isInLake(p.x, p.z, 0.5)) continue;
    const object = models.decor(p.key);
    if (!object) continue;
    object.position.set(p.x, decorGroundY(terrain, p), p.z);
    object.rotation.y = p.rotation;
    object.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    group.add(object);
  }

  scene.add(group);
  return group;
}