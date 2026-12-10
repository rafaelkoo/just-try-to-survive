import { Rng } from './rng';

// Map is generated from the run's seed (+ map kind), so saves only store those.
export const TILE = 16; // world units (and base pixels) per tile

export const enum T {
  Road = 0,
  Building = 1,
  Park = 2,
  Water = 3,
}

/** grid: the original city · river: a river cuts the city, only some bridges · suburb: houses and parks, few key places */
export type MapKind = 'grid' | 'river' | 'suburb' | 'real';

export const MAP_LABEL: Record<MapKind, string> = {
  grid: '🏙 市中心',
  river: '🌉 河畔城',
  suburb: '🏡 郊區',
  real: '🗺 真實地圖',
};

export const MAP_DESC: Record<MapKind, string> = {
  grid: '標準城市，街道四通八達。',
  river: '一條河將城市切開，只有幾條橋。橋頭係兵家必爭之地。',
  suburb: '多民居、多公園，但超市、警署、醫院各得一間，物資要靠搜屋。',
  real: '打個地名（例如旺角），用 OpenStreetMap 嘅真實街道同大廈。要上網下載一次，之後離線都玩得。',
};

export type PlaceKind = 'supermarket' | 'police' | 'hospital' | 'house';

export interface Place {
  id: number;
  kind: PlaceKind;
  name: string;
  // tile rect
  x: number;
  y: number;
  w: number;
  h: number;
  /** road tile just below the building — where units stand to search it */
  door: number;
  /** storeys, when the map knows them (a real-city map); otherwise worked out from the position */
  floors?: number;
  /** real maps: the footprint's bounding box (the base's land goes round this, not the inner rectangle) */
  land?: { x: number; y: number; w: number; h: number };
  /** real maps: every tile of the rectangle can key a room (and narrow buildings count) */
  full?: boolean;
  /** real maps: ground the footprint covers, in tiles (16 m² each); rooms, beds and the dead inside go by it */
  area?: number;
}

/** Floors of a building (2–6): key buildings fixed, homes from a hash of where they stand. One workplace per floor. */
const KEY_FLOORS: Partial<Record<PlaceKind, number>> = { supermarket: 2, police: 4, hospital: 6 };
export function placeFloors(p: Place): number {
  if (p.floors) return p.floors;
  const k = KEY_FLOORS[p.kind];
  if (k) return k;
  let h = (p.x * 73856093) ^ (p.y * 19349663) ^ (p.id * 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h = (h ^ (h >>> 15)) >>> 0;
  // ordinary blocks: 2–12 storeys; about one in twelve is a tower of 20–28.
  // (Built up from the old 2–6 so that a building in an older save is never shorter than it was.)
  const low = 2 + (h % 5);
  if ((h >>> 7) % 12 === 0) return 20 + ((h >>> 11) % 9);
  return low + ((h >>> 3) % 7);
}

/** Tiles of floor space one workplace needs (a 7×7 block → 1 per storey). */
export const ROOM_AREA = 25;
/** Workplaces a building can hold: storeys × how many fit on each storey's footprint.
 * Capped by the tiles inside its footprint (each room is keyed by one of them). */
export function placeRooms(p: Place): number {
  return Math.min(p.full ? p.w * p.h : (p.w - 2) * (p.h - 2), Math.max(1, Math.floor(placeFloors(p) * roomsPerFloor(p))));
}
/** A standard block's footprint (7×7 tiles): one workplace and six beds per storey. Real buildings scale from it. */
export const BLOCK_AREA = 49;
/** Workplaces per storey: 1 on the generated maps' blocks; by ground covered on real maps (a small tenement: one every few storeys). */
export const roomsPerFloor = (p: Place) => (p.area ? p.area / BLOCK_AREA : Math.max(1, Math.floor((p.w * p.h) / ROOM_AREA)));
/** How big a building is next to a standard block (1 on generated maps). */
export const sizeFactor = (p: Place) => (p.area ? p.area / BLOCK_AREA : 1);

/** Real-city maps, converted from OpenStreetMap and kept on the phone; generateMap looks them up by key. */
const REAL = new Map<string, GameMap>();
export function registerRealMap(key: string, m: GameMap) {
  // maps downloaded before footprints' areas were kept: work them out from the outlines
  m.places.forEach((p, i) => {
    const poly = m.real?.polys?.[i];
    if (p.area || !poly) return;
    let a = 0;
    for (let k = 0; k < poly.length; k += 2) {
      const j = (k + 2) % poly.length;
      a += poly[k] * poly[j + 1] - poly[j] * poly[k + 1];
    }
    p.area = Math.max(p.w * p.h, Math.round(Math.abs(a) / 2 / (TILE * TILE)));
  });
  REAL.set(key, m);
}
export const realMap = (key: string) => REAL.get(key);

/**
 * How much bigger a city's threat is than the standard generated map (1 there): by its total floor
 * space (which is also how many people it can end up sheltering). Real high-rise districts: up to 3.
 */
export function mapThreat(m: { kind: MapKind; places: Place[] }): number {
  if (m.kind !== 'real') return 1;
  const space = m.places.reduce((a, p) => a + Math.min(placeFloors(p), 20) * sizeFactor(p), 0);
  return Math.max(1, Math.min(3, Math.sqrt(space / 220)));
}

export interface GameMap {
  kind: MapKind;
  /** real maps: the key they're stored under, and what to draw on the ground */
  realKey?: string;
  real?: import('./osm').RealMapInfo;
  w: number;
  h: number;
  tiles: Uint8Array;
  places: Place[];
  /** generated maps with open country round the town: the town's own rectangle, in tiles (x1 / y1 exclusive) */
  city?: { x0: number; y0: number; x1: number; y1: number };
  /** buildings the player has put up on parks, already counted in `places` (they come last) */
  extra?: number;
}

const BLOCK = 9; // block size incl. road
const ROAD = 2;

const KIND_NAME: Record<PlaceKind, string> = {
  supermarket: '超市',
  police: '警署',
  hospital: '醫院',
  house: '民居',
};

/** `ring`: blocks of open country added on every side of the town (the dead walk in across it). */
export function generateMap(seed: number, kind: MapKind = 'grid', blocksX = 7, blocksY = 9, realKey?: string, ring = 0): GameMap {
  if (kind === 'real') {
    const m = realKey ? REAL.get(realKey) : undefined;
    if (!m) throw new Error(`real map ${realKey} not loaded`);
    // a fresh copy of the tiles: the run may change nothing in them, but keep the stored map pristine
    return { ...m, tiles: new Uint8Array(m.tiles), places: m.places.map((p) => ({ ...p })) };
  }
  // NB: keep the 'grid' path byte-for-byte as before so old saves rebuild the same city
  const rng = new Rng(seed ^ 0x9e3779b9);
  // (the ring is whole blocks wide, so streets, kerbs and lane lines keep their rhythm)
  const off = ring * BLOCK;
  const w = (blocksX + 2 * ring) * BLOCK + ROAD;
  const h = (blocksY + 2 * ring) * BLOCK + ROAD;
  const tiles = new Uint8Array(w * h).fill(T.Road);
  const places: Place[] = [];
  const riverRow = kind === 'river' ? Math.floor(blocksY / 2) : -1;

  // Guarantee at least one of each key place, then fill with houses / parks
  const kinds: PlaceKind[] =
    kind === 'suburb' ? ['supermarket', 'police', 'hospital'] : ['supermarket', 'police', 'hospital', 'supermarket', 'police'];
  const parkChance = kind === 'suburb' ? 0.3 : 0.15;
  const blocks: { bx: number; by: number }[] = [];
  for (let by = 0; by < blocksY; by++) for (let bx = 0; bx < blocksX; bx++) if (by !== riverRow) blocks.push({ bx, by });
  // shuffle
  for (let i = blocks.length - 1; i > 0; i--) {
    const j = rng.int(0, i + 1);
    [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
  }

  const usedNames = new Set<string>();
  const nameFor = (kind: PlaceKind, bx: number, by: number) => {
    const ns = by < blocksY / 3 ? '北' : by > (2 * blocksY) / 3 ? '南' : '';
    const ew = bx < blocksX / 3 ? '西' : bx > (2 * blocksX) / 3 ? '東' : '';
    const district = ns + ew ? `${ns}${ew}區` : '中區';
    const base = `${district}${KIND_NAME[kind]}`;
    let name = base;
    let n = 2;
    while (usedNames.has(name)) name = `${base}${n++}`;
    usedNames.add(name);
    return name;
  };

  blocks.forEach(({ bx, by }, i) => {
    const x0 = off + bx * BLOCK + ROAD;
    const y0 = off + by * BLOCK + ROAD;
    const size = BLOCK - ROAD;
    const isPark = i >= kinds.length && rng.next() < parkChance;
    const fill = isPark ? T.Park : T.Building;
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) tiles[y * w + x] = fill;
    if (isPark) return;
    const kind: PlaceKind = i < kinds.length ? kinds[i] : 'house';
    const door = (y0 + size) * w + (x0 + Math.floor(size / 2));
    places.push({ id: places.length, kind, name: nameFor(kind, bx, by), x: x0, y: y0, w: size, h: size, door });
  });

  if (riverRow >= 0) {
    // the river fills the whole block row; every other north–south street becomes a bridge
    const y0 = off + riverRow * BLOCK + ROAD;
    for (let y = y0; y < y0 + BLOCK - ROAD; y++) {
      for (let x = 0; x < w; x++) {
        const streetCol = Math.floor(x / BLOCK) - ring; // which street column this x belongs to, if on a street
        const onStreet = x % BLOCK < ROAD;
        const bridge = onStreet && (((streetCol % 2) + 2) % 2 === 1 || x < off || x >= w - off);
        if (!bridge) tiles[y * w + x] = T.Water;
      }
    }
  }

  return { kind, w, h, tiles, places, ...(ring ? { city: { x0: off, y0: off, x1: w - off, y1: h - off } } : {}) };
}

export function tileAt(map: GameMap, wx: number, wy: number): T {
  const tx = Math.floor(wx / TILE);
  const ty = Math.floor(wy / TILE);
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return T.Building;
  return map.tiles[ty * map.w + tx] as T;
}
