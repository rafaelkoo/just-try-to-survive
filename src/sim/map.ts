import { Rng } from './rng';

// Map is generated from the run's seed, so saves only store the seed.
export const TILE = 16; // world units (and base pixels) per tile

export const enum T {
  Road = 0,
  Building = 1,
  Park = 2,
}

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
}

export interface GameMap {
  w: number;
  h: number;
  tiles: Uint8Array;
  places: Place[];
}

const BLOCK = 9; // block size incl. road
const ROAD = 2;

const KIND_NAME: Record<PlaceKind, string> = {
  supermarket: '超市',
  police: '警署',
  hospital: '醫院',
  house: '民居',
};

export function generateMap(seed: number, blocksX = 7, blocksY = 9): GameMap {
  const rng = new Rng(seed ^ 0x9e3779b9);
  const w = blocksX * BLOCK + ROAD;
  const h = blocksY * BLOCK + ROAD;
  const tiles = new Uint8Array(w * h).fill(T.Road);
  const places: Place[] = [];

  // Guarantee at least one of each key place, then fill with houses / parks
  const kinds: PlaceKind[] = ['supermarket', 'police', 'hospital', 'supermarket', 'police'];
  const blocks: { bx: number; by: number }[] = [];
  for (let by = 0; by < blocksY; by++) for (let bx = 0; bx < blocksX; bx++) blocks.push({ bx, by });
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
    const x0 = bx * BLOCK + ROAD;
    const y0 = by * BLOCK + ROAD;
    const size = BLOCK - ROAD;
    const isPark = i >= kinds.length && rng.next() < 0.15;
    const fill = isPark ? T.Park : T.Building;
    for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) tiles[y * w + x] = fill;
    if (isPark) return;
    const kind: PlaceKind = i < kinds.length ? kinds[i] : 'house';
    const door = (y0 + size) * w + (x0 + Math.floor(size / 2));
    places.push({ id: places.length, kind, name: nameFor(kind, bx, by), x: x0, y: y0, w: size, h: size, door });
  });

  return { w, h, tiles, places };
}

export function tileAt(map: GameMap, wx: number, wy: number): T {
  const tx = Math.floor(wx / TILE);
  const ty = Math.floor(wy / TILE);
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return T.Building;
  return map.tiles[ty * map.w + tx] as T;
}

export function isWalkable(map: GameMap, wx: number, wy: number): boolean {
  return tileAt(map, wx, wy) !== T.Building;
}
