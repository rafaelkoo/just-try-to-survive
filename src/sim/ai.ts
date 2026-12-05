// Soldier Utility AI (layer 1).
// Every 0.5 s each soldier scores every action from its needs, then does the best one.
import { TILE } from './map';
import { nearestWalkable, tileCenter, tileIndex, walkableTile } from './nav';
import {
  World,
  Human,
  Zombie,
  Need,
  Action,
  Priority,
  AMMO_PER_SHOT,
  GUN_RANGE,
  HIT_CHANCE,
  SHOT_COOLDOWN,
  SEARCH_TICKS,
  SPEED,
  alertZombies,
  followPath,
  log,
  pathTo,
  recruit,
} from './world';
import { writeBoard, squadOf, knownThreatNear } from './squads';

type Weights = Record<'fight' | 'flee' | 'scavenge' | 'rescue' | 'order', number>;

/** How the player's priority button bends the scores. */
export const PRIORITY_WEIGHTS: Record<Priority, Weights> = {
  balanced: { fight: 1, flee: 1, scavenge: 1, rescue: 1, order: 1 },
  rescue: { fight: 1, flee: 1, scavenge: 0.8, rescue: 1.8, order: 1 },
  scavenge: { fight: 1, flee: 1, scavenge: 1.5, rescue: 0.7, order: 1 },
  defend: { fight: 1.4, flee: 0.8, scavenge: 0.9, rescue: 0.6, order: 1.3 },
};

export const NEED_LABEL: Record<Need, string> = { food: '食物', ammo: '彈藥', med: '醫療包' };
const INERTIA = 0.08;
const RESCUE_GIVE_UP = 200; // ticks chasing one civilian before giving up for a while
const pct = (v: number) => `${Math.round(Math.max(0, v) * 100)}%`;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function threat(world: World, h: Human) {
  let near = 0;
  let nearest: Zombie | null = null;
  let nd = Infinity;
  for (const z of world.state.zombies) {
    const d = Math.hypot(z.x - h.x, z.y - h.y);
    if (d < 6 * TILE) near++;
    if (d < nd) {
      nd = d;
      nearest = z;
    }
  }
  return { near, nearest, nd, safety: clamp01(1 - near / 6) };
}

interface Source {
  place: number;
  crate: number;
  tile: number;
  d: number; // tiles (Manhattan)
}

function bestSource(world: World, h: Human, need: Need): Source | null {
  const { map, state } = world;
  const hx = h.x / TILE;
  const hy = h.y / TILE;
  let best: Source | null = null;
  for (const c of state.crates) {
    if (c.need !== need || c.units <= 0) continue;
    const d = Math.abs(c.x / TILE - hx) + Math.abs(c.y / TILE - hy);
    if (!best || d < best.d) best = { place: -1, crate: c.id, tile: tileIndex(map, c.x, c.y), d: d * 0.8 };
  }
  map.places.forEach((p, i) => {
    if (state.stock[i][need] <= 0) return;
    const c = tileCenter(map, p.door);
    const d = Math.abs(c.x / TILE - hx) + Math.abs(c.y / TILE - hy);
    if (!best || d < best.d) best = { place: i, crate: -1, tile: p.door, d };
  });
  return best;
}

function needValue(h: Human, need: Need): number {
  if (need === 'food') return 1 - h.food;
  if (need === 'ammo') return 1 - h.ammo;
  if (h.meds === 0) return Math.max(0.3, 1 - h.hp);
  return h.meds === 1 ? 0.15 : 0;
}

export function decideSoldier(world: World, h: Human) {
  const { state } = world;
  const t = threat(world, h);
  const w = PRIORITY_WEIGHTS[state.priority];
  const canShoot = h.ammo >= AMMO_PER_SHOT;
  const s: Record<Action, number> = { fight: 0, flee: 0, scavenge: 0, rescue: 0, heal: 0, rest: 0, order: 0, support: 0, idle: 0.08 };
  writeBoard(world, h, t.near);
  const squad = squadOf(state, h);

  // fight: a zombie in range and bullets left
  if (t.nearest && t.nd <= GUN_RANGE && canShoot) s.fight = (0.45 + 0.5 * h.hp) * (t.near > 8 ? 0.6 : 1) * w.fight;

  // flee: surrounded, hurt, or out of ammo with zombies close
  if (t.near > 0) {
    s.flee =
      ((1 - t.safety) ** 2 * 0.7 + (1 - h.hp) ** 2 * (1 - t.safety) * 1.6 + (!canShoot && t.nd < 4 * TILE ? 1 : 0)) * w.flee;
  }

  if (h.meds > 0 && h.hp < 0.6) s.heal = (1 - h.hp) * 1.3;
  if (h.hp < 0.95 && t.near === 0) s.rest = (1 - h.hp) * 0.6;

  // scavenge: the most needed supply, weighed by distance and danger
  let scav: { need: Need; src: Source } | null = null;
  for (const need of ['food', 'ammo', 'med'] as Need[]) {
    const v = needValue(h, need);
    if (v < 0.05) continue;
    const src = bestSource(world, h, need);
    if (!src) continue;
    let score = v * v * (1 / (1 + src.d / 25)) * (0.4 + 0.6 * t.safety) * 1.6 * w.scavenge;
    if (src.crate >= 0) score *= 1.2;
    const sc = tileCenter(world.map, src.tile);
    if (knownThreatNear(state, h, sc.x, sc.y)) score *= 0.5; // a squad-mate saw a horde there
    if (score > s.scavenge) {
      s.scavenge = score;
      scav = { need, src };
    }
  }
  if (h.busy > 0 && h.action === 'scavenge') s.scavenge += 0.4; // finish searching

  // rescue: closest civilian nobody has picked up yet — seen myself (15 tiles)
  // or written on the squad board by a squad-mate (30 tiles)
  const onBoard = new Set(squad?.board.filter((b) => b.kind === 'civilian').map((b) => b.id) ?? []);
  let civ: Human | null = null;
  let cd = Infinity;
  for (const o of state.humans) {
    if (o.kind !== 'civilian' || o.recruited) continue;
    if (o.id === h.skipId && state.tick < (h.skipUntil ?? 0)) continue;
    const d = Math.hypot(o.x - h.x, o.y - h.y);
    const limit = onBoard.has(o.id) ? 30 * TILE : 15 * TILE;
    if (d > limit) continue;
    const pref = h.role === 'rescuer' && h.roleTarget === o.id ? 0 : d; // assigned target first
    if (pref < cd) {
      cd = pref;
      civ = o;
    }
  }
  if (civ) {
    const d = Math.hypot(civ.x - h.x, civ.y - h.y);
    s.rescue = (0.35 + 0.35 * Math.max(0, 1 - d / (30 * TILE))) * (0.4 + 0.6 * t.safety) * w.rescue;
  }

  // support: the leader told me to cover a squad-mate in trouble
  const mate = h.role === 'cover' ? state.humans.find((o) => o.id === h.roleTarget) : undefined;
  if (mate && Math.hypot(mate.x - h.x, mate.y - h.y) > 2 * TILE) s.support = 0.6 * w.fight;

  // role bonus: the leader's plan nudges scores, it doesn't override them
  if (h.role === 'scavenger' && s.scavenge > 0) s.scavenge += 0.25;
  if (h.role === 'rescuer' && s.rescue > 0) s.rescue += 0.3;
  if (h.role === 'guard' && s.fight > 0) s.fight += 0.1;

  if (state.marker && Math.hypot(state.marker.x - h.x, state.marker.y - h.y) > 1.5 * TILE) s.order = 0.5 * w.order;

  if (s[h.action] > 0) s[h.action] += INERTIA;

  let best: Action = 'idle';
  for (const k of Object.keys(s) as Action[]) if (s[k] > s[best]) best = k;

  const prev = h.action;
  h.scores = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v * 100) / 100]));
  h.action = best;

  switch (best) {
    case 'fight':
      h.reason = `${Math.max(1, t.near)} 隻喪屍接近`;
      h.path = [];
      break;
    case 'flee':
      h.reason = !canShoot ? '冇子彈' : h.hp < 0.5 ? `受傷（${pct(h.hp)}）` : `被包圍（${t.near} 隻）`;
      if (prev !== 'flee' || h.path.length === 0) h.path = fleePath(world, h);
      break;
    case 'scavenge': {
      if (h.busy > 0) break;
      const { need, src } = scav!;
      h.need = need;
      h.reason =
        need === 'med'
          ? h.hp < 0.7
            ? `受傷（${pct(h.hp)}），要醫療包`
            : '冇醫療包'
          : `${NEED_LABEL[need]}不足（${pct(need === 'food' ? h.food : h.ammo)}）`;
      if (prev !== 'scavenge' || h.targetPlace !== src.place || h.targetCrate !== src.crate || h.path.length === 0) {
        h.targetPlace = src.place;
        h.targetCrate = src.crate;
        pathTo(world, h, src.tile);
      }
      break;
    }
    case 'rescue':
      if (prev !== 'rescue' || h.targetId !== civ!.id) h.rescueSince = state.tick;
      if (state.tick - (h.rescueSince ?? state.tick) > RESCUE_GIVE_UP) {
        // can't reach them (or they keep running): leave them for a while instead of chasing forever
        h.skipId = civ!.id;
        h.skipUntil = state.tick + 600;
        h.action = 'idle';
        h.reason = `追唔到${civ!.name}，晏啲再試`;
        h.path = [];
        break;
      }
      h.reason = `見到平民${civ!.name}`;
      h.targetId = civ!.id;
      pathTo(world, h, tileIndex(world.map, civ!.x, civ!.y));
      break;
    case 'heal':
      h.reason = `受傷（${pct(h.hp)}）`;
      h.path = [];
      break;
    case 'rest':
      h.reason = '附近安全，休息';
      h.path = [];
      break;
    case 'order':
      h.reason = '去集合點';
      if (prev !== 'order' || h.path.length === 0) pathTo(world, h, tileIndex(world.map, state.marker!.x, state.marker!.y));
      break;
    case 'support':
      h.reason = `隊長叫我去支援${mate!.name}`;
      if (prev !== 'support' || h.path.length === 0 || state.tick % 15 === 0) pathTo(world, h, tileIndex(world.map, mate!.x, mate!.y));
      break;
    case 'idle':
      h.reason = squad && squad.members.length > 1 && squad.leader !== h.id ? '跟住隊長巡邏' : '冇急事，四圍巡邏';
      break;
  }
  if (best !== 'scavenge') h.busy = 0;

  if (best !== prev) {
    log(world, { type: 'action', level: 'debug', who: h.name, x: h.x, y: h.y, data: { from: prev, to: best, reason: h.reason } });
    if (best === 'flee') log(world, { type: 'flee', level: 'minor', who: h.name, x: h.x, y: h.y, data: { reason: h.reason } });
  }
}

/** Pick the nearby tile furthest from zombies and path there. */
function fleePath(world: World, h: Human): number[] {
  const { map, rng, state } = world;
  let bestTile = -1;
  let bestScore = -1;
  for (let i = 0; i < 20; i++) {
    const tile = nearestWalkable(map, h.x + (rng.next() - 0.5) * 20 * TILE, h.y + (rng.next() - 0.5) * 20 * TILE);
    if (!walkableTile(map, tile)) continue;
    const c = tileCenter(map, tile);
    let minD = 20 * TILE;
    for (const z of state.zombies) minD = Math.min(minD, Math.hypot(z.x - c.x, z.y - c.y));
    if (minD > bestScore) {
      bestScore = minD;
      bestTile = tile;
    }
  }
  if (bestTile < 0) return [];
  pathTo(world, h, bestTile);
  return h.path;
}

function nearestZombie(world: World, h: Human) {
  let z: Zombie | null = null;
  let d = Infinity;
  for (const o of world.state.zombies) {
    const od = Math.hypot(o.x - h.x, o.y - h.y);
    if (od < d) {
      d = od;
      z = o;
    }
  }
  return { z, d };
}

function shoot(world: World, h: Human, z: Zombie) {
  if (h.shootCd > 0 || h.ammo < AMMO_PER_SHOT) return;
  const { state, rng } = world;
  h.shootCd = SHOT_COOLDOWN;
  h.ammo -= AMMO_PER_SHOT;
  world.fx.shots.push({ x1: h.x, y1: h.y, x2: z.x, y2: z.y, t: state.tick });
  if (rng.next() < HIT_CHANCE) {
    z.hp -= 1;
    z.lastHitBy = h.id;
  }
  alertZombies(world, h.x, h.y, 10 * TILE, state.tick + 60); // gunfire draws the horde
}

function gain(h: Human, need: Need) {
  if (need === 'food') h.food = Math.min(1, h.food + 0.5);
  else if (need === 'ammo') h.ammo = Math.min(1, h.ammo + 0.5);
  else h.meds++;
}

export function actSoldier(world: World, h: Human) {
  const { state, map } = world;
  if (h.shootCd > 0) h.shootCd--;
  const { z, d } = nearestZombie(world, h);
  const snapShot = () => {
    if (z && d <= 2.5 * TILE) shoot(world, h, z);
  };

  switch (h.action) {
    case 'fight':
      if (z && d <= GUN_RANGE) shoot(world, h, z);
      break;

    case 'flee':
      followPath(world, h, SPEED.soldier);
      break;

    case 'scavenge': {
      if (h.busy > 0) {
        if (--h.busy === 0 && h.targetPlace >= 0 && h.need) {
          const stock = state.stock[h.targetPlace];
          const place = map.places[h.targetPlace];
          if (stock[h.need] > 0) {
            stock[h.need]--;
            gain(h, h.need);
            log(world, { type: 'found', level: 'minor', who: h.name, x: h.x, y: h.y, data: { need: h.need, place: place.name } });
          }
          h.targetPlace = -1;
          h.action = 'idle';
        }
        snapShot();
        break;
      }
      const done = followPath(world, h, SPEED.soldier);
      snapShot();
      if (!done || !h.need) break;
      if (h.targetCrate >= 0) {
        const crate = state.crates.find((c) => c.id === h.targetCrate);
        if (crate && crate.units > 0 && Math.hypot(crate.x - h.x, crate.y - h.y) < TILE) {
          crate.units--;
          gain(h, crate.need);
          log(world, { type: 'found', level: 'minor', who: h.name, x: h.x, y: h.y, data: { need: crate.need, place: '空投箱' } });
          state.crates = state.crates.filter((c) => c.units > 0);
        }
        h.targetCrate = -1;
        h.action = 'idle';
      } else if (h.targetPlace >= 0) {
        const door = tileCenter(map, map.places[h.targetPlace].door);
        if (Math.hypot(door.x - h.x, door.y - h.y) < TILE) h.busy = SEARCH_TICKS;
        else h.action = 'idle';
      }
      break;
    }

    case 'rescue': {
      followPath(world, h, SPEED.soldier);
      snapShot();
      const civ = state.humans.find((o) => o.id === h.targetId);
      if (!civ || civ.recruited) {
        h.action = 'idle';
        break;
      }
      if (Math.hypot(civ.x - h.x, civ.y - h.y) < TILE * 1.2) {
        recruit(world, civ, h);
        h.action = 'idle';
      }
      break;
    }

    case 'heal':
      if (h.meds > 0) {
        h.meds--;
        h.hp = Math.min(1, h.hp + 0.5);
        log(world, { type: 'heal', level: 'minor', who: h.name, x: h.x, y: h.y });
      }
      h.action = 'idle';
      break;

    case 'rest':
      h.hp = Math.min(1, h.hp + 0.0012);
      break;

    case 'order':
    case 'support':
      followPath(world, h, SPEED.soldier);
      snapShot();
      break;

    case 'idle':
      if (!followPath(world, h, SPEED.soldier * 0.6)) {
        snapShot();
        break;
      }
      snapShot();
      {
        // squad members patrol around their leader; leaders around the rally marker
        const squad = squadOf(state, h);
        const leader = squad && squad.leader !== h.id ? state.humans.find((o) => o.id === squad.leader) : undefined;
        const strayed = !!leader && Math.hypot(leader.x - h.x, leader.y - h.y) > 5 * TILE;
        if (!strayed && world.rng.next() >= 0.03) break;
        const centre = leader ?? state.marker ?? { x: h.x, y: h.y };
        const t = nearestWalkable(map, centre.x + (world.rng.next() - 0.5) * 8 * TILE, centre.y + (world.rng.next() - 0.5) * 8 * TILE);
        pathTo(world, h, t);
      }
      break;
  }
}
