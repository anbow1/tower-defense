import { BARBED_WIRE, TOWERS } from './data';
import { isBuildable, pathTiles } from './map';
import type { GameMap } from './map';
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

/** Owns every tower and barbed wire on the map, and hands out their ids. */
export class Buildings {
  towers: Tower[] = [];
  wires: Wire[] = [];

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
}