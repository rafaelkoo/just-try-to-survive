// Territory: the base owns whole city blocks. Its land is each owned block plus the
// streets around it; walls go where those streets lead out ("封街口"). Owning two
// neighbouring blocks merges their land, so the base can grow into a big compound.
//
// Walls start as blueprints. Builders (civilians, and idle soldiers) walk over and build
// them piece by piece, paying materials — like villagers in Age of Empires.
import { TILE, GameMap } from './map';
import { tileCenter, tileIndex, walkableTile } from './nav';
import type { World, Barricade } from './world';

export interface Blueprint {
  tile: number;
  kind: 'wall' | 'tower';
  work: number; // done so far
  paid: boolean; // materials taken
  queued?: boolean; // ordered by the player: built first
}

export const BUILD_WORK = { wall: 40, tower: 90 };
export const BUILD_COST = { wall: 1, tower: 8 };
export const STREET = 2; // street width around a block
export const REPAIR_RATE = 1.5; // wall hp per tick for one civilian
export const REPAIR_PER_MATERIAL = 25; // hp repaired per material

/** Owned blocks (map.places indices). */
export const ownedPlaces = (world: World): number[] => {
  const b = world.state.base;
  return b ? (b.places ?? [b.place]) : [];
};

/** A block's land: the block itself and the street ring around it. */
function forEachLandTile(map: GameMap, placeIdx: number, fn: (tile: number) => void) {
  const p = map.places[placeIdx];
  for (let y = p.y - STREET; y < p.y + p.h + STREET; y++) {
    for (let x = p.x - STREET; x < p.x + p.w + STREET; x++) {
      if (x < 0 || y < 0 || x >= map.w || y >= map.h) continue;
      fn(y * map.w + x);
    }
  }
}

/** Rebuild the territory mask (walkable land tiles = 1). */
export function rebuildTerritory(world: World) {
  const { map } = world;
  const mask = new Uint8Array(map.w * map.h);
  for (const i of ownedPlaces(world)) {
    forEachLandTile(map, i, (t) => {
      if (walkableTile(map, t)) mask[t] = 1;
    });
  }
  world.territory = mask;
}

export function insideTerritory(world: World, x: number, y: number): boolean {
  if (!world.state.base || !world.territory) return false;
  if (x < 0 || y < 0 || x >= world.map.w * TILE || y >= world.map.h * TILE) return false;
  return world.territory[tileIndex(world.map, x, y)] === 1;
}

const N4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Land tiles that touch walkable ground outside the land: where the streets lead out. */
export function borderTiles(world: World): number[] {
  const { map } = world;
  const mask = world.territory;
  const out: number[] = [];
  for (let t = 0; t < mask.length; t++) {
    if (!mask[t]) continue;
    const x = t % map.w;
    const y = Math.floor(t / map.w);
    for (const [dx, dy] of N4) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
      const n = ny * map.w + nx;
      if (!mask[n] && walkableTile(map, n)) {
        out.push(t);
        break;
      }
    }
  }
  return out;
}

/**
 * Plan the wall line for the current land. Walls still on the border stay; walls now
 * inside the land are taken down (materials back); missing ones become blueprints.
 * `prebuilt` builds them straight away (airdropped base, old saves).
 */
export function planWalls(world: World, maxHp: number, prebuilt = false): { added: number; removed: number } {
  const { state } = world;
  const base = state.base!;
  const want = new Set(borderTiles(world));
  const keep: Barricade[] = [];
  let removed = 0;
  for (const b of state.barricades) {
    if (want.has(b.tile)) keep.push(b);
    else removed++;
  }
  base.materials = (base.materials ?? 0) + removed * BUILD_COST.wall;
  state.barricades = keep;
  base.blueprints = (base.blueprints ?? []).filter((bp) => bp.kind !== 'wall' || want.has(bp.tile));
  const have = new Set([...keep.map((b) => b.tile), ...base.blueprints.map((b) => b.tile)]);
  let added = 0;
  for (const t of want) {
    if (have.has(t)) continue;
    if (prebuilt) state.barricades.push({ tile: t, hp: maxHp });
    else base.blueprints.push({ tile: t, kind: 'wall', work: 0, paid: false });
    added++;
  }
  return { added, removed };
}

/** Walls standing vs planned: used to decide whether the compound is "closed". */
export function wallCoverage(world: World): number {
  const b = world.state.base;
  if (!b) return 0;
  const standing = world.state.barricades.filter((w) => w.hp > 0).length;
  const planned = world.state.barricades.length + (b.blueprints ?? []).filter((p) => p.kind === 'wall').length;
  return planned ? standing / planned : 0;
}

/** Next-door blocks: their land touches ours. Best useful + central first. */
export function annexCandidates(world: World): number[] {
  const { map } = world;
  const owned = new Set(ownedPlaces(world));
  const mask = world.territory;
  const out: number[] = [];
  map.places.forEach((_p, i) => {
    if (owned.has(i)) return;
    let touches = false;
    forEachLandTile(map, i, (t) => {
      if (mask[t]) touches = true;
    });
    if (touches) out.push(i);
  });
  return out;
}

/** A random land tile, for civilians to stand on while they work. */
export function spotInTerritory(world: World): number {
  const { rng } = world;
  const mask = world.territory;
  for (let i = 0; i < 30; i++) {
    const t = rng.int(0, mask.length);
    if (mask[t]) return t;
  }
  return world.state.base!.door;
}

/** Where to put a new tower: on the land, next to a wall, spread out from other towers. */
export function towerSite(world: World): number {
  const { map, state } = world;
  const base = state.base!;
  const mask = world.territory;
  const taken = new Set([...(base.towers ?? []).map((t) => t.tile), ...(base.blueprints ?? []).map((b) => b.tile)]);
  const walls = [...state.barricades.map((b) => b.tile), ...(base.blueprints ?? []).filter((b) => b.kind === 'wall').map((b) => b.tile)];
  const wallSet = new Set(walls);
  let best = -1;
  let bestScore = -Infinity;
  for (let t = 0; t < mask.length; t++) {
    if (!mask[t] || taken.has(t) || wallSet.has(t)) continue;
    const x = t % map.w;
    const y = Math.floor(t / map.w);
    let nearWall = false;
    for (const w of walls) if (Math.max(Math.abs((w % map.w) - x), Math.abs(Math.floor(w / map.w) - y)) <= 1) nearWall = true;
    if (!nearWall) continue;
    let spread = 99;
    for (const o of taken) spread = Math.min(spread, Math.max(Math.abs((o % map.w) - x), Math.abs(Math.floor(o / map.w) - y)));
    if (spread > bestScore) {
      bestScore = spread;
      best = t;
    }
  }
  return best;
}

/** Closest piece of work for a builder: player-queued first, then blueprints, then damaged walls. */
export function nextJobFor(world: World, x: number, y: number, maxHp: number): { tile: number; kind: 'build' | 'repair' } | null {
  const { state } = world;
  const base = state.base;
  if (!base) return null;
  const mat = base.materials ?? 0;
  let best: { tile: number; kind: 'build' | 'repair' } | null = null;
  let bestScore = Infinity;
  for (const bp of base.blueprints ?? []) {
    if (!bp.paid && mat < BUILD_COST[bp.kind]) continue; // can't afford to start it
    const c = tileCenter(world.map, bp.tile);
    const score = Math.hypot(c.x - x, c.y - y) - (bp.queued ? 10000 : 0) - (bp.paid ? 200 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { tile: bp.tile, kind: 'build' };
    }
  }
  if (best) return best;
  if (mat < 1) return best;
  for (const w of state.barricades) {
    if (w.hp >= maxHp * 0.75) continue;
    const c = tileCenter(world.map, w.tile);
    const score = Math.hypot(c.x - x, c.y - y) + w.hp * 4; // most damaged first
    if (score < bestScore) {
      bestScore = score;
      best = { tile: w.tile, kind: 'repair' };
    }
  }
  return best;
}

/**
 * One tick of work on a tile by someone standing next to it. `rate` 1 for a civilian,
 * more for engineers. 'working' = keep going; anything else = this job is over.
 */
export type WorkResult = 'working' | 'stopped' | 'repaired' | 'wall' | 'tower';
export function workOn(world: World, tile: number, rate: number, maxHp: number): WorkResult {
  const { state } = world;
  const base = state.base!;
  const bp = base.blueprints?.find((b) => b.tile === tile);
  if (bp) {
    if (!bp.paid) {
      if ((base.materials ?? 0) < BUILD_COST[bp.kind]) return 'stopped'; // ran out: drop it for now
      base.materials! -= BUILD_COST[bp.kind];
      bp.paid = true;
    }
    bp.work += rate;
    if (bp.work < BUILD_WORK[bp.kind]) return 'working';
    base.blueprints = base.blueprints!.filter((b) => b !== bp);
    if (bp.kind === 'wall') state.barricades.push({ tile, hp: maxHp });
    else base.towers!.push({ tile, guard: -1 });
    return bp.kind;
  }
  const wall = state.barricades.find((b) => b.tile === tile);
  if (!wall) return 'stopped';
  // repairs use materials: 1 per REPAIR_PER_MATERIAL hp
  const gain = Math.min(maxHp - wall.hp, REPAIR_RATE * rate);
  base.repairDebt = (base.repairDebt ?? 0) + gain / REPAIR_PER_MATERIAL;
  if (base.repairDebt >= 1) {
    if ((base.materials ?? 0) < 1) return 'stopped';
    base.materials! -= 1;
    base.repairDebt -= 1;
  }
  wall.hp += gain;
  return wall.hp >= maxHp ? 'repaired' : 'working';
}
