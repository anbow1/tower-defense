import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { readGlb, isDescendant } from './helpers/glb';

const TOWERS = ['mg', 'mortar', 'atGun', 'howitzer'].flatMap((kind) =>
  [0, 1, 2].map((level) => `${kind}_${level}`),
);

const KINDS = [
  'infantry',
  'halftrack',
  'motorcycle',
  'artillery',
  'lightTank',
  'mediumTank',
  'tiger',
  'kingTiger',
  'maus',
  ...TOWERS,
  'wire',
];

const TANKS = ['lightTank', 'mediumTank', 'tiger', 'kingTiger', 'maus'];

describe('generated glb models', () => {
  for (const kind of KINDS) {
    const file = path.join('public', 'models', `${kind}.glb`);
    describe(kind, () => {
      it(`${kind}.glb exists`, () => {
        expect(existsSync(file), `missing ${file}, run: npm run models`).toBe(true);
      });

      it(`${kind}.glb is a valid glTF 2.0 with a "${kind}" node`, () => {
        const gltf = readGlb(file);
        expect(gltf.asset?.version).toBe('2.0');
        const hasNode = (gltf.nodes ?? []).some((n: any) => n.name === kind);
        expect(hasNode, `no node named "${kind}"`).toBe(true);
      });

      it(`${kind}.glb meshes all have primitives with materials`, () => {
        const gltf = readGlb(file);
        const meshes = gltf.meshes ?? [];
        expect(meshes.length, 'model has no meshes').toBeGreaterThan(0);
        for (const mesh of meshes) {
          expect(mesh.primitives?.length, 'mesh without primitives').toBeGreaterThan(0);
          for (const primitive of mesh.primitives) {
            expect(typeof primitive.material).toBe('number');
          }
        }
      });
    });
  }
});

describe('gun mounts', () => {
  for (const kind of ['halftrack', 'artillery', ...TANKS, ...TOWERS]) {
    it(`${kind} has turret and barrel nodes with barrel under turret`, () => {
      const gltf = readGlb(path.join('public', 'models', `${kind}.glb`));
      const names = (gltf.nodes ?? []).map((n: any) => n.name);
      expect(names).toContain('turret');
      expect(names).toContain('barrel');
      expect(isDescendant(gltf, 'turret', 'barrel')).toBe(true);
    });
  }
});

describe('tanks', () => {
  for (const kind of TANKS) {
    it(`${kind}.glb has at least 3 meshes`, () => {
      const gltf = readGlb(path.join('public', 'models', `${kind}.glb`));
      expect((gltf.meshes ?? []).length).toBeGreaterThanOrEqual(3);
    });
  }
});

describe('isDescendant', () => {
  const fake = {
    nodes: [
      { name: 'root', children: [1] },
      { name: 'turret', children: [2] },
      { name: 'barrel' },
      { name: 'other', children: [3] },
      { name: 'leaf' },
    ],
  };

  it('finds a node deep in the tree', () => {
    expect(isDescendant(fake, 'root', 'barrel')).toBe(true);
    expect(isDescendant(fake, 'turret', 'barrel')).toBe(true);
  });

  it('rejects non-descendants and unknown names', () => {
    expect(isDescendant(fake, 'barrel', 'root')).toBe(false);
    expect(isDescendant(fake, 'root', 'leaf')).toBe(false);
    expect(isDescendant(fake, 'root', 'nope')).toBe(false);
    expect(isDescendant(fake, 'nope', 'root')).toBe(false);
  });
});