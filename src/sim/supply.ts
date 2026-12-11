// Ammo runners: civilians with the 'supply' job take ammo from the base's stock (at the
// main building's door) and carry it to soldiers in and around the base and to turrets.
// Turrets only fire from their own magazine, so without runners they run dry.
import { perk, RESUPPLY_TICKS } from './perks';
import { TILE } from './map';
import { tileCenter } from './nav';
import type { World, Human } from './world';
import { log, insideBase } from './world';
import { nearDepot, onBelt } from './turrets';

/** A soldier this low on ammo, near the base, gets a delivery. */
const SOLDIER_LOW = 0.5;
/** Inside the base a soldier tops himself up from the store whenever he is under this. */
const TOP_UP_BELOW = 0.9;
/** A turret magazine this low gets a delivery. */
const TURRET_LOW = 0.6;
/** One stock unit: +0.5 to a soldier's ammo, or a full turret magazine (10 shots). */
export const DELIVERY_SOLDIER = 0.5;

export interface SupplyTarget {
  kind: 'soldier' | 'turret';
  id: number; // soldier id or turret tile
  x: number;
  y: number;
  need: number; // 0–1, higher first
}

/** Soldiers near the base (inside its land or within 6 tiles of the main door) and turrets that need ammo. */
/** Do the turrets reload themselves from the stock right now? */
export const selfFed = (world: World) => perk(world.state.perks, 'autofeed') > 0 && (world.state.stock[world.state.base?.place ?? -1]?.ammo ?? 0) > 0;

/** Is there ammo in the store for soldiers on the base's land to help themselves to (so runners can leave them be)? */
export const soldiersSelfFed = (world: World) => (world.state.stock[world.state.base?.place ?? -1]?.ammo ?? 0) >= 1;

/** Where the resupply perk reaches: the base's land, and from level 3 also 3 / 6 / 9 tiles out from the wall line. */
export function selfArmHere(world: World, x: number, y: number): boolean {
  if (insideBase(world, x, y)) return true;
  const reach = (perk(world.state.perks, 'resupply') - 2) * 3 * TILE;
  if (reach <= 0) return false;
  for (const b of world.state.barricades) {
    const c = tileCenter(world.map, b.tile);
    if (Math.abs(c.x - x) <= reach && Math.abs(c.y - y) <= reach && Math.hypot(c.x - x, c.y - y) <= reach) return true;
  }
  return false;
}

/** Every soldier on the base's land (or inside one of its buildings) tops himself up from the store; one share
 *  from the stock (the same half-load a runner brings), then waits the perk's interval before the next. */
export function soldierFeedTick(world: World) {
  const { state } = world;
  const base = state.base;
  if (!base) return;
  const lv = perk(state.perks, 'resupply');
  const wait = RESUPPLY_TICKS[lv];
  const per = DELIVERY_SOLDIER * (1 + 0.1 * Math.max(0, lv - 1)); // what one share from the store fills (more per level past the first)
  const stock = state.stock[base.place];
  if (stock.ammo <= 0 && stock.food <= 0) return;
  for (const h of state.humans) {
    if (h.kind !== 'soldier') continue;
    // anything short of nearly full gets topped right up (paying for exactly what he takes), not only once he is half empty
    const wantAmmo = stock.ammo > 0 && h.ammo < TOP_UP_BELOW && (h.refillAt ?? 0) <= state.tick;
    const wantFood = stock.food > 0 && h.food < TOP_UP_BELOW && (h.eatAt ?? 0) <= state.tick;
    if (!wantAmmo && !wantFood) continue;
    if (h.inside === undefined ? !selfArmHere(world, h.x, h.y) : !(base.places ?? []).includes(h.inside)) continue;
    if (wantAmmo) {
      const shares = Math.min(stock.ammo, (1 - h.ammo) / per);
      stock.ammo -= shares;
      h.ammo = Math.min(1, h.ammo + shares * per);
      h.refillAt = state.tick + wait;
    }
    if (wantFood) {
      const shares = Math.min(stock.food, (1 - h.food) / per);
      stock.food -= shares;
      h.food = Math.min(1, h.food + shares * per);
      h.eatAt = state.tick + wait;
    }
  }
}

export function supplyTargets(world: World): SupplyTarget[] {
  const { state, map } = world;
  const base = state.base;
  if (!base) return [];
  const door = tileCenter(map, base.door);
  const out: SupplyTarget[] = [];
  // turrets on a belt (autofeed perk, ammo in stock) feed themselves: no runner needed
  const belt = selfFed(world);
  const stocked = state.stock[base.place].ammo > 0;
  const campFed = state.stock[base.place].ammo >= 1;
  const selfArm = soldiersSelfFed(world);
  for (const t of belt ? [] : base.turrets ?? []) {
    if (t.hp <= 0) continue;
    if (stocked && onBelt(world, t)) continue; // on the base's own land it reloads itself from the store
    const mag = t.mag ?? 1;
    if (mag >= TURRET_LOW) continue;
    const c = tileCenter(map, t.tile);
    out.push({ kind: 'turret', id: t.tile, x: c.x, y: c.y, need: 1.2 - mag }); // turrets can't fetch for themselves
  }
  for (const h of state.humans) {
    if (h.kind !== 'soldier' || h.ammo >= SOLDIER_LOW) continue;
    if (campFed && nearDepot(world, h.x, h.y)) continue; // an ammo camp is already re-arming this one
    if (selfArm && selfArmHere(world, h.x, h.y)) continue; // resupply perk: on the base's land he helps himself
    if (!insideBase(world, h.x, h.y) && Math.hypot(h.x - door.x, h.y - door.y) > 6 * TILE) continue;
    out.push({ kind: 'soldier', id: h.id, x: h.x, y: h.y, need: 1 - h.ammo });
  }
  return out.sort((a, b) => b.need - a.need);
}

function targetPos(world: World, kind: 'soldier' | 'turret', id: number) {
  if (kind === 'turret') {
    // (a turret that has since reloaded itself, or been filled from an ammo camp, no longer wants it)
    const t = world.state.base?.turrets?.find((x) => x.tile === id && x.hp > 0);
    return t && (t.mag ?? 1) < TURRET_LOW ? tileCenter(world.map, t.tile) : null;
  }
  // a soldier who has re-armed in the meantime (walked back in and helped himself, passed an ammo camp, or
  // another runner got there first) is dropped: the runner looks for someone else or carries it back to the store
  const h = world.state.humans.find((x) => x.id === id && x.kind === 'soldier');
  return h && h.ammo <= SOLDIER_LOW ? { x: h.x, y: h.y } : null;
}

/**
 * One tick of a runner. Returns where they want to walk next (or null to idle).
 * Empty-handed: go to the main door and pick up one unit if the stock has any.
 * Carrying: take it to the neediest target nobody else is already bringing ammo to.
 */
export function runnerStep(world: World, h: Human): { x: number; y: number } | null {
  const { state, map } = world;
  const base = state.base;
  if (!base) return null;
  const door = tileCenter(map, base.door);
  if (!h.carry) {
    if (Math.hypot(door.x - h.x, door.y - h.y) > 1.4 * TILE) return door;
    const stock = state.stock[base.place];
    if (stock.ammo <= 0) return null; // nothing to carry: wait at the door
    const taken = new Set(state.humans.filter((o) => o !== h && o.carry && o.supplyTo).map((o) => `${o.supplyTo!.kind}:${o.supplyTo!.id}`));
    const next = supplyTargets(world).find((t) => !taken.has(`${t.kind}:${t.id}`));
    if (!next) return null;
    stock.ammo--;
    h.carry = 1;
    h.supplyTo = { kind: next.kind, id: next.id };
    return { x: next.x, y: next.y };
  }
  // carrying: find the target (it may have moved, died, or been filled by someone else)
  const to = h.supplyTo;
  const pos = to ? targetPos(world, to.kind, to.id) : null;
  if (!to || !pos) {
    // pick another, or bring it back
    const next = supplyTargets(world)[0];
    if (next) {
      h.supplyTo = { kind: next.kind, id: next.id };
      return { x: next.x, y: next.y };
    }
    if (Math.hypot(door.x - h.x, door.y - h.y) <= 1.4 * TILE) {
      state.stock[base.place].ammo++;
      h.carry = 0;
      h.supplyTo = undefined;
      return null;
    }
    return door;
  }
  if (Math.hypot(pos.x - h.x, pos.y - h.y) > 1.3 * TILE) return pos;
  // hand it over
  if (to.kind === 'turret') {
    const t = base.turrets!.find((x) => x.tile === to.id)!;
    t.mag = 1;
    t.reload = undefined;
  } else {
    const s = state.humans.find((x) => x.id === to.id)!;
    s.ammo = Math.min(1, s.ammo + DELIVERY_SOLDIER);
  }
  log(world, { type: 'deliver', level: 'debug', who: h.name, x: h.x, y: h.y, data: { to: to.kind } });
  h.carry = 0;
  h.supplyTo = undefined;
  return door;
}
