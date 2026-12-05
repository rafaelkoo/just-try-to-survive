import { GameMap, PlaceKind, TILE, T } from '../sim/map';
import { World } from '../sim/world';
import { Camera } from '../ui/camera';

const COLORS = {
  road: '#23282b',
  roadLine: '#2e3438',
  building: '#3a3f3c',
  buildingEdge: '#4a504c',
  park: '#2c3a2e',
  walker: '#d9a441',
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

  /** Map never changes in layer 0, so draw it once into an offscreen canvas. */
  buildMapLayer(map: GameMap) {
    const c = document.createElement('canvas');
    c.width = map.w * TILE;
    c.height = map.h * TILE;
    const g = c.getContext('2d')!;
    g.fillStyle = COLORS.road;
    g.fillRect(0, 0, c.width, c.height);

    for (let y = 0; y < map.h; y++) {
      for (let x = 0; x < map.w; x++) {
        const t = map.tiles[y * map.w + x];
        if (t === T.Park) {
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
      if (p.kind !== 'house') {
        g.font = '28px system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillStyle = PLACE_COLOR[p.kind];
        g.fillText(PLACE_ICON[p.kind], px + pw / 2, py + ph / 2 - 10);
        g.font = '600 13px system-ui, sans-serif';
        g.fillStyle = '#e6e2d8';
        g.fillText(p.name, px + pw / 2, py + ph / 2 + 20);
      }
    }
    this.mapLayer = c;
  }

  draw(world: World, cam: Camera, alpha: number) {
    const { ctx, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0e1113';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // world → screen: translate to screen centre, zoom, then move by camera
    const s = cam.zoom * dpr;
    ctx.setTransform(s, 0, 0, s, this.canvas.width / 2 - cam.x * s, this.canvas.height / 2 - cam.y * s);
    ctx.imageSmoothingEnabled = cam.zoom < 1;
    if (this.mapLayer) ctx.drawImage(this.mapLayer, 0, 0);

    ctx.fillStyle = COLORS.walker;
    for (const w of world.state.walkers) {
      const x = w.px + (w.x - w.px) * alpha;
      const y = w.py + (w.y - w.py) * alpha;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
