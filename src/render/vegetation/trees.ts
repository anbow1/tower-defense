import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Terrain } from '../terrain';
import { windUniforms } from './grass';
import { chunkInstances } from './chunks';

/**
 * Procedural trees and bushes for the terrain margins: three seeded geometry
 * builders (pine, broadleaf, bush), one shared wind-swayed foliage material,
 * a deterministic scatter that keeps the play area and road valley open, and
 * an InstancedMesh group ready to add to a scene.
 */

/** Small deterministic LCG (Numerical Recipes constants). Returns [0, 1). */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Clamped smoothstep: 0 at e0, 1 at e1, smooth in between. */
function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** How far (wx, wz) is outside the play area rectangle, 0 when inside. */
function outsideAmount(wx: number, wz: number, halfW: number, halfH: number): number {
  const dx = Math.max(0, Math.abs(wx) - halfW);
  const dz = Math.max(0, Math.abs(wz) - halfH);
  return Math.hypot(dx, dz);
}

/**
 * Fills a `color` attribute with one RGB, jittered per vertex by +-`jitter`
 * (fraction, default 8%) so large surfaces do not read as flat plastic.
 */
function fillColors(
  geometry: THREE.BufferGeometry,
  rgb: readonly number[],
  rand: () => number,
  jitter = 0.08,
): void {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const j = 1 + (rand() * 2 - 1) * jitter;
    colors[i * 3] = rgb[0] * j;
    colors[i * 3 + 1] = rgb[1] * j;
    colors[i * 3 + 2] = rgb[2] * j;
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
}

/**
 * Displaces every vertex by up to `amount` in each axis (seeded random).
 * Vertices for which `skip` returns true are left alone (e.g. a cone apex).
 */
function displaceVertices(
  geometry: THREE.BufferGeometry,
  rand: () => number,
  amount: number,
  skip?: (x: number, y: number, z: number) => boolean,
): void {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (skip && skip(x, y, z)) continue;
    position.setXYZ(
      i,
      x + (rand() * 2 - 1) * amount,
      y + (rand() * 2 - 1) * amount,
      z + (rand() * 2 - 1) * amount,
    );
  }
  position.needsUpdate = true;
}

/** Merges parts into one geometry; throws if three.js rejects the merge. */
function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('trees: mergeGeometries failed');
  return merged;
}

const PINE_TRUNK_COLOR: readonly number[] = [0.18, 0.11, 0.06];
const PINE_FOLIAGE_COLOR: readonly number[] = [0.04, 0.12, 0.05];
const PINE_LAYER_RADII = [0.75, 0.62, 0.48, 0.32];
const PINE_LAYER_HEIGHTS = [0.9, 0.8, 0.7, 0.6];
const PINE_FIRST_LAYER_Y = 0.95;
const PINE_LAYER_STEP = 0.42;

/**
 * Conifer: a six-sided trunk topped by 4 stacked cone layers. Foliage
 * vertices are randomly displaced (apex excepted) and shaded flat, which
 * reads like needle clusters. Deterministic for a seed.
 */
export function createPineGeometry(seed = 1): THREE.BufferGeometry {
  const rand = makeRandom(seed);
  const parts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.06, 0.1, 1.0, 6).toNonIndexed();
  trunk.translate(0, 0.5, 0);
  fillColors(trunk, PINE_TRUNK_COLOR, rand);
  parts.push(trunk);

  for (let i = 0; i < PINE_LAYER_RADII.length; i++) {
    const centerY = PINE_FIRST_LAYER_Y + i * PINE_LAYER_STEP;
    const apexY = centerY + PINE_LAYER_HEIGHTS[i] / 2;
    // One height segment and 8 radial segments keep each layer at 16
    // triangles; the displacement below still breaks up the silhouette.
    const cone = new THREE.ConeGeometry(
      PINE_LAYER_RADII[i],
      PINE_LAYER_HEIGHTS[i],
      8,
      1,
    ).toNonIndexed();
    cone.translate(0, centerY, 0);
    displaceVertices(cone, rand, 0.07, (x, y) => y >= apexY - 1e-4);
    // Lower layers darker: the bottom layer is 15% darker, lightening upward.
    const shade = 0.85 + (0.15 * i) / (PINE_LAYER_RADII.length - 1);
    fillColors(
      cone,
      PINE_FOLIAGE_COLOR.map((c) => c * shade),
      rand,
    );
    // Flat (per-face) normals on the non-indexed mesh.
    cone.computeVertexNormals();
    parts.push(cone);
  }

  return mergeParts(parts);
}

const BROADLEAF_TRUNK_COLOR: readonly number[] = [0.22, 0.15, 0.09];
const BROADLEAF_CROWN_COLOR: readonly number[] = [0.10, 0.20, 0.05];
const BRANCH_TILT = (40 * Math.PI) / 180;
const BROADLEAF_BLOB_COUNT = 6;

/**
 * Broadleaf tree: trunk with two tilted branches and a crown of 6 displaced
 * icosahedron blobs (one on top), each blob's brightness varying +-15%.
 * Deterministic for a seed.
 */
export function createBroadleafGeometry(seed = 2): THREE.BufferGeometry {
  const rand = makeRandom(seed);
  const parts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.07, 0.12, 1.1, 6).toNonIndexed();
  trunk.translate(0, 0.55, 0);
  fillColors(trunk, BROADLEAF_TRUNK_COLOR, rand);
  parts.push(trunk);

  for (const dir of [1, -1]) {
    const branch = new THREE.CylinderGeometry(0.03, 0.05, 0.6, 5).toNonIndexed();
    branch.translate(0, 0.3, 0);
    branch.rotateZ(dir * BRANCH_TILT);
    branch.translate(0, 0.8, 0);
    fillColors(branch, BROADLEAF_TRUNK_COLOR, rand);
    parts.push(branch);
  }

  for (let i = 0; i < BROADLEAF_BLOB_COUNT; i++) {
    const radius = 0.35 + rand() * 0.2;
    // Detail 0 keeps each blob at 20 triangles (~208 per tree in total).
    const blob = new THREE.IcosahedronGeometry(radius, 0).toNonIndexed();
    if (i === 0) {
      blob.translate(0, 1.95, 0);
    } else {
      // Uniform point in a ball of radius 0.45 around the crown centre.
      const theta = rand() * Math.PI * 2;
      const cosPhi = rand() * 2 - 1;
      const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
      const r = 0.45 * Math.cbrt(rand());
      blob.translate(
        r * sinPhi * Math.cos(theta),
        1.55 + r * cosPhi,
        r * sinPhi * Math.sin(theta),
      );
    }
    displaceVertices(blob, rand, 0.12 * radius);
    const shade = 1 + (rand() * 2 - 1) * 0.15;
    fillColors(
      blob,
      BROADLEAF_CROWN_COLOR.map((c) => c * shade),
      rand,
    );
    parts.push(blob);
  }

  return mergeParts(parts);
}

const BUSH_COLOR: readonly number[] = [0.08, 0.17, 0.05];
const BUSH_BLOB_COUNT = 3;

/**
 * Bush: 3 small displaced icosahedron blobs clustered near the origin,
 * flattened slightly (y scale 0.8), brightness varying +-15% per blob.
 * Deterministic for a seed.
 */
export function createBushGeometry(seed = 3): THREE.BufferGeometry {
  const rand = makeRandom(seed);
  const parts: THREE.BufferGeometry[] = [];

  for (let i = 0; i < BUSH_BLOB_COUNT; i++) {
    const radius = 0.22 + rand() * 0.1;
    // Detail 0 keeps each blob at 20 triangles (60 per bush in total).
    const blob = new THREE.IcosahedronGeometry(radius, 0).toNonIndexed();
    const angle = rand() * Math.PI * 2;
    const r = 0.2 * Math.sqrt(rand());
    blob.translate(Math.cos(angle) * r, 0.15 + rand() * 0.1, Math.sin(angle) * r);
    displaceVertices(blob, rand, 0.15 * radius);
    blob.scale(1, 0.8, 1);
    const shade = 1 + (rand() * 2 - 1) * 0.15;
    fillColors(
      blob,
      BUSH_COLOR.map((c) => c * shade),
      rand,
    );
    parts.push(blob);
  }

  return mergeParts(parts);
}

/**
 * Shared foliage material: Lambert with vertex colors plus a gentle wind
 * sway injected into the vertex shader. Sway grows with height (trunk base
 * stays put) and is phased per instance from its world position.
 */
export function createFoliageMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3( position );
float sway = max(position.y - 0.6, 0.0) * 0.025;
#ifdef USE_INSTANCING
	float ph = instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17;
#else
	float ph = 0.0;
#endif
transformed.x += sway * sin(uTime * 1.1 + ph);
transformed.z += sway * cos(uTime * 0.9 + ph);`,
      );
  };

  return material;
}

export type TreeKind = 'pine' | 'broadleaf' | 'bush';

export interface TreePlacement {
  kind: TreeKind;
  matrix: THREE.Matrix4;
}

const UP = new THREE.Vector3(0, 1, 0);
const FOREST_MARGIN = 45;
const FOREST_TRIES = 6000;
const BUSH_TRIES = 900;
/**
 * Placements further than this outside the play area are background only and
 * are skipped entirely, so distant geometry never reaches the GPU.
 */
const MAX_OUTSIDE = 14;

/**
 * A circle no vegetation may grow in: centre (x, z) plus radius r, kept clear
 * by `margin` so a tree never leans into the building it sits next to.
 */
export interface Exclusion {
  x: number;
  z: number;
  r: number;
}

/** Margin kept around every exclusion circle. */
const EXCLUSION_MARGIN = 1;

/** True when (x, z) falls inside any exclusion circle, expanded by 1. */
function isExcluded(x: number, z: number, exclusions: Exclusion[]): boolean {
  for (const e of exclusions) {
    if (Math.hypot(x - e.x, z - e.z) < e.r + EXCLUSION_MARGIN) return true;
  }
  return false;
}

function makePlacement(
  terrain: Terrain,
  kind: TreeKind,
  x: number,
  z: number,
  s: number,
  rand: () => number,
): TreePlacement {
  const position = new THREE.Vector3(x, terrain.heightAt(x, z) - 0.05, z);
  const quaternion = new THREE.Quaternion().setFromAxisAngle(UP, rand() * Math.PI * 2);
  const scale = new THREE.Vector3(s, s * (0.9 + rand() * 0.2), s);
  return { kind, matrix: new THREE.Matrix4().compose(position, quaternion, scale) };
}

/**
 * Deterministic scatter: forest (pine/broadleaf) only outside the play area,
 * thinning toward its edge and hugging the road valley; bushes anywhere,
 * sparse inside the play area. Rejects steep slopes and road corridors, every
 * spot inside an exclusion circle (buildings and wrecks), and the lake
 * (water radius + 0.5).
 */
export function scatterTrees(
  terrain: Terrain,
  seed = 5,
  exclusions: Exclusion[] = [],
): TreePlacement[] {
  const rand = makeRandom(seed);
  const placements: TreePlacement[] = [];

  const minX = -terrain.halfW - FOREST_MARGIN;
  const maxX = terrain.halfW + FOREST_MARGIN;
  const minZ = -terrain.halfH - FOREST_MARGIN;
  const maxZ = terrain.halfH + FOREST_MARGIN;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  for (let i = 0; i < FOREST_TRIES; i++) {
    const x = minX + rand() * spanX;
    const z = minZ + rand() * spanZ;
    if (isExcluded(x, z, exclusions)) continue;
    if (terrain.isInLake(x, z, 0.5)) continue;
    const out = outsideAmount(x, z, terrain.halfW, terrain.halfH);
    if (out < 1.5) continue;
    if (out > MAX_OUTSIDE) continue;
    // Keep the road valley open: the corridor widens with distance out.
    if (terrain.distanceToRoad(x, z) < 4.2 + out * 0.7) continue;
    if (terrain.normalAt(x, z)[1] < 0.75) continue;
    // Density grows from 25% near the play area to 85% deep in the forest.
    if (rand() >= 0.25 + 0.6 * smoothstep(2, 15, out)) continue;
    const kind: TreeKind = rand() < 0.6 ? 'pine' : 'broadleaf';
    const s = 1.0 + rand() * 0.8;
    placements.push(makePlacement(terrain, kind, x, z, s, rand));
  }

  for (let i = 0; i < BUSH_TRIES; i++) {
    const x = minX + rand() * spanX;
    const z = minZ + rand() * spanZ;
    if (isExcluded(x, z, exclusions)) continue;
    if (terrain.isInLake(x, z, 0.5)) continue;
    if (terrain.distanceToRoad(x, z) < 4.06) continue;
    if (terrain.normalAt(x, z)[1] < 0.8) continue;
    // Outside the play area bushes are always fine; inside, keep them sparse.
    const out = outsideAmount(x, z, terrain.halfW, terrain.halfH);
    if (out > MAX_OUTSIDE) continue;
    if (rand() >= (out > 0 ? 1 : 0.25)) continue;
    const s = 0.7 + rand() * 0.6;
    placements.push(makePlacement(terrain, 'bush', x, z, s, rand));
  }

  return placements;
}

/**
 * Distance outside the play area (plus this margin) at which a tree may
 * still cast a shadow. Everything further out uses castShadow = false.
 */
const SHADOW_MARGIN = 4;

/**
 * Chunked vegetation group ('vegetation-trees'). Each kind is split into a
 * near group (within the play area plus SHADOW_MARGIN, shadow casters for
 * trees) and a far group (no shadows), then chunked into InstancedMeshes so
 * off-screen chunks are frustum culled. All chunks share the foliage
 * material and receive shadows.
 */
export function createTrees(
  terrain: Terrain,
  seed = 5,
  exclusions: Exclusion[] = [],
): THREE.Group {
  const placements = scatterTrees(terrain, seed, exclusions);
  const material = createFoliageMaterial();
  const geometries: Record<TreeKind, THREE.BufferGeometry> = {
    pine: createPineGeometry(),
    broadleaf: createBroadleafGeometry(),
    bush: createBushGeometry(),
  };

  const group = new THREE.Group();
  group.name = 'vegetation-trees';

  const addChunks = (
    kind: TreeKind,
    name: string,
    matrices: THREE.Matrix4[],
    castShadow: boolean,
  ): void => {
    if (matrices.length === 0) return;
    const chunks = chunkInstances(geometries[kind], material, matrices, 16, name);
    for (const child of chunks.children) {
      child.castShadow = castShadow;
      child.receiveShadow = true;
    }
    group.add(chunks);
  };

  // Bucket every placement by kind and near/far (shadow-casting or not).
  const buckets = new Map<string, THREE.Matrix4[]>();
  const put = (key: string, matrix: THREE.Matrix4): void => {
    const list = buckets.get(key);
    if (list) list.push(matrix);
    else buckets.set(key, [matrix]);
  };
  for (const placement of placements) {
    const e = placement.matrix.elements;
    const out = outsideAmount(e[12], e[14], terrain.halfW, terrain.halfH);
    const band = out <= SHADOW_MARGIN ? 'near' : 'far';
    put(`${placement.kind}:${band}`, placement.matrix);
  }

  const specs: Array<{ kind: TreeKind; base: string; castShadow: boolean }> = [
    { kind: 'pine', base: 'pines', castShadow: true },
    { kind: 'broadleaf', base: 'broadleaves', castShadow: true },
    { kind: 'bush', base: 'bushes', castShadow: false },
  ];
  for (const spec of specs) {
    const near = buckets.get(`${spec.kind}:near`) ?? [];
    const far = buckets.get(`${spec.kind}:far`) ?? [];
    // Bushes never cast shadows, so they get a single no-shadow group.
    if (spec.kind === 'bush') {
      addChunks(spec.kind, spec.base, [...near, ...far], false);
      continue;
    }
    addChunks(spec.kind, `${spec.base}-near`, near, spec.castShadow);
    addChunks(spec.kind, `${spec.base}-far`, far, false);
  }

  return group;
}