import type { EnemyKind } from './types';

export interface SpawnGroup {
  kind: EnemyKind;
  count: number;
  /** Seconds after wave start before the first spawn of this group. */
  delay: number;
  /** Seconds between spawns within this group. */
  interval: number;
}

export interface Wave {
  number: number;
  groups: SpawnGroup[];
  hpMultiplier: number;
}

interface TierDef {
  kind: EnemyKind;
  /** First wave this tier appears in. */
  firstWave: number;
  /** Seconds between spawns of this tier. */
  interval: number;
}

/** Enemy tiers from light to heavy, in progression order. */
const TIERS: TierDef[] = [
  { kind: 'infantry', firstWave: 1, interval: 1.4 },
  { kind: 'motorcycle', firstWave: 3, interval: 1.7 },
  { kind: 'halftrack', firstWave: 5, interval: 2.1 },
  { kind: 'artillery', firstWave: 7, interval: 2.5 },
  { kind: 'lightTank', firstWave: 9, interval: 2.8 },
  { kind: 'mediumTank', firstWave: 11, interval: 3.4 },
  { kind: 'tiger', firstWave: 13, interval: 4.2 },
  { kind: 'kingTiger', firstWave: 15, interval: 4.9 },
  { kind: 'maus', firstWave: 17, interval: 5.6 },
];

function tierCount(kind: EnemyKind, n: number): number {
  switch (kind) {
    case 'infantry':
      return 3 + n;
    case 'motorcycle':
      return Math.ceil(n / 2);
    case 'halftrack':
      return Math.ceil((n - 3) / 2);
    case 'artillery':
      return Math.ceil((n - 5) / 2);
    case 'lightTank':
      return Math.ceil((n - 7) / 2);
    case 'mediumTank':
      return Math.ceil((n - 9) / 3);
    case 'tiger':
      return Math.ceil((n - 11) / 3);
    case 'kingTiger':
      return Math.ceil((n - 13) / 4);
    case 'maus':
      return 1 + Math.floor((n - 17) / 3);
  }
}

/** Build the wave definition for wave `n` (n >= 1). */
export function buildWave(n: number): Wave {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`wave number must be an integer >= 1, got ${n}`);
  }
  const groups: SpawnGroup[] = [];
  for (const tier of TIERS) {
    if (n < tier.firstWave) continue;
    const count = tierCount(tier.kind, n);
    const previous = groups[groups.length - 1];
    groups.push({
      kind: tier.kind,
      count,
      // Infantry starts at 0; every heavier tier starts two seconds after the
      // group in front of it has emitted its last enemy, so the groups do not
      // overlap and the road fills up group by group.
      delay: previous ? previous.delay + previous.count * previous.interval + 2 : 0,
      interval: tier.interval,
    });
  }
  return { number: n, groups, hpMultiplier: 1 + 0.1 * (n - 1) };
}

/** The set of enemy kinds appearing in a wave. */
export function waveEnemyKinds(wave: Wave): Set<EnemyKind> {
  return new Set(wave.groups.map((g) => g.kind));
}

/**
 * Emits the enemies of a wave over time. All times are in seconds.
 */
export class WaveSpawner {
  private readonly wave: Wave;
  private readonly remaining: number[];
  private readonly nextSpawnAt: number[];
  private readonly total: number;
  private elapsed = 0;
  private emitted = 0;

  constructor(wave: Wave) {
    this.wave = wave;
    this.remaining = wave.groups.map((g) => g.count);
    this.nextSpawnAt = wave.groups.map((g) => g.delay);
    this.total = wave.groups.reduce((sum, g) => sum + g.count, 0);
  }

  /**
   * Advance the spawner by `dt` seconds and return the kinds to spawn,
   * in order. Handles large dt (several spawns in one step).
   */
  update(dt: number): EnemyKind[] {
    this.elapsed += dt;
    const spawned: EnemyKind[] = [];
    for (let i = 0; i < this.wave.groups.length; i++) {
      const group = this.wave.groups[i];
      while (this.remaining[i] > 0 && this.nextSpawnAt[i] <= this.elapsed) {
        spawned.push(group.kind);
        this.remaining[i] -= 1;
        this.nextSpawnAt[i] += group.interval;
        this.emitted += 1;
      }
    }
    return spawned;
  }

  /** True when all spawns have been emitted. */
  get finished(): boolean {
    return this.emitted >= this.total;
  }

  /** Total number of enemies this wave will spawn. */
  get totalCount(): number {
    return this.total;
  }
}