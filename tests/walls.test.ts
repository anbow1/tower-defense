import { describe, it, expect, beforeEach } from 'vitest';
import {
  Buildings,
  SELL_REFUND_RATE,
  WALL_REPAIR_RATE,
  blockingWall,
  canonicalEdge,
  wallRepairCost,
  wallSegment,
} from '../src/logic/buildings';
import type { Wall } from '../src/logic/buildings';
import { updateEnemyAttacks } from '../src/logic/combat';
import { Wallet } from '../src/logic/economy';
import { Game } from '../src/logic/game';
import { createEnemy } from '../src/logic/enemy';
import type { Enemy } from '../src/logic/enemy';
import { SANDBAG_WALL, ENEMIES, WALL_INFANTRY_FACTOR } from '../src/logic/data';
import { DEFAULT_MAP } from '../src/logic/map';
import type { EnemyKind } from '../src/logic/types';

let wallet: Wallet;
let buildings: Buildings;

beforeEach(() => {
  wallet = new Wallet(10_000);
  buildings = new Buildings(DEFAULT_MAP);
});

/** Enemy standing `along` tiles down the default path, ready to fire. */
function enemyAt(id: number, kind: EnemyKind, along: number): Enemy {
  const enemy = createEnemy(id, kind);
  enemy.distance = along;
  enemy.attackCooldown = 0;
  return enemy;
}

describe('canonicalEdge', () => {
  it('keeps N and W as they are', () => {
    expect(canonicalEdge(2, 5, 'N')).toEqual({ x: 2, y: 5, side: 'N' });
    expect(canonicalEdge(2, 5, 'W')).toEqual({ x: 2, y: 5, side: 'W' });
  });

  it('maps E of (x, y) onto W of (x + 1, y)', () => {
    expect(canonicalEdge(2, 5, 'E')).toEqual({ x: 3, y: 5, side: 'W' });
    // The same physical edge seen from both sides.
    expect(canonicalEdge(2, 5, 'E')).toEqual(canonicalEdge(3, 5, 'W'));
  });

  it('maps S of (x, y) onto N of (x, y + 1)', () => {
    expect(canonicalEdge(2, 5, 'S')).toEqual({ x: 2, y: 6, side: 'N' });
    expect(canonicalEdge(2, 5, 'S')).toEqual(canonicalEdge(2, 6, 'N'));
  });
});

describe('wallSegment', () => {
  it('runs along the north edge of the tile', () => {
    expect(wallSegment({ x: 2, y: 5, side: 'N' })).toEqual({
      a: { x: 1.5, y: 4.5 },
      b: { x: 2.5, y: 4.5 },
    });
  });

  it('runs along the west edge of the tile', () => {
    expect(wallSegment({ x: 2, y: 5, side: 'W' })).toEqual({
      a: { x: 1.5, y: 4.5 },
      b: { x: 1.5, y: 5.5 },
    });
  });
});

describe('Buildings.placeWall', () => {
  it('charges SANDBAG_WALL.cost and stores the wall on the canonical edge', () => {
    const wall = buildings.placeWall(2, 5, 'N', wallet)!;
    expect(wall).not.toBeNull();
    expect(wallet.points).toBe(10_000 - SANDBAG_WALL.cost);
    expect(wallet.points).toBe(9960);
    expect(wall.x).toBe(2);
    expect(wall.y).toBe(5);
    expect(wall.side).toBe('N');
    expect(wall.hp).toBe(SANDBAG_WALL.hp);
    expect(wall.maxHp).toBe(SANDBAG_WALL.hp);
    expect(wall.invested).toBe(SANDBAG_WALL.cost);
    expect(wall.destroyed).toBe(false);
  });

  it('shares the id counter with the towers', () => {
    const tower = buildings.placeTower('mg', 2, 5, wallet)!;
    const wall = buildings.placeWall(2, 5, 'N', wallet)!;
    expect(wall.id).toBe(tower.id + 1);
  });

  it('refuses a second wall on the same edge seen from the other side', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    // S of (2, 7) is N of (2, 8): the same edge.
    expect(buildings.canPlaceWall(2, 7, 'S')).toBe(false);
    expect(buildings.placeWall(2, 7, 'S', wallet)).toBeNull();
    expect(buildings.walls).toHaveLength(1);
    expect(buildings.walls[0]).toBe(wall);
  });

  it('refuses a second wall on the same east/west edge', () => {
    expect(buildings.placeWall(3, 5, 'W', wallet)).not.toBeNull();
    expect(buildings.canPlaceWall(2, 5, 'E')).toBe(false);
    expect(buildings.placeWall(2, 5, 'E', wallet)).toBeNull();
    expect(buildings.walls).toHaveLength(1);
  });

  it('frees the edge again once the wall is sold', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    expect(buildings.canPlaceWall(2, 8, 'N')).toBe(false);
    buildings.sellWall(wall, wallet);
    expect(buildings.canPlaceWall(2, 8, 'N')).toBe(true);
  });

  it('refuses an edge touching the road', () => {
    // (2, 3) is a road tile, so both of these edges touch it.
    expect(buildings.canPlaceWall(2, 3, 'N')).toBe(false);
    expect(buildings.canPlaceWall(2, 4, 'N')).toBe(false);
    expect(buildings.placeWall(2, 4, 'N', wallet)).toBeNull();
    expect(buildings.walls).toHaveLength(0);
  });

  it('refuses an edge hugging the rounded road where no tile is road', () => {
    // Neither (5, 5) nor (5, 4) is a road tile, but the edge midpoint is
    // under a tile from the walked route around the corner.
    expect(buildings.canPlaceWall(5, 5, 'N')).toBe(false);
  });

  it('refuses an edge across the whole road', () => {
    expect(buildings.canPlaceWall(6, 6, 'W')).toBe(false);
    expect(buildings.canPlaceWall(5, 6, 'E')).toBe(false);
  });

  it('refuses non-integer coordinates', () => {
    expect(buildings.canPlaceWall(2.5, 5, 'N')).toBe(false);
    expect(buildings.canPlaceWall(2, 5.5, 'N')).toBe(false);
    expect(buildings.placeWall(2.5, 5, 'N', wallet)).toBeNull();
  });

  it('allows an edge on the map border, where only one tile is inside', () => {
    expect(buildings.canPlaceWall(2, 0, 'N')).toBe(true);
    expect(buildings.canPlaceWall(2, 16, 'N')).toBe(true);
    expect(buildings.canPlaceWall(0, 5, 'W')).toBe(true);
  });

  it('refuses an edge with no tile inside the map at all', () => {
    expect(buildings.canPlaceWall(2, -1, 'N')).toBe(false);
    expect(buildings.placeWall(2, -1, 'N', wallet)).toBeNull();
  });

  it('does not spend when the wallet is short', () => {
    const poor = new Wallet(SANDBAG_WALL.cost - 1);
    expect(buildings.placeWall(2, 8, 'N', poor)).toBeNull();
    expect(poor.points).toBe(SANDBAG_WALL.cost - 1);
    expect(buildings.walls).toHaveLength(0);
  });

  it('lets a tower stand on a tile a wall borders', () => {
    expect(buildings.placeWall(2, 5, 'N', wallet)).not.toBeNull();
    expect(buildings.placeTower('mg', 2, 5, wallet)).not.toBeNull();
  });
});

describe('wallAt', () => {
  it('finds a north edge from both sides of it', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    expect(buildings.wallAt(2, 8, 'N')).toBe(wall);
    expect(buildings.wallAt(2, 7, 'S')).toBe(wall);
    expect(buildings.wallAt(2, 9, 'N')).toBeUndefined();
    expect(buildings.wallAt(2, 8, 'W')).toBeUndefined();
  });

  it('finds a west edge from both sides of it', () => {
    const wall = buildings.placeWall(3, 8, 'W', wallet)!;
    expect(buildings.wallAt(3, 8, 'W')).toBe(wall);
    expect(buildings.wallAt(2, 8, 'E')).toBe(wall);
    expect(buildings.wallAt(3, 9, 'W')).toBeUndefined();
  });

  it('still finds rubble', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    expect(buildings.damageWall(wall, 1000)).toBe(true);
    expect(buildings.wallAt(2, 7, 'S')).toBe(wall);
  });
});

describe('blockingWall', () => {
  it('picks the crossing closest to the shooter', () => {
    const near = buildings.placeWall(2, 5, 'N', wallet)!; // edge at y = 4.5
    buildings.placeWall(2, 6, 'N', wallet)!; // y = 5.5
    buildings.placeWall(2, 7, 'N', wallet)!; // y = 6.5

    const hit = blockingWall(buildings.walls, { x: 2, y: 3 }, { x: 2, y: 7 });
    expect(hit).not.toBeNull();
    expect(hit!.wall).toBe(near);
    expect(hit!.point).toEqual({ x: 2, y: 4.5 });
  });

  it('ignores rubble', () => {
    const near = buildings.placeWall(2, 5, 'N', wallet)!;
    const next = buildings.placeWall(2, 6, 'N', wallet)!;
    expect(buildings.damageWall(near, 1000)).toBe(true);

    const hit = blockingWall(buildings.walls, { x: 2, y: 3 }, { x: 2, y: 7 });
    expect(hit!.wall).toBe(next);
    expect(hit!.point).toEqual({ x: 2, y: 5.5 });
  });

  it('ignores walls the line never crosses', () => {
    // A wall on the west edge of (2, 5) sits at x = 1.5, off the line x = 2.
    buildings.placeWall(2, 5, 'W', wallet)!;
    expect(blockingWall(buildings.walls, { x: 2, y: 3 }, { x: 2, y: 7 })).toBeNull();
  });

  it('returns null with no walls at all', () => {
    expect(blockingWall(buildings.walls, { x: 2, y: 3 }, { x: 2, y: 7 })).toBeNull();
  });
});

describe('damageWall', () => {
  it('subtracts damage without destroying', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    expect(buildings.damageWall(wall, 100)).toBe(false);
    expect(wall.hp).toBe(SANDBAG_WALL.hp - 100);
    expect(wall.destroyed).toBe(false);
  });

  it('the lethal hit returns true once and leaves the rubble in place', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    buildings.damageWall(wall, 100);
    expect(buildings.damageWall(wall, 250)).toBe(true);
    expect(wall.hp).toBe(0);
    expect(wall.destroyed).toBe(true);
    expect(buildings.walls).toContain(wall);

    // Further hits on rubble do nothing and report nothing.
    expect(buildings.damageWall(wall, 10)).toBe(false);
    expect(wall.hp).toBe(0);
  });

  it('ignores zero and negative amounts', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    expect(buildings.damageWall(wall, 0)).toBe(false);
    expect(buildings.damageWall(wall, -50)).toBe(false);
    expect(wall.hp).toBe(SANDBAG_WALL.hp);
  });
});

describe('wallRepairCost', () => {
  it('is 0 for a wall at full health', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    expect(wallRepairCost(wall)).toBe(0);
  });

  it('costs 75% of the sandbags when destroyed', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    buildings.damageWall(wall, 1000);
    expect(wallRepairCost(wall)).toBe(30);
    expect(wallRepairCost(wall)).toBe(
      Math.max(1, Math.ceil(SANDBAG_WALL.cost * WALL_REPAIR_RATE)),
    );
  });

  it('scales with the missing fraction of health', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    buildings.damageWall(wall, SANDBAG_WALL.hp / 2);
    expect(wallRepairCost(wall)).toBe(Math.ceil(SANDBAG_WALL.cost * WALL_REPAIR_RATE * 0.5));
    expect(wallRepairCost(wall)).toBe(15);
  });

  it('costs at least 1 point for any damage', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    buildings.damageWall(wall, 1);
    expect(wallRepairCost(wall)).toBe(1);
  });
});

describe('Buildings.repairWall', () => {
  it('spends exactly wallRepairCost and clears the rubble', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    buildings.damageWall(wall, 1000);
    const cost = wallRepairCost(wall);
    const points = wallet.points;

    expect(buildings.repairWall(wall, wallet)).toBe(true);
    expect(wallet.points).toBe(points - cost);
    expect(wall.hp).toBe(wall.maxHp);
    expect(wall.destroyed).toBe(false);
  });

  it('refuses without spending when the wallet is short', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    buildings.damageWall(wall, 1000);
    const poor = new Wallet(29);

    expect(buildings.repairWall(wall, poor)).toBe(false);
    expect(poor.points).toBe(29);
    expect(wall.destroyed).toBe(true);
  });

  it('does nothing for a wall at full health', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    const points = wallet.points;
    expect(buildings.repairWall(wall, wallet)).toBe(false);
    expect(wallet.points).toBe(points);
  });
});

describe('Buildings.sellWall', () => {
  it('refunds the sell rate and removes the wall', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    const points = wallet.points; // already 40 poorer than the start
    const expected = Math.floor(SANDBAG_WALL.cost * SELL_REFUND_RATE);
    expect(expected).toBe(24);

    expect(buildings.sellWall(wall, wallet)).toBe(expected);
    expect(wallet.points).toBe(points + expected);
    expect(buildings.walls).toHaveLength(0);
  });

  it('refunds half as much for rubble', () => {
    const wall = buildings.placeWall(2, 8, 'N', wallet)!;
    buildings.damageWall(wall, 1000);
    const points = wallet.points;
    const expected = Math.floor(SANDBAG_WALL.cost * SELL_REFUND_RATE * 0.5);
    expect(expected).toBe(12);

    expect(buildings.sellWall(wall, wallet)).toBe(expected);
    expect(wallet.points).toBe(points + 12);
  });

  it('earns nothing for a wall it does not own', () => {
    const stray: Wall = {
      id: 999,
      x: 2,
      y: 8,
      side: 'N',
      hp: SANDBAG_WALL.hp,
      maxHp: SANDBAG_WALL.hp,
      destroyed: false,
      invested: SANDBAG_WALL.cost,
    };
    const points = wallet.points;
    expect(buildings.sellWall(stray, wallet)).toBe(0);
    expect(wallet.points).toBe(points);
  });
});

describe('enemy fire against a wall', () => {
  /** The tower at (2, 5) with a wall on its north edge, and an enemy on the road at (2, 3). */
  function defended(wallSide: 'N' = 'N') {
    const wall = buildings.placeWall(2, 5, wallSide, wallet)!;
    const tower = buildings.placeTower('mg', 2, 5, wallet)!;
    return { wall, tower };
  }

  it('an infantry shot does 30% to the wall and nothing to the tower', () => {
    const { wall, tower } = defended();
    const enemy = enemyAt(1, 'infantry', 2);

    const result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(result.enemyShots).toHaveLength(1);
    expect(result.enemyShots[0].towerId).toBe(tower.id);
    expect(result.enemyShots[0].wallId).toBe(wall.id);
    // The shot stops on the wall, it does not reach the tower.
    expect(result.enemyShots[0].to).toEqual({ x: 2, y: 4.5 });
    expect(result.enemyShots[0].from).toEqual({ x: 2, y: 3 });

    expect(wall.hp).toBeCloseTo(SANDBAG_WALL.hp - ENEMIES.infantry.attack.damage * WALL_INFANTRY_FACTOR);
    expect(tower.hp).toBe(tower.maxHp);
    expect(result.towersDestroyed).toHaveLength(0);
    expect(result.wallsDestroyed).toHaveLength(0);
  });

  it('a vehicle shot does full damage to the wall', () => {
    const { wall, tower } = defended();
    const enemy = enemyAt(1, 'lightTank', 2);

    const result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(result.enemyShots).toHaveLength(1);
    expect(result.enemyShots[0].wallId).toBe(wall.id);
    expect(wall.hp).toBe(SANDBAG_WALL.hp - ENEMIES.lightTank.attack.damage);
    expect(tower.hp).toBe(tower.maxHp);
  });

  it('the shot that breaks the wall emits a destroyed event, then the tower is hit', () => {
    const { wall, tower } = defended();
    // Leave the wall one hit short.
    buildings.damageWall(wall, wall.maxHp - 0.5);
    const enemy = enemyAt(1, 'infantry', 2);

    const first = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(first.wallsDestroyed).toEqual([
      { wallId: wall.id, x: 2, y: 5, side: 'N', enemyId: 1 },
    ]);
    expect(first.towersDestroyed).toHaveLength(0);
    expect(tower.hp).toBe(tower.maxHp);
    expect(wall.destroyed).toBe(true);

    // The rubble no longer blocks: the next shot lands on the tower.
    enemy.attackCooldown = 0;
    const second = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(second.enemyShots).toHaveLength(1);
    expect(second.enemyShots[0].wallId).toBeUndefined();
    expect(second.enemyShots[0].to).toEqual({ x: 2, y: 5 });
    expect(tower.hp).toBe(tower.maxHp - ENEMIES.infantry.attack.damage);
    expect(second.wallsDestroyed).toHaveLength(0);
  });

  it('an unblocked shot behaves exactly as before', () => {
    const tower = buildings.placeTower('mg', 2, 5, wallet)!;
    const enemy = enemyAt(1, 'infantry', 2);

    const result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(result.enemyShots).toHaveLength(1);
    expect(result.enemyShots[0]).toEqual({
      enemyId: 1,
      enemyKind: 'infantry',
      towerId: tower.id,
      from: { x: 2, y: 3 },
      to: { x: 2, y: 5 },
    });
    expect(tower.hp).toBe(tower.maxHp - ENEMIES.infantry.attack.damage);
    expect(result.wallsDestroyed).toHaveLength(0);
  });

  it('a wall that does not cross the line of fire changes nothing', () => {
    // A wall on the west edge of the tower tile is off the shot line x = 2.
    const wall = buildings.placeWall(2, 5, 'W', wallet)!;
    const tower = buildings.placeTower('mg', 2, 5, wallet)!;
    const enemy = enemyAt(1, 'infantry', 2);

    const result = updateEnemyAttacks([enemy], buildings, DEFAULT_MAP, 0);
    expect(result.enemyShots[0].wallId).toBeUndefined();
    expect(wall.hp).toBe(wall.maxHp);
    expect(tower.hp).toBe(tower.maxHp - ENEMIES.infantry.attack.damage);
  });
});

describe('Game wall management', () => {
  it('buildWall charges the wallet and repairWall heals it', () => {
    const game = new Game();
    const start = game.wallet.points;
    const wall = game.buildWall(2, 8, 'N')!;
    expect(wall).not.toBeNull();
    expect(game.wallet.points).toBe(start - SANDBAG_WALL.cost);
    game.buildings.damageWall(wall, 1000);
    const points = game.wallet.points;

    expect(game.repairWall(wall)).toBe(true);
    expect(game.wallet.points).toBe(points - 30);
    expect(wall.hp).toBe(wall.maxHp);
    expect(wall.destroyed).toBe(false);
  });

  it('sellWall pays out and clears the edge', () => {
    const game = new Game();
    const wall = game.buildWall(2, 8, 'N')!;
    const points = game.wallet.points;

    expect(game.sellWall(wall)).toBe(24);
    expect(game.wallet.points).toBe(points + 24);
    expect(game.buildings.walls).toHaveLength(0);
  });

  it('is locked once the game is lost', () => {
    const game = new Game();
    const wall = game.buildWall(2, 8, 'N')!;
    game.buildings.damageWall(wall, 1000);
    game.lives = 1;
    game.startNextWave();
    while (game.phase === 'wave') game.update(0.25);
    expect(game.phase).toBe('lost');

    expect(game.buildWall(3, 8, 'N')).toBeNull();
    expect(game.repairWall(wall)).toBe(false);
    expect(game.sellWall(wall)).toBe(0);
    expect(wall.destroyed).toBe(true);
  });
});