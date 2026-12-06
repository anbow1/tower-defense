import { describe, it, expect } from 'vitest';
import {
  Terrain,
  setActiveTerrain,
  groundHeight,
} from '../src/render/terrain';
import { DEFAULT_MAP } from '../src/logic/map';
import { TILE, tileToWorld } from '../src/render/coords';

function waypointWorld(map: typeof DEFAULT_MAP, i: number): { x: number; z: number } {
  const wp = map.path[i];
  const v = tileToWorld(wp.x, wp.y, map);
  return { x: v.x, z: v.z };
}

describe('Terrain determinism', () => {
  it('same input gives the same height', () => {
    const t = new Terrain(DEFAULT_MAP);
    expect(t.heightAt(3.7, -2.1)).toBe(t.heightAt(3.7, -2.1));
  });

  it('two Terrain objects with the same seed give identical heights', () => {
    const a = new Terrain(DEFAULT_MAP);
    const b = new Terrain(DEFAULT_MAP);
    for (let gx = -10; gx <= 10; gx += 2) {
      for (let gz = -8; gz <= 8; gz += 2) {
        expect(a.heightAt(gx * 1.7, gz * 1.3)).toBe(b.heightAt(gx * 1.7, gz * 1.3));
      }
    }
  });

  it('different seeds give different terrain somewhere', () => {
    const a = new Terrain(DEFAULT_MAP, 1337);
    const b = new Terrain(DEFAULT_MAP, 42);
    let differs = false;
    for (let i = 0; i < 40 && !differs; i++) {
      const x = i * 1.13 - 20;
      const z = i * 0.97 - 15;
      if (a.heightAt(x, z) !== b.heightAt(x, z)) differs = true;
    }
    expect(differs).toBe(true);
  });
});

describe('Terrain height', () => {
  it('inside the play area, away from the road, |height| < 0.7', () => {
    const t = new Terrain(DEFAULT_MAP);
    const halfW = (DEFAULT_MAP.width * TILE) / 2;
    const halfH = (DEFAULT_MAP.height * TILE) / 2;
    for (let x = -halfW + 1; x <= halfW - 1; x += 1.5) {
      for (let z = -halfH + 1; z <= halfH - 1; z += 1.5) {
        if (t.distanceToRoad(x, z) >= 3) {
          expect(Math.abs(t.heightAt(x, z))).toBeLessThan(0.7);
        }
      }
    }
  });

  it('every waypoint is on the road at road level', () => {
    const t = new Terrain(DEFAULT_MAP);
    for (let i = 0; i < DEFAULT_MAP.path.length; i++) {
      const { x, z } = waypointWorld(DEFAULT_MAP, i);
      // A point 0.3 units along the road toward the next (or previous) waypoint.
      const j = i < DEFAULT_MAP.path.length - 1 ? i + 1 : i - 1;
      const next = waypointWorld(DEFAULT_MAP, j);
      let dx = next.x - x;
      let dz = next.z - z;
      const len = Math.hypot(dx, dz);
      dx /= len;
      dz /= len;
      const nx = x + dx * 0.3;
      const nz = z + dz * 0.3;
      const h = t.heightAt(x, z);
      // At the waypoint the road mask is 1, so height equals roadLevel;
      // a point 0.3 units along the road sits at nearly the same level.
      expect(h).toBeCloseTo(t.heightAt(nx, nz), 2);
      // roadLevel = low * 0.25 - 0.08 with |low| <= 1, so it stays in [-0.33, 0.17].
      expect(h).toBeGreaterThan(-0.34);
      expect(h).toBeLessThan(0.18);
      expect(t.isRoad(x, z)).toBe(true);
    }
  });

  it('raises hills far outside the play area', () => {
    const t = new Terrain(DEFAULT_MAP);
    const halfH = (DEFAULT_MAP.height * TILE) / 2;
    const z = -halfH - 20;
    const x = 0;
    expect(t.distanceToRoad(x, z)).toBeGreaterThan(2);
    expect(t.heightAt(x, z)).toBeGreaterThan(2);
  });

  it('the road valley widens far outside the play area (not a narrow canyon)', () => {
    const t = new Terrain(DEFAULT_MAP);
    const halfW = (DEFAULT_MAP.width * TILE) / 2;
    const wp = waypointWorld(DEFAULT_MAP, 0);
    // The first waypoint lies on the west edge (x = 0); the extended road runs
    // to -X. A point 25 units past the edge, offset 4 units sideways, sits in
    // the widened valley rather than on a steep wall.
    const h = t.heightAt(-halfW - 25, wp.z + 4);
    expect(h).toBeLessThan(1.5);
  });

  it('isRoad matches distance < 1.6', () => {
    const t = new Terrain(DEFAULT_MAP);
    const d = t.distanceToRoad(50, 50);
    expect(t.isRoad(50, 50)).toBe(d < 1.6);
  });
});

describe('Terrain pads', () => {
  // A pad on the hills outside the play area, where the raw terrain varies.
  const pad = { x: 40, z: 30, r: 5 };

  it('is flat inside 0.9r of the pad centre', () => {
    const t = new Terrain(DEFAULT_MAP, 1337, [pad]);
    const heights: number[] = [t.heightAt(pad.x, pad.z)];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const rad = pad.r * 0.9;
      heights.push(t.heightAt(pad.x + Math.cos(a) * rad, pad.z + Math.sin(a) * rad));
    }
    const spread = Math.max(...heights) - Math.min(...heights);
    expect(spread).toBeLessThan(0.05);
  });

  it('matches the no-pad terrain further than 1.6r from the pad', () => {
    const withPad = new Terrain(DEFAULT_MAP, 1337, [pad]);
    const without = new Terrain(DEFAULT_MAP);
    const far = pad.r * 1.6 + 1;
    let checked = 0;
    for (let i = 0; i < 40 && checked < 12; i++) {
      const a = (i / 40) * Math.PI * 2;
      const x = pad.x + Math.cos(a) * far;
      const z = pad.z + Math.sin(a) * far;
      expect(withPad.heightAt(x, z)).toBe(without.heightAt(x, z));
      checked++;
    }
    expect(checked).toBe(12);
  });

  it('levelles the pad to the raw height at its centre', () => {
    // Without a pad the centre height is the raw height; with a pad the whole
    // flat disc sits at that same level.
    const raw = new Terrain(DEFAULT_MAP, 7);
    const t = new Terrain(DEFAULT_MAP, 7, [pad]);
    expect(t.heightAt(pad.x, pad.z)).toBe(raw.heightAt(pad.x, pad.z));
  });
});

describe('Terrain normalAt', () => {
  it('returns a unit normal with y > 0', () => {
    const t = new Terrain(DEFAULT_MAP);
    const points: Array<[number, number]> = [
      [0, 0],
      [3.3, -7.7],
      [-(DEFAULT_MAP.width * TILE) / 2 - 5, 0],
      [0, (DEFAULT_MAP.height * TILE) / 2 + 10],
    ];
    for (const [x, z] of points) {
      const [nx, ny, nz] = t.normalAt(x, z);
      const len = Math.hypot(nx, ny, nz);
      expect(len).toBeCloseTo(1, 6);
      expect(ny).toBeGreaterThan(0);
    }
  });
});

describe('active terrain', () => {
  it('groundHeight tracks the active terrain', () => {
    const t = new Terrain(DEFAULT_MAP);
    setActiveTerrain(null);
    expect(groundHeight(4, -6)).toBe(0);
    setActiveTerrain(t);
    expect(groundHeight(4, -6)).toBe(t.heightAt(4, -6));
    setActiveTerrain(null);
  });
});