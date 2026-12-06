import { repairCost, wallRepairCost } from '../logic/buildings';
import type { Tower, Wall, WallSide } from '../logic/buildings';
import { BARBED_WIRE, SANDBAG_WALL, TOWERS } from '../logic/data';
import type { Game } from '../logic/game';
import { ROCKET_COST } from '../logic/strike';
import type { TowerKind } from '../logic/types';

/** What the mouse is currently building: a tower kind, wire, wall, or nothing. */
export type Tool = TowerKind | 'wire' | 'wall' | null;

/** The four edges a wall can be placed on, in rotation order. */
const WALL_SIDES: readonly WallSide[] = ['N', 'E', 'S', 'W'];

/** What the renderer should draw on the hovered tile. */
export interface Preview {
  x: number;
  y: number;
  valid: boolean;
  cost: number;
  /** Range in tiles; 0 for wire, walls and "no tool". */
  range: number;
  /** Set for the wall tool: the edge the ghost wall would stand on. */
  side?: WallSide;
}

/** Tower tools in hotbar order (Digit1..Digit4, then Digit6 for the rocket). */
const TOWER_TOOLS: readonly TowerKind[] = ['mg', 'mortar', 'atGun', 'howitzer', 'rocket'];

/**
 * Points still needed to bring every wall back to full health, for the HUD's
 * "Repair walls" button.
 */
export function damagedWallsCost(game: Game): number {
  let total = 0;
  for (const wall of game.buildings.walls) total += wallRepairCost(wall);
  return total;
}

// Hotkeys: Digit1..Digit4 pick TOWER_TOOLS[0..3], Digit5 the wire,
// Digit6 the rocket launcher, Digit7 the infantry squad and Digit8 the
// sandbag wall.

/** How long an armed sell stays valid, in milliseconds of wall clock. */
const SELL_CONFIRM_MS = 3000;

/**
 * Turns mouse clicks and key presses into game actions: building, upgrading,
 * repairing, selling, selecting and starting waves. Pure logic, no DOM, no
 * three.js, so it is unit-testable.
 */
export class BuildController {
  tool: Tool = null;
  selectedTowerId: number | null = null;
  /** Edge the wall tool places on; R rotates it N -> E -> S -> W. */
  wallSide: WallSide = 'N';
  selectedWallId: number | null = null;

  /** True while the player is picking the spot for the loaded V2 rocket. */
  strikeAiming = false;

  /** Tower whose sell is armed, waiting for a second confirmation. */
  pendingSellId: number | null = null;
  /** When `pendingSellId` was armed, in `now()` units (milliseconds). */
  pendingSellTime = 0;

  private readonly game: Game;
  /** Wall clock in ms; injectable so tests can age the confirmation window. */
  private readonly now: () => number;

  constructor(game: Game, now: () => number = () => Date.now()) {
    this.game = game;
    this.now = now;
  }

  /** Pick a tool for the mouse. Clears any selection and the V2 aim. */
  selectTool(tool: Tool): void {
    this.tool = tool;
    this.selectedTowerId = null;
    this.selectedWallId = null;
    this.strikeAiming = false;
    this.clearPendingSell();
  }

  /** Drop the current tool, selection and V2 aim. The rocket stays loaded. */
  cancel(): void {
    this.tool = null;
    this.selectedTowerId = null;
    this.selectedWallId = null;
    this.strikeAiming = false;
    this.clearPendingSell();
  }

  /**
   * Start picking a spot for the loaded V2 rocket. The next left click fires
   * at that tile; Esc or a right click drops the aim and keeps the rocket.
   * Returns a short HUD message.
   */
  beginStrikeAim(): string {
    if (!this.game.rocketLoaded) return 'No rocket loaded';
    this.strikeAiming = true;
    this.tool = null;
    this.selectedTowerId = null;
    this.selectedWallId = null;
    this.clearPendingSell();
    return 'Pick a target for the V2';
  }

  /** Buy one V2 rocket. Returns a short HUD message. */
  buyRocket(): string {
    if (this.game.rocketLoaded) return 'Rocket already loaded';
    if (!this.game.wallet.canAfford(ROCKET_COST)) return 'Not enough points';
    if (!this.game.buyRocket()) return 'Not enough points';
    return `V2 rocket loaded -${ROCKET_COST}`;
  }

  /** True while the selected tower's or wall's sell is armed and within the window. */
  isSellPending(): boolean {
    return this.sellArmed(this.selectedTowerId) || this.sellArmed(this.selectedWallId);
  }

  /** Whether a sell for tower `id` was armed recently enough to confirm. */
  private sellArmed(id: number | null): boolean {
    return (
      id !== null &&
      this.pendingSellId === id &&
      this.now() - this.pendingSellTime < SELL_CONFIRM_MS
    );
  }

  private clearPendingSell(): void {
    this.pendingSellId = null;
    this.pendingSellTime = 0;
  }

  /**
   * The tower the player selected, or undefined when nothing is selected or
   * the selected tower was sold (which also clears the stored id).
   */
  selectedTower(): Tower | undefined {
    if (this.selectedTowerId === null) return undefined;
    const tower = this.game.buildings.towers.find((t) => t.id === this.selectedTowerId);
    if (!tower) {
      this.selectedTowerId = null;
      return undefined;
    }
    return tower;
  }

  /**
   * The wall the player selected, or undefined when nothing is selected or the
   * wall was sold (which also clears the stored id).
   */
  selectedWall(): Wall | undefined {
    if (this.selectedWallId === null) return undefined;
    const wall = this.game.buildings.walls.find((w) => w.id === this.selectedWallId);
    if (!wall) {
      this.selectedWallId = null;
      return undefined;
    }
    return wall;
  }

  /** Preview for building at tile (x, y); null when no tool is selected. */
  preview(x: number, y: number): Preview | null {
    if (this.tool === null) return null;
    if (this.tool === 'wire') {
      return {
        x,
        y,
        valid: this.game.buildings.canPlaceWire(x, y) && this.game.wallet.canAfford(BARBED_WIRE.cost),
        cost: BARBED_WIRE.cost,
        range: 0,
      };
    }
    if (this.tool === 'wall') {
      return {
        x,
        y,
        side: this.wallSide,
        valid:
          this.game.buildings.canPlaceWall(x, y, this.wallSide) &&
          this.game.wallet.canAfford(SANDBAG_WALL.cost),
        cost: SANDBAG_WALL.cost,
        range: 0,
      };
    }
    const level0 = TOWERS[this.tool].levels[0];
    return {
      x,
      y,
      valid:
        this.game.buildings.canPlaceTower(x, y) && this.game.wallet.canAfford(level0.cost),
      cost: level0.cost,
      range: level0.range,
    };
  }

  /**
   * Left click on tile (x, y). Returns a short HUD message, '' when nothing
   * happened. With a tool the tool stays active so the player can build
   * several; without a tool the click selects or deselects a tower.
   */
  click(x: number, y: number): string {
    // While aiming, the click is the V2 target and nothing else.
    if (this.strikeAiming) {
      this.strikeAiming = false;
      if (!this.game.fireRocket(x, y)) return 'No rocket loaded';
      return 'V2 rocket away!';
    }
    if (this.tool === 'wire') {
      if (!this.game.buildings.canPlaceWire(x, y)) return 'Cannot build here';
      if (!this.game.wallet.canAfford(BARBED_WIRE.cost)) return 'Not enough points';
      const wire = this.game.buildWire(x, y);
      if (wire) this.clearPendingSell();
      return wire ? 'Barbed wire placed' : 'Cannot build here';
    }
    if (this.tool === 'wall') {
      if (this.game.buildings.wallAt(x, y, this.wallSide)) return 'Wall already there';
      if (!this.game.buildings.canPlaceWall(x, y, this.wallSide)) return 'Cannot build here';
      if (!this.game.wallet.canAfford(SANDBAG_WALL.cost)) return 'Not enough points';
      const wall = this.game.buildWall(x, y, this.wallSide);
      if (wall) this.clearPendingSell();
      return wall ? 'Sandbag wall placed' : 'Cannot build here';
    }
    if (this.tool !== null) {
      if (!this.game.buildings.canPlaceTower(x, y)) return 'Cannot build here';
      const cost = TOWERS[this.tool].levels[0].cost;
      if (!this.game.wallet.canAfford(cost)) return 'Not enough points';
      const tower = this.game.buildTower(this.tool, x, y);
      if (tower) this.clearPendingSell();
      return tower ? `Built ${TOWERS[this.tool].name}` : 'Cannot build here';
    }
    // No tool: a tower on the tile wins, else a wall on one of its four edges.
    const tower = this.game.buildings.towerAt(x, y);
    const towerId = tower ? tower.id : null;
    const wall = tower ? undefined : this.wallOnEdges(x, y);
    const wallId = wall ? wall.id : null;
    // Selecting something different (or nothing) drops any armed sell.
    if (towerId !== this.selectedTowerId || wallId !== this.selectedWallId) {
      this.clearPendingSell();
    }
    this.selectedTowerId = towerId;
    this.selectedWallId = wallId;
    return '';
  }

  /**
   * The wall on any of the four edges of tile (x, y), preferring the most
   * damaged one (lowest hp/maxHp). Undefined when no edge has a wall.
   */
  private wallOnEdges(x: number, y: number): Wall | undefined {
    const sides: WallSide[] = ['N', 'E', 'S', 'W'];
    let best: Wall | undefined;
    let bestRatio = Infinity;
    for (const side of sides) {
      const wall = this.game.buildings.wallAt(x, y, side);
      if (!wall) continue;
      const ratio = wall.hp / wall.maxHp;
      if (ratio < bestRatio) {
        bestRatio = ratio;
        best = wall;
      }
    }
    return best;
  }

  /** Upgrade the selected tower. '' when nothing is selected. */
  upgradeSelected(): string {
    const tower = this.selectedTower();
    if (!tower) return '';
    if (tower.destroyed) return 'Repair it first';
    const cost = this.game.buildings.upgradeCost(tower);
    if (cost === null) return 'Max level';
    if (!this.game.wallet.canAfford(cost)) return 'Not enough points';
    if (!this.game.upgradeTower(tower)) return 'Not enough points';
    this.clearPendingSell();
    return `Upgraded to level ${tower.level + 1}`;
  }

  /** Repair the selected tower or wall. '' when nothing is selected. */
  repairSelected(): string {
    const tower = this.selectedTower();
    if (tower) {
      const cost = repairCost(tower);
      if (cost === 0) return 'Nothing to repair';
      if (!this.game.repairTower(tower)) return 'Not enough points';
      this.clearPendingSell();
      return `Repaired for ${cost}`;
    }
    const wall = this.selectedWall();
    if (!wall) return '';
    const cost = wallRepairCost(wall);
    if (cost === 0) return 'Nothing to repair';
    if (!this.game.repairWall(wall)) return 'Not enough points';
    this.clearPendingSell();
    return `Repaired for ${cost}`;
  }

  /**
   * Sell the selected tower or wall. The first call only arms the sell and
   * asks the player to confirm; a second call on the same one within
   * `SELL_CONFIRM_MS` sells it and clears the selection. '' when none selected.
   */
  sellSelected(): string {
    const tower = this.selectedTower();
    if (tower) {
      if (!this.sellArmed(tower.id)) {
        this.pendingSellId = tower.id;
        this.pendingSellTime = this.now();
        return `Press X again to sell for ${this.game.buildings.sellValue(tower)}`;
      }
      const value = this.game.sellTower(tower);
      this.clearPendingSell();
      if (value <= 0) return '';
      this.selectedTowerId = null;
      return `Sold for ${value}`;
    }
    const wall = this.selectedWall();
    if (!wall) return '';
    if (!this.sellArmed(wall.id)) {
      this.pendingSellId = wall.id;
      this.pendingSellTime = this.now();
      return `Press X again to sell for ${this.game.buildings.wallSellValue(wall)}`;
    }
    const value = this.game.sellWall(wall);
    this.clearPendingSell();
    if (value <= 0) return '';
    this.selectedWallId = null;
    return `Sold for ${value}`;
  }

  /**
   * Repair every damaged or destroyed wall, cheapest first, while the wallet
   * can pay. Returns a short HUD message.
   */
  repairAllWalls(): string {
    const damaged = this.game.buildings.walls
      .map((wall) => ({ wall, cost: wallRepairCost(wall) }))
      .filter((entry) => entry.cost > 0)
      .sort((a, b) => a.cost - b.cost);
    if (damaged.length === 0) return 'Nothing to repair';
    let count = 0;
    let spent = 0;
    for (const entry of damaged) {
      if (!this.game.wallet.canAfford(entry.cost)) continue;
      if (!this.game.repairWall(entry.wall)) continue;
      count += 1;
      spent += entry.cost;
    }
    if (count === 0) return 'Not enough points';
    this.clearPendingSell();
    return `Repaired ${count} walls for ${spent}`;
  }

  /**
   * Keyboard action for a key code. Returns a short HUD message, '' when
   * nothing should be shown.
   */
  handleKey(code: string): string {
    switch (code) {
      case 'Digit1':
        this.selectTool(TOWER_TOOLS[0]);
        return '';
      case 'Digit2':
        this.selectTool(TOWER_TOOLS[1]);
        return '';
      case 'Digit3':
        this.selectTool(TOWER_TOOLS[2]);
        return '';
      case 'Digit4':
        this.selectTool(TOWER_TOOLS[3]);
        return '';
      case 'Digit5':
        this.selectTool('wire');
        return '';
      case 'Digit6':
        this.selectTool('rocket');
        return '';
      case 'Digit7':
        this.selectTool('squad');
        return '';
      case 'Digit8':
        this.selectTool('wall');
        return '';
      case 'KeyV':
        return this.beginStrikeAim();
      case 'Escape':
        this.cancel();
        return '';
      case 'KeyU':
        return this.upgradeSelected();
      case 'KeyR':
        if (this.tool === 'wall') return this.rotateWallSide();
        return this.repairSelected();
      case 'KeyX':
      case 'Delete':
        return this.sellSelected();
      case 'Space':
        if (this.game.startNextWave()) return `Wave ${this.game.wave} incoming!`;
        return '';
      default:
        return '';
    }
  }

  /** Rotate the wall tool's edge N -> E -> S -> W -> N. Returns the new side. */
  private rotateWallSide(): string {
    const index = WALL_SIDES.indexOf(this.wallSide);
    this.wallSide = WALL_SIDES[(index + 1) % WALL_SIDES.length];
    const names: Record<WallSide, string> = {
      N: 'north',
      E: 'east',
      S: 'south',
      W: 'west',
    };
    return `Wall on ${names[this.wallSide]} edge`;
  }
}