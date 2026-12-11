// 3D tactical renderer (realistic Infection Free Zone-like palette since the IFZ direction), ported from Rafael's Gemini demo (demo.js, render3DNeonWorld):
import { doctrineOf, SWEEP_REACH, SWEEP_TICKS } from '../sim/doctrine';
//   a tilted, rotatable camera (Projector), extruded buildings with lit windows and roof
//   stencils, a sunken river with cyan shoreline, painter-sorted units, additive neon glow,
//   a night darkness mask that only base lamps, flashlights, searchlights, muzzle flashes,
//   fires and lightning cut through, plus rain and storms. No emoji on the map.
import { GameMap, TILE, T, placeFloors, placeRooms } from '../sim/map';
import { tileCenter } from '../sim/nav';
import { Rng } from '../sim/rng';
import { World, Human, TICKS_PER_DAY, SAY_TICKS, CORPSE_TICKS, PILE_CLIMB } from '../sim/world';
import { FOUND_WORK, wallMax } from '../sim/base';
import { BUILD_WORK, BuildKind, SiteKind, INDOOR, placeOfTile, roomTile } from '../sim/territory';
import { turretStats, tentStats, DEPOT_RADIUS } from '../sim/turrets';
import { splitIcon, iconImage } from '../ui/icons';
import { roomOpen, floorOfRoom, clearersAt, clearedFloors } from '../sim/clearing';
import { infestedAt, soldierInside } from '../sim/infest';
import { Camera } from '../ui/camera';
import { Projector, Pt } from './projection';

export interface DrawOptions {
  selected: number; // human id or -1
  debug: boolean;
  now: number; // ms
  /** night darkness 0–1 (demo default 0.93) */
  dark?: number;
  /** rain / storms on or off */
  weather?: boolean;
}

type Phase = 'day' | 'dusk' | 'night';
type Weather = 'clear' | 'rain' | 'storm';

const BLOCK = 9;
const ROAD = 2;
const TOWER_Z = 30;
const SITE_R = 12; // half-size of a farm / workshop / clinic footprint (spills a little past its tile)
const SITE_H: Record<string, number> = { farm: 9, workshop: 14, clinic: 16, tent: 11, armory: 15, nest: 6 };
const BRIDGE_Z = 5;
const WATER_Z = -11;

// realistic (Infection Free Zone-like) palette: muted fatigues, earthy city
/** Each doctrine's palette (art folder, tech-magic-bases.html). */
const DOC_LOOK: Record<string, { main: string; second: string; gold: string; dark: string }> = {
  tech: { main: '#38d6f5', second: '#0ea5e9', gold: '#94a3b8', dark: '#162230' },
  magic: { main: '#c060ff', second: '#2dd4bf', gold: '#f0b443', dark: '#1b1428' },
  bio: { main: '#4cff50', second: '#a3e635', gold: '#facc15', dark: '#142818' },
  fire: { main: '#ff8c38', second: '#ff4f6d', gold: '#fbbf24', dark: '#26130e' },
  stealth: { main: '#818cf8', second: '#cbd5e1', gold: '#38bdf8', dark: '#111322' },
};
/** How high the helicopters fly (gunships and airdrop transports). */
const HELI_Z = 120;
/** This many of the ordinary dead within the same two tiles are drawn as one crowd with a number. */
const CROWD_MIN = 6;
const CLASS_CORE: Record<string, string> = { rifle: '#7f9152', sniper: '#5f7f96', medic: '#e9e4da', engineer: '#c9923a', warrior: '#8a4a3a' };
/** Uniform sets (looks only): the body colour of each class. */
export const SKIN_COST = 300;
export const SKINS: Record<string, { label: string; desc: string; core: Record<string, string> }> = {
  default: { label: '🪖 標準迷彩', desc: '原本嘅顏色', core: CLASS_CORE },
  desert: { label: '🏜 沙漠', desc: '沙色軍服', core: { rifle: '#c8b07a', sniper: '#a8946a', medic: '#f2ead8', engineer: '#d99a4e', warrior: '#9c6b45' } },
  urban: { label: '🏙 城市灰', desc: '灰藍色軍服', core: { rifle: '#8a94a0', sniper: '#5d6b7c', medic: '#e8ecf0', engineer: '#a9a37a', warrior: '#6e5a5a' } },
  night: { label: '🌙 夜行', desc: '深色軍服，夜晚更難睇到自己人', core: { rifle: '#3f4a5c', sniper: '#2f3f55', medic: '#b9c2cf', engineer: '#6b5a3a', warrior: '#4a2f2f' } },
  hivis: { label: '🦺 螢光', desc: '一眼就搵到你啲兵', core: { rifle: '#c8f03c', sniper: '#3cd0f0', medic: '#ffffff', engineer: '#ffa62b', warrior: '#ff5a5a' } },
};
/** Facade colours for ordinary buildings (picked by the building's seed). */
const FACADES = ['#c8b89b', '#a65b48', '#b9b5ac', '#d9d3c6', '#8f9ba5', '#c49b6c', '#9e8c76', '#b07a5a'];
/** Flat roofs: tar, gravel, concrete. */
const ROOFS = ['#77797b', '#8a857c', '#6d6964', '#94918a', '#7f7a72'];
const shade = (hex: string, k: number) => {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
};
const JOB_COLOR: Record<string, string> = { farm: '#6fe38a', ammo: '#cfd6dd', build: '#f5b841', med: '#ff8fae', supply: '#38d6f5', mats: '#b98a55', metal: '#8fa3b5', brick: '#c8643c', oil: '#7a66c2', core: '#e8e2ff', research: '#b58cf5', train: '#7d8c5a' };
const WALL_TOP = ['#8b6a45', '#8b6a45', '#b1aca2', '#7f8a93'];
const WALL_SIDE = ['#5c4329', '#5c4329', '#7c786f', '#545d65'];
const WALL_H = [8, 8, 12, 16];
const KIND_TAG: Record<string, string> = { police: '#cfefff', hospital: '#ffd4e3', supermarket: '#ffe4a8' };

// ── glow sprites ──
function glow(size: number, stops: [number, string][]) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}
const SPR = {
  green: glow(96, [[0, 'rgba(175,255,135,0.92)'], [0.2, 'rgba(76,255,80,0.56)'], [0.52, 'rgba(42,210,62,0.16)'], [1, 'rgba(20,140,40,0)']]),
  purple: glow(128, [[0, 'rgba(235,175,255,0.96)'], [0.24, 'rgba(176,38,255,0.68)'], [0.56, 'rgba(128,20,220,0.22)'], [1, 'rgba(80,0,160,0)']]),
  crimson: glow(112, [[0, 'rgba(255,210,195,0.96)'], [0.25, 'rgba(255,62,92,0.66)'], [0.58, 'rgba(220,35,60,0.2)'], [1, 'rgba(160,10,30,0)']]),
  white: glow(80, [[0, 'rgba(255,255,255,0.92)'], [0.3, 'rgba(215,240,255,0.36)'], [1, 'rgba(180,220,255,0)']]),
  cyan: glow(96, [[0, 'rgba(180,248,255,0.88)'], [0.3, 'rgba(56,214,245,0.4)'], [1, 'rgba(56,214,245,0)']]),
  amber: glow(96, [[0, 'rgba(255,238,175,0.96)'], [0.3, 'rgba(245,184,65,0.46)'], [1, 'rgba(245,160,30,0)']]),
  fire: glow(128, [[0, 'rgba(255,245,190,0.98)'], [0.2, 'rgba(255,138,36,0.68)'], [0.52, 'rgba(225,58,14,0.24)'], [1, 'rgba(150,20,0,0)']]),
};

type Room = { kind: SiteKind | 'armory' | 'locked'; mode: 'auto' | 'on' | 'off'; busy: boolean; done?: number; plan?: number; queued?: boolean; fighting?: boolean } | null;
interface Bld { i: number; x: number; y: number; w: number; h: number; height: number; seed: number; kind: string; poly?: number[] }
interface Rect { x: number; y: number; w: number; h: number }
interface Park extends Rect { trees: [number, number, number][] }
interface Fire { x: number; y: number; r: number; born: number; life: number; seed: number }
interface Ripple { x: number; y: number; born: number; life: number; maxR: number; color: string }
interface Light { x: number; y: number; z: number; r: number }

/** Day 06–17, dusk 17–20 and 05–06, night 20–05 (game clock starts 08:00). */
export function phaseAt(tick: number): Phase {
  const h = ((tick + 8 * 60) % TICKS_PER_DAY) / 60;
  if (h >= 6 && h < 17) return 'day';
  if ((h >= 17 && h < 20) || (h >= 5 && h < 6)) return 'dusk';
  return 'night';
}

export function weatherAt(seed: number, tick: number): Weather {
  const day = Math.floor((tick + 8 * 60) / TICKS_PER_DAY);
  const r = new Rng((seed ^ (day * 2654435761)) >>> 0).next();
  return r < 0.55 ? 'clear' : r < 0.85 ? 'rain' : 'storm';
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  /** Highest pixel density to draw at: 2 by default, 3 = full sharpness on 3x phones (Galaxy S24: 1080 × 2340). */
  maxDpr = 2;
  /** uniform set worn (see SKINS) */
  skin = 'default';
  /** heavy gear the base has researched: 0 none, 1 exoskeleton, 2 mech armour (set each frame from the world) */
  private gear = 0;
  private W = 1;
  private H = 1;
  private P = new Projector();
  private light = document.createElement('canvas');
  private lctx = this.light.getContext('2d')!;

  private map: GameMap | null = null;
  private blds: Bld[] = [];
  private parks: Park[] = [];
  private water: Rect[] = [];
  private bridges: Rect[] = [];
  private bridgeTile = new Uint8Array(0);
  private lanes: { v: number[]; h: number[] } = { v: [], h: [] };
  // open country round the town: patches of scrub / dry earth, rocks and scrub trees, scattered once per map
  private wild: { patches: [number, number, number, number][]; rocks: [number, number, number][]; trees: [number, number, number][] } = { patches: [], rocks: [], trees: [] };

  // renderer-side effects
  private angles = new Map<number, number>();
  private fires: Fire[] = [];
  private ripples: Ripple[] = [];
  private seenBlasts = new Set<number>();
  private rain: { x: number; y: number; len: number; spd: number; a: number }[] = [];
  private bolt: { segs: { x: number; y: number; z: number }[]; fork: { x: number; y: number; z: number }[]; x: number; y: number } | null = null;
  private lightning = 0;
  private nextBolt = 4000;
  private lastNow = 0;
  private zombiesNow: { x: number; y: number }[] = [];
  private alarmsNow: { x: number; y: number; n: number; inside: boolean; t: number; tower: number }[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D not supported');
    this.ctx = ctx;
  }

  resize(): { w: number; h: number } {
    this.dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
    return { w: this.W, h: this.H };
  }

  /** Pre-compute the city geometry once per map. */
  private mapPlaces = 0;
  buildMapLayer(map: GameMap) {
    this.map = map;
    this.mapPlaces = map.places.length;
    const rng = new Rng(map.w * 7919 + map.h * 31 + map.places.length - (map.extra ?? 0)); // (buildings added later don't reshuffle the look of the rest)
    this.blds = map.places.map((p, i) => ({
      i,
      x: p.x * TILE + 4,
      y: p.y * TILE + 4,
      w: p.w * TILE - 8,
      h: p.h * TILE - 8,
      // one storey per workplace floor; real cities (Hong Kong towers) are squashed a little and capped
      // (generated cities: a full 12 a storey up to 8, half that above, so a 28-storey tower doesn't blot out the street behind it)
      height: map.kind === 'real' ? Math.min(260, 10 + 6 * placeFloors(p)) : Math.min(260, 12 + 12 * Math.min(8, placeFloors(p)) + 6 * Math.max(0, placeFloors(p) - 8)),
      seed: i * 13 + 7,
      kind: p.kind,
      poly: map.real?.polys?.[i],
    }));
    this.extras = (map.real?.scenery ?? []).map((e, k) => ({ poly: e.poly, height: Math.min(260, 10 + 6 * e.floors), seed: k * 17 + 3 }));
    // parks: whole blocks of park tiles (real maps: any run of park tiles, merged into rectangles below)
    this.parks = [];
    for (let y0 = ROAD; map.kind !== 'real' && y0 < map.h; y0 += BLOCK) {
      for (let x0 = ROAD; x0 < map.w; x0 += BLOCK) {
        if (map.tiles[y0 * map.w + x0] !== T.Park) continue;
        const s = BLOCK - ROAD;
        const r: Park = { x: x0 * TILE, y: y0 * TILE, w: s * TILE, h: s * TILE, trees: [] };
        const n = 5 + Math.floor(rng.next() * 5);
        for (let k = 0; k < n; k++) r.trees.push([r.x + 10 + rng.next() * (r.w - 20), r.y + 10 + rng.next() * (r.h - 20), 6 + rng.next() * 6]);
        this.parks.push(r);
      }
    }
    // water and bridges, as merged rectangles
    const rowsWithWater = new Set<number>();
    for (let y = 0; y < map.h; y++) for (let x = 0; x < map.w; x++) if (map.tiles[y * map.w + x] === T.Water) rowsWithWater.add(y);
    this.bridgeTile = new Uint8Array(map.w * map.h);
    const runs = (want: (x: number, y: number) => boolean) => {
      const out: Rect[] = [];
      const open = new Map<string, Rect>();
      for (let y = 0; y < map.h; y++) {
        const seen = new Set<string>();
        let x = 0;
        while (x < map.w) {
          if (!want(x, y)) {
            x++;
            continue;
          }
          let e = x;
          while (e < map.w && want(e, y)) e++;
          const key = `${x}:${e}`;
          const r = open.get(key);
          if (r && r.y + r.h === y * TILE) r.h += TILE;
          else {
            const nr = { x: x * TILE, y: y * TILE, w: (e - x) * TILE, h: TILE };
            out.push(nr);
            open.set(key, nr);
          }
          seen.add(key);
          x = e;
        }
        for (const k of [...open.keys()]) if (!seen.has(k)) open.delete(k);
      }
      return out;
    };
    this.water = runs((x, y) => map.tiles[y * map.w + x] === T.Water);
    if (map.kind === 'real') {
      rowsWithWater.clear(); // no generated bridges on real maps
      for (const r of runs((x, y) => map.tiles[y * map.w + x] === T.Park)) {
        const park: Park = { ...r, trees: [] };
        const n = Math.floor((r.w * r.h) / (TILE * TILE * 6));
        for (let k = 0; k < n; k++) park.trees.push([r.x + 6 + rng.next() * Math.max(1, r.w - 12), r.y + 6 + rng.next() * Math.max(1, r.h - 12), 5 + rng.next() * 5]);
        this.parks.push(park);
      }
    }
    this.bridges = runs((x, y) => rowsWithWater.has(y) && map.tiles[y * map.w + x] === T.Road);
    for (const y of rowsWithWater) for (let x = 0; x < map.w; x++) if (map.tiles[y * map.w + x] === T.Road) this.bridgeTile[y * map.w + x] = 1;
    // dashed centre line down every street
    this.lanes = { v: [], h: [] };
    if (map.kind !== 'real') {
      for (let k = 0; k * BLOCK < map.w; k++) this.lanes.v.push((k * BLOCK + 1) * TILE);
      for (let k = 0; k * BLOCK < map.h; k++) this.lanes.h.push((k * BLOCK + 1) * TILE);
    }
    // the country outside the town (its own dice, so the town's look does not change)
    this.wild = { patches: [], rocks: [], trees: [] };
    if (map.city) {
      const wr = new Rng(map.w * 4099 + map.h * 131 + 7);
      const c = map.city;
      const MWp = map.w * TILE, MHp = map.h * TILE;
      const X0 = c.x0 * TILE, Y0 = c.y0 * TILE, X1 = c.x1 * TILE, Y1 = c.y1 * TILE;
      const area = map.w * map.h - (c.x1 - c.x0) * (c.y1 - c.y0); // tiles of country
      const spot = (pad: number, offTrack: number): [number, number] | null => {
        for (let tries = 0; tries < 12; tries++) {
          const x = pad + wr.next() * (MWp - 2 * pad), y = pad + wr.next() * (MHp - 2 * pad);
          if (x > X0 - pad && x < X1 + pad && y > Y0 - pad && y < Y1 + pad) continue; // in town
          if (offTrack > 0 && (this.lanes.h.some((ly) => Math.abs(ly - y) < offTrack && (x < X0 || x > X1)) || this.lanes.v.some((lx) => Math.abs(lx - x) < offTrack && (y < Y0 || y > Y1)))) continue; // on a track
          return [x, y];
        }
        return null;
      };
      for (let k = 0; k < area / 70; k++) {
        const s = spot(10, 0);
        if (s) this.wild.patches.push([s[0], s[1], 18 + wr.next() * 26, wr.next() < 0.55 ? 0 : 1]);
      }
      for (let k = 0; k < area / 230; k++) {
        const s = spot(8, TILE * 1.6);
        if (s) this.wild.rocks.push([s[0], s[1], 3 + wr.next() * 3.5]);
      }
      for (let k = 0; k < area / 75; k++) {
        const s = spot(10, TILE * 1.8);
        if (s) this.wild.trees.push([s[0], s[1], 5 + wr.next() * 5]);
      }
    }
    this.fires = [];
    this.ripples = [];
    this.seenBlasts.clear();
    this.angles.clear();
  }

  private gz(x: number, y: number) {
    const m = this.map!;
    const tx = Math.floor(x / TILE);
    const ty = Math.floor(y / TILE);
    if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return 0;
    return this.bridgeTile[ty * m.w + tx] ? BRIDGE_Z : 0;
  }

  // ── polygon helpers ──
  private poly(pts: Pt[] | { x: number; y: number }[], fill?: string | CanvasGradient, stroke?: string, lw = 1) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }
  private rect(x: number, y: number, w: number, h: number, z: number, fill?: string, stroke?: string, lw = 1) {
    const p = this.P;
    const q = [p.project(x, y, z), p.project(x + w, y, z), p.project(x + w, y + h, z), p.project(x, y + h, z)];
    this.poly(q, fill, stroke, lw);
    return q;
  }
  private box(x: number, y: number, w: number, h: number, z0: number, z1: number, top: string, side: string, rim = 'rgba(220,235,255,0.16)') {
    const p = this.P;
    const g0 = p.project(x, y, z0), g1 = p.project(x + w, y, z0), g2 = p.project(x + w, y + h, z0), g3 = p.project(x, y + h, z0);
    const r0 = p.project(x, y, z1), r1 = p.project(x + w, y, z1), r2 = p.project(x + w, y + h, z1), r3 = p.project(x, y + h, z1);
    if (p.cosY < 0) this.poly([r0, r1, g1, g0], side);
    if (p.cosY > 0) this.poly([r3, r2, g2, g3], side);
    if (p.sinY < 0) this.poly([r0, r3, g3, g0], side);
    if (p.sinY > 0) this.poly([r1, r2, g2, g1], side);
    this.poly([r0, r1, r2, r3], top, rim, 0.8);
  }
  private ellipse(pt: Pt, r: number) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.ellipse(pt.x, pt.y, r * pt.s, r * pt.s * Math.max(0.36, this.P.cosP), 0, 0, Math.PI * 2);
  }
  /** This frame's dead, as drawn: the ones shown singly, and the packed crowds shown as one mass with a number. */
  private looseNow: World['state']['zombies'] = [];
  /** Transport helicopters bringing this frame's airdrops in. */
  private transports: { x: number; y: number; dx: number; dy: number; seed: number }[] = [];
  private crowdsNow: { x: number; y: number; n: number }[] = [];

  private onScreen(pt: Pt, pad = 60) {
    return pt.x > -pad && pt.y > -pad && pt.x < this.W + pad && pt.y < this.H + pad;
  }

  // ── per frame ──
  /** Draws a frame. Returns true when something is animating on its own (rain, fire, lightning). */
  draw(world: World, cam: Camera, alpha: number, opt: DrawOptions): boolean {
    const gf = world.state.base?.facilities;
    this.gear = gf?.includes('mech') ? 2 : gf?.includes('exo') ? 1 : 0;
    if (!this.map || this.map !== world.map || this.mapPlaces !== world.map.places.length) this.buildMapLayer(world.map); // (a new building went up: redo the city layer)
    const { ctx, P, W, H } = this;
    const { state, map } = world;
    const now = opt.now;
    const dt = Math.min(100, Math.max(0, now - (this.lastNow || now)));
    this.lastNow = now;
    const phase = phaseAt(state.tick);
    const isNight = phase === 'night';
    const isDusk = phase === 'dusk';
    const weather: Weather = opt.weather === false ? 'clear' : weatherAt(state.seed, state.tick);
    const darkness = opt.dark ?? 0.9;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    P.set(cam, W, H);
    const pos = (e: { x: number; y: number; px: number; py: number }) => ({ x: e.px + (e.x - e.px) * alpha, y: e.py + (e.y - e.py) * alpha });

    this.updateEffects(world, now, dt, weather);
    this.alarmsNow = state.alarms ?? [];
    this.zombiesNow = state.zombies;

    // sky / void
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, isNight ? '#0b0d10' : isDusk ? '#2a2622' : '#3a3d40');
    bg.addColorStop(1, isNight ? '#121417' : isDusk ? '#24221f' : '#2f3134');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const MW = map.w * TILE;
    const MH = map.h * TILE;

    // 1. ground slab with a thin skirt
    const [g0, g1, g2, g3] = this.rect(0, 0, MW, MH, 0, '#5a5d60', 'rgba(0,0,0,0.3)', 1.5);
    if (cam.pitch > 0.08) {
      const b0 = P.project(0, 0, -18), b1 = P.project(MW, 0, -18), b2 = P.project(MW, MH, -18), b3 = P.project(0, MH, -18);
      if (P.cosY > 0) this.poly([g3, g2, b2, b3], '#3d3a35');
      if (P.cosY < 0) this.poly([g0, g1, b1, b0], '#3d3a35');
      if (P.sinY > 0) this.poly([g1, g2, b2, b1], '#34312d');
      if (P.sinY < 0) this.poly([g0, g3, b3, b0], '#34312d');
    }

    // 1b. real maps: open ground is paved; the OSM roads are asphalt strips on top, major ones with a centre line
    if (map.kind === 'real' && map.real) {
      this.rect(0, 0, MW, MH, 0.05, '#8d8a82');
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const pass of [0, 1]) {
        for (const r of map.real.roads) {
          ctx.beginPath();
          for (let k = 0; k + 1 < r.pts.length; k += 2) {
            const q = P.project(r.pts[k], r.pts[k + 1], 0.1);
            if (k === 0) ctx.moveTo(q.x, q.y);
            else ctx.lineTo(q.x, q.y);
          }
          const sc = P.project(r.pts[0], r.pts[1]).s;
          if (pass === 0) {
            ctx.strokeStyle = r.w >= 2 ? '#55585b' : '#7a776f';
            ctx.lineWidth = Math.max(1, r.w * TILE * sc);
            ctx.setLineDash([]);
          } else {
            if (!r.major) continue;
            ctx.strokeStyle = 'rgba(236,234,222,0.6)';
            ctx.lineWidth = Math.max(1, 1.2 * sc);
            ctx.setLineDash([10 * sc, 12 * sc]);
          }
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 1b. open country round the town (after Rafael's art, section 6): grassy scrub with patches of greener
    // growth and dry earth, the roads running on out as worn tracks with two wheel ruts, a gravel shoulder and
    // a dashed boundary line where the town ends, rocks. (Scrub trees stand up with the buildings, below.)
    if (map.city) {
      const c = map.city;
      const X0 = c.x0 * TILE, Y0 = c.y0 * TILE, X1 = c.x1 * TILE, Y1 = c.y1 * TILE;
      const dirt = isNight ? '#20251c' : '#525d40';
      this.rect(0, 0, MW, Y0, 0, dirt);
      this.rect(0, Y1, MW, MH - Y1, 0, dirt);
      this.rect(0, Y0, X0, Y1 - Y0, 0, dirt);
      this.rect(X1, Y0, MW - X1, Y1 - Y0, 0, dirt);
      const scrub = isNight ? 'rgba(42,56,36,0.55)' : 'rgba(104,118,72,0.55)';
      const dry = isNight ? 'rgba(48,42,32,0.55)' : 'rgba(116,102,74,0.48)';
      for (const [x, y, r, kind] of this.wild.patches) {
        const q = P.project(x, y, 0);
        if (!this.onScreen(q, r * q.s + 20)) continue;
        ctx.fillStyle = kind ? dry : scrub;
        this.ellipse(q, r);
        ctx.fill();
      }
      const track = isNight ? 'rgba(34,31,26,0.85)' : 'rgba(108,98,76,0.78)';
      const rut = isNight ? 'rgba(18,16,13,0.65)' : 'rgba(72,64,48,0.55)';
      const ruts: [number, number, number, number][] = [];
      for (const y of this.lanes.h) if (y >= Y0 && y <= Y1) {
        this.rect(0, y - TILE, X0, 2 * TILE, 0, track);
        this.rect(X1, y - TILE, MW - X1, 2 * TILE, 0, track);
        for (const o of [-5, 5]) ruts.push([0, y + o, X0, y + o], [X1, y + o, MW, y + o]);
      }
      for (const x of this.lanes.v) if (x >= X0 && x <= X1) {
        this.rect(x - TILE, 0, 2 * TILE, Y0, 0, track);
        this.rect(x - TILE, Y1, 2 * TILE, MH - Y1, 0, track);
        for (const o of [-5, 5]) ruts.push([x + o, 0, x + o, Y0], [x + o, Y1, x + o, MH]);
      }
      ctx.strokeStyle = rut;
      ctx.lineWidth = Math.max(1, 3 * cam.zoom);
      ctx.beginPath();
      for (const [ax, ay, bx, by] of ruts) {
        const a = P.project(ax, ay), b = P.project(bx, by);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      // where the town ends: a gravel shoulder and a dashed amber line
      const sh = isNight ? '#2f3235' : '#76746c';
      this.rect(X0 - 5, Y0 - 5, X1 - X0 + 10, 5, 0, sh);
      this.rect(X0 - 5, Y1, X1 - X0 + 10, 5, 0, sh);
      this.rect(X0 - 5, Y0, 5, Y1 - Y0, 0, sh);
      this.rect(X1, Y0, 5, Y1 - Y0, 0, sh);
      ctx.save();
      ctx.strokeStyle = 'rgba(240,180,67,0.45)';
      ctx.lineWidth = Math.max(1, 1.6 * cam.zoom);
      ctx.setLineDash([8 * cam.zoom, 10 * cam.zoom]);
      const e = [P.project(X0 - 2, Y0 - 2), P.project(X1 + 2, Y0 - 2), P.project(X1 + 2, Y1 + 2), P.project(X0 - 2, Y1 + 2)];
      ctx.beginPath();
      ctx.moveTo(e[0].x, e[0].y);
      for (const k of [1, 2, 3, 0]) ctx.lineTo(e[k].x, e[k].y);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = isNight ? '#33383d' : '#6c7278';
      for (const [x, y, r] of this.wild.rocks) {
        const q = P.project(x, y, 1.5);
        if (!this.onScreen(q)) continue;
        this.ellipse(q, r);
        ctx.fill();
      }
    }

    // 2. curbs under every block
    // concrete pavements round every block, a kerb line at the edge
    if (map.kind !== 'real') for (const b of this.blds) this.rect(b.x - 6, b.y - 6, b.w + 12, b.h + 12, 0, '#9a968d', 'rgba(60,58,54,0.5)', 1);

    // 3. parks
    for (const p of this.parks) {
      const [p0, p1, p2, p3] = this.rect(p.x, p.y, p.w, p.h, 0, '#5f7f3e', 'rgba(70,60,45,0.45)', 1.2);
      ctx.strokeStyle = 'rgba(190,176,140,0.85)';
      ctx.lineWidth = Math.max(2, 5 * cam.zoom);
      ctx.beginPath();
      ctx.moveTo((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
      ctx.lineTo((p3.x + p2.x) / 2, (p3.y + p2.y) / 2);
      ctx.moveTo((p0.x + p3.x) / 2, (p0.y + p3.y) / 2);
      ctx.lineTo((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
      ctx.stroke();
    }

    // 4. lane markings
    ctx.save();
    ctx.strokeStyle = 'rgba(236,234,222,0.55)';
    ctx.lineWidth = Math.max(1, 1.4 * cam.zoom);
    ctx.setLineDash([10 * cam.zoom, 12 * cam.zoom]);
    // (lane lines only inside the town)
    const cty = map.city;
    const lx0 = cty ? cty.x0 * TILE : 0, lx1 = cty ? cty.x1 * TILE : MW, ly0 = cty ? cty.y0 * TILE : 0, ly1 = cty ? cty.y1 * TILE : MH;
    for (const y of this.lanes.h) {
      if (y < ly0 || y > ly1) continue;
      const a = P.project(lx0, y), b = P.project(lx1, y);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (const x of this.lanes.v) {
      if (x < lx0 || x > lx1) continue;
      const a = P.project(x, ly0), b = P.project(x, ly1);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.restore();

    // 5. sunken river
    this.drawWater(isNight);

    // 5b. where the dead fell: dark stains that fade (the ground in front of a held wall fills with them)
    for (const k of world.fx.corpses) {
      const age = (state.tick - k.t) / CORPSE_TICKS;
      if (age >= 1) continue;
      const q = P.project(k.x, k.y, 0.3);
      if (!this.onScreen(q)) continue;
      ctx.fillStyle = `rgba(58,16,18,${0.55 * (1 - age)})`;
      ctx.beginPath();
      ctx.ellipse(q.x, q.y, (k.big ? 7 : 4.2) * q.s, (k.big ? 4.5 : 2.8) * q.s, ((k.x * 13 + k.y * 7) % 6) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. base land: faint cyan tint on owned ground
    const base = state.base;
    if (base) {
      ctx.fillStyle = 'rgba(56,214,245,0.06)';
      for (let y = 0; y < map.h; y++) {
        let x = 0;
        while (x < map.w) {
          if (!world.territory[y * map.w + x]) {
            x++;
            continue;
          }
          let e = x;
          while (e < map.w && world.territory[y * map.w + e]) e++;
          this.rect(x * TILE, y * TILE, (e - x) * TILE, TILE, 0.2, 'rgba(150,205,110,0.09)');
          x = e;
        }
      }
    }

    // 7. building shadows (light from the north-west)
    const shF = isNight ? 0.55 : isDusk ? 0.78 : 0.48;
    const shCol = isNight ? 'rgba(0,0,0,0.5)' : isDusk ? 'rgba(20,10,0,0.42)' : 'rgba(0,0,0,0.26)';
    for (const b of [...this.blds, ...this.extras]) {
      const d = b.height * shF;
      if (b.poly) {
        // real footprint: its outline cast along the ground
        const pts: Pt[] = [];
        for (let k = 0; k < b.poly.length; k += 2) pts.push(P.project(b.poly[k] + d * 0.6, b.poly[k + 1] + d * 0.6));
        if (pts.length > 2) this.poly(pts, shCol);
        continue;
      }
    }
    for (const b of map.kind === 'real' ? [] : this.blds) {
      const d = b.height * shF;
      this.poly(
        [P.project(b.x + b.w, b.y), P.project(b.x + b.w + d, b.y + d), P.project(b.x + b.w + d, b.y + b.h + d), P.project(b.x + d, b.y + b.h + d), P.project(b.x, b.y + b.h), P.project(b.x + b.w, b.y + b.h)],
        shCol,
      );
    }

    // 8. bridges
    this.drawBridges(isNight);

    // 9. ground markers: founding / annex outlines, dead walls, blueprints' footprints, rally point
    const dashedPlace = (i: number) => {
      const p = map.places[i];
      ctx.save();
      ctx.setLineDash([6, 5]);
      this.rect(p.x * TILE - 2, p.y * TILE - 2, p.w * TILE + 4, p.h * TILE + 4, 0.5, undefined, 'rgba(240,180,67,0.85)', 2);
      ctx.restore();
    };
    if (state.founding && !base) {
      dashedPlace(state.founding.place);
    }
    if (base?.project === 'annex' && base.annexTarget !== undefined && base.annexTarget >= 0) dashedPlace(base.annexTarget);
    for (const w of state.barricades) {
      if (w.hp > 0) continue;
      const c = tileCenter(map, w.tile);
      this.rect(c.x - 6, c.y - 6, 12, 12, 0.5, undefined, 'rgba(255,79,109,0.5)', 1);
    }
    if (state.marker) this.drawRally(state.marker.x, state.marker.y, now, cam.pitch);

    // 10. lights for the darkness mask
    const lights: Light[] = [];
    this.tagBoxes.length = 0;
    const owned = base ? base.places ?? [base.place] : [];
    const lvl = base?.level ?? 1;
    for (const i of owned) {
      const b = this.blds[i];
      // a big zone: one modest light per building, or the night turns into one yellow blob (and slows down)
      if (owned.length > 6) {
        lights.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, z: 18, r: Math.min(150, 50 + Math.max(b.w, b.h) * 0.7) });
        continue;
      }
      lights.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, z: 18, r: 150 + lvl * 30 });
      for (const [lx, ly] of [[b.x - 14, b.y - 14], [b.x + b.w + 14, b.y - 14], [b.x - 14, b.y + b.h + 14], [b.x + b.w + 14, b.y + b.h + 14]]) {
        lights.push({ x: lx, y: ly, z: 18, r: 70 + lvl * 16 });
      }
    }

    // 11. painter-sorted scene
    type Item = { d: number; f: () => void };
    const q: Item[] = [];
    const push = (x: number, y: number, f: () => void, bias = 0) => q.push({ d: P.depth(x, y) + bias, f });
    const isOwned = new Set(owned);
    const mainBase = base?.place ?? -1;
    // who's indoors where (for the roof badges): people sheltering, soldiers fighting inside
    this.indoor = new Map();
    for (const h of state.humans) {
      const i = h.kind === 'soldier' ? soldierInside(world, h) : h.inside ?? -1;
      if (i < 0) continue;
      const e = this.indoor.get(i) ?? { people: 0, soldiers: 0 };
      if (h.kind === 'soldier') e.soldiers++;
      else e.people++;
      this.indoor.set(i, e);
    }
    for (const [i, e] of this.indoor) {
      if (!e.soldiers || infestedAt(world, i) <= 0) continue;
      const d = tileCenter(map, map.places[i].door);
      lights.push({ x: d.x, y: d.y, z: 8, r: 30 + 25 * Math.abs(Math.sin(now / 70 + i)) }); // muzzle flashes in the doorway
    }
    for (const b of this.blds) push(b.x + b.w / 2, b.y + b.h / 2, () => this.drawBuilding(world, b, phase, isOwned.has(b.i), b.i === mainBase));
    for (const e of this.extras) push(e.poly[0], e.poly[1], () => this.polyBlock(e.poly, e.height, FACADES[e.seed % FACADES.length], ROOFS[e.seed % ROOFS.length], 'rgba(40,36,32,0.55)', 1, isNight, false, e.seed));
    for (const p of this.parks) for (const t of p.trees) push(t[0], t[1], () => this.drawTree(t, isNight, cam.pitch));
    for (const t of this.wild.trees) push(t[0], t[1], () => this.drawTree(t, isNight, cam.pitch));
    const wallI = Math.min(3, lvl);
    const oil = !!base?.specials?.includes('oil');
    for (const w of state.barricades) {
      if (w.hp <= 0) continue;
      const c = tileCenter(map, w.tile);
      const f = Math.min(1, w.hp / Math.max(1, wallMax(world) * (w.ramp ? 1.5 : 1)));
      const rampart = !!w.ramp;
      const burning = rampart && oil && state.tick - (w.hitAt ?? -99) < 12;
      const pile = w.pile ?? 0;
      push(c.x, c.y, () => {
        ctx.globalAlpha = 0.5 + 0.5 * f;
        // a rampart: full-width stone, half as tall again, with a parapet line
        if (rampart) {
          this.box(c.x - 8, c.y - 8, 16, 16, 0, WALL_H[wallI] * 1.6 + 4, '#b9b4a6', '#7d786c', 'rgba(30,26,22,0.7)');
          if (burning) {
            // burning oil running down the face of the wall
            // (small tongues of flame along the foot of the piece, not one big disc over it)
            for (let i = -1; i <= 1; i++) {
              const q = this.P.project(c.x + i * 5, c.y + 7, 1 + 5 * Math.abs(Math.sin(now / 70 + c.x + i)));
              ctx.fillStyle = `rgba(255,${120 + Math.floor(70 * Math.abs(Math.sin(now / 55 + c.y + i * 2)))},30,0.8)`;
              ctx.beginPath(); ctx.ellipse(q.x, q.y, 2.4 * q.s, (3.5 + 1.5 * Math.sin(now / 40 + i)) * q.s, 0, 0, Math.PI * 2); ctx.fill();
            }
          }
        }
        if (pile >= 3) {
          // the heap against it: a dark mound that grows, ringed red once it can be climbed
          const hp = this.P.project(c.x, c.y, 1);
          const r = (6 + Math.min(12, pile * 0.5)) * hp.s;
          ctx.fillStyle = 'rgba(70,22,22,0.85)';
          ctx.beginPath(); ctx.ellipse(hp.x, hp.y, r, r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
          if (pile >= PILE_CLIMB) {
            ctx.strokeStyle = `rgba(255,70,70,${0.6 + 0.4 * Math.sin(now / 150)})`;
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.ellipse(hp.x, hp.y, r + 3, r * 0.6 + 3, 0, 0, Math.PI * 2); ctx.stroke();
          }
        }
        if (!rampart) this.box(c.x - 7, c.y - 7, 14, 14, 0, WALL_H[wallI], WALL_TOP[wallI], WALL_SIDE[wallI], 'rgba(30,24,18,0.6)');
        ctx.globalAlpha = 1;
      });
    }
    for (const bp of base?.blueprints ?? []) {
      if (INDOOR.includes(bp.kind) && placeOfTile(map, bp.tile) >= 0) continue; // fitted out inside: shown on the roof
      if (bp.kind === 'block' && bp.lot) {
        // a building going up on a park: the lot marked out, the shell rising as the work gets done
        const l = bp.lot;
        const f = Math.min(1, bp.work / (bp.need ?? 1));
        push((l.x + l.w / 2) * TILE, (l.y + l.h / 2) * TILE, () => {
          ctx.save();
          ctx.setLineDash([4, 3]);
          this.rect(l.x * TILE, l.y * TILE, l.w * TILE, l.h * TILE, 0.5, 'rgba(240,180,67,0.10)', 'rgba(240,180,67,0.9)', 1.5);
          ctx.restore();
          if (f > 0) this.box(l.x * TILE + 3, l.y * TILE + 3, l.w * TILE - 6, l.h * TILE - 6, 0, Math.max(2, (10 + (bp.floors ?? 2) * 12) * f), 'rgba(205,196,178,0.7)', 'rgba(150,142,128,0.6)', 'rgba(240,180,67,0.9)');
        });
        continue;
      }
      const c = tileCenter(map, bp.tile);
      push(c.x, c.y, () => this.drawBlueprint(c.x, c.y, bp.kind, bp.work / (bp.need ?? BUILD_WORK[bp.kind]), !!bp.queued, wallI));
    }
    // workplaces inside buildings: one lit cell per room on the roof (red: storey not cleared yet)
    const clearTags: { x: number; y: number; z: number; text: string }[] = [];
    // (looked up once a frame: asking every person about every room, every frame, was the dearest thing on a big zone's screen)
    const siteAt = new Map<number, NonNullable<NonNullable<typeof base>['sites']>[number]>();
    for (const st of base?.sites ?? []) siteAt.set(st.tile, st);
    const planAt = new Map<number, NonNullable<NonNullable<typeof base>['blueprints']>[number]>();
    for (const bp of base?.blueprints ?? []) planAt.set(bp.tile, bp);
    const busyAt = new Set<number>();
    for (const h of state.humans) if (h.kind === 'civilian' && h.site !== undefined && h.site >= 0 && h.inside !== undefined) busyAt.add(h.site);
    for (const i of owned) {
      const b = this.blds[i];
      const rooms = Math.min(12, placeRooms(map.places[i])); // the roof shows the first dozen at most
      const cells: Room[] = [];
      for (let k = 0; k < rooms; k++) {
        const t = roomTile(map, i, k);
        const st = siteAt.get(t);
        const bp = planAt.get(t);
        if (st) {
          cells.push({ kind: st.kind, mode: st.mode, busy: busyAt.has(t) });
        } else if (base?.armory === t) cells.push({ kind: 'armory', mode: 'on', busy: false, done: (['armor', 'mags', 'ap'] as const).filter((x) => base.facilities?.includes(x)).length });
        else if (bp) cells.push({ kind: bp.kind as SiteKind | 'armory', mode: 'auto', busy: false, plan: bp.work / BUILD_WORK[bp.kind], queued: !!bp.queued });
        else if (!roomOpen(world, i, k)) cells.push({ kind: 'locked', mode: 'on', busy: false, fighting: base?.clearing?.place === i && floorOfRoom(world, i, k) === base.clearing.floor });
        else cells.push(null);
      }
      const cl = base?.clearing;
      if (cl && cl.place === i && clearersAt(world, i).length) {
        clearTags.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, z: b.height + 14, text: `🧟 清緊第 ${cl.floor + 1} 層　仲有 ${cl.left} 隻` });
        lights.push({ x: b.x + b.w / 2, y: b.y + b.h - 4, z: 10, r: 40 + 10 * Math.sin(now / 90) });
      }
      push(b.x + b.w / 2, b.y + b.h / 2, () => this.drawRooms(b, cells, phase, now), 1);
      if (cells.some((c) => c?.busy)) lights.push({ x: b.x + b.w / 2, y: b.y + 10, z: b.height, r: 60 });
    }
    // older saves that still have a workplace standing on the street
    for (const st of base?.sites ?? []) {
      if (placeOfTile(map, st.tile) >= 0) continue;
      const c = tileCenter(map, st.tile);
      const busy = state.humans.some((h) => h.kind === 'civilian' && h.site === st.tile && Math.abs(h.x - c.x) + Math.abs(h.y - c.y) < 2.5 * TILE);
      push(c.x, c.y, () => this.drawSite(c.x, c.y, st.kind, st.mode, busy, phase));
    }
    const tst = turretStats(world);
    for (const tu of base?.turrets ?? []) {
      const c = tileCenter(map, tu.tile);
      push(c.x, c.y, () => {
        this.drawTurret(c.x, c.y, tu.hp / tst.hp, tu.tile, now, tu.mag ?? 1, tst.mk);
        if (tu.mod) this.modMark(c.x, c.y, 16, tu.mod === 'fire' ? '#ff8c38' : '#38d6f5');
      }, 3);
    }
    // sniper nests sit on a building's roof; regular towers on the street
    const towers = (base?.towers ?? []).filter((t) => !t.nest);
    for (const t of base?.towers ?? []) {
      if (!t.nest) continue;
      const r = this.nestPos(t.tile);
      if (!r) continue;
      push(r.cx, r.cy, () => this.drawNest(r.x, r.y, r.z, t.guard >= 0, world.state.base?.facilities?.includes('nest2') ?? false), 2);
      if (t.guard >= 0) lights.push({ x: r.x, y: r.y, z: r.z, r: 55 });
    }
    towers.forEach((t) => {
      const c = tileCenter(map, t.tile);
      push(c.x, c.y, () => {
        this.drawTower(c.x, c.y);
        if (t.mod) this.modMark(c.x, c.y, TOWER_Z + 12, t.mod === 'decoy' ? '#ff4f6d' : '#6fe38a', t.mod === 'decoy' ? now : 0);
      }, 4);
      if (t.guard >= 0) lights.push({ x: c.x, y: c.y, z: TOWER_Z, r: base?.specials?.includes('searchlight') ? 120 : 65 }); // searchlight battery: a far bigger pool of light
    });
    const tnst = tentStats(world);
    for (const tn of base?.tents ?? []) {
      const c = tileCenter(map, tn.tile);
      push(c.x, c.y, () => (tn.ammo ? this.drawDepot(c.x, c.y, tn.hp / tnst.hp, now) : this.drawTent(c.x, c.y, tn.hp / tnst.hp, tnst.radius, tnst.up, now)), 3);
      if (tn.hp > 0) lights.push({ x: c.x, y: c.y, z: 8, r: 70 });
    }
    if (base?.armory !== undefined && placeOfTile(map, base.armory) < 0) {
      const c = tileCenter(map, base.armory);
      const f = base.facilities ?? [];
      push(c.x, c.y, () => this.drawArmory(c.x, c.y, (['armor', 'mags', 'ap'] as const).filter((k) => f.includes(k)).length), 3);
    }
    for (const cr of state.crates) {
      push(cr.x, cr.y, () => this.drawCrate(cr.x, cr.y, 0, cr.need));
      lights.push({ x: cr.x, y: cr.y, z: 6, r: 32 });
    }
    this.transports = [];
    for (const d of state.drops) {
      const left = Math.max(0, d.at - state.tick + (1 - alpha));
      // the transport passes over the drop point at the moment the load leaves it (at the aircraft's height)
      const rel = left - HELI_Z / 8; // ticks until release (negative: already released)
      if (rel > -50 && rel < 50) {
        const h = ((d.x * 7 + d.y * 13) | 0) % 628 / 100; // a heading of its own for each drop
        const dx = Math.cos(h), dy = Math.sin(h);
        const tx = d.x - dx * rel * 7, ty = d.y - dy * rel * 7;
        this.transports.push({ x: tx, y: ty, dx, dy, seed: d.at % 97 });
        if (isNight) lights.push({ x: tx, y: ty, z: 0, r: 46 });
      }
      if (left * 8 > HELI_Z) continue; // still aboard
      const z = left * 8;
      push(d.x, d.y, () => (d.what === 'soldier' ? this.drawParaSoldier(d.x, d.y, z) : this.drawCrate(d.x, d.y, z, typeof d.what === 'string' && d.what !== 'base' ? d.what : 'food')));
    }
    for (const f of this.fires) push(f.x, f.y, () => this.drawFire(f, now));
    // the doctrine's ring round the HQ (on the ground, under everything standing)
    if (state.doctrine && base) {
      const c = tileCenter(map, base.door);
      push(c.x, c.y - 10 * TILE, () => this.drawAura(world, now, alpha), -5);
    }
    // the gas shell's clouds (bio doctrine)
    for (const g of state.gas ?? []) {
      const pt = P.project(g.x, g.y, 2);
      if (!this.onScreen(pt, 200)) continue;
      push(g.x, g.y, () => {
        ctx.fillStyle = `rgba(110,255,90,${0.10 + 0.04 * Math.sin(now / 300)})`;
        this.ellipse(pt, 5 * TILE);
        ctx.fill();
      }, 2);
    }
    // mines laid outside the wall: a small dark disc with a red light
    for (const m of state.mines ?? []) {
      const pt = P.project(m.x, m.y, 1);
      if (!this.onScreen(pt)) continue;
      push(m.x, m.y, () => {
        ctx.fillStyle = 'rgba(20,22,20,0.9)';
        this.ellipse(pt, 3.2);
        ctx.fill();
        ctx.fillStyle = (now + m.x * 13) % 1200 < 300 ? '#ff4f4f' : '#7a2a2a';
        ctx.beginPath(); ctx.arc(pt.x, pt.y, 1.3 * pt.s, 0, Math.PI * 2); ctx.fill();
      }, -1);
    }

    const gScale = isNight ? 1.1 : isDusk ? 0.92 : 0.72;
    const leaders = new Set(state.squads.filter((sq) => sq.members.length > 1).map((sq) => sq.leader));
    let selected: Human | null = null;
    const soldierPos: { h: Human; x: number; y: number; z: number; ang: number }[] = [];
    const towerOn = new Map<number, NonNullable<NonNullable<typeof base>['towers']>[number]>();
    for (const t of base?.towers ?? []) towerOn.set(t.tile, t);
    const tilesW = map.w;
    for (const h of state.humans) {
      if (h.id === opt.selected) selected = h;
      if (h.kind === 'civilian') {
        if (h.inside !== undefined && h.id !== opt.selected) continue; // sheltering / working indoors
        const p = pos(h);
        if (!this.onScreen(P.project(p.x, p.y, 5))) continue;
        push(p.x, p.y, () => this.drawCivilian(p.x, p.y, h));
        continue;
      }
      const p = pos(h);
      if (h.id !== opt.selected && soldierInside(world, h) >= 0) continue; // inside a building: clearing / searching
      const tw = towerOn.size ? towerOn.get(Math.floor(h.y / TILE) * tilesW + Math.floor(h.x / TILE)) : undefined;
      const nest = tw?.nest ? this.nestPos(tw.tile) : null;
      const z = nest ? nest.z : tw ? TOWER_Z : 0;
      const sx = nest ? nest.x : p.x;
      const sy = nest ? nest.y : p.y;
      // (where he points his torch only matters for the ones in view)
      // (and only those light the scene: four hundred torches were each cut out of the dark, on screen or not)
      const seen = this.onScreen(P.project(sx, sy, z), 220);
      const ang = seen ? this.aimOf(world, h, now) : (this.angles.get(h.id) ?? 0);
      if (seen) soldierPos.push({ h, x: sx, y: sy, z, ang });
      if (nest) push(nest.cx, nest.cy, () => this.drawSoldier(sx, sy, z, h, leaders.has(h.id), gScale, cam.pitch), 3);
      else push(p.x, p.y, () => this.drawSoldier(p.x, p.y, z, h, leaders.has(h.id), gScale, cam.pitch), z ? 5 : 0);
    }
    // The dead: one figure each while they are few, but a packed crowd is drawn as a single mass with its number
    // on it (six or more within the same two tiles). Hundreds of separate figures, each lit one by one at night,
    // was most of what a horde cost to draw; the siege giants always stand out on their own.
    const crowds: { x: number; y: number; n: number }[] = [];
    const loose: typeof state.zombies = [];
    {
      const cell = 2 * TILE;
      const pack = new Map<number, { x: number; y: number; n: number; zs: typeof state.zombies }>();
      for (const z of state.zombies) {
        if (z.kind === 'titan') {
          loose.push(z);
          continue;
        }
        const k = Math.floor(z.x / cell) * 4096 + Math.floor(z.y / cell);
        let c = pack.get(k);
        if (!c) pack.set(k, (c = { x: 0, y: 0, n: 0, zs: [] }));
        const p = pos(z);
        (c.x += p.x), (c.y += p.y), c.n++, c.zs.push(z);
      }
      for (const c of pack.values()) {
        if (c.n >= CROWD_MIN) crowds.push({ x: c.x / c.n, y: c.y / c.n, n: c.n });
        else for (const z of c.zs) loose.push(z);
      }
    }
    this.looseNow = loose;
    this.crowdsNow = crowds;
    for (const z of loose) {
      const p = pos(z);
      if (!this.onScreen(P.project(p.x, p.y, 5))) continue;
      const acid = (z.acidUntil ?? 0) > state.tick;
      push(p.x, p.y, () => this.drawZombie(p.x, p.y, z.kind, z.id, gScale, now, acid));
    }
    for (const c of crowds) push(c.x, c.y, () => this.drawCrowd(c.x, c.y, c.n, gScale));
    q.sort((a, b) => a.d - b.d);
    for (const it of q) it.f();
    for (const t of clearTags) this.tag(t.x, t.y, t.z, t.text, '#ff6b6b', -1, true);
    if (state.founding && !base) {
      const b = this.blds[state.founding.place];
      this.tag(b.x + b.w / 2, b.y + b.h / 2, b.height + 10, `建設中 ${Math.round((state.founding.progress / FOUND_WORK) * 100)}%`, '#f0b443');
    }

    // rain splashes on the ground
    // (cheap: a handful of ripples spawned in updateEffects)

    // 12. darkness mask
    const shots = world.fx.shots;
    const shotAge = (t: number) => Math.min(1, (state.tick - t + alpha) / 3);
    // only lights on screen matter, and at most 48 of them (the biggest)
    {
      const vis = lights.filter((l) => this.onScreen(P.project(l.x, l.y, l.z), l.r));
      if (vis.length > 48) vis.sort((a, b) => b.r - a.r).length = 48;
      lights.length = 0;
      lights.push(...vis);
    }
    if (isNight || isDusk) this.drawDarkness(isNight, darkness, lights, soldierPos, towers.filter((t) => t.guard >= 0).map((t) => tileCenter(map, t.tile)), shots, shotAge, now, state.marker);
    // what people are calling out: a small speech bubble over the head, fading as it ages (drawn over the dark, so it reads at night)
    for (const sy of world.fx.says) {
      const h = state.humans.find((x) => x.id === sy.id);
      if (!h || (h.inside !== undefined && h.inside >= 0)) continue;
      const p = pos(h);
      this.bubble(p.x, p.y, 20, sy.text, (state.tick - sy.t + alpha) / SAY_TICKS);
    }

    // mortar shells: a bright dot arcing from the tower to where it lands, with a short trail
    for (const sh of world.fx.shells) {
      const k = Math.min(1, Math.max(0, (state.tick - sh.t + alpha) / 8));
      const at = (q: number) => P.project(sh.x1 + (sh.x2 - sh.x1) * q, sh.y1 + (sh.y2 - sh.y1) * q, TOWER_Z + Math.sin(Math.PI * q) * 70 - TOWER_Z * q);
      const a = at(Math.max(0, k - 0.18)), b = at(k);
      ctx.strokeStyle = 'rgba(255,200,120,0.85)';
      ctx.lineWidth = Math.max(1.5, 2.2 * b.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.fillStyle = '#fff2c4';
      ctx.beginPath(); ctx.arc(b.x, b.y, Math.max(1.5, 2.6 * b.s), 0, Math.PI * 2); ctx.fill();
    }

    // transport helicopters: each airdrop is flown in — the aircraft passes over the drop point as the load leaves it
    for (const f of this.transports) {
      const sh = P.project(f.x, f.y, 0);
      const q = P.project(f.x, f.y, HELI_Z);
      if (!this.onScreen(q, 120) && !this.onScreen(sh, 80)) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      this.ellipse(sh, 12);
      ctx.fill();
      if (isNight) {
        // its searchlight on the ground below
        const grad = ctx.createLinearGradient(q.x, q.y, sh.x, sh.y);
        grad.addColorStop(0, 'rgba(255,240,190,0.32)');
        grad.addColorStop(1, 'rgba(255,240,190,0.04)');
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(sh.x - 22 * sh.s, sh.y + 7 * sh.s); ctx.lineTo(sh.x + 22 * sh.s, sh.y + 7 * sh.s); ctx.closePath(); ctx.fill();
      }
      const ahead = P.project(f.x + f.dx * 20, f.y + f.dy * 20, HELI_Z);
      this.drawHeli(q, Math.atan2(ahead.y - q.y, ahead.x - q.x), q.s * 1.5, isNight, now, f.seed, true);
    }

    // gunships: a shadow on the ground, the aircraft high above it (over everything), rotor turning
    for (const [gi, g] of (base?.air ?? []).entries()) {
      const gx = g.px + (g.x - g.px) * alpha, gy = g.py + (g.y - g.py) * alpha;
      const sh = P.project(gx, gy, 0);
      const q = P.project(gx, gy, HELI_Z);
      if (!this.onScreen(q, 120) && !this.onScreen(sh, 80)) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      this.ellipse(sh, 11);
      ctx.fill();
      const k = q.s * 1.35;
      // heading as it looks on screen
      const ahead = P.project(gx + Math.cos(g.a) * 20, gy + Math.sin(g.a) * 20, HELI_Z);
      const ang = Math.atan2(ahead.y - q.y, ahead.x - q.x);
      this.drawHeli(q, ang, k, isNight, now, gi * 1.7);
    }

    // 13. emissive pass
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // incendiary hits: a patch of flame for a moment
    for (const bn of world.fx.burns) {
      const age = state.tick - bn.t + alpha;
      if (age > 6) continue;
      const q = P.project(bn.x, bn.y, 2);
      if (!this.onScreen(q)) continue;
      ctx.fillStyle = `rgba(255,140,56,${0.4 * (1 - age / 6)})`;
      this.ellipse(q, 1.5 * TILE);
      ctx.fill();
    }
    // the tech skill: a beam out of the HQ's roof sweeping its arc, white-hot core in a cyan glow, a burning line where
    // it touches the ground
    const sw = state.sweep;
    if (sw) {
      const p = Math.min(1, (state.tick - sw.t + alpha) / SWEEP_TICKS);
      const ang = sw.a0 + (sw.a1 - sw.a0) * p;
      const src = P.project(sw.x, sw.y, 40); // (from the middle of the base)
      const RR = sw.r ?? SWEEP_REACH;
      const ex = sw.x + Math.cos(ang) * RR, ey = sw.y + Math.sin(ang) * RR;
      const far = P.project(ex, ey, 2);
      const comp: GlobalCompositeOperation = ctx.globalCompositeOperation;
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineCap = 'round';
      // the scorched trail already swept
      ctx.strokeStyle = 'rgba(56,214,245,0.18)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      for (let k = 0; k <= 48; k++) {
        const a = sw.a0 + (ang - sw.a0) * (k / 48);
        const q = P.project(sw.x + Math.cos(a) * RR, sw.y + Math.sin(a) * RR, 1);
        k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
      }
      ctx.stroke();
      for (const [w, c] of [[16, 'rgba(56,214,245,0.25)'], [8, 'rgba(120,235,255,0.7)'], [3, 'rgba(255,255,255,0.95)']] as [number, string][]) {
        ctx.strokeStyle = c;
        ctx.lineWidth = w * Math.min(1.4, far.s + 0.4);
        ctx.beginPath(); ctx.moveTo(src.x, src.y); ctx.lineTo(far.x, far.y); ctx.stroke();
      }
      ctx.globalAlpha = 0.9;
      const sz = 46 * far.s;
      ctx.drawImage(SPR.amber, far.x - sz / 2, far.y - sz / 2, sz, sz);
      ctx.globalAlpha = 1;
      ctx.lineCap = 'butt';
      ctx.globalCompositeOperation = comp;
    }
    // lightning (magic doctrine): a jagged bolt out of the sky, violet with a white core
    for (const bo of world.fx.bolts ?? []) {
      const age = state.tick - bo.t + alpha;
      if (age > 4) continue;
      const hit = P.project(bo.x, bo.y, 4);
      if (!this.onScreen(hit, 120)) continue;
      const top = P.project(bo.x - 10, bo.y - 20, 160), mid = P.project(bo.x + 8, bo.y, 70);
      const a = 1 - age / 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(192,96,255,${a})`; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(mid.x, mid.y); ctx.lineTo(hit.x, hit.y); ctx.stroke();
      ctx.strokeStyle = `rgba(245,252,255,${a})`; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.lineCap = 'butt';
    }
    // gunship bursts: tracer from the aircraft to the ground
    for (const st of world.fx.strafes) {
      const age = state.tick - st.t + alpha;
      if (age > 2.5) continue;
      const a = P.project(st.x1, st.y1, 120), b2 = P.project(st.x2, st.y2, 4);
      ctx.strokeStyle = `rgba(255,214,120,${0.8 * (1 - age / 2.5)})`;
      ctx.lineWidth = Math.max(1, 1.4 * b2.s);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b2.x, b2.y); ctx.stroke();
    }
    // tesla coils: arcs jump from each tower to the dead it is slowing (up to three at a time, flickering)
    if (base?.specials?.includes('tesla') && state.zombies.length) {
      const reach = 3 * TILE;
      const flick = Math.floor(now / 70);
      for (const t of towers) {
        const c = tileCenter(map, t.tile);
        const top = P.project(c.x, c.y, TOWER_Z);
        let n = 0;
        for (const z of state.zombies) {
          if (z.hp <= 0 || Math.abs(z.x - c.x) > reach || Math.abs(z.y - c.y) > reach) continue;
          if ((z.id + flick) % 3 === 0) continue; // not every one, every frame
          const zp = P.project(z.x, z.y, 8);
          ctx.strokeStyle = 'rgba(150,215,255,0.8)';
          ctx.lineWidth = Math.max(1, 1.4 * top.s);
          ctx.beginPath();
          ctx.moveTo(top.x, top.y);
          for (let k = 1; k < 4; k++) {
            const q = k / 4;
            const j = (((z.id * 31 + flick * 17 + k * 7) % 11) - 5) * 1.6 * top.s;
            ctx.lineTo(top.x + (zp.x - top.x) * q + j, top.y + (zp.y - top.y) * q - j);
          }
          ctx.lineTo(zp.x, zp.y);
          ctx.stroke();
          if (++n >= 3) break;
        }
        if (n) {
          ctx.fillStyle = 'rgba(190,230,255,0.9)';
          ctx.beginPath(); ctx.arc(top.x, top.y, Math.max(2, 3.2 * top.s), 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    const coneBoost = isNight ? 0.4 : isDusk ? 0.22 : 0; // torches and searchlights only show after dark
    // (a crowd of soldiers in view: one torch beam in every few is drawn, or the beams alone are thousands of shapes)
    const thin = Math.max(1, Math.ceil(soldierPos.length / 80));
    for (let si = 0; si < soldierPos.length; si++) {
      const s = soldierPos[si];
      if (s.z > 0 || !coneBoost || si % thin) continue;
      const sn = s.h.cls === 'sniper';
      this.cone(s.x, s.y, this.gz(s.x, s.y) + 6, s.ang, sn ? 275 : 195, sn ? 0.18 : 0.36, 0.22 * coneBoost, '225,244,255');
    }
    for (const t of towers) {
      if (t.guard < 0 || !coneBoost) continue;
      const c = tileCenter(map, t.tile);
      // searchlight battery: a longer, harder beam
      const sl = !!base?.specials?.includes('searchlight');
      this.cone(c.x, c.y, TOWER_Z, this.towerAngle(t.tile, now), sl ? 470 : 355, sl ? 0.19 : 0.23, (sl ? 0.34 : 0.28) * coneBoost, sl ? '235,246,255' : '200,238,255', true);
    }
    if (isNight || isDusk) {
      ctx.globalAlpha = (isNight ? 0.22 : 0.12) * Math.min(1, 8 / Math.max(1, lights.length));
      for (const l of lights) {
        if (l.r < 100) continue;
        const lp = P.project(l.x, l.y, l.z);
        const sz = l.r * 1.1 * lp.s;
        ctx.drawImage(SPR.amber, lp.x - sz / 2, lp.y - sz / 2, sz, sz);
      }
      for (const l of lights) {
        if (l.r < 60 || l.r >= 100) continue;
        const lp = P.project(l.x, l.y, l.z);
        const sz = l.r * 0.8 * lp.s;
        ctx.drawImage(SPR.amber, lp.x - sz / 2, lp.y - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;
      // zombies only glow where light reaches them
      for (const c of this.crowdsNow) {
        const pt = P.project(c.x, c.y, 5);
        if (!this.onScreen(pt)) continue;
        const lit = isNight ? this.illum(c.x, c.y, lights, soldierPos, towers, map, shots, shotAge, now) : Math.max(0.45, this.illum(c.x, c.y, lights, soldierPos, towers, map, shots, shotAge, now));
        if (lit <= 0.04) continue;
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(1, lit * 1.2);
        this.drawCrowd(c.x, c.y, c.n, gScale);
        ctx.globalCompositeOperation = 'lighter';
      }
      for (const z of this.looseNow) {
        const p = pos(z);
        const pt = P.project(p.x, p.y, this.gz(p.x, p.y) + 5);
        if (!this.onScreen(pt)) continue;
        const lit = isNight ? this.illum(p.x, p.y, lights, soldierPos, towers, map, shots, shotAge, now) : Math.max(0.45, this.illum(p.x, p.y, lights, soldierPos, towers, map, shots, shotAge, now));
        if (lit <= 0.04) continue;
        // seen in the light: draw the figure again over the dark (normal paint, no glow)
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = Math.min(1, lit * 1.2);
        this.drawZombie(p.x, p.y, z.kind, z.id, gScale, now, (z.acidUntil ?? 0) > state.tick);
        ctx.globalCompositeOperation = 'lighter';
      }
      ctx.globalAlpha = 1;
    }
    for (const f of this.fires) {
      const fl = this.flick(f, now);
      const pt = P.project(f.x, f.y, this.gz(f.x, f.y) + 10);
      const sz = f.r * 5.2 * fl * pt.s;
      ctx.globalAlpha = 0.78 * fl;
      ctx.drawImage(SPR.fire, pt.x - sz / 2, pt.y - sz / 2, sz, sz);
    }
    ctx.globalAlpha = 1;
    // lightning bolt
    if (this.lightning > 0.02 && this.bolt) {
      const li = this.lightning;
      const path = (pts: { x: number; y: number; z: number }[]) => {
        ctx.beginPath();
        pts.forEach((p, i) => {
          const pr = P.project(p.x, p.y, p.z);
          if (i) ctx.lineTo(pr.x, pr.y);
          else ctx.moveTo(pr.x, pr.y);
        });
      };
      path(this.bolt.segs);
      ctx.strokeStyle = `rgba(115,200,255,${li * 0.85})`;
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = `rgba(245,252,255,${li})`;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      path(this.bolt.fork);
      ctx.strokeStyle = `rgba(175,228,255,${li * 0.78})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      const imp = P.project(this.bolt.x, this.bolt.y, 6);
      const bsz = 190 * li * imp.s;
      ctx.globalAlpha = li * 0.9;
      ctx.drawImage(SPR.cyan, imp.x - bsz / 2, imp.y - bsz / 2, bsz, bsz);
      ctx.globalAlpha = 1;
    }
    // tracers + muzzle flashes
    for (const sh of shots) {
      const a = 1 - shotAge(sh.t);
      if (a <= 0) continue;
      const p1 = P.project(sh.x1, sh.y1, this.gz(sh.x1, sh.y1) + 8);
      const p2 = P.project(sh.x2, sh.y2, this.gz(sh.x2, sh.y2) + 5);
      if (sh.beam === 'flame') {
        // a flamethrower: a jet of fire from the nozzle — a hot core and puffs of flame growing and reddening along it,
        // flickering, with a burst where it lands
        const dx = p2.x - p1.x, dy = p2.y - p1.y;
        const fl = (k: number) => 0.85 + 0.3 * Math.sin(now / 35 + sh.x1 * 0.7 + k * 1.9);
        // (painted over the scene, not added to it: added light washes the jet out to white at night)
        const comp: GlobalCompositeOperation = ctx.globalCompositeOperation;
        ctx.globalCompositeOperation = 'source-over';
        ctx.lineCap = 'round';
        ctx.strokeStyle = `rgba(255,170,50,${a * 0.9})`;
        ctx.lineWidth = 3.5 * Math.min(1.5, p1.s);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
        ctx.lineCap = 'butt';
        const n = 9;
        for (let k = 1; k <= n; k++) {
          const f = k / n;
          // (as wide on screen as the cone it burns: the jet's half-width grows with the distance it has gone)
          const r = Math.min(16 * Math.min(1.3, p2.s), Math.max(3, Math.hypot(dx, dy) * f * 0.14)) * fl(k);
          ctx.fillStyle = f < 0.3 ? `rgba(255,205,80,${a * 0.8})` : f < 0.7 ? `rgba(255,118,26,${a * 0.6})` : `rgba(214,50,26,${a * 0.45})`;
          ctx.beginPath(); ctx.arc(p1.x + dx * f, p1.y + dy * f - 2 * f * p2.s, r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = a;
        const sz = 34 * Math.min(1.5, p2.s);
        ctx.globalCompositeOperation = comp;
        ctx.drawImage(SPR.amber, p2.x - sz / 2, p2.y - sz / 2, sz, sz);
        ctx.globalAlpha = 1;
        continue;
      }
      ctx.strokeStyle = sh.beam === 'pierce' ? `rgba(56,214,245,${a})` : sh.beam === 'chainshot' ? `rgba(200,120,255,${a})` : sh.beam === 'acid' ? `rgba(110,255,90,${a * 0.95})` : sh.beam === 'silent' ? `rgba(165,180,252,${a * 0.6})` : sh.beam === 'burst' ? `rgba(255,170,60,${a})` : sh.beam === 'laser' ? `rgba(255,70,70,${a * 0.98})` : sh.beam === 'arc' ? `rgba(150,200,255,${a * 0.98})` : sh.sniper ? `rgba(120,240,255,${a * 0.98})` : sh.turret ? `rgba(255,150,70,${a * 0.95})` : `rgba(255,242,196,${a * 0.95})`;
      ctx.lineWidth = (sh.beam === 'pierce' || sh.beam === 'laser' || sh.sniper ? 2.5 : sh.beam === 'silent' ? 0.9 : sh.beam === 'acid' ? 2 : 1.6) * Math.min(1.5, p1.s);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      if (sh.beam !== 'silent') {
        // (silenced rifles show no muzzle flash)
        ctx.globalAlpha = a;
        const sz = 22 * p1.s;
        ctx.drawImage(SPR.amber, p1.x - sz / 2, p1.y - sz / 2, sz, sz);
        ctx.globalAlpha = 1;
      }
    }
    // ground ripples (blasts, landings)
    for (const r of this.ripples) {
      const t = (now - r.born) / r.life;
      if (t >= 1) continue;
      const pt = P.project(r.x, r.y, this.gz(r.x, r.y) + 1);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = (1 - t) * 0.9;
      ctx.lineWidth = 2.2 * (1 - t * 0.45);
      this.ellipse(pt, 6 + r.maxR * (1 - (1 - t) ** 2));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // soldiers stay readable above the darkness
    if (isNight || isDusk) {
      for (const s of soldierPos) {
        const head = P.project(s.x, s.y, this.gz(s.x, s.y) + s.z + 8);
        ctx.fillStyle = (SKINS[this.skin] ?? SKINS.default).core[s.h.cls ?? 'rifle'];
        ctx.beginPath();
        ctx.arc(head.x, head.y, 3.2 * head.s, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#fff1c2';
      for (const l of lights) {
        if (l.r >= 100 || l.r < 60) continue;
        const lp = P.project(l.x, l.y, l.z);
        ctx.beginPath();
        ctx.arc(lp.x, lp.y, 2.4 * lp.s, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // tower alarms: red line from the lookout, pulsing ring and a warning mark where they are
    for (const a of this.alarmsNow) {
      const age = (state.tick - a.t) / 40;
      const fade = Math.max(0.25, 1 - age);
      const g = P.project(a.x, a.y, this.gz(a.x, a.y) + 1);
      ctx.save();
      if (a.tower >= 0) {
        const tw = tileCenter(map, a.tower);
        const from = P.project(tw.x, tw.y, TOWER_Z);
        ctx.strokeStyle = `rgba(255,79,109,${0.55 * fade})`;
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(g.x, g.y); ctx.stroke();
        ctx.setLineDash([]);
      }
      const p = (now / 900) % 1;
      ctx.strokeStyle = `rgba(255,79,109,${(1 - p) * 0.9 * fade})`;
      ctx.lineWidth = 2;
      this.ellipse(g, 2.5 * TILE + p * 2 * TILE);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255,79,109,${0.85 * fade})`;
      this.ellipse(g, 2.5 * TILE);
      ctx.stroke();
      const top = P.project(a.x, a.y, 22);
      const r = 8 * Math.max(0.8, top.s);
      ctx.fillStyle = a.inside ? `rgba(255,79,109,${0.95 * fade})` : `rgba(245,184,65,${0.95 * fade})`;
      ctx.beginPath();
      ctx.moveTo(top.x, top.y - r);
      ctx.lineTo(top.x + r * 0.95, top.y + r * 0.7);
      ctx.lineTo(top.x - r * 0.95, top.y + r * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#14080b';
      ctx.font = `800 ${Math.round(r * 1.1)}px system-ui,sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', top.x, top.y + r * 0.12);
      ctx.fillStyle = '#ffe1e6';
      ctx.font = `700 ${Math.max(10, Math.round(10 * top.s))}px system-ui,sans-serif`;
      if (a.n) ctx.fillText(`${a.n}`, top.x + r * 1.6, top.y);
      ctx.restore();
    }

    // selection
    if (selected) this.drawSelection(world, selected, pos(selected), opt.debug, cam.zoom);

    // 14. rain + lightning sheen (screen space)
    if (weather !== 'clear') {
      const n = weather === 'storm' ? 185 : 80;
      const dx = weather === 'storm' ? -5.5 : -2.4;
      const boost = 1 + this.lightning * 1.4;
      ctx.lineWidth = weather === 'storm' ? 1.15 : 0.9;
      for (let i = 0; i < n && i < this.rain.length; i++) {
        const d = this.rain[i];
        ctx.strokeStyle = `rgba(182,222,250,${Math.min(0.65, d.a * (isNight ? 0.85 : 0.65) * boost)})`;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + dx, d.y + d.len);
        ctx.stroke();
      }
    }
    if (this.lightning > 0.03) {
      ctx.fillStyle = `rgba(180,220,255,${this.lightning * 0.14})`;
      ctx.fillRect(0, 0, W, H);
    }

    // vignette
    const vig = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.34, W / 2, H / 2, Math.max(W, H) * 0.74);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, isNight ? 'rgba(3,6,11,0.52)' : 'rgba(3,6,11,0.2)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);

    return this.alarmsNow.length > 0 || weather !== 'clear' || this.fires.length > 0 || this.lightning > 0 || this.ripples.length > 0 || state.marker !== null;
  }

  // ── effects bookkeeping ──
  private updateEffects(world: World, now: number, dt: number, weather: Weather) {
    const { state } = world;
    for (const b of world.fx.blasts) {
      const key = b.t * 100003 + Math.round(b.x) * 7 + Math.round(b.y);
      if (this.seenBlasts.has(key)) continue;
      this.seenBlasts.add(key);
      this.ripples.push({ x: b.x, y: b.y, born: now, life: 700, maxR: 46, color: 'rgba(255,90,110,1)' });
      this.fires.push({ x: b.x, y: b.y, r: 18 + Math.random() * 8, born: now, life: 6000 + Math.random() * 4000, seed: Math.random() * 10 });
    }
    if (this.seenBlasts.size > 200) this.seenBlasts.clear();
    for (const d of state.drops) {
      if (d.at - state.tick <= 0) this.ripples.push({ x: d.x, y: d.y, born: now, life: 600, maxR: 30, color: 'rgba(245,184,65,1)' });
    }
    this.fires = this.fires.filter((f) => now - f.born < f.life);
    this.ripples = this.ripples.filter((r) => now - r.born < r.life);

    // rain drops live in screen space
    const want = weather === 'clear' ? 0 : 185;
    while (this.rain.length < want) this.rain.push(this.newDrop(true));
    if (want === 0) this.rain.length = 0;
    const fall = weather === 'storm' ? 1.5 : 1;
    for (const d of this.rain) {
      d.y += d.spd * fall * dt;
      d.x += (weather === 'storm' ? -0.3 : -0.12) * dt;
      if (d.y > this.H || d.x < -10) Object.assign(d, this.newDrop(false));
    }

    // lightning in storms
    this.lightning = Math.max(0, this.lightning - dt / 620);
    if (weather === 'storm') {
      this.nextBolt -= dt;
      if (this.nextBolt <= 0) {
        this.nextBolt = 5000 + Math.random() * 9000;
        const c = this.P.toWorld(this.W * (0.2 + Math.random() * 0.6), this.H * (0.2 + Math.random() * 0.5));
        const segs = [];
        let x = c.x + (Math.random() - 0.5) * 60;
        let y = c.y - 40;
        for (let z = 420; z > 0; z -= 42) {
          segs.push({ x, y, z });
          x += (Math.random() - 0.5) * 34;
          y += (Math.random() - 0.5) * 20 + 4;
        }
        segs.push({ x: c.x, y: c.y, z: 0 });
        const k = 3 + Math.floor(Math.random() * 3);
        const fork = [segs[k]];
        let fx = segs[k].x, fy = segs[k].y;
        for (let z = segs[k].z; z > segs[k].z - 160 && z > 0; z -= 40) {
          fx += 14 + Math.random() * 16;
          fy += (Math.random() - 0.5) * 18;
          fork.push({ x: fx, y: fy, z });
        }
        this.bolt = { segs, fork, x: c.x, y: c.y };
        this.lightning = 1;
      }
    } else this.bolt = this.lightning > 0 ? this.bolt : null;
  }

  private newDrop(anywhere: boolean) {
    return {
      x: Math.random() * (this.W + 120),
      y: anywhere ? Math.random() * this.H : -20 - Math.random() * 60,
      len: 10 + Math.random() * 14,
      spd: 0.9 + Math.random() * 0.7,
      a: 0.25 + Math.random() * 0.45,
    };
  }

  private flick(f: Fire, now: number) {
    const life = Math.min(1, (f.life - (now - f.born)) / 3000);
    const t = now / 1000;
    return (0.85 + Math.sin(t * 16 + f.seed) * 0.1 + Math.sin(t * 29 + f.seed * 1.7) * 0.07) * Math.max(0, life);
  }

  /** Where a soldier's flashlight points: the nearest zombie, else where they walk. Smoothed. */
  private aimOf(world: World, h: Human, now: number) {
    let target: number | null = null;
    let best = 9 * TILE;
    for (const z of world.state.zombies) {
      const d = Math.abs(z.x - h.x) + Math.abs(z.y - h.y);
      if (d < best) {
        best = d;
        target = Math.atan2(z.y - h.y, z.x - h.x);
      }
    }
    if (target === null && (h.x !== h.px || h.y !== h.py)) target = Math.atan2(h.y - h.py, h.x - h.px);
    const prev = this.angles.get(h.id) ?? (target ?? ((h.id * 1.7) % 6.28));
    if (target === null) target = prev + Math.sin(now / 1700 + h.id) * 0.004;
    let d = target - prev;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const a = prev + d * 0.18;
    this.angles.set(h.id, a);
    return a;
  }

  private towerAngle(tile: number, now: number) {
    return now / 1800 + tile * 0.37;
  }

  // ── lighting ──
  private illum(
    wx: number,
    wy: number,
    lights: Light[],
    soldiers: { h: Human; x: number; y: number; z: number; ang: number }[],
    towers: { tile: number; guard: number }[],
    map: GameMap,
    shots: { x1: number; y1: number; t: number }[],
    shotAge: (t: number) => number,
    now: number,
  ) {
    let lit = 0;
    for (const l of lights) {
      const d = Math.hypot(wx - l.x, wy - l.y);
      if (d < l.r) lit = Math.max(lit, (1 - d / l.r) * 1.15);
    }
    for (const s of soldiers) {
      const dx = wx - s.x;
      const dy = wy - s.y;
      const d = Math.hypot(dx, dy);
      if (d < 56) lit = Math.max(lit, 1 - d / 56);
      if (s.z > 0) continue;
      const sn = s.h.cls === 'sniper';
      const len = sn ? 280 : 200;
      const half = sn ? 0.24 : 0.42;
      if (d < len && d > 1) {
        const diff = Math.abs(((Math.atan2(dy, dx) - s.ang + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (diff < half) lit = Math.max(lit, (1 - d / len) * (1 - diff / half) * 1.45);
      }
    }
    for (const t of towers) {
      if (t.guard < 0) continue;
      const c = tileCenter(map, t.tile);
      const dx = wx - c.x;
      const dy = wy - c.y;
      const d = Math.hypot(dx, dy);
      if (d < 365 && d > 1) {
        const diff = Math.abs(((Math.atan2(dy, dx) - this.towerAngle(t.tile, now) + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (diff < 0.28) lit = Math.max(lit, (1 - d / 365) * (1 - diff / 0.28) * 1.6);
      }
    }
    for (const sh of shots) {
      const a = 1 - shotAge(sh.t);
      const d = Math.hypot(wx - sh.x1, wy - sh.y1);
      if (a > 0 && d < 110) lit = Math.max(lit, (1 - d / 110) * a);
    }
    for (const f of this.fires) {
      const r = f.r * 4.4 * this.flick(f, now);
      const d = Math.hypot(wx - f.x, wy - f.y);
      if (d < r) lit = Math.max(lit, (1 - d / r) * 1.15);
    }
    // whatever a lookout called out stays marked
    for (const a of this.alarmsNow) {
      const d = Math.hypot(wx - a.x, wy - a.y);
      if (d < 3 * TILE) lit = Math.max(lit, 0.75 * (1 - d / (3 * TILE)) + 0.25);
    }
    if (this.lightning > 0.02) lit = Math.max(lit, this.lightning * 0.95);
    return Math.min(1, lit);
  }

  private punch(x: number, y: number, r: number, k: number) {
    if (r <= 1) return;
    const l = this.lctx;
    const g = l.createRadialGradient(x, y, r * 0.08, x, y, r);
    g.addColorStop(0, `rgba(0,0,0,${Math.min(1, k)})`);
    g.addColorStop(0.52, `rgba(0,0,0,${Math.min(1, k * 0.65)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    l.fillStyle = g;
    l.beginPath();
    l.arc(x, y, r, 0, Math.PI * 2);
    l.fill();
  }

  private punchCone(sc: number, wx: number, wy: number, z0: number, ang: number, len: number, half: number, k: number, toGround: boolean) {
    const P = this.P;
    const o = P.project(wx, wy, z0);
    const z1 = toGround ? 0 : z0;
    const pL = P.project(wx + Math.cos(ang - half) * len, wy + Math.sin(ang - half) * len, z1);
    const pM = P.project(wx + Math.cos(ang) * len, wy + Math.sin(ang) * len, z1);
    const pR = P.project(wx + Math.cos(ang + half) * len, wy + Math.sin(ang + half) * len, z1);
    const l = this.lctx;
    const g = l.createLinearGradient(o.x * sc, o.y * sc, pM.x * sc, pM.y * sc);
    g.addColorStop(0, `rgba(0,0,0,${Math.min(1, k)})`);
    g.addColorStop(0.6, `rgba(0,0,0,${Math.min(1, k * 0.78)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    l.fillStyle = g;
    l.beginPath();
    l.moveTo(o.x * sc, o.y * sc);
    l.lineTo(pL.x * sc, pL.y * sc);
    l.lineTo(pM.x * sc, pM.y * sc);
    l.lineTo(pR.x * sc, pR.y * sc);
    l.closePath();
    l.fill();
    this.punch(pM.x * sc, pM.y * sc, len * Math.sin(half) * o.s * sc * 0.95, k * 0.68);
  }

  private drawDarkness(
    isNight: boolean,
    darkness: number,
    lights: Light[],
    soldiers: { h: Human; x: number; y: number; z: number; ang: number }[],
    towers: { x: number; y: number }[],
    shots: { x1: number; y1: number; t: number }[],
    shotAge: (t: number) => number,
    now: number,
    marker: { x: number; y: number } | null,
  ) {
    const P = this.P;
    const sc = 0.5;
    const lw = Math.max(1, Math.ceil(this.W * sc));
    const lh = Math.max(1, Math.ceil(this.H * sc));
    if (this.light.width !== lw || this.light.height !== lh) {
      this.light.width = lw;
      this.light.height = lh;
    }
    const l = this.lctx;
    l.globalCompositeOperation = 'source-over';
    l.clearRect(0, 0, lw, lh);
    const base = isNight ? darkness : Math.min(0.46, darkness * 0.45);
    const a = Math.max(0.06, base * (1 - this.lightning * 0.88));
    l.fillStyle = isNight ? `rgba(4,6,10,${a})` : `rgba(42,24,10,${a})`;
    l.fillRect(0, 0, lw, lh);
    l.globalCompositeOperation = 'destination-out';
    for (const li of lights) {
      const p = P.project(li.x, li.y, li.z);
      this.punch(p.x * sc, p.y * sc, li.r * p.s * sc, li.r >= 100 ? 0.98 : 0.88);
    }
    const thin = Math.max(1, Math.ceil(soldiers.length / 80));
    for (let si = 0; si < soldiers.length; si++) {
      const s = soldiers[si];
      const sp = P.project(s.x, s.y, this.gz(s.x, s.y) + s.z + 6);
      this.punch(sp.x * sc, sp.y * sc, 56 * sp.s * sc, 0.92);
      if (s.z === 0 && si % thin === 0) {
        const sn = s.h.cls === 'sniper';
        this.punchCone(sc, s.x, s.y, this.gz(s.x, s.y) + 6, s.ang, sn ? 285 : 205, sn ? 0.22 : 0.42, 0.95, false);
      }
    }
    towers.forEach((t) => {
      if (!this.onScreen(P.project(t.x, t.y, TOWER_Z), 400)) return;
      const tile = Math.floor(t.y / TILE) * this.map!.w + Math.floor(t.x / TILE);
      this.punchCone(sc, t.x, t.y, TOWER_Z, this.towerAngle(tile, now), 370, 0.27, 0.98, true);
    });
    for (const sh of shots) {
      const k = 1 - shotAge(sh.t);
      if (k <= 0) continue;
      const fp = P.project(sh.x1, sh.y1, 8);
      this.punch(fp.x * sc, fp.y * sc, 95 * fp.s * sc * k, 0.85 * k);
    }
    for (const r of this.ripples) {
      const k = 1 - (now - r.born) / r.life;
      const rp = P.project(r.x, r.y, 4);
      this.punch(rp.x * sc, rp.y * sc, (r.maxR + 30) * rp.s * sc, 0.75 * k);
    }
    for (const f of this.fires) {
      const fl = this.flick(f, now);
      const fp = P.project(f.x, f.y, this.gz(f.x, f.y) + 8);
      this.punch(fp.x * sc, fp.y * sc, f.r * 4.5 * fl * fp.s * sc, 0.94 * fl);
    }
    if (marker) {
      const rp = P.project(marker.x, marker.y, 4);
      this.punch(rp.x * sc, rp.y * sc, 34 * rp.s * sc, 0.65);
    }
    this.ctx.save();
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.drawImage(this.light, 0, 0, this.W, this.H);
    this.ctx.restore();
  }

  private cone(x: number, y: number, z0: number, ang: number, len: number, half: number, a: number, rgb: string, toGround = false) {
    const P = this.P;
    const o = P.project(x, y, z0);
    const z1 = toGround ? 2 : z0;
    const pL = P.project(x + Math.cos(ang - half) * len, y + Math.sin(ang - half) * len, z1);
    const pM = P.project(x + Math.cos(ang) * len, y + Math.sin(ang) * len, z1);
    const pR = P.project(x + Math.cos(ang + half) * len, y + Math.sin(ang + half) * len, z1);
    const g = this.ctx.createLinearGradient(o.x, o.y, pM.x, pM.y);
    g.addColorStop(0, `rgba(${rgb},${Math.min(0.6, a * 1.35)})`);
    g.addColorStop(0.5, `rgba(${rgb},${a * 0.42})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    this.poly([o, pL, pM, pR], g);
  }

  // ── world pieces ──
  private drawWater(_isNight: boolean) {
    const { ctx, P } = this;
    for (const r of this.water) this.rect(r.x, r.y, r.w, r.h, WATER_Z, '#3f6b7c');
    if (P.sinP > 0.05) {
      // embankments: the north and south banks of every water strip
      for (const r of this.water) {
        this.poly([P.project(r.x, r.y, 0), P.project(r.x + r.w, r.y, 0), P.project(r.x + r.w, r.y, WATER_Z), P.project(r.x, r.y, WATER_Z)], '#8b877e');
        this.poly([P.project(r.x, r.y + r.h, 0), P.project(r.x + r.w, r.y + r.h, 0), P.project(r.x + r.w, r.y + r.h, WATER_Z), P.project(r.x, r.y + r.h, WATER_Z)], '#77736b');
      }
    }
    ctx.save();
    for (const r of this.water) {
      for (const yy of [r.y, r.y + r.h]) {
        const a = P.project(r.x, yy, WATER_Z + 1);
        const b = P.project(r.x + r.w, yy, WATER_Z + 1);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = 'rgba(200,215,215,0.18)';
        ctx.lineWidth = 7 * P.project(r.x, yy).s;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(225,230,225,0.55)';
        ctx.lineWidth = Math.max(1.8, 2.6 * a.s);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawBridges(_isNight: boolean) {
    const { ctx, P } = this;
    for (const br of this.bridges) {
      const vertical = br.h > br.w;
      this.rect(br.x + 8, br.y + 10, br.w, br.h, WATER_Z + 0.5, 'rgba(0,0,0,0.52)');
      // side thickness facing the camera
      if (vertical) {
        const xx = P.sinY > 0 ? br.x + br.w : br.x;
        this.poly([P.project(xx, br.y, BRIDGE_Z), P.project(xx, br.y + br.h, BRIDGE_Z), P.project(xx, br.y + br.h, WATER_Z + 2), P.project(xx, br.y, WATER_Z + 2)], '#55524d');
      } else {
        const yy = P.cosY >= 0 ? br.y + br.h : br.y;
        this.poly([P.project(br.x, yy, BRIDGE_Z), P.project(br.x + br.w, yy, BRIDGE_Z), P.project(br.x + br.w, yy, WATER_Z + 2), P.project(br.x, yy, WATER_Z + 2)], '#55524d');
      }
      const [d0, d1, d2, d3] = this.rect(br.x, br.y, br.w, br.h, BRIDGE_Z, '#626568', '#45474a', 1);
      ctx.save();
      ctx.strokeStyle = 'rgba(236,234,222,0.55)';
      ctx.lineWidth = Math.max(1, 1.5 * d0.s);
      ctx.setLineDash([8 * d0.s, 8 * d0.s]);
      ctx.beginPath();
      if (vertical) {
        ctx.moveTo((d0.x + d1.x) / 2, (d0.y + d1.y) / 2);
        ctx.lineTo((d3.x + d2.x) / 2, (d3.y + d2.y) / 2);
      } else {
        ctx.moveTo((d0.x + d3.x) / 2, (d0.y + d3.y) / 2);
        ctx.lineTo((d1.x + d2.x) / 2, (d1.y + d2.y) / 2);
      }
      ctx.stroke();
      ctx.restore();
      // guard rails
      const rails: Rect[] = vertical ? [{ x: br.x, y: br.y, w: 3, h: br.h }, { x: br.x + br.w - 3, y: br.y, w: 3, h: br.h }] : [{ x: br.x, y: br.y, w: br.w, h: 3 }, { x: br.x, y: br.y + br.h - 3, w: br.w, h: 3 }];
      for (const r of rails) this.box(r.x, r.y, r.w, r.h, BRIDGE_Z, BRIDGE_Z + 5, '#a9a7a1', '#77756f', 'rgba(0,0,0,0)');
    }
  }

  private indoor = new Map<number, { people: number; soldiers: number }>();
  private extras: { poly: number[]; height: number; seed: number }[] = [];

  private drawBuilding(world: World, b: Bld, phase: Phase, owned: boolean, isMain: boolean) {
    const P = this.P;
    const isNight = phase === 'night';
    const H = b.height;
    const g0 = P.project(b.x, b.y), g1 = P.project(b.x + b.w, b.y), g2 = P.project(b.x + b.w, b.y + b.h), g3 = P.project(b.x, b.y + b.h);
    const r0 = P.project(b.x, b.y, H), r1 = P.project(b.x + b.w, b.y, H), r2 = P.project(b.x + b.w, b.y + b.h, H), r3 = P.project(b.x, b.y + b.h, H);
    const m = b.poly ? 160 : 20;
    if (Math.max(g0.x, g1.x, g2.x, g3.x, r0.x, r1.x, r2.x, r3.x) < -m || Math.min(g0.x, g1.x, g2.x, g3.x, r0.x, r1.x, r2.x, r3.x) > this.W + m) return;
    if (Math.max(g0.y, g1.y, g2.y, g3.y) < -m || Math.min(r0.y, r1.y, r2.y, r3.y) > this.H + m) return;
    if (P.sinP > 0.02 && !b.poly) {
      // one facade colour per building; faces shaded by the light from the north-west
      const kc = b.kind === 'hospital' ? '#e4e1da' : b.kind === 'police' ? '#7d8b99' : b.kind === 'supermarket' ? '#cbb48a' : FACADES[Math.floor(b.seed * 997) % FACADES.length];
      const n = shade(kc, 1.0);
      const w = shade(kc, 0.92);
      const s = shade(kc, 0.74);
      const e = shade(kc, 0.64);
      if (P.cosY < 0) this.facade(r0, r1, g1, g0, b, H, n, 1, isNight, owned);
      if (P.cosY > 0) this.facade(r3, r2, g2, g3, b, H, s, 2, isNight, owned);
      if (P.sinY < 0) this.facade(r0, r3, g3, g0, b, H, w, 3, isNight, owned);
      if (P.sinY > 0) this.facade(r1, r2, g2, g1, b, H, e, 4, isNight, owned);
    }
    const dusk = phase === 'dusk';
    void dusk;
    let roof = ROOFS[Math.floor(b.seed * 631) % ROOFS.length];
    let rim = 'rgba(40,36,32,0.55)';
    if (b.kind === 'hospital') roof = '#dcd8d0';
    else if (b.kind === 'supermarket') roof = '#8f8a80';
    else if (b.kind === 'police') roof = '#5f6d7c';
    if (owned) rim = '#7fd36a'; // the zone's buildings: a green outline, like a claimed lot
    if (b.poly) {
      const kc = b.kind === 'hospital' ? '#e4e1da' : b.kind === 'police' ? '#7d8b99' : b.kind === 'supermarket' ? '#cbb48a' : FACADES[Math.floor(b.seed * 997) % FACADES.length];
      this.polyBlock(b.poly, H, kc, roof, rim, owned ? 2.4 : 1, isNight, owned, b.seed);
    } else {
      this.poly([r0, r1, r2, r3], roof, rim, owned ? 2.4 : 1);
      // parapet: a slightly darker inner edge on the roof
      this.poly([quad(r0, r1, r2, r3, 0.04, 0.04), quad(r0, r1, r2, r3, 0.96, 0.04), quad(r0, r1, r2, r3, 0.96, 0.96), quad(r0, r1, r2, r3, 0.04, 0.96)], undefined, 'rgba(0,0,0,0.18)', 1);
    }

    const qp = (u: number, v: number) => quad(r0, r1, r2, r3, u, v);
    const place = world.map.places[b.i];
    if (isMain) {
      const doc = doctrineOf(world.state.doctrine);
      if (doc) this.drawEmblem(doc.id, qp, r0.s);
      else {
        // the zone's HQ: a painted helipad-style marking on the roof
        this.poly([[0.5, 0.22], [0.6, 0.31], [0.58, 0.56], [0.5, 0.72], [0.42, 0.56], [0.4, 0.31]].map(([u, v]) => qp(u, v)), 'rgba(60,90,50,0.55)', 'rgba(240,238,228,0.9)', 1.8);
        const star = qp(0.5, 0.45);
        this.ctx.fillStyle = '#e8c35a';
        this.ctx.beginPath();
        this.ctx.arc(star.x, star.y, 3.2 * r0.s, 0, Math.PI * 2);
        this.ctx.fill();
      }
      this.tag(b.x + b.w / 2, b.y + b.h * 0.85, H + 6, `${place.name} · 據點${'★'.repeat(world.state.base?.level ?? 1)}`, '#e9f5df');
    } else if (owned) {
      this.tag(b.x + b.w / 2, b.y + b.h / 2, H + 6, place.name, '#e9f5df');
    } else if (b.kind === 'hospital') {
      this.poly([qp(0.45, 0.22), qp(0.55, 0.22), qp(0.55, 0.72), qp(0.45, 0.72)], '#c8312f');
      this.poly([qp(0.34, 0.39), qp(0.66, 0.39), qp(0.66, 0.55), qp(0.34, 0.55)], '#c8312f');
    } else if (b.kind === 'supermarket') {
      this.poly([qp(0.36, 0.26), qp(0.64, 0.26), qp(0.64, 0.68), qp(0.36, 0.68)], 'rgba(205,120,40,0.35)', 'rgba(205,120,40,0.9)', 1.8);
      const l1 = qp(0.36, 0.42), l2 = qp(0.64, 0.42);
      this.ctx.strokeStyle = 'rgba(205,120,40,0.85)';
      this.ctx.lineWidth = 1.6;
      this.ctx.beginPath(); this.ctx.moveTo(l1.x, l1.y); this.ctx.lineTo(l2.x, l2.y); this.ctx.stroke();
    } else if (b.kind === 'police') {
      this.poly([[0.5, 0.24], [0.6, 0.32], [0.58, 0.54], [0.5, 0.68], [0.42, 0.54], [0.4, 0.32]].map(([u, v]) => qp(u, v)), 'rgba(30,50,80,0.45)', 'rgba(235,238,240,0.8)', 1.5);
    } else {
      // rooftop plant: stair housing + AC boxes
      if (H >= 46 && P.sinP > 0.06) this.box(b.x + b.w * 0.22, b.y + b.h * 0.22, b.w * 0.36, b.h * 0.34, H, H + 8, shade(roof, 1.12), shade(roof, 0.75));
      if (P.sinP > 0.06) for (const [u, v] of [[0.68, 0.3], [0.72, 0.62]]) this.box(b.x + b.w * u, b.y + b.h * v, 7, 6, H, H + 4, '#b9b7b1', '#85837e');
    }
    // infected inside / fighting inside / people sheltering
    const inf = infestedAt(world, b.i);
    const ind = this.indoor.get(b.i);
    if (inf > 0 && (owned || ind?.soldiers || r0.s > 0.5)) {
      const txt = ind?.soldiers ? `💥 清緊　仲有 ${inf} 隻` : owned ? (clearedFloors(world, b.i) === 0 ? `🧟 地下未清：${inf} 隻` : `🚨 ${inf} 隻衝咗入嚟！`) : `🧟 ${inf}`;
      this.tag(b.x + b.w / 2, b.y + b.h * 0.4, H + 20, txt, '#ff8f84');
    } else if (owned && ind?.people) this.tag(b.x + b.w / 2, b.y + b.h * 0.3, H + 34, `👥 ${ind.people} 人喺入面`, '#cfe8ff');
    if (!owned && b.kind !== 'house') {
      const st = world.state.stock[b.i];
      const n = b.kind === 'supermarket' ? st.food : b.kind === 'police' ? st.ammo : st.med;
      this.tag(b.x + b.w / 2, b.y + b.h * 0.86, H + 6, place.name, KIND_TAG[b.kind], n);
    }
  }

  /** A building with its real outline: the walls facing the camera (far ones first), then the roof. */
  private polyBlock(poly: number[], H: number, wall: string, roof: string, rim: string, lw: number, isNight: boolean, lit: boolean, seed: number) {
    const P = this.P;
    const n = poly.length / 2;
    if (n < 3) return;
    const top: Pt[] = [];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let k = 0; k < n; k++) {
      const t = P.project(poly[2 * k], poly[2 * k + 1], H);
      top.push(t);
      (minX = Math.min(minX, t.x)), (maxX = Math.max(maxX, t.x)), (minY = Math.min(minY, t.y)), (maxY = Math.max(maxY, t.y));
    }
    if (maxX < -40 || minX > this.W + 40 || minY > this.H + 40) return;
    if (P.sinP > 0.02) {
      let area = 0;
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        area += poly[2 * k] * poly[2 * j + 1] - poly[2 * j] * poly[2 * k + 1];
      }
      const sign = area > 0 ? 1 : -1; // which side of an edge is outside
      const faces: { k: number; d: number; nx: number; ny: number }[] = [];
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n;
        const ex = poly[2 * j] - poly[2 * k], ey = poly[2 * j + 1] - poly[2 * k + 1];
        const len = Math.hypot(ex, ey) || 1;
        const nx = (sign * ey) / len, ny = (-sign * ex) / len;
        if (nx * P.sinY + ny * P.cosY <= 0) continue; // faces away
        faces.push({ k, d: P.depth((poly[2 * k] + poly[2 * j]) / 2, (poly[2 * k + 1] + poly[2 * j + 1]) / 2), nx, ny });
      }
      faces.sort((a, b) => a.d - b.d);
      const rows = Math.max(2, Math.min(6, Math.floor(H / 14)));
      for (const f of faces) {
        const j = (f.k + 1) % n;
        const tl = top[f.k], tr = top[j];
        const bl = P.project(poly[2 * f.k], poly[2 * f.k + 1], 0), br = P.project(poly[2 * j], poly[2 * j + 1], 0);
        this.poly([tl, tr, br, bl], shade(wall, 0.83 - 0.13 * f.ny - 0.14 * f.nx), 'rgba(0,0,0,0.2)', 0.8);
        if (tl.s < 0.7 || Math.hypot(tr.x - tl.x, tr.y - tl.y) < 14) continue; // windows only when zoomed in
        // window bands, one per storey shown
        for (let r = 0; r < rows; r++) {
          const v0 = 0.1 + (r / rows) * 0.82;
          const v1 = v0 + 0.42 / rows;
          const hsh = Math.sin(seed * 19.3 + f.k * 7.1 + r * 31.7) * 43758.5453;
          const fr = hsh - Math.floor(hsh);
          const col = isNight ? (lit && fr > 0.4 ? 'rgba(255,214,140,0.7)' : 'rgba(10,12,14,0.7)') : 'rgba(52,66,78,0.62)';
          this.poly([quad(tl, tr, br, bl, 0.06, v0), quad(tl, tr, br, bl, 0.94, v0), quad(tl, tr, br, bl, 0.94, v1), quad(tl, tr, br, bl, 0.06, v1)], col);
        }
      }
    }
    this.poly(top, roof, rim, lw);
  }

  private facade(tl: Pt, tr: Pt, br: Pt, bl: Pt, b: Bld, H: number, fill: string, face: number, isNight: boolean, lit: boolean) {
    this.poly([tl, tr, br, bl], fill, 'rgba(0,0,0,0.2)', 0.8);
    const floors = Math.max(2, Math.min(7, Math.floor(H / 12)));
    const span = face === 1 || face === 2 ? b.w : b.h;
    const cols = Math.max(3, Math.min(8, Math.floor(span / 20)));
    for (let f = 0; f < floors; f++) {
      const v0 = 0.12 + (f / floors) * 0.78;
      const v1 = v0 + 0.46 / floors;
      for (let c = 0; c < cols; c++) {
        const u0 = 0.08 + (c / cols) * 0.84;
        const u1 = u0 + 0.58 / cols;
        const hsh = Math.sin(b.seed * 19.3 + face * 7.1 + f * 31.7 + c * 13.9) * 43758.5453;
        const fr = hsh - Math.floor(hsh);
        let col = fr > 0.85 ? 'rgba(30,30,28,0.75)' : 'rgba(52,66,78,0.72)'; // glass, the odd broken/boarded one
        if (isNight) {
          col = 'rgba(10,12,14,0.75)';
          if (lit && fr > 0.4) col = 'rgba(255,214,140,0.75)'; // the zone's windows: warm lamp light
        }
        this.poly([quad(tl, tr, br, bl, u0, v0), quad(tl, tr, br, bl, u1, v0), quad(tl, tr, br, bl, u1, v1), quad(tl, tr, br, bl, u0, v1)], col);
      }
    }
  }

  /** Labels drawn this frame: a new one that would overlap is skipped (unless forced), so a big zone stays readable. */
  private tagBoxes: number[][] = [];

  private bubble(wx: number, wy: number, wz: number, text: string, age: number) {
    const pt = this.P.project(wx, wy, wz);
    if (!this.onScreen(pt, 80)) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = age < 0.75 ? 1 : Math.max(0, (1 - age) / 0.25);
    ctx.font = '700 11px "PingFang HK","Microsoft JhengHei",system-ui,sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(text).width + 12, h = 17;
    const x = pt.x - w / 2, y = pt.y - h - 6 - Math.min(4, age * 12);
    ctx.fillStyle = 'rgba(248,246,240,0.95)';
    ctx.strokeStyle = 'rgba(20,24,30,0.75)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 6);
    ctx.fill();
    ctx.stroke();
    // the little tail
    ctx.beginPath();
    ctx.moveTo(pt.x - 3, y + h);
    ctx.lineTo(pt.x, y + h + 5);
    ctx.lineTo(pt.x + 3, y + h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1b2026';
    ctx.fillText(text, pt.x, y + h / 2 + 0.5);
    ctx.restore();
  }

  private tag(wx: number, wy: number, wz: number, text: string, color: string, pips = -1, force = false) {
    const pt = this.P.project(wx, wy, wz);
    if (!this.onScreen(pt, 100)) return;
    {
      const bw = text.length * 6.5 + 14, bh = 12;
      const box = [pt.x - bw, pt.y - bh, pt.x + bw, pt.y + bh];
      if (!force && this.tagBoxes.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) return;
      this.tagBoxes.push(box);
    }
    const { ctx } = this;
    ctx.save();
    ctx.font = `700 ${Math.max(10, Math.round(11 * Math.min(1.2, pt.s)))}px "PingFang HK","Microsoft JhengHei",system-ui,sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // a leading emoji is drawn as the icon pack's icon
    const { icon, rest } = splitIcon(text);
    const isz = icon ? 13 : 0;
    const tw = ctx.measureText(rest).width;
    const w = tw + 12 + (icon ? isz + 4 : 0);
    const h = pips >= 0 ? 26 : 18;
    ctx.fillStyle = 'rgba(10,14,21,0.72)';
    ctx.fillRect(pt.x - w / 2, pt.y - 9, w, h);
    ctx.fillStyle = color;
    if (icon) {
      const img = iconImage(icon, color);
      if (img.complete) ctx.drawImage(img, pt.x - w / 2 + 6, pt.y - isz / 2, isz, isz);
      ctx.fillText(rest, pt.x + (isz + 4) / 2, pt.y + 0.5);
    } else ctx.fillText(rest, pt.x, pt.y + 0.5);
    if (pips >= 0) {
      for (let k = 0; k < 5; k++) {
        ctx.fillStyle = k < pips ? color : 'rgba(255,255,255,0.12)';
        ctx.fillRect(pt.x - 22 + k * 9, pt.y + 10, 6, 3);
      }
    }
    ctx.restore();
  }

  private drawBlueprint(x: number, y: number, kind: BuildKind, f: number, queued: boolean, lvl: number) {
    const { ctx } = this;
    const col = queued ? 'rgba(240,180,67,0.9)' : 'rgba(56,214,245,0.8)';
    ctx.save();
    ctx.setLineDash([3, 3]);
    if (kind === 'turret') {
      this.rect(x - 6, y - 6, 12, 12, 0.5, undefined, col, 1.2);
      ctx.setLineDash([]);
      if (f > 0) this.box(x - 5, y - 5, 10, 10, 0, 8 * f, 'rgba(255,160,90,0.35)', 'rgba(255,160,90,0.18)', col);
    } else if (kind === 'tower') {
      const pt = this.P.project(x, y, 0.5);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      this.ellipse(pt, 8);
      ctx.stroke();
      ctx.setLineDash([]);
      if (f > 0) {
        const top = this.P.project(x, y, TOWER_Z * f);
        ctx.strokeStyle = 'rgba(56,214,245,0.6)';
        ctx.lineWidth = Math.max(2, 4 * pt.s);
        ctx.beginPath(); ctx.moveTo(pt.x, pt.y); ctx.lineTo(top.x, top.y); ctx.stroke();
      }
    } else if (kind === 'wall') {
      this.rect(x - 7, y - 7, 14, 14, 0.5, undefined, col, 1.2);
      ctx.setLineDash([]);
      if (f > 0) this.box(x - 7, y - 7, 14, 14, 0, WALL_H[lvl] * f, 'rgba(56,214,245,0.35)', 'rgba(56,214,245,0.18)', col);
    } else {
      // farm / workshop / clinic: a bigger footprint with scaffolding rising
      const r = SITE_R;
      this.rect(x - r, y - r, r * 2, r * 2, 0.5, 'rgba(56,214,245,0.05)', col, 1.4);
      ctx.setLineDash([]);
      if (f > 0) this.box(x - r + 2, y - r + 2, r * 2 - 4, r * 2 - 4, 0, SITE_H[kind as SiteKind] * f, 'rgba(56,214,245,0.28)', 'rgba(56,214,245,0.14)', col);
      const pt = this.P.project(x, y, SITE_H[kind as SiteKind] + 6);
      ctx.fillStyle = col;
      ctx.font = `700 ${Math.max(9, 10 * pt.s)}px system-ui,sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${Math.round(f * 100)}%`, pt.x, pt.y);
    }
    ctx.restore();
  }

  /** A farm / workshop / clinic on the base's land; lit and busy when people work there. */
  private drawSite(x: number, y: number, kind: SiteKind, mode: 'auto' | 'on' | 'off', busy: boolean, phase: Phase) {
    const { ctx, P } = this;
    const r = SITE_R;
    const night = phase === 'night';
    const off = mode === 'off';
    ctx.globalAlpha = off ? 0.55 : 1;
    if (kind === 'farm') {
      // raised beds under a low glass roof
      this.rect(x - r, y - r, r * 2, r * 2, 0.4, night ? '#1f2d1d' : '#2c4228', 'rgba(115,235,125,0.5)', 1.2);
      for (let k = 0; k < 3; k++) this.box(x - r + 3, y - r + 3 + k * 7.5, r * 2 - 6, 4.5, 0, 2.5, busy ? '#5fbf5a' : '#3f7a3c', '#284a26', 'rgba(0,0,0,0)');
      this.box(x - r + 1, y - r + 1, r * 2 - 2, r * 2 - 2, SITE_H.farm - 1, SITE_H.farm, 'rgba(160,235,190,0.16)', 'rgba(120,200,150,0.08)', 'rgba(115,235,125,0.7)');
    } else if (kind === 'workshop') {
      this.box(x - r + 1, y - r + 1, r * 2 - 2, r * 2 - 2, 0, SITE_H.workshop, night ? '#4a3a1f' : '#5e4a28', night ? '#2c2214' : '#3a2e1a', 'rgba(250,200,105,0.85)');
      const top = P.project(x, y, SITE_H.workshop);
      ctx.strokeStyle = 'rgba(250,200,105,0.9)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(top.x, top.y, 4.5 * top.s, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      this.box(x - r + 1, y - r + 1, r * 2 - 2, r * 2 - 2, 0, SITE_H.clinic, night ? '#4b4f58' : '#cfd6df', night ? '#2b2e35' : '#8e96a3', 'rgba(255,120,155,0.8)');
      const top = P.project(x, y, SITE_H.clinic);
      ctx.fillStyle = '#ff5a7e';
      const a = 5 * top.s;
      ctx.fillRect(top.x - a * 0.3, top.y - a, a * 0.6, a * 2);
      ctx.fillRect(top.x - a, top.y - a * 0.3, a * 2, a * 0.6);
    }
    ctx.globalAlpha = 1;
    if (busy && !off) {
      const pt = P.project(x, y, SITE_H[kind] + 4);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const sz = 30 * pt.s;
      ctx.drawImage(kind === 'farm' ? SPR.green : kind === 'clinic' ? SPR.crimson : SPR.amber, pt.x - sz / 2, pt.y - sz / 2, sz, sz);
      ctx.restore();
    }
  }

  /** One cell per floor along the roof's north edge: what each floor is used for (empty floors dim). */
  private drawRooms(b: Bld, cells: Room[], phase: Phase, now: number) {
    const { ctx, P } = this;
    if (P.project(b.x, b.y, b.height).s < 0.55) return; // too far out to read: skip
    // a grid along the roof's north side: up to 6 a row, smaller cells when there are many
    const cols = Math.min(cells.length, 6);
    const sz = cells.length > 12 ? 9 : 12;
    const gap = 3;
    const x0 = b.x + (b.w - (cols * (sz + gap) - gap)) / 2;
    const yTop = b.y + 6;
    const z = b.height + 0.6;
    const COL: Record<string, string> = { farm: '#5fbf5a', workshop: '#f0b443', clinic: '#ff5a7e', yard: '#c48a52', lab: '#9fd8ff', armory: '#a8c070', forge: '#9aa7b8', kiln: '#d2693c', refinery: '#5b4a8a', core: '#e8e2ff' };
    const night = phase === 'night';
    cells.forEach((c, k) => {
      const x = x0 + (k % cols) * (sz + gap);
      const y0 = yTop + Math.floor(k / cols) * (sz + gap);
      const pts = [P.project(x, y0, z), P.project(x + sz, y0, z), P.project(x + sz, y0 + sz, z), P.project(x, y0 + sz, z)];
      if (!c) {
        this.poly(pts, 'rgba(255,255,255,0.05)', 'rgba(220,235,255,0.22)', 0.8);
        return;
      }
      if (c.kind === 'locked') {
        const flash = c.fighting ? 0.35 + 0.35 * Math.abs(Math.sin(now / 160)) : 0.18;
        this.poly(pts, `rgba(255,79,109,${flash})`, 'rgba(255,79,109,0.55)', 0.8);
        return;
      }
      const col = COL[c.kind];
      if (c.plan !== undefined) {
        ctx.save();
        ctx.setLineDash([2, 2]);
        this.poly(pts, 'rgba(56,214,245,0.06)', c.queued ? 'rgba(240,180,67,0.9)' : 'rgba(56,214,245,0.8)', 1.1);
        ctx.restore();
        const f = Math.max(0, Math.min(1, c.plan));
        if (f > 0) this.poly([P.project(x, y0 + sz * (1 - f), z), P.project(x + sz, y0 + sz * (1 - f), z), pts[2], pts[3]], 'rgba(56,214,245,0.35)');
        return;
      }
      ctx.globalAlpha = c.mode === 'off' ? 0.35 : night && !c.busy ? 0.7 : 1;
      this.poly(pts, col, 'rgba(0,0,0,0.35)', 0.8);
      // glyph
      const m = P.project(x + sz / 2, y0 + sz / 2, z + 0.2);
      const a = 3.2 * m.s;
      ctx.fillStyle = 'rgba(10,14,20,0.75)';
      ctx.strokeStyle = 'rgba(10,14,20,0.75)';
      ctx.lineWidth = Math.max(1, 1.2 * m.s);
      if (c.kind === 'clinic') {
        ctx.fillRect(m.x - a * 0.3, m.y - a, a * 0.6, a * 2);
        ctx.fillRect(m.x - a, m.y - a * 0.3, a * 2, a * 0.6);
      } else if (c.kind === 'workshop') {
        ctx.beginPath();
        ctx.arc(m.x, m.y, a * 0.8, 0, Math.PI * 2);
        ctx.stroke();
      } else if (c.kind === 'lab') {
        // flask
        ctx.beginPath();
        ctx.moveTo(m.x - a * 0.3, m.y - a);
        ctx.lineTo(m.x - a * 0.3, m.y - a * 0.2);
        ctx.lineTo(m.x - a * 0.8, m.y + a * 0.8);
        ctx.lineTo(m.x + a * 0.8, m.y + a * 0.8);
        ctx.lineTo(m.x + a * 0.3, m.y - a * 0.2);
        ctx.lineTo(m.x + a * 0.3, m.y - a);
        ctx.stroke();
      } else if (c.kind === 'yard') {
        // stacked planks
        ctx.fillRect(m.x - a, m.y - a * 0.7, a * 2, a * 0.45);
        ctx.fillRect(m.x - a, m.y + a * 0.2, a * 2, a * 0.45);
      } else if (c.kind === 'farm') {
        ctx.beginPath();
        ctx.ellipse(m.x, m.y, a * 0.5, a, 0.6, 0, Math.PI * 2);
        ctx.fill();
      } else {
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = i < (c.done ?? 0) ? '#ffe08a' : 'rgba(10,14,20,0.6)';
          ctx.fillRect(m.x - a + i * a * 0.75, m.y - a * 0.3, a * 0.5, a * 0.6);
        }
      }
      ctx.globalAlpha = 1;
      if (c.busy && c.mode !== 'off') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const g = 22 * m.s * (0.9 + 0.1 * Math.sin(now / 400 + k));
        ctx.drawImage(c.kind === 'farm' ? SPR.green : c.kind === 'clinic' ? SPR.crimson : SPR.amber, m.x - g / 2, m.y - g / 2, g, g);
        ctx.restore();
      }
    });
  }

  /** Where a sniper nest on this door's building sits: on the roof, near the door side. */
  private nestPos(doorTile: number) {
    const i = this.map!.places.findIndex((p) => p.door === doorTile);
    if (i < 0) return null;
    const b = this.blds[i];
    return { x: b.x + b.w / 2, y: b.y + b.h - 16, z: b.height + 1, cx: b.x + b.w / 2, cy: b.y + b.h / 2 };
  }

  /** Sandbag ring on a roof; brighter when a sniper is up there. */
  private drawNest(x: number, y: number, z: number, manned: boolean, up: boolean) {
    const { ctx, P } = this;
    const pt = P.project(x, y, z);
    if (!this.onScreen(pt)) return;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const q = P.project(x + Math.cos(a) * 9, y + Math.sin(a) * 9, z + 1.5);
      ctx.fillStyle = up ? '#8aa0b4' : '#9b8a66';
      ctx.beginPath();
      ctx.ellipse(q.x, q.y, 3 * q.s, 2 * q.s, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = manned ? '#7ceeff' : 'rgba(124,238,255,0.35)';
    ctx.lineWidth = 1.2;
    this.ellipse(pt, 11);
    ctx.stroke();
  }

  /** Field tent: white canvas with a red cross, a soft heal ring when standing. */
  /** Ammo camp: a stack of olive crates under a tarp, with its hand-out radius on the ground. */
  private drawDepot(x: number, y: number, f: number, now: number) {
    const { ctx, P } = this;
    const broken = f <= 0;
    const box = (cx: number, cy: number, r: number, z0: number, z1: number, top: string, side: string) => {
      const b = [P.project(cx - r, cy - r, z0), P.project(cx + r, cy - r, z0), P.project(cx + r, cy + r, z0), P.project(cx - r, cy + r, z0)];
      const t = [P.project(cx - r, cy - r, z1), P.project(cx + r, cy - r, z1), P.project(cx + r, cy + r, z1), P.project(cx - r, cy + r, z1)];
      this.poly([b[3], b[2], t[2], t[3]], side);
      this.poly([b[1], b[2], t[2], t[1]], side);
      this.poly(t, top, 'rgba(0,0,0,0.3)', 0.8);
    };
    const top = broken ? '#4a4640' : '#7c7a45';
    const side = broken ? '#33302c' : '#55532f';
    box(x - 4, y + 2, 5, 0, 6, top, side);
    box(x + 5, y - 2, 4.5, 0, 5, top, side);
    if (!broken) {
      box(x - 3, y + 1, 3.5, 6, 10, '#c9a33a', '#8f7326');
      const gp = P.project(x, y, 0.5);
      ctx.strokeStyle = `rgba(240,190,70,${0.25 + 0.15 * Math.sin(now / 600)})`;
      ctx.lineWidth = 1.2;
      this.ellipse(gp, DEPOT_RADIUS);
      ctx.stroke();
      if (f < 0.99) {
        const tp = P.project(x, y, 14);
        const w = 14 * tp.s;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(tp.x - w / 2, tp.y, w, 2.5 * tp.s);
        ctx.fillStyle = f > 0.5 ? '#6fe38a' : f > 0.25 ? '#f0b443' : '#ff4f6d';
        ctx.fillRect(tp.x - w / 2, tp.y, w * f, 2.5 * tp.s);
      }
    }
  }
  private drawTent(x: number, y: number, f: number, radius: number, up: boolean, now: number) {
    const { ctx, P } = this;
    const broken = f <= 0;
    const r = 9;
    const h = up ? 12 : 10;
    const g = [P.project(x - r, y - r, 0), P.project(x + r, y - r, 0), P.project(x + r, y + r, 0), P.project(x - r, y + r, 0)];
    const ridgeA = P.project(x - r, y, h);
    const ridgeB = P.project(x + r, y, h);
    const canvas = broken ? '#5a5050' : '#e7ecf1';
    const shade = broken ? '#3d3535' : '#b6bfca';
    this.poly([g[0], g[1], ridgeB, ridgeA], shade);
    this.poly([g[3], g[2], ridgeB, ridgeA], canvas, 'rgba(0,0,0,0.25)', 0.8);
    if (!broken) {
      const c = P.project(x, y + r * 0.5, h * 0.5);
      const a = 3.5 * c.s;
      ctx.fillStyle = '#ff4f6d';
      ctx.fillRect(c.x - a * 0.3, c.y - a, a * 0.6, a * 2);
      ctx.fillRect(c.x - a, c.y - a * 0.3, a * 2, a * 0.6);
      // heal radius
      const gp = P.project(x, y, 0.5);
      ctx.strokeStyle = `rgba(255,120,155,${0.25 + 0.15 * Math.sin(now / 600)})`;
      ctx.lineWidth = 1.2;
      this.ellipse(gp, radius);
      ctx.stroke();
      if (f < 0.99) {
        const top = P.project(x, y, h + 4);
        const w = 14 * top.s;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(top.x - w / 2, top.y, w, 2.5 * top.s);
        ctx.fillStyle = f > 0.5 ? '#6fe38a' : f > 0.25 ? '#f0b443' : '#ff4f6d';
        ctx.fillRect(top.x - w / 2, top.y, w * f, 2.5 * top.s);
      }
    }
  }

  /** Armory: a squat olive bunker with one light per finished research. */
  private drawArmory(x: number, y: number, done: number) {
    const { ctx, P } = this;
    this.box(x - 10, y - 9, 20, 18, 0, 13, '#4b5a3c', '#2f3826', 'rgba(170,200,120,0.6)');
    const top = P.project(x, y, 13);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < done ? '#f5b841' : 'rgba(255,255,255,0.15)';
      ctx.fillRect(top.x - 7 * top.s + i * 5 * top.s, top.y - 1.5 * top.s, 3.5 * top.s, 3 * top.s);
    }
  }

  /** Auto turret: squat armoured base, a barrel that tracks the nearest zombie; dark and sparking when broken. */
  private drawTurret(x: number, y: number, hpFrac: number, tile: number, now: number, mag: number, mk = 1) {
    const { ctx, P } = this;
    const f = Math.max(0, hpFrac);
    const broken = hpFrac <= 0;
    this.box(x - 6, y - 6, 12, 12, 0, 7, broken ? '#3a2a26' : '#4d5664', broken ? '#221816' : '#2c323c', broken ? 'rgba(255,79,109,0.6)' : 'rgba(255,170,90,0.8)');
    const top = P.project(x, y, 8);
    // aim: nearest zombie in range, else slow sweep
    let ang = now / 900 + tile;
    let bd = (mk >= 2 ? 6 : 5) * TILE;
    for (const z of this.zombiesNow) {
      const d = Math.hypot(z.x - x, z.y - y);
      if (d < bd) (bd = d), (ang = Math.atan2(z.y - y, z.x - x));
    }
    const tip = P.project(x + Math.cos(ang) * 9, y + Math.sin(ang) * 9, 8);
    ctx.strokeStyle = broken ? '#5a3b33' : '#c9d2dd';
    ctx.lineWidth = Math.max(2, 3 * top.s);
    ctx.beginPath(); ctx.moveTo(top.x, top.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
    ctx.fillStyle = broken ? '#2a1c19' : '#20262f';
    ctx.beginPath(); ctx.arc(top.x, top.y, 3.6 * top.s, 0, Math.PI * 2); ctx.fill();
    if (!broken && mk >= 2) {
      // upgrade marks: one / two amber bars on the turret head
      ctx.fillStyle = '#f5b841';
      for (let i = 0; i < mk - 1; i++) ctx.fillRect(top.x - 3 * top.s, top.y - (1.2 - i * 2) * top.s, 6 * top.s, 1 * top.s);
    }
    if (broken) {
      if (Math.sin(now / 90 + tile) > 0.6) {
        ctx.fillStyle = '#ffb347';
        ctx.beginPath(); ctx.arc(top.x + 2, top.y - 2, 1.6 * top.s, 0, Math.PI * 2); ctx.fill();
      }
    } else if (mag < 0.1) {
      // empty: blinking amber ring until a runner brings a box
      if (Math.sin(now / 200) > 0) {
        ctx.strokeStyle = '#f5b841';
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(top.x, top.y, 6 * top.s, 0, Math.PI * 2); ctx.stroke();
      }
    }
    if (!broken) {
      // magazine bar
      const w = 14 * top.s;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(top.x - w / 2, top.y + 6 * top.s, w, 2 * top.s);
      ctx.fillStyle = '#f5b841';
      ctx.fillRect(top.x - w / 2, top.y + 6 * top.s, w * Math.max(0, mag), 2 * top.s);
    }
    if (!broken && f < 0.99) {
      // health bar
      const w = 14 * top.s;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(top.x - w / 2, top.y - 9 * top.s, w, 2.5 * top.s);
      ctx.fillStyle = f > 0.5 ? '#6fe38a' : f > 0.25 ? '#f0b443' : '#ff4f6d';
      ctx.fillRect(top.x - w / 2, top.y - 9 * top.s, w * f, 2.5 * top.s);
    }
  }

  private drawTower(x: number, y: number) {
    const { ctx, P } = this;
    const base = P.project(x, y, 0);
    const top = P.project(x, y, TOWER_Z);
    ctx.strokeStyle = '#47657d';
    ctx.lineWidth = Math.max(2.5, 4.5 * base.s);
    ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    ctx.fillStyle = '#172331';
    ctx.strokeStyle = '#38d6f5';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(top.x, top.y, 7 * top.s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(top.x, top.y, 2.5 * top.s, 0, Math.PI * 2); ctx.fill();
  }

  private drawTree(t: [number, number, number], _isNight: boolean, pitch: number) {
    const { ctx, P } = this;
    const [x, y, r] = t;
    const crown = P.project(x, y, 14);
    if (!this.onScreen(crown)) return;
    const sh = P.project(x + 8, y + 8, 0);
    ctx.fillStyle = 'rgba(0,0,0,0.36)';
    this.ellipse(sh, r);
    ctx.fill();
    if (pitch > 0.08) {
      const base = P.project(x, y, 0);
      ctx.strokeStyle = '#3a2d22';
      ctx.lineWidth = Math.max(2, 3 * base.s);
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(crown.x, crown.y); ctx.stroke();
    }
    ctx.fillStyle = '#41612e';
    ctx.beginPath(); ctx.arc(crown.x, crown.y, r * crown.s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#58803c';
    ctx.beginPath(); ctx.arc(crown.x - 2 * crown.s, crown.y - 2 * crown.s, r * 0.55 * crown.s, 0, Math.PI * 2); ctx.fill();
  }

  private drawCrate(x: number, y: number, zAir: number, need: string) {
    const { ctx, P } = this;
    const gz = this.gz(x, y);
    const z = gz + zAir;
    if (zAir > 2) {
      const g = P.project(x, y, gz);
      const a = P.project(x, y, z);
      ctx.save();
      ctx.strokeStyle = 'rgba(245,184,65,0.55)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(a.x, a.y); ctx.stroke();
      ctx.setLineDash([]);
      const para = P.project(x, y, z + 22);
      ctx.fillStyle = 'rgba(255,240,200,0.85)';
      ctx.beginPath(); ctx.arc(para.x, para.y, 11 * para.s, Math.PI, 0); ctx.fill();
      ctx.restore();
    }
    this.box(x - 7, y - 7, 14, 14, z, z + 10, '#f5b841', '#946616');
    const pt = P.project(x, y, z + 10);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sz = 26 * pt.s;
    ctx.drawImage(SPR.amber, pt.x - sz / 2, pt.y - sz / 2, sz, sz);
    ctx.restore();
    ctx.fillStyle = '#2a1d06';
    ctx.font = `700 ${Math.max(7, 8 * pt.s)}px system-ui,sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(need === 'food' ? '糧' : need === 'ammo' ? '彈' : '藥', pt.x, pt.y + 0.5);
  }

  private drawParaSoldier(x: number, y: number, z: number) {
    const { ctx, P } = this;
    const g = P.project(x, y, 0);
    const a = P.project(x, y, z + 8);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(a.x, a.y); ctx.stroke();
    ctx.setLineDash([]);
    const para = P.project(x, y, z + 26);
    ctx.fillStyle = 'rgba(215,242,255,0.9)';
    ctx.beginPath(); ctx.arc(para.x, para.y, 12 * para.s, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(a.x, a.y, 3.3 * a.s, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  private drawFire(f: Fire, now: number) {
    const { ctx, P } = this;
    const gz = this.gz(f.x, f.y);
    const fl = this.flick(f, now);
    if (fl <= 0) return;
    const t = now / 1000;
    const base = P.project(f.x, f.y, gz + 0.5);
    ctx.fillStyle = 'rgba(20,10,6,0.72)';
    this.ellipse(base, f.r * 0.62);
    ctx.fill();
    ctx.fillStyle = `rgba(255,110,22,${0.75 * fl})`;
    this.ellipse(base, f.r * 0.38);
    ctx.fill();
    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + f.seed;
      const dist = i === 0 ? 0 : f.r * 0.28;
      const sway = Math.sin(t * (12 + i * 2.5) + f.seed + i) * 5;
      const fx = f.x + Math.cos(ang) * dist;
      const fy = f.y + Math.sin(ang) * dist;
      const h = (18 + (i === 0 ? 14 : 6) + Math.sin(t * 19 + i * 3 + f.seed) * 5) * fl;
      const pB = P.project(fx, fy, gz + 1);
      const pT = P.project(fx + sway, fy, gz + h);
      const hw = (i === 0 ? 6.5 : 4.2) * fl * pB.s;
      ctx.fillStyle = `rgba(255,86,18,${0.82 * fl})`;
      ctx.beginPath();
      ctx.moveTo(pB.x - hw, pB.y);
      ctx.quadraticCurveTo(pB.x - hw * 0.6, (pB.y + pT.y) / 2, pT.x, pT.y);
      ctx.quadraticCurveTo(pB.x + hw * 0.6, (pB.y + pT.y) / 2, pB.x + hw, pB.y);
      ctx.closePath();
      ctx.fill();
      const pM = P.project(fx + sway / 2, fy, gz + h * 0.62);
      ctx.fillStyle = `rgba(255,232,130,${0.9 * fl})`;
      ctx.beginPath();
      ctx.moveTo(pB.x - hw * 0.48, pB.y);
      ctx.lineTo(pM.x, pM.y);
      ctx.lineTo(pB.x + hw * 0.48, pB.y);
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawCivilian(x: number, y: number, h: Human) {
    const { ctx } = this;
    const pt = this.P.project(x, y, this.gz(x, y) + 5);
    if (!this.onScreen(pt)) return;
    // a dark outline so they read against pavement and grass; zone members in blue, strays grey
    ctx.fillStyle = 'rgba(15,15,15,0.85)';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, 3.6 * pt.s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = h.recruited ? '#4f8fd6' : '#a9adb2';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, 2.8 * pt.s, 0, Math.PI * 2); ctx.fill();
    if (h.job) {
      ctx.fillStyle = JOB_COLOR[h.job] ?? '#f5b841';
      ctx.fillRect(pt.x + 2.4 * pt.s, pt.y - 2.4 * pt.s, 2.6 * pt.s, 2.6 * pt.s);
    }
    if (h.carry) {
      // an ammo box on their back
      ctx.fillStyle = '#f5b841';
      ctx.fillRect(pt.x - 2 * pt.s, pt.y - 6.5 * pt.s, 4 * pt.s, 3 * pt.s);
    }
  }

  private drawSoldier(x: number, y: number, zUp: number, h: Human, leader: boolean, gScale: number, pitch: number) {
    const { ctx, P } = this;
    const gz = this.gz(x, y);
    const base = P.project(x, y, gz + zUp);
    const head = P.project(x, y, gz + zUp + 8);
    if (!this.onScreen(head)) return;
    void gScale;
    if (pitch > 0.15) {
      ctx.strokeStyle = 'rgba(40,44,36,0.9)';
      ctx.lineWidth = Math.max(1.5, 2.2 * head.s);
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(head.x, head.y); ctx.stroke();
    }
    // heavy gear shows: a steel collar for the exoskeleton, a full plated shell (and a bigger figure) for mech armour
    const gear = this.gear;
    if (gear) {
      ctx.fillStyle = gear === 2 ? '#9fb0c2' : '#6f7c8a';
      ctx.beginPath(); ctx.arc(head.x, head.y, (gear === 2 ? 6.6 : 5.6) * head.s, 0, Math.PI * 2); ctx.fill();
      if (gear === 2) {
        ctx.strokeStyle = '#39d0ff';
        ctx.lineWidth = Math.max(1, 1.1 * head.s);
        ctx.beginPath(); ctx.arc(head.x, head.y, 6.6 * head.s, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.fillStyle = h.thrall ? '#0d191a' : '#15170f';
    ctx.beginPath(); ctx.arc(head.x, head.y, 4.8 * head.s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = h.thrall ? '#2dd4bf' : (SKINS[this.skin] ?? SKINS.default).core[h.cls ?? 'rifle']; // (the raised dead fight on our side in jade)
    ctx.beginPath(); ctx.arc(head.x, head.y, 3.3 * head.s, 0, Math.PI * 2); ctx.fill();
    if (h.elite) {
      // re-equipped: a bright pip on the figure
      ctx.fillStyle = '#ffd76a';
      ctx.beginPath(); ctx.arc(head.x, head.y, 1.5 * head.s, 0, Math.PI * 2); ctx.fill();
    }
    if (leader) {
      ctx.strokeStyle = '#e8c35a';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(head.x, head.y, 6.8 * head.s, 0, Math.PI * 2); ctx.stroke();
    }
    if (h.hp < 0.99) {
      ctx.strokeStyle = h.hp > 0.5 ? 'rgba(110,225,115,0.9)' : h.hp > 0.25 ? 'rgba(240,180,67,0.9)' : 'rgba(255,79,109,0.95)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(head.x, head.y, 9 * head.s, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, h.hp));
      ctx.stroke();
    }
  }

  /** A refitted turret / tower: a small coloured lamp over it (a decoy's pulses). */
  private modMark(x: number, y: number, z: number, color: string, pulse = 0) {
    const { ctx } = this;
    const q = this.P.project(x, y, z);
    if (!this.onScreen(q)) return;
    ctx.fillStyle = '#10141a';
    ctx.beginPath(); ctx.arc(q.x, q.y, 4.2 * q.s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(q.x, q.y, 2.9 * q.s, 0, Math.PI * 2); ctx.fill();
    if (pulse) {
      const k = (pulse / 900) % 1;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7 * (1 - k);
      ctx.lineWidth = Math.max(1, 1.5 * q.s);
      ctx.beginPath(); ctx.arc(q.x, q.y, (5 + 16 * k) * q.s, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  /**
   * A helicopter seen from above (Rafael's art folder, section 9 "after"): landing skids, a tapered tail boom with
   * tailplane and tail rotor, a streamlined olive body with a spine highlight, a glass cockpit with a glint, and a
   * rotor shown as a faint disc with two sweeping arcs, pale blades and a metal hub; a red strobe on the tail.
   * `k` is the scale, `ang` the heading on screen. A transport is drawn a little larger and lighter.
   */
  private drawHeli(q: Pt, ang: number, k: number, night: boolean, now: number, seed: number, transport = false) {
    const { ctx } = this;
    const sc = k * (transport ? 0.75 : 0.62);
    const spin = now * 0.032 + seed;
    ctx.save();
    ctx.translate(q.x, q.y);
    ctx.rotate(ang);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1e242b';
    ctx.lineWidth = 1.6 * sc;
    ctx.beginPath();
    ctx.moveTo(-7 * sc, -9.5 * sc); ctx.lineTo(10 * sc, -9.5 * sc);
    ctx.moveTo(-7 * sc, 9.5 * sc); ctx.lineTo(10 * sc, 9.5 * sc);
    ctx.stroke();
    const body = transport ? (night ? '#3b4650' : '#5d6b77') : night ? '#3a4632' : '#566647';
    ctx.fillStyle = transport ? (night ? '#323c45' : '#4f5c67') : night ? '#2f3a29' : '#3f4c36';
    ctx.strokeStyle = '#1a2018';
    ctx.lineWidth = 1.2 * sc;
    ctx.beginPath();
    ctx.moveTo(-8 * sc, -3.5 * sc); ctx.lineTo(-29 * sc, -1.2 * sc); ctx.lineTo(-29 * sc, 1.2 * sc); ctx.lineTo(-8 * sc, 3.5 * sc);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = body;
    ctx.fillRect(-26 * sc, -5.5 * sc, 3 * sc, 11 * sc);
    ctx.strokeStyle = 'rgba(226,232,240,0.5)';
    ctx.lineWidth = 1.4 * sc;
    ctx.beginPath(); ctx.moveTo(-29 * sc, -4.5 * sc); ctx.lineTo(-29 * sc, 4.5 * sc); ctx.stroke();
    ctx.fillStyle = body;
    ctx.strokeStyle = '#1c2219';
    ctx.lineWidth = 1.6 * sc;
    ctx.beginPath();
    ctx.moveTo(18 * sc, 0);
    ctx.quadraticCurveTo(16 * sc, -8.5 * sc, 0, -8 * sc);
    ctx.lineTo(-10 * sc, -4.5 * sc); ctx.lineTo(-10 * sc, 4.5 * sc); ctx.lineTo(0, 8 * sc);
    ctx.quadraticCurveTo(16 * sc, 8.5 * sc, 18 * sc, 0);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(220,232,200,0.25)';
    ctx.lineWidth = 1.4 * sc;
    ctx.beginPath(); ctx.moveTo(-8 * sc, 0); ctx.lineTo(6 * sc, 0); ctx.stroke();
    ctx.fillStyle = '#5ec4e8';
    ctx.beginPath(); ctx.ellipse(10.5 * sc, 0, 5.5 * sc, 4.6 * sc, 0, -Math.PI * 0.55, Math.PI * 0.55); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.lineWidth = 1.1 * sc;
    ctx.beginPath(); ctx.arc(10 * sc, -1 * sc, 3.6 * sc, -Math.PI * 0.45, 0.1); ctx.stroke();
    // rotor: faint disc, two sweeping arcs, pale blades, metal hub
    ctx.fillStyle = 'rgba(226,232,240,0.12)';
    ctx.beginPath(); ctx.arc(0, 0, 27 * sc, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(226,232,240,0.22)';
    ctx.lineWidth = 3.5 * sc;
    ctx.beginPath(); ctx.arc(0, 0, 24 * sc, spin, spin + 0.7); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, 24 * sc, spin + Math.PI, spin + Math.PI + 0.7); ctx.stroke();
    ctx.strokeStyle = 'rgba(210,222,230,0.55)';
    ctx.lineWidth = 1.6 * sc;
    ctx.beginPath();
    for (const o of [0, Math.PI / 2]) {
      ctx.moveTo(Math.cos(spin + o) * 26 * sc, Math.sin(spin + o) * 26 * sc);
      ctx.lineTo(-Math.cos(spin + o) * 26 * sc, -Math.sin(spin + o) * 26 * sc);
    }
    ctx.stroke();
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath(); ctx.arc(0, 0, 2.3 * sc, 0, Math.PI * 2); ctx.fill();
    if ((now + seed * 97) % 800 < 160) {
      ctx.fillStyle = '#ff4f6d';
      ctx.beginPath(); ctx.arc(-29 * sc, 0, 2.4 * sc, 0, Math.PI * 2); ctx.fill();
    }
    ctx.lineCap = 'butt';
    ctx.restore();
  }

  /**
   * The doctrine's mark on the HQ roof (art folder, tech-magic-bases.html): a cyan hexagon core for tech, an
   * eight-sided bagua ring for magic, a three-lobed hazard sign for bio, a jagged ring of flame for fire, a thin
   * crosshair for stealth.
   */
  private drawEmblem(id: string, qp: (u: number, v: number) => { x: number; y: number }, s: number) {
    const { ctx } = this;
    const d = DOC_LOOK[id];
    const c = qp(0.5, 0.47);
    const ring = (n: number, r: number, rot = 0, jag = 0) =>
      Array.from({ length: n }, (_, k) => {
        const a = rot + (k / n) * Math.PI * 2;
        const rr = r * (jag && k % 2 ? 1 - jag : 1);
        return qp(0.5 + Math.cos(a) * rr, 0.47 + Math.sin(a) * rr);
      });
    ctx.lineJoin = 'round';
    if (id === 'tech') {
      this.poly(ring(6, 0.26, Math.PI / 6), d.dark, d.main, 2);
      this.poly(ring(6, 0.13, Math.PI / 6), d.main + '55', d.main, 1.2);
    } else if (id === 'magic') {
      this.poly(ring(8, 0.27, Math.PI / 8), d.dark, d.gold, 2);
      this.poly(ring(8, 0.17, Math.PI / 8), undefined, d.main, 1.2);
      ctx.fillStyle = d.second;
      ctx.beginPath(); ctx.arc(c.x, c.y, 2.8 * s, 0, Math.PI * 2); ctx.fill();
    } else if (id === 'bio') {
      this.poly(ring(12, 0.27), d.dark, d.gold, 1.4);
      ctx.fillStyle = d.main;
      for (let k = 0; k < 3; k++) {
        const p = qp(0.5 + Math.cos(-Math.PI / 2 + (k * 2 * Math.PI) / 3) * 0.11, 0.47 + Math.sin(-Math.PI / 2 + (k * 2 * Math.PI) / 3) * 0.11);
        ctx.beginPath(); ctx.arc(p.x, p.y, 3.2 * s, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = d.dark;
      ctx.beginPath(); ctx.arc(c.x, c.y, 1.6 * s, 0, Math.PI * 2); ctx.fill();
    } else if (id === 'fire') {
      this.poly(ring(16, 0.28, 0, 0.3), d.dark, d.main, 1.6);
      this.poly(ring(8, 0.12, 0, 0.35), d.gold, d.second, 1);
    } else {
      this.poly(ring(24, 0.24), d.dark, d.main, 1.2);
      const l = (u1: number, v1: number, u2: number, v2: number) => {
        const a = qp(u1, v1), b = qp(u2, v2);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      };
      ctx.strokeStyle = d.second;
      ctx.lineWidth = 1.2;
      l(0.5, 0.25, 0.5, 0.39); l(0.5, 0.55, 0.5, 0.69); l(0.28, 0.47, 0.42, 0.47); l(0.58, 0.47, 0.72, 0.47);
    }
    ctx.lineJoin = 'miter';
  }

  /**
   * The doctrine's ring round the HQ, on the ground: a dashed cyan orbit (tech), a violet glow (magic), green
   * haze (bio), a pulsing ring of fire (fire), a radar sweep (stealth). And the wave of the active skill.
   */
  private drawAura(world: World, now: number, alpha: number) {
    const { ctx, P } = this;
    const s = world.state;
    const d = s.doctrine && DOC_LOOK[s.doctrine];
    if (!d || !s.base || !this.map) return;
    const c = tileCenter(this.map, s.base.door);
    const pc = P.project(c.x, c.y, 1);
    if (!this.onScreen(pc, 400)) return;
    const R = 7 * TILE;
    const ell = (r: number) => {
      ctx.beginPath();
      for (let k = 0; k <= 48; k++) {
        const a = (k / 48) * Math.PI * 2;
        const q = P.project(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r, 1);
        k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
      }
    };
    if (s.doctrine === 'magic') {
      ell(R); ctx.fillStyle = 'rgba(192,96,255,0.09)'; ctx.fill();
      ctx.strokeStyle = 'rgba(45,212,191,0.4)'; ctx.lineWidth = 1.5; ctx.stroke();
    } else if (s.doctrine === 'bio') {
      ell(R); ctx.fillStyle = 'rgba(76,255,80,0.08)'; ctx.fill();
    } else if (s.doctrine === 'fire') {
      ell(R); ctx.strokeStyle = `rgba(255,140,56,${0.4 + Math.sin(now / 160) * 0.15})`; ctx.lineWidth = 4 * pc.s; ctx.stroke();
    } else if (s.doctrine === 'stealth') {
      const sweep = (now * 0.0018) % (Math.PI * 2);
      ctx.beginPath();
      for (let k = 0; k <= 12; k++) {
        const a = sweep + (k / 12) * 1.1;
        const q = P.project(c.x + Math.cos(a) * R, c.y + Math.sin(a) * R, 1);
        k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
      }
      ctx.strokeStyle = 'rgba(129,140,248,0.45)'; ctx.lineWidth = 1.6; ctx.stroke();
    } else {
      ell(R); ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(56,214,245,0.35)'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
      // two drones on their rounds above the HQ, tethered by a dashed line to their shadow
      for (let i = 0; i < 2; i++) {
        const a = now * 0.0014 + i * Math.PI;
        const x = c.x + Math.cos(a) * 4.5 * TILE, y = c.y + Math.sin(a) * 3.6 * TILE;
        const g = P.project(x, y, 0), q = P.project(x, y, 60);
        ctx.strokeStyle = 'rgba(56,214,245,0.35)'; ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(q.x, q.y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = '#0ea5e9'; ctx.beginPath(); ctx.arc(q.x, q.y, 4 * q.s, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#e6edf5'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(q.x, q.y, 6.5 * q.s, 0, Math.PI * 2); ctx.stroke();
      }
    }
    // the skill going off: a wave out from the middle of the base, where every skill starts
    const age = s.tick - (s.skillAt ?? -999) + alpha;
    if (age >= 0 && age < 40) {
      const o = s.skillFrom ?? c, r0 = R * (0.3 + 1.7 * (age / 40));
      ctx.beginPath();
      for (let k = 0; k <= 48; k++) {
        const a = (k / 48) * Math.PI * 2;
        const q = P.project(o.x + Math.cos(a) * r0, o.y + Math.sin(a) * r0, 1);
        k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
      }
      ctx.globalAlpha = 1 - age / 40;
      ctx.strokeStyle = d.main; ctx.lineWidth = 3; ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  /** A packed crowd of the dead: one dark-red mass, bigger the more there are, with the number on it. */
  private drawCrowd(x: number, y: number, n: number, gScale: number) {
    const { ctx } = this;
    const pt = this.P.project(x, y, this.gz(x, y) + 5);
    if (!this.onScreen(pt)) return;
    const r = (5 + 2.1 * Math.sqrt(n)) * Math.max(0.8, gScale) * pt.s;
    ctx.fillStyle = 'rgba(12,6,6,0.85)';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, r + 1.2 * pt.s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8f1f2c';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b8323f';
    ctx.beginPath(); ctx.arc(pt.x - r * 0.25, pt.y - r * 0.25, r * 0.55, 0, Math.PI * 2); ctx.fill();
    const fs = Math.max(9, Math.min(20, r * 0.95));
    ctx.font = `700 ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.fillText(String(n), pt.x, pt.y + 0.5);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  private drawZombie(x: number, y: number, kind: string, id: number, gScale: number, now: number, acid = false) {
    const { ctx } = this;
    const pt = this.P.project(x, y, this.gz(x, y) + (kind === 'titan' ? 14 : kind === 'brute' ? 9 : kind === 'charger' ? 7 : 5));
    if (!this.onScreen(pt)) return;
    // the infected: dark-red figures (brutes bigger and darker, bombers swollen and pulsing orange)
    const r = (kind === 'titan' ? 9.5 : kind === 'brute' ? 5.2 : kind === 'charger' ? 4.4 : kind === 'armored' ? 3.4 : kind === 'bomber' ? 3.8 * (0.9 + Math.sin(now / 110 + id) * 0.12) : 2.9) * Math.max(0.8, gScale) * pt.s;
    ctx.fillStyle = 'rgba(12,6,6,0.85)';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, r + 0.9 * pt.s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = kind === 'titan' ? '#3b1430' : kind === 'charger' ? '#e0468f' : kind === 'armored' ? '#7d4a50' : kind === 'brute' ? '#6e2230' : kind === 'bomber' ? '#d0702c' : kind === 'runner' ? '#d0423a' : '#b2352f';
    ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2); ctx.fill();
    if (acid) {
      // eaten by acid (bio doctrine): a green rim
      ctx.strokeStyle = 'rgba(76,255,80,0.9)';
      ctx.lineWidth = Math.max(1, 1.2 * pt.s);
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r + 0.6 * pt.s, 0, Math.PI * 2); ctx.stroke();
    }
    if (kind === 'armored') {
      // armour: a steel rim
      ctx.strokeStyle = 'rgba(190,200,212,0.95)';
      ctx.lineWidth = Math.max(1, 1.5 * pt.s);
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2); ctx.stroke();
    }
    if (kind === 'titan') {
      // the siege giant: a pale ring round it so it is picked out of a crowd
      ctx.strokeStyle = 'rgba(232,170,255,0.9)';
      ctx.lineWidth = Math.max(1.5, 2 * pt.s);
      ctx.beginPath(); ctx.arc(pt.x, pt.y, r + 2.5 * pt.s, 0, Math.PI * 2); ctx.stroke();
    }
  }

  private drawRally(x: number, y: number, now: number, pitch: number) {
    const { ctx, P } = this;
    const p = (now / 1400) % 1;
    const pt = P.project(x, y, this.gz(x, y) + 1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(SPR.cyan, pt.x - 24 * pt.s, pt.y - 24 * pt.s, 48 * pt.s, 48 * pt.s);
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = `rgba(56,214,245,${0.78 * (1 - p)})`;
    ctx.lineWidth = 1.8;
    this.ellipse(pt, 12 + p * 22);
    ctx.stroke();
    ctx.strokeStyle = '#38d6f5';
    ctx.lineWidth = 2;
    this.ellipse(pt, 12);
    ctx.stroke();
    if (pitch > 0.12) {
      const top = P.project(x, y, 26);
      ctx.strokeStyle = 'rgba(56,214,245,0.75)';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(pt.x, pt.y); ctx.lineTo(top.x, top.y); ctx.stroke();
      ctx.fillStyle = '#38d6f5';
      ctx.beginPath(); ctx.arc(top.x, top.y, 3 * top.s, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  private drawSelection(world: World, h: Human, p: { x: number; y: number }, debug: boolean, zoom: number) {
    const { ctx, P } = this;
    const { map, state } = world;
    const g = P.project(p.x, p.y, this.gz(p.x, p.y) + 0.5);
    ctx.strokeStyle = '#38d6f5';
    ctx.lineWidth = 1.5;
    this.ellipse(g, 12);
    ctx.stroke();
    if (h.path.length) {
      ctx.save();
      ctx.strokeStyle = 'rgba(56,214,245,0.4)';
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(g.x, g.y);
      for (const t of h.path) {
        const c = tileCenter(map, t);
        const q = P.project(c.x, c.y, this.gz(c.x, c.y) + 0.5);
        ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (!debug || h.kind !== 'soldier') return;
    const sq = state.squads.find((s) => s.id === h.squadId);
    ctx.save();
    for (const b of sq?.board ?? []) {
      ctx.strokeStyle = b.kind === 'threat' ? '#ff4f6d' : b.kind === 'help' ? '#ffffff' : '#4cff50';
      ctx.setLineDash([2, 3]);
      this.ellipse(P.project(b.x, b.y, 0.5), b.kind === 'threat' ? 4 * TILE : 10);
      ctx.stroke();
    }
    ctx.restore();
    const head = P.project(p.x, p.y, 10);
    const entries = Object.entries(h.scores).sort((a, b) => b[1] - a[1]);
    ctx.font = '11px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const lh = 13.5;
    const top = head.y - 16 - entries.length * lh;
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(head.x + 12, top - lh / 2, 100, entries.length * lh + 4);
    entries.forEach(([k, v], i) => {
      ctx.fillStyle = k === h.action ? '#f0b443' : '#e6edf5';
      ctx.fillText(`${k.padEnd(8)} ${v.toFixed(2)}`, head.x + 16, top + i * lh);
    });
    ctx.textAlign = 'center';
    void zoom;
  }
}

function quad(p0: { x: number; y: number }, p1: { x: number; y: number }, p2: { x: number; y: number }, p3: { x: number; y: number }, u: number, v: number) {
  const tx = p0.x + (p1.x - p0.x) * u;
  const ty = p0.y + (p1.y - p0.y) * u;
  const bx = p3.x + (p2.x - p3.x) * u;
  const by = p3.y + (p2.y - p3.y) * u;
  return { x: tx + (bx - tx) * v, y: ty + (by - ty) * v };
}

