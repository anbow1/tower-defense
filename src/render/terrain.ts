import { TILE, tileToWorld } from './coords';
import { route } from '../logic/map';
import type { GameMap } from '../logic/map';

/** Clamped smoothstep: 0 at e0, 1 at e1, smooth in between. */
function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Distance from (px, pz) to segment (ax, az)-(bx, bz) in the XZ plane. */
function pointSegmentDistance(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const lenSq = abx * abx + abz * abz;
  let t = 0;
  if (lenSq > 0) t = (apx * abx + apz * abz) / lenSq;
  t = Math.min(1, Math.max(0, t));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return Math.hypot(px - cx, pz - cz);
}

/** How far (wx, wz) is outside the play area rectangle, 0 when inside. */
function outsideAmount(wx: number, wz: number, halfW: number, halfH: number): number {
  const dx = Math.max(0, Math.abs(wx) - halfW);
  const dz = Math.max(0, Math.abs(wz) - halfH);
  return Math.hypot(dx, dz);
}

interface WorldPoint {
  x: number;
  z: number;
}

/**
 * Half width of the flat dirt corridor, in world units. The mask fades out to
 * ROAD_MASK_OUT, so the road reads wider than its flat part.
 */
const ROAD_HALF_WIDTH = 2.25;
const ROAD_MASK_OUT = 4.0;

/** A flat area: terrain around (x, z) is levelled to the height at its centre. */
export interface TerrainPad {
  x: number;
  z: number;
  r: number;
}

/**
 * Deterministic terrain: gentle fbm bumps inside the play area, hills rising
 * outside it, and a flattened road corridor around the path polyline.
 * Pure math, no three.js needed at runtime for queries.
 */
export class Terrain {
  readonly halfW: number;
  readonly halfH: number;
  private readonly seed: number;
  /** Road polyline in world XZ coordinates, extended 60 units past both ends. */
  private readonly road: WorldPoint[];
  /** Precomputed pad levels: padY[i] = rawHeight at pad i's centre. */
  private readonly pads: TerrainPad[];
  private readonly padY: number[];

  constructor(map: GameMap, seed = 1337, pads: TerrainPad[] = []) {
    this.seed = seed;
    this.halfW = (map.width * TILE) / 2;
    this.halfH = (map.height * TILE) / 2;
    this.pads = pads;

    const pts: WorldPoint[] = route(map).map((wp) => {
      const v = tileToWorld(wp.x, wp.y, map);
      return { x: v.x, z: v.z };
    });

    if (pts.length >= 2) {
      const first = pts[0];
      const second = pts[1];
      let dx = first.x - second.x;
      let dz = first.z - second.z;
      let len = Math.hypot(dx, dz);
      if (len > 0) {
        pts.unshift({ x: first.x + (dx / len) * 60, z: first.z + (dz / len) * 60 });
      }
      const last = pts[pts.length - 1];
      const beforeLast = pts[pts.length - 2];
      dx = last.x - beforeLast.x;
      dz = last.z - beforeLast.z;
      len = Math.hypot(dx, dz);
      if (len > 0) {
        pts.push({ x: last.x + (dx / len) * 60, z: last.z + (dz / len) * 60 });
      }
    }

    this.road = pts;
    this.padY = pads.map((p) => this.rawHeight(p.x, p.z));
  }

  /** Value-noise lattice hash for (ix, iz), returns a value in [-1, 1]. */
  private hash(ix: number, iz: number): number {
    let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(this.seed, 1442695041);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n ^= n >>> 16;
    return ((n >>> 0) / 4294967295) * 2 - 1;
  }

  /** Bilinear value noise in [-1, 1] at world position (x, z). */
  private noise(x: number, z: number): number {
    const x0 = Math.floor(x);
    const z0 = Math.floor(z);
    const fx = x - x0;
    const fz = z - z0;
    const sx = fx * fx * (3 - 2 * fx);
    const sz = fz * fz * (3 - 2 * fz);
    const n00 = this.hash(x0, z0);
    const n10 = this.hash(x0 + 1, z0);
    const n01 = this.hash(x0, z0 + 1);
    const n11 = this.hash(x0 + 1, z0 + 1);
    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sz;
  }

  /** Fractal Brownian motion: `octaves` layers, frequency x2 and amplitude x0.5. */
  private fbm(x: number, z: number, octaves: number): number {
    let amp = 1;
    let freq = 1;
    let sum = 0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      sum += this.noise(x * freq, z * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }

  /** Distance from (wx, wz) to the road polyline (extended ends included). */
  distanceToRoad(wx: number, wz: number): number {
    let best = Infinity;
    for (let i = 0; i < this.road.length - 1; i++) {
      const a = this.road[i];
      const b = this.road[i + 1];
      const d = pointSegmentDistance(wx, wz, a.x, a.z, b.x, b.z);
      if (d < best) best = d;
    }
    return best;
  }

  /** True when the point is on the road corridor. */
  isRoad(wx: number, wz: number): boolean {
    return this.distanceToRoad(wx, wz) < ROAD_HALF_WIDTH;
  }

  /** Raw terrain height at (wx, wz) before any pads are applied. */
  private rawHeight(wx: number, wz: number): number {
    const detail = this.fbm(wx * 0.08, wz * 0.08, 4);
    const low = this.fbm(wx * 0.03 + 100, wz * 0.03 + 100, 2);
    const base = detail * 0.35 + low * 0.25;

    const out = outsideAmount(wx, wz, this.halfW, this.halfH);
    const hills = smoothstep(0, 14, out) * (3 + 5 * (this.fbm(wx * 0.05 + 300, wz * 0.05 + 300, 3) * 0.5 + 0.5));
    const h = base + hills;

    const r = this.distanceToRoad(wx, wz);
    const roadLevel = low * 0.25 - 0.08;
    const mask = 1 - smoothstep(ROAD_HALF_WIDTH + out * 0.15, ROAD_MASK_OUT + out * 0.9, r);
    return h * (1 - mask) + roadLevel * mask;
  }

  /**
   * Terrain height in world units at (wx, wz). Deterministic for a seed.
   * Each pad levels the ground under a building towards its centre height.
   * Where pads overlap, the pad with the strongest mask wins (ties go to the
   * closer centre), so one pad never undoes another's flat footprint.
   */
  heightAt(wx: number, wz: number): number {
    const raw = this.rawHeight(wx, wz);
    let bestM = 0;
    let bestY = raw;
    let bestD = Infinity;
    for (let i = 0; i < this.pads.length; i++) {
      const p = this.pads[i];
      const d = Math.hypot(wx - p.x, wz - p.z);
      const m = 1 - smoothstep(p.r * 0.9, p.r * 2.4, d);
      if (m > bestM || (m === bestM && m > 0 && d < bestD)) {
        bestM = m;
        bestY = this.padY[i];
        bestD = d;
      }
    }
    return raw * (1 - bestM) + bestY * bestM;
  }

  /** Unit surface normal at (wx, wz) via central differences (x, y-up, z). */
  normalAt(wx: number, wz: number): [number, number, number] {
    const step = 0.1;
    const dx = this.heightAt(wx + step, wz) - this.heightAt(wx - step, wz);
    const dz = this.heightAt(wx, wz + step) - this.heightAt(wx, wz - step);
    // Normal = (-dh/dx, 1, -dh/dz), normalized.
    const nx = -dx / (2 * step);
    const nz = -dz / (2 * step);
    const len = Math.hypot(nx, 1, nz);
    return [nx / len, 1 / len, nz / len];
  }
}

let active: Terrain | null = null;

/** Set the terrain used by other render code (null to disable). */
export function setActiveTerrain(t: Terrain | null): void {
  active = t;
}

/** Height of the active terrain, or 0 when none is set. */
export function groundHeight(wx: number, wz: number): number {
  return active ? active.heightAt(wx, wz) : 0;
}