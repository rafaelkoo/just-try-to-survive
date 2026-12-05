// Touch camera: one finger drags, two fingers pinch-zoom around their midpoint.
// Mouse: drag + wheel, so it can be tested on desktop too.

export interface Camera {
  x: number; // world point at screen centre
  y: number;
  zoom: number;
}

export interface CameraBounds {
  w: number; // world size
  h: number;
}

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 3;

export class CameraController {
  cam: Camera;
  /** Called whenever the view changes, so the loop knows to redraw. */
  onChange: () => void = () => {};
  /** A tap (no drag). Layer 1 uses this for the tap menu. */
  onTap: (sx: number, sy: number) => void = () => {};

  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private moved = 0;
  private viewW = 1;
  private viewH = 1;

  constructor(private el: HTMLElement, private bounds: CameraBounds) {
    this.cam = { x: bounds.w / 2, y: bounds.h / 2, zoom: 1 };
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    el.addEventListener('wheel', this.wheel, { passive: false });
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

  private down = (e: PointerEvent) => {
    this.el.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) this.moved = 0;
    if (this.pointers.size === 2) this.pinchDist = this.dist();
  };

  private move = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };

    if (this.pointers.size === 1) {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.cam.x -= dx / this.cam.zoom;
      this.cam.y -= dy / this.cam.zoom;
      this.pointers.set(e.pointerId, cur);
    } else if (this.pointers.size === 2) {
      const before = this.mid();
      this.pointers.set(e.pointerId, cur);
      const d = this.dist();
      const after = this.mid();
      if (this.pinchDist > 0) this.zoomAt(after.x, after.y, d / this.pinchDist);
      this.pinchDist = d;
      // pan with the midpoint as well
      this.cam.x -= (after.x - before.x) / this.cam.zoom;
      this.cam.y -= (after.y - before.y) / this.cam.zoom;
      this.moved = 999;
    }
    this.clamp();
    this.onChange();
  };

  private up = (e: PointerEvent) => {
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    if (p && this.pointers.size === 0 && this.moved < 8) this.onTap(p.x, p.y);
    if (this.pointers.size < 2) this.pinchDist = 0;
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    this.clamp();
    this.onChange();
  };

  /** Zoom by factor, keeping the world point under (sx, sy) fixed on screen. */
  private zoomAt(sx: number, sy: number, factor: number) {
    const before = this.screenToWorld(sx, sy);
    this.cam.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.cam.zoom * factor));
    const after = this.screenToWorld(sx, sy);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
  }

  screenToWorld(sx: number, sy: number) {
    return {
      x: this.cam.x + (sx - this.viewW / 2) / this.cam.zoom,
      y: this.cam.y + (sy - this.viewH / 2) / this.cam.zoom,
    };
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

  private mid() {
    const [a, b] = [...this.pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
}
