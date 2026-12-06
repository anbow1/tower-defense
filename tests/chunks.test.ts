import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { chunkInstances } from '../src/render/vegetation/chunks';

/** A translation-only matrix: elements[12] = x, elements[14] = z. */
function matAt(x: number, z: number): THREE.Matrix4 {
  return new THREE.Matrix4().makeTranslation(x, 0, z);
}

const geometry = new THREE.BoxGeometry(1, 1, 1);
const material = new THREE.MeshBasicMaterial();

describe('chunkInstances', () => {
  it('splits instances into one mesh per chunk key', () => {
    // chunkSize 10, so keys are floor(x/10):floor(z/10).
    const matrices = [
      matAt(1, 1), //   0:0
      matAt(5, 5), //   0:0
      matAt(11, 3), //  1:0
      matAt(-2, 25), // -1:2
    ];
    const group = chunkInstances(geometry, material, matrices, 10, 'veg');
    expect(group.name).toBe('veg');
    expect(group.children).toHaveLength(3);
    const byName = new Map(group.children.map((c) => [c.name, c]));
    expect((byName.get('veg-0:0') as THREE.InstancedMesh).count).toBe(2);
    expect((byName.get('veg-1:0') as THREE.InstancedMesh).count).toBe(1);
    expect((byName.get('veg--1:2') as THREE.InstancedMesh).count).toBe(1);
  });

  it('preserves the total instance count across chunks', () => {
    const matrices = Array.from({ length: 137 }, (_, i) => matAt(i * 3, i * -7));
    const group = chunkInstances(geometry, material, matrices, 16, 'trees');
    let total = 0;
    for (const child of group.children) {
      total += (child as THREE.InstancedMesh).count;
    }
    expect(total).toBe(137);
  });

  it('sets a bounding sphere on every chunk and keeps frustum culling', () => {
    const group = chunkInstances(geometry, material, [matAt(0, 0), matAt(20, 20)], 16, 'x');
    expect(group.children).toHaveLength(2);
    for (const child of group.children) {
      const mesh = child as THREE.InstancedMesh;
      expect(mesh.boundingSphere).not.toBeNull();
      expect(mesh.frustumCulled).toBe(true);
    }
  });

  it('names the group and each child after the group plus chunk key', () => {
    const group = chunkInstances(geometry, material, [matAt(0, 0), matAt(16, 0)], 16, 'grass');
    expect(group.name).toBe('grass');
    expect(group.children.map((c) => c.name).sort()).toEqual(['grass-0:0', 'grass-1:0']);
  });

  it('handles negative coordinates by flooring toward negative infinity', () => {
    const group = chunkInstances(geometry, material, [matAt(-1, -1), matAt(-17, -1)], 16, 'neg');
    const names = group.children.map((c) => c.name).sort();
    // floor(-1/16) = -1, floor(-17/16) = -2.
    expect(names).toEqual(['neg--1:-1', 'neg--2:-1']);
  });
});