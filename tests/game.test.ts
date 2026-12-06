import { describe, it, expect } from 'vitest';
import {
  ENEMY_GAP,
  Game,
  MAX_WAVES,
  START_LIVES,
  START_POINTS,
  WAVE_CLEAR_BONUS_BASE,
} from '../src/logic/game';
import type { GameEvents, GamePhase } from '../src/logic/game';
import { ENEMIES } from '../src/logic/data';
import { buildWave } from '../src/logic/waves';
import { createEnemy } from '../src/logic/enemy';
import type { Enemy } from '../src/logic/enemy';
import { pathTiles } from '../src/logic/map';

const STEP = 0.1;

/** Run updates until the phase leaves `from`, or until the step cap. */
function simulate(game: Game, from: GamePhase, maxSteps = 2000, step = STEP): GameEvents[] {
  const all: GameEvents[] = [];
  let steps = 0;
  while (game.phase === from && steps < maxSteps) {
    all.push(game.update(step));
    steps++;
  }
  return all;
}

/** Spawn count and base damage of a wave, computed from the wave data. */
function waveTotals(n: number): { count: number; damage: number } {
  const wave = buildWave(n);
  let count = 0;
  let damage = 0;
  for (const group of wave.groups) {
    count += group.count;
    damage += group.count * ENEMIES[group.kind].damageToBase;
  }
  return { count, damage };
}

/** A game already in the wave phase with exactly these enemies on the field. */
function fieldWith(...enemies: Enemy[]): Game {
  const game = new Game();
  game.phase = 'wave';
  game.enemies = enemies;
  return game;
}

describe('vehicle spacing', () => {
  /** Bumper-to-bumper gap two kinds of enemy keep on the road. */
  function gapBetween(a: Enemy, b: Enemy): number {
    return (ENEMIES[a.kind].length + ENEMIES[b.kind].length) / 2 + ENEMY_GAP;
  }

  it('keeps two tanks on the same lane a body length apart', () => {
    // A Maus (slow, long) with a Panzer II catching it up from behind; both
    // are heavy, so both drive in the middle lane.
    const lead = createEnemy(1, 'maus');
    lead.distance = 10;
    const follower = createEnemy(2, 'lightTank');
    follower.distance = 10 - gapBetween(lead, follower) + 0.01;
    const game = fieldWith(lead, follower);
    const gap = gapBetween(lead, follower);

    let previous = follower.distance;
    for (let i = 0; i < 300; i++) {
      game.update(0.1);
      expect(lead.distance - follower.distance).toBeGreaterThanOrEqual(gap - 1e-9);
      // Nobody is ever pushed back along the road.
      expect(follower.distance).toBeGreaterThanOrEqual(previous);
      previous = follower.distance;
    }
    expect(lead.alive).toBe(true);
    expect(lead.distance).toBeGreaterThan(10);
  });

  it('never pushes an enemy back to make room, even inside its leader', () => {
    const lead = createEnemy(1, 'maus');
    lead.distance = 10;
    // Already a little closer than the gap allows before the frame starts.
    const stuck = createEnemy(2, 'lightTank');
    stuck.distance = 10 - gapBetween(lead, stuck) + 0.15;
    const game = fieldWith(lead, stuck);
    const before = stuck.distance;

    game.update(0.1);
    // Held where it stood: a plain clamp would have dragged it back to
    // leader.distance - gap, behind where it began the frame.
    expect(stuck.distance).toBe(before);
  });

  it('lets a lighter unit in another lane drive past a slower one', () => {
    // id 0 and id 1 sit in different lanes, and neither is heavy.
    const lead = createEnemy(0, 'infantry');
    lead.distance = 2;
    const follower = createEnemy(1, 'motorcycle');
    const game = fieldWith(lead, follower);

    for (let i = 0; i < 50; i++) game.update(0.1);
    expect(follower.distance).toBeGreaterThan(lead.distance);
  });
});

describe('Game', () => {
  it('starts with points, lives, no wave and the building phase', () => {
    const game = new Game();
    expect(game.wallet.points).toBe(START_POINTS);
    expect(game.lives).toBe(START_LIVES);
    expect(game.phase).toBe('building');
    expect(game.wave).toBe(0);
    expect(game.enemies).toHaveLength(0);
    expect(game.time).toBe(0);
    expect(game.score.total).toBe(0);
  });

  it('refuses to start a second wave while one is running', () => {
    const game = new Game();
    expect(game.startNextWave()).toBe(true);
    expect(game.wave).toBe(1);
    expect(game.phase).toBe('wave');
    expect(game.startNextWave()).toBe(false);
    expect(game.wave).toBe(1);
  });

  it('does not spawn or move anything in the building phase', () => {
    const game = new Game();
    const events = game.update(10);
    expect(events.spawned).toHaveLength(0);
    expect(events.leaked).toHaveLength(0);
    expect(events.shots).toHaveLength(0);
    expect(events.kills).toHaveLength(0);
    expect(events.waveCleared).toBeNull();
    expect(game.enemies).toHaveLength(0);
    expect(game.phase).toBe('building');
  });

  it('leaks every wave 1 infantry when there are no towers', () => {
    const game = new Game();
    game.startNextWave();
    const { count, damage } = waveTotals(1);

    const events = simulate(game, 'wave');

    expect(game.phase).toBe('building');
    const leaked = events.flatMap((e) => e.leaked);
    expect(leaked).toHaveLength(count);
    expect(leaked.every((enemy) => enemy.kind === 'infantry')).toBe(true);
    expect(game.lives).toBe(START_LIVES - damage);

    const bonus = WAVE_CLEAR_BONUS_BASE + 5 * 1;
    expect(game.wallet.points).toBe(START_POINTS + bonus);
    expect(game.score.total).toBe(bonus);

    const cleared = events.filter((e) => e.waveCleared !== null);
    expect(cleared).toHaveLength(1);
    expect(cleared[0].waveCleared).toBe(1);
  }, 30_000);

  it('kills the wave with MG nests along the path and pays out', () => {
    const game = new Game();
    // MG nests hugging the first path segment, next to the spawn.
    for (const [x, y] of [
      [1, 2],
      [1, 4],
      [3, 2],
      [3, 4],
    ] as const) {
      expect(game.buildTower('mg', x, y)).not.toBeNull();
    }
    expect(game.wallet.points).toBe(START_POINTS - 4 * 50);

    game.startNextWave();
    const events = simulate(game, 'wave');
    expect(game.phase).toBe('building');

    const kills = events.flatMap((e) => e.kills);
    const leaked = events.flatMap((e) => e.leaked);
    const { count } = waveTotals(1);
    expect(kills.length + leaked.length).toBe(count);
    expect(leaked.length).toBeLessThan(count);
    expect(kills.length).toBeGreaterThan(0);

    const bonus = WAVE_CLEAR_BONUS_BASE + 5 * 1;
    const killPay = kills.length * ENEMIES.infantry.reward;
    expect(game.wallet.points).toBe(START_POINTS - 4 * 50 + killPay + bonus);
    expect(game.score.total).toBe(killPay + bonus);
  }, 30_000);

  it('loses when lives run out and freezes the game afterwards', () => {
    const game = new Game();
    // A tower far from the path: it exists, but never fires during wave 1.
    const tower = game.buildTower('mg', 0, 15)!;
    expect(tower).not.toBeNull();
    game.lives = 1;
    game.startNextWave();

    const events = simulate(game, 'wave');
    expect(game.phase).toBe('lost');
    expect(game.lives).toBe(0);
    expect(events.flatMap((e) => e.leaked).length).toBeGreaterThan(0);

    // The game is over: updates do nothing and management is locked.
    expect(game.update(0.1)).toEqual({
      shots: [],
      kills: [],
      bazookaShots: [],
      enemyShots: [],
      towersDestroyed: [],
      spawned: [],
      leaked: [],
      strikes: [],
      waveCleared: null,
    });
    expect(game.buildTower('mg', 8, 8)).toBeNull();
    expect(game.upgradeTower(tower)).toBe(false);
    expect(game.sellTower(tower)).toBe(0);
    expect(game.buildWire(3, 3)).toBeNull();
  }, 30_000);

  it('clamps a huge dt to a quarter second', () => {
    const game = new Game();
    game.update(100);
    expect(game.time).toBe(0.25);

    game.startNextWave();
    const before = game.time;
    game.update(100);
    expect(game.time - before).toBe(0.25);
  });

  it('wins after clearing the final wave', () => {
    const game = new Game();
    game.wallet.earn(200_000);

    // Ring the whole path with fully upgraded howitzers.
    const spots: Array<{ x: number; y: number }> = [];
    for (const key of pathTiles(game.map)) {
      const [x, y] = key.split(',').map(Number);
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        if (game.buildings.canPlaceTower(x + dx, y + dy)) spots.push({ x: x + dx, y: y + dy });
      }
    }
    let built = 0;
    for (const spot of spots) {
      const tower = game.buildTower('howitzer', spot.x, spot.y);
      if (!tower) continue;
      expect(game.upgradeTower(tower)).toBe(true);
      expect(game.upgradeTower(tower)).toBe(true);
      built++;
    }
    expect(built).toBeGreaterThan(20);

    game.wave = MAX_WAVES - 1;
    expect(game.startNextWave()).toBe(true);
    expect(game.wave).toBe(MAX_WAVES);

    const events = simulate(game, 'wave', 20_000, 0.25);

    expect(game.phase).toBe('won');
    expect(game.lives).toBe(START_LIVES);
    const cleared = events.filter((e) => e.waveCleared !== null);
    expect(cleared).toHaveLength(1);
    expect(cleared[0].waveCleared).toBe(MAX_WAVES);
    expect(game.score.total).toBeGreaterThan(0);
  }, 60_000);
});