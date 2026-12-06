import { beforeEach, describe, expect, it } from 'vitest';
import { BuildController, damagedWallsCost } from '../src/ui/buildController';
import { repairCost, wallRepairCost } from '../src/logic/buildings';
import { Game, START_POINTS } from '../src/logic/game';
import { BARBED_WIRE, SANDBAG_WALL, TOWERS } from '../src/logic/data';

describe('BuildController', () => {
  let game: Game;
  let controller: BuildController;

  beforeEach(() => {
    game = new Game();
    controller = new BuildController(game);
  });

  it('builds a tower with the mouse, spends the cost and keeps the tool', () => {
    controller.selectTool('mg');
    const msg = controller.click(1, 1);

    expect(game.buildings.towerAt(1, 1)).toBeDefined();
    expect(game.wallet.points).toBe(START_POINTS - 50);
    expect(controller.tool).toBe('mg');
    expect(msg).toBe(`Built ${TOWERS.mg.name}`);
  });

  it('refuses to build a tower on the path', () => {
    controller.selectTool('mg');
    expect(controller.click(3, 3)).toBe('Cannot build here');
    expect(game.buildings.towerAt(3, 3)).toBeUndefined();
    expect(game.wallet.points).toBe(START_POINTS);
  });

  it('refuses to build without enough points', () => {
    controller.selectTool('mg');
    game.wallet.spend(game.wallet.points); // drain the wallet
    expect(controller.click(1, 1)).toBe('Not enough points');
    expect(game.buildings.towerAt(1, 1)).toBeUndefined();
  });

  it('previews a tower: valid tile, cost and range', () => {
    controller.selectTool('mg');
    expect(controller.preview(1, 1)).toEqual({
      x: 1,
      y: 1,
      valid: true,
      cost: TOWERS.mg.levels[0].cost,
      range: TOWERS.mg.levels[0].range,
    });

    const invalid = controller.preview(3, 3);
    expect(invalid).not.toBeNull();
    expect(invalid!.valid).toBe(false);
    expect(invalid!.cost).toBe(TOWERS.mg.levels[0].cost);
  });

  it('previews wire: only on path tiles, no range', () => {
    controller.selectTool('wire');
    expect(controller.preview(3, 3)).toEqual({
      x: 3,
      y: 3,
      valid: true,
      cost: BARBED_WIRE.cost,
      range: 0,
    });
    expect(controller.preview(1, 1)!.valid).toBe(false);
  });

  it('preview is null without a tool', () => {
    expect(controller.preview(1, 1)).toBeNull();
  });

  it('selects a tower on click when no tool is active, and clears on empty click', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    expect(controller.click(1, 1)).toBe('');
    expect(controller.selectedTower()?.id).toBe(tower.id);

    expect(controller.click(2, 2)).toBe('');
    expect(controller.selectedTower()).toBeUndefined();
    expect(controller.selectedTowerId).toBeNull();
  });

  it('selectTool clears the selection', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    expect(controller.selectedTower()?.id).toBe(tower.id);
    controller.selectTool('mg');
    expect(controller.selectedTowerId).toBeNull();
  });

  it('upgrades the selected tower and spends the cost', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);

    const cost = game.buildings.upgradeCost(tower)!;
    const before = game.wallet.points;
    expect(controller.upgradeSelected()).toBe('Upgraded to level 2');
    expect(tower.level).toBe(1);
    expect(game.wallet.points).toBe(before - cost);
  });

  it('reports Max level once the tower is at level 3', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    game.wallet.earn(1000);
    expect(controller.upgradeSelected()).toBe('Upgraded to level 2');
    expect(controller.upgradeSelected()).toBe('Upgraded to level 3');
    expect(tower.level).toBe(2);
    expect(controller.upgradeSelected()).toBe('Max level');
  });

  it('upgradeSelected does nothing without a selection', () => {
    expect(controller.upgradeSelected()).toBe('');
  });

  it('repairSelected does nothing without a selection', () => {
    expect(controller.repairSelected()).toBe('');
  });

  it('repairSelected reports Nothing to repair for a full-hp tower', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    expect(tower.hp).toBe(tower.maxHp);
    expect(controller.repairSelected()).toBe('Nothing to repair');
  });

  it('repairs a damaged tower: spends exactly the cost and restores hp', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    game.buildings.damageTower(tower, 50);
    const cost = repairCost(tower);
    expect(cost).toBeGreaterThan(0);
    const before = game.wallet.points;

    expect(controller.repairSelected()).toBe(`Repaired for ${cost}`);
    expect(tower.hp).toBe(tower.maxHp);
    expect(tower.destroyed).toBe(false);
    expect(game.wallet.points).toBe(before - cost);
  });

  it('repairSelected refuses a destroyed tower without enough points', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    game.buildings.damageTower(tower, tower.maxHp);
    expect(tower.destroyed).toBe(true);
    game.wallet.spend(game.wallet.points); // drain the wallet

    expect(controller.repairSelected()).toBe('Not enough points');
    expect(tower.destroyed).toBe(true);
    expect(tower.hp).toBe(0);
    expect(game.wallet.points).toBe(0);
  });

  it('upgradeSelected on a destroyed tower says Repair it first and does not spend', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    game.buildings.damageTower(tower, tower.maxHp);
    const before = game.wallet.points;

    expect(controller.upgradeSelected()).toBe('Repair it first');
    expect(game.wallet.points).toBe(before);
    expect(tower.level).toBe(0);
  });

  it('sells the selected tower after confirmation, pays out and clears the selection', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    const value = game.buildings.sellValue(tower);
    const before = game.wallet.points;

    expect(controller.sellSelected()).toBe(`Press X again to sell for ${value}`);
    expect(controller.sellSelected()).toBe(`Sold for ${value}`);
    expect(game.buildings.towerAt(1, 1)).toBeUndefined();
    expect(game.wallet.points).toBe(before + value);
    expect(controller.selectedTowerId).toBeNull();
    expect(controller.selectedTower()).toBeUndefined();
  });

  it('one sell call only arms the sell and leaves the tower standing', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    const value = game.buildings.sellValue(tower);
    const before = game.wallet.points;

    expect(controller.sellSelected()).toBe(`Press X again to sell for ${value}`);
    expect(game.buildings.towerAt(1, 1)).toBeDefined();
    expect(game.wallet.points).toBe(before);
    expect(controller.isSellPending()).toBe(true);
  });

  it('a second sell call within 3 s sells the tower', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    const value = game.buildings.sellValue(tower);
    const before = game.wallet.points;

    controller.sellSelected();
    expect(controller.sellSelected()).toBe(`Sold for ${value}`);
    expect(game.buildings.towerAt(1, 1)).toBeUndefined();
    expect(game.wallet.points).toBe(before + value);
    expect(controller.isSellPending()).toBe(false);
  });

  it('a sell confirmed after 3 s starts over', () => {
    let clock = 5000;
    const ctrl = new BuildController(game, () => clock);
    const tower = game.buildTower('mg', 1, 1)!;
    ctrl.click(1, 1);
    const value = game.buildings.sellValue(tower);

    expect(ctrl.sellSelected()).toBe(`Press X again to sell for ${value}`);
    clock += 3001; // past the confirmation window
    expect(ctrl.sellSelected()).toBe(`Press X again to sell for ${value}`);
    expect(game.buildings.towerAt(1, 1)).toBeDefined();

    // Re-armed: the next call, well inside the window, sells.
    expect(ctrl.sellSelected()).toBe(`Sold for ${value}`);
    expect(game.buildings.towerAt(1, 1)).toBeUndefined();
  });

  it('selecting another tower clears the pending sell', () => {
    game.buildTower('mg', 1, 1);
    game.buildTower('mg', 2, 2);
    controller.click(1, 1);
    expect(controller.sellSelected()).toMatch(/^Press X again/);
    expect(controller.isSellPending()).toBe(true);

    controller.click(2, 2);
    expect(controller.isSellPending()).toBe(false);
    expect(controller.sellSelected()).toMatch(/^Press X again/);
    expect(game.buildings.towerAt(1, 1)).toBeDefined();
    expect(game.buildings.towerAt(2, 2)).toBeDefined();
  });

  it('sellSelected does nothing without a selection', () => {
    expect(controller.sellSelected()).toBe('');
  });

  it('forgets a selected tower that was sold elsewhere', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    game.buildings.sellTower(tower, game.wallet);
    expect(controller.selectedTower()).toBeUndefined();
    expect(controller.selectedTowerId).toBeNull();
  });

  it('Digit5 selects wire and places it on a path tile', () => {
    expect(controller.handleKey('Digit5')).toBe('');
    expect(controller.tool).toBe('wire');

    const msg = controller.click(3, 3);
    expect(msg).toBe('Barbed wire placed');
    expect(game.buildings.wireAt(3, 3)).toBeDefined();
    expect(game.wallet.points).toBe(START_POINTS - BARBED_WIRE.cost);
    expect(controller.tool).toBe('wire');
  });

  it('wire on a buildable tile is refused', () => {
    controller.selectTool('wire');
    expect(controller.click(1, 1)).toBe('Cannot build here');
  });

  it('number keys select the matching tower tool', () => {
    const kinds = ['mg', 'mortar', 'atGun', 'howitzer'] as const;
    kinds.forEach((kind, i) => {
      expect(controller.handleKey(`Digit${i + 1}`)).toBe('');
      expect(controller.tool).toBe(kind);
    });
    // Digit5 is still the wire, the rocket launcher moved to Digit6.
    expect(controller.handleKey('Digit5')).toBe('');
    expect(controller.tool).toBe('wire');
    expect(controller.handleKey('Digit6')).toBe('');
    expect(controller.tool).toBe('rocket');
    // The infantry squad keeps the free Digit7.
    expect(controller.handleKey('Digit7')).toBe('');
    expect(controller.tool).toBe('squad');
  });

  it('Space starts the next wave and announces it', () => {
    expect(controller.handleKey('Space')).toBe('Wave 1 incoming!');
    expect(game.wave).toBe(1);
    expect(game.phase).toBe('wave');
    // A second press while the wave runs does nothing.
    expect(controller.handleKey('Space')).toBe('');
  });

  it('Escape clears the tool and the selection', () => {
    game.buildTower('mg', 1, 1);
    controller.selectTool('mortar');
    controller.cancel();
    expect(controller.handleKey('Escape')).toBe('');
    expect(controller.tool).toBeNull();

    // Escape also works from a selection made with the mouse.
    controller.click(1, 1);
    expect(controller.selectedTower()).toBeDefined();
    controller.handleKey('Escape');
    expect(controller.tool).toBeNull();
    expect(controller.selectedTowerId).toBeNull();
  });

  it('KeyU upgrades and KeyX / Delete sell the selection after confirming', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    expect(controller.handleKey('KeyU')).toBe('Upgraded to level 2');
    expect(tower.level).toBe(1);

    expect(controller.handleKey('KeyX')).toMatch(/^Press X again/);
    expect(controller.handleKey('KeyX')).toMatch(/^Sold for /);
    expect(game.buildings.towerAt(1, 1)).toBeUndefined();
    expect(controller.selectedTowerId).toBeNull();

    game.buildTower('mg', 2, 2);
    controller.click(2, 2);
    expect(controller.handleKey('Delete')).toMatch(/^Press X again/);
    expect(controller.handleKey('Delete')).toMatch(/^Sold for /);
    expect(game.buildings.towerAt(2, 2)).toBeUndefined();
  });

  it('KeyR repairs the selection', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    game.buildings.damageTower(tower, 50);

    expect(controller.handleKey('KeyR')).toMatch(/^Repaired for /);
    expect(tower.hp).toBe(tower.maxHp);
    expect(tower.destroyed).toBe(false);
  });

  it('unknown keys do nothing', () => {
    expect(controller.handleKey('KeyZ')).toBe('');
    expect(controller.tool).toBeNull();
  });

  // Sandbag walls. The test tiles sit around (2,8), far from the road whose
  // waypoints run (0,3)-(6,3)-(6,11)-(13,11)-(13,4)-(19,4)-(19,13)-(23,13).

  it('Digit8 selects the wall tool', () => {
    expect(controller.handleKey('Digit8')).toBe('');
    expect(controller.tool).toBe('wall');
    expect(controller.wallSide).toBe('N');
  });

  it('R rotates the wall side N -> E -> S -> W -> N', () => {
    controller.handleKey('Digit8');
    expect(controller.handleKey('KeyR')).toBe('Wall on east edge');
    expect(controller.handleKey('KeyR')).toBe('Wall on south edge');
    expect(controller.handleKey('KeyR')).toBe('Wall on west edge');
    expect(controller.handleKey('KeyR')).toBe('Wall on north edge');
  });

  it('R still repairs the selection when the wall tool is not active', () => {
    const tower = game.buildTower('mg', 1, 1)!;
    controller.click(1, 1);
    game.buildings.damageTower(tower, 50);
    expect(controller.handleKey('KeyR')).toMatch(/^Repaired for /);
    expect(tower.hp).toBe(tower.maxHp);
  });

  it('previews a wall: side, validity, cost and no range', () => {
    controller.handleKey('Digit8');
    const p = controller.preview(2, 8);
    expect(p).toEqual({
      x: 2,
      y: 8,
      side: 'N',
      valid: true,
      cost: SANDBAG_WALL.cost,
      range: 0,
    });

    // After rotating, the preview follows the new side.
    controller.handleKey('KeyR');
    expect(controller.preview(2, 8)!.side).toBe('E');

    // An edge already carrying a wall is not valid.
    game.buildWall(2, 8, 'N');
    controller.wallSide = 'N'; // point the tool back at the built edge
    expect(controller.preview(2, 8)!.valid).toBe(false);
  });

  it('places a sandbag wall, spends the cost and keeps the tool', () => {
    controller.handleKey('Digit8');
    const msg = controller.click(2, 8);

    expect(game.buildings.wallAt(2, 8, 'N')).toBeDefined();
    expect(game.wallet.points).toBe(START_POINTS - SANDBAG_WALL.cost);
    expect(controller.tool).toBe('wall');
    expect(msg).toBe('Sandbag wall placed');
  });

  it('refuses a second wall on the same edge from the other side', () => {
    controller.handleKey('Digit8');
    expect(controller.click(2, 8)).toBe('Sandbag wall placed'); // N of (2,8)

    // S of (2,7) is the same physical edge as N of (2,8).
    controller.wallSide = 'S';
    expect(controller.click(2, 7)).toBe('Wall already there');
    expect(game.buildings.walls.length).toBe(1);
  });

  it('refuses a wall on the road and without enough points', () => {
    controller.handleKey('Digit8');
    // (3,3) is a road tile; every edge of it is too close to the route.
    expect(controller.click(3, 3)).toBe('Cannot build here');

    game.wallet.spend(game.wallet.points);
    expect(controller.click(2, 8)).toBe('Not enough points');
    expect(game.buildings.walls.length).toBe(0);
  });

  it('selects a wall by clicking its tile and prefers the most damaged', () => {
    const a = game.buildWall(2, 8, 'N')!; // on the N edge of tile (2,8)
    const b = game.buildWall(2, 9, 'N')!; // on the S edge of tile (2,8)
    game.buildings.damageWall(b, 200); // b is the more damaged one

    controller.click(2, 8);
    expect(controller.selectedWall()?.id).toBe(b.id);
    expect(controller.selectedTowerId).toBeNull();

    // Repair b so a is the weaker one; the click must now pick a.
    expect(controller.repairSelected()).toMatch(/^Repaired for /);
    controller.click(3, 9); // deselect via an empty tile
    expect(controller.selectedWall()).toBeUndefined();
    controller.click(2, 8);
    expect(controller.selectedWall()?.id).toBe(a.id);
  });

  it('a tower on the tile wins over a wall and clears the wall selection', () => {
    const wall = game.buildWall(2, 8, 'N')!;
    controller.click(2, 8);
    expect(controller.selectedWall()?.id).toBe(wall.id);

    const tower = game.buildTower('mg', 2, 8)!;
    controller.click(2, 8);
    expect(controller.selectedTower()?.id).toBe(tower.id);
    expect(controller.selectedWallId).toBeNull();
  });

  it('repairs the selected wall and restores its hp', () => {
    const wall = game.buildWall(2, 8, 'N')!;
    controller.click(2, 8);
    game.buildings.damageWall(wall, 150);
    const cost = wallRepairCost(wall);
    expect(cost).toBeGreaterThan(0);
    const before = game.wallet.points;

    expect(controller.repairSelected()).toBe(`Repaired for ${cost}`);
    expect(wall.hp).toBe(wall.maxHp);
    expect(wall.destroyed).toBe(false);
    expect(game.wallet.points).toBe(before - cost);
  });

  it('sells the selected wall after confirmation and clears the selection', () => {
    const wall = game.buildWall(2, 8, 'N')!;
    controller.click(2, 8);
    const value = game.buildings.wallSellValue(wall);
    const before = game.wallet.points;

    expect(controller.sellSelected()).toBe(`Press X again to sell for ${value}`);
    expect(controller.isSellPending()).toBe(true);
    expect(controller.sellSelected()).toBe(`Sold for ${value}`);
    expect(game.buildings.walls.length).toBe(0);
    expect(game.wallet.points).toBe(before + value);
    expect(controller.selectedWallId).toBeNull();
    expect(controller.selectedWall()).toBeUndefined();
  });

  it('KeyR repairs the selected wall while no wall tool is active', () => {
    const wall = game.buildWall(2, 8, 'N')!;
    controller.click(2, 8);
    game.buildings.damageWall(wall, 100);
    expect(controller.handleKey('KeyR')).toMatch(/^Repaired for /);
    expect(wall.hp).toBe(wall.maxHp);
  });

  it('repairAllWalls repairs damaged walls cheapest first', () => {
    const a = game.buildWall(2, 8, 'N')!;
    const b = game.buildWall(3, 8, 'N')!;
    game.buildings.damageWall(a, 300); // destroyed: costs the most
    game.buildings.damageWall(b, 100); // lightly damaged: costs less
    const costA = wallRepairCost(a);
    const costB = wallRepairCost(b);
    expect(costA).toBeGreaterThan(costB);
    expect(damagedWallsCost(game)).toBe(costA + costB);
    const before = game.wallet.points;

    expect(controller.repairAllWalls()).toBe(`Repaired 2 walls for ${costA + costB}`);
    expect(a.hp).toBe(a.maxHp);
    expect(b.hp).toBe(b.maxHp);
    expect(game.wallet.points).toBe(before - costA - costB);
  });

  it('repairAllWalls stops when the wallet runs short', () => {
    const a = game.buildWall(2, 8, 'N')!;
    const b = game.buildWall(3, 8, 'N')!;
    game.buildings.damageWall(a, 300);
    game.buildings.damageWall(b, 300);
    const cost = wallRepairCost(a);
    game.wallet.spend(game.wallet.points - (cost + 1)); // can only pay for one

    expect(controller.repairAllWalls()).toBe(`Repaired 1 walls for ${cost}`);
    const repaired = [a, b].filter((w) => w.hp === w.maxHp);
    expect(repaired.length).toBe(1);
  });

  it('repairAllWalls says Nothing to repair when every wall is whole', () => {
    game.buildWall(2, 8, 'N');
    expect(damagedWallsCost(game)).toBe(0);
    expect(controller.repairAllWalls()).toBe('Nothing to repair');
  });

  it('repairAllWalls says Not enough points when none can be paid', () => {
    const wall = game.buildWall(2, 8, 'N')!;
    game.buildings.damageWall(wall, 100);
    game.wallet.spend(game.wallet.points); // drain the wallet
    expect(controller.repairAllWalls()).toBe('Not enough points');
    expect(wall.hp).toBe(200);
  });

  it('selectTool and cancel clear the wall selection', () => {
    const wall = game.buildWall(2, 8, 'N')!;
    controller.click(2, 8);
    expect(controller.selectedWall()?.id).toBe(wall.id);
    controller.selectTool('wall');
    expect(controller.selectedWallId).toBeNull();

    // Drop the tool so a click selects again instead of building.
    controller.cancel();
    controller.click(2, 8);
    expect(controller.selectedWall()).toBeDefined();
    controller.cancel();
    expect(controller.selectedWallId).toBeNull();
  });

  it('forgets a selected wall that was sold elsewhere', () => {
    const wall = game.buildWall(2, 8, 'N')!;
    controller.click(2, 8);
    game.buildings.sellWall(wall, game.wallet);
    expect(controller.selectedWall()).toBeUndefined();
    expect(controller.selectedWallId).toBeNull();
  });
});