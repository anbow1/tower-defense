import { describe, it, expect, beforeEach } from 'vitest';
import {
  Buildings,
  REPAIR_COST_RATE,
  SELL_REFUND_RATE,
  repairCost,
} from '../src/logic/buildings';
import type { Tower } from '../src/logic/buildings';
import { updateTowers } from '../src/logic/combat';
import { Wallet } from '../src/logic/economy';
import { Game } from '../src/logic/game';
import { createEnemy } from '../src/logic/enemy';
import { TOWERS } from '../src/logic/data';
import { DEFAULT_MAP } from '../src/logic/map';
import type { Enemy } from '../src/logic/enemy';

let wallet: Wallet;
let buildings: Buildings;

beforeEach(() => {
  wallet = new Wallet(10_000);
  buildings = new Buildings(DEFAULT_MAP);
});

/** Enemy standing `along` tiles down the default path. */
function enemyAt(id: number, along: number): Enemy {
  const enemy = createEnemy(id, 'infantry');
  enemy.distance = along;
  return enemy;
}

describe('tower hit points', () => {
  it('placeTower starts at full hp for level 0 and is not destroyed', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    expect(tower.hp).toBe(TOWERS.mg.levels[0].hp);
    expect(tower.maxHp).toBe(TOWERS.mg.levels[0].hp);
    expect(tower.hp).toBe(120);
    expect(tower.destroyed).toBe(false);
  });
});

describe('damageTower', () => {
  it('subtracts damage without destroying', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    expect(buildings.damageTower(tower, 50)).toBe(false);
    expect(tower.hp).toBe(70);
    expect(tower.destroyed).toBe(false);
  });

  it('the lethal hit returns true once, zeroes hp and flags destroyed', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.damageTower(tower, 50);
    expect(buildings.damageTower(tower, 100)).toBe(true);
    expect(tower.hp).toBe(0);
    expect(tower.destroyed).toBe(true);

    // Further hits on a wreck do nothing and report nothing.
    expect(buildings.damageTower(tower, 10)).toBe(false);
    expect(tower.hp).toBe(0);
  });

  it('ignores zero and negative amounts', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    expect(buildings.damageTower(tower, 0)).toBe(false);
    expect(buildings.damageTower(tower, -20)).toBe(false);
    expect(tower.hp).toBe(120);
  });

  it('a destroyed tower still occupies its tile', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.damageTower(tower, 1000);
    expect(buildings.canPlaceTower(1, 1)).toBe(false);
    expect(buildings.towerAt(1, 1)).toBe(tower);
  });
});

describe('destroyed towers and combat', () => {
  it('does not fire even with a target in range and cooldown 0', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    const enemy = enemyAt(1, 3);
    tower.cooldown = 0;
    expect(buildings.damageTower(tower, 1000)).toBe(true);

    const result = updateTowers(buildings, [enemy], DEFAULT_MAP, 0);
    expect(result.shots).toHaveLength(0);
    expect(result.kills).toHaveLength(0);
    expect(enemy.hp).toBe(enemy.maxHp);
  });

  it('does not tick its cooldown', () => {
    const tower = buildings.placeTower('mg', 3, 4, wallet)!;
    tower.cooldown = 2;
    buildings.damageTower(tower, 1000);

    updateTowers(buildings, [enemyAt(1, 3)], DEFAULT_MAP, 1);
    expect(tower.cooldown).toBe(2);
  });
});

describe('repairCost', () => {
  it('is 0 for a tower at full health', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    expect(repairCost(tower)).toBe(0);
  });

  it('scales with the missing fraction of health', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    // invested 50, maxHp 120, half damaged: 50 * 0.25 * 0.5 = 6.25 -> 7.
    buildings.damageTower(tower, 60);
    expect(tower.hp).toBe(60);
    expect(repairCost(tower)).toBe(Math.ceil(50 * REPAIR_COST_RATE * 0.5));
    expect(repairCost(tower)).toBe(7);
  });

  it('costs a quarter of the invested points when destroyed', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.damageTower(tower, 1000);
    expect(tower.hp).toBe(0);
    expect(repairCost(tower)).toBe(Math.max(1, Math.ceil(50 * REPAIR_COST_RATE * 1)));
    expect(repairCost(tower)).toBe(13);
  });

  it('costs at least 1 point for any damage', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.damageTower(tower, 1);
    expect(repairCost(tower)).toBe(1);
  });
});

describe('repairTower', () => {
  it('spends exactly repairCost, restores hp and clears destroyed', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.damageTower(tower, 1000);
    const cost = repairCost(tower);
    expect(cost).toBe(13);
    const points = wallet.points;

    expect(buildings.repairTower(tower, wallet)).toBe(true);
    expect(wallet.points).toBe(points - cost);
    expect(tower.hp).toBe(tower.maxHp);
    expect(tower.destroyed).toBe(false);
  });

  it('refuses without spending when the wallet is short', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.damageTower(tower, 1000);
    const poor = new Wallet(12);

    expect(buildings.repairTower(tower, poor)).toBe(false);
    expect(poor.points).toBe(12);
    expect(tower.hp).toBe(0);
    expect(tower.destroyed).toBe(true);
  });

  it('does nothing for a tower at full health', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    const points = wallet.points;
    expect(buildings.repairTower(tower, wallet)).toBe(false);
    expect(wallet.points).toBe(points);
  });
});

describe('rocket launcher', () => {
  it('is built, upgraded twice and its splash kills a cluster', () => {
    const tower = buildings.placeTower('rocket', 3, 4, wallet)!;
    expect(tower.kind).toBe('rocket');
    expect(tower.hp).toBe(TOWERS.rocket.levels[0].hp);
    expect(wallet.points).toBe(10_000 - TOWERS.rocket.levels[0].cost);

    expect(buildings.upgradeTower(tower, wallet)).toBe(true);
    expect(buildings.upgradeTower(tower, wallet)).toBe(true);
    expect(tower.level).toBe(2);
    expect(tower.maxHp).toBe(TOWERS.rocket.levels[2].hp);
    expect(buildings.upgradeCost(tower)).toBeNull();

    // Three infantry packed within one splash radius of each other.
    tower.cooldown = 0;
    const enemies = [enemyAt(1, 2.5), enemyAt(2, 3), enemyAt(3, 3.5)];
    const result = updateTowers(buildings, enemies, DEFAULT_MAP, 0.1);

    expect(result.shots).toHaveLength(1);
    expect(result.shots[0].towerKind).toBe('rocket');
    expect(result.kills).toHaveLength(3);
    expect(result.shots[0].splashRadius).toBe(TOWERS.rocket.levels[2].splashRadius);
  });

  it('reaches further than the howitzer', () => {
    const rocket = TOWERS.rocket.levels[0].range;
    const howitzer = TOWERS.howitzer.levels[0].range;
    expect(rocket).toBeGreaterThan(howitzer);
    expect(TOWERS.rocket.levels[0].cost).toBeGreaterThan(TOWERS.howitzer.levels[0].cost);
  });
});

describe('upgrades and hit points', () => {
  it('refuses to upgrade a destroyed tower and spends nothing', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.damageTower(tower, 1000);
    const points = wallet.points;

    expect(buildings.upgradeTower(tower, wallet)).toBe(false);
    expect(wallet.points).toBe(points);
    expect(tower.level).toBe(0);
  });

  it('adds the hp difference of the new level without healing', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.damageTower(tower, 50); // hp 70 of 120
    expect(buildings.upgradeTower(tower, wallet)).toBe(true);
    expect(tower.level).toBe(1);
    expect(tower.maxHp).toBe(TOWERS.mg.levels[1].hp);
    expect(tower.maxHp).toBe(170);
    // New armour is added on top of the damage: 70 + (170 - 120) = 120.
    expect(tower.hp).toBe(120);
    expect(tower.destroyed).toBe(false);
  });
});

describe('selling a destroyed tower', () => {
  it('refunds half the usual rate', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.upgradeTower(tower, wallet); // invested 110
    buildings.damageTower(tower, 1000);
    const expected = Math.floor(110 * SELL_REFUND_RATE * 0.5);
    expect(buildings.sellValue(tower)).toBe(expected);
    expect(buildings.sellValue(tower)).toBe(33);
  });

  it('an undamaged tower still sells for the full rate', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    expect(buildings.sellValue(tower)).toBe(Math.floor(50 * SELL_REFUND_RATE));
    expect(buildings.sellValue(tower)).toBe(30);
  });
});

describe('Game.repairTower', () => {
  it('repairs in the building phase', () => {
    const game = new Game();
    const tower = game.buildTower('mg', 1, 1)!;
    game.buildings.damageTower(tower, 1000);
    const cost = repairCost(tower);
    const points = game.wallet.points;

    expect(game.repairTower(tower)).toBe(true);
    expect(game.wallet.points).toBe(points - cost);
    expect(tower.hp).toBe(tower.maxHp);
    expect(tower.destroyed).toBe(false);
  });

  it('refuses when the tower needs no repair', () => {
    const game = new Game();
    const tower = game.buildTower('mg', 1, 1)!;
    expect(game.repairTower(tower)).toBe(false);
  });

  it('is locked once the game is lost', () => {
    const game = new Game();
    const tower = game.buildTower('mg', 1, 1)!;
    game.buildings.damageTower(tower, 1000);
    game.lives = 1;
    game.startNextWave();
    while (game.phase === 'wave') game.update(0.25);
    expect(game.phase).toBe('lost');
    expect(game.repairTower(tower)).toBe(false);
    expect(tower.destroyed).toBe(true);
  });
});

