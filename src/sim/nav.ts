import { GameMap, TILE, T } from './map';

// Grid navigation on tiles. Roads and parks are walkable, buildings are not.

export const walkableTile = (map: GameMap, i: number) => map.tiles[i] === T.Road || map.tiles[i] === T.Park;

/** Walkable world point. Outside the map counts as a wall (tileIndex clamps, so check bounds first). */
export function walkableAt(map: GameMap, wx: number, wy: number): boolean {
  if (wx < 0 || wy < 0 || wx >= map.w * TILE || wy >= map.h * TILE) return false;
  return walkableTile(map, tileIndex(map, wx, wy));
}

export function tileIndex(map: GameMap, wx: number, wy: number): number {
  const tx = Math.min(map.w - 1, Math.max(0, Math.floor(wx / TILE)));
  const ty = Math.min(map.h - 1, Math.max(0, Math.floor(wy / TILE)));
  return ty * map.w + tx;
}

export const tileCenter = (map: GameMap, i: number) => ({
  x: ((i % map.w) + 0.5) * TILE,
  y: (Math.floor(i / map.w) + 0.5) * TILE,
});

/** Nearest walkable tile to a world point (spiral search). */
export function nearestWalkable(map: GameMap, wx: number, wy: number): number {
  const start = tileIndex(map, wx, wy);
  if (walkableTile(map, start)) return start;
  const sx = start % map.w;
  const sy = Math.floor(start / map.w);
  for (let r = 1; r < 12; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = sx + dx;
        const y = sy + dy;
        if (x < 0 || y < 0 || x >= map.w || y >= map.h) continue;
        const i = y * map.w + x;
        if (walkableTile(map, i)) return i;
      }
    }
  }
  return start;
}

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

// Path search scratch space, kept between calls (a fresh pair of map-sized arrays for every path was a good
// part of the cost once a few hundred people were walking about).
interface NavCache {
  ver: number; // the map's building count when the fields below were made (a new block changes the streets)
  step: Int32Array; // work buffer: the neighbour one tile nearer the goal
  seen: Int32Array; // which search last touched a tile
  queue: Int32Array;
  gen: number;
  asked: Map<number, number>; // goals asked for once already
  fields: Map<number, Int32Array>; // whole-map `step` tables for goals many people walk to (doors, mostly)
}
const navCaches = new WeakMap<GameMap, NavCache>();
const FIELDS_KEPT = 96;

/**
 * Shortest path of tile indices from start (excluded) to goal (included). Empty if unreachable.
 * Searched outward from the goal, so a goal that keeps being asked for (a door half the zone works behind)
 * gets its whole-map table kept and later walkers just read their way along it. Kept table or fresh search,
 * the path is the same one.
 */
export function findPath(map: GameMap, from: number, to: number): number[] {
  if (from === to) return [];
  if (!walkableTile(map, to)) return [];
  const size = map.w * map.h;
  let c = navCaches.get(map);
  if (!c || c.step.length !== size) {
    c = { ver: map.places.length, step: new Int32Array(size), seen: new Int32Array(size), queue: new Int32Array(size), gen: 0, asked: new Map(), fields: new Map() };
    navCaches.set(map, c);
  }
  if (c.ver !== map.places.length) {
    c.ver = map.places.length;
    c.asked.clear();
    c.fields.clear();
  }
  let step = c.fields.get(to);
  // (someone pushed into a doorway starts on a tile that is in no kept table: search afresh for them)
  if (step && step[from] === -1 && !walkableTile(map, from)) step = undefined;
  else if (!step && (c.asked.get(to) ?? 0) >= 1) {
    // second time of asking: search the whole map from this goal and keep the table
    const tail = search(map, c, -1, to);
    step = new Int32Array(size).fill(-1);
    for (let i = 0; i < tail; i++) step[c.queue[i]] = c.step[c.queue[i]];
    if (c.fields.size >= FIELDS_KEPT) c.fields.delete(c.fields.keys().next().value!);
    c.fields.set(to, step);
    if (step[from] === -1 && !walkableTile(map, from)) step = undefined;
  } else if (!step) {
    if (c.asked.size > 4000) c.asked.clear();
    c.asked.set(to, 1);
  }
  if (!step) {
    if (search(map, c, from, to) < 0) return [];
    step = c.step;
  } else if (step[from] === -1) return [];
  const path: number[] = [];
  for (let t = from; t !== to; ) path.push((t = step[t]));
  return path;
}

/** Breadth-first from the goal, filling c.step. With a start: stops there (−1 if it can't be reached).
 *  Without (−1): covers every tile that can reach the goal and returns how many (they are c.queue[0..n)). */
function search(map: GameMap, c: NavCache, from: number, to: number): number {
  const { seen, queue, step } = c;
  const w = map.w, h = map.h, tiles = map.tiles;
  const gen = ++c.gen;
  let head = 0, tail = 0;
  queue[tail++] = to;
  seen[to] = gen;
  step[to] = to;
  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % w;
    const cy = (cur - cx) / w;
    for (let d = 0; d < 4; d++) {
      const nx = cx + (d === 0 ? 1 : d === 1 ? -1 : 0);
      const ny = cy + (d === 2 ? 1 : d === 3 ? -1 : 0);
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const n = ny * w + nx;
      if (seen[n] === gen) continue;
      const t = tiles[n];
      if (n === from) {
        step[n] = cur;
        return tail;
      }
      if (t !== T.Road && t !== T.Park) continue;
      seen[n] = gen;
      step[n] = cur;
      queue[tail++] = n;
    }
  }
  return from < 0 ? tail : -1;
}

/**
 * Flow field: BFS distance (in tiles) from every human's tile.
 * Every zombie reads it — one BFS for the whole horde instead of one A* each.
 */
export class FlowField {
  dist: Int16Array;
  constructor(private map: GameMap) {
    this.dist = new Int16Array(map.w * map.h).fill(-1);
  }

  build(sources: number[]) {
    const { map, dist } = this;
    dist.fill(-1);
    const queue = new Int32Array(map.w * map.h);
    let head = 0;
    let tail = 0;
    for (const s of sources) {
      if (dist[s] === 0) continue;
      dist[s] = 0;
      queue[tail++] = s;
    }
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % map.w;
      const cy = (cur - cx) / map.w;
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
        const n = ny * map.w + nx;
        if (dist[n] !== -1 || !walkableTile(map, n)) continue;
        dist[n] = dist[cur] + 1;
        queue[tail++] = n;
      }
    }
  }

  /** Neighbour tile one step closer to a human, or -1. */
  next(i: number): number {
    const { map, dist } = this;
    const d = dist[i];
    if (d <= 0) return -1;
    const cx = i % map.w;
    const cy = (i - cx) / map.w;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
      const n = ny * map.w + nx;
      if (dist[n] === d - 1) return n;
    }
    return -1;
  }
}
