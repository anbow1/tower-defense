import type { EnemyKind, EnemyStats, TowerKind, TowerStats } from './types';

export const ENEMIES: Record<EnemyKind, EnemyStats> = {
  infantry: {
    kind: 'infantry',
    name: 'Infantry squad',
    hp: 40,
    armor: 0,
    speed: 1.2,
    reward: 5,
    damageToBase: 1,
    isVehicle: false,
    attack: { damage: 1.5, range: 2.5, fireRate: 1.0 },
  },
  motorcycle: {
    kind: 'motorcycle',
    name: 'BMW R75 motorcycle',
    hp: 60,
    armor: 2,
    speed: 2.4,
    reward: 8,
    damageToBase: 1,
    isVehicle: true,
    attack: { damage: 2, range: 2.5, fireRate: 1.2 },
  },
  halftrack: {
    kind: 'halftrack',
    name: 'Sd.Kfz. 251 halftrack',
    hp: 180,
    armor: 12,
    speed: 1.5,
    reward: 15,
    damageToBase: 2,
    isVehicle: true,
    attack: { damage: 3, range: 3, fireRate: 1.0 },
  },
  artillery: {
    kind: 'artillery',
    name: 'leFH 18 towed howitzer',
    hp: 220,
    armor: 8,
    speed: 0.8,
    reward: 20,
    damageToBase: 3,
    isVehicle: true,
    attack: { damage: 15, range: 6, fireRate: 0.25 },
  },
  lightTank: {
    kind: 'lightTank',
    name: 'Panzer II',
    hp: 350,
    armor: 20,
    speed: 1.3,
    reward: 30,
    damageToBase: 3,
    isVehicle: true,
    attack: { damage: 6, range: 3.5, fireRate: 0.6 },
  },
  mediumTank: {
    kind: 'mediumTank',
    name: 'Panzer IV',
    hp: 600,
    armor: 40,
    speed: 1.1,
    reward: 45,
    damageToBase: 4,
    isVehicle: true,
    attack: { damage: 10, range: 4, fireRate: 0.5 },
  },
  tiger: {
    kind: 'tiger',
    name: 'Tiger I',
    hp: 1200,
    armor: 100,
    speed: 0.8,
    reward: 90,
    damageToBase: 6,
    isVehicle: true,
    attack: { damage: 18, range: 4.5, fireRate: 0.4 },
  },
  kingTiger: {
    kind: 'kingTiger',
    name: 'Tiger II (Koenigstiger)',
    hp: 2000,
    armor: 150,
    speed: 0.7,
    reward: 150,
    damageToBase: 8,
    isVehicle: true,
    attack: { damage: 24, range: 5, fireRate: 0.4 },
  },
  maus: {
    kind: 'maus',
    name: 'Panzer VIII Maus',
    hp: 4500,
    armor: 220,
    speed: 0.4,
    reward: 400,
    damageToBase: 15,
    isVehicle: true,
    attack: { damage: 40, range: 5, fireRate: 0.3 },
  },
};

export const TOWERS: Record<TowerKind, TowerStats> = {
  mg: {
    kind: 'mg',
    name: 'Browning M1919 MG nest',
    levels: [
      { damage: 8, range: 4, hp: 120, fireRate: 6, penetration: 5, splashRadius: 0, cost: 50 },
      { damage: 11, range: 4.5, hp: 170, fireRate: 7, penetration: 8, splashRadius: 0, cost: 60 },
      { damage: 15, range: 5, hp: 240, fireRate: 8, penetration: 12, splashRadius: 0, cost: 90 },
    ],
  },
  mortar: {
    kind: 'mortar',
    name: 'M2 60mm mortar pit',
    levels: [
      { damage: 30, range: 6, hp: 140, fireRate: 0.8, penetration: 15, splashRadius: 1.2, cost: 90 },
      { damage: 42, range: 6.5, hp: 200, fireRate: 0.9, penetration: 20, splashRadius: 1.4, cost: 100 },
      { damage: 60, range: 7, hp: 280, fireRate: 1, penetration: 25, splashRadius: 1.6, cost: 150 },
    ],
  },
  atGun: {
    kind: 'atGun',
    name: 'M1 57mm anti-tank gun',
    levels: [
      { damage: 90, range: 6, hp: 180, fireRate: 0.7, penetration: 90, splashRadius: 0, cost: 150 },
      { damage: 130, range: 6.5, hp: 260, fireRate: 0.8, penetration: 120, splashRadius: 0, cost: 160 },
      { damage: 180, range: 7, hp: 360, fireRate: 0.9, penetration: 160, splashRadius: 0, cost: 240 },
    ],
  },
  howitzer: {
    kind: 'howitzer',
    name: 'M2A1 105mm howitzer',
    levels: [
      { damage: 160, range: 9, hp: 220, fireRate: 0.35, penetration: 70, splashRadius: 1.8, cost: 250 },
      { damage: 230, range: 10, hp: 320, fireRate: 0.4, penetration: 110, splashRadius: 2, cost: 260 },
      { damage: 320, range: 11, hp: 450, fireRate: 0.45, penetration: 200, splashRadius: 2.2, cost: 380 },
    ],
  },
};

/**
 * Barbed wire obstacle. slowFactor multiplies infantry/motorcycle speed while
 * on wire; vehicles with armor >= 20 crush it (taking it down) instead.
 */
export const BARBED_WIRE = { cost: 15, slowFactor: 0.4, hp: 60 };