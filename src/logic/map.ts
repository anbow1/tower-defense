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

/** Distance from point (px, py) to the segment (ax, ay)-(bx, by). */
function pointSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const apx = px - ax;
  const apy = py - ay;
  const lenSq = abx * abx + aby * aby;
  let t = 0;
  if (lenSq > 0) t = (apx * abx + apy * aby) / lenSq;
  t = Math.min(1, Math.max(0, t));
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t));
}

/** Shortest distance from (px, py) to the polyline through `pts`. */
function distanceToPolyline(pts: Vec2[], px: number, py: number): number {
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) return Math.hypot(px - pts[0].x, py - pts[0].y);
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pointSegmentDistance(px, py, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Replace every inner waypoint of `path` with a circular arc of `radius` tiles
 * tangent to both neighbouring segments, sampled with `segmentsPerCorner`
 * intervals. The first and last waypoints are kept as they are.
 *
 * The radius is clamped so the arc never runs past the end of a neighbouring
 * segment: at most 45% of the shorter one, and at most the tangent length
 * `tan(halfAngle) * minLength` the corner geometry allows.
 */
export function roundedRoute(path: Vec2[], radius = 2, segmentsPerCorner = 10): Vec2[] {
  if (path.length < 3) return path.map((p) => ({ x: p.x, y: p.y }));

  const out: Vec2[] = [{ x: path[0].x, y: path[0].y }];
  for (let i = 1; i < path.length - 1; i++) {
    const prev = path[i - 1];
    const cur = path[i];
    const next = path[i + 1];
    const inLen = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const outLen = Math.hypot(next.x - cur.x, next.y - cur.y);
    if (inLen === 0 || outLen === 0) {
      out.push({ x: cur.x, y: cur.y });
      continue;
    }
    // Unit vectors from the corner back along each segment.
    const ux = (prev.x - cur.x) / inLen;
    const uy = (prev.y - cur.y) / inLen;
    const vx = (next.x - cur.x) / outLen;
    const vy = (next.y - cur.y) / outLen;

    const dot = Math.min(1, Math.max(-1, ux * vx + uy * vy));
    const theta = Math.acos(dot);
    // Collinear (no real corner) or a hairpin the arc cannot fit.
    if (theta < 1e-6 || theta > Math.PI - 1e-6) {
      out.push({ x: cur.x, y: cur.y });
      continue;
    }

    const half = theta / 2;
    const minLen = Math.min(inLen, outLen);
    const r = Math.min(radius, 0.45 * minLen, Math.tan(half) * minLen);
    if (r <= 0) {
      out.push({ x: cur.x, y: cur.y });
      continue;
    }

    // Arc centre: on the bisector, `r / sin(half)` from the corner.
    const bx = ux + vx;
    const by = uy + vy;
    const bl = Math.hypot(bx, by);
    const cx = cur.x + (bx / bl) * (r / Math.sin(half));
    const cy = cur.y + (by / bl) * (r / Math.sin(half));

    const a0 = Math.atan2(cur.y + uy * r - cy, cur.x + ux * r - cx);
    const a1 = Math.atan2(cur.y + vy * r - cy, cur.x + vx * r - cx);
    // Always take the short way round; the arc is never more than 180 degrees.
    let sweep = a1 - a0;
    while (sweep > Math.PI) sweep -= Math.PI * 2;
    while (sweep < -Math.PI) sweep += Math.PI * 2;

    const steps = Math.max(1, Math.floor(segmentsPerCorner));
    for (let k = 0; k <= steps; k++) {
      const a = a0 + (sweep * k) / steps;
      out.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
  }
  const last = path[path.length - 1];
  out.push({ x: last.x, y: last.y });
  return out;
}

const routeCache = new WeakMap<GameMap, Vec2[]>();

/**
 * The walked road: `map.path` with its corners rounded, cached per map object.
 * Enemies and every visual that follows the road use this.
 */
export function route(map: GameMap): Vec2[] {
  const cached = routeCache.get(map);
  if (cached) return cached;
  const built = roundedRoute(map.path);
  routeCache.set(map, built);
  return built;
}

/** Total length of the walked route, in tiles. */
export function pathLength(map: GameMap): number {
  const pts = route(map);
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/**
 * Set of "x,y" keys of every integer tile the path passes through. Walks the
 * raw axis-aligned waypoints tile by tile, so it is unaffected by the corner
 * rounding in `route` (which only ever cuts a corner off).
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

/**
 * Distance in tiles from a point to the walked route (its rounded polyline).
 * Used to keep towers off the widened road around corners.
 */
export function distanceToRoute(map: GameMap, x: number, y: number): number {
  return distanceToPolyline(route(map), x, y);
}

/**
 * True when the tile is inside the map, not on the path, and not hugging the
 * rounded route: a tile centre less than 1 tile from the route is blocked too,
 * so the wider road stays clear of towers on its bends.
 */
export function isBuildable(map: GameMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  if (pathTiles(map).has(`${x},${y}`)) return false;
  return !(distanceToRoute(map, x, y) < 1.0);
}

/**
 * Point at `distance` tiles along the route, clamped to the start/end.
 */
export function positionAt(map: GameMap, distance: number): Vec2 {
  const pts = route(map);
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y };

  const total = pathLength(map);
  const d = Math.max(0, Math.min(distance, total));
  // The ends are returned exactly: walking the arc chords cannot land precisely
  // on the first or last waypoint.
  if (d <= 0) return { x: pts[0].x, y: pts[0].y };
  if (d >= total) {
    const last = pts[pts.length - 1];
    return { x: last.x, y: last.y };
  }
  let remaining = d;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (remaining <= segLen || i === pts.length - 2) {
      const t = segLen === 0 ? 0 : remaining / segLen;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    remaining -= segLen;
  }
  // Unreachable, kept for type safety.
  const last = pts[pts.length - 1];
  return { x: last.x, y: last.y };
}