import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/render/terrain';
import { DEFAULT_MAP } from '../src/logic/map';
import {
  createGrass,
  createGrassClumpGeometry,
  scatterGrass,
} from '../src/render/vegetation/grass';

describe('grass clump geometry', () => {
  it('has 63 vertices (7 blades x 3 triangles x 3) with position, normal, color and aBend', () => {
    const geometry = createGrassClumpGeometry();
    expect(geometry.getAttribute('position').count).toBe(63);
    expect(geometry.getAttribute('normal')).toBeDefined();
    expect(geometry.getAttribute('color')).toBeDefined();
    expect(geometry.getAttribute('aBend')).toBeDefined();
  });

  it('aBend values are only 0, 0.5 or 1', () => {
    const aBend = createGrassClumpGeometry().getAttribute('aBend');
    for (let i = 0; i < aBend.count; i++) {
      expect([0, 0.5, 1]).toContain(aBend.getX(i));
    }
  });
});

describe('scatterGrass', () => {
  const terrain = new Terrain(DEFAULT_MAP);

  it('returns between 1500 and 2000 matrices for count 2000', () => {
    const matrices = scatterGrass(terrain, { count: 2000 });
    expect(matrices.length).toBeGreaterThanOrEqual(1500);
    expect(matrices.length).toBeLessThanOrEqual(2000);
  });

  it('is deterministic: two calls give identical first matrices', () => {
    const a = scatterGrass(terrain, { count: 2000 });
    const b = scatterGrass(terrain, { count: 2000 });
    expect(a[0].elements).toEqual(b[0].elements);
  });

  it('never places a clump within 1.9 of the road', () => {
    const matrices = scatterGrass(terrain, { count: 2000 });
    for (const matrix of matrices) {
      const e = matrix.elements;
      expect(terrain.distanceToRoad(e[12], e[14])).toBeGreaterThanOrEqual(1.9);
    }
  });
});

describe('createGrass', () => {
  it('builds a chunked group named grass with one instance per scattered matrix', () => {
    const terrain = new Terrain(DEFAULT_MAP);
    const matrices = scatterGrass(terrain, { count: 500 });
    const group = createGrass(terrain, { count: 500 });
    expect(group).toBeInstanceOf(THREE.Group);
    expect(group.name).toBe('grass');
    let total = 0;
    for (const child of group.children) {
      expect(child).toBeInstanceOf(THREE.InstancedMesh);
      const mesh = child as THREE.InstancedMesh;
      expect(mesh.frustumCulled).toBe(true);
      expect(mesh.castShadow).toBe(false);
      expect(mesh.receiveShadow).toBe(true);
      total += mesh.count;
    }
    expect(total).toBe(matrices.length);
  });

  it('splits clumps across more than one chunk on the default map', () => {
    const group = createGrass(new Terrain(DEFAULT_MAP), { count: 5000 });
    expect(group.children.length).toBeGreaterThan(1);
  });
});