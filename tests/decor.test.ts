import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/render/terrain';
import { DEFAULT_MAP } from '../src/logic/map';
import { ModelLibrary } from '../src/render/models';
import { DECOR_LAYOUT, DECOR_PADS, buildDecor, decorGroundY } from '../src/render/decor';

/** Half size of the default map's play area in world units (24 x 16 tiles). */
const PLAY_HALF_W = (DEFAULT_MAP.width * 2) / 2;
const PLAY_HALF_H = (DEFAULT_MAP.height * 2) / 2;

/** A stand-in for a loaded decor .glb: a group with one box mesh. */
function makeDecorTemplate(key: string): THREE.Group {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial(),
  );
  mesh.name = `${key}_body`;
  const template = new THREE.Group();
  template.name = key;
  template.add(mesh);
  return template;
}

describe('DECOR_LAYOUT', () => {
  const terrain = new Terrain(DEFAULT_MAP);

  it('places every building outside the play area rectangle', () => {
    for (const p of DECOR_LAYOUT) {
      const outside = Math.abs(p.x) > PLAY_HALF_W || Math.abs(p.z) > PLAY_HALF_H;
      expect(outside, `${p.key} at (${p.x}, ${p.z}) is inside the play area`).toBe(true);
    }
  });

  it('keeps every building clear of the road by at least radius + 1.5', () => {
    for (const p of DECOR_LAYOUT) {
      const d = terrain.distanceToRoad(p.x, p.z);
      expect(d, `${p.key} at (${p.x}, ${p.z}) is ${d} from the road`).toBeGreaterThanOrEqual(
        p.radius + 1.5,
      );
    }
  });

  it('keeps decor_v2Base at least the sum of radii from every other building', () => {
    // Other pairs may touch on purpose (a wreck parked by the town house),
    // so the no-overlap rule is checked for the newest placement only.
    const v2 = DECOR_LAYOUT.find((p) => p.key === 'decor_v2Base');
    expect(v2).toBeDefined();
    for (const p of DECOR_LAYOUT) {
      if (p.key === 'decor_v2Base') continue;
      const d = Math.hypot(v2!.x - p.x, v2!.z - p.z);
      expect(d, `decor_v2Base and ${p.key} centres are ${d.toFixed(2)} apart`).toBeGreaterThanOrEqual(
        v2!.radius + p.radius,
      );
    }
  });

  it('uses only decor model keys', () => {
    const keys = new Set(DECOR_LAYOUT.map((p) => p.key));
    for (const key of keys) expect(key.startsWith('decor_')).toBe(true);
  });
});

describe('decorGroundY', () => {
  const terrain = new Terrain(DEFAULT_MAP);

  it('never sits above the ground at the placement centre', () => {
    for (const p of DECOR_LAYOUT) {
      expect(decorGroundY(terrain, p)).toBeLessThanOrEqual(terrain.heightAt(p.x, p.z));
    }
  });

  it('is the centre height of the flattened terrain, sunk by 0.1', () => {
    const p = DECOR_LAYOUT[0];
    expect(decorGroundY(terrain, p)).toBeCloseTo(terrain.heightAt(p.x, p.z) - 0.1, 10);
  });
});

describe('DECOR_PADS flattening', () => {
  const terrain = new Terrain(DEFAULT_MAP, undefined, DECOR_PADS);

  it('grounds are flat under every placement within 0.6 of the footprint radius', () => {
    for (const p of DECOR_LAYOUT) {
      const centre = terrain.heightAt(p.x, p.z);
      const ring = p.radius * 0.6;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const h = terrain.heightAt(p.x + Math.cos(a) * ring, p.z + Math.sin(a) * ring);
        expect(Math.abs(h - centre), `${p.key}: ring point ${i} differs by ${h - centre}`).toBeLessThan(
          0.1,
        );
      }
    }
  });

  it('builds a pad for every layout entry', () => {
    expect(DECOR_PADS).toHaveLength(DECOR_LAYOUT.length);
    DECOR_LAYOUT.forEach((p, i) => {
      expect(DECOR_PADS[i]).toEqual({ x: p.x, z: p.z, r: p.radius });
    });
  });
});

describe('buildDecor', () => {
  const terrain = new Terrain(DEFAULT_MAP);

  it('returns an empty group when no model is loaded', () => {
    const scene = new THREE.Scene();
    const group = buildDecor(scene, terrain, new ModelLibrary());
    expect(group).toBeInstanceOf(THREE.Group);
    expect(group.name).toBe('decor');
    expect(group.children).toHaveLength(0);
  });

  it('adds one object per layout entry whose model is loaded', () => {
    const scene = new THREE.Scene();
    const wrecks = DECOR_LAYOUT.filter((p) => p.key === 'decor_wreck').length;
    expect(wrecks).toBe(2);
    const library = new ModelLibrary(new Map([['decor_wreck', makeDecorTemplate('decor_wreck')]]));

    const group = buildDecor(scene, terrain, library);
    expect(group.children).toHaveLength(wrecks);
    for (const child of group.children) expect(child.name).toBe('decor_wreck');
  });

  it('skips entries whose model is missing and keeps the ones that loaded', () => {
    const library = new ModelLibrary(new Map([['decor_church', makeDecorTemplate('decor_church')]]));
    const group = buildDecor(new THREE.Scene(), terrain, library);
    expect(group.children).toHaveLength(1);
    expect(group.children[0].name).toBe('decor_church');
  });

  it('positions each object on the ground and turns it by its rotation', () => {
    const library = new ModelLibrary(new Map([['decor_wreck', makeDecorTemplate('decor_wreck')]]));
    const group = buildDecor(new THREE.Scene(), terrain, library);
    const wrecks = DECOR_LAYOUT.filter((p) => p.key === 'decor_wreck');
    expect(group.children).toHaveLength(wrecks.length);
    group.children.forEach((child, i) => {
      const p = wrecks[i];
      expect(child.position.x).toBe(p.x);
      expect(child.position.z).toBe(p.z);
      expect(child.position.y).toBe(decorGroundY(terrain, p));
      expect(child.rotation.y).toBe(p.rotation);
    });
  });

  it('turns on shadows for every mesh in the clone', () => {
    const library = new ModelLibrary(new Map([['decor_wreck', makeDecorTemplate('decor_wreck')]]));
    const group = buildDecor(new THREE.Scene(), terrain, library);
    for (const child of group.children) {
      child.traverse((object) => {
        if (!(object as THREE.Mesh).isMesh) return;
        expect((object as THREE.Mesh).castShadow).toBe(true);
        expect((object as THREE.Mesh).receiveShadow).toBe(true);
      });
    }
  });

  it('adds the group to the scene', () => {
    const scene = new THREE.Scene();
    const group = buildDecor(scene, terrain, new ModelLibrary());
    expect(scene.getObjectByName('decor')).toBe(group);
  });
});