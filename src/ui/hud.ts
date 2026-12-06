import './hud.css';
import { repairCost, wallRepairCost } from '../logic/buildings';
import type { Tower, Wall } from '../logic/buildings';
import { BARBED_WIRE, SANDBAG_WALL, TOWERS } from '../logic/data';
import { MAX_WAVES } from '../logic/game';
import type { Game, GamePhase } from '../logic/game';
import { ROCKET_COST } from '../logic/strike';
import { damagedWallsCost } from './buildController';
import type { BuildController, Tool } from './buildController';

/** Build bar entries in hotbar order, with short display names. */
const BUILD_BAR: ReadonlyArray<{ tool: Exclude<Tool, null>; key: string; name: string; cost: number }> = [
  // First because it is the cheapest; its hotkey stays Digit7.
  { tool: 'squad', key: '7', name: 'Infantry squad', cost: TOWERS.squad.levels[0].cost },
  { tool: 'mg', key: '1', name: 'MG nest', cost: TOWERS.mg.levels[0].cost },
  { tool: 'mortar', key: '2', name: 'Mortar', cost: TOWERS.mortar.levels[0].cost },
  { tool: 'atGun', key: '3', name: 'AT gun', cost: TOWERS.atGun.levels[0].cost },
  { tool: 'howitzer', key: '4', name: 'Howitzer', cost: TOWERS.howitzer.levels[0].cost },
  { tool: 'wire', key: '5', name: 'Barbed wire', cost: BARBED_WIRE.cost },
  { tool: 'rocket', key: '6', name: 'Rocket launcher', cost: TOWERS.rocket.levels[0].cost },
  { tool: 'wall', key: '8', name: 'Sandbag wall', cost: SANDBAG_WALL.cost },
];

/** The fortify group of the build bar, in display order. */
const FORTIFY_TOOLS: ReadonlyArray<Exclude<Tool, null>> = ['wire', 'wall'];

/** The unit group: the squad first, then the towers in hotbar order. */
const UNIT_TOOLS: ReadonlyArray<Exclude<Tool, null>> = [
  'squad',
  'mg',
  'mortar',
  'atGun',
  'howitzer',
  'rocket',
];

const PHASE_TEXT: Record<GamePhase, string> = {
  building: 'Build phase - press Space',
  wave: 'Wave in progress',
  won: '',
  lost: '',
};

const HELP_TEXT =
  'WASD: move  Q/E: rotate  Right mouse: orbit  Shift+drag / middle mouse: pan  ' +
  'Wheel: zoom  Space: next wave  1-8: build  U: upgrade  X: sell  ' +
  'R: rotate wall / repair  V: fire V2 rocket  Esc: cancel';

/** How long a transient message stays on screen, in milliseconds. */
const MESSAGE_MS = 2500;

/** Lives at or below which the counter turns red. */
const LOW_LIVES = 5;

/**
 * The whole interface: stats, build bar, tower panel, messages and the
 * end-of-game overlay. Built once in the constructor; `update()` is called
 * every frame but only touches the DOM when a value actually changed.
 */
export class Hud {
  private readonly game: Game;
  private readonly controller: BuildController;

  // Top bar value spans.
  private readonly pointsValue: HTMLElement;
  private readonly scoreValue: HTMLElement;
  private readonly livesValue: HTMLElement;
  private readonly waveValue: HTMLElement;
  private readonly phaseEl: HTMLElement;

  private readonly messageEl: HTMLElement;
  private messageTimer: number | null = null;

  private readonly buildButtons = new Map<Exclude<Tool, null>, HTMLButtonElement>();
  private readonly nextWaveButton: HTMLButtonElement;

  // "Repair all walls" button and the cost text hidden inside it.
  private readonly repairWallsButton: HTMLButtonElement;
  private readonly repairWallsCost: HTMLElement;
  private lastRepairWallsCost = -1;

  // V2 super weapon box, above the build bar.
  private readonly strikeState: HTMLElement;
  private readonly buyRocketButton: HTMLButtonElement;
  private readonly fireRocketButton: HTMLButtonElement;

  // Selected tower panel.
  private readonly panel: HTMLElement;
  private readonly panelName: HTMLElement;
  private readonly panelLevel: HTMLElement;
  /** HP text node inside the HP row; the DESTROYED span lives next to it. */
  private readonly panelHpText: Text;
  private readonly panelDestroyed: HTMLElement;
  private readonly panelKills: HTMLElement;
  /** Bazooka ammo row; only shown for an infantry squad. */
  private readonly panelBazooka: HTMLElement;
  private readonly upgradeButton: HTMLButtonElement;
  private readonly repairButton: HTMLButtonElement;
  private readonly sellButton: HTMLButtonElement;
  private lastPanelKey = '';

  // End overlay.
  private readonly overlay: HTMLElement;
  private readonly overlayTitle: HTMLElement;
  private readonly overlayScore: HTMLElement;

  // Cached values so update() stays cheap.
  private lastPoints = -1;
  private lastScore = -1;
  private lastLives = -1;
  private lastWave = -1;
  private lastPhase: GamePhase | '' = '';
  private lastNextEnabled = false;

  constructor(root: HTMLElement, game: Game, controller: BuildController) {
    this.game = game;
    this.controller = controller;

    // Top bar.
    const top = this.make('div', 'hud-top', root);
    this.pointsValue = this.stat(top, 'Points', 'hud-points');
    this.scoreValue = this.stat(top, 'Score');
    this.livesValue = this.stat(top, 'Lives', 'hud-lives');
    this.waveValue = this.stat(top, 'Wave');
    this.phaseEl = this.make('div', 'hud-phase', top);

    // Transient message.
    this.messageEl = this.make('div', 'hud-message hidden', root);

    // Build bar: fortify tools first, then units, each under a small label.
    const bar = this.make('div', 'hud-buildbar', root);
    const byTool = new Map(BUILD_BAR.map((item) => [item.tool, item]));

    const makeButton = (tool: Exclude<Tool, null>, parent: HTMLElement): void => {
      const item = byTool.get(tool);
      if (!item) return;
      const button = this.make('button', '', parent, `${item.key} ${item.name} ${item.cost}`);
      button.title = `${item.name} (${item.key})`;
      button.addEventListener('click', () => {
        if (this.controller.tool === item.tool) this.controller.cancel();
        else this.controller.selectTool(item.tool);
      });
      this.buildButtons.set(item.tool, button);
    };

    this.make('span', 'hud-group-label', bar, '1. Fortify');
    for (const tool of FORTIFY_TOOLS) makeButton(tool, bar);

    this.repairWallsButton = this.make('button', '', bar, 'Repair walls');
    this.repairWallsButton.title = 'Repair every damaged or destroyed wall';
    this.repairWallsCost = this.make('span', 'hud-hidden-cost', this.repairWallsButton);
    this.repairWallsButton.addEventListener('click', () => {
      const msg = this.controller.repairAllWalls();
      if (msg) this.showMessage(msg);
    });

    this.make('span', 'hud-group-label', bar, '2. Units');
    for (const tool of UNIT_TOOLS) makeButton(tool, bar);

    this.nextWaveButton = this.make('button', 'hud-nextwave', bar, 'Next wave');
    this.nextWaveButton.addEventListener('click', () => {
      const msg = this.controller.handleKey('Space');
      if (msg) this.showMessage(msg);
    });

    // V2 super weapon, its own box above the build bar.
    const strike = this.make('div', 'hud-strike', root);
    this.strikeState = this.make('div', 'hud-strike-state', strike, 'No rocket');
    this.buyRocketButton = this.make('button', '', strike, `Buy V2 rocket ${ROCKET_COST}`);
    this.buyRocketButton.addEventListener('click', () => {
      const msg = this.controller.buyRocket();
      if (msg) this.showMessage(msg);
    });
    this.fireRocketButton = this.make('button', '', strike, 'Fire V2 (V)');
    this.fireRocketButton.addEventListener('click', () => {
      const msg = this.controller.beginStrikeAim();
      if (msg) this.showMessage(msg);
    });

    // Selected tower panel.
    this.panel = this.make('div', 'hud-panel hidden', root);
    this.panelName = this.make('h3', '', this.panel);
    this.panelLevel = this.make('div', 'hud-panel-row', this.panel);
    const hpRow = this.make('div', 'hud-panel-row', this.panel);
    this.panelHpText = document.createTextNode('');
    hpRow.appendChild(this.panelHpText);
    this.panelDestroyed = this.make('span', 'hud-destroyed', hpRow, ' DESTROYED');
    this.panelDestroyed.style.display = 'none';
    this.panelKills = this.make('div', 'hud-panel-row', this.panel);
    this.panelBazooka = this.make('div', 'hud-panel-row', this.panel);
    this.panelBazooka.style.display = 'none';
    this.upgradeButton = this.make('button', '', this.panel);
    this.repairButton = this.make('button', '', this.panel);
    this.sellButton = this.make('button', '', this.panel);
    this.upgradeButton.addEventListener('click', () => {
      const msg = this.controller.upgradeSelected();
      if (msg) this.showMessage(msg);
    });
    this.repairButton.addEventListener('click', () => {
      const msg = this.controller.repairSelected();
      if (msg) this.showMessage(msg);
    });
    this.sellButton.addEventListener('click', () => {
      const msg = this.controller.sellSelected();
      if (msg) this.showMessage(msg);
    });

    // Help line, bottom left.
    this.make('div', 'hud-help', root, HELP_TEXT);

    // End-of-game overlay.
    this.overlay = this.make('div', 'hud-overlay hidden', root);
    this.overlayTitle = this.make('h1', '', this.overlay);
    this.overlayScore = this.make('p', '', this.overlay);
    const again = this.make('button', '', this.overlay, 'Play again');
    again.addEventListener('click', () => window.location.reload());

    // Paint the initial state right away.
    this.update();
  }

  /** Show a message at the center top for 2.5 seconds. '' hides it. */
  showMessage(text: string): void {
    if (this.messageTimer !== null) {
      clearTimeout(this.messageTimer);
      this.messageTimer = null;
    }
    if (!text) {
      this.messageEl.classList.add('hidden');
      return;
    }
    this.messageEl.textContent = text;
    this.messageEl.classList.remove('hidden');
    this.messageTimer = window.setTimeout(() => {
      this.messageEl.classList.add('hidden');
      this.messageTimer = null;
    }, MESSAGE_MS);
  }

  /** Refresh the HUD. Called every frame; only changed values touch the DOM. */
  update(): void {
    const { game } = this;

    if (game.wallet.points !== this.lastPoints) {
      this.lastPoints = game.wallet.points;
      this.pointsValue.textContent = String(game.wallet.points);
    }
    if (game.score.total !== this.lastScore) {
      this.lastScore = game.score.total;
      this.scoreValue.textContent = String(game.score.total);
    }
    if (game.lives !== this.lastLives) {
      this.lastLives = game.lives;
      this.livesValue.textContent = String(game.lives);
      this.livesValue.classList.toggle('low', game.lives <= LOW_LIVES);
    }
    if (game.wave !== this.lastWave) {
      this.lastWave = game.wave;
      this.waveValue.textContent = `${game.wave} / ${MAX_WAVES}`;
    }
    if (game.phase !== this.lastPhase) {
      this.lastPhase = game.phase;
      this.phaseEl.textContent = PHASE_TEXT[game.phase];
      if (game.phase === 'won' || game.phase === 'lost') {
        this.overlayTitle.textContent =
          game.phase === 'won' ? 'Victory! The line held.' : 'The line is broken.';
        this.overlayScore.textContent = `Final score: ${game.score.total}`;
        this.overlay.classList.remove('hidden');
      }
    }

    // Build buttons: active tool highlighted, unaffordable greyed out.
    for (const item of BUILD_BAR) {
      const button = this.buildButtons.get(item.tool);
      if (!button) continue;
      const active = this.controller.tool === item.tool;
      if (button.classList.contains('active') !== active) {
        button.classList.toggle('active', active);
      }
      const affordable = game.wallet.canAfford(item.cost);
      if (button.classList.contains('disabled') === affordable) {
        button.classList.toggle('disabled', !affordable);
      }
    }

    // Repair-walls button: greyed out when nothing needs repair or the
    // wallet is short; its cost text only updates when it changes.
    const wallsCost = damagedWallsCost(game);
    if (wallsCost !== this.lastRepairWallsCost) {
      this.lastRepairWallsCost = wallsCost;
      this.repairWallsCost.textContent = wallsCost > 0 ? ` ${wallsCost}` : '';
    }
    const wallsGrey = wallsCost === 0 || !game.wallet.canAfford(wallsCost);
    if (this.repairWallsButton.classList.contains('disabled') !== wallsGrey) {
      this.repairWallsButton.classList.toggle('disabled', wallsGrey);
    }

    // Next wave button only works in the building phase.
    const nextEnabled = game.phase === 'building';
    if (nextEnabled !== this.lastNextEnabled) {
      this.lastNextEnabled = nextEnabled;
      this.nextWaveButton.disabled = !nextEnabled;
    }

    // V2 box: one rocket at a time, and only a loaded one may be fired.
    const loaded = game.rocketLoaded;
    const state = loaded ? 'Rocket ready' : 'No rocket';
    if (this.strikeState.textContent !== state) this.strikeState.textContent = state;
    const buyDisabled = loaded || !game.wallet.canAfford(ROCKET_COST);
    if (this.buyRocketButton.disabled !== buyDisabled) this.buyRocketButton.disabled = buyDisabled;
    if (this.fireRocketButton.disabled !== !loaded) this.fireRocketButton.disabled = !loaded;
    const aiming = this.controller.strikeAiming;
    if (this.fireRocketButton.classList.contains('active') !== aiming) {
      this.fireRocketButton.classList.toggle('active', aiming);
    }

    // Selected tower or wall panel.
    const tower = this.controller.selectedTower();
    const wall = this.controller.selectedWall();
    const key = tower
      ? `t${tower.id}:${tower.level}:${tower.kills}:${Math.ceil(tower.hp)}:${tower.destroyed}:${
          this.controller.isSellPending() ? 1 : 0
        }:${tower.bazookaShots}`
      : wall
        ? `w${wall.id}:${Math.ceil(wall.hp)}:${wall.destroyed}:${
            this.controller.isSellPending() ? 1 : 0
          }`
        : '';
    if (key !== this.lastPanelKey) {
      this.lastPanelKey = key;
      this.updatePanel(tower, wall);
    }

    // The repair button greys out with the wallet, which changes independently
    // of the panel key, so check it every frame like the build buttons.
    if (tower || wall) {
      const cost = tower ? repairCost(tower) : wallRepairCost(wall!);
      const grey = cost > 0 && !game.wallet.canAfford(cost);
      if (this.repairButton.classList.contains('disabled') !== grey) {
        this.repairButton.classList.toggle('disabled', grey);
      }
    }
  }

  private updatePanel(tower: Tower | undefined, wall: Wall | undefined): void {
    if (!tower && !wall) {
      this.panel.classList.add('hidden');
      return;
    }
    this.panel.classList.remove('hidden');

    if (wall) {
      this.updateWallPanel(wall);
      return;
    }

    this.panelName.textContent = TOWERS[tower!.kind].name;
    this.panelLevel.textContent = `Level ${tower!.level + 1}`;
    this.panelKills.textContent = `Kills: ${tower!.kills}`;

    // Only the infantry squad carries a bazooka.
    if (TOWERS[tower!.kind].levels[tower!.level].bazooka) {
      this.panelBazooka.style.display = '';
      this.panelBazooka.textContent = `Bazooka: ${tower!.bazookaShots} left`;
    } else {
      this.panelBazooka.style.display = 'none';
    }

    const hpText = `HP ${Math.ceil(tower!.hp)} / ${tower!.maxHp}`;
    if (this.panelHpText.nodeValue !== hpText) this.panelHpText.nodeValue = hpText;
    const destroyedShown = this.panelDestroyed.style.display !== 'none';
    if (destroyedShown !== tower!.destroyed) {
      this.panelDestroyed.style.display = tower!.destroyed ? '' : 'none';
    }

    const cost = this.game.buildings.upgradeCost(tower!);
    if (cost === null) {
      this.upgradeButton.classList.add('hidden');
    } else {
      this.upgradeButton.classList.remove('hidden');
      this.upgradeButton.textContent = `Upgrade (U) - ${cost}`;
    }
    // A destroyed tower must be repaired before it can be upgraded.
    this.upgradeButton.disabled = tower!.destroyed;

    const repair = repairCost(tower!);
    if (repair === 0) {
      this.repairButton.style.display = 'none';
    } else {
      this.repairButton.style.display = '';
      this.repairButton.textContent = `Repair ${repair} (R)`;
    }

    // While a sell is armed the button asks for the confirmation instead.
    const sellValue = this.game.buildings.sellValue(tower!);
    if (this.controller.isSellPending()) {
      this.sellButton.textContent = `Confirm sell ${sellValue}`;
      this.sellButton.classList.add('hud-confirm');
    } else {
      this.sellButton.textContent = `Sell (X) +${sellValue}`;
      this.sellButton.classList.remove('hud-confirm');
    }
  }

  /** The panel for a selected wall: name, HP, Repair and Sell, no Upgrade. */
  private updateWallPanel(wall: Wall): void {
    this.panelName.textContent = 'Sandbag wall';
    this.panelLevel.textContent = '';
    this.panelKills.textContent = '';
    this.panelBazooka.style.display = 'none';

    const hpText = wall.destroyed ? 'Destroyed' : `HP ${Math.ceil(wall.hp)} / ${wall.maxHp}`;
    if (this.panelHpText.nodeValue !== hpText) this.panelHpText.nodeValue = hpText;
    // The destroyed state is already in the HP text for walls.
    this.panelDestroyed.style.display = 'none';

    this.upgradeButton.classList.add('hidden');

    const repair = wallRepairCost(wall);
    if (repair === 0) {
      this.repairButton.style.display = 'none';
    } else {
      this.repairButton.style.display = '';
      this.repairButton.textContent = `Repair ${repair} (R)`;
    }

    const sellValue = this.game.buildings.wallSellValue(wall);
    if (this.controller.isSellPending()) {
      this.sellButton.textContent = `Confirm sell ${sellValue}`;
      this.sellButton.classList.add('hud-confirm');
    } else {
      this.sellButton.textContent = `Sell (X) +${sellValue}`;
      this.sellButton.classList.remove('hud-confirm');
    }
  }

  /** Create an element, set class and text, append it to `parent`. */
  private make<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    parent: HTMLElement,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    // Buttons must never take keyboard focus, or a later Space press would
    // "click" the focused button again. tabIndex + mousedown preventDefault.
    if (el instanceof HTMLButtonElement) {
      el.tabIndex = -1;
      el.addEventListener('mousedown', (event) => event.preventDefault());
    }
    parent.appendChild(el);
    return el;
  }

  /** A top-bar stat: muted label plus a value span. Returns the value span. */
  private stat(parent: HTMLElement, label: string, extraClass = ''): HTMLElement {
    const div = document.createElement('div');
    div.className = extraClass ? `hud-stat ${extraClass}` : 'hud-stat';
    const labelEl = document.createElement('span');
    labelEl.className = 'hud-label';
    labelEl.textContent = label;
    const value = document.createElement('span');
    value.className = 'hud-value';
    value.textContent = '-';
    div.append(labelEl, value);
    parent.appendChild(div);
    return value;
  }
}