// Expeditions: a small squad leaves the map for a day to raid the districts around it
// (like Infection Free Zone's expeditions, but run by the commander). While away they don't
// defend the base. Radio reports come in every few hours; they bring back materials, now and
// then survivors, and the virus samples the vaccine research needs.
import type { World, Human } from './world';
import { log, makeHuman, isNight, gameClock } from './world';
import { tileCenter } from './nav';
import { perk } from './perks';
import { hasTech } from './research';

export const EXPEDITION_TICKS = 24 * 60; // a full day out
const REPORT_EVERY = 6 * 60;
const SIZE = 2;

export interface Expedition {
  members: Human[];
  back: number; // tick
  nextReport: number;
  loot: { wood: number; metal: number; brick: number; food: number; ammo: number; med: number; samples: number; survivors: number };
}

/** Soldiers out on an expedition still count as alive (for the lose check). */
export const awaySoldiers = (world: World) => world.state.expedition?.members.length ?? 0;

/** Can a squad go now? Daytime morning, walls up, enough soldiers left behind. */
export function canSend(world: World, ordered: boolean): string | null {
  const { state } = world;
  const base = state.base;
  if (!base) return '未有據點';
  if (state.expedition) return '已經有遠征隊喺出面';
  const h = Number(gameClock(state.tick).hh);
  if (isNight(state.tick) || h < 6 || h > 13) return '要朝早出發（6 點至 1 點）';
  const fit = state.humans.filter((s) => s.kind === 'soldier' && s.hp > 0.7 && s.ammo > 0.5 && s.action !== 'clear');
  if (fit.length < SIZE) return `要有 ${SIZE} 個夠血夠彈嘅兵`;
  const soldiers = state.humans.filter((s) => s.kind === 'soldier').length;
  // the commander keeps one soldier per block + 2 at home; a player's order only keeps 2
  const keep = ordered ? 2 : (base.places?.length ?? 1) + 2;
  if (soldiers - SIZE < keep) return `出發之後據點要留低最少 ${keep} 個兵`;
  if ((base.blueprints ?? []).some((b) => b.kind === 'wall')) return '要先封好街口';
  return null;
}

/** Send a squad out (AI or the player's order). */
export function sendExpedition(world: World) {
  const { state } = world;
  const members = state.humans
    .filter((s) => s.kind === 'soldier' && s.hp > 0.7 && s.ammo > 0.5 && s.action !== 'clear')
    .sort((a, b) => b.hp + b.ammo - (a.hp + a.ammo))
    .slice(0, SIZE);
  state.humans = state.humans.filter((s) => !members.includes(s));
  for (const m of members) (m.path = []), (m.action = 'idle');
  state.expedition = {
    members,
    back: state.tick + EXPEDITION_TICKS,
    nextReport: state.tick + REPORT_EVERY,
    loot: { wood: 0, metal: 0, brick: 0, food: 0, ammo: 0, med: 0, samples: 0, survivors: 0 },
  };
  state.base!.lastExpedition = state.tick;
  log(world, { type: 'expedition', level: 'major', data: { what: 'leave', names: members.map((m) => m.name).join('、') } });
}

/** Every tick: radio reports, and the squad coming home. */
export function expeditionTick(world: World) {
  const { state, rng } = world;
  const base = state.base;
  if (!base) return;
  const ex = state.expedition;
  if (!ex) {
    // the commander sends one when the base can spare it (once a day at most), or when the player ordered it
    if (state.tick % 30) return;
    const ordered = !!base.expOrder;
    const rested = base.lastExpedition === undefined || state.tick - base.lastExpedition > 2 * EXPEDITION_TICKS;
    if ((ordered || rested) && !canSend(world, ordered)) {
      base.expOrder = false;
      sendExpedition(world);
    }
    return;
  }
  if (state.tick >= ex.nextReport && state.tick < ex.back) {
    ex.nextReport += REPORT_EVERY;
    const roll = rng.next();
    const l = ex.loot;
    let what = '';
    const vet = perk(state.perks, 'expedition');
    const more = (1 + 0.2 * vet) * (hasTech(world, 'logistics') ? 1.5 : 1);
    if (roll < 0.2 - 0.03 * vet) {
      // ambush: someone gets hurt
      const m = ex.members[Math.floor(rng.next() * ex.members.length)];
      m.hp -= 0.3;
      what = 'ambush';
      if (m.hp <= 0) {
        ex.members = ex.members.filter((x) => x !== m);
        state.stats.soldiersLost++;
        log(world, { type: 'expedition', level: 'major', data: { what: 'lost', names: m.name } });
      } else log(world, { type: 'expedition', level: 'minor', data: { what, names: m.name } });
    } else if (roll < 0.45) {
      l.samples++;
      log(world, { type: 'expedition', level: 'major', data: { what: 'sample' } });
    } else if (roll < 0.6) {
      l.survivors += 1 + (rng.next() < 0.4 ? 1 : 0);
      log(world, { type: 'expedition', level: 'minor', data: { what: 'survivors', n: l.survivors } });
    } else {
      const w = Math.round((3 + Math.floor(rng.next() * 4)) * more);
      const m = Math.round((1 + Math.floor(rng.next() * 3)) * more);
      const b = Math.round((1 + Math.floor(rng.next() * 3)) * more);
      l.wood += w;
      l.metal += m;
      l.brick += b;
      const s = (['food', 'ammo', 'med'] as const)[Math.floor(rng.next() * 3)];
      l[s] += 2;
      log(world, { type: 'expedition', level: 'minor', data: { what: 'loot', wood: w, metal: m, brick: b } });
    }
    if (!ex.members.length) state.expedition = undefined;
    return;
  }
  if (state.tick < ex.back) return;
  // home: back in at the main door with everything they found
  const door = tileCenter(world.map, base.door);
  for (const m of ex.members) {
    m.x = door.x + (rng.next() - 0.5) * 10;
    m.y = door.y + (rng.next() - 0.5) * 10;
    m.ammo = Math.max(0.2, m.ammo - 0.3);
    state.humans.push(m);
  }
  const l = ex.loot;
  base.materials = (base.materials ?? 0) + l.wood;
  base.metal = (base.metal ?? 0) + l.metal;
  base.brick = (base.brick ?? 0) + l.brick;
  base.samples = (base.samples ?? 0) + l.samples;
  const stock = state.stock[base.place];
  stock.food += l.food;
  stock.ammo += l.ammo;
  stock.med += l.med;
  for (let i = 0; i < l.survivors; i++) {
    const c = makeHuman(world, 'civilian', door.x + (i - 1) * 6, door.y + 6);
    c.recruited = true;
    c.leader = -1;
    state.humans.push(c);
  }
  state.expedition = undefined;
  log(world, { type: 'expedition', level: 'major', data: { what: 'back', names: ex.members.map((m) => m.name).join('、'), ...l } });
}
