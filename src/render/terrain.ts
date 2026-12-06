import { TILE, tileToWorld } from './coords';
import { route } from '../logic/map';
import type { GameMap } from '../logic/map';
import { LAKES, LAKE_SHORE_BLEND, LAKE_SHORE_BLEND_MAX, LAKE_WATER_DROP } from './lake';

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
export const ROAD_HALF_WIDTH = 2.25;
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
  /** Shore level Y per lake: lowest un-carved ground just past the water. */
  private readonly lakeShoreYs: number[];
  /** Water surface Y per lake (shore - LAKE_WATER_DROP). */
  private readonly lakeWaterYs: number[];
  /** Bowl floor Y per lake (waterY - lake.depth). */
  private readonly lakeBottomY: number[];
  /**
   * Shore blend width per lake: at least LAKE_SHORE_BLEND, wider when the
   * ground around the lake rises high above the shore, so a lake on a hillside
   * gets a long gentle bank instead of a steep one.
   */
  private readonly lakeBlend: number[];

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

    // Shore level per lake: the lowest un-carved ground on a ring just past
    // the water (r + 1.5), so the water never spills over the shore. The bowl
    // profile reaches this level at the rim, and the bowl floor sits
    // lake.depth below the water surface.
    this.lakeShoreYs = LAKES.map((lake) => {
      let shore = Infinity;
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        const h = this.groundHeightRaw(
          lake.x + Math.cos(a) * (lake.r + 1.5),
          lake.z + Math.sin(a) * (lake.r + 1.5),
        );
        if (h < shore) shore = h;
      }
      return shore;
    });
    this.lakeWaterYs = this.lakeShoreYs.map((y) => y - LAKE_WATER_DROP);
    this.lakeBottomY = LAKES.map((lake, i) => this.lakeWaterYs[i]! - lake.depth);
    this.lakeBlend = LAKES.map((lake, i) => {
      // Highest ground the blend has to come down from, sampled on two rings.
      let rise = 0;
      for (const ring of [LAKE_SHORE_BLEND * 0.5, LAKE_SHORE_BLEND]) {
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          const h = this.groundHeightRaw(
            lake.x + Math.cos(a) * (lake.r + ring),
            lake.z + Math.sin(a) * (lake.r + ring),
          );
          rise = Math.max(rise, h - this.lakeShoreYs[i]!);
        }
      }
      // A smoothstep of height `rise` over width B is at most 1.5 * rise / B
      // steep; keep that below about 0.35 (under 20 degrees), but never wider
      // than LAKE_SHORE_BLEND_MAX so the lake cannot reshape the play area.
      return Math.min(LAKE_SHORE_BLEND_MAX, Math.max(LAKE_SHORE_BLEND, (1.5 * rise) / 0.35));
    });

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

  /** Ground height without lakes: fbm bumps, hills and the road corridor. */
  private groundHeightRaw(wx: number, wz: number): number {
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
   * Raw terrain height at (wx, wz) before any pads are applied: the ground
   * plus, per lake, one smooth bowl. Past r + LAKE_SHORE_BLEND the natural
   * ground blends down (smoothstep, zero slope at both ends) to the shore
   * level at the rim; from the rim the bowl profile descends smoothly to the
   * floor at the centre. No terrace and no cliff: every piece is a smoothstep,
   * and the lake sits on flat ground so the blends stay gentle. A small noise
   * wobble keeps the rim from being a perfect circle; it vanishes at the
   * centre (the floor must be exact there) and past the blend (the ground is
   * untouched at two radii).
   */
  private rawHeight(wx: number, wz: number): number {
    let h = this.groundHeightRaw(wx, wz);
    for (let i = 0; i < LAKES.length; i++) {
      const lake = LAKES[i];
      const d = Math.hypot(wx - lake.x, wz - lake.z);
      const env =
        smoothstep(0, 1.5, d) *
        (1 - smoothstep(lake.r + this.lakeBlend[i]! - 2, lake.r + this.lakeBlend[i]!, d));
      const dd = d + this.noise(wx * 0.1 + 400, wz * 0.1 + 400) * 0.45 * env;
      const shoreY = this.lakeShoreYs[i]!;
      const bowlY =
        this.lakeBottomY[i]! + (shoreY - this.lakeBottomY[i]!) * smoothstep(0, lake.r, dd);
      const wo = 1 - smoothstep(lake.r, lake.r + this.lakeBlend[i]!, dd);
      h += (bowlY - h) * wo;
    }
    return h;
  }

  /**
   * Terrain height in world units at (wx, wz). Deterministic for a seed.
   * Each pad levels the ground under a building towards its centre height.
   * Where pads overlap, the pad with the strongest mask wins (ties go to the
   * closer centre), so one pad never undoes another's flat footprint.
   */
  heightAt(wx: number, wz: number): number {
    return this.applyPads(wx, wz, this.rawHeight(wx, wz));
  }

  /**
   * Terrain height without the lake bowls (pads still applied). The water
   * level and the lake tests are derived from this; two radii from a lake
   * centre it equals `heightAt` exactly.
   */
  heightWithoutLakes(wx: number, wz: number): number {
    return this.applyPads(wx, wz, this.groundHeightRaw(wx, wz));
  }

  /** Blends `raw` towards the pad levels it falls under. */
  private applyPads(wx: number, wz: number, raw: number): number {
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

  /** Shore blend width of lake `index`: past r + this the ground is untouched. */
  lakeBlendWidth(index: number): number {
    return this.lakeBlend[index];
  }

  /** Water surface Y of lake `index` (see LAKES). */
  lakeWaterY(index: number): number {
    return this.lakeWaterYs[index];
  }

  /** True when (wx, wz) falls inside a lake disc, expanded by `margin`. */
  isInLake(wx: number, wz: number, margin = 0): boolean {
    for (const lake of LAKES) {
      if (Math.hypot(wx - lake.x, wz - lake.z) < lake.r + margin) return true;
    }
    return false;
  }

  /**
   * Dampness 0..1 at (wx, wz): 1 on the lake bed and right at the shore,
   * fading to 0 over a narrow band (~1.5 units) just past the water. Drives
   * the slightly darker shore ground and the sparser grass on the shore ring.
   */
  lakeDamp(wx: number, wz: number): number {
    let damp = 0;
    for (const lake of LAKES) {
      const d = Math.hypot(wx - lake.x, wz - lake.z);
      const v = 1 - smoothstep(lake.r + 0.5, lake.r + 2, d);
      if (v > damp) damp = v;
    }
    return damp;
  }

  /**
   * Large-scale 0..1 field for ground patchiness: dry yellow-green meadow
   * versus lush green, in patches ~30 world units across so they read from
   * the default camera. Used for the terrain's vertex tints and layer weights.
   */
  groundPatch(wx: number, wz: number): number {
    const n = this.fbm(wx * 0.03 + 700, wz * 0.03 + 700, 3) * 0.5 + 0.5;
    return Math.min(1, Math.max(0, n));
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