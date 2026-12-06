import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../src/render/cameraRig';

const BIG = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 1000 };
const MAP_BOUNDS = { minX: -24, maxX: 24, minZ: -16, maxZ: 16 };

describe('CameraRig', () => {
  it('default cameraPosition is above ground and on the +Z side for yaw 0', () => {
    const rig = new CameraRig(BIG);
    const pos = rig.cameraPosition();
    expect(pos.y).toBeGreaterThan(0);
    expect(pos.z).toBeGreaterThan(0);
  });

  it('forward=1 at yaw 0 moves the target toward -Z', () => {
    const rig = new CameraRig(BIG);
    rig.update(1, { forward: 1, right: 0, rotate: 0 });
    expect(rig.target.z).toBeLessThan(0);
  });

  it('right=1 at yaw 0 moves the target toward +X', () => {
    const rig = new CameraRig(BIG);
    rig.update(1, { forward: 0, right: 1, rotate: 0 });
    expect(rig.target.x).toBeGreaterThan(0);
  });

  it('forward=1 at yaw PI/2 moves the target toward -X', () => {
    const rig = new CameraRig(BIG);
    rig.yaw = Math.PI / 2;
    rig.update(1, { forward: 1, right: 0, rotate: 0 });
    expect(rig.target.x).toBeLessThan(0);
  });

  it('target is clamped to bounds after a long move', () => {
    const rig = new CameraRig(MAP_BOUNDS);
    for (let i = 0; i < 600; i++) {
      rig.update(1 / 60, { forward: 1, right: 1, rotate: 0 });
    }
    expect(rig.target.x).toBe(MAP_BOUNDS.maxX);
    expect(rig.target.z).toBe(MAP_BOUNDS.minZ);
  });

  it('zoom clamps distance to [10, 70]', () => {
    const rig = new CameraRig(BIG);
    rig.zoom(1e6);
    expect(rig.distance).toBe(70);
    rig.zoom(-1e6);
    expect(rig.distance).toBe(10);
  });

  it('orbit clamps pitch to [0.35, 1.45]', () => {
    const rig = new CameraRig(BIG);
    rig.orbit(0, 1e6);
    expect(rig.pitch).toBe(1.45);
    rig.orbit(0, -1e6);
    expect(rig.pitch).toBe(0.35);
  });

  it('rotate=1 for 1 s changes yaw by 1.8 rad', () => {
    const rig = new CameraRig(BIG);
    rig.update(1, { forward: 0, right: 0, rotate: 1 });
    expect(rig.yaw).toBeCloseTo(1.8, 10);
  });

  it('cameraPosition is exactly `distance` from the target', () => {
    const rig = new CameraRig(BIG);
    rig.yaw = 1.2;
    rig.pitch = 0.6;
    rig.distance = 55;
    rig.target.set(3, 0, -4);
    const pos = rig.cameraPosition();
    expect(pos.distanceTo(rig.target)).toBeCloseTo(rig.distance, 10);
  });

  it('apply sets camera position and looks at the target', () => {
    const rig = new CameraRig(BIG);
    rig.target.set(5, 0, -2);
    const camera = new THREE.PerspectiveCamera();
    rig.apply(camera);
    expect(camera.position.distanceTo(rig.cameraPosition())).toBeLessThan(1e-9);
    // Camera looks at the target: the view direction points from camera to target.
    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    const toTarget = rig.target.clone().sub(camera.position).normalize();
    expect(dir.dot(toTarget)).toBeCloseTo(1, 6);
  });
});