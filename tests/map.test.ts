import { describe, it, expect } from 'vitest';
import {
  DEFAULT_MAP,
  distanceToRoute,
  pathLength,
  pathTiles,
  isBuildable,
  positionAt,
  route,
  roundedRoute,
} from '../src/logic/map';

/** Length of a polyline, in tiles. */
function polylineLength(pts: Array<{ x: number; y: number }>): number {
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    total += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return total;
}

describe('DEFAULT_MAP', () => {
  it('is 24x16 with the expected waypoints', () => {
    expect(DEFAULT_MAP.width).toBe(24);
    expect(DEFAULT_MAP.height).toBe(16);
    expect(DEFAULT_MAP.path[0]).toEqual({ x: 0, y: 3 });
    expect(DEFAULT_MAP.path[DEFAULT_MAP.path.length - 1]).toEqual({ x: 23, y: 13 });
  });

  it('pathLength walks the rounded route, shorter than the 47 tile polyline', () => {
    const sharp = 6 + 8 + 7 + 7 + 6 + 9 + 4;
    expect(sharp).toBe(47);
    const walked = pathLength(DEFAULT_MAP);
    expect(walked).toBe(polylineLength(route(DEFAULT_MAP)));
    // Every inner corner is cut, so the walk is shorter but not by much.
    expect(walked).toBeLessThan(sharp);
    expect(walked).toBeGreaterThan(sharp - 8);
  });
});

describe('pathTiles', () => {
  it('includes the start and base tiles', () => {
    const tiles = pathTiles(DEFAULT_MAP);
    expect(tiles.has('0,3')).toBe(true);
    expect(tiles.has('23,13')).toBe(true);
  });

  it('includes tiles along every segment', () => {
    const tiles = pathTiles(DEFAULT_MAP);
    expect(tiles.has('3,3')).toBe(true); // first horizontal run
    expect(tiles.has('6,7')).toBe(true); // first vertical run
    expect(tiles.has('13,8')).toBe(true); // upward vertical run
    expect(tiles.has('16,4')).toBe(true); // middle horizontal run
    expect(tiles.has('19,9')).toBe(true); // second vertical run
    expect(tiles.has('21,13')).toBe(true); // final horizontal run
  });

  it('excludes off-path tiles', () => {
    const tiles = pathTiles(DEFAULT_MAP);
    expect(tiles.has('1,1')).toBe(false);
    expect(tiles.has('0,0')).toBe(false);
    expect(tiles.has('12,12')).toBe(false);
  });
});

describe('isBuildable', () => {
  it('is false on path tiles', () => {
    expect(isBuildable(DEFAULT_MAP, 3, 3)).toBe(false);
    expect(isBuildable(DEFAULT_MAP, 6, 7)).toBe(false);
    expect(isBuildable(DEFAULT_MAP, 0, 3)).toBe(false);
    expect(isBuildable(DEFAULT_MAP, 23, 13)).toBe(false);
  });

  it('is false outside the map', () => {
    expect(isBuildable(DEFAULT_MAP, -1, 5)).toBe(false);
    expect(isBuildable(DEFAULT_MAP, 5, -1)).toBe(false);
    expect(isBuildable(DEFAULT_MAP, 24, 5)).toBe(false);
    expect(isBuildable(DEFAULT_MAP, 5, 16)).toBe(false);
  });

  it('is true on an inside, off-path tile', () => {
    expect(isBuildable(DEFAULT_MAP, 1, 1)).toBe(true);
    expect(isBuildable(DEFAULT_MAP, 12, 12)).toBe(true);
  });

  it('stays open on a tile exactly 1 tile from a straight segment', () => {
    // (3, 2) sits directly above the first straight run along y = 3.
    expect(distanceToRoute(DEFAULT_MAP, 3, 2)).toBeCloseTo(1, 12);
    expect(isBuildable(DEFAULT_MAP, 3, 2)).toBe(true);
  });

  it('blocks tiles inside a rounded corner', () => {
    // The corner at (6, 3) is cut by a 2 tile arc, so (5, 5) falls inside it.
    expect(distanceToRoute(DEFAULT_MAP, 5, 5)).toBeLessThan(1);
    expect(isBuildable(DEFAULT_MAP, 5, 5)).toBe(false);
    // A tile just outside the bend stays open.
    expect(isBuildable(DEFAULT_MAP, 7, 5)).toBe(true);
  });
});

describe('roundedRoute', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6, y: 6 },
    { x: 12, y: 6 },
  ];

  it('keeps the first and last waypoints', () => {
    const r = roundedRoute(square);
    expect(r[0]).toEqual({ x: 0, y: 0 });
    expect(r[r.length - 1]).toEqual({ x: 12, y: 6 });
    const dr = route(DEFAULT_MAP);
    expect(dr[0]).toEqual(DEFAULT_MAP.path[0]);
    expect(dr[dr.length - 1]).toEqual(DEFAULT_MAP.path[DEFAULT_MAP.path.length - 1]);
  });

  it('leaves paths with fewer than three waypoints alone', () => {
    expect(roundedRoute([])).toEqual([]);
    expect(roundedRoute([{ x: 1, y: 2 }])).toEqual([{ x: 1, y: 2 }]);
    expect(roundedRoute(square.slice(0, 2))).toEqual(square.slice(0, 2));
  });

  it('cuts every inner corner but stays on the original polyline', () => {
    const r = roundedRoute(square);
    for (const p of r) {
      expect(distanceToPolylineOf(square, p)).toBeLessThanOrEqual(2 + 1e-9);
    }
    // The corner itself is no longer on the route.
    expect(r.some((p) => p.x === 6 && p.y === 0)).toBe(false);
  });

  it('rounds a corner with an arc of the requested radius', () => {
    const r = roundedRoute(square, 2, 4);
    // The corner (6, 0) becomes an arc tangent to both segments at (4, 0) and
    // (6, 2), so the tangent points sit `radius` back from the corner.
    expect(r[1].x).toBeCloseTo(4, 9);
    expect(r[1].y).toBeCloseTo(0, 9);
    expect(r[5].x).toBeCloseTo(6, 9);
    expect(r[5].y).toBeCloseTo(2, 9);
    // Every sampled arc point is 2 tiles from the arc centre (4, 2).
    for (const p of r.slice(1, 6)) {
      expect(Math.hypot(p.x - 4, p.y - 2)).toBeCloseTo(2, 9);
    }
  });

  it('clamps the radius to 45% of the shorter adjacent segment', () => {
    const tight = [
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 4, y: 4 },
      { x: 8, y: 4 },
    ];
    const r = roundedRoute(tight, 10, 4);
    // 45% of the 4 tile segments is 1.8, so the arc starts 1.8 tiles back.
    expect(r[1].x).toBeCloseTo(2.2, 9);
    expect(r[1].y).toBeCloseTo(0, 9);
    expect(r[5].x).toBeCloseTo(4, 9);
    expect(r[5].y).toBeCloseTo(1.8, 9);
  });

  it('is shorter than the sharp polyline', () => {
    expect(polylineLength(roundedRoute(square))).toBeLessThan(polylineLength(square));
    expect(polylineLength(route(DEFAULT_MAP))).toBeLessThan(
      polylineLength(DEFAULT_MAP.path),
    );
  });

  it('spaces consecutive points closely enough to look smooth', () => {
    const r = route(DEFAULT_MAP);
    let worst = 0;
    for (let i = 0; i < r.length - 1; i++) {
      worst = Math.max(worst, Math.hypot(r[i + 1].x - r[i].x, r[i + 1].y - r[i].y));
    }
    // The longest stretch is still a straight run between two corners.
    expect(worst).toBeLessThan(6);
    // Inside a bend (the first arc, points 1 to 11) the chords are small.
    const bend = r.slice(1, 12);
    expect(bend).toHaveLength(11);
    for (let i = 0; i < bend.length - 1; i++) {
      const step = Math.hypot(bend[i + 1].x - bend[i].x, bend[i + 1].y - bend[i].y);
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(0.5);
    }
  });

  it('is cached per map object', () => {
    expect(route(DEFAULT_MAP)).toBe(route(DEFAULT_MAP));
  });
});

/** Distance from a point to a polyline, used only by the tests above. */
function distanceToPolylineOf(
  pts: Array<{ x: number; y: number }>,
  p: { x: number; y: number },
): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    let t = 0;
    if (lenSq > 0) t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq;
    t = Math.min(1, Math.max(0, t));
    best = Math.min(best, Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t)));
  }
  return best;
}

describe('positionAt', () => {
  it('positionAt(0) is the path start', () => {
    expect(positionAt(DEFAULT_MAP, 0)).toEqual({ x: 0, y: 3 });
  });

  it('is already turning at a cut corner', () => {
    // The old sharp path had (6, 4) at distance 7; the arc is cut before it.
    const p = positionAt(DEFAULT_MAP, 7);
    expect(p.x).toBeGreaterThan(4);
    expect(p.y).toBeGreaterThan(3);
    expect(p.x).toBeLessThan(6);
    expect(p.y).toBeLessThan(5);
  });

  it('clamps negative distance to the start', () => {
    expect(positionAt(DEFAULT_MAP, -10)).toEqual({ x: 0, y: 3 });
  });

  it('clamps a huge distance to the end (the base)', () => {
    expect(positionAt(DEFAULT_MAP, 1_000_000)).toEqual({ x: 23, y: 13 });
    expect(positionAt(DEFAULT_MAP, pathLength(DEFAULT_MAP))).toEqual({ x: 23, y: 13 });
  });

  it('returns intermediate points on the straight runs', () => {
    expect(positionAt(DEFAULT_MAP, 3)).toEqual({ x: 3, y: 3 });
  });

  it('reaches every route point at its own distance', () => {
    const pts = route(DEFAULT_MAP);
    let d = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      d += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      const p = positionAt(DEFAULT_MAP, d);
      expect(p.x).toBeCloseTo(pts[i + 1].x, 9);
      expect(p.y).toBeCloseTo(pts[i + 1].y, 9);
    }
  });

  it('is continuous: d and d + 0.05 never jump', () => {
    const total = pathLength(DEFAULT_MAP);
    for (let d = 0; d < total; d += 0.05) {
      const a = positionAt(DEFAULT_MAP, d);
      const b = positionAt(DEFAULT_MAP, d + 0.05);
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(0.06);
    }
  });
});