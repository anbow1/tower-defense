import * as THREE from 'three';
import { positionAt } from '../logic/map';
import type { GameMap } from '../logic/map';
import { groundHeight } from './terrain';

/** World units per tile. */
export const TILE = 2;

/**
 * World position of the center of tile (x, y). Accepts fractional tiles.
 * Y is the terrain height at that spot (0 when no terrain is active).
 */
export function tileToWorld(
  x: number,
  y: number,
  map: { width: number; height: number },
): THREE.Vector3 {
  const wx = (x - map.width / 2 + 0.5) * TILE;
  const wz = (y - map.height / 2 + 0.5) * TILE;
  return new THREE.Vector3(wx, groundHeight(wx, wz), wz);
}

/** Tile coordinates of a world position (rounded to the nearest tile). */
export function worldToTile(
  v: THREE.Vector3,
  map: { width: number; height: number },
): { x: number; y: number } {
  return {
    x: Math.round(v.x / TILE + map.width / 2 - 0.5),
    y: Math.round(v.z / TILE + map.height / 2 - 0.5),
  };
}

/**
 * Rotation.y that turns a model facing +X toward the direction of travel at
 * `distance` tiles along the path.
 */
export function headingAt(map: GameMap, distance: number): number {
  const a = positionAt(map, distance);
  let dx = positionAt(map, distance + 0.05).x - a.x;
  let dz = positionAt(map, distance + 0.05).y - a.y;
  if (dx === 0 && dz === 0) {
    // At the very end of the path: look backwards instead.
    const back = positionAt(map, distance - 0.05);
    dx = a.x - back.x;
    dz = a.y - back.y;
  }
  return Math.atan2(-dz, dx);
}