import * as THREE from 'three';
import type { GameMap } from '../logic/map';
import { worldToTile } from '../render/coords';

/** A tile the pointer is over, or null when it is off the map. */
export interface Tile {
  x: number;
  y: number;
}

/** Movement (pixels) under which a mouse press counts as a click, not a drag. */
const CLICK_SLOP_PX = 5;

/**
 * Translates mouse events on the canvas into tile hovers and clicks by
 * raycasting against the ground plane. Camera drags (right button, middle
 * button, Shift+left) are never reported as clicks: a click only counts when
 * the pointer moved less than CLICK_SLOP_PX between press and release.
 */
export class PointerInput {
  /** Called on right click (press and release without dragging). */
  onCancel: (() => void) | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly camera: THREE.Camera;
  private readonly map: GameMap;
  private readonly onHover: (tile: Tile | null) => void;
  private readonly onClick: (tile: Tile) => void;

  private readonly raycaster = new THREE.Raycaster();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly ndc = new THREE.Vector2();
  private readonly hit = new THREE.Vector3();

  private press: { button: number; x: number; y: number } | null = null;
  private lastTile: Tile | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    camera: THREE.Camera,
    map: GameMap,
    onHover: (tile: Tile | null) => void,
    onClick: (tile: Tile) => void,
  ) {
    this.canvas = canvas;
    this.camera = camera;
    this.map = map;
    this.onHover = onHover;
    this.onClick = onClick;

    canvas.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('mouseleave', this.onMouseLeave);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
  }

  /** Removes all listeners. */
  dispose(): void {
    this.canvas.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('mouseleave', this.onMouseLeave);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
  }

  /** Tile under the event, or null when the ray misses the map area. */
  private tileAt(event: MouseEvent): Tile | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    this.ndc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, this.hit)) return null;
    const tile = worldToTile(this.hit, this.map);
    if (tile.x < 0 || tile.y < 0 || tile.x >= this.map.width || tile.y >= this.map.height) {
      return null;
    }
    return tile;
  }

  private onMouseMove = (event: MouseEvent): void => {
    const tile = this.tileAt(event);
    if (tile === this.lastTile) return;
    if (tile && this.lastTile && tile.x === this.lastTile.x && tile.y === this.lastTile.y) return;
    this.lastTile = tile;
    this.onHover(tile);
  };

  private onMouseLeave = (): void => {
    if (this.lastTile === null) return;
    this.lastTile = null;
    this.onHover(null);
  };

  private onMouseDown = (event: MouseEvent): void => {
    this.press = { button: event.button, x: event.clientX, y: event.clientY };
  };

  private onMouseUp = (event: MouseEvent): void => {
    const press = this.press;
    this.press = null;
    if (!press || press.button !== event.button) return;
    const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    if (moved >= CLICK_SLOP_PX) return;

    if (press.button === 2) {
      this.onCancel?.();
      return;
    }
    if (press.button !== 0 || event.shiftKey) return;

    const tile = this.tileAt(event);
    if (tile) this.onClick(tile);
  };
}