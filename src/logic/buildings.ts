import { BARBED_WIRE, SANDBAG_WALL, TOWERS } from './data';
import { distanceToRoute, isBuildable, pathTiles } from './map';
import type { GameMap, Vec2 } from './map';
import type { TowerKind, TowerLevelStats } from './types';
import type { Wallet } from './economy';

export interface Tower {
  id: number;
  kind: TowerKind;
  x: number;
  y: number;
  /** 0-based index into TOWERS[kind].levels. */
  level: number;
  /** Seconds until the tower can fire again. */
  cooldown: number;
  /** Points spent on this tower, base price plus all upgrades. */
  invested: number;
  kills: number;
  /** Current hit points. */
  hp: number;
  /** Hit points at full health for the current level. */
  maxHp: number;
  /** True once hp has reached 0; the tower stops firing until repaired. */
  destroyed: boolean;
  /** Bazooka anti-tank shots left this wave; 0 for towers without one. */
  bazookaShots: number;
  /** Seconds until the bazooka can fire again. */
  bazookaCooldown: number;
}

export interface Wire {
  id: number;
  x: number;
  y: number;
  hp: number;
}

/** The four edges of a tile, named after the direction they face. */
export type WallSide = 'N' | 'E' | 'S' | 'W';

/**
 * A sandbag wall standing on one edge of a tile.
 *
 * Walls are stored on the CANONICAL side only: 'N' of tile (x, y) is the edge
 * at y - 0.5 running from (x - 0.5, y - 0.5) to (x + 0.5, y - 0.5); 'W' is the
 * edge at x - 0.5 running from (x - 0.5, y - 0.5) to (x - 0.5, y + 0.5).
 * 'E' of (x, y) is 'W' of (x + 1, y) and 'S' of (x, y) is 'N' of (x, y + 1),
 * so an edge offered from either side lands on the same record.
 */
export interface Wall {
  id: number;
  x: number;
  y: number;
  /** Canonical side only: 'N' or 'W'. */
  side: 'N' | 'W';
  hp: number;
  maxHp: number;
  /** True once hp reached 0. Rubble stays in place and can be repaired, but
   *  it no longer stops fire. */
  destroyed: boolean;
  /** Points spent on this wall, its base price. */
  invested: number;
}

/** Fraction of the invested points a player gets back when selling. */
export const SELL_REFUND_RATE = 0.6;

/** Fraction of the invested points charged for a fully destroyed tower's repair;
 *  1.0 means a full repair costs as much as building the tower from scratch. */
export const REPAIR_COST_RATE = 1.0;

/** Points to fully repair a tower. 0 when it is already at full health. */
export function repairCost(tower: Tower): number {
  if (tower.hp >= tower.maxHp) return 0;
  const fraction = 1 - tower.hp / tower.maxHp;
  return Math.max(1, Math.ceil(tower.invested * REPAIR_COST_RATE * fraction));
}

/** Stats of a tower's current level. */
export function towerStats(tower: Tower): TowerLevelStats {
  const levels = TOWERS[tower.kind].levels;
  return levels[Math.max(0, Math.min(tower.level, levels.length - 1))];
}

/**
 * The canonical record of the edge of tile (`x`, `y`) named by `side`. 'E' and
 * 'S' shift onto the neighbouring tile so that one physical edge always has
 * one key.
 */
export function canonicalEdge(
  x: number,
  y: number,
  side: WallSide,
): { x: number; y: number; side: 'N' | 'W' } {
  if (side === 'E') return { x: x + 1, y, side: 'W' };
  if (side === 'S') return { x, y: y + 1, side: 'N' };
  return { x, y, side };
}

/** The two ends of a wall's edge, in tile space. */
export function wallSegment(wall: { x: number; y: number; side: 'N' | 'W' }): {
  a: Vec2;
  b: Vec2;
} {
  if (wall.side === 'N') {
    return {
      a: { x: wall.x - 0.5, y: wall.y - 0.5 },
      b: { x: wall.x + 0.5, y: wall.y - 0.5 },
    };
  }
  return {
    a: { x: wall.x - 0.5, y: wall.y - 0.5 },
    b: { x: wall.x - 0.5, y: wall.y + 0.5 },
  };
}

/** Fraction of the invested points charged for a wall's repair; a wreck costs
 *  75% of what the sandbags cost, less than rebuilding a tower. */
export const WALL_REPAIR_RATE = 0.75;

/** Points to fully repair a wall. 0 when it is already at full health. */
export function wallRepairCost(wall: Wall): number {
  if (wall.hp >= wall.maxHp) return 0;
  const fraction = 1 - wall.hp / wall.maxHp;
  return Math.max(1, Math.ceil(wall.invested * WALL_REPAIR_RATE * fraction));
}

/**
 * Where segments `a1a2` and `b1b2` cross, or null when they do not. Touching
 * at a single endpoint counts as a crossing; collinear overlaps do not, there
 * is no single point to report.
 */
function segmentIntersection(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): Vec2 | null {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;
  const denominator = rx * sy - ry * sx;
  if (denominator === 0) return null;

  const qx = b1.x - a1.x;
  const qy = b1.y - a1.y;
  const t = (qx * sy - qy * sx) / denominator;
  const u = (qx * ry - qy * rx) / denominator;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;

  return { x: a1.x + rx * t, y: a1.y + ry * t };
}

/**
 * The wall that stops a shot from `from` to `to`: the standing wall whose edge
 * the line crosses closest to the shooter, with that crossing point. Rubble is
 * no obstacle and walls the line misses are ignored. Null for a clear shot.
 */
export function blockingWall(
  walls: Wall[],
  from: Vec2,
  to: Vec2,
): { wall: Wall; point: Vec2 } | null {
  let best: { wall: Wall; point: Vec2 } | null = null;
  let bestDistance = Infinity;

  for (const wall of walls) {
    if (wall.destroyed) continue;
    const { a, b } = wallSegment(wall);
    const point = segmentIntersection(from, to, a, b);
    if (!point) continue;
    const distance = Math.hypot(point.x - from.x, point.y - from.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { wall, point };
    }
  }

  return best;
}

/** Owns every tower, barbed wire and sandbag wall on the map, and hands out their ids. */
export class Buildings {
  towers: Tower[] = [];
  wires: Wire[] = [];
  walls: Wall[] = [];

  private readonly map: GameMap;
  private nextId = 1;

  constructor(map: GameMap) {
    this.map = map;
  }

  towerAt(x: number, y: number): Tower | undefined {
    return this.towers.find((t) => t.x === x && t.y === y);
  }

  wireAt(x: number, y: number): Wire | undefined {
    return this.wires.find((w) => w.x === x && w.y === y);
  }

  /** True for a whole tile inside the map, off the path, with no tower on it. */
  canPlaceTower(x: number, y: number): boolean {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    if (!isBuildable(this.map, x, y)) return false;
    return this.towerAt(x, y) === undefined;
  }

  /** Buy a tower at level 0. Returns null when the spot or the wallet says no. */
  placeTower(kind: TowerKind, x: number, y: number, wallet: Wallet): Tower | null {
    if (!this.canPlaceTower(x, y)) return null;
    const cost = TOWERS[kind].levels[0].cost;
    if (!wallet.spend(cost)) return null;

    const tower: Tower = {
      id: this.nextId++,
      kind,
      x,
      y,
      level: 0,
      cooldown: 0,
      invested: cost,
      kills: 0,
      hp: TOWERS[kind].levels[0].hp,
      maxHp: TOWERS[kind].levels[0].hp,
      destroyed: false,
      // A freshly built squad arrives with a full bazooka load.
      bazookaShots: TOWERS[kind].levels[0].bazooka?.shotsPerWave ?? 0,
      bazookaCooldown: 0,
    };
    this.towers.push(tower);
    return tower;
  }

  /** Cost of the next level, or null when the tower is already at max level. */
  upgradeCost(tower: Tower): number | null {
    const next = TOWERS[tower.kind].levels[tower.level + 1];
    return next ? next.cost : null;
  }

  /** Pay for the next level. Returns false without spending when unaffordable or destroyed. */
  upgradeTower(tower: Tower, wallet: Wallet): boolean {
    if (tower.destroyed) return false;
    const cost = this.upgradeCost(tower);
    if (cost === null) return false;
    if (!wallet.spend(cost)) return false;
    const oldMax = tower.maxHp;
    tower.level += 1;
    tower.invested += cost;
    // Upgrading adds the new armour on top; it does not heal existing damage.
    const newMax = towerStats(tower).hp;
    tower.maxHp = newMax;
    tower.hp += newMax - oldMax;
    // The upgraded squad is rearmed to the full load of its new level.
    tower.bazookaShots = towerStats(tower).bazooka?.shotsPerWave ?? 0;
    return true;
  }

  /** Refill every tower's bazooka to its level's shots per wave (a new wave). */
  reloadBazookas(): void {
    for (const tower of this.towers) {
      tower.bazookaShots = towerStats(tower).bazooka?.shotsPerWave ?? 0;
    }
  }

  /** Pay to restore a tower to full health. False when nothing to repair or unaffordable. */
  repairTower(tower: Tower, wallet: Wallet): boolean {
    const cost = repairCost(tower);
    if (cost === 0) return false;
    if (!wallet.spend(cost)) return false;
    tower.hp = tower.maxHp;
    tower.destroyed = false;
    return true;
  }

  /** Hit a tower for `amount`. Returns true when this hit destroyed it. */
  damageTower(tower: Tower, amount: number): boolean {
    if (amount <= 0 || tower.destroyed) return false;
    tower.hp -= amount;
    if (tower.hp > 0) return false;
    tower.hp = 0;
    tower.destroyed = true;
    return true;
  }

  sellValue(tower: Tower): number {
    if (tower.destroyed) return Math.floor(tower.invested * SELL_REFUND_RATE * 0.5);
    return Math.floor(tower.invested * SELL_REFUND_RATE);
  }

  /** Sell a tower back to the player and return the points earned. */
  sellTower(tower: Tower, wallet: Wallet): number {
    const index = this.towers.indexOf(tower);
    if (index === -1) return 0;
    this.towers.splice(index, 1);
    const value = this.sellValue(tower);
    wallet.earn(value);
    return value;
  }

  /**
   * True for an inside path tile that is not an endpoint waypoint and has no
   * wire on it yet. Wire is only ever placed on the path.
   */
  canPlaceWire(x: number, y: number): boolean {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) return false;
    if (!pathTiles(this.map).has(`${x},${y}`)) return false;
    const first = this.map.path[0];
    const last = this.map.path[this.map.path.length - 1];
    if (first && x === first.x && y === first.y) return false;
    if (last && x === last.x && y === last.y) return false;
    return this.wireAt(x, y) === undefined;
  }

  /** Lay barbed wire on the path. Returns null when the spot or wallet says no. */
  placeWire(x: number, y: number, wallet: Wallet): Wire | null {
    if (!this.canPlaceWire(x, y)) return null;
    if (!wallet.spend(BARBED_WIRE.cost)) return null;

    const wire: Wire = { id: this.nextId++, x, y, hp: BARBED_WIRE.hp };
    this.wires.push(wire);
    return wire;
  }

  damageWire(wire: Wire, amount: number): void {
    if (amount <= 0) return;
    wire.hp -= amount;
    if (wire.hp <= 0) this.removeWire(wire);
  }

  removeWire(wire: Wire): void {
    const index = this.wires.indexOf(wire);
    if (index !== -1) this.wires.splice(index, 1);
  }

  /** The wall standing on that edge, from whichever side of it the caller is. */
  wallAt(x: number, y: number, side: WallSide): Wall | undefined {
    const edge = canonicalEdge(x, y, side);
    return this.walls.find((w) => w.x === edge.x && w.y === edge.y && w.side === edge.side);
  }

  /**
   * True for an edge a wall may stand on. The edge itself has to sit inside the
   * map (at least one of the two tiles it touches does), neither touching tile
   * may be road, and the edge has to stay clear of the widened road around the
   * corners. Rubble already on the edge blocks a new one; a tower in the middle
   * of a tile does not, since a wall sits on the edge.
   */
  canPlaceWall(x: number, y: number, side: WallSide): boolean {
    if (!Number.isInteger(x) || !Number.isInteger(y)) return false;
    const edge = canonicalEdge(x, y, side);

    const neighbours: Vec2[] =
      edge.side === 'N'
        ? [
            { x: edge.x, y: edge.y },
            { x: edge.x, y: edge.y - 1 },
          ]
        : [
            { x: edge.x, y: edge.y },
            { x: edge.x - 1, y: edge.y },
          ];

    const road = pathTiles(this.map);
    let inside = false;
    for (const tile of neighbours) {
      const inMap =
        tile.x >= 0 && tile.y >= 0 && tile.x < this.map.width && tile.y < this.map.height;
      if (inMap) inside = true;
      if (road.has(`${tile.x},${tile.y}`)) return false;
    }
    if (!inside) return false;

    // The edge midpoint, not the tile centre, is what the wall occupies.
    const mx = edge.side === 'N' ? edge.x : edge.x - 0.5;
    const my = edge.side === 'N' ? edge.y - 0.5 : edge.y;
    if (distanceToRoute(this.map, mx, my) < 1.0) return false;

    return this.wallAt(x, y, side) === undefined;
  }

  /** Raise a sandbag wall on that edge. Null when the edge or the wallet says no. */
  placeWall(x: number, y: number, side: WallSide, wallet: Wallet): Wall | null {
    if (!this.canPlaceWall(x, y, side)) return null;
    if (!wallet.spend(SANDBAG_WALL.cost)) return null;

    const edge = canonicalEdge(x, y, side);
    const wall: Wall = {
      id: this.nextId++,
      x: edge.x,
      y: edge.y,
      side: edge.side,
      hp: SANDBAG_WALL.hp,
      maxHp: SANDBAG_WALL.hp,
      destroyed: false,
      invested: SANDBAG_WALL.cost,
    };
    this.walls.push(wall);
    return wall;
  }

  /** Hit a wall for `amount`. Returns true when this hit destroyed it. */
  damageWall(wall: Wall, amount: number): boolean {
    if (amount <= 0 || wall.destroyed) return false;
    wall.hp -= amount;
    if (wall.hp > 0) return false;
    wall.hp = 0;
    wall.destroyed = true;
    return true;
  }

  /**
   * Pay to restore a wall to full health, rubble included. False without
   * spending when there is nothing to repair or the wallet is short.
   */
  repairWall(wall: Wall, wallet: Wallet): boolean {
    const cost = wallRepairCost(wall);
    if (cost === 0) return false;
    if (!wallet.spend(cost)) return false;
    wall.hp = wall.maxHp;
    wall.destroyed = false;
    return true;
  }

  /** Points earned for a wall: half rate once it is rubble. */
  wallSellValue(wall: Wall): number {
    if (wall.destroyed) return Math.floor(wall.invested * SELL_REFUND_RATE * 0.5);
    return Math.floor(wall.invested * SELL_REFUND_RATE);
  }

  /** Sell a wall back to the player, rubble included, and return the points earned. */
  sellWall(wall: Wall, wallet: Wallet): number {
    const index = this.walls.indexOf(wall);
    if (index === -1) return 0;
    this.walls.splice(index, 1);
    const value = this.wallSellValue(wall);
    wallet.earn(value);
    return value;
  }
}