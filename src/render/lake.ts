import * as THREE from 'three';
import type { Terrain } from './terrain';

/**
 * The lake outside the play area, plus its water surface.
 *
 * A smooth bowl is carved into the terrain in Terrain (see rawHeight there):
 * from LAKE_SHORE_BLEND units past the rim the ground steps down smoothly to
 * the shore level, then gently below the water, so there is no terrace and no
 * cliff. The lake list and the idea
 * are adapted from the sibling project tank_opus (src/world/layout.ts LAKES +
 * src/world/heightfield.ts). Its ocean is an FFT wave sim, far too heavy here,
 * so the water is a single disc mesh with three slow sine layers for subtle
 * animated normals, a fresnel mix towards a muted sky colour, a small sun
 * glint, depth-based alpha, and scene fog like the other materials.
 */

/** A lake: centre (x, z) in world units, radius, and water depth at the bowl's floor. */
export interface Lake {
  x: number;
  z: number;
  r: number;
  /** Water depth at the deepest point, world units. */
  depth: number;
}

/**
 * Lakes on the default map. The play area is X in [-24, 24], Z in [-16, 16];
 * this lake sits entirely south of it, well clear of the road and of every
 * DECOR_LAYOUT pad. It is placed on the one flat pocket of ground on those
 * hills: a smooth bowl (no terrace, no cliff) needs ground that is already
 * nearly level, because the shore blend has to finish by two radii from the
 * centre where the ground is still untouched.
 */
export const LAKES: Lake[] = [
  { x: -14, z: -22.5, r: 5.5, depth: 1.1 },
];

/** The water surface sits this far below the shore level, so it never spills. */
export const LAKE_WATER_DROP = 0.15;

/**
 * Width of the shore blend, in world units: from r + LAKE_SHORE_BLEND out,
 * the natural ground steps down smoothly (a smoothstep, so zero slope at both
 * ends) to the shore level at the rim. Must stay <= the lake radius so the
 * terrain is untouched at two radii from the centre.
 */
export const LAKE_SHORE_BLEND = 5;
/** Upper limit of the shore blend on a hillside (see Terrain.lakeBlendWidth). */
export const LAKE_SHORE_BLEND_MAX = 9;

/** The water disc reaches this far past the lake radius (its edge fades out). */
export const LAKE_DISK_OVERSHOOT = 0.9;

/** Shared time uniform for the water shader, advanced from main.ts like the wind. */
export const waterUniforms = { uTime: { value: 0 } };

/**
 * Glint direction for the water shader. The scene sun (main.ts, at 30, 45, 20)
 * sits behind the default camera, so its reflection never reaches the viewer
 * over the lake; this direction (high, tilted away from the sun) puts the
 * sparkle lobe where the camera can actually see it.
 */
const GLINT_DIR = new THREE.Vector3(-0.13, 0.88, -0.45).normalize();
const SUN_COLOR = new THREE.Color(0xfff2d9);
/** Fallback sky when the scene has no background colour. */
const DEFAULT_SKY = new THREE.Color(0xa9c8de);

const WATER_VERTEX = /* glsl */ `
attribute float aGroundY;
varying vec3 vWorld;
varying float vGroundY;
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vGroundY = aGroundY;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const WATER_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uWaterY;
uniform vec2 uLakeCenter;
uniform float uDiskR;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSkyMuted;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec3 vWorld;
varying float vGroundY;
#include <fog_pars_fragment>

// One scrolling sine layer: accumulates its analytic gradient into the wave
// normal, so the surface needs no height texture. Long (3-6 unit) and slow,
// with small amplitudes, so the ripples stay subtle.
void wave(vec2 p, vec2 dir, float freq, float speed, float amp, inout vec2 grad) {
  float phase = dot(p, dir) * freq + uTime * speed;
  grad += dir * freq * cos(phase) * amp;
}

void main() {
  vec2 p = vWorld.xz;
  vec2 grad = vec2(0.0);
  wave(p, normalize(vec2(0.8, 0.6)), 1.05, 0.35, 0.014, grad);
  wave(p, normalize(vec2(-0.5, 0.9)), 1.55, 0.5, 0.010, grad);
  wave(p, normalize(vec2(0.2, -1.0)), 2.1, 0.65, 0.007, grad);
  vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));

  float depth = uWaterY - vGroundY;
  vec3 V = normalize(cameraPosition - vWorld);
  float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);

  // Murky green-brown deep water, olive shallows; the fresnel reflects a sky
  // tone already mixed halfway into the deep colour, never a bright sky.
  vec3 body = mix(uShallow, uDeep, smoothstep(0.05, 0.9, depth));
  vec3 color = mix(body, uSkyMuted, fresnel);

  // Sun glint: a tiny, sparse highlight where the wave slopes aim at the
  // glint sun (high exponent, low intensity - no white streak bands).
  vec3 Hv = normalize(uSunDir + V);
  color += uSunColor * pow(max(dot(N, Hv), 0.0), 700.0) * 0.5;

  // Slightly transparent over the shallows so the shore shows through,
  // fading out at the disc edge.
  float edge = 1.0 - smoothstep(0.82, 1.0, length(p - uLakeCenter) / uDiskR);
  float alpha = mix(0.7, 0.96, smoothstep(0.0, 0.5, depth)) * (0.8 + 0.2 * fresnel) * edge;

  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

/**
 * Builds the water surfaces: one disc mesh per lake at its water level.
 * Each vertex carries the terrain height under it (`aGroundY`), so the shader
 * fades alpha with water depth. Transparent, no depth write, single mesh per
 * lake, no extra passes.
 */
export function createLakeWater(scene: THREE.Scene, terrain: Terrain): THREE.Group {
  const group = new THREE.Group();
  group.name = 'lake-water';

  const sky = scene.background instanceof THREE.Color ? scene.background : DEFAULT_SKY;

  for (let i = 0; i < LAKES.length; i++) {
    const lake = LAKES[i]!;
    const waterY = terrain.lakeWaterY(i);
    const diskR = lake.r + LAKE_DISK_OVERSHOOT;

    const geo = new THREE.CircleGeometry(diskR, 56);
    geo.rotateX(-Math.PI / 2);
    geo.translate(lake.x, 0, lake.z);
    // Terrain height under every water vertex (the bed, bowls included).
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const groundY = new Float32Array(pos.count);
    for (let v = 0; v < pos.count; v++) {
      groundY[v] = terrain.heightAt(pos.getX(v), pos.getZ(v));
    }
    geo.setAttribute('aGroundY', new THREE.BufferAttribute(groundY, 1));

    const deep = new THREE.Color(0x244241);
    const material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX,
      fragmentShader: WATER_FRAGMENT,
      uniforms: {
        // Fog uniforms (clone, not merge: the shared uTime object must stay
        // identical across materials), refreshed by the renderer like any
        // other fogged material.
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uTime: waterUniforms.uTime,
        uWaterY: { value: waterY },
        uLakeCenter: { value: new THREE.Vector2(lake.x, lake.z) },
        uDiskR: { value: diskR },
        uDeep: { value: deep },
        uShallow: { value: new THREE.Color(0x4a5a40) },
        uSkyMuted: { value: new THREE.Color().copy(sky).lerp(deep, 0.5) },
        uSunDir: { value: GLINT_DIR },
        uSunColor: { value: SUN_COLOR },
      },
      transparent: true,
      depthWrite: false,
      fog: true,
    });

    const mesh = new THREE.Mesh(geo, material);
    mesh.position.y = waterY;
    mesh.name = `lake-water-${i}`;
    group.add(mesh);
  }

  return group;
}