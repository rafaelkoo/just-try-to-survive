// 3D camera projection (from Rafael's Gemini neon demo): yaw rotates the city around the
// camera's focus point, pitch tilts it back, and a gentle telephoto perspective fades in
// with the tilt. pitch = 0 is a plain top-down 2D map. The inverse is exact for points on
// the ground (z = 0), which is all the input code needs.

export const DEG = Math.PI / 180;

export type ViewMode = 'top2d' | 'iso25d' | 'drone3d';

export const VIEW_PRESETS: Record<ViewMode, { pitch: number; yaw: number; label: string }> = {
  top2d: { pitch: 0, yaw: 0, label: '俯視 2D' },
  iso25d: { pitch: 32 * DEG, yaw: -16 * DEG, label: '2.5D 戰術' },
  drone3d: { pitch: 48 * DEG, yaw: -24 * DEG, label: '3D 航拍' },
};

export const MAX_PITCH = 60 * DEG;
const FOCAL = 1500;

export interface View {
  x: number;
  y: number;
  zoom: number;
  pitch: number;
  yaw: number;
}

export interface Pt {
  x: number;
  y: number;
  /** screen pixels per world unit at this point */
  s: number;
}

export class Projector {
  cosY = 1;
  sinY = 0;
  cosP = 1;
  sinP = 0;
  private k = 0;
  private v: View = { x: 0, y: 0, zoom: 1, pitch: 0, yaw: 0 };
  viewW = 1;
  viewH = 1;

  set(v: View, viewW: number, viewH: number) {
    this.v = v;
    this.viewW = viewW;
    this.viewH = viewH;
    this.cosY = Math.cos(v.yaw);
    this.sinY = Math.sin(v.yaw);
    this.cosP = Math.cos(v.pitch);
    this.sinP = Math.sin(v.pitch);
    // telephoto perspective that eases to pure orthographic at pitch 0
    this.k = Math.min(1, v.pitch / 0.55) * 0.52;
  }

  project(wx: number, wy: number, wz = 0): Pt {
    const { v } = this;
    const dx = wx - v.x;
    const dy = wy - v.y;
    const rx = dx * this.cosY - dy * this.sinY;
    const ry = dx * this.sinY + dy * this.cosY;
    const vy = ry * this.cosP - wz * this.sinP;
    const depth = ry * this.sinP + wz * this.cosP;
    const denom = Math.max(420, FOCAL - depth * this.k);
    const s = v.zoom * (FOCAL / denom);
    return { x: this.viewW / 2 + rx * s, y: this.viewH / 2 + vy * s, s };
  }

  /** Depth key for painter's sorting: larger = nearer the camera. */
  depth(wx: number, wy: number) {
    return (wx - this.v.x) * this.sinY + (wy - this.v.y) * this.cosY;
  }

  /** Screen point → the ground point under it. */
  toWorld(sx: number, sy: number) {
    const { v } = this;
    const nx = (sx - this.viewW / 2) / v.zoom;
    const ny = (sy - this.viewH / 2) / v.zoom;
    const denom = Math.max(120, this.cosP * FOCAL + ny * this.sinP * this.k);
    const ry = (ny * FOCAL) / denom;
    const inv = Math.max(420, FOCAL - ry * this.sinP * this.k) / FOCAL;
    const rx = nx * inv;
    return { x: v.x + rx * this.cosY + ry * this.sinY, y: v.y - rx * this.sinY + ry * this.cosY };
  }
}
