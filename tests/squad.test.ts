import { describe, it, expect, beforeEach } from 'vitest';
import { Buildings } from '../src/logic/buildings';
import { Wallet } from '../src/logic/economy';
import { Game } from '../src/logic/game';
import { updateTowers } from '../src/logic/combat';
import { createEnemy } from '../src/logic/enemy';
import type { Enemy } from '../src/logic/enemy';
import { ENEMIES, TOWERS } from '../src/logic/data';
import { DEFAULT_MAP } from '../src/logic/map';

let wallet: Wallet;
let buildings: Buildings;

beforeEach(() => {
  wallet = new Wallet(10_000);
  buildings = new Buildings(DEFAULT_MAP);
});

/** Enemy standing `along` tiles down the default path. */
function enemyAt(id: number, along: number, kind: Enemy['kind'] = 'infantry'): Enemy {
  const enemy = createEnemy(id, kind);
  enemy.distance = along;
  return enemy;
}

describe('infantry squad', () => {
  it('costs 30, the cheapest unit, and starts with a full bazooka load', () => {
    expect(TOWERS.squad.levels[0].cost).toBe(30);
    for (const kind of ['mg', 'mortar', 'atGun', 'howitzer', 'rocket'] as const) {
      expect(TOWERS.squad.levels[0].cost).toBeLessThan(TOWERS[kind].levels[0].cost);
    }

    const tower = buildings.placeTower('squad', 3, 4, wallet)!;
    expect(tower).not.toBeNull();
    expect(wallet.points).toBe(10_000 - 30);
    expect(tower.hp).toBe(TOWERS.squad.levels[0].hp);
    expect(tower.bazookaShots).toBe(2);
    expect(tower.bazookaCooldown).toBe(0);
  });

  it('builds through the Game for its level 0 cost', () => {
    const game = new Game();
    const tower = game.buildTower('squad', 3, 4)!;
    expect(tower).not.toBeNull();
    expect(game.wallet.points).toBe(250 - TOWERS.squad.levels[0].cost);
    expect(tower.bazookaShots).toBe(TOWERS.squad.levels[0].bazooka!.shotsPerWave);
  });
});

describe('squad bazooka', () => {
  it('fires only at vehicles with armor >= 8', () => {
    const tower = buildings.placeTower('squad', 3, 4, wallet)!;
    const halftrack = enemyAt(1, 3, 'halftrack'); // vehicle, armor 12
    const motorcycle = enemyAt(2, 2.5, 'motorcycle'); // vehicle, armor 2
    const infantry = enemyAt(3, 2, 'infantry'); // not a vehicle

    const { bazookaShots } = updateTowers(buildings, [halftrack, motorcycle, infantry], DEFAULT_MAP, 0);
    expect(bazookaShots).toHaveLength(1);
    expect(bazookaShots[0].targetId).toBe(halftrack.id);
    expect(bazookaShots[0].towerId).toBe(tower.id);
    expect(bazookaShots[0].x).toBe(tower.x);
    expect(bazookaShots[0].y).toBe(tower.y);
    // The soft targets take no bazooka damage.
    expect(motorcycle.hp).toBe(motorcycle.maxHp);
    expect(infantry.hp).toBe(infantry.maxHp);
  });

  it('counts armor exactly 8 as worth a shot', () => {
    buildings.placeTower('squad', 3, 4, wallet)!;
    const artillery = enemyAt(1, 3, 'artillery'); // vehicle, armor 8
    expect(ENEMIES.artillery.armor).toBe(8);

    const { bazookaShots } = updateTowers(buildings, [artillery], DEFAULT_MAP, 0);
    expect(bazookaShots).toHaveLength(1);
    expect(bazookaShots[0].targetId).toBe(artillery.id);
  });

  it('spares a motorcycle even when it is the only vehicle around', () => {
    const tower = buildings.placeTower('squad', 3, 4, wallet)!;
    const motorcycle = enemyAt(1, 3, 'motorcycle');

    const { shots, bazookaShots } = updateTowers(buildings, [motorcycle], DEFAULT_MAP, 0);
    expect(bazookaShots).toHaveLength(0);
    expect(shots).toHaveLength(1); // the rifles keep firing
    expect(tower.bazookaShots).toBe(2); // ammo untouched
  });

  it('picks the armoured vehicle with the highest armor', () => {
    buildings.placeTower('squad', 3, 4, wallet)!;
    const halftrack = enemyAt(1, 3, 'halftrack'); // further along, armor 12
    const tank = enemyAt(2, 2, 'lightTank'); // closer, armor 20

    const { bazookaShots } = updateTowers(buildings, [halftrack, tank], DEFAULT_MAP, 0);
    expect(bazookaShots).toHaveLength(1);
    expect(bazookaShots[0].targetId).toBe(tank.id);
  });

  it('respects the reload between shots', () => {
    const tower = buildings.placeTower('squad', 3, 4, wallet)!;
    const tank = enemyAt(1, 3, 'lightTank');

    const first = updateTowers(buildings, [tank], DEFAULT_MAP, 0);
    expect(first.bazookaShots).toHaveLength(1);
    expect(tower.bazookaShots).toBe(1);
    expect(tower.bazookaCooldown).toBeCloseTo(TOWERS.squad.levels[0].bazooka!.reload);

    // One second later the reload is not done, even with a shot left.
    const second = updateTowers(buildings, [tank], DEFAULT_MAP, 1);
    expect(second.bazookaShots).toHaveLength(0);
    expect(tower.bazookaShots).toBe(1);
  });

  it('fires at most shotsPerWave times per wave, then goes quiet', () => {
    const tower = buildings.placeTower('squad', 3, 4, wallet)!;
    const tank = enemyAt(1, 3, 'lightTank'); // 700 hp survives two bazooka hits

    let fired = 0;
    // Six ticks, each past the 2.5 s reload.
    for (let i = 0; i < 6; i++) {
      fired += updateTowers(buildings, [tank], DEFAULT_MAP, 2.6).bazookaShots.length;
    }
    expect(fired).toBe(TOWERS.squad.levels[0].bazooka!.shotsPerWave);
    expect(tower.bazookaShots).toBe(0);
    expect(tank.alive).toBe(true);
  });

  it('refills to the level count when the next wave starts', () => {
    const game = new Game();
    const tower = game.buildTower('squad', 3, 4)!;
    expect(tower.bazookaShots).toBe(2);

    // Spend the whole load, then start the next wave.
    tower.bazookaShots = 0;
    expect(game.startNextWave()).toBe(true);
    expect(tower.bazookaShots).toBe(2);
  });

  it('reloadBazookas leaves towers without a bazooka at zero', () => {
    const mg = buildings.placeTower('mg', 1, 1, wallet)!;
    const squad = buildings.placeTower('squad', 2, 2, wallet)!;
    squad.bazookaShots = 0;

    buildings.reloadBazookas();
    expect(squad.bazookaShots).toBe(2);
    expect(mg.bazookaShots).toBe(0);
  });

  it('upgrading rearms the squad to the new level count', () => {
    const tower = buildings.placeTower('squad', 3, 4, wallet)!;
    expect(tower.bazookaShots).toBe(2);

    expect(buildings.upgradeTower(tower, wallet)).toBe(true);
    expect(tower.bazookaShots).toBe(3);

    // Spent mid-wave, the upgrade still brings the full new load.
    tower.bazookaShots = 0;
    expect(buildings.upgradeTower(tower, wallet)).toBe(true);
    expect(tower.level).toBe(2);
    expect(tower.bazookaShots).toBe(4);
  });

  it('a destroyed squad fires neither rifles nor bazooka', () => {
    const tower = buildings.placeTower('squad', 3, 4, wallet)!;
    const tank = enemyAt(1, 3, 'lightTank');
    buildings.damageTower(tower, tower.maxHp);

    const result = updateTowers(buildings, [tank], DEFAULT_MAP, 0);
    expect(result.shots).toHaveLength(0);
    expect(result.bazookaShots).toHaveLength(0);
    expect(tower.bazookaShots).toBe(2);
  });
});

describe('squad rifles', () => {
  it('still shoot infantry for the level damage', () => {
    buildings.placeTower('squad', 3, 4, wallet)!;
    const infantry = enemyAt(1, 3, 'infantry'); // 40 hp, no armor

    const { shots, bazookaShots, kills } = updateTowers(buildings, [infantry], DEFAULT_MAP, 0);
    expect(shots).toHaveLength(1);
    expect(shots[0].towerKind).toBe('squad');
    expect(bazookaShots).toHaveLength(0); // no vehicle in range
    expect(kills).toHaveLength(0);
    expect(infantry.hp).toBe(infantry.maxHp - TOWERS.squad.levels[0].damage);
  });
});