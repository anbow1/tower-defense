import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Game } from '../src/logic/game';
import type { TowerKind } from '../src/logic/types';
import { DECOR_KEYS, ENEMY_KINDS, ModelLibrary, allModelKeys, towerModelKey } from '../src/render/models';
import { World } from '../src/render/world';

const MODELS_DIR = fileURLToPath(new URL('../public/models/', import.meta.url));
const TOWER_KINDS: TowerKind[] = ['mg', 'mortar', 'atGun', 'howitzer'];

/** A minimal stand-in for a loaded .glb: a group with a turret and a barrel. */
function makeTigerTemplate(): THREE.Group {
  const barrel = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.1, 1),
    new THREE.MeshStandardMaterial(),
  );
  barrel.name = 'barrel';
  const turret = new THREE.Group();
  turret.name = 'turret';
  turret.add(barrel);
  const template = new THREE.Group();
  template.name = 'tiger';
  template.add(turret);
  return template;
}

describe('allModelKeys', () => {
  it('lists 22 unique keys', () => {
    const keys = allModelKeys();
    expect(keys).toHaveLength(22);
    expect(new Set(keys).size).toBe(22);
  });

  it('has a .glb file in public/models for every key', () => {
    for (const key of allModelKeys()) {
      expect(existsSync(path.join(MODELS_DIR, `${key}.glb`)), `${key}.glb is missing`).toBe(true);
    }
  });
});

describe('DECOR_KEYS', () => {
  it('lists the five scenery keys, none of them a game key', () => {
    expect(DECOR_KEYS).toHaveLength(5);
    expect(new Set(DECOR_KEYS).size).toBe(5);
    for (const key of DECOR_KEYS) {
      expect(allModelKeys()).not.toContain(key);
      expect(existsSync(path.join(MODELS_DIR, `${key}.glb`)), `${key}.glb is missing`).toBe(true);
    }
  });
});

describe('towerModelKey', () => {
  it('builds the key and clamps the level to 0..2', () => {
    expect(towerModelKey('mg', 5)).toBe('mg_2');
    expect(towerModelKey('atGun', 0)).toBe('atGun_0');
  });
});

describe('ModelLibrary', () => {
  it('returns placeholders when no template is loaded', () => {
    const library = new ModelLibrary();
    for (const kind of ENEMY_KINDS) {
      const enemy = library.enemy(kind);
      expect(enemy.name).toBe(kind);
    }
    for (const kind of TOWER_KINDS) {
      for (let level = 0; level <= 2; level++) {
        const tower = library.tower(kind, level);
        expect(tower.getObjectByName('turret')).toBeDefined();
        expect(tower.getObjectByName('barrel')).toBeDefined();
      }
    }
    expect(library.wire().name).toBe('wire');
    expect(library.has('tiger')).toBe(false);
  });

  it('decor returns null for a key that is not loaded, never a placeholder', () => {
    const library = new ModelLibrary();
    for (const key of DECOR_KEYS) {
      expect(library.decor(key)).toBeNull();
    }
  });

  it('decor clones the template when one is loaded', () => {
    const template = makeTigerTemplate();
    const library = new ModelLibrary(new Map([['decor_wreck', template]]));
    const clone = library.decor('decor_wreck');
    expect(clone).not.toBeNull();
    expect(clone).not.toBe(template);
    expect(clone!.name).toBe('decor_wreck');
    expect(library.decor('decor_church')).toBeNull();
  });

  it('clones a template: new object, same geometry and materials', () => {
    const template = makeTigerTemplate();
    const templateBarrel = template.getObjectByName('barrel') as THREE.Mesh;
    const library = new ModelLibrary(new Map([['tiger', template]]));
    expect(library.has('tiger')).toBe(true);

    const clone = library.enemy('tiger');
    expect(clone).not.toBe(template);
    expect(clone.name).toBe('tiger');

    const turret = clone.getObjectByName('turret');
    expect(turret).toBeDefined();
    expect(turret).not.toBe(template.getObjectByName('turret'));

    const barrel = clone.getObjectByName('barrel') as THREE.Mesh;
    expect(barrel.geometry).toBe(templateBarrel.geometry);
    expect(barrel.material).toBe(templateBarrel.material);
  });
});

describe('World with a ModelLibrary', () => {
  it('syncs without throwing when an mg tower is built', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const library = new ModelLibrary(
      new Map([
        ['tiger', makeTigerTemplate()],
        ['mg_0', makeTigerTemplate()],
      ]),
    );
    const world = new World(scene, game, library);

    const tower = game.buildTower('mg', 1, 1);
    expect(tower).not.toBeNull();
    expect(() => world.sync()).not.toThrow();

    game.sellTower(tower!);
    expect(() => world.sync()).not.toThrow();
  });
});