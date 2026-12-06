import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Game } from '../src/logic/game';
import { createEnemy } from '../src/logic/enemy';
import type { TowerKind } from '../src/logic/types';
import { DECOR_KEYS, ENEMY_KINDS, ModelLibrary, PROP_KEYS, WALL_KEYS, allModelKeys, towerModelKey } from '../src/render/models';
import { ENEMY_SCALE, World } from '../src/render/world';
import { readGlb } from './helpers/glb';

const MODELS_DIR = fileURLToPath(new URL('../public/models/', import.meta.url));
const TOWER_KINDS: TowerKind[] = ['mg', 'mortar', 'atGun', 'howitzer', 'rocket', 'squad'];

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

/**
 * A minimal stand-in for a skinned .glb: two bones, a Skeleton and one
 * SkinnedMesh with skinIndex/skinWeight attributes, bound to the skeleton.
 */
function makeSkinnedTemplate(): THREE.Group {
  const root = new THREE.Bone();
  const tip = new THREE.Bone();
  tip.position.y = 1;
  root.add(tip);
  const geo = new THREE.BoxGeometry(0.2, 1, 0.2);
  geo.translate(0, 0.5, 0);
  const count = geo.attributes.position.count;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinIndex[4 * i] = 0;
    skinWeight[4 * i] = 1;
  }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  const skinMesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  skinMesh.add(root);
  skinMesh.bind(new THREE.Skeleton([root, tip]));
  const template = new THREE.Group();
  template.name = 'infantry';
  template.add(skinMesh);
  return template;
}

describe('allModelKeys', () => {
  it('lists 28 unique keys', () => {
    const keys = allModelKeys();
    expect(keys).toHaveLength(28);
    expect(new Set(keys).size).toBe(28);
  });

  it('has a .glb file in public/models for every key', () => {
    for (const key of allModelKeys()) {
      expect(existsSync(path.join(MODELS_DIR, `${key}.glb`)), `${key}.glb is missing`).toBe(true);
    }
  });
});

describe('DECOR_KEYS', () => {
  it('lists the six scenery keys, none of them a game key', () => {
    expect(DECOR_KEYS).toHaveLength(6);
    expect(new Set(DECOR_KEYS).size).toBe(6);
    for (const key of DECOR_KEYS) {
      expect(allModelKeys()).not.toContain(key);
      expect(existsSync(path.join(MODELS_DIR, `${key}.glb`)), `${key}.glb is missing`).toBe(true);
    }
  });
});

describe('WALL_KEYS', () => {
  it('lists the wall keys, none of them a game or scenery key', () => {
    expect(WALL_KEYS).toHaveLength(1);
    expect(new Set(WALL_KEYS).size).toBe(1);
    for (const key of WALL_KEYS) {
      expect(allModelKeys()).not.toContain(key);
      expect(DECOR_KEYS).not.toContain(key);
      expect(existsSync(path.join(MODELS_DIR, `${key}.glb`)), `${key}.glb is missing`).toBe(true);
    }
  });

  it('wall_sandbag is one tile edge long: 2 units, 0.55 high, on the ground', () => {
    const gltf = readGlb(path.join(MODELS_DIR, 'wall_sandbag.glb'));
    // Both nodes (the "wall_sandbag" root and its "body" mesh) carry no
    // transform, so the mesh's local bounds are the world bounds. glTF is
    // Y-up: Y is the height, X the length along the tile edge, Z the thickness.
    const primitive = gltf.meshes[0].primitives[0];
    const pos = gltf.accessors[primitive.attributes.POSITION];
    const [minX, minY, minZ] = pos.min;
    const [maxX, , maxZ] = pos.max;
    expect(maxX - minX).toBeCloseTo(2.0, 2);
    expect(maxZ - minZ).toBeCloseTo(0.35, 1);
    expect(minY).toBeCloseTo(0.0, 2);
  });
});

describe('PROP_KEYS', () => {
  it('lists the prop keys, none of them a game, scenery or wall key', () => {
    expect(PROP_KEYS).toEqual(['rifle']);
    for (const key of PROP_KEYS) {
      expect(allModelKeys()).not.toContain(key);
      expect(DECOR_KEYS).not.toContain(key);
      expect(WALL_KEYS).not.toContain(key);
      expect(existsSync(path.join(MODELS_DIR, `${key}.glb`)), `${key}.glb is missing`).toBe(true);
    }
  });

  it('rifle.glb is 1.0 long along X and thin in Y and Z', () => {
    const gltf = readGlb(path.join(MODELS_DIR, 'rifle.glb'));
    const primitive = gltf.meshes[0].primitives[0];
    const pos = gltf.accessors[primitive.attributes.POSITION];
    const [minX, minY, minZ] = pos.min;
    const [maxX, maxY, maxZ] = pos.max;
    expect(maxX - minX).toBeCloseTo(1.0, 2);
    expect(maxY - minY).toBeLessThan(0.2);
    expect(maxZ - minZ).toBeLessThan(0.2);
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

describe('enemy weapons and riders', () => {
  /** A stand-in for the infantry .glb: a group with the right hand bone. */
  function makeInfantryTemplate(): THREE.Group {
    const hand = new THREE.Bone();
    hand.name = 'mixamorigRightHand';
    const template = new THREE.Group();
    template.name = 'infantry';
    template.add(hand);
    return template;
  }

  /** A stand-in for rifle.glb: a box 1.0 long along X. */
  function makeRifleTemplate(): THREE.Mesh {
    const rifle = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.05, 0.05),
      new THREE.MeshStandardMaterial(),
    );
    rifle.name = 'rifle';
    return rifle;
  }

  /** A stand-in for the motorcycle .glb: an empty group. */
  function makeMotorcycleTemplate(): THREE.Group {
    const template = new THREE.Group();
    template.name = 'motorcycle';
    return template;
  }

  it('gives infantry a rifle in the hand bone', () => {
    const library = new ModelLibrary(
      new Map<string, THREE.Object3D>([
        ['infantry', makeInfantryTemplate()],
        ['rifle', makeRifleTemplate()],
      ]),
    );
    const enemy = library.enemy('infantry');
    const hand = enemy.getObjectByName('mixamorigRightHand');
    expect(hand).toBeDefined();
    const rifle = hand!.getObjectByName('rifle');
    expect(rifle).toBeDefined();
    expect(rifle!.parent).toBe(hand);
    // The rifle file is 1.0 long and the bone world scale is 1 here, so the
    // local scale is the target length.
    expect(rifle!.scale.x).toBeCloseTo(0.22, 5);
  });

  it('puts a driver and a sidecar passenger on the motorcycle', () => {
    const library = new ModelLibrary(
      new Map<string, THREE.Object3D>([
        ['infantry', makeInfantryTemplate()],
        ['motorcycle', makeMotorcycleTemplate()],
        ['rifle', makeRifleTemplate()],
      ]),
    );
    const motorcycle = library.enemy('motorcycle');
    const driver = motorcycle.getObjectByName('rider_0');
    const passenger = motorcycle.getObjectByName('rider_1');
    expect(driver).toBeDefined();
    expect(passenger).toBeDefined();
    expect(driver!.parent).toBe(motorcycle);
    expect(passenger!.parent).toBe(motorcycle);
    // Each rider is a posed infantry clone and holds the rifle too.
    expect(driver!.getObjectByName('mixamorigRightHand')?.getObjectByName('rifle')).toBeDefined();
    expect(passenger!.getObjectByName('mixamorigRightHand')?.getObjectByName('rifle')).toBeDefined();
  });

  it('leaves infantry without a rifle when the prop is not loaded', () => {
    const library = new ModelLibrary(new Map([['infantry', makeInfantryTemplate()]]));
    const enemy = library.enemy('infantry');
    expect(enemy.getObjectByName('rifle')).toBeUndefined();
  });

  it('leaves the motorcycle riderless when infantry is not loaded', () => {
    const library = new ModelLibrary(new Map([['motorcycle', makeMotorcycleTemplate()]]));
    const motorcycle = library.enemy('motorcycle');
    expect(motorcycle.getObjectByName('rider_0')).toBeUndefined();
    expect(motorcycle.getObjectByName('rider_1')).toBeUndefined();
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

describe('ModelLibrary animations', () => {
  it('stores clips per key and returns an empty array when none', () => {
    const clip = new THREE.AnimationClip('walk', 1, []);
    const library = new ModelLibrary(new Map(), new Map([['infantry', [clip]]]));
    expect(library.clips('infantry')).toEqual([clip]);
    expect(library.clips('tiger')).toEqual([]);
  });

  it('clones a skinned template with its own skeleton', () => {
    const template = makeSkinnedTemplate();
    const library = new ModelLibrary(new Map([['infantry', template]]));
    const clone = library.enemy('infantry');
    expect(clone).not.toBe(template);

    let templateSkin: THREE.SkinnedMesh | undefined;
    let cloneSkin: THREE.SkinnedMesh | undefined;
    template.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) templateSkin = o as THREE.SkinnedMesh;
    });
    clone.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) cloneSkin = o as THREE.SkinnedMesh;
    });

    expect(templateSkin, 'template has a SkinnedMesh').toBeDefined();
    expect(cloneSkin, 'clone has a SkinnedMesh').toBeDefined();
    expect(cloneSkin!.skeleton).not.toBe(templateSkin!.skeleton);
    expect(cloneSkin!.skeleton.bones[0]).not.toBe(templateSkin!.skeleton.bones[0]);
    // Geometry and materials stay shared with the template.
    expect(cloneSkin!.geometry).toBe(templateSkin!.geometry);
    expect(cloneSkin!.material).toBe(templateSkin!.material);
  });
});

describe('World enemy animations', () => {
  /** A world whose library has walk and death clips for infantry. */
  function makeAnimatedWorld(): { scene: THREE.Scene; game: Game; world: World } {
    const scene = new THREE.Scene();
    const game = new Game();
    const library = new ModelLibrary(
      new Map(),
      new Map([
        [
          'infantry',
          [
            // Drives the root scale, so a running mixer is observable.
            new THREE.AnimationClip('walk', 1, [
              new THREE.VectorKeyframeTrack('.scale', [0, 0.5], [1, 1, 1, 2, 2, 2]),
            ]),
            new THREE.AnimationClip('death', 3.5, []),
          ],
        ],
      ]),
    );
    return { scene, game, world: new World(scene, game, library) };
  }

  it('gives an infantry enemy a walk mixer', () => {
    const { scene, game, world } = makeAnimatedWorld();
    game.enemies.push(createEnemy(1, 'infantry'));
    world.sync();
    const obj = scene.getObjectByName('infantry');
    expect(obj).toBeDefined();
    expect(obj!.scale.x).toBe(ENEMY_SCALE);

    world.update(0.25);
    // The walk track drives scale; without a mixer it would stay at ENEMY_SCALE.
    expect(obj!.scale.x).not.toBe(ENEMY_SCALE);
    expect(obj!.scale.x).toBeGreaterThanOrEqual(1);
    expect(obj!.scale.x).toBeLessThanOrEqual(2);
  });

  it('keeps a killed enemy as a corpse, gone after death clip + 4 s', () => {
    const { scene, game, world } = makeAnimatedWorld();
    game.enemies.push(createEnemy(1, 'infantry'));
    world.sync();
    const obj = scene.getObjectByName('infantry');
    expect(obj).toBeDefined();
    const childrenWithBar = scene.children.length;

    // Killed: gone from the game, marked for the renderer.
    game.enemies = [];
    world.markKilled([1]);
    world.sync();
    // The body stays in the scene as a corpse; only the health bar went away.
    expect(scene.getObjectByName('infantry')).toBe(obj);
    expect(scene.children.length).toBe(childrenWithBar - 1);

    // Still there before death duration (3.5 s) + linger (4 s).
    for (let t = 0; t < 7.4; t += 0.1) world.update(0.1);
    expect(scene.getObjectByName('infantry')).toBe(obj);

    // Gone after death duration + 4.1 s in total.
    for (let t = 0; t < 0.3; t += 0.1) world.update(0.1);
    expect(scene.getObjectByName('infantry')).toBeUndefined();
  });

  it('removes a leaked enemy immediately', () => {
    const { scene, game, world } = makeAnimatedWorld();
    game.enemies.push(createEnemy(1, 'infantry'));
    world.sync();
    expect(scene.getObjectByName('infantry')).toBeDefined();

    // Leaked: gone from the game, but never marked as killed.
    game.enemies = [];
    world.sync();
    expect(scene.getObjectByName('infantry')).toBeUndefined();
  });
});