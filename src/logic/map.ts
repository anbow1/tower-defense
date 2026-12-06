/** A point in tile space. All distances are in tiles. */
export interface Vec2 {
  x: number;
  y: number;
}

/**
 * The game map. `path` is a list of waypoints at tile centers; enemies walk
 * straight lines between consecutive waypoints. The last waypoint is the
 * defended base.
 */
export interface GameMap {
  width: number;
  height: number;
  path: Vec2[];
}

export const DEFAULT_MAP: GameMap = {
  width: 24,
  height: 16,
  path: [
    { x: 0, y: 3 },
    { x: 6, y: 3 },
    { x: 6, y: 11 },
    { x: 13, y: 11 },
    { x: 13, y: 4 },
    { x: 19, y: 4 },
    { x: 19, y: 13 },
    { x: 23, y: 13 },
  ],
};

/** Total length of the path, in tiles. */
export function pathLength(map: GameMap): number {
  let total = 0;
  for (let i = 0; i < map.path.length - 1; i++) {
    const a = map.path[i];
    const b = map.path[i + 1];
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/**
 * Set of "x,y" keys of every integer tile the path passes through.
 * Walks each segment tile by tile; segments are always axis-aligned.
 */
export function pathTiles(map: GameMap): Set<string> {
  const tiles = new Set<string>();
  for (let i = 0; i < map.path.length; i++) {
    const p = map.path[i];
    tiles.add(`${p.x},${p.y}`);
    if (i + 1 >= map.path.length) break;
    const q = map.path[i + 1];
    const stepX = Math.sign(q.x - p.x);
    const stepY = Math.sign(q.y - p.y);
    let cx = p.x;
    let cy = p.y;
    while (cx !== q.x || cy !== q.y) {
      cx += stepX;
      cy += stepY;
      tiles.add(`${cx},${cy}`);
    }
  }
  return tiles;
}

/** True when the tile is inside the map and NOT on the path. */
export function isBuildable(map: GameMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  return !pathTiles(map).has(`${x},${y}`);
}

/**
 * Point at `distance` tiles along the path, clamped to the start/end.
 */
export function positionAt(map: GameMap, distance: number): Vec2 {
  const { path } = map;
  if (path.length === 0) return { x: 0, y: 0 };
  if (path.length === 1) return { x: path[0].x, y: path[0].y };

  const d = Math.max(0, Math.min(distance, pathLength(map)));
  let remaining = d;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (remaining <= segLen || i === path.length - 2) {
      const t = segLen === 0 ? 0 : remaining / segLen;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remaining -= segLen;
  }
  // Unreachable, kept for type safety.
  const last = path[path.length - 1];
  return { x: last.x, y: last.y };
}