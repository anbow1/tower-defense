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

  // Camera shake: a decaying jitter added to the camera position.
  private shakeTime = 0;
  private shakeDuration = 0;
  private shakeStrength = 0;
  private shakeClock = 0;

  constructor(bounds: CameraBounds) {
    this.bounds = bounds;
  }

  /** Advance the rig by dt seconds with the given key input. */
  update(dt: number, input: CameraInput): void {
    this.advanceShake(dt);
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

  /**
   * Shake the camera. `strength` is the offset in world units at the start,
   * `seconds` how long it lasts; the offset fades to zero over that time. A
   * weaker shake running already is left alone, a stronger one takes over.
   */
  shake(strength: number, seconds: number): void {
    if (!(strength > 0) || !(seconds > 0)) return;
    if (strength < this.shakeStrength && this.shakeTime > 0) return;
    this.shakeStrength = strength;
    this.shakeDuration = seconds;
    this.shakeTime = seconds;
  }

  private advanceShake(dt: number): void {
    if (this.shakeTime <= 0) return;
    this.shakeClock += dt;
    this.shakeTime = Math.max(0, this.shakeTime - dt);
    if (this.shakeTime === 0) this.shakeStrength = 0;
  }

  /**
   * Jitter for this frame, from a fixed pseudo-noise so a shake is repeatable.
   * Zero when the camera is not shaking.
   */
  private shakeOffset(): THREE.Vector3 {
    if (this.shakeTime <= 0 || this.shakeStrength <= 0) return new THREE.Vector3();
    const k = this.shakeStrength * (this.shakeTime / this.shakeDuration);
    const t = this.shakeClock;
    return new THREE.Vector3(
      Math.sin(t * 47.3) * k,
      Math.sin(t * 61.7 + 1.7) * k * 0.6,
      Math.cos(t * 53.1 + 0.4) * k,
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

  /** Place a camera on this rig, shaken if a shake is running. */
  apply(camera: THREE.PerspectiveCamera): void {
    camera.position.copy(this.cameraPosition()).add(this.shakeOffset());
    camera.lookAt(this.target);
  }

  private clampTarget(): void {
    this.target.x = clamp(this.target.x, this.bounds.minX, this.bounds.maxX);
    this.target.z = clamp(this.target.z, this.bounds.minZ, this.bounds.maxZ);
  }
}