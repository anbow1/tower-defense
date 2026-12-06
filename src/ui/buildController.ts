import { repairCost } from '../logic/buildings';
import type { Tower } from '../logic/buildings';
import { BARBED_WIRE, TOWERS } from '../logic/data';
import type { Game } from '../logic/game';
import type { TowerKind } from '../logic/types';

/** What the mouse is currently building: a tower kind, wire, or nothing. */
export type Tool = TowerKind | 'wire' | null;

/** What the renderer should draw on the hovered tile. */
export interface Preview {
  x: number;
  y: number;
  valid: boolean;
  cost: number;
  /** Range in tiles; 0 for wire and for "no tool". */
  range: number;
}

/** Tower tools in hotbar order (Digit1..Digit4). */
const TOWER_TOOLS: readonly TowerKind[] = ['mg', 'mortar', 'atGun', 'howitzer'];

/**
 * Turns mouse clicks and key presses into game actions: building, upgrading,
 * repairing, selling, selecting and starting waves. Pure logic, no DOM, no
 * three.js, so it is unit-testable.
 */
export class BuildController {
  tool: Tool = null;
  selectedTowerId: number | null = null;

  private readonly game: Game;

  constructor(game: Game) {
    this.game = game;
  }

  /** Pick a tool for the mouse. Clears any tower selection. */
  selectTool(tool: Tool): void {
    this.tool = tool;
    this.selectedTowerId = null;
  }

  /** Drop the current tool and selection. */
  cancel(): void {
    this.tool = null;
    this.selectedTowerId = null;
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
    if (this.tool === 'wire') {
      if (!this.game.buildings.canPlaceWire(x, y)) return 'Cannot build here';
      if (!this.game.wallet.canAfford(BARBED_WIRE.cost)) return 'Not enough points';
      const wire = this.game.buildWire(x, y);
      return wire ? 'Barbed wire placed' : 'Cannot build here';
    }
    if (this.tool !== null) {
      if (!this.game.buildings.canPlaceTower(x, y)) return 'Cannot build here';
      const cost = TOWERS[this.tool].levels[0].cost;
      if (!this.game.wallet.canAfford(cost)) return 'Not enough points';
      const tower = this.game.buildTower(this.tool, x, y);
      return tower ? `Built ${TOWERS[this.tool].name}` : 'Cannot build here';
    }
    const tower = this.game.buildings.towerAt(x, y);
    this.selectedTowerId = tower ? tower.id : null;
    return '';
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
    return `Upgraded to level ${tower.level + 1}`;
  }

  /** Repair the selected tower. '' when nothing is selected. */
  repairSelected(): string {
    const tower = this.selectedTower();
    if (!tower) return '';
    const cost = repairCost(tower);
    if (cost === 0) return 'Nothing to repair';
    if (!this.game.repairTower(tower)) return 'Not enough points';
    return `Repaired for ${cost}`;
  }

  /** Sell the selected tower and clear the selection. '' when none selected. */
  sellSelected(): string {
    const tower = this.selectedTower();
    if (!tower) return '';
    const value = this.game.sellTower(tower);
    if (value <= 0) return '';
    this.selectedTowerId = null;
    return `Sold for ${value}`;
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
      case 'Escape':
        this.cancel();
        return '';
      case 'KeyU':
        return this.upgradeSelected();
      case 'KeyR':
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
}