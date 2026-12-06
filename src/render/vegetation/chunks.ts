import * as THREE from 'three';

/**
 * Groups instance matrices into chunk-sized InstancedMeshes so the GPU can
 * frustum cull each chunk on its own. A single InstancedMesh covering the
 * whole map is never culled (its bounding volume spans everything), which
 * draws every triangle every frame; one mesh per chunk with a computed
 * bounding sphere lets three.js skip whole chunks outside the view.
 */

/** Chunk key of a matrix translation, matching three.js grid conventions. */
function chunkKey(x: number, z: number, chunkSize: number): string {
  return `${Math.floor(x / chunkSize)}:${Math.floor(z / chunkSize)}`;
}

/**
 * Splits `matrices` by the chunk of their translation (`elements[12]`,
 * `elements[14]`) into one InstancedMesh per chunk. Every chunk mesh gets a
 * computed bounding sphere (from its instances) and stays frustum culled.
 * The returned group is named `name`; each child is named `${name}-${key}`.
 */
export function chunkInstances(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
  chunkSize: number,
  name: string,
): THREE.Group {
  const chunks = new Map<string, THREE.Matrix4[]>();
  for (const matrix of matrices) {
    const key = chunkKey(matrix.elements[12], matrix.elements[14], chunkSize);
    const list = chunks.get(key);
    if (list) {
      list.push(matrix);
    } else {
      chunks.set(key, [matrix]);
    }
  }

  const group = new THREE.Group();
  group.name = name;
  for (const [key, list] of chunks) {
    const mesh = new THREE.InstancedMesh(geometry, material, list.length);
    for (let i = 0; i < list.length; i++) {
      mesh.setMatrixAt(i, list[i]);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.frustumCulled = true;
    mesh.name = `${name}-${key}`;
    group.add(mesh);
  }
  return group;
}