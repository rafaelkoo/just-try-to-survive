import { GameMap, PlaceKind, TILE, T } from '../sim/map';
import { tileCenter } from '../sim/nav';
import { World, Human } from '../sim/world';
import { Camera } from '../ui/camera';

const COLORS = {
  road: '#23282b',
  building: '#3a3f3c',
  buildingEdge: '#4a504c',
  park: '#2c3a2e',
  soldier: '#d9a441',
  civilian: '#cfd3cf',
  follower: '#8fd19e',
  walker: '#b8483a',
  runner: '#ff6a4d',
  crate: '#e8c25a',
  marker: '#5b9bd5',
  shot: 'rgba(255, 230, 150, 0.85)',
};

const PLACE_COLOR: Record<PlaceKind, string> = {
  supermarket: '#6fa37a',
  police: '#5b84b1',
  hospital: '#c4553f',
  house: '#4a504c',
};

const PLACE_ICON: Record<PlaceKind, string> = {
  supermarket: '🥫',
  police: '🔫',
  hospital: '✚',
  house: '',
};

export interface DrawOptions {
  selected: number; // human id or -1
  debug: boolean;
  now: number; // ms, for pulsing effects
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private mapLayer: HTMLCanvasElement | null = null;
  private dpr = 1;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D not supported');
    this.ctx = ctx;
  }

  resize(): { w: number; h: number } {
    // cap DPR at 2: sharper than 1, much cheaper than 3 on phones
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    return { w, h };
  }

  /** The map never changes shape, so draw it once into an offscreen canvas. */
  buildMapLayer(map: GameMap) {
    const c = document.createElement('canvas');
    c.width = map.w * TILE;
    c.height = map.h * TILE;
    const g = c.getContext('2d')!;
    g.fillStyle = COLORS.road;
    g.fillRect(0, 0, c.width, c.height);

    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        if (map.tiles[y * map.w + x] === T.Park) {
          g.fillStyle = COLORS.park;
          g.fillRect(x * TILE, y * TILE, TILE, TILE);
        }
      }
    }

    for (const p of map.places) {
      const px = p.x * TILE;
      const py = p.y * TILE;
      const pw = p.w * TILE;
      const ph = p.h * TILE;
      g.fillStyle = COLORS.building;
      g.fillRect(px + 4, py + 4, pw - 8, ph - 8);
      g.strokeStyle = p.kind === 'house' ? COLORS.buildingEdge : PLACE_COLOR[p.kind];
      g.lineWidth = p.kind === 'house' ? 2 : 4;
      g.strokeRect(px + 5, py + 5, pw - 10, ph - 10);
      // door
      const d = tileCenter(map, p.door);
      g.fillStyle = p.kind === 'house' ? COLORS.buildingEdge : PLACE_COLOR[p.kind];
      g.fillRect(d.x - 6, d.y - TILE / 2 - 4, 12, 6);
      if (p.kind !== 'house') {
        g.font = '28px system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = PLACE_COLOR[p.kind];
        g.fillText(PLACE_ICON[p.kind], px + pw / 2, py + ph / 2 - 12);
        g.font = '600 13px system-ui, sans-serif';
        g.fillStyle = '#e6e2d8';
        g.fillText(p.name, px + pw / 2, py + ph / 2 + 16);
      }
    }
    this.mapLayer = c;
  }

  draw(world: World, cam: Camera, alpha: number, opt: DrawOptions) {
    const { ctx, dpr } = this;
    const { state, map } = world;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0e1113';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    const s = cam.zoom * dpr;
    ctx.setTransform(s, 0, 0, s, this.canvas.width / 2 - cam.x * s, this.canvas.height / 2 - cam.y * s);
    ctx.imageSmoothingEnabled = cam.zoom < 1;
    if (this.mapLayer) ctx.drawImage(this.mapLayer, 0, 0);

    const lerp = (a: number, b: number) => a + (b - a) * alpha;

    // supply left in each key place (pips under the name)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    map.places.forEach((p, i) => {
      if (p.kind === 'house') return;
      const st = state.stock[i];
      const n = p.kind === 'supermarket' ? st.food : p.kind === 'police' ? st.ammo : st.med;
      const cx = (p.x + p.w / 2) * TILE;
      const cy = (p.y + p.h / 2) * TILE + 34;
      for (let k = 0; k < 5; k++) {
        ctx.fillStyle = k < n ? PLACE_COLOR[p.kind] : 'rgba(255,255,255,0.08)';
        ctx.fillRect(cx - 24 + k * 10, cy, 7, 7);
      }
    });

    // rally marker
    if (state.marker) {
      const { x, y } = state.marker;
      ctx.strokeStyle = COLORS.marker;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 12 + Math.sin(opt.now / 300) * 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText('🚩', x + 2, y - 14);
    }

    // incoming airdrops: shrinking circle where it will land
    for (const d of state.drops) {
      const left = Math.max(0, d.at - state.tick);
      ctx.strokeStyle = d.what === 'soldier' ? COLORS.soldier : COLORS.crate;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(d.x, d.y, 8 + left * 1.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    for (const c of state.crates) {
      ctx.fillStyle = COLORS.crate;
      ctx.fillRect(c.x - 6, c.y - 6, 12, 12);
      ctx.fillStyle = '#17130a';
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.fillText(c.need === 'food' ? '食' : c.need === 'ammo' ? '彈' : '藥', c.x, c.y + 0.5);
    }

    // shots
    ctx.strokeStyle = COLORS.shot;
    ctx.lineWidth = 1.2;
    for (const sh of world.fx.shots) {
      ctx.beginPath();
      ctx.moveTo(sh.x1, sh.y1);
      ctx.lineTo(sh.x2, sh.y2);
      ctx.stroke();
    }

    // zombies
    for (const z of state.zombies) {
      ctx.fillStyle = z.kind === 'runner' ? COLORS.runner : COLORS.walker;
      ctx.beginPath();
      ctx.arc(lerp(z.px, z.x), lerp(z.py, z.y), z.kind === 'runner' ? 3.6 : 4.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // squads: faint line from each member to the leader, star over the leader
    const byId = new Map(state.humans.map((h) => [h.id, h]));
    for (const q of state.squads) {
      if (q.members.length < 2) continue;
      const leader = byId.get(q.leader);
      if (!leader) continue;
      const lx = lerp(leader.px, leader.x);
      const ly = lerp(leader.py, leader.y);
      ctx.strokeStyle = 'rgba(217, 164, 65, 0.28)';
      ctx.lineWidth = 1;
      for (const id of q.members) {
        const m = byId.get(id);
        if (!m || m === leader) continue;
        ctx.beginPath();
        ctx.moveTo(lerp(m.px, m.x), lerp(m.py, m.y));
        ctx.lineTo(lx, ly);
        ctx.stroke();
      }
      ctx.fillStyle = COLORS.soldier;
      ctx.font = '10px system-ui, sans-serif';
      ctx.fillText('★', lx, ly - 16);
    }

    // people
    let selected: Human | null = null;
    for (const h of state.humans) {
      const x = lerp(h.px, h.x);
      const y = lerp(h.py, h.y);
      if (h.id === opt.selected) selected = h;
      if (h.kind === 'soldier') {
        ctx.fillStyle = COLORS.soldier;
        ctx.beginPath();
        ctx.arc(x, y, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0e1113';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        // hp bar
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(x - 7, y - 11, 14, 3);
        ctx.fillStyle = h.hp > 0.5 ? '#6fa37a' : h.hp > 0.25 ? '#d9a441' : '#c4553f';
        ctx.fillRect(x - 7, y - 11, 14 * Math.max(0, h.hp), 3);
      } else {
        ctx.fillStyle = h.recruited ? COLORS.follower : COLORS.civilian;
        ctx.beginPath();
        ctx.arc(x, y, 3.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (selected) {
      const x = lerp(selected.px, selected.x);
      const y = lerp(selected.py, selected.y);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.stroke();
      // planned route
      if (selected.path.length) {
        ctx.strokeStyle = 'rgba(255,255,255,0.25)';
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (const t of selected.path) {
          const c = tileCenter(map, t);
          ctx.lineTo(c.x, c.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (opt.debug && selected.kind === 'soldier') {
        // what's on this soldier's squad blackboard
        const q = state.squads.find((sq) => sq.id === selected!.squadId);
        for (const b of q?.board ?? []) {
          ctx.strokeStyle = b.kind === 'threat' ? '#ff6a4d' : b.kind === 'help' ? '#ffffff' : COLORS.follower;
          ctx.setLineDash([2, 3]);
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.kind === 'threat' ? 4 * TILE : 10, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        this.drawScores(selected, x, y, cam.zoom);
      }
    }
  }

  /** Debug: every action's score above the selected soldier. */
  private drawScores(h: Human, x: number, y: number, zoom: number) {
    const { ctx } = this;
    const entries = Object.entries(h.scores).sort((a, b) => b[1] - a[1]);
    const size = 11 / zoom;
    ctx.font = `${size}px ui-monospace, monospace`;
    ctx.textAlign = 'left';
    const lineH = size * 1.25;
    const top = y - 16 / zoom - entries.length * lineH;
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(x + 12 / zoom, top - lineH / 2, 92 / zoom, entries.length * lineH + 4 / zoom);
    entries.forEach(([k, v], i) => {
      ctx.fillStyle = k === h.action ? '#d9a441' : '#e6e2d8';
      ctx.fillText(`${k.padEnd(8)} ${v.toFixed(2)}`, x + 16 / zoom, top + i * lineH);
    });
    ctx.textAlign = 'center';
  }
}
