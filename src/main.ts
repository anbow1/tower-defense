import * as THREE from 'three';
import { Game, MAX_STEP, WAVE_CLEAR_BONUS_BASE } from './logic/game';
import { World } from './render/world';
import { ModelLibrary, DECOR_KEYS, PROP_KEYS, WALL_KEYS, allModelKeys, loadModelLibrary } from './render/models';
import { TILE } from './render/coords';
import { CameraRig } from './render/cameraRig';
import { CameraControls } from './render/cameraControls';
import { BuildPreview } from './render/buildPreview';
import { Effects } from './render/effects';
import { FrameGovernor } from './render/frameGovernor';
import { windUniforms } from './render/vegetation/grass';
import { waterUniforms } from './render/lake';
import { BuildController } from './ui/buildController';
import { Hud } from './ui/hud';
import { PointerInput } from './ui/pointer';
import type { Tile } from './ui/pointer';

/** Camera shake of a V2 impact: offset in world units and its length. */
const STRIKE_SHAKE_STRENGTH = 1.2;
const STRIKE_SHAKE_TIME = 0.6;

const canvasEl = document.querySelector<HTMLCanvasElement>('#game');
if (!canvasEl) {
  throw new Error('Canvas element #game not found');
}
// Non-null alias so the narrowing also holds inside start() and its closures.
const canvas: HTMLCanvasElement = canvasEl;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  powerPreference: 'high-performance',
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9c8de); // hazy sky, blends into the distant hills
scene.fog = new THREE.Fog(0xa9c8de, 60, 150);

/**
 * Show the loading text in #hud, load every .glb model, then start the game.
 * If the model files cannot be fetched the game continues with the cheap
 * placeholder models.
 */
async function start(): Promise<void> {
  const hudRoot = document.getElementById('hud');
  if (!hudRoot) {
    throw new Error('HUD element #hud not found');
  }

  // Loading text, updated as each model file settles. The loader also fetches
  // the scenery, wall and prop models, so the total is every game key plus
  // every decor, wall and prop key.
  const total = allModelKeys().length + DECOR_KEYS.length + WALL_KEYS.length + PROP_KEYS.length;
  const loading = document.createElement('div');
  loading.id = 'loading';
  loading.textContent = `Loading models... 0 / ${total}`;
  hudRoot.appendChild(loading);

  let models: ModelLibrary;
  try {
    // Single-file build: models are embedded as base64 data URLs. The module
    // is imported dynamically so the dev server never pulls it in.
    let overrides: Record<string, string> | undefined;
    if (import.meta.env.MODE === 'singlefile') {
      const { EMBEDDED_MODELS } = await import('./render/embeddedModels');
      overrides = EMBEDDED_MODELS;
    }
    models = await loadModelLibrary(
      `${import.meta.env.BASE_URL}models/`,
      (loaded) => {
        loading.textContent = `Loading models... ${loaded} / ${total}`;
      },
      overrides,
    );
  } catch (error) {
    console.error('[models] model loading failed; using placeholders', error);
    models = new ModelLibrary();
  }

  // The Hud builds its own DOM in #hud, so clear the loading text first.
  hudRoot.replaceChildren();

  const game = new Game();
  const world = new World(scene, game, models);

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

  // Building, HUD and mouse input.
  const controller = new BuildController(game);
  const hud = new Hud(hudRoot, game, controller);
  const preview = new BuildPreview(scene);
  const effects = new Effects(scene, game.map);
  effects.setViewportHeight(window.innerHeight * renderer.getPixelRatio());

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    effects.setViewportHeight(window.innerHeight * renderer.getPixelRatio());
  });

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
  // Right click cancels the V2 aim first, then the active build tool (camera
  // orbiting stays untouched). A cancelled aim keeps the rocket.
  pointer.onCancel = () => {
    if (controller.strikeAiming || controller.tool !== null) controller.cancel();
  };

  window.addEventListener('keydown', (event) => {
    if (event.code === 'Space') event.preventDefault();
    const msg = controller.handleKey(event.code);
    if (msg) hud.showMessage(msg);
  });

  // Exposed for debugging in the browser console.
  (window as unknown as { game: Game }).game = game;

  // Adaptive resolution: the governor steps the render scale down on slow
  // frames and back up after sustained fast ones. Base pixel ratio is capped
  // at 1.5, scaled by the governor's current step.
  const governor = new FrameGovernor();
  const basePixelRatio = Math.min(window.devicePixelRatio, 1.5);
  const applyScale = (scale: number): void => {
    renderer.setPixelRatio(basePixelRatio * scale);
    effects.setViewportHeight(window.innerHeight * renderer.getPixelRatio());
  };

  let last = performance.now();
  function animate(now: number): void {
    requestAnimationFrame(animate);
    const frameMs = now - last;
    const dt = Math.min(frameMs / 1000, MAX_STEP);
    last = now;
    const events = game.update(dt);
    // Remember this frame's deaths before syncing, so killed enemies play
    // their death animation as a corpse instead of vanishing.
    world.markKilled(events.kills.map((kill) => kill.enemyId));
    // A V2 landing shakes the camera.
    for (const strike of events.strikes) {
      if (strike.phase === 'impact') rig.shake(STRIKE_SHAKE_STRENGTH, STRIKE_SHAKE_TIME);
    }
    if (events.waveCleared !== null) {
      const bonus = WAVE_CLEAR_BONUS_BASE + 5 * events.waveCleared;
      hud.showMessage(`Wave ${events.waveCleared} cleared! +${bonus}`);
    }
    controls.update(dt);
    rig.apply(camera);
    pointer.refresh();
    world.sync();
    world.update(dt);
    effects.syncBurning(world.burningTowers());
    effects.handle(events, world);
    effects.update(dt);
    world.updateBillboards(camera);
    hud.update();
    preview.showStrike(controller.strikeAiming ? hoverTile : null, game.map);
    preview.show(hoverTile ? controller.preview(hoverTile.x, hoverTile.y) : null, game.map);
    preview.showSelection(controller.selectedTower(), game.map);
    preview.showWallSelection(controller.selectedWall(), game.map);
    windUniforms.uTime.value = now / 1000;
    waterUniforms.uTime.value = now / 1000;
    renderer.render(scene, camera);
    const scale = governor.sample(frameMs);
    if (scale !== null) applyScale(scale);
  }
  requestAnimationFrame(animate);
}

start();