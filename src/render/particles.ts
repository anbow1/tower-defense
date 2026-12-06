import * as THREE from 'three';

/**
 * GPU particle helpers: a procedurally generated soft sprite texture and a
 * pooled `THREE.Points` system driven by a small custom shader. Everything
 * here is DOM-free so it can run (and be tested) under node.
 */

/** Field of view used to turn a viewport height into a point-size scale. */
const FOV_DEG = 55;

/** Viewport height assumed until `setViewportHeight` is called. */
const DEFAULT_VIEWPORT_HEIGHT = 720;

/** gl_PointSize = size * uScale / -mvPosition.z, with uScale from the viewport. */
function scaleForViewportHeight(px: number): number {
  return (px * 0.5) / Math.tan(((FOV_DEG * Math.PI) / 180) / 2);
}

// ---------------------------------------------------------------------------
// Texture generation
// ---------------------------------------------------------------------------

/** Deterministic hash of an integer lattice point, in [0, 1). */
function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smoothstep01(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Bilinearly interpolated value noise in [0, 1]. */
function valueNoise2(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep01(x - ix);
  const fy = smoothstep01(y - iy);
  const v00 = hash2(ix, iy, seed);
  const v10 = hash2(ix + 1, iy, seed);
  const v01 = hash2(ix, iy + 1, seed);
  const v11 = hash2(ix + 1, iy + 1, seed);
  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fy;
}

/** Fractal sum of three octaves of value noise, normalised to [0, 1]. */
function fbm2(x: number, y: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let total = 0;
  let freq = 1;
  for (let octave = 0; octave < 3; octave++) {
    sum += amp * valueNoise2(x * freq, y * freq, seed + octave * 101);
    total += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / total;
}

/**
 * A soft round sprite as an RGBA8 `DataTexture`: white RGB, alpha a smooth
 * radial falloff `(1 - r)^2` broken up by seeded value noise. `noise` blends
 * between a pure falloff (0) and a fully noisy blob (1). Smoke looks best
 * around 0.6, fire around 0.3, sparks at 0.
 */
export function makeSoftTexture(size = 64, noise = 0.0, seed = 1): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = size / 2;
  const noiseScale = 8;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy));
      let alpha = (1 - r) * (1 - r);
      if (noise > 0) {
        const n = fbm2((x / size) * noiseScale, (y / size) * noiseScale, seed);
        alpha *= 1 - noise + noise * n;
      }
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  return texture;
}

// ---------------------------------------------------------------------------
// Particle system
// ---------------------------------------------------------------------------

/**
 * One particle to emit. Sizes are world-space diameters; `drag` damps the
 * velocity per second (`v *= exp(-drag * dt)`); `gravity` accelerates the
 * particle downwards in units/s^2.
 */
export interface ParticleSpec {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  size0: number;
  size1: number;
  color0: THREE.Color;
  color1: THREE.Color;
  alpha0: number;
  alpha1: number;
  drag?: number;
  gravity?: number;
}

export interface ParticleSystemOptions {
  /** Hard capacity; emitting past it overwrites the oldest particle. */
  max: number;
  texture: THREE.Texture;
  blending?: THREE.Blending;
}

/** CPU-side state of one slot. GPU buffers mirror the interpolated values. */
interface Particle {
  alive: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size0: number;
  size1: number;
  r0: number;
  g0: number;
  b0: number;
  r1: number;
  g1: number;
  b1: number;
  alpha0: number;
  alpha1: number;
  drag: number;
  gravity: number;
}

const VERTEX_SHADER = /* glsl */ `
uniform float uScale;
attribute float alpha;
attribute float size;
varying vec3 vColor;
varying float vAlpha;

void main() {
  vColor = color;
  vAlpha = alpha;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * uScale / -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
}
`;

const FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uTex;
varying vec3 vColor;
varying float vAlpha;

void main() {
  float a = vAlpha * texture2D(uTex, gl_PointCoord).a;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor, a);
}
`;

/**
 * A pooled additive/normal-blended point sprite system. Slots are preallocated
 * once; `emit` recycles dead slots and, when full, overwrites the oldest
 * particle. `update(dt)` integrates motion and writes the interpolated
 * size/colour/alpha into the GPU buffers.
 */
export class ParticleSystem {
  /** The `THREE.Points` object; exposed for tests and debugging. */
  readonly points: THREE.Points;

  private readonly scene: THREE.Scene;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly particles: Particle[] = [];
  private readonly freeSlots: number[] = [];
  private readonly positionAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private cursor = 0;
  private usedHigh = 0;
  private active = 0;

  constructor(scene: THREE.Scene, options: ParticleSystemOptions) {
    this.scene = scene;
    const max = options.max;

    this.geometry = new THREE.BufferGeometry();
    this.positionAttr = new THREE.BufferAttribute(new Float32Array(max * 3), 3);
    this.colorAttr = new THREE.BufferAttribute(new Float32Array(max * 3), 3);
    this.alphaAttr = new THREE.BufferAttribute(new Float32Array(max), 1);
    this.sizeAttr = new THREE.BufferAttribute(new Float32Array(max), 1);
    for (const attr of [this.positionAttr, this.colorAttr, this.alphaAttr, this.sizeAttr]) {
      attr.setUsage(THREE.DynamicDrawUsage);
    }
    this.geometry.setAttribute('position', this.positionAttr);
    this.geometry.setAttribute('color', this.colorAttr);
    this.geometry.setAttribute('alpha', this.alphaAttr);
    this.geometry.setAttribute('size', this.sizeAttr);
    this.geometry.setDrawRange(0, 0);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTex: { value: options.texture },
        uScale: { value: scaleForViewportHeight(DEFAULT_VIEWPORT_HEIGHT) },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: options.blending ?? THREE.NormalBlending,
      vertexColors: true,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);

    for (let i = 0; i < max; i++) {
      this.particles.push({
        alive: false,
        age: 0,
        life: 0,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size0: 0,
        size1: 0,
        r0: 1,
        g0: 1,
        b0: 1,
        r1: 1,
        g1: 1,
        b1: 1,
        alpha0: 0,
        alpha1: 0,
        drag: 0,
        gravity: 0,
      });
    }
    // Pushed high to low so the first pops hand out slots 0, 1, 2, ... in
    // emission order; once full, the cursor then recycles them oldest-first.
    for (let i = max - 1; i >= 0; i--) this.freeSlots.push(i);
  }

  /** Number of particles currently alive. */
  get activeCount(): number {
    return this.active;
  }

  /** Match the point-size scale to the renderer's viewport height in pixels. */
  setViewportHeight(px: number): void {
    this.material.uniforms.uScale.value = scaleForViewportHeight(px);
  }

  /**
   * Start one particle. When the system is full the oldest particle is
   * overwritten (round-robin), so bursts never block and never grow memory.
   */
  emit(spec: ParticleSpec): void {
    let slot: number;
    if (this.freeSlots.length > 0) {
      slot = this.freeSlots.pop()!;
      this.active++;
    } else {
      slot = this.cursor;
      this.cursor = (this.cursor + 1) % this.particles.length;
    }
    this.usedHigh = Math.max(this.usedHigh, slot + 1);

    const p = this.particles[slot];
    p.alive = true;
    p.age = 0;
    p.life = Math.max(spec.life, 1e-6);
    p.x = spec.position.x;
    p.y = spec.position.y;
    p.z = spec.position.z;
    p.vx = spec.velocity.x;
    p.vy = spec.velocity.y;
    p.vz = spec.velocity.z;
    p.size0 = spec.size0;
    p.size1 = spec.size1;
    p.r0 = spec.color0.r;
    p.g0 = spec.color0.g;
    p.b0 = spec.color0.b;
    p.r1 = spec.color1.r;
    p.g1 = spec.color1.g;
    p.b1 = spec.color1.b;
    p.alpha0 = spec.alpha0;
    p.alpha1 = spec.alpha1;
    p.drag = spec.drag ?? 0;
    p.gravity = spec.gravity ?? 0;

    // Write the spawn state immediately so the first rendered frame is right.
    const i3 = slot * 3;
    this.positionAttr.array[i3] = p.x;
    this.positionAttr.array[i3 + 1] = p.y;
    this.positionAttr.array[i3 + 2] = p.z;
    this.colorAttr.array[i3] = p.r0;
    this.colorAttr.array[i3 + 1] = p.g0;
    this.colorAttr.array[i3 + 2] = p.b0;
    this.alphaAttr.array[slot] = p.alpha0;
    this.sizeAttr.array[slot] = p.size0;
    this.geometry.setDrawRange(0, this.usedHigh);
  }

  /** Integrate every live particle by `dt` seconds and refresh the buffers. */
  update(dt: number): void {
    const pos = this.positionAttr.array as Float32Array;
    const col = this.colorAttr.array as Float32Array;
    const alp = this.alphaAttr.array as Float32Array;
    const siz = this.sizeAttr.array as Float32Array;

    for (let i = 0; i < this.usedHigh; i++) {
      const p = this.particles[i];
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        this.active--;
        this.freeSlots.push(i);
        siz[i] = 0;
        alp[i] = 0;
        continue;
      }

      if (p.drag > 0) {
        const damp = Math.exp(-p.drag * dt);
        p.vx *= damp;
        p.vy *= damp;
        p.vz *= damp;
      }
      // Velocity Verlet: constant gravity gives the exact parabola at any dt.
      p.vy -= p.gravity * dt * 0.5;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= p.gravity * dt * 0.5;

      const t = p.age / p.life;
      const i3 = i * 3;
      pos[i3] = p.x;
      pos[i3 + 1] = p.y;
      pos[i3 + 2] = p.z;
      col[i3] = p.r0 + (p.r1 - p.r0) * t;
      col[i3 + 1] = p.g0 + (p.g1 - p.g0) * t;
      col[i3 + 2] = p.b0 + (p.b1 - p.b0) * t;
      // Extra fade-in over the first 10% of life so pops do not blink.
      const fadeIn = Math.min(1, t / 0.1);
      alp[i] = (p.alpha0 + (p.alpha1 - p.alpha0) * t) * fadeIn;
      siz[i] = p.size0 + (p.size1 - p.size0) * t;
    }

    this.positionAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.geometry.setDrawRange(0, this.usedHigh);
  }

  /** Detach from the scene and free GPU resources (including the texture). */
  dispose(): void {
    this.scene.remove(this.points);
    this.geometry.dispose();
    this.material.dispose();
    const tex = this.material.uniforms.uTex.value as THREE.Texture;
    tex.dispose();
  }
}