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

/** BFS path of tile indices from start (excluded) to goal (included). Empty if unreachable. */
export function findPath(map: GameMap, from: number, to: number): number[] {
  if (from === to) return [];
  if (!walkableTile(map, to)) return [];
  const prev = new Int32Array(map.w * map.h).fill(-1);
  prev[from] = from;
  const queue = new Int32Array(map.w * map.h);
  let head = 0;
  let tail = 0;
  queue[tail++] = from;
  while (head < tail) {
    const cur = queue[head++];
    if (cur === to) break;
    const cx = cur % map.w;
    const cy = (cur - cx) / map.w;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
      const n = ny * map.w + nx;
      if (prev[n] !== -1 || !walkableTile(map, n)) continue;
      prev[n] = cur;
      queue[tail++] = n;
    }
  }
  if (prev[to] === -1) return [];
  const path: number[] = [];
  for (let c = to; c !== from; c = prev[c]) path.push(c);
  return path.reverse();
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
