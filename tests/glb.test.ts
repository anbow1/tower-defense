import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { readGlb, isDescendant } from './helpers/glb';

const TOWERS = ['mg', 'mortar', 'atGun', 'howitzer'].flatMap((kind) =>
  [0, 1, 2].map((level) => `${kind}_${level}`),
);

const ENEMIES = [
  'infantry',
  'halftrack',
  'motorcycle',
  'artillery',
  'lightTank',
  'mediumTank',
  'tiger',
  'kingTiger',
  'maus',
];

const KINDS = [
  ...ENEMIES,
  ...TOWERS,
  'wire',
];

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
  for (const kind of TOWERS) {
    it(`${kind} has turret and barrel nodes with barrel under turret`, () => {
      const gltf = readGlb(path.join('public', 'models', `${kind}.glb`));
      const names = (gltf.nodes ?? []).map((n: any) => n.name);
      expect(names).toContain('turret');
      expect(names).toContain('barrel');
      expect(isDescendant(gltf, 'turret', 'barrel')).toBe(true);
    });
  }
});

describe('imported enemy models', () => {
  for (const kind of ENEMIES) {
    const file = path.join('public', 'models', `${kind}.glb`);
    it(`${kind}.glb root node has a body child`, () => {
      const gltf = readGlb(file);
      const nodes: any[] = gltf.nodes ?? [];
      const root = nodes.find((n) => n.name === kind);
      expect(root, `no node named "${kind}"`).toBeDefined();
      const childNames = (root.children ?? []).map((i: number) => nodes[i]?.name);
      expect(childNames, `root "${kind}" has no child named "body"`).toContain('body');
    });
    it(`${kind}.glb is smaller than 6 MB`, () => {
      expect(statSync(file).size, `${kind}.glb is larger than 6 MB`).toBeLessThan(6 * 1024 * 1024);
    });
  }
});

describe('CREDITS.md', () => {
  it('has a credit line for every enemy kind', () => {
    const file = path.join('public', 'models', 'CREDITS.md');
    expect(existsSync(file), 'missing public/models/CREDITS.md').toBe(true);
    const lines = readFileSync(file, 'utf8').split('\n');
    for (const kind of ENEMIES) {
      const prefix = `- ${kind}:`;
      expect(
        lines.some((line) => line.startsWith(prefix)),
        `CREDITS.md has no line starting with "${prefix}"`,
      ).toBe(true);
    }
  });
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