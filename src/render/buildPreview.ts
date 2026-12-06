import * as THREE from 'three';
import type { GameMap } from '../logic/map';
import { canonicalEdge } from '../logic/buildings';
import type { Tower, Wall } from '../logic/buildings';
import { TOWERS } from '../logic/data';
import { ROCKET_RADIUS } from '../logic/strike';
import type { Preview } from '../ui/buildController';
import { TILE, tileToWorld } from './coords';
import { wallTransform } from './world';

const VALID_COLOR = 0x44ff44;
const INVALID_COLOR = 0xff4444;
/** Blast circle of the V2 rocket: the same red as an invalid tile. */
const STRIKE_COLOR = 0xff3322;

/**
 * The translucent tile highlight and range rings drawn while building or
 * while a tower is selected. Objects are created once and only toggled
 * visible, never re-created per frame.
 */
export class BuildPreview {
  private readonly square: THREE.Mesh;
  private readonly previewRing: THREE.Mesh;
  private readonly selectionRing: THREE.Mesh;
  /** Filled disc and outline of the V2 blast, scaled to the blast radius. */
  private readonly strikeDisc: THREE.Mesh;
  private readonly strikeRing: THREE.Mesh;

  /** Ghost wall bar and the white bar on a selected wall. */
  private readonly ghostWall: THREE.Mesh;
  private readonly selectionWall: THREE.Mesh;

  private readonly squareMat: THREE.MeshBasicMaterial;
  private readonly previewRingMat: THREE.MeshBasicMaterial;
  private readonly selectionRingMat: THREE.MeshBasicMaterial;
  private readonly strikeDiscMat: THREE.MeshBasicMaterial;
  private readonly strikeRingMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene) {
    // Flat square on the hovered tile.
    const squareGeo = new THREE.PlaneGeometry(TILE * 0.95, TILE * 0.95);
    this.squareMat = new THREE.MeshBasicMaterial({
      color: VALID_COLOR,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      // The ground is bumpy now: never let terrain hide the overlay.
      depthTest: false,
    });
    this.square = new THREE.Mesh(squareGeo, this.squareMat);
    this.square.rotation.x = -Math.PI / 2;
    this.square.position.y = 0.08;
    this.square.renderOrder = 10;
    this.square.visible = false;
    scene.add(this.square);

    // Thin unit ring scaled to the range radius.
    const ringGeo = new THREE.RingGeometry(0.97, 1, 64);
    this.previewRingMat = new THREE.MeshBasicMaterial({
      color: VALID_COLOR,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.previewRing = new THREE.Mesh(ringGeo, this.previewRingMat);
    this.previewRing.rotation.x = -Math.PI / 2;
    this.previewRing.position.y = 0.1;
    this.previewRing.renderOrder = 10;
    this.previewRing.visible = false;
    scene.add(this.previewRing);

    this.selectionRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.selectionRing = new THREE.Mesh(ringGeo, this.selectionRingMat);
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.position.y = 0.1;
    this.selectionRing.renderOrder = 10;
    this.selectionRing.visible = false;
    scene.add(this.selectionRing);

    // V2 blast: a red disc on the ground plus the same thin ring, both scaled
    // to ROCKET_RADIUS tiles while the player picks a target. Like the other
    // overlays they ignore depth, so the bumps never hide them.
    const discGeo = new THREE.CircleGeometry(1, 64);
    this.strikeDiscMat = new THREE.MeshBasicMaterial({
      color: STRIKE_COLOR,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.strikeDisc = new THREE.Mesh(discGeo, this.strikeDiscMat);
    this.strikeDisc.rotation.x = -Math.PI / 2;
    this.strikeDisc.position.y = 0.09;
    this.strikeDisc.renderOrder = 10;
    this.strikeDisc.visible = false;
    scene.add(this.strikeDisc);

    this.strikeRingMat = new THREE.MeshBasicMaterial({
      color: STRIKE_COLOR,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.strikeRing = new THREE.Mesh(ringGeo, this.strikeRingMat);
    this.strikeRing.rotation.x = -Math.PI / 2;
    this.strikeRing.position.y = 0.11;
    this.strikeRing.renderOrder = 10;
    this.strikeRing.visible = false;
    scene.add(this.strikeRing);

    // Ghost wall bar for the wall tool: a low box lying along the edge, in the
    // same translucent green/red as the tile square.
    const wallGeo = new THREE.BoxGeometry(TILE * 0.95, 0.6, 0.35);
    this.ghostWall = new THREE.Mesh(
      wallGeo,
      new THREE.MeshBasicMaterial({
        color: VALID_COLOR,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.ghostWall.renderOrder = 10;
    this.ghostWall.visible = false;
    scene.add(this.ghostWall);

    // White bar marking the selected wall.
    this.selectionWall = new THREE.Mesh(
      wallGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        depthTest: false,
      }),
    );
    this.selectionWall.renderOrder = 10;
    this.selectionWall.visible = false;
    scene.add(this.selectionWall);
  }

  /** Show (or hide) the hover preview for the current tool. */
  show(preview: Preview | null, map: GameMap): void {
    if (!preview) {
      this.square.visible = false;
      this.previewRing.visible = false;
      this.ghostWall.visible = false;
      return;
    }
    const center = tileToWorld(preview.x, preview.y, map);
    const color = preview.valid ? VALID_COLOR : INVALID_COLOR;
    this.squareMat.color.setHex(color);
    this.previewRingMat.color.setHex(color);
    this.square.position.set(center.x, center.y + 0.08, center.z);
    this.square.visible = true;

    if (preview.range > 0) {
      const radius = preview.range * TILE;
      this.previewRing.position.set(center.x, center.y + 0.1, center.z);
      this.previewRing.scale.setScalar(radius);
      this.previewRing.visible = true;
    } else {
      this.previewRing.visible = false;
    }

    // The wall tool also gets a ghost bar on the edge it would build on.
    if (preview.side) {
      const edge = canonicalEdge(preview.x, preview.y, preview.side);
      const t = wallTransform(edge);
      const pos = tileToWorld(t.tileX, t.tileY, map);
      (this.ghostWall.material as THREE.MeshBasicMaterial).color.setHex(color);
      this.ghostWall.position.set(pos.x, pos.y + 0.3, pos.z);
      this.ghostWall.rotation.y = t.rotationY;
      this.ghostWall.visible = true;
    } else {
      this.ghostWall.visible = false;
    }
  }

  /** Show (or hide) the white bar on the selected wall. */
  showWallSelection(wall: Wall | undefined, map: GameMap): void {
    if (!wall) {
      this.selectionWall.visible = false;
      return;
    }
    const t = wallTransform(wall);
    const pos = tileToWorld(t.tileX, t.tileY, map);
    this.selectionWall.position.set(pos.x, pos.y + 0.3, pos.z);
    this.selectionWall.rotation.y = t.rotationY;
    this.selectionWall.visible = true;
  }

  /**
   * Show (or hide) the red blast circle of the loaded V2 rocket on `tile`,
   * null when the player is not aiming. The circle is the blast radius, so it
   * shows exactly what the rocket will kill.
   */
  showStrike(tile: { x: number; y: number } | null, map: GameMap): void {
    if (!tile) {
      this.strikeDisc.visible = false;
      this.strikeRing.visible = false;
      return;
    }
    const center = tileToWorld(tile.x, tile.y, map);
    const radius = ROCKET_RADIUS * TILE;
    this.strikeDisc.position.set(center.x, center.y + 0.09, center.z);
    this.strikeDisc.scale.setScalar(radius);
    this.strikeDisc.visible = true;
    this.strikeRing.position.set(center.x, center.y + 0.11, center.z);
    this.strikeRing.scale.setScalar(radius);
    this.strikeRing.visible = true;
  }

  /** Show (or hide) the white range ring around the selected tower. */
  showSelection(tower: Tower | undefined, map: GameMap): void {
    if (!tower) {
      this.selectionRing.visible = false;
      return;
    }
    const range = TOWERS[tower.kind].levels[tower.level].range;
    const center = tileToWorld(tower.x, tower.y, map);
    this.selectionRing.position.set(center.x, center.y + 0.1, center.z);
    this.selectionRing.scale.setScalar(range * TILE);
    this.selectionRing.visible = true;
  }
}