import * as THREE from 'three';

/**
 * CPU-generated tileable ground layers for the terrain, built once at load.
 *
 * Adapted from the sibling project tank_opus (src/render/groundTextures.ts with
 * its core/noise.ts and core/rng.ts): the same Worley + tileable-fbm layer
 * recipe, downsized to 256x256 and re-authored for this game. Layers:
 *   0 meadow grass, 1 dry grass/soil, 2 mud/dirt, 3 dark forest floor
 * (tank_opus' granite layer is replaced by the forest floor).
 *
 * Encoding: every layer stores its linear colour divided by twice the meadow
 * layer's mean colour, so the shader can decode a per-channel *ratio* centred
 * on 1.0. Multiplying the terrain vertex colour (the macro tint) by that ratio
 * keeps the existing look on pure meadow and tints dry/mud/forest patches from
 * it. Alpha holds a per-layer height normalised to 0..1, used as a light
 * cavity shade. The result is one RGBA8 DataArrayTexture (sampler2DArray).
 */

export const GROUND_SIZE = 256;
export const GROUND_LAYER_COUNT = 4;
export const GROUND_LAYER_NAMES = ['meadow', 'dry', 'mud', 'forest'] as const;

/** Seed used for the in-game texture. */
const GROUND_SEED = 4242;

// ---------------------------------------------------------------------------
// Small helpers, copied from tank_opus/src/core/rng.ts and mathx.ts.
// ---------------------------------------------------------------------------

/** Small deterministic PRNG (mulberry32). Same seed -> same texture. */
class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
}

const hyp2 = (x: number, y: number): number => Math.sqrt(x * x + y * y);

const hashId = (k: number, s: number): number => {
  let h = Math.imul(k ^ s, 2654435761);
  h ^= h >>> 15;
  return ((h >>> 0) % 10000) / 10000;
};

function srgbToLin(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const col = (hex: number): [number, number, number] => [
  srgbToLin(((hex >> 16) & 255) / 255),
  srgbToLin(((hex >> 8) & 255) / 255),
  srgbToLin((hex & 255) / 255),
];

// ---------------------------------------------------------------------------
// Tileable noise, copied from tank_opus/src/core/noise.ts.
// ---------------------------------------------------------------------------

/**
 * Tileable value-noise fbm on a size x size grid (wraps at the edges),
 * values in [0,1].
 */
function tileableFbm(size: number, basePeriod: number, octaves: number, seed: number): Float32Array {
  const rng = new Rng(seed);
  const out = new Float32Array(size * size);
  let amp = 1;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    const lattice = new Float32Array(period * period);
    for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next();
    const cell = size / period;
    for (let y = 0; y < size; y++) {
      const fy = y / cell;
      const y0 = Math.floor(fy);
      const ty = smooth(fy - y0);
      const ya = (y0 % period) * period;
      const yb = ((y0 + 1) % period) * period;
      for (let x = 0; x < size; x++) {
        const fx = x / cell;
        const x0 = Math.floor(fx);
        const tx = smooth(fx - x0);
        const xa = x0 % period;
        const xb = (x0 + 1) % period;
        const a = lattice[ya + xa]!;
        const b = lattice[ya + xb]!;
        const c = lattice[yb + xa]!;
        const d = lattice[yb + xb]!;
        out[y * size + x]! += amp * (a + (b - a) * tx + (c - a + (a - b - c + d) * tx) * ty);
      }
    }
    norm += amp;
    amp *= 0.5;
    period = Math.min(period * 2, size);
  }
  for (let i = 0; i < out.length; i++) out[i]! /= norm;
  return out;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Tileable Worley: nearest and second-nearest feature distance (in pixels) and the nearest cell id. */
function worley(size: number, cells: number, seed: number): { f1: Float32Array; f2: Float32Array; id: Float32Array } {
  const rng = new Rng(seed);
  const cs = size / cells;
  const pts = new Float32Array(cells * cells * 2);
  for (let i = 0; i < cells * cells; i++) {
    pts[i * 2] = rng.next();
    pts[i * 2 + 1] = rng.next();
  }
  const f1 = new Float32Array(size * size);
  const f2 = new Float32Array(size * size);
  const id = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const cy = Math.floor(y / cs);
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cs);
      let d1 = 1e9;
      let d2 = 1e9;
      let best = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const gx = cx + ox;
          const gy = cy + oy;
          const wx = ((gx % cells) + cells) % cells;
          const wy = ((gy % cells) + cells) % cells;
          const k = wy * cells + wx;
          const px = (gx + pts[k * 2]!) * cs;
          const py = (gy + pts[k * 2 + 1]!) * cs;
          const d = hyp2(px - x, py - y);
          if (d < d1) {
            d2 = d1;
            d1 = d;
            best = k;
          } else if (d < d2) d2 = d;
        }
      }
      const i = y * size + x;
      f1[i] = d1;
      f2[i] = d2;
      id[i] = best;
    }
  }
  return { f1, f2, id };
}

// ---------------------------------------------------------------------------
// The four layers.
// ---------------------------------------------------------------------------

const S = GROUND_SIZE;
const wrap = (v: number) => ((v % S) + S) % S;

interface Layer {
  /** Linear RGB, S*S*3. */
  rgb: Float32Array;
  /** Height 0..1, S*S. */
  h: Float32Array;
}

/** Meadow floor: fresh + dead grass strokes over an earthy base, clover dots. */
function meadow(seed: number): Layer {
  const rng = new Rng(seed);
  const rgb = new Float32Array(S * S * 3);
  const h = new Float32Array(S * S);
  const base = tileableFbm(S, 8, 4, seed);
  const fresh = col(0x4a6030);
  const dry = col(0x6d7343);
  const earth = col(0x5a4a38);
  for (let i = 0; i < S * S; i++) {
    const b = base[i]!;
    const m = 0.35 + 0.3 * b;
    rgb[i * 3] = earth[0] * (1 - m) + fresh[0] * m;
    rgb[i * 3 + 1] = earth[1] * (1 - m) + fresh[1] * m;
    rgb[i * 3 + 2] = earth[2] * (1 - m) + fresh[2] * m;
    h[i] = 0.25 * b;
  }
  // Grass blades seen from above: short strokes, fresh and dead.
  const strokes = 7000;
  for (let n = 0; n < strokes; n++) {
    const x0 = rng.next() * S;
    const y0 = rng.next() * S;
    const a = rng.next() * Math.PI * 2;
    const len = rng.range(3, 8);
    const deadBlade = rng.next() < 0.3;
    const c = deadBlade ? dry : fresh;
    const k = rng.range(0.7, 1.45);
    const height = rng.range(0.55, 1);
    for (let t = 0; t < len; t += 0.7) {
      const x = wrap(Math.round(x0 + Math.cos(a) * t));
      const y = wrap(Math.round(y0 + Math.sin(a) * t));
      const i = y * S + x;
      const ht = height * (1 - (t / len) * 0.5);
      if (ht > h[i]!) {
        h[i] = ht;
        rgb[i * 3] = c[0] * k * (0.8 + 0.4 * (t / len));
        rgb[i * 3 + 1] = c[1] * k * (0.8 + 0.4 * (t / len));
        rgb[i * 3 + 2] = c[2] * k * (0.8 + 0.4 * (t / len));
      }
    }
  }
  // Clover dots.
  for (let n = 0; n < 230; n++) {
    const x0 = rng.next() * S;
    const y0 = rng.next() * S;
    const r = rng.range(1.5, 3);
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const i = wrap(Math.round(y0 + dy)) * S + wrap(Math.round(x0 + dx));
        h[i] = Math.max(h[i]!, 0.7);
        rgb[i * 3] = fresh[0] * 0.9;
        rgb[i * 3 + 1] = fresh[1] * 1.15;
        rgb[i * 3 + 2] = fresh[2] * 0.8;
      }
    }
  }
  return { rgb, h };
}

/** Dry grass and soil: olive-tan ground, straw-coloured dry grass, few pebbles. */
function dryGrassSoil(seed: number): Layer {
  const rgb = new Float32Array(S * S * 3);
  const h = new Float32Array(S * S);
  const base = tileableFbm(S, 8, 5, seed);
  const straw = tileableFbm(S, 24, 3, seed + 1);
  const w = worley(S, 24, seed + 2);
  const soilC = col(0x6e5c3a);
  const strawC = col(0x9a9355);
  const stone = col(0x8a857c);
  for (let i = 0; i < S * S; i++) {
    const k = 0.72 + 0.5 * base[i]!;
    // Straw-coloured dry grass where the straw field is high.
    const t = Math.min(1, Math.max(0, (straw[i]! - 0.52) * 4));
    let r = (soilC[0] * (1 - t) + strawC[0] * t) * k;
    let g = (soilC[1] * (1 - t) + strawC[1] * t) * k;
    let b = (soilC[2] * (1 - t) + strawC[2] * t) * k;
    let ht = 0.3 * base[i]! + 0.15 * straw[i]!;
    // A few pebbles: domes inside Worley cells, most cells empty.
    const idv = w.id[i]!;
    const pr = hashId(idv, seed) < 0.4 ? (S / 24) * (0.18 + 0.28 * hashId(idv, seed + 7)) : 0;
    const d = w.f1[i]!;
    if (d < pr) {
      const dome = Math.sqrt(Math.max(0, 1 - (d / pr) ** 2));
      const tone = 0.6 + 0.7 * hashId(idv, seed + 3);
      r = stone[0] * tone * (0.8 + 0.3 * dome);
      g = stone[1] * tone * (0.8 + 0.3 * dome);
      b = stone[2] * tone * (0.8 + 0.3 * dome);
      ht = 0.45 + 0.55 * dome;
    }
    rgb[i * 3] = r;
    rgb[i * 3 + 1] = g;
    rgb[i * 3 + 2] = b;
    h[i] = ht;
  }
  return { rgb, h };
}

/** Mud and dirt: dark wet-brown clods with fine grain. */
function mud(seed: number): Layer {
  const rgb = new Float32Array(S * S * 3);
  const h = new Float32Array(S * S);
  const base = tileableFbm(S, 8, 5, seed);
  const fine = tileableFbm(S, 64, 2, seed + 1);
  const mc = col(0x3e3328);
  for (let i = 0; i < S * S; i++) {
    const k = 0.75 + 0.45 * base[i]! + 0.1 * fine[i]!;
    rgb[i * 3] = mc[0] * k;
    rgb[i * 3 + 1] = mc[1] * k;
    rgb[i * 3 + 2] = mc[2] * k;
    h[i] = 0.2 + 0.5 * base[i]! + 0.08 * fine[i]!;
  }
  return { rgb, h };
}

/**
 * Dark forest floor (replaces tank_opus' granite): shaded humus with dark
 * twig/root lines along Worley cell edges and pale leaf-litter specks.
 */
function forestFloor(seed: number): Layer {
  const rgb = new Float32Array(S * S * 3);
  const h = new Float32Array(S * S);
  const humus = tileableFbm(S, 8, 5, seed);
  const grain = tileableFbm(S, 48, 2, seed + 1);
  const litter = tileableFbm(S, 32, 2, seed + 2);
  const w = worley(S, 10, seed + 3);
  const humusC = col(0x33301f);
  const twigC = col(0x241f14);
  const litterC = col(0x565030);
  for (let i = 0; i < S * S; i++) {
    // Twig/root lines: darken where the two nearest Worley points are close.
    const edge = Math.min(1, Math.max(0, (w.f2[i]! - w.f1[i]!) / 1.6));
    const k = 0.7 + 0.5 * humus[i]! + 0.12 * (grain[i]! - 0.5);
    let r = humusC[0] * k;
    let g = humusC[1] * k;
    let b = humusC[2] * k;
    const tk = 0.55 + 0.45 * edge;
    r *= tk;
    g *= tk;
    b *= tk;
    if (edge < 0.5) {
      r = r * 0.5 + twigC[0] * 0.5;
      g = g * 0.5 + twigC[1] * 0.5;
      b = b * 0.5 + twigC[2] * 0.5;
    }
    // Pale dead-leaf litter specks.
    if (litter[i]! > 0.72) {
      const t = Math.min(1, (litter[i]! - 0.72) * 5);
      r = r * (1 - t) + litterC[0] * t;
      g = g * (1 - t) + litterC[1] * t;
      b = b * (1 - t) + litterC[2] * t;
    }
    rgb[i * 3] = r;
    rgb[i * 3 + 1] = g;
    rgb[i * 3 + 2] = b;
    h[i] = (0.25 + 0.5 * humus[i]!) * (0.6 + 0.4 * edge);
  }
  return { rgb, h };
}

// ---------------------------------------------------------------------------
// Assembly.
// ---------------------------------------------------------------------------

/**
 * Generates the 4-layer ground texture. Deterministic for a seed; costs well
 * under 300 ms on a normal machine (the test logs the measured time).
 */
export function makeGroundTexture(seed: number = GROUND_SEED): THREE.DataArrayTexture {
  const layers: Layer[] = [meadow(seed + 1), dryGrassSoil(seed + 2), mud(seed + 3), forestFloor(seed + 4)];
  const n = layers.length;

  // Meadow mean linear colour: the neutral reference every layer is divided by.
  const meadowLayer = layers[0]!;
  const mean: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < S * S; i++) {
    mean[0] += meadowLayer.rgb[i * 3]!;
    mean[1] += meadowLayer.rgb[i * 3 + 1]!;
    mean[2] += meadowLayer.rgb[i * 3 + 2]!;
  }
  const count = S * S;
  mean[0] /= count;
  mean[1] /= count;
  mean[2] /= count;

  const data = new Uint8Array(S * S * 4 * n);
  layers.forEach((layer, li) => {
    // Normalise this layer's height to the full 0..1 range for the cavity shade.
    let hMin = Infinity;
    let hMax = -Infinity;
    for (let i = 0; i < count; i++) {
      const v = layer.h[i]!;
      if (v < hMin) hMin = v;
      if (v > hMax) hMax = v;
    }
    const hSpan = Math.max(1e-6, hMax - hMin);
    const off = li * S * S * 4;
    for (let i = 0; i < count; i++) {
      const o = off + i * 4;
      // ratio = lin / (2 * meadowMean), stored around 0.5; shader multiplies by 2.
      data[o] = Math.round(Math.min(1, Math.max(0, layer.rgb[i * 3]! / (2 * mean[0]!))) * 255);
      data[o + 1] = Math.round(Math.min(1, Math.max(0, layer.rgb[i * 3 + 1]! / (2 * mean[1]!))) * 255);
      data[o + 2] = Math.round(Math.min(1, Math.max(0, layer.rgb[i * 3 + 2]! / (2 * mean[2]!))) * 255);
      data[o + 3] = Math.round(((layer.h[i]! - hMin) / hSpan) * 255);
    }
  });

  const texture = new THREE.DataArrayTexture(data, S, S, n);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.colorSpace = THREE.NoColorSpace; // raw ratios, no sRGB decode
  texture.needsUpdate = true;
  return texture;
}

let cached: THREE.DataArrayTexture | null = null;

/** The shared in-game ground texture, generated once per process. */
export function getGroundTexture(): THREE.DataArrayTexture {
  if (!cached) cached = makeGroundTexture();
  return cached;
}

/** Test hook: drop the cached texture so the next getGroundTexture regenerates. */
export function resetGroundTextureCache(): void {
  cached = null;
}