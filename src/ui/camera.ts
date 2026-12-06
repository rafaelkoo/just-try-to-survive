// Touch camera: one finger drags, two fingers pinch-zoom and twist to rotate the 3D view.
// Mouse: left-drag pans, right-drag rotates (x) and tilts (y), wheel zooms.
import { Projector, View, VIEW_PRESETS, ViewMode, MAX_PITCH } from '../render/projection';

export type Camera = View;

export interface CameraBounds {
  w: number; // world size
  h: number;
}

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3;

export class CameraController {
  cam: Camera;
  /** Where pitch/yaw ease towards (presets and gestures set these). */
  target = { pitch: VIEW_PRESETS.drone3d.pitch, yaw: VIEW_PRESETS.drone3d.yaw };
  /** Called whenever the view changes, so the loop knows to redraw. */
  onChange: () => void = () => {};
  /** A tap (no drag). */
  onTap: (sx: number, sy: number) => void = () => {};
  readonly proj = new Projector();

  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private pinchAng = 0;
  private moved = 0;
  private rotating = false;
  private viewW = 1;
  private viewH = 1;

  constructor(private el: HTMLElement, private bounds: CameraBounds) {
    this.cam = { x: bounds.w / 2, y: bounds.h / 2, zoom: 1, pitch: this.target.pitch, yaw: this.target.yaw };
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  setBounds(b: CameraBounds) {
    this.bounds = b;
    this.clamp();
  }

  setView(w: number, h: number) {
    this.viewW = w;
    this.viewH = h;
    this.clamp();
  }

  setMode(m: ViewMode, instant = false) {
    this.target.pitch = VIEW_PRESETS[m].pitch;
    this.target.yaw = VIEW_PRESETS[m].yaw;
    if (instant) {
      this.cam.pitch = this.target.pitch;
      this.cam.yaw = this.target.yaw;
    }
    this.onChange();
  }

  rotate(by: number) {
    this.target.yaw += by;
    this.onChange();
  }

  /** Ease pitch/yaw towards the target. Returns true while still moving. */
  animate(dt: number) {
    const k = 1 - Math.exp(-dt / 140);
    const dp = this.target.pitch - this.cam.pitch;
    const dy = this.target.yaw - this.cam.yaw;
    if (Math.abs(dp) < 1e-4 && Math.abs(dy) < 1e-4) {
      this.cam.pitch = this.target.pitch;
      this.cam.yaw = this.target.yaw;
      return false;
    }
    // keep the point at screen centre fixed: cam.x/y already is that point, so just turn
    this.cam.pitch += dp * k;
    this.cam.yaw += dy * k;
    return true;
  }

  private down = (e: PointerEvent) => {
    this.el.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.rotating = e.pointerType === 'mouse' && e.button === 2;
    if (this.pointers.size === 1) this.moved = 0;
    if (this.pointers.size === 2) {
      this.pinchDist = this.dist();
      this.pinchAng = this.angle();
    }
  };

  private move = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };

    if (this.pointers.size === 1 && this.rotating) {
      this.target.yaw += (cur.x - prev.x) * 0.006;
      this.target.pitch = Math.min(MAX_PITCH, Math.max(0, this.target.pitch + (cur.y - prev.y) * 0.004));
      this.cam.yaw = this.target.yaw;
      this.cam.pitch = this.target.pitch;
      this.moved = 999;
      this.pointers.set(e.pointerId, cur);
    } else if (this.pointers.size === 1) {
      this.moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
      this.panBy(prev, cur);
      this.pointers.set(e.pointerId, cur);
    } else if (this.pointers.size === 2) {
      const before = this.mid();
      this.pointers.set(e.pointerId, cur);
      const d = this.dist();
      const a = this.angle();
      const after = this.mid();
      if (this.pinchDist > 0) this.zoomAt(after.x, after.y, d / this.pinchDist);
      // two-finger twist turns the city
      let da = a - this.pinchAng;
      if (da > Math.PI) da -= Math.PI * 2;
      if (da < -Math.PI) da += Math.PI * 2;
      if (Math.abs(da) < 0.5) {
        this.target.yaw += da;
        this.cam.yaw = this.target.yaw;
      }
      this.pinchDist = d;
      this.pinchAng = a;
      this.panBy(before, after);
      this.moved = 999;
    }
    this.clamp();
    this.onChange();
  };

  private up = (e: PointerEvent) => {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (p && this.pointers.size === 0 && this.moved < 8 && !this.rotating) this.onTap(p.x, p.y);
    if (this.pointers.size === 0) this.rotating = false;
    if (this.pointers.size < 2) this.pinchDist = 0;
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    this.clamp();
    this.onChange();
  };

  /** Drag the ground point under `from` to `to`. */
  private panBy(from: { x: number; y: number }, to: { x: number; y: number }) {
    const a = this.screenToWorld(from.x, from.y);
    const b = this.screenToWorld(to.x, to.y);
    this.cam.x += a.x - b.x;
    this.cam.y += a.y - b.y;
  }

  /** Zoom by factor, keeping the ground point under (sx, sy) fixed on screen. */
  private zoomAt(sx: number, sy: number, factor: number) {
    const before = this.screenToWorld(sx, sy);
    this.cam.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.cam.zoom * factor));
    const after = this.screenToWorld(sx, sy);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
  }

  screenToWorld(sx: number, sy: number) {
    this.proj.set(this.cam, this.viewW, this.viewH);
    return this.proj.toWorld(sx, sy);
  }

  private clamp() {
    const { w, h } = this.bounds;
    this.cam.x = Math.min(w, Math.max(0, this.cam.x));
    this.cam.y = Math.min(h, Math.max(0, this.cam.y));
  }

  private dist() {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private angle() {
    const [a, b] = [...this.pointers.values()];
    return Math.atan2(b.y - a.y, b.x - a.x);
  }

  private mid() {
    const [a, b] = [...this.pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
}
