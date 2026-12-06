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

export type TowerKind = 'mg' | 'mortar' | 'atGun' | 'howitzer' | 'rocket' | 'squad';

export interface EnemyStats {
  kind: EnemyKind;
  name: string;
  hp: number;
  /** Flat damage reduction, in mm-equivalent. */
  armor: number;
  /** Movement speed in tiles per second. */
  speed: number;
  /** Length of the body along the road, in tiles (1 tile = 2 world units). */
  length: number;
  reward: number;
  damageToBase: number;
  isVehicle: boolean;
  /** How the enemy fights towers. */
  attack: {
    /** Hit points removed from a tower per shot. */
    damage: number;
    /** Range in tiles. */
    range: number;
    /** Shots per second. */
    fireRate: number;
  };
}

export interface TowerLevelStats {
  damage: number;
  range: number;
  /** Max hit points of the tower at this level. */
  hp: number;
  /** Shots per second. */
  fireRate: number;
  penetration: number;
  /** Splash radius in tiles; 0 means single target. */
  splashRadius: number;
  /** Price of buying this level. */
  cost: number;
  /**
   * Anti-tank bazooka carried by the infantry squad at this level. Only the
   * squad has one: a limited number of shots per wave, fired at armoured
   * vehicles on its own cadence, independent of the rifles.
   */
  bazooka?: {
    /** Anti-tank shots available per wave; refilled when a wave starts. */
    shotsPerWave: number;
    damage: number;
    penetration: number;
    /** Range in tiles. */
    range: number;
    /** Seconds between two bazooka shots. */
    reload: number;
  };
}

export interface TowerStats {
  kind: TowerKind;
  name: string;
  levels: TowerLevelStats[];
}