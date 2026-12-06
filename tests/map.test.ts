import { describe, it, expect } from 'vitest';
import {
  DEFAULT_MAP,
  pathLength,
  pathTiles,
  isBuildable,
  positionAt,
} from '../src/logic/map';

describe('DEFAULT_MAP', () => {
  it('is 24x16 with the expected waypoints', () => {
    expect(DEFAULT_MAP.width).toBe(24);
    expect(DEFAULT_MAP.height).toBe(16);
    expect(DEFAULT_MAP.path[0]).toEqual({ x: 0, y: 3 });
    expect(DEFAULT_MAP.path[DEFAULT_MAP.path.length - 1]).toEqual({ x: 23, y: 13 });
  });

  it('pathLength equals the sum of segment lengths (47)', () => {
    expect(pathLength(DEFAULT_MAP)).toBe(6 + 8 + 7 + 7 + 6 + 9 + 4);
    expect(pathLength(DEFAULT_MAP)).toBe(47);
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
});

describe('positionAt', () => {
  it('positionAt(0) is the path start', () => {
    expect(positionAt(DEFAULT_MAP, 0)).toEqual({ x: 0, y: 3 });
  });

  it('positionAt(7) is (6,4)', () => {
    expect(positionAt(DEFAULT_MAP, 7)).toEqual({ x: 6, y: 4 });
  });

  it('clamps negative distance to the start', () => {
    expect(positionAt(DEFAULT_MAP, -10)).toEqual({ x: 0, y: 3 });
  });

  it('clamps a huge distance to the end (the base)', () => {
    expect(positionAt(DEFAULT_MAP, 1_000_000)).toEqual({ x: 23, y: 13 });
    expect(positionAt(DEFAULT_MAP, pathLength(DEFAULT_MAP))).toEqual({ x: 23, y: 13 });
  });

  it('returns intermediate points on segments', () => {
    expect(positionAt(DEFAULT_MAP, 3)).toEqual({ x: 3, y: 3 });
    expect(positionAt(DEFAULT_MAP, 14)).toEqual({ x: 6, y: 11 });
  });
});