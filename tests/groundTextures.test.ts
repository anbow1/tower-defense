import { describe, it, expect } from 'vitest';
import {
  makeGroundTexture,
  getGroundTexture,
  resetGroundTextureCache,
  GROUND_SIZE,
  GROUND_LAYER_COUNT,
  GROUND_LAYER_NAMES,
} from '../src/render/groundTextures';

describe('ground textures', () => {
  it('has four named layers', () => {
    expect(GROUND_LAYER_NAMES).toHaveLength(4);
    expect(GROUND_LAYER_COUNT).toBe(4);
  });

  it('produces a 256x256 array texture with 4 RGBA layers', () => {
    const texture = makeGroundTexture();
    expect(texture).toBeInstanceOf(Object);
    expect(texture.width).toBe(GROUND_SIZE);
    expect(texture.height).toBe(GROUND_SIZE);
    expect(texture.depth).toBe(GROUND_LAYER_COUNT);
    const data = texture.image.data as Uint8Array;
    expect(data.length).toBe(GROUND_SIZE * GROUND_SIZE * 4 * GROUND_LAYER_COUNT);
  });

  it('keeps every byte in range and varies within each layer', () => {
    const texture = makeGroundTexture();
    const data = texture.image.data as Uint8Array;
    const layerBytes = GROUND_SIZE * GROUND_SIZE * 4;
    for (let layer = 0; layer < GROUND_LAYER_COUNT; layer++) {
      let min = 255;
      let max = 0;
      for (let i = 0; i < layerBytes; i++) {
        const v = data[layer * layerBytes + i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      expect(min, `layer ${layer} below 0`).toBeGreaterThanOrEqual(0);
      expect(max, `layer ${layer} above 255`).toBeLessThanOrEqual(255);
      // Not a flat fill: real detail in colour and height.
      expect(max - min, `layer ${layer} is flat`).toBeGreaterThan(16);
    }
  });

  it('centres the meadow layer near the neutral ratio (byte ~128)', () => {
    const texture = makeGroundTexture();
    const data = texture.image.data as Uint8Array;
    const layerBytes = GROUND_SIZE * GROUND_SIZE * 4;
    let sum = 0;
    for (let i = 0; i < layerBytes; i += 4) {
      sum += data[i] + data[i + 1] + data[i + 2];
    }
    const mean = sum / ((layerBytes / 4) * 3);
    // The meadow layer is the reference every layer is divided by, so its
    // stored ratios average around 0.5 (byte 128).
    expect(mean).toBeGreaterThan(90);
    expect(mean).toBeLessThan(170);
  });

  it('is deterministic for the same seed', () => {
    const a = makeGroundTexture(7);
    const b = makeGroundTexture(7);
    expect(a.image.data).toEqual(b.image.data);
  });

  it('differs for different seeds', () => {
    const a = makeGroundTexture(7);
    const b = makeGroundTexture(8);
    expect(a.image.data).not.toEqual(b.image.data);
  });

  it('generates in under 300 ms', () => {
    const start = performance.now();
    makeGroundTexture();
    const ms = performance.now() - start;
    console.log(`ground texture generation: ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(300);
  });

  it('getGroundTexture caches one texture per process', () => {
    resetGroundTextureCache();
    const a = getGroundTexture();
    const b = getGroundTexture();
    expect(a).toBe(b);
    expect(a.depth).toBe(GROUND_LAYER_COUNT);
    resetGroundTextureCache();
  });
});