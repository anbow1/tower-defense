import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Terrain } from '../src/render/terrain';
import { DEFAULT_MAP } from '../src/logic/map';
import { LAKES, LAKE_SHORE_BLEND, LAKE_SHORE_BLEND_MAX, LAKE_WATER_DROP, createLakeWater, waterUniforms } from '../src/render/lake';
import { DECOR_LAYOUT } from '../src/render/decor';
import { scatterGrass } from '../src/render/vegetation/grass';
import { scatterTrees } from '../src/render/vegetation/trees';
import { TILE } from '../src/render/coords';

const terrain = new Terrain(DEFAULT_MAP);
const lake = LAKES[0];

describe('lake bowl', () => {
  it('lowers the terrain at the centre to the bowl floor', () => {
    const waterY = terrain.lakeWaterY(0);
    // The bowl floor sits exactly lake.depth below the water surface.
    expect(terrain.heightAt(lake.x, lake.z)).toBeCloseTo(waterY - lake.depth, 5);
    // And clearly below the ground the lake was carved out of.
    expect(terrain.heightWithoutLakes(lake.x, lake.z)).toBeGreaterThan(
      terrain.heightAt(lake.x, lake.z) + 0.9,
    );
  });

  it('leaves the terrain unchanged past the shore blend', () => {
    const reach = lake.r + terrain.lakeBlendWidth(0) + 0.5;
    expect(reach).toBeLessThanOrEqual(lake.r + LAKE_SHORE_BLEND_MAX + 0.5);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const x = lake.x + Math.cos(a) * reach;
      const z = lake.z + Math.sin(a) * reach;
      expect(terrain.heightAt(x, z)).toBe(terrain.heightWithoutLakes(x, z));
    }
  });

  it('holds water below the shore and above the bowl floor', () => {
    const waterY = terrain.lakeWaterY(0);
    expect(waterY).toBeLessThan(terrain.heightWithoutLakes(lake.x, lake.z + lake.r + 1.5));
    // The water surface is below the lowest shore sample, so it never spills.
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const x = lake.x + Math.cos(a) * (lake.r + 1.5);
      const z = lake.z + Math.sin(a) * (lake.r + 1.5);
      expect(terrain.heightWithoutLakes(x, z)).toBeGreaterThanOrEqual(waterY + LAKE_WATER_DROP - 1e-9);
    }
  });

  it('changes height smoothly around the lake (no cliff)', () => {
    // Along every radial line from the centre, the step between samples 0.25
    // world units apart: the lake may add at most 0.26 to the natural hill step (the
    // valley walls rise steeply outside the play area, so the uphill bank is steep;
    // the shore blend widens up to LAKE_SHORE_BLEND_MAX to keep it from being a cliff).
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      let prev = terrain.heightAt(lake.x, lake.z);
      let prevRaw = terrain.heightWithoutLakes(lake.x, lake.z);
      for (let d = 0.25; d <= lake.r + terrain.lakeBlendWidth(0) + 0.5; d += 0.25) {
        const x = lake.x + cos * d;
        const z = lake.z + sin * d;
        const h = terrain.heightAt(x, z);
        const raw = terrain.heightWithoutLakes(x, z);
        // The lake may only add a little steepness on top of the natural hill.
        expect(Math.abs(h - prev) - Math.abs(raw - prevRaw), `angle ${k * 15} deg at d=${d.toFixed(2)}`).toBeLessThan(0.26);
        prev = h;
        prevRaw = raw;
      }
    }
  });
});

describe('lake placement', () => {
  it('is at least 4 world units from the road', () => {
    expect(terrain.distanceToRoad(lake.x, lake.z) - lake.r).toBeGreaterThanOrEqual(4);
  });

  it('is at least 4 world units from every decor pad', () => {
    for (const p of DECOR_LAYOUT) {
      const gap = Math.hypot(p.x - lake.x, p.z - lake.z) - lake.r - p.radius;
      expect(gap, `${p.key} is too close to the lake`).toBeGreaterThanOrEqual(4);
    }
  });

  it('lies entirely outside the play area', () => {
    const halfH = (DEFAULT_MAP.height * TILE) / 2;
    expect(Math.abs(lake.z) - lake.r).toBeGreaterThanOrEqual(halfH);
  });
});

describe('lake exclusions', () => {
  it('keeps every grass clump out of the lake', () => {
    const matrices = scatterGrass(terrain, { count: 4000 });
    expect(matrices.length).toBeGreaterThan(1000);
    for (const matrix of matrices) {
      const e = matrix.elements;
      expect(terrain.isInLake(e[12], e[14], 0.5)).toBe(false);
    }
  });

  it('keeps every tree and bush out of the lake', () => {
    const placements = scatterTrees(terrain);
    expect(placements.length).toBeGreaterThan(0);
    for (const placement of placements) {
      const e = placement.matrix.elements;
      expect(terrain.isInLake(e[12], e[14], 0.5)).toBe(false);
    }
  });

  it('thins grass on the damp shore ring', () => {
    // Clumps per unit area on the damp shore band (just outside the water,
    // where lakeDamp fades over ~1.5 units) versus a dry band further out:
    // the same hillside, but the shore band is thinned while the dry band
    // is not. The margin reaches past the default grass area so both bands
    // around the lake are actually scattered.
    const matrices = scatterGrass(terrain, { count: 16000, margin: 32 });
    const countBand = (rIn: number, rOut: number): number => {
      let n = 0;
      for (const m of matrices) {
        const e = m.elements;
        const d = Math.hypot(e[12] - lake.x, e[14] - lake.z);
        if (d >= rIn && d <= rOut) n++;
      }
      return n;
    };
    const shoreArea = Math.PI * ((lake.r + 2) ** 2 - (lake.r + 0.5) ** 2);
    const dryArea = Math.PI * ((lake.r + 4.5) ** 2 - (lake.r + 3) ** 2);
    const shore = countBand(lake.r + 0.5, lake.r + 2);
    const dry = countBand(lake.r + 3, lake.r + 4.5);
    expect(shore / shoreArea).toBeLessThan((dry / dryArea) * 0.85);
  });
});

describe('createLakeWater', () => {
  it('builds one disc mesh per lake at the water level', () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xa9c8de);
    const group = createLakeWater(scene, terrain);
    expect(group.name).toBe('lake-water');
    expect(group.children).toHaveLength(LAKES.length);
    for (let i = 0; i < group.children.length; i++) {
      const mesh = group.children[i] as THREE.Mesh;
      expect(mesh).toBeInstanceOf(THREE.Mesh);
      expect(mesh.position.y).toBeCloseTo(terrain.lakeWaterY(i), 10);
      const geo = mesh.geometry as THREE.BufferGeometry;
      expect(geo.getAttribute('aGroundY')).toBeDefined();
      const material = mesh.material as THREE.ShaderMaterial;
      expect(material.transparent).toBe(true);
      expect(material.depthWrite).toBe(false);
      // The water takes scene fog like the other materials.
      expect(material.fog).toBe(true);
      expect(material.uniforms.fogColor).toBeDefined();
      expect(material.uniforms.uTime).toBe(waterUniforms.uTime);
    }
  });

  it('carries the bed height under every water vertex', () => {
    const group = createLakeWater(new THREE.Scene(), terrain);
    const mesh = group.children[0] as THREE.Mesh;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const groundY = geo.getAttribute('aGroundY') as THREE.BufferAttribute;
    expect(groundY.count).toBe(pos.count);
    for (let v = 0; v < pos.count; v += 7) {
      // aGroundY is the world bed height (float32), the mesh sits at the water level.
      expect(groundY.getX(v)).toBeCloseTo(terrain.heightAt(pos.getX(v), pos.getZ(v)), 5);
    }
  });
});