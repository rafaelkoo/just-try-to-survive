// Parks as building land. A park next to the zone can be claimed (it becomes the zone's ground:
// walled in, good for towers and turrets), and a claimed park can be built on — a low block, a
// tenement or a tower block. The new building is the zone's from the start: nothing inside to clear,
// every storey ready for work rooms and beds. Buildings put up this way are kept in the save
// (`state.built`) and put back on the map when it is rebuilt from its seed.
import { GameMap, Place, T, placeFloors } from './map';
import { tileCenter, nearestWalkable, walkableTile, tileIndex } from './nav';
import type { World, WorldState } from './world';
import { log, replanWalls } from './world';
import { STREET } from './territory';

export interface Lot {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A building put up on a park (kept in the save). */
export interface Built extends Lot {
  floors: number;
  name: string;
  door: number;
}

export interface BlockType {
  id: 'low' | 'mid' | 'high' | 'sky';
  label: string;
  floors: number;
  wood: number;
  brick: number;
  metal: number;
  work: number; // builder-ticks
}

export const BLOCK_TYPES: BlockType[] = [
  { id: 'low', label: '🏠 平房', floors: 2, wood: 40, brick: 10, metal: 0, work: 500 },
  { id: 'mid', label: '🏢 唐樓', floors: 6, wood: 120, brick: 40, metal: 15, work: 1400 },
  { id: 'high', label: '🏙 高樓', floors: 15, wood: 300, brick: 120, metal: 60, work: 3600 },
  { id: 'sky', label: '🌆 摩天樓', floors: 30, wood: 700, brick: 300, metal: 180, work: 9000 },
];

/** Adding storeys to a building the zone holds: 3 at a time, up to 40. */
export const RAISE = { floors: 3, wood: 75, brick: 30, metal: 15, work: 750, max: 40 };

/** Why building `place` can't be built higher (null = it can). */
export function raiseProblem(world: World, place: number): string | null {
  const base = world.state.base;
  const p = world.map.places[place];
  if (!base || !p || !(base.places ?? []).includes(place)) return '呢座唔係你嘅';
  const floors = placeFloors(p);
  if (floors + RAISE.floors > RAISE.max) return `最高 ${RAISE.max} 層`;
  if (base.cleared && (base.cleared[place] ?? 0) < floors) return '要成座清晒先加建得';
  if ((base.blueprints ?? []).some((b) => b.tile === p.door)) return '門口有其他工程做緊';
  const short: string[] = [];
  if ((base.materials ?? 0) < RAISE.wood) short.push(`🪵${RAISE.wood - Math.floor(base.materials ?? 0)}`);
  if ((base.brick ?? 0) < RAISE.brick) short.push(`🧱${RAISE.brick - (base.brick ?? 0)}`);
  if ((base.metal ?? 0) < RAISE.metal) short.push(`🔩${RAISE.metal - (base.metal ?? 0)}`);
  return short.length ? `仲欠 ${short.join(' ')}` : null;
}

/** Order 3 more storeys on top of a building of the zone (paid now, put up by the builders). */
export function orderRaise(world: World, place: number, byPlayer = true): string | null {
  const why = raiseProblem(world, place);
  if (why) return why;
  const base = world.state.base!;
  const p = world.map.places[place];
  base.materials! -= RAISE.wood;
  base.brick = (base.brick ?? 0) - RAISE.brick;
  base.metal = (base.metal ?? 0) - RAISE.metal;
  (base.blueprints ??= []).push({ tile: p.door, kind: 'block', work: 0, paid: true, queued: true, need: RAISE.work, raise: place, floors: RAISE.floors });
  const c = tileCenter(world.map, p.door);
  log(world, { type: 'plan', level: 'major', x: c.x, y: c.y, data: { project: 'raise', name: p.name, floors: RAISE.floors, player: byPlayer ? 1 : 0 } });
  return null;
}

/** The new storeys are on: clean, and ready for rooms and beds. */
function finishRaise(world: World, place: number, add: number) {
  const { state, map } = world;
  const p = map.places[place];
  const floors = placeFloors(p) + add;
  p.floors = floors;
  (state.raised ??= {})[place] = floors;
  const base = state.base!;
  if (base.cleared) base.cleared[place] = floors;
  const c = tileCenter(map, p.door);
  log(world, { type: 'plan', level: 'major', x: c.x, y: c.y, data: { project: 'raiseDone', name: p.name, floors } });
}

const LOT_MAX = 7; // a lot is at most a city block
const LOT_MIN = 3;
const isPark = (map: GameMap, x: number, y: number) => x >= 0 && y >= 0 && x < map.w && y < map.h && map.tiles[y * map.w + x] === T.Park;

/** The park ground around a tile, as a rectangle of up to 7 × 7 tiles (null if it is too small to build on). */
export function parkLotAt(map: GameMap, tile: number): Lot | null {
  const tx = tile % map.w, ty = Math.floor(tile / map.w);
  if (!isPark(map, tx, ty)) return null;
  let x0 = tx, x1 = tx, y0 = ty, y1 = ty;
  const col = (x: number) => { for (let y = y0; y <= y1; y++) if (!isPark(map, x, y)) return false; return true; };
  const row = (y: number) => { for (let x = x0; x <= x1; x++) if (!isPark(map, x, y)) return false; return true; };
  for (let grew = true; grew; ) {
    grew = false;
    if (x1 - x0 + 1 < LOT_MAX && col(x0 - 1)) (x0--, (grew = true));
    if (x1 - x0 + 1 < LOT_MAX && col(x1 + 1)) (x1++, (grew = true));
    if (y1 - y0 + 1 < LOT_MAX && row(y0 - 1)) (y0--, (grew = true));
    if (y1 - y0 + 1 < LOT_MAX && row(y1 + 1)) (y1++, (grew = true));
  }
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  return w >= LOT_MIN && h >= LOT_MIN ? { x: x0, y: y0, w, h } : null;
}

const inLot = (l: Lot, map: GameMap, tile: number) => {
  const x = tile % map.w, y = Math.floor(tile / map.w);
  return x >= l.x && y >= l.y && x < l.x + l.w && y < l.y + l.h;
};
const overlap = (a: Lot, b: Lot) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Index of the zone's claimed lot under this tile (−1: none). */
export function lotAt(world: World, tile: number): number {
  return (world.state.base?.lots ?? []).findIndex((l) => inLot(l, world.map, tile));
}

/** Wood to claim a park: cheaper than a building, dearer the bigger the zone is. */
export const claimCost = (world: World) => 10 + 3 * ((world.state.base?.places?.length ?? 1) + (world.state.base?.lots?.length ?? 0));

/** Why the park under this tile can't be claimed (null = it can). */
export function claimProblem(world: World, tile: number): string | null {
  const base = world.state.base;
  if (!base) return '未有據點';
  const lot = parkLotAt(world.map, tile);
  if (!lot) return '呢度唔係公園，或者塊地太細（最少 3 × 3 格）';
  if ((base.lots ?? []).some((l) => overlap(l, lot))) return '呢個公園已經係你嘅';
  let touches = false;
  const r = STREET + 1;
  for (let y = Math.max(0, lot.y - r); y < Math.min(world.map.h, lot.y + lot.h + r) && !touches; y++)
    for (let x = Math.max(0, lot.x - r); x < Math.min(world.map.w, lot.x + lot.w + r); x++) if (world.territory[y * world.map.w + x]) { touches = true; break; }
  if (!touches) return '要貼住據點先收得';
  const cost = claimCost(world);
  if ((base.materials ?? 0) < cost) return `木唔夠（要 ${cost}，有 ${Math.floor(base.materials ?? 0)}）`;
  return null;
}

/** Take the park as the zone's ground. */
export function claimPark(world: World, tile: number, byPlayer = true): string | null {
  const why = claimProblem(world, tile);
  if (why) return why;
  const base = world.state.base!;
  const lot = parkLotAt(world.map, tile)!;
  base.materials! -= claimCost(world);
  (base.lots ??= []).push(lot);
  replanWalls(world);
  const c = tileCenter(world.map, (lot.y + (lot.h >> 1)) * world.map.w + lot.x + (lot.w >> 1));
  log(world, { type: 'plan', level: 'major', x: c.x, y: c.y, data: { project: 'park', player: byPlayer ? 1 : 0 } });
  return null;
}

/** Where the builders stand, and the new building's door: a walkable tile just outside the lot (below it first). */
/**
 * Where the building's door (and its building site) goes. It used to be the first free tile on the south side,
 * which on a lot at the edge of the base could be on the wall line or outside it: builders walked up, met the
 * dead and ran, over and over, and the site stood still. Now: a tile on the base's own land, off the wall
 * line, as near the main door as there is; only if there is none, any free tile round the lot.
 */
function doorFor(world: World, lot: Lot): number {
  const map = world.map;
  const ring: number[] = [];
  for (let x = lot.x; x < lot.x + lot.w; x++) ring.push((lot.y + lot.h) * map.w + x, (lot.y - 1) * map.w + x);
  for (let y = lot.y; y < lot.y + lot.h; y++) ring.push(y * map.w + lot.x - 1, y * map.w + lot.x + lot.w);
  const free = ring.filter((t) => t >= 0 && t < map.w * map.h && walkableTile(map, t));
  if (!free.length) return -1;
  const base = world.state.base;
  const home = base ? tileCenter(map, base.door) : { x: 0, y: 0 };
  const walls = new Set([...world.state.barricades.map((b) => b.tile), ...(base?.blueprints ?? []).filter((b) => b.kind === 'wall').map((b) => b.tile)]);
  const near = (t: number) => { const c = tileCenter(map, t); return Math.hypot(c.x - home.x, c.y - home.y); };
  const inside = free.filter((t) => world.territory[t] === 1 && !walls.has(t));
  const pool = inside.length ? inside : free.filter((t) => !walls.has(t)).length ? free.filter((t) => !walls.has(t)) : free;
  return pool.reduce((a, b) => (near(b) < near(a) ? b : a));
}

/** Why this kind of building can't go up on claimed lot `li` (null = it can). */
export function blockProblem(world: World, li: number, type: BlockType, ahead = false): string | null {
  const base = world.state.base;
  const lot = base?.lots?.[li];
  if (!base || !lot) return '呢塊地唔係你嘅';
  if ((base.blueprints ?? []).some((b) => b.kind === 'block' && b.lot && overlap(b.lot, lot))) return '呢度已經起緊樓';
  const on = (t: number) => inLot(lot, world.map, t);
  if ([...(base.towers ?? []), ...(base.turrets ?? []), ...(base.tents ?? [])].some((s) => on(s.tile)) || (base.blueprints ?? []).some((b) => b.kind !== 'wall' && on(b.tile))) return '塊地上面有哨塔 / 炮台 / 帳篷，要搬走先';
  if (doorFor(world, lot) < 0) return '四周冇路，起咗都入唔到';
  if (ahead) return null; // ordered ahead: the materials are saved up afterwards
  const short: string[] = [];
  if ((base.materials ?? 0) < type.wood) short.push(`🪵${type.wood - Math.floor(base.materials ?? 0)}`);
  if ((base.brick ?? 0) < type.brick) short.push(`🧱${type.brick - (base.brick ?? 0)}`);
  if ((base.metal ?? 0) < type.metal) short.push(`🔩${type.metal - (base.metal ?? 0)}`);
  return short.length ? `仲欠 ${short.join(' ')}` : null;
}

/** Kept back from an order's savings so the walls can still be mended. */
const KEEP_WOOD = 25;

/** What the buildings ordered ahead are still waiting for, in all. */
export function owedForOrders(world: World) {
  const o = { wood: 0, brick: 0, metal: 0 };
  for (const b of world.state.base?.blueprints ?? []) if (b.owe) (o.wood += b.owe.wood), (o.brick += b.owe.brick), (o.metal += b.owe.metal);
  return o;
}

/** Start a building on a claimed lot. With the materials in store it is paid in full now and the builders go.
 *  Without, it is ordered ahead: the lot is marked out, the store puts by whatever comes in (all but a little
 *  wood for the walls), the makers are turned to what is missing, and the builders start once it is all there. */
export function orderBlock(world: World, li: number, typeId: BlockType['id'], byPlayer = true): string | null {
  const type = BLOCK_TYPES.find((t) => t.id === typeId)!;
  const short = !!blockProblem(world, li, type) && !blockProblem(world, li, type, true);
  const why = blockProblem(world, li, type, short && byPlayer);
  if (why) return why;
  const base = world.state.base!;
  const lot = base.lots![li];
  const door = doorFor(world, lot);
  const c = tileCenter(world.map, door);
  if (short) {
    (base.blueprints ??= []).push({ tile: door, kind: 'block', work: 0, paid: false, queued: true, need: type.work, lot: { ...lot }, floors: type.floors, owe: { wood: type.wood, brick: type.brick, metal: type.metal } });
    log(world, { type: 'plan', level: 'major', x: c.x, y: c.y, data: { project: 'blockAhead', floors: type.floors } });
    fundOrders(world);
    return null;
  }
  base.materials! -= type.wood;
  base.brick = (base.brick ?? 0) - type.brick;
  base.metal = (base.metal ?? 0) - type.metal;
  (base.blueprints ??= []).push({ tile: door, kind: 'block', work: 0, paid: true, queued: true, need: type.work, lot: { ...lot }, floors: type.floors });
  log(world, { type: 'plan', level: 'major', x: c.x, y: c.y, data: { project: 'block', floors: type.floors, player: byPlayer ? 1 : 0 } });
  return null;
}

/** Twice an hour: move what the store can spare into the buildings ordered ahead (first ordered, first served). */
export function fundOrders(world: World) {
  const base = world.state.base;
  if (!base) return;
  for (const b of base.blueprints ?? []) {
    if (!b.owe) continue;
    const wood = Math.min(b.owe.wood, Math.max(0, Math.floor((base.materials ?? 0) - KEEP_WOOD)));
    const brick = Math.min(b.owe.brick, Math.max(0, Math.floor(base.brick ?? 0)));
    const metal = Math.min(b.owe.metal, Math.max(0, Math.floor(base.metal ?? 0)));
    base.materials = (base.materials ?? 0) - wood;
    base.brick = (base.brick ?? 0) - brick;
    base.metal = (base.metal ?? 0) - metal;
    (b.owe.wood -= wood), (b.owe.brick -= brick), (b.owe.metal -= metal);
    if (b.owe.wood <= 0 && b.owe.brick <= 0 && b.owe.metal <= 0) {
      b.owe = undefined;
      b.paid = true;
      const c = tileCenter(world.map, b.tile);
      log(world, { type: 'plan', level: 'major', x: c.x, y: c.y, data: { project: 'blockFunded', floors: b.floors ?? 0 } });
    }
  }
}

/** The order on this lot that is still saving up, if any (with what its type costs). */
export function orderOn(world: World, li: number) {
  const base = world.state.base;
  const lot = base?.lots?.[li];
  if (!base || !lot) return;
  const bp = (base.blueprints ?? []).find((b) => b.kind === 'block' && b.owe && b.lot && overlap(b.lot, lot));
  const type = bp && BLOCK_TYPES.find((t) => t.floors === bp.floors);
  return bp && type ? { bp, type } : undefined;
}
/** Call an order off while it is still saving up: everything put by goes back to the store. */
export function cancelOrder(world: World, li: number): boolean {
  const o = orderOn(world, li);
  if (!o) return false;
  const base = world.state.base!;
  base.materials = (base.materials ?? 0) + o.type.wood - o.bp.owe!.wood;
  base.brick = (base.brick ?? 0) + o.type.brick - o.bp.owe!.brick;
  base.metal = (base.metal ?? 0) + o.type.metal - o.bp.owe!.metal;
  base.blueprints = base.blueprints!.filter((b) => b !== o.bp);
  return true;
}

function addToMap(map: GameMap, b: Built): number {
  for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) map.tiles[y * map.w + x] = T.Building;
  const id = map.places.length;
  // (area: a small lot gives fewer rooms and beds per storey than a full city block)
  const p: Place = { id, kind: 'house', name: b.name, x: b.x, y: b.y, w: b.w, h: b.h, door: b.door, floors: b.floors, area: b.w * b.h };
  map.places.push(p);
  map.extra = (map.extra ?? 0) + 1;
  return id;
}

/** Loading a save: put the buildings the player has put up back on the freshly rebuilt map. */
export function applyBuilt(map: GameMap, state: WorldState) {
  for (const b of state.built ?? []) addToMap(map, b);
  // …and the storeys added to buildings since
  for (const k in state.raised ?? {}) if (map.places[+k]) map.places[+k].floors = state.raised![k];
}

/** The builders are done: the lot becomes a building of the zone, clean on every storey. */
export function finishBlock(world: World, bp: { lot?: Lot; floors?: number; tile: number; raise?: number }) {
  if (bp.raise !== undefined) return finishRaise(world, bp.raise, bp.floors ?? RAISE.floors);
  const { state, map } = world;
  const base = state.base!;
  const lot = bp.lot!;
  const floors = bp.floors ?? 2;
  const n = (state.built?.length ?? 0) + 1;
  const b: Built = { ...lot, floors, door: bp.tile, name: `${floors >= 15 ? '新建高樓' : floors >= 6 ? '新建唐樓' : '新建平房'}${n}` };
  const id = addToMap(map, b);
  (state.built ??= []).push(b);
  state.stock[id] = { food: 0, ammo: 0, med: 0 };
  (state.infested ??= [])[id] = 0;
  base.places!.push(id);
  if (base.cleared) base.cleared[id] = floors;
  base.lots = (base.lots ?? []).filter((l) => !overlap(l, lot));
  base.size = base.places!.length;
  // nobody is left standing where the walls now are
  for (const e of [...state.humans, ...state.zombies]) {
    if (!inLot(lot, map, tileIndex(map, e.x, e.y))) continue;
    const c = tileCenter(map, nearestWalkable(map, e.x, e.y));
    e.x = e.px = c.x;
    e.y = e.py = c.y;
    if ('path' in e) e.path = [];
  }
  state.barricades = state.barricades.filter((w) => !inLot(lot, map, w.tile));
  replanWalls(world);
  const c = tileCenter(map, b.door);
  log(world, { type: 'plan', level: 'major', x: c.x, y: c.y, data: { project: 'blockDone', name: b.name, floors } });
}

/**
 * The commander: when every room is taken and the stores are deep, he takes the park next door and
 * puts up a tenement (a low block if that is all the stores run to).
 */
export function commanderBuilds(world: World, roomsFree: boolean) {
  const { state, map } = world;
  const base = state.base;
  if (!base || roomsFree) return;
  if ((base.blueprints ?? []).some((b) => b.kind === 'block')) return;
  const afford = (t: BlockType, spare: number) => (base.materials ?? 0) >= t.wood * spare && (base.brick ?? 0) >= t.brick && (base.metal ?? 0) >= t.metal;
  const mid = BLOCK_TYPES[1], low = BLOCK_TYPES[0];
  const type = afford(mid, 2) ? mid : afford(low, 3) ? low : null;
  if (!type) return;
  if (base.lots?.length) {
    for (let i = 0; i < base.lots.length; i++) if (!orderBlock(world, i, type.id, false)) return;
    return;
  }
  // no lot yet: a park that touches the zone
  for (let t = 0; t < map.tiles.length; t += 3) {
    if (map.tiles[t] !== T.Park || world.territory[t]) continue;
    if (!claimProblem(world, t)) {
      claimPark(world, t, false);
      return;
    }
  }
  // no park to be had: build up instead — the lowest building that is clear to the top
  if ((base.materials ?? 0) < RAISE.wood * 3) return;
  const up = (base.places ?? []).filter((i) => !raiseProblem(world, i)).sort((a, b) => placeFloors(map.places[a]) - placeFloors(map.places[b]))[0];
  if (up !== undefined) orderRaise(world, up, false);
}
