import { updateEnemyAttacks, updateTowers, wireEffect } from './combat';
import type {
  BazookaShotEvent,
  EnemyShotEvent,
  KillEvent,
  ShotEvent,
  TowerDestroyedEvent,
  WallDestroyedEvent,
} from './combat';
import { Buildings } from './buildings';
import type { Tower, Wall, WallSide, Wire } from './buildings';
import { ENEMIES } from './data';
import { Score, Wallet } from './economy';
import { createEnemy, enemyLane, isHeavy, moveEnemy } from './enemy';
import type { Enemy } from './enemy';
import { DEFAULT_MAP } from './map';
import type { GameMap } from './map';
import { ROCKET_RADIUS, StrikeSystem, strikeKills } from './strike';
import type { StrikeEvent } from './strike';
import type { EnemyKind, TowerKind } from './types';
import { buildWave, WaveSpawner } from './waves';

export type GamePhase = 'building' | 'wave' | 'won' | 'lost';

/** Everything one tick of the game produced, for the renderer and the HUD. */
export interface GameEvents {
  shots: ShotEvent[];
  kills: KillEvent[];
  /** Bazooka shots fired by infantry squads at armoured vehicles. */
  bazookaShots: BazookaShotEvent[];
  /** Shots fired by enemies at towers. */
  enemyShots: EnemyShotEvent[];
  /** Towers whose hp reached zero from enemy fire. */
  towersDestroyed: TowerDestroyedEvent[];
  /** Sandbag walls whose hp reached zero from enemy fire. */
  wallsDestroyed: WallDestroyedEvent[];
  spawned: Enemy[];
  leaked: Enemy[];
  /** V2 rocket launches and landings, in the order they happened. */
  strikes: StrikeEvent[];
  /** The wave number that was just cleared, or null when nothing cleared. */
  waveCleared: number | null;
}

export const START_POINTS = 250;
export const START_LIVES = 20;
export const MAX_WAVES = 20;
export const WAVE_CLEAR_BONUS_BASE = 25;

/** Largest simulation step the game accepts, in seconds. */
export const MAX_STEP = 0.25;

/** Empty bumper-to-bumper gap two enemies keep on the road, in tiles. */
export const ENEMY_GAP = 0.3;

/**
 * True when an enemy of `kind` driving in lane `lane` has to queue behind
 * `other`: same lane, or one of them is a heavy vehicle whose middle lane
 * overlaps the side lanes.
 */
function blocksLane(kind: EnemyKind, lane: number, other: Enemy): boolean {
  if (isHeavy(kind) || isHeavy(other.kind)) return true;
  return lane === enemyLane(other.id, other.kind);
}

/**
 * True when `a` and `b` have to queue behind each other: they drive in the
 * same lane, or one of them is a heavy vehicle whose middle lane overlaps the
 * side lanes.
 */
function blocksPath(a: Enemy, b: Enemy): boolean {
  return blocksLane(a.kind, enemyLane(a.id, a.kind), b);
}

/** Bumper-to-bumper distance an enemy of `kind` keeps behind `other`. */
function gapBetween(kind: EnemyKind, other: Enemy): number {
  return (ENEMIES[kind].length + ENEMIES[other.kind].length) / 2 + ENEMY_GAP;
}

/**
 * Keep the enemies from driving into each other. Each one is held back to a
 * distance of at least `(own length + leader length) / 2 + ENEMY_GAP` behind
 * the nearest enemy ahead of it that blocks its lane.
 *
 * Enemies are settled from the one furthest along the path backwards, so a
 * queue forms behind the leader instead of overlapping. A follower is never
 * pushed behind where it stood at the start of the frame: `beforeMove` maps
 * enemy id to that distance.
 */
export function enforceSpacing(enemies: Enemy[], beforeMove: Map<number, number>): void {
  const order = enemies.filter((e) => e.alive).sort((a, b) => b.distance - a.distance);
  for (let i = 0; i < order.length; i++) {
    const follower = order[i];
    // Nearest enemy ahead of it: everything closer in `order` drives further.
    for (let j = i - 1; j >= 0; j--) {
      const leader = order[j];
      if (!blocksPath(follower, leader)) continue;
      const gap = gapBetween(follower.kind, leader);
      const allowed = leader.distance - gap;
      if (follower.distance <= allowed) break;
      const floor = beforeMove.get(follower.id) ?? follower.distance;
      follower.distance = Math.max(floor, allowed);
      break;
    }
  }
}

function emptyEvents(): GameEvents {
  return {
    shots: [],
    kills: [],
    bazookaShots: [],
    enemyShots: [],
    towersDestroyed: [],
    wallsDestroyed: [],
    spawned: [],
    leaked: [],
    strikes: [],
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
  /**
   * Kinds the wave scheduler has already emitted but that have not appeared on
   * the map yet, in emit order. An enemy only shows up once the entrance has
   * room for it, so the wave walks onto the road instead of piling up at the
   * spawn point.
   */
  spawnQueue: EnemyKind[] = [];
  lives: number = START_LIVES;
  /** The last wave number that was started. */
  wave: number = 0;
  phase: GamePhase = 'building';
  time: number = 0;

  private spawner: WaveSpawner | null = null;
  private hpMultiplier = 1;
  private nextId = 1;
  /** The V2 super weapon: at most one rocket on the launcher at a time. */
  private readonly strikeSystem = new StrikeSystem();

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
    this.spawnQueue = [];
    this.phase = 'wave';
    // Every squad is rearmed for the new wave.
    this.buildings.reloadBazookas();
    return true;
  }

  /** Advance the simulation by `dt` seconds, clamped to MAX_STEP. */
  update(dt: number): GameEvents {
    if (this.phase === 'won' || this.phase === 'lost') return emptyEvents();

    const step = Math.min(dt, MAX_STEP);
    this.time += step;

    // Between waves nothing moves and no tower fires, but a rocket already in
    // the air still lands: it just hits nothing.
    if (this.phase === 'building') {
      const events = emptyEvents();
      this.collectStrikes(events, step);
      return events;
    }

    const events = emptyEvents();

    // 1. Queue whatever the wave scheduler emitted. The enemies themselves
    // appear in step 2c, once the entrance has room for them.
    if (this.spawner) {
      for (const kind of this.spawner.update(step)) this.spawnQueue.push(kind);
    }

    // 2. Move everyone that is still alive; count the leaks.
    const beforeMove = new Map<number, number>();
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const factor = wireEffect(enemy, this.buildings, this.map, step);
      beforeMove.set(enemy.id, enemy.distance);
      moveEnemy(enemy, this.map, step, factor);
      if (enemy.reachedBase) {
        this.lives -= ENEMIES[enemy.kind].damageToBase;
        events.leaked.push(enemy);
      }
    }

    // 2b. Hold the ones that caught up behind the ones in front of them.
    enforceSpacing(this.enemies, beforeMove);

    // 2c. Let the queued enemies onto the road, but only where there is room
    // for them: one per lane per tick, and never in front of the queue.
    const lanesTaken = new Set<number>();
    while (this.spawnQueue.length > 0) {
      const kind = this.spawnQueue[0];
      // The id this enemy is about to receive decides its lane.
      const lane = enemyLane(this.nextId, kind);
      if (lanesTaken.has(lane) || !this.entranceFree(lane, kind)) break;
      this.spawnQueue.shift();
      lanesTaken.add(lane);
      const enemy = createEnemy(this.nextId++, kind, this.hpMultiplier);
      this.enemies.push(enemy);
      events.spawned.push(enemy);
    }

    // 3. Towers fire; every kill pays the wallet and the score.
    const { shots, kills, bazookaShots } = updateTowers(this.buildings, this.enemies, this.map, step);
    for (const kill of kills) {
      this.wallet.earn(kill.reward);
      this.score.add(kill.reward);
    }
    events.shots = shots;
    events.kills = kills;
    events.bazookaShots = bazookaShots;

    // 3b. Rockets in the air: report the launches and land the ones that arrived.
    this.collectStrikes(events, step);

    // 3c. Enemies return fire; killed this tick they are already dead.
    const { enemyShots, towersDestroyed, wallsDestroyed } = updateEnemyAttacks(
      this.enemies,
      this.buildings,
      this.map,
      step,
    );
    events.enemyShots = enemyShots;
    events.towersDestroyed = towersDestroyed;
    events.wallsDestroyed = wallsDestroyed;

    // 4. Drop the dead from the field.
    this.enemies = this.enemies.filter((enemy) => enemy.alive);

    // 5. Resolve: defeat first, then the wave-clear bonus.
    if (this.lives <= 0) {
      this.lives = 0;
      this.phase = 'lost';
      return events;
    }
    if (this.spawner?.finished && this.spawnQueue.length === 0 && this.enemies.length === 0) {
      const bonus = WAVE_CLEAR_BONUS_BASE + 5 * this.wave;
      this.wallet.earn(bonus);
      this.score.add(bonus);
      events.waveCleared = this.wave;
      this.phase = this.wave >= MAX_WAVES ? 'won' : 'building';
    }

    return events;
  }

  /**
   * True when an enemy of `kind` that would drive in lane `lane` can appear at
   * the start of the road: it enters at distance 0, so nothing that would
   * block it may sit closer than their bumper-to-bumper gap.
   */
  private entranceFree(lane: number, kind: EnemyKind): boolean {
    for (const other of this.enemies) {
      if (!other.alive) continue;
      if (!blocksLane(kind, lane, other)) continue;
      if (other.distance < gapBetween(kind, other)) return false;
    }
    return true;
  }

  /**
   * Report the V2 rockets fired since the last call and kill everything the
   * ones that landed catch inside their blast.
   */
  private collectStrikes(events: GameEvents, step: number): void {
    const { launched, impacts } = this.strikeSystem.update(step);

    for (const strike of launched) {
      events.strikes.push({ x: strike.x, y: strike.y, phase: 'launch' });
    }
    for (const strike of impacts) {
      events.strikes.push({ x: strike.x, y: strike.y, phase: 'impact' });
      for (const kill of strikeKills(this.enemies, this.map, strike.x, strike.y, ROCKET_RADIUS)) {
        this.wallet.earn(kill.reward);
        this.score.add(kill.reward);
        events.kills.push(kill);
      }
    }
  }

  /** Building and upgrading are allowed while a game is in progress. */
  private get canManage(): boolean {
    return this.phase === 'building' || this.phase === 'wave';
  }

  /** True while a bought V2 rocket sits on the launcher, waiting to be fired. */
  get rocketLoaded(): boolean {
    return this.strikeSystem.loaded;
  }

  /**
   * Buy one V2 rocket for ROCKET_COST points. False when one is already
   * loaded, the wallet is short or the game is over.
   */
  buyRocket(): boolean {
    if (!this.canManage) return false;
    return this.strikeSystem.buy(this.wallet);
  }

  /**
   * Fire the loaded rocket at tile (`x`, `y`), fractional tiles allowed. The
   * rocket is spent now and lands ROCKET_FLIGHT_TIME seconds later. False when
   * no rocket is loaded.
   */
  fireRocket(x: number, y: number): boolean {
    if (!this.canManage) return false;
    return this.strikeSystem.fire(x, y);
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

  /** Raise a sandbag wall on a tile edge. Null when the phase, the edge or the wallet says no. */
  buildWall(x: number, y: number, side: WallSide): Wall | null {
    if (!this.canManage) return null;
    return this.buildings.placeWall(x, y, side, this.wallet);
  }

  /** Pay to restore a damaged or destroyed wall to full health. */
  repairWall(wall: Wall): boolean {
    if (!this.canManage) return false;
    return this.buildings.repairWall(wall, this.wallet);
  }

  /** Sell a wall back; returns the points earned, 0 when not allowed. */
  sellWall(wall: Wall): number {
    if (!this.canManage) return 0;
    return this.buildings.sellWall(wall, this.wallet);
  }
}