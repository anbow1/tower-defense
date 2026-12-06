import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { EnemyKind, TowerKind } from '../logic/types';
import {
  createEnemyPlaceholder,
  createTowerPlaceholder,
  createWirePlaceholder,
  createWallPlaceholder,
} from './placeholders';

/** Every enemy kind that has a real model. */
export const ENEMY_KINDS: EnemyKind[] = [
  'infantry',
  'motorcycle',
  'halftrack',
  'artillery',
  'lightTank',
  'mediumTank',
  'tiger',
  'kingTiger',
  'maus',
];

// Tower kinds that have model files.
const TOWER_KINDS: TowerKind[] = ['mg', 'mortar', 'atGun', 'howitzer', 'rocket', 'squad'];

/** Scenery model keys: war-damaged buildings placed around the battlefield. */
export const DECOR_KEYS = [
  'decor_church',
  'decor_frenchHouse',
  'decor_townHouse',
  'decor_forestRuin',
  'decor_wreck',
  'decor_v2Base',
];

/**
 * Wall model keys: sandbag walls placed along tile edges (1 tile = 2 world
 * units, so `wall_sandbag` is exactly one tile edge long). Loaded like the
 * scenery keys, but not part of any placement layout yet.
 */
export const WALL_KEYS = ['wall_sandbag'];

/**
 * Prop model keys: small hand-held objects attached to enemies at runtime.
 * Loaded like the wall keys, but never placed on their own.
 */
export const PROP_KEYS = ['rifle'];

/** Length of the rifle in the infantry model's own units (that model is 0.34 tall). */
export const RIFLE_LENGTH = 0.22;

/** Bone of the infantry rig the rifle is parented to. */
export const RIFLE_HAND_BONE = 'mixamorigRightHand';

/** Rifle position, bone-local, after `RIFLE_ROTATION`. */
export const RIFLE_OFFSET: [number, number, number] = [0, 0, 0];

/** Rifle euler rotation, bone-local; the rifle points forward out of the hand. */
export const RIFLE_ROTATION: [number, number, number] = [0, 0, -Math.PI / 2];

/**
 * Rider seats on the motorcycle, in the motorcycle's own units (0.46 long
 * along X, ground at y=0): the driver on the seat, the passenger in the
 * sidecar. `yaw` turns the rider around its own Y.
 */
export const RIDER_SEATS: Array<{ x: number; y: number; z: number; yaw: number }> = [
  { x: -0.03, y: 0.06, z: -0.07, yaw: 0 },
  { x: 0.02, y: 0.05, z: 0.12, yaw: 0 },
];

/**
 * Sitting pose for a motorcycle rider, euler radians multiplied onto each
 * bone's bind rotation (`bone.quaternion.multiply(q)`): legs bent onto the
 * footpegs, arms out to the handlebars.
 */
export const RIDER_POSE: Record<string, [number, number, number]> = {
  mixamorigLeftUpLeg: [-1.4, 0, 0],
  mixamorigRightUpLeg: [-1.4, 0, 0],
  mixamorigLeftLeg: [1.5, 0, 0],
  mixamorigRightLeg: [1.5, 0, 0],
  mixamorigLeftArm: [0, 0, -0.6],
  mixamorigRightArm: [0, 0, 0.6],
};

/** Highest tower level that has a model file. */
const MAX_TOWER_LEVEL = 2;

/** File key of the tower model for `kind` at `level`; level is clamped to 0..2. */
export function towerModelKey(kind: TowerKind, level: number): string {
  const clamped = Math.max(0, Math.min(MAX_TOWER_LEVEL, level));
  return `${kind}_${clamped}`;
}

/** Every model file key: 9 enemies + 6 tower kinds x 3 levels + wire = 28. */
export function allModelKeys(): string[] {
  const keys: string[] = [...ENEMY_KINDS];
  for (const kind of TOWER_KINDS) {
    for (let level = 0; level <= MAX_TOWER_LEVEL; level++) {
      keys.push(towerModelKey(kind, level));
    }
  }
  keys.push('wire');
  return keys;
}

/**
 * Holds the loaded model templates and hands out copies of them. When a key
 * has no template (load failed or not loaded yet) the cheap placeholder from
 * `placeholders.ts` is used instead, so the game always renders something.
 */
/** True when `root` or any of its descendants is a skinned mesh. */
function containsSkinnedMesh(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) found = true;
  });
  return found;
}

export class ModelLibrary {
  private readonly templates: Map<string, THREE.Object3D>;
  private readonly animations: Map<string, THREE.AnimationClip[]>;

  constructor(
    templates: Map<string, THREE.Object3D> = new Map(),
    animations: Map<string, THREE.AnimationClip[]> = new Map(),
  ) {
    this.templates = templates;
    this.animations = animations;
  }

  /** True when a real model template is loaded for `key`. */
  has(key: string): boolean {
    return this.templates.has(key);
  }

  /** Animation clips stored with the template for `key`; empty when none. */
  clips(key: string): THREE.AnimationClip[] {
    return this.animations.get(key) ?? [];
  }

  /** Clone of the template for `key`, or `fallback()` when there is none. */
  private instantiate(key: string, fallback: () => THREE.Object3D): THREE.Object3D {
    const template = this.templates.get(key);
    if (!template) return fallback();
    // clone(true) shares geometry and materials with the template on purpose:
    // one copy of each GPU resource, many objects. Skinned meshes need
    // SkeletonUtils.clone, which rebuilds the skeleton so every instance
    // animates independently (a plain Object3D.clone breaks skinning).
    const clone = containsSkinnedMesh(template)
      ? cloneSkinned(template)
      : template.clone(true);
    clone.name = key;
    return clone;
  }

  /** A copy of the enemy model for `kind`, or its placeholder. */
  enemy(kind: EnemyKind): THREE.Object3D {
    const object = this.instantiate(kind, () => createEnemyPlaceholder(kind));
    if (kind === 'infantry') {
      const hand = object.getObjectByName(RIFLE_HAND_BONE);
      if (hand) this.attachRifle(object, hand);
    } else if (kind === 'motorcycle') {
      this.attachRiders(object);
    }
    return object;
  }

  /**
   * Parent a copy of the `rifle` prop to `bone` and scale it so its world
   * length is `RIFLE_LENGTH` times the model's root world scale. The rifle
   * file is 1.0 long along X, so the local scale is just the target length
   * divided by the bone's world scale. Does nothing when the rifle prop or
   * the hand bone is missing.
   */
  private attachRifle(model: THREE.Object3D, bone: THREE.Object3D): void {
    const template = this.templates.get('rifle');
    if (!template) return;
    const rifle = template.clone(true);
    rifle.name = 'rifle';
    rifle.position.set(...RIFLE_OFFSET);
    rifle.rotation.set(...RIFLE_ROTATION);
    bone.add(rifle);
    // World matrices first: the bone's world scale carries the model's root
    // scale, which the rifle has to cancel out to end up RIFLE_LENGTH long.
    model.updateMatrixWorld(true);
    const boneWorldScale = bone.getWorldScale(new THREE.Vector3());
    rifle.scale.setScalar(RIFLE_LENGTH / boneWorldScale.x);
  }

  /**
   * Put a posed infantry clone on every seat of a motorcycle: the driver on
   * the seat, the passenger in the sidecar. Riders keep the rifle of the
   * infantry they are cloned from and have no animation of their own.
   */
  private attachRiders(motorcycle: THREE.Object3D): void {
    const template = this.templates.get('infantry');
    if (!template) return;
    RIDER_SEATS.forEach((seat, i) => {
      // SkeletonUtils.clone rebuilds the skeleton so each rider is a separate
      // instance; it also works on a plain hierarchy with no skin.
      const rider = cloneSkinned(template);
      for (const [boneName, euler] of Object.entries(RIDER_POSE)) {
        const bone = rider.getObjectByName(boneName);
        if (!bone) continue;
        bone.quaternion.multiply(
          new THREE.Quaternion().setFromEuler(new THREE.Euler(...euler)),
        );
      }
      const hand = rider.getObjectByName(RIFLE_HAND_BONE);
      if (hand) this.attachRifle(rider, hand);
      rider.name = `rider_${i}`;
      rider.position.set(seat.x, seat.y, seat.z);
      rider.rotation.y = seat.yaw;
      motorcycle.add(rider);
    });
  }

  /** A copy of the tower model for `kind` at `level`, or its placeholder. */
  tower(kind: TowerKind, level: number): THREE.Object3D {
    return this.instantiate(towerModelKey(kind, level), () => createTowerPlaceholder(kind, level));
  }

  /** A copy of the barbed wire model, or its placeholder. */
  wire(): THREE.Object3D {
    return this.instantiate('wire', createWirePlaceholder);
  }

  /** A copy of the sandbag wall model, or its placeholder. */
  wall(): THREE.Object3D {
    return this.instantiate('wall_sandbag', createWallPlaceholder);
  }

  /**
   * A copy of the scenery model for `key`, or null when it is not loaded.
   * Scenery has no placeholder: a missing building is simply not drawn.
   */
  decor(key: string): THREE.Object3D | null {
    const template = this.templates.get(key);
    if (!template) return null;
    const clone = template.clone(true);
    clone.name = key;
    return clone;
  }
}

/**
 * Loads every model file in parallel from `baseUrl` (default `/models/`,
 * served by Vite from `public/models/`). Each loaded scene gets shadow flags
 * set on all its meshes. Files that fail to load are skipped with a warning;
 * the library then falls back to placeholders for those keys, and scenery
 * keys simply have no model. `onProgress` is called after every file settles,
 * with the loaded count and the total.
 *
 * `overrides` maps model keys to explicit URLs (e.g. base64 data URLs from
 * `embeddedModels.ts`); keys present there are loaded from that URL instead
 * of `${baseUrl}${key}.glb`.
 */
export async function loadModelLibrary(
  baseUrl = '/models/',
  onProgress?: (loaded: number, total: number) => void,
  overrides?: Record<string, string>,
): Promise<ModelLibrary> {
  const keys = [...allModelKeys(), ...DECOR_KEYS, ...WALL_KEYS, ...PROP_KEYS];
  const loader = new GLTFLoader();
  const templates = new Map<string, THREE.Object3D>();
  const animations = new Map<string, THREE.AnimationClip[]>();
  let settled = 0;

  await Promise.allSettled(
    keys.map(async (key) => {
      try {
        const url = overrides?.[key] ?? `${baseUrl}${key}.glb`;
        const gltf = await loader.loadAsync(url);
        gltf.scene.traverse((object) => {
          if ((object as THREE.Mesh).isMesh) {
            object.castShadow = true;
            object.receiveShadow = true;
          }
        });
        templates.set(key, gltf.scene);
        if (gltf.animations.length > 0) animations.set(key, gltf.animations);
      } catch (error) {
        console.warn(`[models] could not load ${key}.glb; using the placeholder instead`, error);
      } finally {
        settled += 1;
        onProgress?.(settled, keys.length);
      }
    }),
  );

  return new ModelLibrary(templates, animations);
}