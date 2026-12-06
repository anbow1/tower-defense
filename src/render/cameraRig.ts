import * as THREE from 'three';

/** Camera movement input, each value in [-1, 1] (from keys). */
export interface CameraInput {
  forward: number;
  right: number;
  rotate: number;
}

/** Axis-aligned world-unit bounds the camera target is clamped to. */
export interface CameraBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * RTS-style camera: a target point on the ground plus yaw/pitch/distance that
 * place the camera around it. Pure math, no DOM access, so it is unit-testable.
 */
export class CameraRig {
  static limits = {
    minDistance: 10,
    maxDistance: 70,
    minPitch: 0.35,
    maxPitch: 1.45,
    /** Units per second at distance 38; scales linearly with distance/38. */
    panSpeed: 22,
    /** Radians per second when rotating with keys. */
    rotateSpeed: 1.8,
  };

  /** Point on the ground the camera looks at. */
  target = new THREE.Vector3(0, 0, 0);
  /** Rotation around Y, radians. */
  yaw = 0;
  /** Angle above the horizon, radians. */
  pitch = 0.95;
  /** Distance from the target to the camera. */
  distance = 38;

  private bounds: CameraBounds;

  constructor(bounds: CameraBounds) {
    this.bounds = bounds;
  }

  /** Advance the rig by dt seconds with the given key input. */
  update(dt: number, input: CameraInput): void {
    this.yaw += input.rotate * CameraRig.limits.rotateSpeed * dt;

    // Pan speed scales linearly with distance (22 u/s at distance 38).
    const speed = CameraRig.limits.panSpeed * (this.distance / 38) * dt;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // Forward is away from the camera, projected on the ground: -Z at yaw 0.
    // Right on screen: +X at yaw 0.
    this.target.x += (-sin * input.forward + cos * input.right) * speed;
    this.target.z += (-cos * input.forward - sin * input.right) * speed;
    this.clampTarget();
  }

  /** Mouse-drag rotation (pixels). */
  orbit(dxPixels: number, dyPixels: number): void {
    this.yaw -= dxPixels * 0.005;
    this.pitch = clamp(
      this.pitch + dyPixels * 0.005,
      CameraRig.limits.minPitch,
      CameraRig.limits.maxPitch,
    );
  }

  /** Mouse-drag panning (pixels): the ground follows the mouse. */
  pan(dxPixels: number, dyPixels: number): void {
    const scale = this.distance * 0.0015;
    const forward = dyPixels * scale;
    const right = -dxPixels * scale;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    this.target.x += -sin * forward + cos * right;
    this.target.z += -cos * forward - sin * right;
    this.clampTarget();
  }

  /** Mouse-wheel zoom. */
  zoom(deltaY: number): void {
    this.distance = clamp(
      this.distance * Math.exp(deltaY * 0.001),
      CameraRig.limits.minDistance,
      CameraRig.limits.maxDistance,
    );
  }

  /** World position the camera should sit at. */
  cameraPosition(): THREE.Vector3 {
    const horizontal = this.distance * Math.cos(this.pitch);
    return new THREE.Vector3(
      this.target.x + horizontal * Math.sin(this.yaw),
      this.target.y + this.distance * Math.sin(this.pitch),
      this.target.z + horizontal * Math.cos(this.yaw),
    );
  }

  /** Place a camera on this rig. */
  apply(camera: THREE.PerspectiveCamera): void {
    camera.position.copy(this.cameraPosition());
    camera.lookAt(this.target);
  }

  private clampTarget(): void {
    this.target.x = clamp(this.target.x, this.bounds.minX, this.bounds.maxX);
    this.target.z = clamp(this.target.z, this.bounds.minZ, this.bounds.maxZ);
  }
}