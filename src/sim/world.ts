import { Rng } from './rng';
import { GameMap, TILE, T, generateMap, isWalkable } from './map';

// Layer 0: placeholder "walkers" so speed / camera / save can be tested.
// Layer 1 replaces them with soldiers, civilians and zombies.

export const TICKS_PER_SECOND = 10; // sim ticks per real second at 1x
export const GAME_MINUTES_PER_TICK = 1; // 1x → a game day every 144 s
export const SAVE_VERSION = 1;

export interface Walker {
  id: number;
  x: number;
  y: number;
  px: number; // previous position, for render interpolation
  py: number;
  tx: number; // target
  ty: number;
  speed: number; // world units per tick
}

export interface WorldState {
  version: number;
  seed: number;
  tick: number;
  rng: number;
  walkers: Walker[];
}

export interface World {
  state: WorldState;
  map: GameMap;
  rng: Rng;
}

export function newWorld(seed: number): World {
  const map = generateMap(seed);
  const rng = new Rng(seed);
  const state: WorldState = { version: SAVE_VERSION, seed, tick: 0, rng: 0, walkers: [] };
  const world: World = { state, map, rng };
  for (let i = 0; i < 24; i++) {
    const p = randomRoadPoint(world);
    state.walkers.push({ id: i, x: p.x, y: p.y, px: p.x, py: p.y, tx: p.x, ty: p.y, speed: 1 + rng.next() * 1.5 });
  }
  state.rng = rng.state;
  return world;
}

export function loadWorld(state: WorldState): World {
  return { state, map: generateMap(state.seed), rng: new Rng(state.rng) };
}

export function step(world: World): void {
  const { state, map, rng } = world;
  state.tick++;
  for (const w of state.walkers) {
    w.px = w.x;
    w.py = w.y;
    const dx = w.tx - w.x;
    const dy = w.ty - w.y;
    const d = Math.hypot(dx, dy);
    if (d < w.speed) {
      const p = randomRoadPointNear(world, w.x, w.y);
      w.tx = p.x;
      w.ty = p.y;
      continue;
    }
    const nx = w.x + (dx / d) * w.speed;
    const ny = w.y + (dy / d) * w.speed;
    if (isWalkable(map, nx, ny)) {
      w.x = nx;
      w.y = ny;
    } else {
      // blocked: slide along one axis, else pick a new target
      if (isWalkable(map, nx, w.y)) w.x = nx;
      else if (isWalkable(map, w.x, ny)) w.y = ny;
      else {
        const p = randomRoadPointNear(world, w.x, w.y);
        w.tx = p.x;
        w.ty = p.y;
      }
    }
  }
  state.rng = rng.state;
}

function randomRoadPoint(world: World) {
  const { map, rng } = world;
  for (;;) {
    const tx = rng.int(0, map.w);
    const ty = rng.int(0, map.h);
    if (map.tiles[ty * map.w + tx] === T.Road) return { x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE };
  }
}

function randomRoadPointNear(world: World, x: number, y: number) {
  const { map, rng } = world;
  const cx = Math.floor(x / TILE);
  const cy = Math.floor(y / TILE);
  for (let i = 0; i < 40; i++) {
    const tx = cx + rng.int(-10, 11);
    const ty = cy + rng.int(-10, 11);
    if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) continue;
    // same row or column keeps walkers on the street grid
    if (tx !== cx && ty !== cy) continue;
    if (map.tiles[ty * map.w + tx] === T.Road) return { x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE };
  }
  return randomRoadPoint(world);
}

export function gameClock(tick: number): { day: number; hh: string; mm: string } {
  const minutes = tick * GAME_MINUTES_PER_TICK + 8 * 60; // run starts day 1, 08:00
  const day = Math.floor(minutes / 1440) + 1;
  const m = minutes % 1440;
  return { day, hh: String(Math.floor(m / 60)).padStart(2, '0'), mm: String(m % 60).padStart(2, '0') };
}
