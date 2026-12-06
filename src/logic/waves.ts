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
  { kind: 'infantry', firstWave: 1, interval: 1.0 },
  { kind: 'motorcycle', firstWave: 3, interval: 1.2 },
  { kind: 'halftrack', firstWave: 5, interval: 1.5 },
  { kind: 'artillery', firstWave: 7, interval: 1.8 },
  { kind: 'lightTank', firstWave: 9, interval: 2.0 },
  { kind: 'mediumTank', firstWave: 11, interval: 2.4 },
  { kind: 'tiger', firstWave: 13, interval: 3.0 },
  { kind: 'kingTiger', firstWave: 15, interval: 3.5 },
  { kind: 'maus', firstWave: 17, interval: 4.0 },
];

function tierCount(kind: EnemyKind, n: number): number {
  switch (kind) {
    case 'infantry':
      return 6 + 2 * n;
    case 'motorcycle':
      return n;
    case 'halftrack':
      return n - 3;
    case 'artillery':
      return n - 5;
    case 'lightTank':
      return n - 7;
    case 'mediumTank':
      return n - 9;
    case 'tiger':
      return n - 11;
    case 'kingTiger':
      return n - 13;
    case 'maus':
      return 1 + Math.floor((n - 17) / 2);
  }
}

/** Build the wave definition for wave `n` (n >= 1). */
export function buildWave(n: number): Wave {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`wave number must be an integer >= 1, got ${n}`);
  }
  const groups: SpawnGroup[] = [];
  TIERS.forEach((tier, index) => {
    if (n < tier.firstWave) return;
    groups.push({
      kind: tier.kind,
      count: tierCount(tier.kind, n),
      // Heavier tiers start later and spawn slower; infantry starts at 0.
      delay: index === 0 ? 0 : index * 3 + 1,
      interval: tier.interval,
    });
  });
  return { number: n, groups, hpMultiplier: 1 + 0.08 * (n - 1) };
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