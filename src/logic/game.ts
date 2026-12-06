import { updateEnemyAttacks, updateTowers, wireEffect } from './combat';
import type { EnemyShotEvent, KillEvent, ShotEvent, TowerDestroyedEvent } from './combat';
import { Buildings } from './buildings';
import type { Tower, Wire } from './buildings';
import { ENEMIES } from './data';
import { Score, Wallet } from './economy';
import { createEnemy, moveEnemy } from './enemy';
import type { Enemy } from './enemy';
import { DEFAULT_MAP } from './map';
import type { GameMap } from './map';
import type { TowerKind } from './types';
import { buildWave, WaveSpawner } from './waves';

export type GamePhase = 'building' | 'wave' | 'won' | 'lost';

/** Everything one tick of the game produced, for the renderer and the HUD. */
export interface GameEvents {
  shots: ShotEvent[];
  kills: KillEvent[];
  /** Shots fired by enemies at towers. */
  enemyShots: EnemyShotEvent[];
  /** Towers whose hp reached zero from enemy fire. */
  towersDestroyed: TowerDestroyedEvent[];
  spawned: Enemy[];
  leaked: Enemy[];
  /** The wave number that was just cleared, or null when nothing cleared. */
  waveCleared: number | null;
}

export const START_POINTS = 250;
export const START_LIVES = 20;
export const MAX_WAVES = 20;
export const WAVE_CLEAR_BONUS_BASE = 25;

/** Largest simulation step the game accepts, in seconds. */
export const MAX_STEP = 0.25;

function emptyEvents(): GameEvents {
  return {
    shots: [],
    kills: [],
    enemyShots: [],
    towersDestroyed: [],
    spawned: [],
    leaked: [],
    waveCleared: null,
  };
}

/**
 * Owns the whole game state: the wave flow, the economy, the buildings and
 * the field. Pure logic, no rendering. The renderer drives it with `update`.
 */
export class Game {
  readonly map: GameMap;
  readonly wallet: Wallet;
  readonly score: Score;
  readonly buildings: Buildings;

  /** Alive enemies currently on the field. */
  enemies: Enemy[] = [];
  lives: number = START_LIVES;
  /** The last wave number that was started. */
  wave: number = 0;
  phase: GamePhase = 'building';
  time: number = 0;

  private spawner: WaveSpawner | null = null;
  private hpMultiplier = 1;
  private nextId = 1;

  constructor(map: GameMap = DEFAULT_MAP) {
    this.map = map;
    this.wallet = new Wallet(START_POINTS);
    this.score = new Score();
    this.buildings = new Buildings(map);
  }

  /** Start the next wave. True only when a wave actually began. */
  startNextWave(): boolean {
    if (this.phase !== 'building' || this.wave >= MAX_WAVES) return false;
    this.wave += 1;
    const wave = buildWave(this.wave);
    this.hpMultiplier = wave.hpMultiplier;
    this.spawner = new WaveSpawner(wave);
    this.phase = 'wave';
    return true;
  }

  /** Advance the simulation by `dt` seconds, clamped to MAX_STEP. */
  update(dt: number): GameEvents {
    if (this.phase === 'won' || this.phase === 'lost') return emptyEvents();

    const step = Math.min(dt, MAX_STEP);
    this.time += step;

    // Between waves nothing moves and no tower fires.
    if (this.phase === 'building') return emptyEvents();

    const events = emptyEvents();

    // 1. Spawn whatever the wave scheduler emitted.
    if (this.spawner) {
      for (const kind of this.spawner.update(step)) {
        const enemy = createEnemy(this.nextId++, kind, this.hpMultiplier);
        this.enemies.push(enemy);
        events.spawned.push(enemy);
      }
    }

    // 2. Move everyone that is still alive; count the leaks.
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const factor = wireEffect(enemy, this.buildings, this.map, step);
      moveEnemy(enemy, this.map, step, factor);
      if (enemy.reachedBase) {
        this.lives -= ENEMIES[enemy.kind].damageToBase;
        events.leaked.push(enemy);
      }
    }

    // 3. Towers fire; every kill pays the wallet and the score.
    const { shots, kills } = updateTowers(this.buildings, this.enemies, this.map, step);
    for (const kill of kills) {
      this.wallet.earn(kill.reward);
      this.score.add(kill.reward);
    }
    events.shots = shots;
    events.kills = kills;

    // 3b. Enemies return fire; killed this tick they are already dead.
    const { enemyShots, towersDestroyed } = updateEnemyAttacks(
      this.enemies,
      this.buildings,
      this.map,
      step,
    );
    events.enemyShots = enemyShots;
    events.towersDestroyed = towersDestroyed;

    // 4. Drop the dead from the field.
    this.enemies = this.enemies.filter((enemy) => enemy.alive);

    // 5. Resolve: defeat first, then the wave-clear bonus.
    if (this.lives <= 0) {
      this.lives = 0;
      this.phase = 'lost';
      return events;
    }
    if (this.spawner?.finished && this.enemies.length === 0) {
      const bonus = WAVE_CLEAR_BONUS_BASE + 5 * this.wave;
      this.wallet.earn(bonus);
      this.score.add(bonus);
      events.waveCleared = this.wave;
      this.phase = this.wave >= MAX_WAVES ? 'won' : 'building';
    }

    return events;
  }

  /** Building and upgrading are allowed while a game is in progress. */
  private get canManage(): boolean {
    return this.phase === 'building' || this.phase === 'wave';
  }

  /** Buy a tower. Null when the phase, the spot or the wallet says no. */
  buildTower(kind: TowerKind, x: number, y: number): Tower | null {
    if (!this.canManage) return null;
    return this.buildings.placeTower(kind, x, y, this.wallet);
  }

  /** Pay for the tower's next level. */
  upgradeTower(tower: Tower): boolean {
    if (!this.canManage) return false;
    return this.buildings.upgradeTower(tower, this.wallet);
  }

  /** Pay to restore a damaged or destroyed tower to full health. */
  repairTower(tower: Tower): boolean {
    if (!this.canManage) return false;
    return this.buildings.repairTower(tower, this.wallet);
  }

  /** Sell a tower back; returns the points earned, 0 when not allowed. */
  sellTower(tower: Tower): number {
    if (!this.canManage) return 0;
    return this.buildings.sellTower(tower, this.wallet);
  }

  /** Lay barbed wire on the path. Null when the phase, the spot or the wallet says no. */
  buildWire(x: number, y: number): Wire | null {
    if (!this.canManage) return null;
    return this.buildings.placeWire(x, y, this.wallet);
  }
}