export type EnemyKind =
  | 'infantry'
  | 'motorcycle'
  | 'halftrack'
  | 'artillery'
  | 'lightTank'
  | 'mediumTank'
  | 'tiger'
  | 'kingTiger'
  | 'maus';

export type TowerKind = 'mg' | 'mortar' | 'atGun' | 'howitzer';

export interface EnemyStats {
  kind: EnemyKind;
  name: string;
  hp: number;
  /** Flat damage reduction, in mm-equivalent. */
  armor: number;
  /** Movement speed in tiles per second. */
  speed: number;
  reward: number;
  damageToBase: number;
  isVehicle: boolean;
}

export interface TowerLevelStats {
  damage: number;
  range: number;
  /** Shots per second. */
  fireRate: number;
  penetration: number;
  /** Splash radius in tiles; 0 means single target. */
  splashRadius: number;
  /** Price of buying this level. */
  cost: number;
}

export interface TowerStats {
  kind: TowerKind;
  name: string;
  levels: TowerLevelStats[];
}