// Soldier Utility AI (layer 1).
// Every 0.5 s each soldier scores every action from its needs, then does the best one.
import { TILE } from './map';
import { perk } from './perks';
import { capstone } from './classes';
import { burstCooldown, hitBonus, afterHit, silent, docLevel, DOC_BEAM } from './doctrine';
import { boon, fused } from './boons';
import { nearestWalkable, tileCenter, tileIndex, walkableTile } from './nav';
import {
  say,
  traitOf,
  shaken,
  nearestZombie as nearestZombieAt,
  zombiesOnLine,
  zombiesWithin,
  breaches,
  lightFire,
  World,
  Human,
  Zombie,
  Need,
  Action,
  Priority,
  SEARCH_TICKS,
  statsOf,
  insideBase,
  isNight,
  nearestDoor,
  buildBase,
  builtLog,
  SPEED,
  alertZombies,
  followPath,
  log,
  pathTo,
  recruit,
  soldiers,
  strays,
  humanById,
  PILE_CLIMB,
  noSiteCount,
  pin,
} from './world';
import { writeBoard, squadOf, knownThreatNear } from './squads';
import { pickBaseSite, wallMax, towerBonus, towerAt, towerHit, FOUND_WORK } from './base';
import { fortressOn, hasRampart, wallPost } from './fortress';
import { gear, setOn } from './gear';
import { nextJobFor, workOn, wallCoverage, workSpot, PILE_CLEAR_FROM } from './territory';
import { alarmFor } from './alarm';
import { clearTarget, clearedFloors, clearStep, atDoor } from './clearing';
import { fightInside, infestedAt } from './infest';
import { freeRooms } from './territory';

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
/** Is most of the base's wall still standing? */
const wallsUp = (world: World) => wallCoverage(world) >= 0.6;

function threat(world: World, h: Human) {
  let near = 0;
  let nearest: Zombie | null = null;
  let nd = Infinity;
  const sheltered = insideBase(world, h.x, h.y);
  // (squared distances, and the walls only asked about for the few that are close: with hundreds of soldiers each
  // looking at hundreds of the dead this loop was the sim's hottest line)
  const R2 = 6 * TILE * (6 * TILE);
  let nd2 = Infinity;
  const up = sheltered && wallsUp(world);
  for (const z of world.state.zombies) {
    const dx = z.x - h.x, dy = z.y - h.y;
    const d2 = dx * dx + dy * dy;
    // behind standing walls a zombie outside only counts for a third
    if (d2 < R2) near += up && !insideBase(world, z.x, z.y) ? 0.34 : 1;
    if (d2 < nd2) {
      nd2 = d2;
      nearest = z;
    }
  }
  nd = Math.sqrt(nd2);
  near = Math.round(near);
  return { near, nearest, nd, safety: clamp01(1 - near / 6), sheltered };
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
    // the dead inside cost time and blood: each one counts like a few tiles further away
    const d = Math.abs(c.x / TILE - hx) + Math.abs(c.y / TILE - hy) + 3 * infestedAt(world, i);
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
  const cls = statsOf(world, h);
  const canShoot = h.ammo >= cls.ammoPerShot;
  const s: Record<Action, number> = {
    fight: 0, flee: 0, scavenge: 0, rescue: 0, heal: 0, rest: 0, order: 0, support: 0, treat: 0, repair: 0, found: 0, man: 0, alarm: 0, clear: 0, idle: 0.08,
  };
  writeBoard(world, h, t.near);
  const squad = squadOf(state, h);

  // fight: a zombie in range and bullets left
  const range = cls.range + towerBonus(world, h);
  const trait = traitOf(h);
  // (a fighter with a blade goes for anything within 7 tiles, so long as it isn't a whole horde)
  if (cls.melee && t.nearest && t.nd <= (gear(state, 'chainsaw') ? 12 : 7) * TILE && (t.near <= 7 || gear(state, 'chainsaw'))) s.fight = (0.55 + 0.5 * h.hp) * w.fight;
  else if (t.nearest && t.nd <= range && canShoot) s.fight = (0.45 + 0.5 * h.hp) * (t.near > 8 ? 0.6 : 1) * w.fight;
  // a couple of ordinary ones and nothing else about: do it by hand — a shot would bring every zombie
  // within ten tiles. (Out on the streets only; not snipers, not when hurt, and only the slow ordinary ones.)
  h.quiet =
    canShoot && !cls.melee && h.cls !== 'sniper' && !!t.nearest && t.near <= 2 && h.hp > 0.6 && !towerAt(world, h) &&
    t.nearest.kind === 'walker' && t.nd <= 6 * TILE && !t.sheltered && h.hp > 0.75 && !!squad && squad.members.length >= 2; // (out in the streets, where a shot carries; at the walls the rifle is safer)
  if (h.quiet && s.fight === 0) s.fight = (0.45 + 0.5 * h.hp) * w.fight;
  // out of bullets: still a fight if it is only a few of them, close by, and he is in fair shape — blade, butt and boot
  const meleeOk = !canShoot && !!t.nearest && t.nd <= 3 * TILE && h.hp > 0.45 && t.near <= 4;
  if (meleeOk) s.fight = (0.3 + 0.4 * h.hp) * w.fight;

  // flee: surrounded, hurt, or out of ammo with zombies close
  if (t.near > 0) {
    s.flee =
      ((1 - t.safety) ** 2 * 0.7 + (1 - h.hp) ** 2 * (1 - t.safety) * 1.6 + (!canShoot && t.nd < 4 * TILE ? (meleeOk ? 0.3 : 1) : 0)) * w.flee;
    if (t.sheltered) s.flee *= 0.5; // trust the walls
    // the man himself: the brave stand longer, the careful go sooner, and anyone who has just seen a comrade die is jumpy
    s.flee *= trait === 'brave' ? 0.75 : trait === 'careful' ? 1.15 : 1;
    if (shaken(state, h)) s.flee *= 1.2;
  }

  // what he calls out
  if (!canShoot && t.near > 0) say(world, h, ['冇彈喇！', '邊個有彈？', '要補彈！']);
  else if (h.hp < 0.35 && t.near > 0) say(world, h, ['我中咗招！', '救我！', '頂唔順…']);
  else if (t.nearest?.kind === 'brute' && t.nd < 8 * TILE && (h.id + state.tick) % 7 === 0) say(world, h, ['大隻佬！', '集火大隻嗰隻！', '小心大隻佬！']);
  else if (t.nearest?.kind === 'bomber' && t.nd < 6 * TILE) say(world, h, ['爆炸屍！射佢！', '唔好畀佢埋身！']);
  else if (t.near >= 6 && t.sheltered) say(world, h, ['好多隻！', '守住道牆！', '佢哋嚟緊！']);
  if (h.meds > 0 && h.hp < 0.6) s.heal = (1 - h.hp) * 1.3;
  if (h.hp < 0.95 && t.near === 0) s.rest = (1 - h.hp) * (t.sheltered ? 0.9 : 0.6);

  // medic: patch up a hurt squad-mate (or any soldier close by)
  let patient: Human | undefined;
  if (h.cls === 'medic' && h.meds > 0) {
    let worst = 0.55;
    for (const o of soldiers(state)) {
      if (o === h || o.hp >= worst) continue;
      const near = Math.hypot(o.x - h.x, o.y - h.y) < 12 * TILE;
      if (near || (squad && squad.members.includes(o.id))) {
        worst = o.hp;
        patient = o;
      }
    }
    if (patient) s.treat = 0.4 + 0.6 * (1 - patient.hp);
  }

  // build / repair: lend a hand with the base's blueprints and damaged walls
  // (civilians do most of it; engineers love it)
  let job: { tile: number; kind: 'build' | 'repair' } | null = null;
  if (state.base) {
    job = nextJobFor(world, h.x, h.y, wallMax(world), h.cls ?? 'rifle', h.action === 'repair' ? h.targetId : -1);
    if (job) {
      const c = tileCenter(world.map, workSpot(world, job.tile));
      const far = Math.hypot(c.x - h.x, c.y - h.y) > 20 * TILE ? 0.3 : 1;
      const wall = job.kind === 'repair' ? state.barricades.find((b) => b.tile === job!.tile) : undefined;
      // (a building going up on a park is everyone's job: soldiers with nothing pressing join the crew)
      const bigJob = job.kind === 'build' && state.base.blueprints?.some((b) => b.tile === job!.tile && b.kind === 'block');
      // the dead heaped against a wall piece: soldiers drag them away too, the more so the nearer the heap is to climbable
      const heap = wall && wall.hp > 0 && (wall.pile ?? 0) >= PILE_CLEAR_FROM ? 0.9 + 0.6 * Math.min(1, wall.pile! / PILE_CLIMB) : 0;
      const urgency = bigJob ? 1.1 : job.kind === 'build' ? 0.55 : Math.max(heap, 1 - (wall?.hp ?? 0) / wallMax(world));
      s.repair =
        urgency * (h.cls === 'engineer' ? 0.9 : 0.4) * (0.5 + 0.5 * t.safety) * (state.priority === 'defend' ? 1.3 : 1) * far;
    }
  }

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
    if (trait === 'quick') score *= 1.2;
    // nobody likes going out alone: without a squad-mate near, a trip outside the walls has to be worth more
    if (!t.sheltered && squad && squad.members.length > 1 && !squad.members.some((id) => id !== h.id && near(state, id, h, 8 * TILE))) score *= 0.88;
    if (score > s.scavenge) {
      s.scavenge = gear(state, 'mines') && state.base ? 0 : score; // (a minefield out there: nobody goes out to search)
      scav = { need, src };
    }
  }
  if (h.busy > 0 && h.action === 'scavenge') s.scavenge += 0.4; // finish searching

  // rescue: closest civilian nobody has picked up yet — seen myself (15 tiles)
  // or written on the squad board by a squad-mate (30 tiles)
  const onBoard = new Set(squad?.board.filter((b) => b.kind === 'civilian').map((b) => b.id) ?? []);
  let civ: Human | null = null;
  let cd = Infinity;
  for (const o of strays(state)) {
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
    s.rescue = (0.35 + 0.35 * Math.max(0, 1 - d / (30 * TILE))) * (0.4 + 0.6 * t.safety) * w.rescue * (trait === 'kind' ? 1.3 : 1);
  }

  // support: the leader told me to cover a squad-mate in trouble
  const mate = h.role === 'cover' ? humanById(state, h.roleTarget) : undefined;
  if (mate && Math.hypot(mate.x - h.x, mate.y - h.y) > 2 * TILE) s.support = 0.6 * w.fight;

  // tower duty: go up and stay up (the leader's call)
  if (h.role === 'tower' && h.roleTarget !== undefined && h.roleTarget >= 0) s.man = 0.75;

  // a lookout raised the alarm: go meet it (not the lookouts themselves, not when hurt or dry)
  const alarm = h.role !== 'tower' && h.hp > 0.4 && h.ammo > 0.2 ? alarmFor(world, h) : undefined;
  // only soldiers with nothing more important going on answer (not mid-repair, resting, fetching or rescuing)
  const busyWith = ['repair', 'rest', 'scavenge', 'heal', 'treat', 'rescue', 'found'].includes(h.action);
  if (alarm && !busyWith && Math.hypot(alarm.gx - h.x, alarm.gy - h.y) > 3 * TILE) {
    s.alarm = (0.5 + (alarm.inside ? 0.25 : 0) + (alarm.urgent ? 0.1 : 0) + Math.min(0.15, alarm.n * 0.02)) * w.fight;
  }

  // role bonus: the leader's plan nudges scores, it doesn't override them
  if (h.role === 'scavenger' && s.scavenge > 0) s.scavenge += 0.25;
  if (h.role === 'rescuer' && s.rescue > 0) s.rescue += 0.3;
  if (h.role === 'guard' && s.fight > 0) s.fight += 0.1;

  // found a stronghold: the squad leader (or a lone soldier) picks a building once the
  // first hours are survived or there are people to protect; everyone nearby helps build
  let site = -1;
  if (!state.base && !state.drops.some((d) => d.what === 'base')) {
    const followers = state.humans.filter((o) => o.recruited).length;
    const hour = Math.floor(((state.tick + 8 * 60) % 1440) / 60);
    const isLeader = !squad || squad.leader === h.id;
    if (state.founding) {
      const door = tileCenter(world.map, world.map.places[state.founding.place].door);
      if (Math.hypot(door.x - h.x, door.y - h.y) < 20 * TILE) {
        site = state.founding.place;
        s.found = (0.5 + 0.05 * Math.min(followers, 4)) * (0.4 + 0.6 * t.safety);
      }
    } else if (isLeader && state.tick >= 90 && (followers >= 1 || hour >= 14) && t.safety >= 0.5) {
      site = pickBaseSite(world, h);
      if (site >= 0) s.found = (0.45 + 0.08 * Math.min(followers, 4)) * (state.priority === 'defend' ? 1.2 : 1);
    }
  }

  if (state.marker && Math.hypot(state.marker.x - h.x, state.marker.y - h.y) > 1.5 * TILE) s.order = 0.5 * w.order;
  // clear the dead out of the base's buildings, storey by storey (daytime, fit and armed)
  let clearPlace = -1;
  if (state.base) {
    clearPlace = clearTarget(world);
    if (clearPlace >= 0) {
      const ordered = state.base.clearOrder === clearPlace;
      const invaded = infestedAt(world, clearPlace) > 0; // the dead broke in where people shelter: drop everything
      const busy = soldiers(state).filter((o) => o !== h && o.action === 'clear').length;
      const night = isNight(state.tick) && !ordered && !invaded;
      if (invaded && busy < 3 && h.hp > 0.3 && h.ammo > 0.15 && h.role !== 'tower') s.clear = 1.15;
      // more hands when people have no workplace to go to (every 6 soldiers: one more clearer)
      else if (!night && busy < (ordered ? 3 : 2) + Math.floor(soldiers(state).length / 6) && h.hp > 0.5 && h.ammo > 0.35 && h.role !== 'tower') {
        const noSite = noSiteCount(state);
        const needRoom = freeRooms(world) === 0 ? 0.25 + Math.min(0.3, noSite * 0.03) : 0;
        const fresh = clearedFloors(world, clearPlace) < 1 ? 0.3 : 0; // a building of ours still shut: get it open
        const blade = cls.melee ? 0.25 : 0; // room to room is a blade's work: no bullets spent, nothing drawn to the noise
        s.clear = (0.35 + needRoom + fresh + blade + (ordered ? 0.35 : 0)) * (0.4 + 0.6 * t.safety) * (t.near > 3 ? 0.4 : 1);
      }
    }
  }

  // at night everyone heads back behind the walls
  const goHome = !!state.base && isNight(state.tick) && !t.sheltered;
  if (goHome) s.order = Math.max(s.order, 0.55 * w.order);
  // fortress phase: by night the army stands to along the rampart (each soldier has his own stretch)
  // Once the whole district is held (the siege) they keep to the wall by day as well, at a lower pull: clearing
  // floors, repairs, alarms and anything inside the walls still come first, but nobody mills about the streets.
  const held = state.siege !== undefined;
  const warned = !!state.incoming && gear(state, 'scope') > 0; // scope: a horde is reported — stand to now
  const garrison = !!state.base && world.walls.size > 0 && (warned || (isNight(state.tick) && gear(state, 'ironwall') > 0) || (fortressOn(state) && (isNight(state.tick) ? hasRampart(world) || held : held)));
  if (garrison) s.order = Math.max(s.order, (isNight(state.tick) || warned ? 0.6 : 0.32) * w.order);
  // a close-quarters man's place is the gap: wherever the wall is down he goes and stands in it, and nothing short
  // of being badly hurt takes him off it
  const gap = cls.melee && h.hp > 0.35 && !gear(state, 'chainsaw') ? nearestGap(world, h) : -1; // (with a chainsaw he hunts them instead)
  if (gap >= 0) s.order = Math.max(s.order, 1.25);

  if (s[h.action] > 0) s[h.action] += INERTIA;

  let best: Action = 'idle';
  for (const k of Object.keys(s) as Action[]) if (s[k] > s[best]) best = k;

  const prev = h.action;
  if (world.debug) h.scores = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v * 100) / 100]));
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
    case 'order': {
      const post = gap >= 0 ? gap : garrison ? wallPost(world, h) : -1;
      const home = post >= 0 ? post : goHome && state.base ? nearestDoor(world, h) : -1;
      h.reason = gap >= 0 ? '路障冧咗，頂住個缺口' : post >= 0 ? (isNight(state.tick) ? '夜晚，上城牆守' : '攻防戰，守城牆') : home >= 0 ? '夜晚，返據點' : '去集合點';
      const dest = home >= 0 ? home : tileIndex(world.map, state.marker!.x, state.marker!.y);
      if (prev !== 'order' || h.path.length === 0 || h.path[h.path.length - 1] !== dest) pathTo(world, h, dest);
      break;
    }
    case 'treat':
      h.reason = `${patient!.name} 受傷（${pct(patient!.hp)}）`;
      h.targetId = patient!.id;
      if (prev !== 'treat' || h.path.length === 0 || state.tick % 10 === 0) pathTo(world, h, tileIndex(world.map, patient!.x, patient!.y));
      break;
    case 'found': {
      if (!state.founding) {
        state.founding = { place: site, progress: 0 };
        const door = tileCenter(world.map, world.map.places[site].door);
        log(world, { type: 'founding', level: 'major', who: h.name, x: door.x, y: door.y, data: { place: world.map.places[site].name } });
      }
      const place = world.map.places[state.founding.place];
      h.reason = `喺${place.name}起據點（${pct(state.founding.progress / FOUND_WORK)}）`;
      if (prev !== 'found' || h.path.length === 0) pathTo(world, h, place.door);
      break;
    }
    case 'repair':
      h.reason = job!.kind === 'build' ? '幫手起路障 / 哨塔' : '修路障';
      if (prev !== 'repair' || h.targetId !== job!.tile) {
        h.targetId = job!.tile;
        pathTo(world, h, workSpot(world, job!.tile));
      }
      break;
    case 'man':
      h.reason = towerAt(world, h)?.nest ? '喺天台狙擊點睇守' : towerAt(world, h) ? '喺哨塔睇守' : '隊長叫我上哨塔';
      if (!towerAt(world, h) && (prev !== 'man' || h.path.length === 0)) pathTo(world, h, h.roleTarget!);
      break;
    case 'alarm': {
      const a = alarm!;
      h.reason = a.tower < 0 ? `路障被打${a.n ? `（${a.n} 隻）` : ''}，叫我去頂住` : `${a.by}喺哨塔見到 ${a.n} 隻喪屍${a.inside ? '入咗據點，過去清咗佢' : '埋緊嚟，去嗰邊路障度頂住'}`;
      if (prev !== 'alarm' || h.path.length === 0 || state.tick % 15 === 0) pathTo(world, h, nearestWalkable(world.map, a.gx, a.gy));
      break;
    }
    case 'clear': {
      const p = world.map.places[clearPlace];
      const c = state.base?.clearing;
      h.reason = `入${p.name}清第 ${clearedFloors(world, clearPlace) + 1} 層${c && c.place === clearPlace ? `（仲有 ${c.left} 隻）` : ''}`;
      if (prev !== 'clear' || h.targetPlace !== clearPlace || (h.path.length === 0 && !atDoor(world, h, clearPlace))) {
        h.targetPlace = clearPlace;
        pathTo(world, h, p.door);
      }
      break;
    }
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

const nearestZombie = (world: World, h: Human) => nearestZombieAt(world, h.x, h.y);

/** The nearest gap in the wall line within 30 tiles of this man (-1: the line is whole, or none near). */
function nearestGap(world: World, h: Human): number {
  const gs = breaches(world);
  if (!gs.size) return -1;
  let best = -1, bd = 30 * TILE;
  for (const t of gs) {
    const c = tileCenter(world.map, t);
    const d = Math.abs(c.x - h.x) + Math.abs(c.y - h.y);
    if (d < bd) (bd = d), (best = t);
  }
  return best;
}

function shoot(world: World, h: Human, z: Zombie) {
  const cls = statsOf(world, h);
  if (h.shootCd > 0) return;
  const { state, rng } = world;
  // 🔥 flamethrower (commander's equipment): at close quarters a rifleman burns them instead — everything round the
  // one he aims at, and the ground there keeps burning. It runs on oil from the refineries, not on bullets;
  // with the tank dry he is back on his rifle.
  // (riflemen, and the close-quarters men, who are in among them anyway; a sniper or a medic keeps his distance)
  // (the fire doctrine arms them with it too: tier 1 at doctrine level 1, one more every two levels)
  const flDoc = state.doctrine === 'fire' ? Math.min(5, 1 + Math.floor((docLevel(state) - 1) / 2)) : 0;
  // (the piece: riflemen and close-quarters men; the doctrine: everyone but the snipers, who keep their long rifles)
  // (snipers keep their long rifles — except up a tower, which in a fire base carries a flame projector like the rest)
  const fl = Math.max((h.cls ?? 'rifle') === 'rifle' || cls.melee ? gear(state, 'flame') : 0, h.cls === 'sniper' && !towerAt(world, h) ? 0 : flDoc);
  const flameOil = flDoc ? FLAME_OIL / 2 : FLAME_OIL; // (the doctrine's own units are built to run lean)
  if (fl && state.base && (state.base.oil ?? 0) >= flameOil && (flDoc > 0 || Math.hypot(z.x - h.x, z.y - h.y) <= FLAME_REACH)) {
    state.base.oil! -= flameOil;
    h.shootCd = Math.max(3, cls.cooldown); // (a burst every so often; a minigunner's quick hands still count)
    // a jet of fire is a cone: it is aimed at this one, but everything inside the cone burns — those in front of it,
    // beside it and up to a couple of tiles behind it. It widens as it goes (half-angle 0.22 rad, +0.03 per tier).
    const d = Math.hypot(z.x - h.x, z.y - h.y) || 1;
    const ux = (z.x - h.x) / d, uy = (z.y - h.y) / d;
    const reach = d + (2 + 0.3 * fl) * TILE;
    const half = Math.tan(0.22 + 0.03 * fl);
    const flameDmg = cls.damage * (1 + 0.15 * fl); // (hotter fuel at every tier)
    for (const o of zombiesWithin(world, h.x, h.y, reach)) {
      const ax = o.x - h.x, ay = o.y - h.y;
      const along = ax * ux + ay * uy;
      if (along <= 0) continue;
      const side = Math.abs(ax * uy - ay * ux);
      if (side > along * half + 0.5 * TILE) continue; // (half a tile of width at the nozzle: the front rank)
      o.hp -= flameDmg;
      if (o.lastHitBy < 0 || o.hp <= 0) o.lastHitBy = h.id;
    }
    const ex = h.x + ux * reach, ey = h.y + uy * reach;
    world.fx.shots.push({ x1: h.x, y1: h.y, x2: ex, y2: ey, t: state.tick, beam: 'flame' });
    lightFire(world, z.x, z.y, 10 * (3 + fl) * (fused(state, 'napalm') ? 2 : 1), h.id);
    return;
  }
  if (h.ammo < cls.ammoPerShot) return;
  const bc = burstCooldown(world, h, cls.cooldown); // (fire doctrine: the longer the burst, the faster)
  h.shootCd = bc.cd;
  h.ammo -= cls.ammoPerShot;
  if (cls.melee) {
    // hand to hand: no muzzle flash, and nothing for the horde to hear
    if (rng.next() < cls.hit + 0.04 * perk(state.perks, 'melee')) {
      const heavy = z.kind === 'brute' || z.kind === 'titan' || z.kind === 'armored';
      const axe = (!!h.elite && h.eliteKind === 'axe') || !!gear(state, 'chainsaw');
      z.hp -= cls.damage + (axe && heavy ? 2 : 0); // (the axe bites deep into the big ones)
      z.lastHitBy = h.id;
      state.stats.melee = (state.stats.melee ?? 0) + 1;
      let felled = z.hp <= 0 ? 1 : 0;
      // ★ sweep (level-3 warrior): the same swing catches two more within reach — the two-handed axe, everything in reach
      if (axe || capstone(state.upgrades, 'warrior')) {
        let more = axe ? 99 : 2;
        for (const o of state.zombies) {
          if (!more) break;
          if (o === z || o.hp <= 0 || Math.abs(o.x - h.x) > MELEE || Math.abs(o.y - h.y) > MELEE) continue;
          o.hp -= cls.damage;
          if (o.lastHitBy < 0 || o.hp <= 0) o.lastHitBy = h.id;
          if (o.hp <= 0) felled++;
          more--;
        }
      }
      // blood up: every one he puts down gives him a little back
      if (felled) h.hp = Math.min(1, h.hp + 0.04 * felled * (setOn(state, 'melee') ? 2 : 1));
    }
    // the charge: with three or more on him, he throws them back a tile and a half and leaves them reeling
    // (once every two minutes; giants do not move)
    if (state.tick - (h.chargeAt ?? -999) >= (gear(state, 'shield') ? 60 : 120)) {
      const close = zombiesWithin(world, h.x, h.y, 1.5 * TILE);
      if (close.length >= 3) {
        h.chargeAt = state.tick;
        for (const o of close) {
          o.shockUntil = state.tick + 40;
          if (o.kind === 'titan') continue;
          const d = Math.hypot(o.x - h.x, o.y - h.y) || 1;
          const nx = o.x + ((o.x - h.x) / d) * 1.5 * TILE, ny = o.y + ((o.y - h.y) / d) * 1.5 * TILE;
          if (walkableTile(world.map, tileIndex(world.map, nx, ny))) (o.x = nx), (o.y = ny);
        }
        say(world, h, ['頂住！']);
      }
    }
    return;
  }
  // (laser and arc: every soldier who fires a gun)
  const lz = gear(state, 'laser');
  const arc = gear(state, 'arc');
  // (what the shot looks like says how the army fights: the doctrine's weapon, the laser rifle over everything)
  const look = lz ? 'laser' : DOC_BEAM[state.doctrine ?? ''];
  world.fx.shots.push({ x1: h.x, y1: h.y, x2: z.x, y2: z.y, t: state.tick, sniper: h.cls === 'sniper', beam: look });
  if (rng.next() < cls.hit + towerHit(world, h)) {
    // 💥 field upgrade: now and then a round bursts and catches everything within a tile of the one it hit
    const bl = boon(state, 'blast');
    if (bl && rng.next() < 0.05 * bl) {
      for (const o of zombiesWithin(world, z.x, z.y, TILE)) {
        if (o === z) continue;
        o.hp -= cls.damage;
        if (o.lastHitBy < 0 || o.hp <= 0) o.lastHitBy = h.id;
      }
      world.fx.burns.push({ x: z.x, y: z.y, t: state.tick });
      if (fused(state, 'napalm')) lightFire(world, z.x, z.y, 50, h.id);
    }
    // 🔴 laser rifle: the beam goes on through — up to `tier` more of the dead standing on its line take the same hit
    if (lz) {
      const reach = cls.range + towerBonus(world, h);
      let more = fused(state, 'beam') ? 999 : lz, last = z; // (fused with the rapid-fire upgrade: through all of them)
      for (const o of zombiesOnLine(world, h.x, h.y, z.x, z.y, reach, 0.45 * TILE)) {
        if (!more) break;
        if (o === z) continue;
        o.hp -= cls.damage;
        if (o.lastHitBy < 0 || o.hp <= 0) o.lastHitBy = h.id;
        last = o;
        more--;
      }
      const s = world.fx.shots[world.fx.shots.length - 1];
      if (last !== z && Math.hypot(last.x - h.x, last.y - h.y) > Math.hypot(z.x - h.x, z.y - h.y)) (s.x2 = last.x), (s.y2 = last.y);
    }
    // ⚡ arc rifle: the charge jumps on from the one hit to the nearest other within two tiles, `tier + 1` times,
    // and whatever it touches moves at half speed for a couple of seconds
    if (arc) {
      const pool = zombiesWithin(world, z.x, z.y, 2 * TILE * (arc + 1));
      const seen = new Set<Zombie>([z]);
      z.shockUntil = state.tick + 20;
      let cur = z;
      for (let hop = 0; hop < arc + 1; hop++) {
        let best: Zombie | null = null, bd = 2 * TILE * 2 * TILE;
        for (const o of pool) {
          if (seen.has(o) || o.hp <= 0) continue;
          const d = (o.x - cur.x) * (o.x - cur.x) + (o.y - cur.y) * (o.y - cur.y);
          if (d < bd) (bd = d), (best = o);
        }
        if (!best) break;
        seen.add(best);
        best.hp -= cls.damage;
        best.shockUntil = state.tick + 20;
        if (best.lastHitBy < 0 || best.hp <= 0) best.lastHitBy = h.id;
        world.fx.shots.push({ x1: cur.x, y1: cur.y, x2: best.x, y2: best.y, t: state.tick, beam: 'arc' });
        cur = best;
      }
    }
    const dealt = (cls.damage + (z.kind === 'brute' || z.kind === 'titan' ? gear(state, 'focus') : 0)) * (fused(state, 'execute') && (z.kind === 'brute' || z.kind === 'titan' || z.kind === 'armored' || z.kind === 'charger') ? 2 : 1);
    z.hp -= dealt + hitBonus(world, z, dealt) + (bc.extra ? cls.damage : 0); // (doctrine: acid, crits; every 4th of a burst doubled)
    afterHit(world, h, z, dealt, cls.range + towerBonus(world, h));
    z.lastHitBy = h.id;
    const c = h.cls ?? 'rifle';
    // precision scope: a sniper's hit throws the target back a tile and pins it for two seconds (giants only pinned)
    if (c === 'sniper' && gear(state, 'marksman') && z.hp > 0) {
      z.shockUntil = Math.max(z.shockUntil ?? 0, state.tick + 20);
      pin(z, state.tick, 20);
      if (z.kind !== 'titan') {
        const dd = Math.hypot(z.x - h.x, z.y - h.y) || 1;
        const nx = z.x + ((z.x - h.x) / dd) * TILE, ny = z.y + ((z.y - h.y) / dd) * TILE;
        if (walkableTile(world.map, tileIndex(world.map, nx, ny))) (z.x = nx), (z.y = ny);
      }
    }
    if (c === 'sniper' && fused(state, 'deadeye') && z.kind !== 'titan') z.hp = Math.min(z.hp, 0);
    else if (c === 'sniper' && capstone(state.upgrades, 'sniper')) {
      // ★ head shot (level-3 sniper): half his hits on anything but the big ones kill outright
      if (z.kind !== 'brute' && z.kind !== 'titan' && rng.next() < 0.5) z.hp = Math.min(z.hp, 0);
    } else if (c === 'rifle' && capstone(state.upgrades, 'rifle')) {
      // ★ burst (level-3 rifleman): the hit carries into one more standing within a tile of the first
      for (const o of state.zombies) {
        if (o === z || o.hp <= 0 || Math.abs(o.x - z.x) > TILE || Math.abs(o.y - z.y) > TILE) continue;
        o.hp -= cls.damage;
        if (o.lastHitBy < 0 || o.hp <= 0) o.lastHitBy = h.id;
        break;
      }
    }
  }
  if (!gear(state, 'laser') && !silent(state)) alertZombies(world, h.x, h.y, 12 * TILE, state.tick + 100); // gunfire carries: everything within 12 tiles turns towards it
}

/** Flamethrower: how close the target must be, and the oil one burst takes. */
const FLAME_REACH = 3.5 * TILE;
// (an army of the fire doctrine has no such limit: its flame units reach as far as a rifle would — tried at 5
//  tiles first, and the army on the wall, firing from further out, hardly ever used them)
const FLAME_OIL = 0.1;

const MELEE = 1.3 * TILE; // reach at close quarters
const MELEE_CD = 12;
/** A blow at close quarters: no bullet, no noise (the horde isn't drawn to it). */
function melee(world: World, h: Human, z: Zombie, aimed = false) {
  if ((h.meleeCd ?? 0) > 0) return;
  const lvl = perk(world.state.perks, 'melee');
  h.meleeCd = MELEE_CD;
  // (a blow he chose to make lands more often than one snatched between shots)
  if (world.rng.next() < (aimed ? 0.7 : 0.55) + 0.06 * lvl) {
    z.hp -= lvl >= 3 ? 2 : 1;
    z.lastHitBy = h.id;
    world.state.stats.melee = (world.state.stats.melee ?? 0) + 1;
  }
}

function gain(h: Human, need: Need) {
  if (need === 'food') h.food = Math.min(1, h.food + 0.5);
  else if (need === 'ammo') h.ammo = Math.min(1, h.ammo + 0.5);
  else h.meds++;
}

const KITE = 2.2 * TILE; // closer than this, a soldier in the open backs away while shooting

/** Is soldier `id` within `r` of `h`? */
function near(state: World['state'], id: number, h: Human, r: number) {
  const o = humanById(state, id);
  return !!o && Math.abs(o.x - h.x) < r && Math.abs(o.y - h.y) < r;
}

export function actSoldier(world: World, h: Human) {
  const { state, map } = world;
  if (h.shootCd > 0) h.shootCd--;
  if (h.meleeCd) h.meleeCd--;
  const { z, d } = nearestZombie(world, h);
  const snapShot = () => {
    if (z && d <= (h.cls === 'warrior' ? MELEE : 2.5 * TILE)) shoot(world, h, z); // (a blade only reaches what is on top of him)
    if (z && d <= MELEE) melee(world, h, z);
  };

  switch (h.action) {
    case 'fight': {
      const cls = statsOf(world, h);
      // quietly: close with it and strike, no shot fired. From behind a standing wall he reaches over
      // it rather than step outside. Any sign of more of them and he goes back to the rifle.
      if (h.quiet && z && d <= 7 * TILE && (z.kind === 'walker' || z.kind === 'runner')) {
        const behindWall = insideBase(world, h.x, h.y) && !insideBase(world, z.x, z.y);
        const reach = behindWall ? 2.2 * TILE : MELEE;
        if (d <= reach) melee(world, h, z, true);
        else {
          const step = Math.min(SPEED.soldier, d - reach * 0.8);
          const nx = h.x + ((z.x - h.x) / d) * step, ny = h.y + ((z.y - h.y) / d) * step;
          if (walkableTile(map, tileIndex(map, nx, ny)) && !(behindWall && !insideBase(world, nx, ny))) {
            h.x = nx;
            h.y = ny;
            h.path = [];
          } else if (behindWall) shoot(world, h, z); // can't get at it from in here: shoot after all
        }
        break;
      }
      // snipers pick the toughest zombie in range; everyone else the closest —
      // unless a bloater is coming: that one is shot while it is still far enough off to burst harmlessly
      const range = cls.range + towerBonus(world, h);
      let target = z && d <= range ? z : null;
      if (h.cls === 'sniper') {
        for (const o of state.zombies) {
          if (o.hp > (target?.hp ?? 0) && Math.hypot(o.x - h.x, o.y - h.y) <= range) target = o;
        }
      } else if (gear(state, 'focus') && state.zombies.some((o) => (o.kind === 'brute' || o.kind === 'titan') && o.hp > 0 && Math.abs(o.x - h.x) <= range && Math.hypot(o.x - h.x, o.y - h.y) <= range)) {
        // focus-fire order: the biggest thing in range first (a giant before a brute)
        let top = 0;
        for (const o of state.zombies) {
          if ((o.kind !== 'brute' && o.kind !== 'titan') || o.hp <= 0 || Math.hypot(o.x - h.x, o.y - h.y) > range) continue;
          const wgt = o.hp + (o.kind === 'titan' ? 1000 : 0);
          if (wgt > top) (top = wgt), (target = o);
        }
      } else {
        let bd = Infinity;
        for (const o of state.zombies) {
          if (o.kind !== 'bomber' || o.hp <= 0) continue;
          const od = Math.hypot(o.x - h.x, o.y - h.y);
          if (od <= range && od > 2 * TILE && od < bd) (bd = od), (target = o);
        }
      }
      if (target) shoot(world, h, target);
      // one on top of him: a blow between shots
      if (z && d <= MELEE && !cls.melee) melee(world, h, z);
      // no bullets (or a fighter who never had any): close with the nearest and fight hand to hand
      if (z && (cls.melee || h.ammo < cls.ammoPerShot)) {
        if (d > MELEE * 0.8) {
          const step = Math.min(SPEED.soldier, d - MELEE * 0.6);
          const nx = h.x + ((z.x - h.x) / d) * step, ny = h.y + ((z.y - h.y) / d) * step;
          if (walkableTile(map, tileIndex(map, nx, ny))) {
            h.x = nx;
            h.y = ny;
            h.path = [];
          }
        }
        break;
      }
      // give ground: with the dead nearly on him and no wall between, a soldier backs off as he fires
      // (never off a tower or a nest, and not from behind standing walls with the dead still outside)
      if (z && d < KITE * (traitOf(h) === 'careful' ? 1.35 : traitOf(h) === 'brave' ? 0.8 : 1) && !towerAt(world, h) && !(insideBase(world, h.x, h.y) && !insideBase(world, z.x, z.y) && wallCoverage(world) >= 0.8)) {
        const ux = (h.x - z.x) / (d || 1), uy = (h.y - z.y) / (d || 1);
        const step = SPEED.soldier * 0.7;
        // straight back if the ground allows, else slide to one side
        for (const [dx, dy] of [[ux, uy], [ux * 0.5 - uy * 0.87, uy * 0.5 + ux * 0.87], [ux * 0.5 + uy * 0.87, uy * 0.5 - ux * 0.87]]) {
          const nx = h.x + dx * step, ny = h.y + dy * step;
          const t = tileIndex(map, nx, ny);
          if (nx < 2 || ny < 2 || nx > map.w * TILE - 2 || ny > map.h * TILE - 2 || !walkableTile(map, t)) continue;
          h.x = nx;
          h.y = ny;
          h.path = [];
          break;
        }
      }
      break;
    }

    case 'clear': {
      if (!state.base || h.targetPlace < 0) {
        h.action = 'idle';
        break;
      }
      if (atDoor(world, h, h.targetPlace)) {
        h.path = [];
        clearStep(world, h, h.targetPlace);
      } else {
        followPath(world, h, SPEED.soldier);
        snapShot();
      }
      break;
    }

    case 'man': {
      if (!followPath(world, h, SPEED.soldier)) {
        snapShot();
        break;
      }
      // on the tower: shoot whatever is in (boosted) range; snipers pick the toughest
      const range = statsOf(world, h).range + towerBonus(world, h);
      let target = z && d <= range ? z : null;
      if (h.cls === 'sniper' || gear(state, 'watchnet')) {
        for (const o of state.zombies) if (o.hp > (target?.hp ?? 0) && Math.hypot(o.x - h.x, o.y - h.y) <= range) target = o;
      }
      if (target) shoot(world, h, target);
      break;
    }

    case 'treat': {
      followPath(world, h, SPEED.soldier);
      snapShot();
      const p = humanById(state, h.targetId);
      if (!p || h.meds <= 0) {
        h.action = 'idle';
        break;
      }
      if (Math.hypot(p.x - h.x, p.y - h.y) < TILE * 1.2) {
        h.meds--;
        p.hp = Math.min(1, p.hp + 0.5 + statsOf(world, h).healBonus);
        // field medical kit: the men round the one being treated are patched up too
        if (gear(state, 'medkit')) for (const o of soldiers(state)) if (o !== p && o.hp < 1 && Math.abs(o.x - p.x) <= 2 * TILE && Math.abs(o.y - p.y) <= 2 * TILE) o.hp = Math.min(1, o.hp + 0.2);
        log(world, { type: 'treat', level: 'minor', who: h.name, x: h.x, y: h.y, data: { to: p.name } });
        h.action = 'idle';
      }
      break;
    }

    case 'repair': {
      followPath(world, h, SPEED.soldier);
      snapShot();
      if (!world.state.base) {
        h.action = 'idle';
        h.targetId = -1;
        break;
      }
      const c = tileCenter(map, workSpot(world, h.targetId));
      if (h.targetId < 0 || Math.hypot(c.x - h.x, c.y - h.y) > 1.3 * TILE) break;
      // rifle 0.65 · engineer ~2 (a civilian is 1)
      const r = workOn(world, h.targetId, statsOf(world, h).repair * 2.6, wallMax(world), h.cls ?? 'rifle');
      if (r !== 'working') {
        if (r !== 'stopped' && r !== 'repaired') builtLog(world, r, h.targetId, h.name);
        h.action = 'idle';
        h.targetId = -1;
      }
      break;
    }

    case 'found': {
      const done = followPath(world, h, SPEED.soldier);
      snapShot();
      const f = state.founding;
      if (!f || state.base) {
        h.action = 'idle';
        break;
      }
      const door = tileCenter(map, map.places[f.place].door);
      if (done && Math.hypot(door.x - h.x, door.y - h.y) < 1.5 * TILE) {
        if (fightInside(world, h, f.place)) break; // clear the building before moving in
        f.progress++; // several soldiers working together finish faster
        if (f.progress >= FOUND_WORK) {
          buildBase(world, f.place, h.name);
          h.action = 'idle';
        }
      }
      break;
    }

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
          // houses also have planks and scrap: sometimes a soldier brings some back for the base
          // police stations have lockers and car parts: metal
          const outside = state.base && !(state.base.places ?? [state.base.place]).includes(h.targetPlace);
          if (outside && state.base && (place.kind === 'house' || place.kind === 'police') && world.rng.next() < 0.3) {
            const metal = place.kind === 'police' || world.rng.next() < 0.25;
            if (metal) state.base.metal = (state.base.metal ?? 0) + 1;
            else state.base.materials = (state.base.materials ?? 0) + 1;
            log(world, { type: 'materials', level: 'minor', who: h.name, x: h.x, y: h.y, data: { n: 1, place: place.name, metal: metal ? 1 : 0 } });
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
        if (Math.hypot(door.x - h.x, door.y - h.y) >= TILE) h.action = 'idle';
        // the dead inside first (IFZ): fight through them, then search
        else if (!fightInside(world, h, h.targetPlace)) h.busy = SEARCH_TICKS;
        else h.reason = `入${map.places[h.targetPlace].name}清喪屍（仲有 ${infestedAt(world, h.targetPlace)} 隻）`;
      }
      break;
    }

    case 'rescue': {
      followPath(world, h, SPEED.soldier);
      snapShot();
      const civ = humanById(state, h.targetId);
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
    case 'alarm':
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
        const leader = squad && squad.leader !== h.id ? humanById(state, squad.leader) : undefined;
        const strayed = !!leader && Math.hypot(leader.x - h.x, leader.y - h.y) > 5 * TILE;
        if (!strayed && world.rng.next() >= 0.03) break;
        const base = state.base ? tileCenter(map, state.base.door) : null;
        const centre = leader ?? base ?? state.marker ?? { x: h.x, y: h.y };
        const t = nearestWalkable(map, centre.x + (world.rng.next() - 0.5) * 8 * TILE, centre.y + (world.rng.next() - 0.5) * 8 * TILE);
        pathTo(world, h, t);
      }
      break;
  }
}

/** ★ Field care (level-3 medic): soldiers within 3 tiles of a medic mend slowly. Every 10 ticks. */
export function fieldCare(world: World) {
  const { state } = world;
  if (!capstone(state.upgrades, 'medic')) return;
  const sol = soldiers(state);
  for (const m of sol) {
    if (m.cls !== 'medic' || m.hp <= 0) continue;
    for (const o of sol) {
      if (o.hp <= 0 || o.hp >= 1 || Math.abs(o.x - m.x) > 3 * TILE || Math.abs(o.y - m.y) > 3 * TILE) continue;
      o.hp = Math.min(1, o.hp + 0.01);
    }
  }
}
