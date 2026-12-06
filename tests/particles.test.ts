import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { makeSoftTexture, ParticleSystem, type ParticleSpec } from '../src/render/particles';
import { Effects } from '../src/render/effects';
import { World } from '../src/render/world';
import { Game } from '../src/logic/game';
import type { GameEvents } from '../src/logic/game';
import type { ShotEvent } from '../src/logic/combat';

function spec(overrides: Partial<ParticleSpec> = {}): ParticleSpec {
  return {
    position: new THREE.Vector3(0, 1, 0),
    velocity: new THREE.Vector3(0, 1, 0),
    life: 1,
    size0: 1,
    size1: 1,
    color0: new THREE.Color(1, 1, 1),
    color1: new THREE.Color(1, 1, 1),
    alpha0: 1,
    alpha1: 1,
    ...overrides,
  };
}

function makeSystem(max: number): ParticleSystem {
  const scene = new THREE.Scene();
  return new ParticleSystem(scene, {
    max,
    texture: makeSoftTexture(32, 0, 1),
    blending: THREE.AdditiveBlending,
  });
}

function attr(system: ParticleSystem, name: string): THREE.BufferAttribute {
  return system.points.geometry.getAttribute(name) as THREE.BufferAttribute;
}

describe('makeSoftTexture', () => {
  it('has a bright centre and fully transparent corners', () => {
    const texture = makeSoftTexture(64, 0, 5);
    const data = texture.image.data as Uint8Array;
    const width = texture.image.width;
    const centre = data[(32 * width + 32) * 4 + 3];
    const corner = data[3]; // pixel (0, 0)
    expect(centre).toBeGreaterThan(230);
    expect(corner).toBe(0);
    // needsUpdate is write-only; setting it bumps the upload version.
    expect(texture.version).toBe(1);
  });

  it('breaks the falloff up with noise', () => {
    const plain = makeSoftTexture(64, 0, 5);
    const noisy = makeSoftTexture(64, 0.6, 5);
    const plainData = plain.image.data as Uint8Array;
    const noisyData = noisy.image.data as Uint8Array;
    let differs = false;
    for (let i = 3; i < plainData.length; i += 4) {
      if (plainData[i] !== noisyData[i]) differs = true;
    }
    expect(differs).toBe(true);
  });
});

describe('ParticleSystem', () => {
  it('emit increases activeCount', () => {
    const system = makeSystem(16);
    expect(system.activeCount).toBe(0);
    system.emit(spec());
    expect(system.activeCount).toBe(1);
    system.emit(spec());
    expect(system.activeCount).toBe(2);
  });

  it('particles die after their life and are zeroed out', () => {
    const system = makeSystem(16);
    system.emit(spec({ life: 0.5 }));
    system.update(0.25);
    expect(system.activeCount).toBe(1);
    system.update(0.25);
    expect(system.activeCount).toBe(0);
    expect(attr(system, 'size').array[0]).toBe(0);
    expect(attr(system, 'alpha').array[0]).toBe(0);
  });

  it('overwrites the oldest particle when full', () => {
    const system = makeSystem(2);
    // A in slot 0, B in slot 1; the system is now full.
    system.emit(
      spec({
        position: new THREE.Vector3(0, 0, 0),
        velocity: new THREE.Vector3(1, 0, 0),
        life: 10,
      }),
    );
    system.emit(
      spec({
        position: new THREE.Vector3(1, 0, 0),
        velocity: new THREE.Vector3(0, 0, 0),
        life: 10,
      }),
    );
    expect(system.activeCount).toBe(2);

    // C must replace the oldest (A, slot 0), not B and not a new slot.
    system.emit(
      spec({
        position: new THREE.Vector3(5, 0, 0),
        velocity: new THREE.Vector3(0, 0, 0),
        life: 10,
      }),
    );
    expect(system.activeCount).toBe(2);

    system.update(0.1);
    const positions = attr(system, 'position').array as Float32Array;
    // Slot 0 now holds C at x=5 (A would have drifted to x=0.1).
    expect(positions[0]).toBeCloseTo(5);
    // Slot 1 still holds B at x=1.
    expect(positions[3]).toBeCloseTo(1);
  });

  it('interpolates size linearly over the life', () => {
    const system = makeSystem(4);
    system.emit(spec({ life: 2, size0: 1, size1: 3 }));
    system.update(1);
    expect(attr(system, 'size').array[0]).toBeCloseTo(2);
    system.update(0.9);
    expect(attr(system, 'size').array[0]).toBeCloseTo(2.9);
  });

  it('integrates velocity, drag and gravity', () => {
    const system = makeSystem(4);
    system.emit(
      spec({
        position: new THREE.Vector3(0, 0, 0),
        velocity: new THREE.Vector3(0, 10, 0),
        life: 10,
        gravity: 10,
      }),
    );
    system.update(1);
    // Exact parabola: y = 10*1 - 0.5*10*1^2 = 5, vy = 10 - 10 = 0.
    const positions = attr(system, 'position').array as Float32Array;
    expect(positions[1]).toBeCloseTo(5);

    // Drag damps velocity exponentially: v *= exp(-drag*dt).
    system.emit(
      spec({
        position: new THREE.Vector3(0, 0, 0),
        velocity: new THREE.Vector3(10, 0, 0),
        life: 10,
        drag: 1,
      }),
    );
    system.update(1);
    expect(positions[3]).toBeCloseTo(10 * Math.exp(-1));
  });
});

describe('Effects particles', () => {
  function explosionEvents(towerId: number): GameEvents {
    const shots: ShotEvent[] = [
      {
        towerId,
        towerKind: 'howitzer',
        targetId: 1,
        from: { x: 1, y: 1 },
        to: { x: 5, y: 5 },
        splashRadius: 2,
      },
    ];
    return {
      shots,
      kills: [],
      bazookaShots: [],
      enemyShots: [],
      towersDestroyed: [],
      wallsDestroyed: [],
      spawned: [],
      leaked: [],
      strikes: [],
      waveCleared: null,
    };
  }

  it('explosion emits particles that are all gone after 6 s of updates', () => {
    const scene = new THREE.Scene();
    const game = new Game();
    const world = new World(scene, game);
    const effects = new Effects(scene, game.map);
    expect(effects.activeParticles).toBe(0);

    effects.handle(explosionEvents(1), world);
    // Muzzle blast is live immediately; the shell flies for 0.5 s first.
    expect(effects.activeParticles).toBeGreaterThan(0);

    // Let the shell land, then check the explosion itself is in the systems.
    for (let i = 0; i < 10; i++) effects.update(0.05);
    const afterImpact = effects.activeParticles;
    expect(afterImpact).toBeGreaterThan(0);

    // 6 s later every particle has expired (longest life is 4.5 s).
    for (let i = 0; i < 120; i++) effects.update(0.05);
    expect(effects.activeParticles).toBe(0);
  });
});