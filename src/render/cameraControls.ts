import type { CameraInput, CameraRig } from './cameraRig';

interface KeyAxis {
  axis: keyof CameraInput;
  sign: 1 | -1;
}

const KEY_CODES: Record<string, KeyAxis> = {
  KeyW: { axis: 'forward', sign: 1 },
  ArrowUp: { axis: 'forward', sign: 1 },
  KeyS: { axis: 'forward', sign: -1 },
  ArrowDown: { axis: 'forward', sign: -1 },
  KeyD: { axis: 'right', sign: 1 },
  ArrowRight: { axis: 'right', sign: 1 },
  KeyA: { axis: 'right', sign: -1 },
  ArrowLeft: { axis: 'right', sign: -1 },
  KeyE: { axis: 'rotate', sign: 1 },
  KeyQ: { axis: 'rotate', sign: -1 },
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * DOM glue for {@link CameraRig}: tracks pressed keys and mouse drags and
 * forwards them to the rig. Left click without Shift is not used here (it is
 * reserved for building in a later task).
 */
export class CameraControls {
  private rig: CameraRig;
  private element: HTMLElement;
  private pressed = new Set<string>();
  private drag: { pan: boolean; lastX: number; lastY: number } | null = null;

  constructor(rig: CameraRig, element: HTMLElement) {
    this.rig = rig;
    this.element = element;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    element.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    element.addEventListener('wheel', this.onWheel, { passive: false });
    element.addEventListener('contextmenu', this.onContextMenu);
  }

  /** Per-frame update: applies the currently pressed keys to the rig. */
  update(dt: number): void {
    this.rig.update(dt, this.input());
  }

  /** CameraInput built from the currently pressed keys. */
  input(): CameraInput {
    const input: CameraInput = { forward: 0, right: 0, rotate: 0 };
    for (const code of this.pressed) {
      const mapping = KEY_CODES[code];
      if (mapping) {
        input[mapping.axis] = clamp(input[mapping.axis] + mapping.sign, -1, 1);
      }
    }
    return input;
  }

  /** Removes all listeners. */
  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.element.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    this.element.removeEventListener('wheel', this.onWheel);
    this.element.removeEventListener('contextmenu', this.onContextMenu);
  }

  private isFormField(target: EventTarget | null): boolean {
    const tag = (target as HTMLElement | null)?.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA';
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.isFormField(event.target)) return;
    if (KEY_CODES[event.code]) this.pressed.add(event.code);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  private onBlur = (): void => {
    this.pressed.clear();
    this.drag = null;
  };

  private onMouseDown = (event: MouseEvent): void => {
    if (event.button === 2) {
      // Right button drag: orbit.
      this.drag = { pan: false, lastX: event.clientX, lastY: event.clientY };
    } else if (event.button === 1 || (event.button === 0 && event.shiftKey)) {
      // Middle button drag, or left drag with Shift: pan.
      this.drag = { pan: true, lastX: event.clientX, lastY: event.clientY };
    }
    // Plain left click without Shift is ignored here (reserved for building).
  };

  private onMouseMove = (event: MouseEvent): void => {
    if (!this.drag) return;
    const dx = event.clientX - this.drag.lastX;
    const dy = event.clientY - this.drag.lastY;
    this.drag.lastX = event.clientX;
    this.drag.lastY = event.clientY;
    if (this.drag.pan) {
      this.rig.pan(dx, dy);
    } else {
      this.rig.orbit(dx, dy);
    }
  };

  private onMouseUp = (): void => {
    this.drag = null;
  };

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.rig.zoom(event.deltaY);
  };

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };
}