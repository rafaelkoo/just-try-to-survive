// Infected inside buildings (Infection Free Zone style).
//  • Every building in the city starts with some of the dead inside. Soldiers have to go in and
//    clear it before they can search it (or set up a base in it). The fight is abstract: soldiers
//    at the door "go in", shoot, get bitten.
//  • Civilians shelter inside the zone's buildings (at work, at night, when an alarm goes).
//    The dead that reach a door with people behind it can break in; then they bite whoever is
//    inside until soldiers come and clear them out again.
import type { World, Human } from './world';
import { log, statsOf, gameClock, isNight, soldiers } from './world';
import { tileIndex } from './nav';
import { TILE, sizeFactor, placeFloors } from './map';
import { perk } from './perks';
import { tileCenter } from './nav';
import { ownedPlaces, placeOfTile } from './territory';

/** Infected inside building i (older saves: none). */
export const infestedAt = (world: World, i: number) => world.state.infested?.[i] ?? 0;

/** Starting infestation: a few in homes, more in the big buildings people ran to. */
export function initInfested(world: World) {
  const { rng } = world;
  world.state.infested = world.map.places.map((p) => {
    const [a, b] = p.kind === 'hospital' ? [5, 9] : p.kind === 'police' ? [4, 8] : p.kind === 'supermarket' ? [3, 6] : [1, 4];
    // bigger buildings hid more people (half to six times a standard block's)
    return Math.max(1, Math.round((a + Math.floor(rng.next() * (b - a + 1))) * Math.max(0.5, Math.min(6, sizeFactor(p)))));
  });
}

const atDoorOf = (world: World, h: Human, place: number, r = 1.4) => {
  const d = tileCenter(world.map, world.map.places[place].door);
  return Math.hypot(d.x - h.x, d.y - h.y) < r * TILE;
};

/** One tick of a soldier fighting the infected inside a building. Returns true while any are left. */
export function fightInside(world: World, h: Human, place: number): boolean {
  const { state } = world;
  const inf = state.infested!;
  if (inf[place] <= 0) return false;
  const st = statsOf(world, h);
  const tac = perk(state.perks, 'indoor');
  if ((state.tick + h.id) % Math.max(4, st.cooldown) === 0 && h.ammo >= st.ammoPerShot) {
    h.ammo -= st.ammoPerShot;
    if (world.rng.next() < Math.min(0.95, st.hit + 0.15 + 0.04 * tac)) {
      const k = Math.min(inf[place], Math.max(1, Math.round(st.damage)));
      inf[place] -= k;
      h.kills += k;
      state.stats.kills += k;
      state.money += k;
      const r = state.roster.find((e) => e.id === h.id);
      if (r) r.kills = h.kills;
    }
  }
  if (inf[place] > 0 && world.rng.next() < 0.0025 * (1 - 0.15 * tac) * Math.min(inf[place], 4)) h.hp -= 0.1 * (1 - st.armor);
  if (inf[place] > 0) return true;
  const p = world.map.places[place];
  const d = tileCenter(world.map, p.door);
  const owned = ownedPlaces(world).includes(place);
  // one count per building: a zone building's ground floor is these same dead — killing them clears storey 1
  const base = state.base;
  const ground = owned && !!base?.cleared && (base.cleared[place] ?? 0) === 0;
  if (ground) base!.cleared![place] = 1;
  log(world, { type: 'cleared', level: owned ? 'major' : 'minor', who: h.name, x: d.x, y: d.y, data: { place: p.name, owned: ground ? 2 : owned ? 1 : 0 } });
  return false;
}

/** Is this soldier inside a building right now (fighting or searching)? */
export function soldierInside(world: World, h: Human): number {
  if (h.kind !== 'soldier') return -1;
  if (h.action === 'scavenge' && h.targetPlace >= 0 && atDoorOf(world, h, h.targetPlace)) return h.targetPlace;
  if (h.action === 'clear' && h.targetPlace >= 0 && atDoorOf(world, h, h.targetPlace)) return h.targetPlace;
  return -1;
}

/** Where a sheltering civilian wants to be indoors now (-1: outdoors). */
export function shelterFor(world: World, h: Human): number {
  const base = world.state.base;
  if (!base || !h.recruited || h.kind !== 'civilian') return -1;
  if (h.job === 'supply' || h.job === 'train') return -1;
  // indoor workplace: inside that building
  if (h.site !== undefined && h.site >= 0) {
    const i = placeOfTile(world.map, h.site);
    if (i >= 0) return i;
  }
  // by day, people with a job but no workplace work out on the zone's land (tested: keeping them all
  // indoors invited more break-ins and cost ~2 days); at night everyone goes in
  if (h.job && !isNight(world.state.tick)) return -1;
  // night (or nothing to do): a building of the zone that's safe to be in — near, and not already packed
  // (people used to pile into the nearest one while the rest of the zone's buildings stood empty)
  // already settled somewhere safe: stay put
  if (h.inside !== undefined && h.inside >= 0 && infestedAt(world, h.inside) <= 0 && ownedPlaces(world).includes(h.inside)) return h.inside;
  const crowd = crowding(world);
  let best = -1;
  let bd = Infinity;
  for (const i of ownedPlaces(world)) {
    if (infestedAt(world, i) > 0) continue;
    const d = tileCenter(world.map, world.map.places[i].door);
    // each person already inside per bed counts like 25 tiles further away
    const beds = Math.max(1, (base.cleared ? base.cleared[i] ?? 0 : placeFloors(world.map.places[i])) * 6 * sizeFactor(world.map.places[i]));
    const inside = crowd.get(i) ?? 0;
    const dist = Math.hypot(d.x - h.x, d.y - h.y) + (inside / beds) * 25 * 16;
    if (dist < bd) (bd = dist), (best = i);
  }
  return best;
}

let crowdTick = -1;
let crowdMap = new Map<number, number>();
let crowdWorld: World | null = null;
/** How many people are in each building (counted once a tick). */
function crowding(world: World) {
  if (crowdTick !== world.state.tick || crowdWorld !== world) {
    crowdTick = world.state.tick;
    crowdWorld = world;
    crowdMap = new Map();
    for (const o of world.state.humans) {
      const i = o.inside ?? -1;
      if (i >= 0) crowdMap.set(i, (crowdMap.get(i) ?? 0) + 1);
    }
  }
  return crowdMap;
}

/** People sheltering inside building i. */
export const peopleInside = (world: World, i: number) => world.state.humans.filter((h) => h.inside === i);

/** Every few ticks: the dead at a sheltered door break in; inside, they bite. Buildings outside slowly fill up again. */
export function infestTick(world: World) {
  const { state, rng, map } = world;
  if (!state.infested) return;
  const base = state.base;
  // The sniper on a building's rooftop post is out of reach from the street, not from the stairs: the dead at
  // that door break in for him as they do for people sheltering, and once inside they are his to fight off.
  // (He used to be untouchable for good: a base down to its last sniper could neither be saved nor lost.)
  let roof: Map<number, Human> | null = null;
  // (whoever is standing there, posted or not: the dead cannot bite anyone on that tile, so the same test decides
  //  who has to face them on the stairs — going by the post's own roster left an unlisted man untouchable)
  let posts: Set<number> | null = null;
  for (const t of base?.towers ?? []) if (t.nest) (posts ??= new Set()).add(t.tile);
  if (posts) {
    for (const g of soldiers(state)) {
      if (g.hp <= 0) continue;
      const at = tileIndex(map, g.x, g.y);
      if (posts.has(at) && !roof?.has(at)) (roof ??= new Map()).set(at, g);
    }
  }
  if (roof) {
    for (const i of ownedPlaces(world)) {
      if (state.infested[i] <= 0) continue;
      const g = roof.get(map.places[i].door);
      if (!g) continue;
      fightInside(world, g, i);
      // (a stairwell full of them is more than one rifle holds: past the first few, every one more adds to the bites)
      const more = state.infested[i] - 4;
      if (more > 0 && rng.next() < 0.0025 * Math.min(more, 40)) g.hp -= 0.1 * (1 - statsOf(world, g).armor);
    }
  }
  if (base && state.tick % 5 === 0) {
    for (const i of ownedPlaces(world)) {
      const people = (crowding(world).get(i) ?? 0) + (roof?.has(map.places[i].door) ? 1 : 0);
      if (!people) continue;
      const door = tileCenter(map, map.places[i].door);
      if (!state.zombies.some((z) => z.hp > 0 && Math.hypot(z.x - door.x, z.y - door.y) <= TILE * 1.1)) continue; // nothing at this door
      // break-ins (reinforced doors: perk and the in-game project)
      const chance = 0.15 * (1 - 0.15 * perk(state.perks, 'doors')) * (base.facilities?.includes('gates') ? 0.5 : 1);
      let broke = 0;
      state.zombies = state.zombies.filter((z) => {
        if (z.hp <= 0 || Math.hypot(z.x - door.x, z.y - door.y) > TILE * 1.1 || rng.next() > chance) return true;
        broke++;
        return false;
      });
      if (broke) {
        state.infested[i] += broke;
        log(world, { type: 'breakin', level: 'major', x: door.x, y: door.y, data: { place: map.places[i].name, n: broke, people } });
      }
    }
  }
  if (base && state.tick % 10 === 0) {
    for (const i of ownedPlaces(world)) {
      if (state.infested[i] <= 0) continue;
      const inside = peopleInside(world, i);
      for (let k = 0; k < Math.min(3, state.infested[i]) && inside.length; k++) {
        if (rng.next() > 0.25) continue;
        const v = inside.splice(Math.floor(rng.next() * inside.length), 1)[0];
        v.hp = 0; // bitten in the dark (the death code turns some of them)
        v.inside = undefined;
      }
      // the others try to get out
      for (const v of inside) if (rng.next() < 0.3) v.inside = undefined;
    }
  }
  // a zone building with nobody left on its ground floor (searched earlier, or never had any): storey 1 is clear
  if (base?.cleared && state.tick % 30 === 3) for (const i of ownedPlaces(world)) if ((base.cleared[i] ?? 0) === 0 && state.infested[i] <= 0) base.cleared[i] = 1;
  // dawn: the dead drift back into buildings nobody holds
  if (state.tick % 1440 === 22 * 60) {
    const owned = new Set(ownedPlaces(world));
    const day = gameClock(state.tick).day;
    state.infested.forEach((n, i) => {
      if (!owned.has(i) && n < 4 + day && rng.next() < 0.35) state.infested![i] = n + 1;
    });
  }
}
