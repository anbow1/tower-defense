import type { EnemyKind, EnemyStats, TowerKind, TowerStats } from './types';

export const ENEMIES: Record<EnemyKind, EnemyStats> = {
  infantry: {
    kind: 'infantry',
    name: 'Infantry squad',
    hp: 40,
    armor: 0,
    speed: 1.2,
    length: 0.4,
    reward: 9,
    damageToBase: 1,
    isVehicle: false,
    attack: { damage: 2.3, range: 2.5, fireRate: 1.0 },
  },
  motorcycle: {
    kind: 'motorcycle',
    name: 'BMW R75 motorcycle',
    hp: 78,
    armor: 2,
    speed: 2.4,
    length: 0.8,
    reward: 14,
    damageToBase: 1,
    isVehicle: true,
    attack: { damage: 3, range: 2.5, fireRate: 1.2 },
  },
  halftrack: {
    kind: 'halftrack',
    name: 'Sd.Kfz. 251 halftrack',
    hp: 290,
    armor: 12,
    speed: 1.5,
    length: 1.7,
    reward: 26,
    damageToBase: 2,
    isVehicle: true,
    attack: { damage: 4.5, range: 3, fireRate: 1.0 },
  },
  artillery: {
    kind: 'artillery',
    name: 'leFH 18 towed howitzer',
    hp: 400,
    armor: 8,
    speed: 0.8,
    length: 2.0,
    reward: 34,
    damageToBase: 3,
    isVehicle: true,
    attack: { damage: 22.5, range: 6, fireRate: 0.25 },
  },
  lightTank: {
    kind: 'lightTank',
    name: 'Panzer II',
    hp: 700,
    armor: 20,
    speed: 1.3,
    length: 1.5,
    reward: 51,
    damageToBase: 3,
    isVehicle: true,
    attack: { damage: 9, range: 3.5, fireRate: 0.6 },
  },
  mediumTank: {
    kind: 'mediumTank',
    name: 'Panzer IV',
    hp: 1320,
    armor: 40,
    speed: 1.1,
    length: 2.0,
    reward: 77,
    damageToBase: 4,
    isVehicle: true,
    attack: { damage: 15, range: 4, fireRate: 0.5 },
  },
  tiger: {
    kind: 'tiger',
    name: 'Tiger I',
    hp: 3000,
    armor: 100,
    speed: 0.8,
    length: 2.4,
    reward: 153,
    damageToBase: 6,
    isVehicle: true,
    attack: { damage: 27, range: 4.5, fireRate: 0.4 },
  },
  kingTiger: {
    kind: 'kingTiger',
    name: 'Tiger II (Koenigstiger)',
    hp: 5600,
    armor: 150,
    speed: 0.7,
    length: 2.9,
    reward: 255,
    damageToBase: 8,
    isVehicle: true,
    attack: { damage: 36, range: 5, fireRate: 0.4 },
  },
  maus: {
    kind: 'maus',
    name: 'Panzer VIII Maus',
    hp: 15750,
    armor: 220,
    speed: 0.4,
    length: 3.0,
    reward: 680,
    damageToBase: 15,
    isVehicle: true,
    attack: { damage: 60, range: 5, fireRate: 0.3 },
  },
};

export const TOWERS: Record<TowerKind, TowerStats> = {
  mg: {
    kind: 'mg',
    name: 'Browning M1919 MG nest',
    levels: [
      { damage: 7, range: 5, hp: 120, fireRate: 6, penetration: 5, splashRadius: 0, cost: 50 },
      { damage: 9, range: 5.63, hp: 170, fireRate: 7, penetration: 8, splashRadius: 0, cost: 60 },
      { damage: 13, range: 6.25, hp: 240, fireRate: 8, penetration: 12, splashRadius: 0, cost: 90 },
    ],
  },
  mortar: {
    kind: 'mortar',
    name: 'M2 60mm mortar pit',
    levels: [
      { damage: 26, range: 7.5, hp: 140, fireRate: 0.8, penetration: 15, splashRadius: 1.2, cost: 90 },
      { damage: 36, range: 8.13, hp: 200, fireRate: 0.9, penetration: 20, splashRadius: 1.4, cost: 100 },
      { damage: 51, range: 8.75, hp: 280, fireRate: 1, penetration: 25, splashRadius: 1.6, cost: 150 },
    ],
  },
  atGun: {
    kind: 'atGun',
    name: 'M1 57mm anti-tank gun',
    levels: [
      { damage: 77, range: 7.5, hp: 180, fireRate: 0.7, penetration: 90, splashRadius: 0, cost: 150 },
      { damage: 111, range: 8.13, hp: 260, fireRate: 0.8, penetration: 120, splashRadius: 0, cost: 160 },
      { damage: 153, range: 8.75, hp: 360, fireRate: 0.9, penetration: 160, splashRadius: 0, cost: 240 },
    ],
  },
  howitzer: {
    kind: 'howitzer',
    name: 'M2A1 105mm howitzer',
    levels: [
      { damage: 136, range: 11.25, hp: 220, fireRate: 0.35, penetration: 70, splashRadius: 1.8, cost: 250 },
      { damage: 196, range: 12.5, hp: 320, fireRate: 0.4, penetration: 110, splashRadius: 2, cost: 260 },
      { damage: 272, range: 13.75, hp: 450, fireRate: 0.45, penetration: 200, splashRadius: 2.2, cost: 380 },
    ],
  },
  rocket: {
    kind: 'rocket',
    name: 'Type 63 rocket launcher',
    levels: [
      { damage: 220, range: 15, hp: 200, fireRate: 0.2, penetration: 150, splashRadius: 1.6, cost: 400 },
      { damage: 300, range: 16.25, hp: 280, fireRate: 0.22, penetration: 200, splashRadius: 1.8, cost: 350 },
      { damage: 420, range: 17.5, hp: 380, fireRate: 0.25, penetration: 260, splashRadius: 2.0, cost: 500 },
    ],
  },
  squad: {
    kind: 'squad',
    name: 'Infantry squad',
    levels: [
      {
        damage: 3, range: 4.38, hp: 50, fireRate: 3, penetration: 2, splashRadius: 0, cost: 30,
        bazooka: { shotsPerWave: 2, damage: 260, penetration: 120, range: 5.63, reload: 2.5 },
      },
      {
        damage: 4, range: 4.75, hp: 75, fireRate: 3.5, penetration: 3, splashRadius: 0, cost: 30,
        bazooka: { shotsPerWave: 3, damage: 260, penetration: 120, range: 5.63, reload: 2.5 },
      },
      {
        damage: 5, range: 5, hp: 100, fireRate: 4, penetration: 4, splashRadius: 0, cost: 45,
        bazooka: { shotsPerWave: 4, damage: 260, penetration: 120, range: 5.63, reload: 2.5 },
      },
    ],
  },
};

/**
 * Barbed wire obstacle. slowFactor multiplies infantry/motorcycle speed while
 * on wire; vehicles with armor >= 20 crush it (taking it down) instead.
 */
export const BARBED_WIRE = { cost: 15, slowFactor: 0.4, hp: 60 };

/**
 * Sandbag wall built along one edge of a tile. It stops enemy fire, not
 * movement: enemies keep walking the road.
 */
export const SANDBAG_WALL = { cost: 40, hp: 300 };

/**
 * Share of its attack damage a non-vehicle enemy does to a wall. Only the
 * guns of vehicles, `ENEMIES[kind].isVehicle`, bite sandbags properly.
 */
export const WALL_INFANTRY_FACTOR = 0.3;