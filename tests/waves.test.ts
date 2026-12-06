import { describe, it, expect } from 'vitest';
import type { EnemyKind } from '../src/logic/types';
import { buildWave, waveEnemyKinds, WaveSpawner } from '../src/logic/waves';
import type { Wave } from '../src/logic/waves';

const FIRST_WAVE: Record<EnemyKind, number> = {
  infantry: 1,
  motorcycle: 3,
  halftrack: 5,
  artillery: 7,
  lightTank: 9,
  mediumTank: 11,
  tiger: 13,
  kingTiger: 15,
  maus: 17,
};

function firstWaveContaining(kind: EnemyKind, maxWave = 20): number {
  for (let n = 1; n <= maxWave; n++) {
    if (waveEnemyKinds(buildWave(n)).has(kind)) return n;
  }
  return -1;
}

function countKinds(kinds: EnemyKind[]): Map<EnemyKind, number> {
  const counts = new Map<EnemyKind, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return counts;
}

/** Run a spawner with a fixed step until it finishes; returns emitted kinds. */
function runSpawner(wave: Wave, step: number): { kinds: EnemyKind[]; spawner: WaveSpawner } {
  const spawner = new WaveSpawner(wave);
  const kinds: EnemyKind[] = [];
  const maxSteps = 100_000;
  let steps = 0;
  while (!spawner.finished && steps < maxSteps) {
    kinds.push(...spawner.update(step));
    steps++;
  }
  return { kinds, spawner };
}

describe('buildWave', () => {
  it('wave 1 has only infantry', () => {
    const wave = buildWave(1);
    expect(wave.number).toBe(1);
    expect(wave.groups).toHaveLength(1);
    expect(wave.groups[0].kind).toBe('infantry');
    expect(wave.groups[0].count).toBe(4); // 3 + 1
    expect(wave.groups[0].interval).toBe(1.4);
    expect(wave.groups[0].delay).toBe(0);
    expect(waveEnemyKinds(wave)).toEqual(new Set<EnemyKind>(['infantry']));
  });

  it('keeps infantry and older tiers with their formulas in later waves', () => {
    const wave = buildWave(10);
    const byKind = new Map(wave.groups.map((g) => [g.kind, g]));
    expect(byKind.get('infantry')?.count).toBe(3 + 10);
    expect(byKind.get('motorcycle')?.count).toBe(Math.ceil(10 / 2));
    expect(byKind.get('halftrack')?.count).toBe(Math.ceil((10 - 3) / 2));
    expect(waveEnemyKinds(wave).has('mediumTank')).toBe(false);
  });

  it('motorcycles in wave 3 start after the infantry group has finished', () => {
    const wave = buildWave(3);
    const moto = wave.groups.find((g) => g.kind === 'motorcycle');
    expect(moto).toBeDefined();
    expect(moto?.count).toBe(Math.ceil(3 / 2));
    // Six infantry at one every 1.4s, then a two second pause.
    expect(moto?.delay).toBeCloseTo(6 * 1.4 + 2);
  });

  it('starts every group only after the previous one is done spawning', () => {
    for (const n of [1, 3, 7, 13, 20]) {
      const groups = buildWave(n).groups;
      expect(groups[0].delay).toBe(0);
      for (let i = 1; i < groups.length; i++) {
        const previous = groups[i - 1];
        expect(groups[i].delay).toBeCloseTo(previous.delay + previous.count * previous.interval + 2);
      }
    }
  });

  it('never lets two groups emit at the same time', () => {
    for (const n of [5, 11, 20]) {
      const wave = buildWave(n);
      for (let i = 1; i < wave.groups.length; i++) {
        const previous = wave.groups[i - 1];
        const lastOfPrevious = previous.delay + (previous.count - 1) * previous.interval;
        expect(wave.groups[i].delay).toBeGreaterThan(lastOfPrevious);
      }
    }
  });

  it.each(Object.entries(FIRST_WAVE))('%s first appears in wave %i', (kind, firstWave) => {
    expect(firstWaveContaining(kind as EnemyKind)).toBe(firstWave);
  });

  it('the first wave containing maus is 17', () => {
    for (let n = 1; n < 17; n++) {
      expect(waveEnemyKinds(buildWave(n)).has('maus')).toBe(false);
    }
    expect(waveEnemyKinds(buildWave(17)).has('maus')).toBe(true);
  });

  it('grows the hp multiplier with the wave number', () => {
    expect(buildWave(1).hpMultiplier).toBe(1);
    expect(buildWave(2).hpMultiplier).toBeCloseTo(1.1);
    expect(buildWave(11).hpMultiplier).toBeCloseTo(1 + 0.1 * 10);
    for (let n = 2; n <= 25; n++) {
      expect(buildWave(n).hpMultiplier).toBeGreaterThan(buildWave(n - 1).hpMultiplier);
    }
  });

  it('rejects wave numbers below 1', () => {
    expect(() => buildWave(0)).toThrow(RangeError);
  });

  it('spawns at most 60% of the old unit count on waves 1, 5, 10, 15, 20', () => {
    // Old tier formulas, computed inline so the intent stays verifiable.
    const oldCount = (kind: EnemyKind, n: number): number => {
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
    };
    for (const n of [1, 5, 10, 15, 20]) {
      const wave = buildWave(n);
      const total = wave.groups.reduce((sum, g) => sum + g.count, 0);
      let oldTotal = 0;
      for (const [kind, firstWave] of Object.entries(FIRST_WAVE) as Array<[EnemyKind, number]>) {
        if (n >= firstWave) oldTotal += oldCount(kind, n);
      }
      expect(total).toBeLessThanOrEqual(0.6 * oldTotal);
    }
  });

  it('every active tier group has at least one unit', () => {
    for (let n = 1; n <= 20; n++) {
      for (const group of buildWave(n).groups) {
        expect(group.count).toBeGreaterThanOrEqual(1);
      }
    }
  });
});

describe('WaveSpawner', () => {
  it('emits exactly totalCount enemies with one huge dt', () => {
    const wave = buildWave(17);
    const spawner = new WaveSpawner(wave);
    expect(spawner.finished).toBe(false);
    const spawned = spawner.update(1_000_000);
    expect(spawned).toHaveLength(spawner.totalCount);
    expect(spawner.finished).toBe(true);
    expect(spawner.update(1)).toHaveLength(0);
  });

  it('emits the same total with small steps (dt 0.1)', () => {
    const wave = buildWave(17);
    const { kinds, spawner } = runSpawner(wave, 0.1);
    expect(spawner.finished).toBe(true);
    expect(kinds).toHaveLength(spawner.totalCount);
  });

  it('emits the same kind counts whether stepped or in one huge dt', () => {
    for (const n of [1, 3, 9, 17, 20]) {
      const wave = buildWave(n);
      const huge = new WaveSpawner(wave);
      const oneShot = huge.update(1_000_000);
      const { kinds } = runSpawner(wave, 0.1);
      expect(kinds).toHaveLength(oneShot.length);
      expect(countKinds(kinds)).toEqual(countKinds(oneShot));
    }
  });

  it('spawns infantry first at the start of a wave', () => {
    const spawner = new WaveSpawner(buildWave(5));
    expect(spawner.update(0.001)).toEqual(['infantry']);
  });

  it('is not finished until every enemy has spawned', () => {
    const spawner = new WaveSpawner(buildWave(1));
    let emitted = 0;
    while (!spawner.finished) {
      emitted += spawner.update(0.1).length;
      expect(emitted).toBeLessThanOrEqual(spawner.totalCount);
    }
    expect(emitted).toBe(spawner.totalCount);
  });

  it('handles a wave where every group spawns (wave 20 totals)', () => {
    const wave = buildWave(20);
    const expected = wave.groups.reduce((sum, g) => sum + g.count, 0);
    const { kinds, spawner } = runSpawner(wave, 0.05);
    expect(spawner.totalCount).toBe(expected);
    expect(kinds).toHaveLength(expected);
    expect(spawner.finished).toBe(true);
  });
});