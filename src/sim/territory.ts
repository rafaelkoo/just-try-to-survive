// Territory: the base owns whole city blocks. Its land is each owned block plus the
// streets around it; walls go where those streets lead out ("封街口"). Owning two
// neighbouring blocks merges their land, so the base can grow into a big compound.
//
// Walls start as blueprints. Builders (civilians, and idle soldiers) walk over and build
// them piece by piece, paying materials — like villagers in Age of Empires.
import { gear } from './gear';
import { finishBlock } from './parks';
import { TILE, GameMap, placeRooms } from './map';
import { tileCenter, tileIndex, walkableTile } from './nav';
import type { World, Barricade } from './world';
import { roomOpen } from './clearing';
import { perk } from './perks';
import { TURRET_REPAIR, turretStats, tentStats } from './turrets';

export type SiteKind = 'farm' | 'workshop' | 'clinic' | 'yard' | 'lab' | 'forge' | 'kiln' | 'refinery' | 'core';
export type BuildKind = 'wall' | 'rampart' | 'tower' | 'turret' | 'tent' | 'depot' | 'nest' | 'armory' | 'block' | SiteKind;
/** Who can build what: class-only buildings. */
export const BUILDER_CLASS: Partial<Record<BuildKind, string>> = { turret: 'engineer' }; // (tents and rooftop posts: anyone can put one up — left to medics and snipers alone they sat as blueprints for days, one at every door)

/** A work building on the base's land (AoE farm / workshop): workers stand there to get ×2. */
export interface Site {
  kind: SiteKind;
  tile: number;
  /** auto: the commander staffs it when its stock is short or hands are spare; on: always staffed; off: left empty */
  mode: 'auto' | 'on' | 'off';
}
/** Workers per site. */
export const SITE_SLOTS = 6; // a whole storey: room for six
/** The civilian job each site is for. */
export const SITE_JOB = { farm: 'farm', workshop: 'ammo', clinic: 'med', yard: 'mats', lab: 'research', forge: 'metal', kiln: 'brick', refinery: 'oil', core: 'core' } as const;

export interface Blueprint {
  tile: number;
  kind: BuildKind;
  work: number; // done so far
  paid: boolean; // materials taken
  queued?: boolean; // ordered by the player: built first
  need?: number; // work it takes, when that isn't fixed by its kind (a building on a park)
  lot?: { x: number; y: number; w: number; h: number }; // a building on a park: the ground it will stand on
  floors?: number; // …and its storeys
  raise?: number; // storeys being added on top of this building of the zone (`floors` of them)
  owe?: { wood: number; brick: number; metal: number }; // ordered ahead: what the store has still to put by before builders may start
}

export const BUILD_WORK: Record<BuildKind, number> = { wall: 40, tower: 90, turret: 100, tent: 90, depot: 90, nest: 80, armory: 140, block: 1400, farm: 120, workshop: 120, clinic: 150, yard: 100, lab: 160 , forge: 140, kiln: 120, refinery: 140, core: 140, rampart: 80 };
/** Paid when a builder starts. Work buildings are paid for when the project is placed. */
/** Metal a blueprint takes when work starts (besides its wood). */
export const BUILD_METAL: Partial<Record<BuildKind, number>> = { turret: 3, tower: 1, depot: 2 };
export const BUILD_COST: Record<BuildKind, number> = { wall: 1, tower: 8, turret: 10, tent: 10, depot: 12, nest: 8, armory: 0, block: 0, farm: 0, workshop: 0, clinic: 0, yard: 0, lab: 0 , forge: 0, kiln: 0, refinery: 0, core: 0, rampart: 6 };
export const STREET = 2; // street width around a block
const BIG_FOOTPRINT = 60; // tiles (16 m² each): past this a real building is walled at its door only
export const REPAIR_RATE = 1.5; // wall hp per tick for one civilian
export const REPAIR_PER_MATERIAL = 25; // hp repaired per material

/** Owned blocks (map.places indices). */
// Planning helpers (free rooms, the next tower site, how much of the wall line stands…) scan the whole base and
// are asked for by every soldier and civilian; within one tick, and while nothing has been built or planned,
// the answer is the same, so it is worked out once.
interface Memo { tick: number; a: number; b: number; c: number; d: number; e: number; f: number; g: number; h: number; v: Map<string, unknown> }
const memos = new WeakMap<World, Memo>();
export function perTick<T>(world: World, name: string, fn: () => T): T {
  const st = world.state;
  const b = st.base;
  const a1 = b?.blueprints?.length ?? -1, b1 = b?.sites?.length ?? -1, c1 = b?.towers?.length ?? -1, d1 = b?.turrets?.length ?? -1, e1 = b?.tents?.length ?? -1, f1 = b?.places?.length ?? -1, g1 = st.barricades.length, h1 = b?.armory ?? -1;
  let m = memos.get(world);
  if (!m || m.tick !== st.tick || m.a !== a1 || m.b !== b1 || m.c !== c1 || m.d !== d1 || m.e !== e1 || m.f !== f1 || m.g !== g1 || m.h !== h1) memos.set(world, (m = { tick: st.tick, a: a1, b: b1, c: c1, d: d1, e: e1, f: f1, g: g1, h: h1, v: new Map() }));
  if (!m.v.has(name)) m.v.set(name, fn());
  return m.v.get(name) as T;
}

export const ownedPlaces = (world: World): number[] => {
  const b = world.state.base;
  return b ? (b.places ?? [b.place]) : [];
};

/** A block's land: the block itself and the street ring around it. */
function forEachLandTile(map: GameMap, placeIdx: number, fn: (tile: number) => void) {
  const pl = map.places[placeIdx];
  let p: { x: number; y: number; w: number; h: number } = pl.land ?? pl;
  // a big real building is solid all round: its land is the forecourt at its door (7 × 7), which is what gets walled
  if (bigPlace(map, placeIdx)) p = { x: (pl.door % map.w) - 3 + STREET, y: Math.floor(pl.door / map.w) - 3 + STREET, w: 7 - 2 * STREET, h: 7 - 2 * STREET };
  for (let y = p.y - STREET; y < p.y + p.h + STREET; y++) {
    for (let x = p.x - STREET; x < p.x + p.w + STREET; x++) {
      if (x < 0 || y < 0 || x >= map.w || y >= map.h) continue;
      fn(y * map.w + x);
    }
  }
}

/** A big real building: solid all round, so its land is only the forecourt at its door. */
const bigPlace = (map: GameMap, i: number) => !!map.places[i].full && (map.places[i].area ?? 0) > BIG_FOOTPRINT;

/**
 * Rebuild the territory mask: walkable land tiles = 1. The forecourt of a big building other than the
 * main one = 2: it is the zone's ground (work, towers), but it gets no wall of its own — a ring of
 * planks round a door far from the main base can't be held or mended; the door itself is the defence.
 */
export function rebuildTerritory(world: World) {
  const { map } = world;
  const mask = new Uint8Array(map.w * map.h);
  const main = world.state.base?.place ?? -1;
  const places = ownedPlaces(world);
  // parks the zone has claimed are its ground like any block's
  for (const l of world.state.base?.lots ?? [])
    for (let y = Math.max(0, l.y - STREET); y < Math.min(map.h, l.y + l.h + STREET); y++)
      for (let x = Math.max(0, l.x - STREET); x < Math.min(map.w, l.x + l.w + STREET); x++) if (walkableTile(map, y * map.w + x)) mask[y * map.w + x] = 1;
  for (const i of places) {
    if (i === main || !bigPlace(map, i)) continue;
    forEachLandTile(map, i, (t) => {
      if (walkableTile(map, t)) mask[t] = 2;
    });
  }
  for (const i of places) {
    if (i !== main && bigPlace(map, i)) continue;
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
    if (mask[t] !== 1) continue; // (2 = an outlying forecourt: no wall)
    const x = t % map.w;
    const y = Math.floor(t / map.w);
    // land that runs to the very edge of the map is walled along that edge too: the world goes on
    // beyond it, and the dead walk in from there
    if (x === 0 || y === 0 || x === map.w - 1 || y === map.h - 1) {
      out.push(t);
      continue;
    }
    for (const [dx, dy] of N4) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
      const n = ny * map.w + nx;
      if (mask[n] !== 1 && walkableTile(map, n)) {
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
  // Growing the base moves the wall line outwards. The stretch left behind used to come down at once while the
  // new line was only blueprints: one open side for a night, which is how young bases got overrun. It now stays
  // up (marked old) until 80% of the new line stands.
  const standing = new Set(state.barricades.filter((b) => b.hp > 0).map((b) => b.tile));
  let up = 0;
  for (const t of want) if (standing.has(t)) up++;
  const lineUp = prebuilt || want.size === 0 || up / want.size >= 0.8;
  for (const b of state.barricades) {
    if (want.has(b.tile)) (b.old = undefined), keep.push(b);
    else if (!lineUp && b.hp > 0) (b.old = true), keep.push(b);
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

/** Builders start dragging a heap away once it is this high (it can be climbed at PILE_CLIMB). */
export const PILE_CLEAR_FROM = 12;

/** A wall piece's full strength: a rampart is half as strong again. */
export const RAMPART = { strength: 1.5, brick: 4 };
export const pieceMax = (maxHp: number, w: Barricade) => maxHp * (w.ramp ? RAMPART.strength : 1);

/** The stretch of wall a grown base left behind comes down (wood back) once 80% of the new line stands, or when it falls. */
export function dropOldWalls(world: World) {
  const { state } = world;
  const base = state.base;
  if (!base || !state.barricades.some((b) => b.old)) return;
  const gone = (b: Barricade) => b.old && (b.hp <= 0 || wallCoverage(world) >= 0.8);
  const n = state.barricades.filter(gone).length;
  if (!n) return;
  base.materials = (base.materials ?? 0) + state.barricades.filter((b) => gone(b) && b.hp > 0).length * BUILD_COST.wall;
  state.barricades = state.barricades.filter((b) => !gone(b));
}

/** Walls standing vs planned: used to decide whether the compound is "closed". */
export function wallCoverage(world: World): number {
  return perTick(world, 'wallCoverage', () => wallCoverageNow(world));
}
function wallCoverageNow(world: World): number {
  const b = world.state.base;
  if (!b) return 0;
  const standing = world.state.barricades.filter((w) => w.hp > 0 && !w.old).length;
  const planned = world.state.barricades.filter((w) => !w.old).length + (b.blueprints ?? []).filter((p) => p.kind === 'wall').length;
  return planned ? standing / planned : 0;
}

/** Next-door blocks: their land touches ours. Best useful + central first. */
export function annexCandidates(world: World): number[] {
  const { map } = world;
  const owned = new Set(ownedPlaces(world));
  const mask = world.territory;
  // normally a block must touch the land; when nothing does (a wide road all round, as on real maps),
  // take the nearest across the street: within 6, 10, then 16 tiles
  for (const reach of [0, 6, 10, 16]) {
    const out: number[] = [];
    map.places.forEach((_p, i) => {
      if (owned.has(i)) return;
      let touches = false;
      if (reach === 0) {
        forEachLandTile(map, i, (t) => {
          if (mask[t]) touches = true;
        });
      } else {
        // gap between this building's outline and any building the base owns
        const p = map.places[i].land ?? map.places[i];
        for (const j of owned) {
          const q = map.places[j].land ?? map.places[j];
          const dx = Math.max(0, p.x - (q.x + q.w), q.x - (p.x + p.w));
          const dy = Math.max(0, p.y - (q.y + q.h), q.y - (p.y + p.h));
          if (Math.max(dx, dy) <= reach) {
            touches = true;
            break;
          }
        }
      }
      if (touches) out.push(i);
    });
    if (out.length) return out;
  }
  return [];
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
  return perTick(world, 'towerSite', () => towerSiteNow(world));
}
function towerSiteNow(world: World): number {
  const { map, state } = world;
  const base = state.base!;
  const mask = world.territory;
  const taken = new Set([...(base.towers ?? []).map((t) => t.tile), ...(base.blueprints ?? []).map((b) => b.tile), ...(base.sites ?? []).map((t) => t.tile), ...(base.turrets ?? []).map((t) => t.tile), ...(base.tents ?? []).map((t) => t.tile), ...(base.armory !== undefined ? [base.armory] : [])]);
  const walls = [...state.barricades.map((b) => b.tile), ...(base.blueprints ?? []).filter((b) => b.kind === 'wall').map((b) => b.tile)];
  const wallSet = new Set(walls);
  let best = -1;
  let bestScore = -Infinity;
  for (let t = 0; t < mask.length; t++) {
    if (!mask[t] || taken.has(t) || wallSet.has(t)) continue;
    const x = t % map.w;
    const y = Math.floor(t / map.w);
    let nearWall = false;
    for (let dy = -1; dy <= 1 && !nearWall; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < map.w && wallSet.has(ny * map.w + nx)) { nearWall = true; break; }
    }
    if (!nearWall && mask[t] !== 2) continue; // (an outlying door has no wall: its forecourt takes the tower)
    let spread = 99;
    for (const o of taken) spread = Math.min(spread, Math.max(Math.abs((o % map.w) - x), Math.abs(Math.floor(o / map.w) - y)));
    if (spread > bestScore) {
      bestScore = spread;
      best = t;
    }
  }
  return best;
}

/** Room k of a building: a tile inside its footprint (its key, never walked on). */
export const roomTile = (map: GameMap, place: number, k: number) => {
  const p = map.places[place];
  if (p.full) return (p.y + Math.floor(k / p.w)) * map.w + p.x + (k % p.w);
  return (p.y + 1 + Math.floor(k / (p.w - 2))) * map.w + p.x + 1 + (k % (p.w - 2));
};
/** The building whose footprint holds this tile, or -1. */
export function placeOfTile(map: GameMap, tile: number): number {
  let c = placeLookup.get(map);
  if (!c || c.n !== map.places.length) {
    // tile → building table (first building wins where boxes overlap, as the plain search did); rebuilt when a building is added
    const at = new Int16Array(map.w * map.h).fill(-1);
    for (let i = map.places.length - 1; i >= 0; i--) {
      const p = map.places[i];
      for (let y = Math.max(0, p.y); y < Math.min(map.h, p.y + p.h); y++) for (let x = Math.max(0, p.x); x < Math.min(map.w, p.x + p.w); x++) at[y * map.w + x] = i;
    }
    placeLookup.set(map, (c = { n: map.places.length, at }));
  }
  return tile >= 0 && tile < c.at.length ? c.at[tile] : -1;
}
const placeLookup = new WeakMap<GameMap, { n: number; at: Int16Array }>();
/** Where people stand to work at / build something: a building's door for rooms inside it, else the tile. */
export function workSpot(world: World, tile: number): number {
  const i = placeOfTile(world.map, tile);
  return i >= 0 ? world.map.places[i].door : tile;
}
/** Kinds that go inside buildings, one per floor. */
export const INDOOR: BuildKind[] = ['farm', 'workshop', 'clinic', 'yard', 'lab', 'forge', 'kiln', 'refinery', 'core', 'armory'];
/** Rooms in use (built or planned) in one building. */
export function roomsUsed(world: World, place: number): number[] {
  const base = world.state.base;
  if (!base) return [];
  return [...(base.sites ?? []).map((x) => x.tile), ...(base.blueprints ?? []).filter((b) => INDOOR.includes(b.kind)).map((b) => b.tile), ...(base.armory !== undefined ? [base.armory] : [])].filter(
    (t) => placeOfTile(world.map, t) === place,
  );
}
/** A free floor in an owned building (in this one if given; else the nearest to the main building), or -1. */
export function freeRoom(world: World, place?: number): number {
  const base = world.state.base;
  if (!base) return -1;
  const home = tileCenter(world.map, base.door);
  // spread the work rooms over the whole district: the building with the fewest fitted rooms first
  // (nearest to the base on a tie), so no corner ends up doing all the work while the rest stands empty
  const fitted = new Map<number, number>();
  const places = place !== undefined ? [place] : ownedPlaces(world).sort((a, b) => {
    if (!fitted.has(a)) fitted.set(a, roomsUsed(world, a).length);
    if (!fitted.has(b)) fitted.set(b, roomsUsed(world, b).length);
    if (fitted.get(a) !== fitted.get(b)) return fitted.get(a)! - fitted.get(b)!;
    const ca = tileCenter(world.map, world.map.places[a].door);
    const cb = tileCenter(world.map, world.map.places[b].door);
    return Math.hypot(ca.x - home.x, ca.y - home.y) - Math.hypot(cb.x - home.x, cb.y - home.y);
  });
  for (const i of places) {
    const used = new Set(roomsUsed(world, i));
    for (let k = 0; k < placeRooms(world.map.places[i]); k++) {
      if (!roomOpen(world, i, k)) break; // storeys above are still full of the dead
      const t = roomTile(world.map, i, k);
      if (!used.has(t)) return t;
    }
  }
  return -1;
}
/** Workplace rooms free across all owned buildings. */
export const openRooms = (world: World, place: number) => {
  let n = 0;
  while (n < placeRooms(world.map.places[place]) && roomOpen(world, place, n)) n++;
  return n;
};
export const freeRooms = (world: World) => perTick(world, 'freeRooms', () => ownedPlaces(world).reduce((n, i) => n + openRooms(world, i) - roomsUsed(world, i).length, 0));

/** Where to put a farm / workshop / clinic: inside the walls, near the main building, not on top of anything. */
export function facilitySite(world: World): number {
  return perTick(world, 'facilitySite', () => facilitySiteNow(world));
}
function facilitySiteNow(world: World): number {
  const { map, state } = world;
  const base = state.base!;
  const mask = world.territory;
  const border = new Set(borderTiles(world));
  const taken = [...(base.towers ?? []).map((t) => t.tile), ...(base.blueprints ?? []).map((b) => b.tile), ...(base.sites ?? []).map((t) => t.tile), ...(base.turrets ?? []).map((t) => t.tile), ...(base.tents ?? []).map((t) => t.tile), ...(base.armory !== undefined ? [base.armory] : [])];
  const doors = new Set(ownedPlaces(world).map((i) => map.places[i].door));
  const walled = new Set(state.barricades.map((b) => b.tile));
  const home = tileCenter(map, base.door);
  let best = -1;
  let bestScore = Infinity;
  for (let t = 0; t < mask.length; t++) {
    if (!mask[t] || border.has(t) || doors.has(t) || walled.has(t)) continue;
    const x = t % map.w;
    const y = Math.floor(t / map.w);
    const c = tileCenter(map, t);
    const score = Math.hypot(c.x - home.x, c.y - home.y);
    if (score >= bestScore) continue; // can't win: skip the costly spacing check
    let spread = 99;
    for (const o of taken) spread = Math.min(spread, Math.max(Math.abs((o % map.w) - x), Math.abs(Math.floor(o / map.w) - y)));
    if (spread < 2) continue;
    {
      bestScore = score;
      best = t;
    }
  }
  return best;
}

/**
 * The piece of work a builder should go to. Fallen walls come before anything new, then blueprints
 * (queued ones first), then damaged walls. Work that already has hands on it counts as further away,
 * so one awkward blueprint can't hold every builder while the walls lie flat.
 */
export function nextJobFor(world: World, x: number, y: number, maxHp: number, cls = 'civilian', mine = -1): { tile: number; kind: 'build' | 'repair' } | null {
  const engineer = cls === 'engineer';
  const { state } = world;
  const base = state.base;
  if (!base) return null;
  const mat = base.materials ?? 0;
  // who is already heading where (not counting this builder's own current job)
  // (counted once a tick: every builder and soldier asks)
  const hands = perTick(world, 'hands', () => {
    const m = new Map<number, number>();
    for (const o of state.humans) {
      if (o.targetId < 0 || !o.recruited && o.kind !== 'soldier') continue;
      if (o.kind === 'civilian' ? o.job === 'build' : o.action === 'repair') m.set(o.targetId, (m.get(o.targetId) ?? 0) + 1);
    }
    return m;
  });
  const busy = (tile: number, room: number) => Math.max(0, (hands.get(tile) ?? 0) - (tile === mine ? 1 : 0) - room + 1) * 220;
  let best: { tile: number; kind: 'build' | 'repair' } | null = null;
  let bestScore = Infinity;
  const wallsToDo = (base.blueprints ?? []).some((b) => b.kind === 'wall');
  for (const bp of base.blueprints ?? []) {
    const only = BUILDER_CLASS[bp.kind];
    if (only && only !== cls && !(bp.kind === 'turret' && gear(state, 'toolkit'))) continue; // class-only buildings: turret (engineer), tent (medic), sniper nest (sniper)
    if (bp.owe) continue; // ordered ahead: the materials are still being saved up
    if (!bp.paid && (mat < BUILD_COST[bp.kind] || (bp.kind === 'rampart' && (base.brick ?? 0) < RAMPART.brick))) continue; // can't afford to start it
    const c = tileCenter(world.map, workSpot(world, bp.tile));
    // (a whole building takes a crowd — but the wall line comes first: while walls are still to build, it waits its turn)
    const score = Math.hypot(c.x - x, c.y - y) - (bp.queued ? 150 : 0) - (bp.paid ? 200 : 0) + busy(bp.tile, bp.kind === 'wall' || bp.kind === 'rampart' ? 1 : bp.kind === 'block' ? 14 : 3) + (bp.kind === 'block' && wallsToDo ? 400 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { tile: bp.tile, kind: 'build' };
    }
  }
  // the dead heaped against a wall piece: once they are half way up it, clearing them is as urgent as a breach
  for (const w of state.barricades) {
    if ((w.pile ?? 0) < PILE_CLEAR_FROM || w.hp <= 0) continue;
    const c = tileCenter(world.map, w.tile);
    const score = Math.hypot(c.x - x, c.y - y) - 300 - 10 * w.pile! + busy(w.tile, 3);
    if (score < bestScore) {
      bestScore = score;
      best = { tile: w.tile, kind: 'repair' };
    }
  }
  if (mat < 1) return best;
  // a wall that is down is the most urgent thing there is
  for (const w of state.barricades) {
    if (w.hp > 0) continue;
    const c = tileCenter(world.map, w.tile);
    const score = Math.hypot(c.x - x, c.y - y) - 500 + busy(w.tile, 2);
    if (score < bestScore) {
      bestScore = score;
      best = { tile: w.tile, kind: 'repair' };
    }
  }
  if (best) return best;
  // broken or damaged turrets and tents: engineers / medics first (they're much faster), but anyone can help
  const tentMax = tentStats(world).hp;
  for (const t of base.tents ?? []) {
    if (t.hp >= tentMax * 0.75) continue;
    const c = tileCenter(world.map, t.tile);
    const score = Math.hypot(c.x - x, c.y - y) + t.hp * 3 - (cls === 'medic' || engineer ? 300 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { tile: t.tile, kind: 'repair' };
    }
  }
  for (const t of base.turrets ?? []) {
    if (t.hp >= turretStats(world).hp * 0.75) continue;
    const c = tileCenter(world.map, t.tile);
    const score = Math.hypot(c.x - x, c.y - y) + t.hp * 3 - (engineer ? 300 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { tile: t.tile, kind: 'repair' };
    }
  }
  for (const w of state.barricades) {
    if (w.old || w.hp >= pieceMax(maxHp, w) * 0.75) continue; // (the old line is left as it is)
    const c = tileCenter(world.map, w.tile);
    const score = Math.hypot(c.x - x, c.y - y) + w.hp * 4 + busy(w.tile, 2); // most damaged first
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
export type WorkResult = 'working' | 'stopped' | 'repaired' | BuildKind;
/** `cls`: who is working (engineers fix turrets at full speed, medics / engineers tents; others at half). */
export function workOn(world: World, tile: number, rate: number, maxHp: number, cls = 'civilian'): WorkResult {
  const { state } = world;
  const base = state.base!;
  const bp = base.blueprints?.find((b) => b.tile === tile);
  if (bp) {
    if (bp.kind === 'rampart' && !state.barricades.some((w) => w.tile === tile && !w.old)) {
      base.blueprints = base.blueprints!.filter((b) => b !== bp); // the wall piece it was for has gone (the line moved)
      return 'stopped';
    }
    if (bp.owe) return 'stopped';
    if (!bp.paid) {
      const metal = BUILD_METAL[bp.kind] ?? 0;
      const brick = bp.kind === 'rampart' ? RAMPART.brick : 0;
      if ((base.materials ?? 0) < BUILD_COST[bp.kind] || (base.metal ?? 0) < metal || (base.brick ?? 0) < brick) return 'stopped'; // ran out: drop it for now
      base.materials! -= BUILD_COST[bp.kind];
      base.metal = (base.metal ?? 0) - metal;
      base.brick = (base.brick ?? 0) - brick;
      bp.paid = true;
    }
    bp.work += bp.kind === 'wall' || bp.kind === 'rampart' ? rate * (1 + 0.3 * perk(state.perks, 'expand')) * (1 + 0.1 * gear(state, 'plans')) : rate; // expansion planning: new wall lines go up faster
    if (bp.work < (bp.need ?? BUILD_WORK[bp.kind])) return 'working';
    base.blueprints = base.blueprints!.filter((b) => b !== bp);
    if (bp.kind === 'wall') state.barricades.push({ tile, hp: maxHp });
    else if (bp.kind === 'rampart') {
      const w = state.barricades.find((x) => x.tile === tile);
      if (w) (w.ramp = true), (w.hp = Math.max(w.hp, maxHp) * RAMPART.strength);
    }
    else if (bp.kind === 'tower') base.towers!.push({ tile, guard: -1 });
    else if (bp.kind === 'turret') (base.turrets ??= []).push({ tile, hp: turretStats(world).hp, cd: 0, mag: 1 });
    else if (bp.kind === 'tent') (base.tents ??= []).push({ tile, hp: tentStats(world).hp });
    else if (bp.kind === 'depot') (base.tents ??= []).push({ tile, hp: tentStats(world).hp, ammo: true });
    else if (bp.kind === 'nest') base.towers!.push({ tile, guard: -1, nest: true });
    else if (bp.kind === 'block') finishBlock(world, bp);
    else if (bp.kind === 'armory') {
      base.armory = tile;
      if (!base.facilities!.includes('armory')) base.facilities!.push('armory');
    }
    else if (bp.kind === 'farm' || bp.kind === 'workshop' || bp.kind === 'clinic' || bp.kind === 'yard' || bp.kind === 'lab' || bp.kind === 'forge' || bp.kind === 'kiln' || bp.kind === 'refinery' || bp.kind === 'core') {
      (base.sites ??= []).push({ kind: bp.kind, tile, mode: 'auto' });
      if (!base.facilities!.includes(bp.kind)) base.facilities!.push(bp.kind);
    }
    return bp.kind;
  }
  const tent = base.tents?.find((t) => t.tile === tile);
  if (tent) {
    const maxT = tentStats(world).hp;
    if (tent.hp >= maxT) return 'repaired';
    const gain = Math.min(maxT - tent.hp, TURRET_REPAIR * rate * (cls === 'medic' || cls === 'engineer' ? 1 : 0.5));
    base.repairDebt = (base.repairDebt ?? 0) + gain / REPAIR_PER_MATERIAL;
    if (base.repairDebt >= 1) {
      if ((base.materials ?? 0) < 1) return 'stopped';
      base.materials! -= 1;
      base.repairDebt -= 1;
    }
    tent.hp += gain;
    return tent.hp >= maxT ? 'repaired' : 'working';
  }
  const turret = base.turrets?.find((t) => t.tile === tile);
  if (turret) {
    const maxT = turretStats(world).hp;
    if (turret.hp >= maxT) return 'repaired';
    const gain = Math.min(maxT - turret.hp, TURRET_REPAIR * rate * (cls === 'engineer' || gear(state, 'toolkit') ? 1 : 0.5) * (1 + 0.2 * gear(state, 'toolkit')));
    base.repairDebt = (base.repairDebt ?? 0) + gain / REPAIR_PER_MATERIAL;
    if (base.repairDebt >= 1) {
      if ((base.materials ?? 0) < 1) return 'stopped';
      base.materials! -= 1;
      base.repairDebt -= 1;
    }
    turret.hp += gain;
    return turret.hp >= maxT ? 'repaired' : 'working';
  }
  const wall = state.barricades.find((b) => b.tile === tile);
  if (!wall) return 'stopped';
  // first the heap: dragged away a body at a time (no wood needed)
  if ((wall.pile ?? 0) > 0 && wall.hp > 0) {
    wall.pile = Math.max(0, wall.pile! - 0.5 * rate * (cls === 'warrior' ? 3 : 1)); // (a blade makes short work of a heap)
    if (wall.pile > 0) return 'working';
    wall.pile = undefined;
  }
  // repairs use materials: 1 per REPAIR_PER_MATERIAL hp
  // (rapid-repair perk: each level mends 10% faster and gets 25% more out of each piece of wood)
  const rp = perk(state.perks, 'repair');
  const full = pieceMax(maxHp, wall);
  const gain = Math.min(full - wall.hp, REPAIR_RATE * rate * (1 + 0.1 * rp) * (1 + 0.1 * gear(state, 'plans')));
  base.repairDebt = (base.repairDebt ?? 0) + gain / (REPAIR_PER_MATERIAL * (1 + 0.25 * rp));
  if (base.repairDebt >= 1) {
    if ((base.materials ?? 0) < 1) return 'stopped';
    base.materials! -= 1;
    base.repairDebt -= 1;
  }
  wall.hp += gain;
  return wall.hp >= full ? 'repaired' : 'working';
}
