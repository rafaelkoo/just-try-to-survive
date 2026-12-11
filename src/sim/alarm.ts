// Tower lookouts: a soldier standing on a tower watches as far as the searchlight reaches.
// Buildings block the view. Zombies coming at the base (or already inside it) raise an
// alarm: civilians near it run for the main building, free soldiers go to meet it, and
// every squad's blackboard gets the threat.
import { TILE, T } from './map';
import { tileCenter, tileIndex } from './nav';
import type { World, Human } from './world';
import { log, insideBase, soldiers, humanById } from './world';
import { towerAt } from './base';
import { borderTiles } from './territory';
import { postThreat } from './squads';
import { perk } from './perks';
import { hasRampart } from './fortress';

/** How far a lookout sees: the searchlight's reach. */
export const WATCH_RANGE = 22 * TILE;
/** Zombies this close to the land count as coming in. */
const APPROACH = 6 * TILE;
/** How long an alarm stays up without being seen again. */
export const ALARM_TTL = 40;
/** Civilians this close to an alarm run inside. */
export const ALARM_FLEE = 5 * TILE;

export interface Alarm {
  x: number;
  y: number;
  /** where defenders should stand: the alarm itself if it's inside, else the wall line nearest it */
  gx: number;
  gy: number;
  n: number; // zombies seen there
  inside: boolean; // already within the walls
  t: number; // tick last seen
  tower: number; // tower tile that saw it (-1: a wall being hit raised it)
  send: number; // soldiers to send
  urgent?: boolean; // drop everything (defence call level 3)
  by: string; // lookout's name
}

/** Line of sight on the tile map: buildings block, everything else is see-through. */
export function canSee(world: World, x0: number, y0: number, x1: number, y1: number): boolean {
  const { map } = world;
  const d = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.ceil(d / (TILE / 2));
  const start = tileIndex(map, x0, y0);
  const end = tileIndex(map, x1, y1);
  for (let i = 1; i < steps; i++) {
    const t = tileIndex(map, x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps);
    if (t === start || t === end) continue;
    if (map.tiles[t] === T.Building) return false;
  }
  return true;
}

const DIRS = ['東', '東南', '南', '西南', '西', '西北', '北', '東北'];
function direction(fromX: number, fromY: number, x: number, y: number) {
  const a = Math.atan2(y - fromY, x - fromX);
  return DIRS[(Math.round(a / (Math.PI / 4)) + 8) % 8];
}

/** Every 10 ticks: lookouts scan, alarms are raised, old ones fade. */
export function towerWatch(world: World) {
  const { state, map } = world;
  const base = state.base;
  state.alarms = (state.alarms ?? []).filter((a) => state.tick - a.t <= ALARM_TTL);
  for (const a of state.alarms) a.send ??= 1;
  if (!base?.towers?.length) return;
  const border = borderTiles(world).map((t) => tileCenter(map, t));
  const home = tileCenter(map, base.door);

  for (const tw of base.towers) {
    const guard0 = humanById(state, tw.guard);
    const guard = guard0?.kind === 'soldier' ? guard0 : undefined;
    if (!guard || towerAt(world, guard)?.tile !== tw.tile) continue; // nobody up there yet
    const c = tileCenter(map, tw.tile);
    // group what this lookout can see into 4-tile cells
    const cells = new Map<number, { x: number; y: number; n: number; inside: boolean }>();
    for (const z of state.zombies) {
      if (Math.abs(z.x - c.x) > WATCH_RANGE || Math.abs(z.y - c.y) > WATCH_RANGE) continue;
      if (Math.hypot(z.x - c.x, z.y - c.y) > WATCH_RANGE) continue;
      const inside = insideBase(world, z.x, z.y);
      if (!inside && !border.some((b) => Math.abs(b.x - z.x) + Math.abs(b.y - z.y) < APPROACH * 1.2 && Math.hypot(b.x - z.x, b.y - z.y) < APPROACH)) continue;
      if (!canSee(world, c.x, c.y, z.x, z.y)) continue;
      const key = Math.floor(z.x / (4 * TILE)) * 10000 + Math.floor(z.y / (4 * TILE));
      const cell = cells.get(key);
      if (cell) {
        cell.x += z.x;
        cell.y += z.y;
        cell.n++;
        cell.inside ||= inside;
      } else cells.set(key, { x: z.x, y: z.y, n: 1, inside });
    }
    for (const cell of cells.values()) {
      const x = cell.x / cell.n;
      const y = cell.y / cell.n;
      let gx = x;
      let gy = y;
      if (!cell.inside) {
        // stand behind the wall nearest them, a few steps in (not on the wall, where they'd get bitten)
        let bd = Infinity;
        for (const b of border) {
          const d = Math.hypot(b.x - x, b.y - y);
          if (d < bd) (bd = d), (gx = b.x), (gy = b.y);
        }
        const dx = home.x - gx;
        const dy = home.y - gy;
        const len = Math.hypot(dx, dy) || 1;
        const back = Math.min(len, (hasRampart(world) ? 1.2 : 3) * TILE); // with a rampart they fight from the wall itself
        gx += (dx / len) * back;
        gy += (dy / len) * back;
      }
      const old = state.alarms.find((a) => Math.hypot(a.x - x, a.y - y) < 5 * TILE);
      if (old) {
        const n = Math.max(cell.n, old.n);
        Object.assign(old, { x, y, gx, gy, n, inside: cell.inside || old.inside, t: state.tick, tower: tw.tile, by: guard.name, send: Math.max(old.send, towerSend(cell)) });
        continue;
      }
      state.alarms.push({ x, y, gx, gy, n: cell.n, inside: cell.inside, t: state.tick, tower: tw.tile, by: guard.name, send: towerSend(cell) });
      if (cell.inside || cell.n >= 6) postThreat(world, x, y, cell.n, guard.name);
      // shout it once per new spot (a handful of stragglers is only a minor note)
      log(world, {
        type: 'alarm',
        level: cell.inside || cell.n >= 8 ? 'major' : 'minor',
        who: guard.name,
        x,
        y,
        data: { n: cell.n, inside: cell.inside ? 1 : 0, dir: direction(home.x, home.y, x, y) },
      });
    }
  }
}

/** A lookout counts them: one soldier per 4 (none for a couple of stragglers at the wall). */
function towerSend(cell: { n: number; inside: boolean }) {
  if (!cell.inside && cell.n < 4) return 0;
  return Math.max(1, Math.ceil(cell.n / 4));
}

/**
 * Defence call (medal perk): a wall being hit calls soldiers even with no tower manned.
 * Level 1 sends the nearest soldier; level 2 counts the attackers (1 soldier per 4);
 * level 3 sends 1 per 3 and they drop what they're doing.
 */
export function wallWatch(world: World) {
  const { state, map } = world;
  const lv = perk(state.perks, 'defence');
  const base = state.base;
  if (!lv || !base) return;
  const home = tileCenter(map, base.door);
  for (const w of state.barricades) {
    if (w.hitAt === undefined || state.tick - w.hitAt > 15) continue;
    const c = tileCenter(map, w.tile);
    if (state.alarms!.some((a) => Math.hypot(a.x - c.x, a.y - c.y) < 4 * TILE)) {
      // already called: refresh it
      for (const a of state.alarms!) if (Math.hypot(a.x - c.x, a.y - c.y) < 4 * TILE) a.t = state.tick;
      continue;
    }
    let n = 0;
    for (const z of state.zombies) if (Math.abs(z.x - c.x) < 4 * TILE && Math.abs(z.y - c.y) < 4 * TILE) n++;
    if (!n) continue;
    const dx = home.x - c.x;
    const dy = home.y - c.y;
    const len = Math.hypot(dx, dy) || 1;
    const back = Math.min(len, (hasRampart(world) ? 1.2 : 3) * TILE); // with a rampart they fight from the wall itself
    const send = lv === 1 ? 1 : Math.max(1, Math.ceil(n / (lv >= 3 ? 3 : 4)));
    state.alarms!.push({
      x: c.x,
      y: c.y,
      gx: c.x + (dx / len) * back,
      gy: c.y + (dy / len) * back,
      n: lv >= 2 ? n : 0,
      inside: false,
      t: state.tick,
      tower: -1,
      by: '路障',
      send,
      urgent: lv >= 3,
    });
    log(world, { type: 'defend', level: 'minor', x: c.x, y: c.y, data: { n: lv >= 2 ? n : 0, send, dir: direction(home.x, home.y, c.x, c.y) } });
  }
}

/** The closest live alarm within `range` of a point, if any. */
export function nearAlarm(world: World, x: number, y: number, range: number, any = false): Alarm | undefined {
  let best: Alarm | undefined;
  let bd = range;
  for (const a of world.state.alarms ?? []) {
    const d = Math.hypot(a.x - x, a.y - y);
    // behind standing walls people keep working (builders repair under attack); only a breach sends them running
    if (!a.inside && !any) continue;
    if (d < bd) {
      bd = d;
      best = a;
    }
  }
  return best;
}

/** The alarm this soldier should answer: one still short of soldiers, where this soldier is among the nearest free ones. */
const rolls = new WeakMap<Alarm, { tick: number; there: number; able: number[] }>();
function alarmRoll(world: World, a: Alarm) {
  const { state } = world;
  let r = rolls.get(a);
  if (r && r.tick === state.tick) return r;
  r = { tick: state.tick, there: 0, able: [] };
  for (const o of soldiers(state)) {
    const od = Math.hypot(o.x - a.gx, o.y - a.gy);
    if (od < 5 * TILE) r.there++;
    // only the `need` nearest soldiers who could go (not on a tower, not hurt or dry) answer
    else if (o.role !== 'tower' && o.hp > 0.4 && o.ammo > 0.2) r.able.push(od);
  }
  r.able.sort((x, y) => x - y);
  rolls.set(a, r);
  return r;
}

export function alarmFor(world: World, h: Human): Alarm | undefined {
  const { state } = world;
  let best: Alarm | undefined;
  let bd = 28 * TILE;
  for (const a of state.alarms ?? []) {
    if (a.send <= 0) continue;
    const d = Math.hypot(a.gx - h.x, a.gy - h.y);
    if (d > bd) continue;
    // Who is already there, and how many able soldiers are nearer than this one: worked out once a tick for each
    // alarm (a sorted list of distances), not by every soldier looking at every other soldier.
    const roll = alarmRoll(world, a);
    const there = roll.there - (d < 5 * TILE ? 1 : 0);
    let lo = 0, hi = roll.able.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (roll.able[mid] < d) lo = mid + 1;
      else hi = mid;
    }
    const closer = lo;
    const need = a.send - there;
    if (need <= 0) continue;
    if (closer >= need) continue;
    bd = d;
    best = a;
  }
  return best;
}
