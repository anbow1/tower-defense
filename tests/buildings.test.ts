import { describe, it, expect, beforeEach } from 'vitest';
import { Buildings, towerStats } from '../src/logic/buildings';
import { Wallet } from '../src/logic/economy';
import { BARBED_WIRE, TOWERS } from '../src/logic/data';
import { DEFAULT_MAP } from '../src/logic/map';

let map: typeof DEFAULT_MAP;
let wallet: Wallet;
let buildings: Buildings;

beforeEach(() => {
  map = DEFAULT_MAP;
  wallet = new Wallet(1000);
  buildings = new Buildings(map);
});

describe('Buildings.placeTower', () => {
  it('refuses to place on a path tile', () => {
    expect(buildings.canPlaceTower(3, 3)).toBe(false);
    expect(buildings.placeTower('mg', 3, 3, wallet)).toBeNull();
    expect(buildings.towers).toHaveLength(0);
    expect(wallet.points).toBe(1000);
  });

  it('refuses to place outside the map', () => {
    expect(buildings.placeTower('mg', 24, 5, wallet)).toBeNull();
    expect(buildings.placeTower('mg', 5, -1, wallet)).toBeNull();
    expect(buildings.towers).toHaveLength(0);
  });

  it('refuses non-integer coordinates', () => {
    expect(buildings.canPlaceTower(1.5, 1)).toBe(false);
    expect(buildings.canPlaceTower(1, 1.5)).toBe(false);
    expect(buildings.placeTower('mg', 1.5, 1, wallet)).toBeNull();
  });

  it('refuses a second tower on an occupied tile', () => {
    const first = buildings.placeTower('mg', 1, 1, wallet);
    expect(first).not.toBeNull();
    expect(buildings.towerAt(1, 1)).toBe(first);
    expect(buildings.canPlaceTower(1, 1)).toBe(false);

    const second = buildings.placeTower('mg', 1, 1, wallet);
    expect(second).toBeNull();
    expect(buildings.towers).toHaveLength(1);
    expect(wallet.points).toBe(1000 - TOWERS.mg.levels[0].cost);
  });

  it('spends the level 0 price (50 for mg) and starts at level 0', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet);
    expect(tower).not.toBeNull();
    expect(wallet.points).toBe(950);
    expect(tower!.kind).toBe('mg');
    expect(tower!.level).toBe(0);
    expect(tower!.cooldown).toBe(0);
    expect(tower!.invested).toBe(50);
    expect(tower!.kills).toBe(0);
  });

  it('returns null and spends nothing when the wallet is too poor', () => {
    const poor = new Wallet(49);
    expect(buildings.placeTower('mg', 1, 1, poor)).toBeNull();
    expect(buildings.towers).toHaveLength(0);
    expect(poor.points).toBe(49);
  });

  it('reports stats for the current level', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    expect(towerStats(tower)).toBe(TOWERS.mg.levels[0]);
    expect(towerStats(tower).damage).toBe(7);
  });
});

describe('Buildings ids', () => {
  it('starts at 1 and is unique across towers and wires', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    const tower2 = buildings.placeTower('mg', 2, 1, wallet)!;
    const wire = buildings.placeWire(3, 3, wallet)!;

    expect(tower.id).toBe(1);
    expect(tower2.id).toBe(2);
    expect(wire.id).toBe(3);
    expect(new Set([tower.id, tower2.id, wire.id]).size).toBe(3);
  });
});

describe('Buildings.upgradeTower', () => {
  it('upgrades through levels 2 and 3, adding the cost to invested', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    const pointsAfterBuy = wallet.points;

    expect(buildings.upgradeCost(tower)).toBe(60);
    expect(buildings.upgradeTower(tower, wallet)).toBe(true);
    expect(tower.level).toBe(1);
    expect(tower.invested).toBe(50 + 60);
    expect(wallet.points).toBe(pointsAfterBuy - 60);
    expect(towerStats(tower)).toBe(TOWERS.mg.levels[1]);

    expect(buildings.upgradeCost(tower)).toBe(90);
    expect(buildings.upgradeTower(tower, wallet)).toBe(true);
    expect(tower.level).toBe(2);
    expect(tower.invested).toBe(50 + 60 + 90);
    expect(towerStats(tower)).toBe(TOWERS.mg.levels[2]);
  });

  it('fails at max level and spends no points', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.upgradeTower(tower, wallet);
    buildings.upgradeTower(tower, wallet);
    const points = wallet.points;

    expect(buildings.upgradeCost(tower)).toBeNull();
    expect(buildings.upgradeTower(tower, wallet)).toBe(false);
    expect(wallet.points).toBe(points);
    expect(tower.level).toBe(2);
    expect(tower.invested).toBe(200);
  });

  it('fails without money and leaves the level alone', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    const poor = new Wallet(10);

    expect(buildings.upgradeTower(tower, poor)).toBe(false);
    expect(poor.points).toBe(10);
    expect(tower.level).toBe(0);
    expect(tower.invested).toBe(50);
  });
});

describe('Buildings selling', () => {
  it('sellValue after mg L1+L2 is floor((50+60)*0.6) = 66', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    buildings.upgradeTower(tower, wallet);
    expect(tower.invested).toBe(110);
    expect(buildings.sellValue(tower)).toBe(66);
  });

  it('sells a fresh mg for floor(50*0.6) = 30', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    expect(buildings.sellValue(tower)).toBe(30);
  });

  it('sell removes the tower and adds the refund to the wallet', () => {
    const tower = buildings.placeTower('mg', 1, 1, wallet)!;
    const points = wallet.points;

    expect(buildings.sellTower(tower, wallet)).toBe(30);
    expect(wallet.points).toBe(points + 30);
    expect(buildings.towers).toHaveLength(0);
    expect(buildings.towerAt(1, 1)).toBeUndefined();
    expect(buildings.canPlaceTower(1, 1)).toBe(true);
  });
});

describe('Buildings wire', () => {
  it('is only placeable on path tiles', () => {
    expect(buildings.canPlaceWire(1, 1)).toBe(false);
    expect(buildings.canPlaceWire(12, 12)).toBe(false);
    expect(buildings.placeWire(1, 1, wallet)).toBeNull();
    expect(buildings.wires).toHaveLength(0);

    expect(buildings.canPlaceWire(3, 3)).toBe(true);
    expect(buildings.placeWire(3, 3, wallet)).not.toBeNull();
    expect(wallet.points).toBe(1000 - BARBED_WIRE.cost);
  });

  it('is not placeable on the spawn or base tile', () => {
    const first = map.path[0];
    const last = map.path[map.path.length - 1];
    expect(buildings.canPlaceWire(first.x, first.y)).toBe(false);
    expect(buildings.canPlaceWire(last.x, last.y)).toBe(false);
    expect(buildings.placeWire(first.x, first.y, wallet)).toBeNull();
    expect(buildings.placeWire(last.x, last.y, wallet)).toBeNull();
  });

  it('is not placeable twice on the same tile', () => {
    const wire = buildings.placeWire(3, 3, wallet)!;
    expect(wire.hp).toBe(BARBED_WIRE.hp);
    expect(buildings.canPlaceWire(3, 3)).toBe(false);
    expect(buildings.placeWire(3, 3, wallet)).toBeNull();
    expect(buildings.wires).toHaveLength(1);
    expect(wallet.points).toBe(1000 - BARBED_WIRE.cost);
  });

  it('is not placeable off the map or without money', () => {
    expect(buildings.placeWire(30, 30, wallet)).toBeNull();
    const poor = new Wallet(14);
    expect(buildings.placeWire(3, 3, poor)).toBeNull();
    expect(poor.points).toBe(14);
    expect(buildings.wires).toHaveLength(0);
  });

  it('damageWire lowers hp and removes the wire at 0 hp', () => {
    const wire = buildings.placeWire(3, 3, wallet)!;

    buildings.damageWire(wire, 25);
    expect(wire.hp).toBe(BARBED_WIRE.hp - 25);
    expect(buildings.wires).toHaveLength(1);
    expect(buildings.wireAt(3, 3)).toBe(wire);

    buildings.damageWire(wire, 25);
    expect(wire.hp).toBe(BARBED_WIRE.hp - 50);
    expect(buildings.wires).toHaveLength(1);

    buildings.damageWire(wire, 10);
    expect(buildings.wires).toHaveLength(0);
    expect(buildings.wireAt(3, 3)).toBeUndefined();
    expect(buildings.canPlaceWire(3, 3)).toBe(true);
  });

  it('removeWire takes a living wire off the map', () => {
    const wire = buildings.placeWire(3, 3, wallet)!;
    buildings.removeWire(wire);
    expect(buildings.wires).toHaveLength(0);
    expect(buildings.wireAt(3, 3)).toBeUndefined();
  });
});