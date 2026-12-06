import * as THREE from 'three';
import { Game, MAX_STEP, WAVE_CLEAR_BONUS_BASE } from './logic/game';
import { World } from './render/world';
import { TILE } from './render/coords';
import { CameraRig } from './render/cameraRig';
import { CameraControls } from './render/cameraControls';
import { BuildPreview } from './render/buildPreview';
import { Effects } from './render/effects';
import { BuildController } from './ui/buildController';
import { Hud } from './ui/hud';
import { PointerInput } from './ui/pointer';
import type { Tile } from './ui/pointer';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) {
  throw new Error('Canvas element #game not found');
}

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb); // sky blue
scene.fog = new THREE.Fog(0x87ceeb, 70, 160);

const game = new Game();
const world = new World(scene, game);

const hemiLight = new THREE.HemisphereLight(0xb1e1ff, 0x5c7a3d, 0.9);
scene.add(hemiLight);

const sun = new THREE.DirectionalLight(0xfff2d9, 1.6);
sun.position.set(30, 45, 20);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
// Orthographic shadow camera wide enough to cover the whole map.
const span = Math.max(game.map.width, game.map.height) * TILE;
sun.shadow.camera.left = -span;
sun.shadow.camera.right = span;
sun.shadow.camera.top = span;
sun.shadow.camera.bottom = -span;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 150;
sun.shadow.camera.updateProjectionMatrix();
scene.add(sun);
scene.add(sun.target);

const camera = new THREE.PerspectiveCamera(
  55,
  window.innerWidth / window.innerHeight,
  0.1,
  500,
);

const rig = new CameraRig({
  minX: (-game.map.width * TILE) / 2,
  maxX: (game.map.width * TILE) / 2,
  minZ: (-game.map.height * TILE) / 2,
  maxZ: (game.map.height * TILE) / 2,
});
const controls = new CameraControls(rig, renderer.domElement);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Building, HUD and mouse input.
const controller = new BuildController(game);
const hudRoot = document.getElementById('hud');
if (!hudRoot) {
  throw new Error('HUD element #hud not found');
}
const hud = new Hud(hudRoot, game, controller);
const preview = new BuildPreview(scene);
const effects = new Effects(scene, game.map);

let hoverTile: Tile | null = null;
const pointer = new PointerInput(
  canvas,
  camera,
  game.map,
  (tile) => {
    hoverTile = tile;
  },
  (tile) => {
    const msg = controller.click(tile.x, tile.y);
    if (msg) hud.showMessage(msg);
  },
);
// Right click cancels the active build tool (camera orbiting stays untouched).
pointer.onCancel = () => {
  if (controller.tool !== null) controller.cancel();
};

window.addEventListener('keydown', (event) => {
  if (event.code === 'Space') event.preventDefault();
  const msg = controller.handleKey(event.code);
  if (msg) hud.showMessage(msg);
});

// Exposed for debugging in the browser console.
(window as unknown as { game: Game }).game = game;

let last = performance.now();
function animate(now: number): void {
  requestAnimationFrame(animate);
  const dt = Math.min((now - last) / 1000, MAX_STEP);
  last = now;
  const events = game.update(dt);
  if (events.waveCleared !== null) {
    const bonus = WAVE_CLEAR_BONUS_BASE + 5 * events.waveCleared;
    hud.showMessage(`Wave ${events.waveCleared} cleared! +${bonus}`);
  }
  controls.update(dt);
  rig.apply(camera);
  pointer.refresh();
  world.sync();
  effects.handle(events, world);
  effects.update(dt);
  world.updateBillboards(camera);
  hud.update();
  preview.show(hoverTile ? controller.preview(hoverTile.x, hoverTile.y) : null, game.map);
  preview.showSelection(controller.selectedTower(), game.map);
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);