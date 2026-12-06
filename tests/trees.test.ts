import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/render/terrain';
import { DEFAULT_MAP } from '../src/logic/map';
import {
  createPineGeometry,
  createBroadleafGeometry,
  createBushGeometry,
  scatterTrees,
  createTrees,
} from '../src/render/vegetation/trees';

/** First 30 position values (10 vertices) of a geometry, for comparisons. */
function firstPositionValues(geometry: THREE.BufferGeometry): number[] {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const values: number[] = [];
  for (let i = 0; i < 10; i++) {
    values.push(position.getX(i), position.getY(i), position.getZ(i));
  }
  return values;
}

const builders: Array<[string, () => THREE.BufferGeometry]> = [
  ['pine', createPineGeometry],
  ['broadleaf', createBroadleafGeometry],
  ['bush', createBushGeometry],
];

describe('tree geometry builders', () => {
  for (const [name, build] of builders) {
    it(`${name}: has position, normal and color with equal vertex counts > 0`, () => {
      const geometry = build();
      const position = geometry.getAttribute('position');
      const normal = geometry.getAttribute('normal');
      const color = geometry.getAttribute('color');
      expect(position).toBeDefined();
      expect(normal).toBeDefined();
      expect(color).toBeDefined();
      expect(position.count).toBeGreaterThan(0);
      expect(normal.count).toBe(position.count);
      expect(color.count).toBe(position.count);
    });

    it(`${name}: deterministic, same seed gives identical first 30 position values`, () => {
      const a = firstPositionValues(build());
      const b = firstPositionValues(build());
      expect(a).toHaveLength(30);
      expect(b).toEqual(a);
    });
  }
});

describe('scatterTrees', () => {
  const terrain = new Terrain(DEFAULT_MAP);

  it('is deterministic: two calls give identical kinds and matrices', () => {
    const a = scatterTrees(terrain);
    const b = scatterTrees(terrain);
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) {
      expect(a[i].kind).toBe(b[i].kind);
      expect(a[i].matrix.elements).toEqual(b[i].matrix.elements);
    }
  });

  it('places at least 300 trees and at least 100 bushes', () => {
    const placements = scatterTrees(terrain);
    const trees = placements.filter((p) => p.kind !== 'bush').length;
    const bushes = placements.filter((p) => p.kind === 'bush').length;
    expect(trees).toBeGreaterThanOrEqual(300);
    expect(bushes).toBeGreaterThanOrEqual(100);
  });

  it('keeps pine and broadleaf out of the play rectangle expanded by 1', () => {
    const placements = scatterTrees(terrain);
    for (const placement of placements) {
      if (placement.kind === 'bush') continue;
      const e = placement.matrix.elements;
      const inside =
        Math.abs(e[12]) < terrain.halfW + 1 && Math.abs(e[14]) < terrain.halfH + 1;
      expect(inside).toBe(false);
    }
  });

  it('keeps every placement at least 2.4 from the road', () => {
    const placements = scatterTrees(terrain);
    for (const placement of placements) {
      const e = placement.matrix.elements;
      expect(terrain.distanceToRoad(e[12], e[14])).toBeGreaterThanOrEqual(2.4);
    }
  });

  it('removes every tree and bush inside r + 1 of an exclusion', () => {
    const exclusions = [
      { x: -33, z: -17, r: 5 },
      { x: 35, z: 21, r: 7 },
      { x: 6, z: -21, r: 3 },
    ];
    const placements = scatterTrees(terrain, 5, exclusions);
    expect(placements.length).toBeGreaterThan(0);
    for (const placement of placements) {
      const e = placement.matrix.elements;
      for (const ex of exclusions) {
        const d = Math.hypot(e[12] - ex.x, e[14] - ex.z);
        expect(d, `a ${placement.kind} grew ${d} from (${ex.x}, ${ex.z}), r ${ex.r}`).toBeGreaterThanOrEqual(
          ex.r + 1,
        );
      }
    }
  });

  it('defaults to no exclusions, matching an empty list', () => {
    expect(scatterTrees(terrain)).toEqual(scatterTrees(terrain, 5, []));
  });
});

describe('createTrees', () => {
  /** Every InstancedMesh under the group, whatever chunk nesting. */
  function allMeshes(group: THREE.Group): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    group.traverse((child) => {
      if (child instanceof THREE.InstancedMesh) out.push(child);
    });
    return out;
  }

  it('returns a vegetation-trees group whose chunks sum to the scatter', () => {
    const terrain = new Terrain(DEFAULT_MAP);
    const placements = scatterTrees(terrain);
    const group = createTrees(terrain);
    expect(group).toBeInstanceOf(THREE.Group);
    expect(group.name).toBe('vegetation-trees');
    const meshes = allMeshes(group);
    expect(meshes.length).toBeGreaterThan(0);
    for (const mesh of meshes) {
      expect(mesh.frustumCulled).toBe(true);
      expect(mesh.receiveShadow).toBe(true);
    }
    const total = meshes.reduce((sum, mesh) => sum + mesh.count, 0);
    expect(total).toBe(placements.length);
  });

  it('splits trees into shadow-casting near and non-casting far chunks; bushes never cast', () => {
    const group = createTrees(new Terrain(DEFAULT_MAP));
    const chunkGroups = new Map(group.children.map((c) => [c.name, c]));
    // Near tree chunks cast shadows; they exist because the forest band
    // starts 1.5 units outside the play area, inside the 4-unit margin.
    for (const name of ['pines-near', 'broadleaves-near']) {
      const g = chunkGroups.get(name);
      expect(g, `${name} group missing`).toBeDefined();
      for (const child of g!.children) {
        expect((child as THREE.InstancedMesh).castShadow).toBe(true);
      }
    }
    // Far tree chunks never cast.
    for (const name of ['pines-far', 'broadleaves-far']) {
      const g = chunkGroups.get(name);
      if (!g) continue;
      for (const child of g.children) {
        expect((child as THREE.InstancedMesh).castShadow).toBe(false);
      }
    }
    // Bushes are a single no-shadow group.
    const bushes = chunkGroups.get('bushes');
    expect(bushes).toBeDefined();
    for (const child of bushes!.children) {
      expect((child as THREE.InstancedMesh).castShadow).toBe(false);
    }
  });

  it('skips placements more than 14 units outside the play area', () => {
    const terrain = new Terrain(DEFAULT_MAP);
    const placements = scatterTrees(terrain);
    for (const placement of placements) {
      const e = placement.matrix.elements;
      const dx = Math.max(0, Math.abs(e[12]) - terrain.halfW);
      const dz = Math.max(0, Math.abs(e[14]) - terrain.halfH);
      expect(Math.hypot(dx, dz)).toBeLessThanOrEqual(14 + 1e-6);
    }
  });
});

describe('triangle budgets', () => {
  function triCount(geometry: THREE.BufferGeometry): number {
    const position = geometry.getAttribute('position');
    return position.count / 3;
  }

  it('broadleaf is 250 triangles or fewer', () => {
    expect(triCount(createBroadleafGeometry())).toBeLessThanOrEqual(250);
  });

  it('pine is 120 triangles or fewer', () => {
    expect(triCount(createPineGeometry())).toBeLessThanOrEqual(120);
  });

  it('bush is 120 triangles or fewer', () => {
    expect(triCount(createBushGeometry())).toBeLessThanOrEqual(120);
  });
});