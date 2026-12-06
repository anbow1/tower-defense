import * as THREE from 'three';
import type { Terrain } from '../terrain';
import { chunkInstances } from './chunks';

/**
 * Shared wind uniform. Every vegetation material references this same
 * object, so advancing `uTime` once sways all clumps together.
 */
export const windUniforms = { uTime: { value: 0 } };

/** Small deterministic LCG (Numerical Recipes constants). Returns [0, 1). */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const BLADE_COUNT = 7;
const BASE_WIDTH = 0.05;
const MID_WIDTH = 0.035;
const MAX_LEAN = 0.12;
const BASE_RADIUS = 0.15;

/** Per-row vertex colors of a blade, linear RGB. */
const COLOR_BASE = [0.05, 0.09, 0.02];
const COLOR_MID = [0.13, 0.22, 0.05];
const COLOR_TIP = [0.28, 0.36, 0.1];

/**
 * One grass clump built by hand: 7 blades, each a thin tapered quad split
 * into 2 segments (base quad + tip triangle = 3 triangles, 9 vertices).
 * Non-indexed BufferGeometry with soft up-pointing normals, per-vertex
 * color, and an `aBend` attribute (0 at the root, 1 at the tip) that the
 * wind shader uses. Deterministic: seeded LCG, seed 7.
 */
export function createGrassClumpGeometry(): THREE.BufferGeometry {
  const rand = makeRandom(7);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const bends: number[] = [];

  const pushVertex = (
    x: number,
    y: number,
    z: number,
    color: readonly number[],
    bend: number,
  ): void => {
    positions.push(x, y, z);
    normals.push(0, 1, 0);
    colors.push(color[0], color[1], color[2]);
    bends.push(bend);
  };

  for (let blade = 0; blade < BLADE_COUNT; blade++) {
    const height = 0.25 + rand() * 0.25;
    const yaw = rand() * Math.PI * 2;
    const leanAngle = rand() * Math.PI * 2;
    const leanMag = rand() * MAX_LEAN;
    const leanX = Math.cos(leanAngle) * leanMag;
    const leanZ = Math.sin(leanAngle) * leanMag;

    // Base offset, uniform within a disc of radius BASE_RADIUS.
    const offsetAngle = rand() * Math.PI * 2;
    const offsetMag = Math.sqrt(rand()) * BASE_RADIUS;
    const baseX = Math.cos(offsetAngle) * offsetMag;
    const baseZ = Math.sin(offsetAngle) * offsetMag;

    // Width direction of the blade face.
    const widthX = Math.cos(yaw);
    const widthZ = Math.sin(yaw);

    // Rows: base (y=0), middle (half height, half the lean), tip (full lean).
    const rows = [
      {
        cx: baseX,
        y: 0,
        cz: baseZ,
        halfWidth: BASE_WIDTH / 2,
        color: COLOR_BASE,
        bend: 0,
      },
      {
        cx: baseX + leanX * 0.5,
        y: height * 0.5,
        cz: baseZ + leanZ * 0.5,
        halfWidth: MID_WIDTH / 2,
        color: COLOR_MID,
        bend: 0.5,
      },
      {
        cx: baseX + leanX,
        y: height,
        cz: baseZ + leanZ,
        halfWidth: 0,
        color: COLOR_TIP,
        bend: 1,
      },
    ];

    const [base, mid, tip] = rows;
    const b0x = base.cx - widthX * base.halfWidth;
    const b0z = base.cz - widthZ * base.halfWidth;
    const b1x = base.cx + widthX * base.halfWidth;
    const b1z = base.cz + widthZ * base.halfWidth;
    const m0x = mid.cx - widthX * mid.halfWidth;
    const m0z = mid.cz - widthZ * mid.halfWidth;
    const m1x = mid.cx + widthX * mid.halfWidth;
    const m1z = mid.cz + widthZ * mid.halfWidth;

    // Base quad as two triangles.
    pushVertex(b0x, base.y, b0z, base.color, base.bend);
    pushVertex(b1x, base.y, b1z, base.color, base.bend);
    pushVertex(m0x, mid.y, m0z, mid.color, mid.bend);
    pushVertex(b1x, base.y, b1z, base.color, base.bend);
    pushVertex(m1x, mid.y, m1z, mid.color, mid.bend);
    pushVertex(m0x, mid.y, m0z, mid.color, mid.bend);
    // Tip triangle.
    pushVertex(m0x, mid.y, m0z, mid.color, mid.bend);
    pushVertex(m1x, mid.y, m1z, mid.color, mid.bend);
    pushVertex(tip.cx, tip.y, tip.cz, tip.color, tip.bend);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('aBend', new THREE.Float32BufferAttribute(bends, 1));
  return geometry;
}

/**
 * Lambert material with vertex colors, double sided, plus a wind sway
 * injected into the vertex shader. The sway grows with aBend squared and
 * is phased per instance from its world position, so neighbouring clumps
 * never sway in lockstep.
 */
export function createGrassMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
attribute float aBend;`,
      )
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed = vec3( position );
#ifdef USE_INSTANCING
	float worldPhase = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.27;
#else
	float worldPhase = 0.0;
#endif
transformed.x += aBend * aBend * 0.06 * sin(uTime * 1.8 + worldPhase);
transformed.z += aBend * aBend * 0.04 * cos(uTime * 1.8 + worldPhase);`,
      );
  };

  return material;
}

export interface GrassOptions {
  /** Number of clumps to place. Default 24000. */
  count?: number;
  /** Extra area (world units) around the play area on every side. Default 22. */
  margin?: number;
  /** Seed for the placement RNG. Default 99. */
  seed?: number;
}

/**
 * Deterministic clump placement: random points in the extended play area,
 * skipping the dirt road, steep slopes and the lake (water radius + 0.5),
 * with sparser clumps on the damp shore ring. Each accepted point becomes a
 * translation * yaw * uniform-scale matrix, sunk 0.02 into the ground.
 */
export function scatterGrass(
  terrain: Terrain,
  opts: GrassOptions = {},
): THREE.Matrix4[] {
  const count = opts.count ?? 24000;
  const margin = opts.margin ?? 22;
  const rand = makeRandom(opts.seed ?? 99);

  const minX = -terrain.halfW - margin;
  const maxX = terrain.halfW + margin;
  const minZ = -terrain.halfH - margin;
  const maxZ = terrain.halfH + margin;

  const matrices: THREE.Matrix4[] = [];
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const maxAttempts = count * 3;

  for (
    let attempt = 0;
    attempt < maxAttempts && matrices.length < count;
    attempt++
  ) {
    const x = minX + rand() * (maxX - minX);
    const z = minZ + rand() * (maxZ - minZ);
    if (terrain.distanceToRoad(x, z) < 2.65) continue;
    // No grass in the water (or the wet rim right at it)...
    if (terrain.isInLake(x, z, 0.5)) continue;
    // ...and sparser grass on the damp shore ring.
    const damp = terrain.lakeDamp(x, z);
    if (damp > 0 && rand() < damp * 0.95) continue;
    if (terrain.normalAt(x, z)[1] < 0.8) continue;

    position.set(x, terrain.heightAt(x, z) - 0.02, z);
    quaternion.setFromAxisAngle(up, rand() * Math.PI * 2);
    const s = 0.9 + rand() * 0.7;
    scale.set(s, s, s);
    matrices.push(new THREE.Matrix4().compose(position, quaternion, scale));
  }
  return matrices;
}

/**
 * Chunked grass field for the terrain, ready to add to a scene. One
 * InstancedMesh per 12-unit chunk so off-screen chunks are frustum culled;
 * every chunk shares the wind-swayed material and the same shadow flags.
 */
export function createGrass(
  terrain: Terrain,
  opts: GrassOptions = {},
): THREE.Group {
  const geometry = createGrassClumpGeometry();
  const material = createGrassMaterial();
  const matrices = scatterGrass(terrain, opts);

  const group = chunkInstances(geometry, material, matrices, 12, 'grass');
  for (const child of group.children) {
    child.castShadow = false;
    child.receiveShadow = true;
  }
  return group;
}