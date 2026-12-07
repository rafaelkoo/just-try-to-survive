// Real-city maps from OpenStreetMap (like Infection Free Zone): building footprints, roads,
// parks and water inside a box around a point, turned into the game's tile grid.
//
//  • 1 tile = 4 m. Buildings keep their real footprints (every tile inside one is solid) and are
//    drawn as their real outlines; streets and footpaths are carved open so the city stays connected.
//    The largest rectangle inside a footprint carries its rooms and roof markings; its door is the
//    nearest street tile. Buildings no street reaches stay as scenery.
//  • Coastlines become sea.
//  • Everything that isn't a building or water is walkable ground; roads are drawn on top
//    (with their real names, which also name the buildings on them).
//  • Kinds come from tags and points of interest: supermarkets / convenience stores, police,
//    hospitals / clinics; storeys from building:levels or height (Hong Kong towers keep their 40+).
import { T, GameMap, Place, PlaceKind } from './map';

export const TILE_M = 4;

export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  tags?: Record<string, string>;
  members?: { type: string; ref: number; role: string }[];
}
export interface OsmData {
  elements: OsmElement[];
}

export interface RealRoad {
  /** world units (tile × 16), flat [x0, y0, x1, y1, …] */
  pts: number[];
  /** width in tiles */
  w: number;
  name?: string;
  major: boolean;
}

export interface RealMapInfo {
  name: string;
  lat: number;
  lon: number;
  roads: RealRoad[];
  /** real footprint of each place (world units, flat x,y list), same order as map.places */
  polys: number[][];
  /** buildings too small or cut off to be used: drawn, solid, but not places */
  scenery: { poly: number[]; floors: number }[];
}

const ROAD_W: Record<string, number> = {
  motorway: 4, trunk: 4, primary: 4, secondary: 3, tertiary: 3, residential: 2, unclassified: 2, living_street: 2,
  service: 1.5, pedestrian: 2, footway: 1, path: 1, steps: 1, cycleway: 1,
};
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

const KIND_NAME: Record<PlaceKind, string> = { supermarket: '超市', police: '警署', hospital: '醫院', house: '民居' };

const zhName = (t?: Record<string, string>) => t?.['name:zh-Hant'] ?? t?.['name:zh'] ?? t?.['name:yue'] ?? t?.name;

function kindFromTags(t?: Record<string, string>): PlaceKind | undefined {
  if (!t) return undefined;
  if (t.amenity === 'police') return 'police';
  if (t.amenity === 'hospital' || t.amenity === 'clinic' || t.amenity === 'doctors' || t.healthcare || t.building === 'hospital') return 'hospital';
  if (t.shop && /^(supermarket|convenience|grocery|greengrocer|department_store|general)$/.test(t.shop)) return 'supermarket';
  if (t.building === 'supermarket' || t.building === 'retail') return t.building === 'supermarket' ? 'supermarket' : undefined;
  return undefined;
}

function floorsFromTags(t: Record<string, string> | undefined, id: number): number {
  const lv = parseFloat(t?.['building:levels'] ?? '');
  if (lv > 0) return Math.min(80, Math.round(lv));
  const h = parseFloat(t?.height ?? '');
  if (h > 0) return Math.min(80, Math.max(1, Math.round(h / 3.2)));
  // unknown: low for houses / sheds, mid-rise otherwise
  const b = t?.building ?? 'yes';
  if (/^(house|detached|bungalow|shed|garage|hut|kiosk|roof)$/.test(b)) return 1 + (id % 2);
  return 3 + (id % 6);
}

/**
 * Convert Overpass JSON around (lat, lon) into a game map of widthM × heightM metres.
 * Pure: the same data always gives the same map (saves keep only the converted map).
 */
export function osmToGameMap(data: OsmData, lat0: number, lon0: number, widthM: number, heightM: number, areaName: string): { map: GameMap; info: RealMapInfo } {
  const W = Math.round(widthM / TILE_M);
  const H = Math.round(heightM / TILE_M);
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320;
  const ky = 110540;
  // lat/lon → tile coordinates (y grows southwards)
  const toT = (lat: number, lon: number): [number, number] => [((lon - lon0) * kx + widthM / 2) / TILE_M, ((lat0 - lat) * ky + heightM / 2) / TILE_M];

  const nodes = new Map<number, [number, number]>();
  for (const e of data.elements) if (e.type === 'node' && e.lat !== undefined && e.lon !== undefined) nodes.set(e.id, toT(e.lat, e.lon));
  const wayPts = (e: OsmElement) => (e.nodes ?? []).map((n) => nodes.get(n)).filter((p): p is [number, number] => !!p);

  const tiles = new Uint8Array(W * H).fill(T.Road);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;

  /** Tiles whose centres are inside the polygon (scanline). */
  const fillPoly = (pts: [number, number][], each: (i: number) => void) => {
    if (pts.length < 3) return;
    let y0 = Infinity, y1 = -Infinity;
    for (const [, y] of pts) (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
    for (let ty = Math.max(0, Math.floor(y0)); ty <= Math.min(H - 1, Math.ceil(y1)); ty++) {
      const cy = ty + 0.5;
      const xs: number[] = [];
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i];
        const [xj, yj] = pts[j];
        if (yi > cy !== yj > cy) xs.push(xi + ((cy - yi) / (yj - yi)) * (xj - xi));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let tx = Math.max(0, Math.ceil(xs[k] - 0.5)); tx <= Math.min(W - 1, Math.floor(xs[k + 1] - 0.5)); tx++) each(ty * W + tx);
      }
    }
  };

  const closed = (e: OsmElement) => !!e.nodes && e.nodes.length > 3 && e.nodes[0] === e.nodes[e.nodes.length - 1];

  // 1. water and parks
  for (const e of data.elements) {
    if (e.type !== 'way' || !closed(e) || !e.tags) continue;
    const t = e.tags;
    const water = t.natural === 'water' || t.landuse === 'reservoir' || t.waterway === 'riverbank' || t.landuse === 'basin';
    const park = /^(park|garden|playground|pitch|recreation_ground)$/.test(t.leisure ?? '') || /^(grass|recreation_ground|village_green)$/.test(t.landuse ?? '');
    if (water) fillPoly(wayPts(e), (i) => (tiles[i] = T.Water));
    else if (park) fillPoly(wayPts(e), (i) => tiles[i] !== T.Water && (tiles[i] = T.Park));
  }

  // 1b. the sea: OSM coastlines are lines with the land on their left. Rasterise them as a barrier,
  // then flood from just off their right-hand side.
  const line = (x0: number, y0: number, x1: number, y1: number, each: (i: number) => void) => {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3));
    for (let k = 0; k <= n; k++) {
      const x = Math.floor(x0 + ((x1 - x0) * k) / n), y = Math.floor(y0 + ((y1 - y0) * k) / n);
      if (inside(x, y)) each(y * W + x);
    }
  };
  const coast = new Uint8Array(W * H);
  const seeds: number[] = [];
  for (const e of data.elements) {
    if (e.type !== 'way' || e.tags?.natural !== 'coastline') continue;
    const pts = wayPts(e);
    for (let k = 0; k + 1 < pts.length; k++) {
      const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
      line(x0, y0, x1, y1, (i) => (coast[i] = 1));
      const len = Math.hypot(x1 - x0, y1 - y0) || 1;
      const sx = Math.floor((x0 + x1) / 2 + (-(y1 - y0) / len) * 1.6), sy = Math.floor((y0 + y1) / 2 + ((x1 - x0) / len) * 1.6);
      if (inside(sx, sy)) seeds.push(sy * W + sx);
    }
  }
  if (seeds.length) {
    const sea = new Uint8Array(W * H);
    const q = seeds.filter((i) => !coast[i]);
    for (const i of q) sea[i] = 1;
    let n = 0;
    while (q.length) {
      const i = q.pop()!;
      n++;
      const x = i % W, y = Math.floor(i / W);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!inside(nx, ny)) continue;
        const j = ny * W + nx;
        if (!sea[j] && !coast[j]) (sea[j] = 1), q.push(j);
      }
    }
    if (n < W * H * 0.85) for (let i = 0; i < W * H; i++) if (sea[i]) tiles[i] = T.Water; // (more than that: the line leaked, ignore it)
  }

  // 2. buildings keep their real footprints: every tile whose centre is inside one is solid (largest first)
  type B = { e: OsmElement; cells: number[]; pts: [number, number][] };
  const bs: B[] = [];
  const wayById = new Map<number, OsmElement>();
  for (const e of data.elements) if (e.type === 'way') wayById.set(e.id, e);
  const asBuildings: OsmElement[] = [...data.elements];
  for (const r of data.elements) {
    if (r.type !== 'relation' || !r.tags?.building) continue;
    for (const m of r.members ?? []) {
      const w = m.type === 'way' && m.role === 'outer' ? wayById.get(m.ref) : undefined;
      if (w && !w.tags?.building) asBuildings.push({ ...w, tags: { ...r.tags, ...w.tags } });
    }
  }
  for (const e of asBuildings) {
    if (e.type !== 'way' || !closed(e) || !e.tags?.building || e.tags.building === 'roof' || e.tags.layer?.startsWith('-')) continue;
    const pts = wayPts(e);
    const cells: number[] = [];
    fillPoly(pts, (i) => cells.push(i));
    if (cells.length >= 2) bs.push({ e, cells, pts });
  }
  bs.sort((a, b) => b.cells.length - a.cells.length);
  const owner = new Int32Array(W * H).fill(-1);
  bs.forEach((b, k) => {
    for (const i of b.cells) if (owner[i] < 0) (owner[i] = k), (tiles[i] = T.Building);
  });

  // 3. streets and footpaths stay open: their centre lines are carved through anything rasterised over them
  const isRoad = (e: OsmElement) => {
    const t = e.tags;
    if (e.type !== 'way' || !t?.highway || !(t.highway in ROAD_W)) return false;
    return !(t.bridge === 'yes' || t.tunnel || t.indoor || t.covered === 'yes' || t.level || (t.layer && t.layer !== '0'));
  };
  for (const e of data.elements) {
    if (!isRoad(e)) continue;
    const pts = wayPts(e);
    for (let k = 0; k + 1 < pts.length; k++)
      line(pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1], (i) => {
        owner[i] = -1;
        if (tiles[i] === T.Building) tiles[i] = T.Road;
      });
  }

  // 4. one connected walkable area: keep the biggest, the rest is blocked ground
  const walk = (i: number) => tiles[i] === T.Road || tiles[i] === T.Park;
  const comp = new Int32Array(W * H).fill(-1);
  let bestC = -1, bestN = 0, c = 0;
  for (let s0 = 0; s0 < W * H; s0++) {
    if (!walk(s0) || comp[s0] >= 0) continue;
    let n = 0;
    const q = [s0];
    comp[s0] = c;
    while (q.length) {
      const i = q.pop()!;
      n++;
      const x = i % W, y = Math.floor(i / W);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!inside(nx, ny)) continue;
        const j = ny * W + nx;
        if (walk(j) && comp[j] < 0) (comp[j] = c), q.push(j);
      }
    }
    if (n > bestN) (bestN = n), (bestC = c);
    c++;
  }
  for (let i = 0; i < W * H; i++) if (walk(i) && comp[i] !== bestC) tiles[i] = T.Building;

  // 4b. each building: its inner rectangle (for rooms and the roof), its bounding box (the land), a door on the street
  const kept: Place[] = [];
  const keptMeta: { tags?: Record<string, string>; id: number }[] = [];
  const polys: number[][] = [];
  const scenery: { poly: number[]; floors: number }[] = [];
  const cellsOf: number[][] = bs.map(() => []);
  for (let i = 0; i < W * H; i++) if (owner[i] >= 0) cellsOf[owner[i]].push(i);
  bs.forEach((b, k) => {
    const poly = b.pts.slice(0, -1).flatMap(([x, y]) => [x * 16, y * 16]);
    const floors = floorsFromTags(b.e.tags, b.e.id);
    const cells = cellsOf[k];
    const fail = () => {
      if (cells.length) scenery.push({ poly, floors });
    };
    if (cells.length < 4) return fail();
    let minX = W, minY = H, maxX = 0, maxY = 0;
    const own = new Set(cells);
    for (const i of cells) {
      const x = i % W, y = Math.floor(i / W);
      (minX = Math.min(minX, x)), (maxX = Math.max(maxX, x)), (minY = Math.min(minY, y)), (maxY = Math.max(maxY, y));
    }
    const bw = maxX - minX + 1;
    const hist = new Array<number>(bw).fill(0);
    let best = { area: 0, x: 0, y: 0, w: 0, h: 0 };
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) hist[x - minX] = own.has(y * W + x) ? hist[x - minX] + 1 : 0;
      const st: number[] = [];
      for (let j = 0; j <= bw; j++) {
        const hj = j < bw ? hist[j] : 0;
        while (st.length && hist[st[st.length - 1]] >= hj) {
          const top = st.pop()!;
          const height = hist[top];
          const left = st.length ? st[st.length - 1] + 1 : 0;
          const width = j - left;
          if (height >= 2 && width >= 2 && width * height > best.area) best = { area: width * height, x: minX + left, y: y - height + 1, w: width, h: height };
        }
        st.push(j);
      }
    }
    if (!best.area) return fail();
    // door: a reachable street tile touching the footprint, nearest the rectangle (south side a little preferred)
    const cx = best.x + best.w / 2, cy = best.y + best.h / 2;
    let door = -1, dd = Infinity;
    for (const i of cells) {
      const x = i % W, y = Math.floor(i / W);
      for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!inside(nx, ny)) continue;
        const j = ny * W + nx;
        if (!walk(j) || comp[j] !== bestC) continue;
        const d = Math.hypot(nx + 0.5 - cx, ny + 0.5 - cy) - (dy === 1 ? 0.75 : 0);
        if (d < dd) (dd = d), (door = j);
      }
    }
    if (door < 0) return fail();
    kept.push({ id: kept.length, kind: 'house', name: '', x: best.x, y: best.y, w: best.w, h: best.h, door, floors, full: true, area: cells.length, land: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } });
    keptMeta.push({ tags: b.e.tags, id: b.e.id });
    polys.push(poly);
  });

  // 5. roads (drawn on the ground; their names name the buildings along them)
  const roads: RealRoad[] = [];
  for (const e of data.elements) {
    if (!isRoad(e)) continue;
    const hw = e.tags!.highway;
    const pts = wayPts(e);
    if (pts.length < 2) continue;
    roads.push({ pts: pts.flatMap(([x, y]) => [x * 16, y * 16]), w: ROAD_W[hw], name: zhName(e.tags), major: MAJOR.has(hw) });
  }

  // 6. kinds: tags on the building, or a shop / police / clinic point inside it
  keptMeta.forEach((m, i) => {
    const k = kindFromTags(m.tags);
    if (k) kept[i].kind = k;
  });
  for (const e of data.elements) {
    if (e.type !== 'node' || !e.tags) continue;
    const k = kindFromTags(e.tags);
    if (!k) continue;
    const [x, y] = nodes.get(e.id)!;
    let best = -1, bd = 3;
    kept.forEach((p, i) => {
      const dx = Math.max(p.x - x, 0, x - (p.x + p.w));
      const dy = Math.max(p.y - y, 0, y - (p.y + p.h));
      const d = Math.hypot(dx, dy);
      if (d < bd) (bd = d), (best = i);
    });
    if (best >= 0 && (kept[best].kind === 'house' || k === 'police' || k === 'hospital')) {
      kept[best].kind = k;
      if (!zhName(keptMeta[best].tags) && zhName(e.tags)) keptMeta[best] = { ...keptMeta[best], tags: { ...keptMeta[best].tags, name: zhName(e.tags)! } };
    }
  }
  // the game needs somewhere to find food, ammo and medicine: if the area has none, the biggest buildings near the middle stand in
  const cx = W / 2, cy = H / 2;
  const byCentre = kept.map((p, i) => ({ i, d: Math.hypot(p.x + p.w / 2 - cx, p.y + p.h / 2 - cy) - p.w * p.h * 0.05 })).sort((a, b) => a.d - b.d);
  for (const [k, n] of [['supermarket', 2], ['police', 1], ['hospital', 1]] as const) {
    let have = kept.filter((p) => p.kind === k).length;
    for (const { i } of byCentre) {
      if (have >= n) break;
      if (kept[i].kind !== 'house') continue;
      kept[i].kind = k;
      have++;
    }
  }

  // 7. names: the building's own, else "street + kind" (numbered)
  const segs: { x1: number; y1: number; x2: number; y2: number; name: string }[] = [];
  for (const r of roads) if (r.name) for (let k = 0; k + 3 < r.pts.length; k += 2) segs.push({ x1: r.pts[k] / 16, y1: r.pts[k + 1] / 16, x2: r.pts[k + 2] / 16, y2: r.pts[k + 3] / 16, name: r.name });
  const segDist = (px: number, py: number, s: (typeof segs)[number]) => {
    const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
    const t = Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
  };
  const used = new Map<string, number>();
  kept.forEach((p, i) => {
    const own = zhName(keptMeta[i].tags);
    let base = own;
    if (!base) {
      const dx = p.door % W + 0.5, dy = Math.floor(p.door / W) + 0.5;
      let street = '', bd = 12;
      for (const s of segs) {
        const d = segDist(dx, dy, s);
        if (d < bd) (bd = d), (street = s.name);
      }
      base = `${street || areaName}${KIND_NAME[p.kind]}`;
    }
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    p.name = n > 1 ? `${base}${n}` : base;
  });

  return { map: { kind: 'real', w: W, h: H, tiles, places: kept }, info: { name: areaName, lat: lat0, lon: lon0, roads, polys, scenery } };
}

/** The Overpass query for a box around a point. */
export function overpassQuery(lat: number, lon: number, widthM: number, heightM: number) {
  const dLat = heightM / 2 / 110540;
  const dLon = widthM / 2 / (Math.cos((lat * Math.PI) / 180) * 111320);
  const bb = `${(lat - dLat).toFixed(6)},${(lon - dLon).toFixed(6)},${(lat + dLat).toFixed(6)},${(lon + dLon).toFixed(6)}`;
  return `[out:json][timeout:40];(way["building"](${bb});relation["building"](${bb});way["highway"](${bb});way["natural"="water"](${bb});way["natural"="coastline"](${bb});way["landuse"~"^(reservoir|basin|grass|recreation_ground|village_green)$"](${bb});way["leisure"~"^(park|garden|playground|pitch|recreation_ground)$"](${bb});node["amenity"~"^(police|hospital|clinic|doctors)$"](${bb});node["shop"~"^(supermarket|convenience|grocery|greengrocer|department_store|general)$"](${bb});node["healthcare"](${bb}););out body;>;out skel qt;`;
}
