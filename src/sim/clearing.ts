// Floor clearing: a building the base owns is still full of the dead above its ground floor.
// Soldiers go in through the door and clear it one storey at a time (bottom up); a cleared
// storey opens its rooms for farms / workshops / clinics and gives up some loot.
// The fight inside is abstract: soldiers at the door vanish indoors, shoot and get bitten.
import { TILE, placeFloors, roomsPerFloor, sizeFactor } from './map';
import { tileCenter } from './nav';
import type { World, Human } from './world';
import { log, statsOf, gameClock, makeHuman } from './world';
import { ownedPlaces } from './territory';
import { perk } from './perks';
import { fightInside, infestedAt } from './infest';

/** Chance a cleared storey had survivors hiding in it (1, sometimes 2). */
export const SURVIVOR_CHANCE = 0.3;

/** Storeys cleared in a building. Saves from before floor clearing count everything as cleared. */
export function clearedFloors(world: World, place: number): number {
  const base = world.state.base;
  if (!base) return 0;
  if (!base.cleared) return Infinity;
  return base.cleared[place] ?? 0;
}

/** Which storey room k of a building is on. */
export const floorOfRoom = (world: World, place: number, k: number) => {
  return Math.floor(k / roomsPerFloor(world.map.places[place]));
};

/** Is room k open for use (its storey has been cleared)? */
export const roomOpen = (world: World, place: number, k: number) => floorOfRoom(world, place, k) < clearedFloors(world, place);

/** Owned buildings with storeys still to clear. */
export const uncleared = (world: World) => ownedPlaces(world).filter((i) => clearedFloors(world, i) < placeFloors(world.map.places[i]));

/** The building soldiers should clear next: the player's pick, else the nearest one to the main building. */
export function clearTarget(world: World): number {
  const base = world.state.base;
  if (!base) return -1;
  // the dead broke in somewhere: that comes first
  const invaded = ownedPlaces(world).filter((i) => infestedAt(world, i) > 0);
  if (invaded.length) return invaded[0];
  const left = uncleared(world);
  if (!left.length) return -1;
  if (base.clearOrder !== undefined && left.includes(base.clearOrder)) return base.clearOrder;
  const home = tileCenter(world.map, base.door);
  // a building of the zone nobody has been into yet (its ground floor still full of them) comes before
  // the upper storeys of the ones already in use: people can't shelter there, and the district isn't free
  const fresh = left.filter((i) => clearedFloors(world, i) < 1);
  if (fresh.length) left.splice(0, left.length, ...fresh);
  return left.sort((a, b) => {
    const ca = tileCenter(world.map, world.map.places[a].door);
    const cb = tileCenter(world.map, world.map.places[b].door);
    return Math.hypot(ca.x - home.x, ca.y - home.y) - Math.hypot(cb.x - home.x, cb.y - home.y);
  })[0];
}

/** Zombies on the storey being cleared (rolled when the first soldier goes in). */
function current(world: World, place: number) {
  const base = world.state.base!;
  if (!base.clearing || base.clearing.place !== place) {
    const day = gameClock(world.state.tick).day;
    // a storey of a big building holds more of them (by the square root of its size, up to 30)
    const big = Math.sqrt(sizeFactor(world.map.places[place]));
    const n = Math.max(1, Math.min(30, Math.round((2 + Math.floor(world.rng.next() * 3) + Math.floor(day / 2)) * big)));
    base.clearing = { place, floor: clearedFloors(world, place), left: n, total: n };
  }
  return base.clearing;
}

/** Soldiers inside a building clearing it. */
export const clearersAt = (world: World, place: number) =>
  world.state.humans.filter((h) => h.kind === 'soldier' && h.action === 'clear' && h.targetPlace === place && atDoor(world, h, place));

export const atDoor = (world: World, h: Human, place: number) => {
  const d = tileCenter(world.map, world.map.places[place].door);
  return Math.hypot(d.x - h.x, d.y - h.y) < 1.4 * TILE;
};

/** Player: clear this building next. */
export function orderClear(world: World, place: number): string | null {
  const base = world.state.base;
  if (!base) return '未有據點';
  if (!ownedPlaces(world).includes(place)) return '要係據點嘅建築';
  if (clearedFloors(world, place) >= placeFloors(world.map.places[place])) return '已經清晒';
  base.clearOrder = place;
  return null;
}

/** One tick of indoor fighting for a soldier at the door of the building being cleared. */
export function clearStep(world: World, h: Human, place: number) {
  const { state } = world;
  const base = state.base!;
  if (infestedAt(world, place) > 0) {
    fightInside(world, h, place); // intruders first: no storey progress until they're dead
    return;
  }
  if (base.cleared && (base.cleared[place] ?? 0) === 0) {
    base.cleared[place] = 1; // nobody left on the ground floor: it's clear, the storeys above come next
    return;
  }
  const c = current(world, place);
  const st = statsOf(world, h);
  // shooting at close quarters: easier to hit
  if ((state.tick + h.id) % Math.max(4, st.cooldown) === 0 && h.ammo >= st.ammoPerShot) {
    h.ammo -= st.ammoPerShot;
    if (world.rng.next() < Math.min(0.95, st.hit + 0.15 + 0.04 * perk(state.perks, 'indoor'))) {
      const k = Math.min(c.left, Math.max(1, Math.round(st.damage)));
      c.left -= k;
      h.kills += k;
      state.stats.kills += k;
      state.money += k;
      const r = state.roster.find((e) => e.id === h.id);
      if (r) r.kills = h.kills;
    }
  }
  // the dead bite back in the dark
  if (c.left > 0 && world.rng.next() < 0.0025 * (1 - 0.15 * perk(state.perks, 'indoor')) * Math.min(c.left, 4)) h.hp -= 0.1 * (1 - st.armor);
  if (c.left > 0) return;

  // storey cleared: open it up and take what's left in it
  (base.cleared ??= {})[place] = c.floor + 1;
  base.clearing = undefined;
  base.materials = (base.materials ?? 0) + 2;
  base.brick = (base.brick ?? 0) + 1;
  const gotMetal = world.rng.next() < 0.4;
  if (gotMetal) base.metal = (base.metal ?? 0) + 1;
  const stock = state.stock[base.place];
  const what = (['food', 'ammo', 'med'] as const)[Math.floor(world.rng.next() * 3)];
  stock[what]++;
  const p = world.map.places[place];
  // sometimes people were hiding up there: they come out and join the base
  let found = 0;
  // (they join whatever the head count: the clearing just freed a storey of beds anyway)
  if (world.rng.next() < SURVIVOR_CHANCE) found = world.rng.next() < 0.25 ? 2 : 1;
  const door = tileCenter(world.map, p.door);
  for (let i = 0; i < found; i++) {
    const s = makeHuman(world, 'civilian', door.x + (i - 0.5) * 6, door.y);
    s.recruited = true;
    s.leader = -1;
    state.humans.push(s);
    state.stock[base.place].food++; // they kept a little food up there
  }
  const done = c.floor + 1 >= placeFloors(p);
  if (done && base.clearOrder === place) base.clearOrder = undefined;
  const d = tileCenter(world.map, p.door);
  log(world, {
    type: 'floorclear',
    level: done || found ? 'major' : 'minor',
    who: h.name,
    x: d.x,
    y: d.y,
    data: { place: p.name, floor: c.floor + 1, floors: placeFloors(p), zombies: c.total, loot: what, found, metal: gotMetal ? 1 : 0 },
  });
}
