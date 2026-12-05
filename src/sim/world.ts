import { Rng } from './rng';
import { GameMap, TILE, generateMap } from './map';
import { FlowField, findPath, nearestWalkable, tileCenter, tileIndex, walkableAt, walkableTile } from './nav';
import { LogEvent, pushLog } from './log';
import { NAMES } from './names';
import { decideSoldier, actSoldier } from './ai';
import { Squad, Role, updateSquads, assignRoles, shareSupplies } from './squads';

// ── tuning ──────────────────────────────────────────────────────────────
export const TICKS_PER_SECOND = 10; // sim ticks per real second at 1x
export const GAME_MINUTES_PER_TICK = 1; // 1x → a game day every 144 s
export const TICKS_PER_DAY = 1440;
export const SAVE_VERSION = 2;

export const SPEED = { soldier: 2.0, civilian: 1.4, civilianFlee: 1.9, walker: 1.0, runner: 1.9 };
export const GUN_RANGE = 5 * TILE;
export const AMMO_PER_SHOT = 0.02; // 50 shots from full
export const SHOT_COOLDOWN = 5;
export const HIT_CHANCE = 0.7;
export const ZOMBIE_REACH = 9;
export const ZOMBIE_ATTACK_COOLDOWN = 10;
export const ZOMBIE_DAMAGE = { soldier: 0.08, civilian: 0.22 };
export const FOOD_DECAY = 1 / (TICKS_PER_DAY * 1.2);
export const STARVE_DAMAGE = 0.0006;
export const MAX_ZOMBIES = 300;
export const PRICES = { soldier: 300, ammo: 80, med: 80, food: 60 } as const;
export const REWARD = { kill: 5, rescue: 40, hourly: 10 };
/** Each extra soldier costs more, so money can't snowball into an army. */
export const soldierPrice = (s: WorldState) => PRICES.soldier + 150 * s.soldiersBought;
export const START_MONEY = 150;
export const AIRDROP_DELAY = 20;
export const SEARCH_TICKS = 20;
export const CRATE_UNITS = 3;
export const CIVILIANS_AT_START = 16;
export const ZOMBIES_AT_START = 20;
export const NO_SOLDIER_GRACE = 180; // ticks (3 game hours) to airdrop a new soldier

// ── state (everything here is saved) ────────────────────────────────────
export type Need = 'food' | 'ammo' | 'med';
export type Action = 'idle' | 'fight' | 'flee' | 'scavenge' | 'rescue' | 'heal' | 'rest' | 'order' | 'support';
export type Priority = 'balanced' | 'rescue' | 'scavenge' | 'defend';
export type Phase = 'deploy' | 'play' | 'over';

export interface Human {
  id: number;
  kind: 'soldier' | 'civilian';
  name: string;
  x: number;
  y: number;
  px: number;
  py: number;
  hp: number; // 0..1
  ammo: number; // 0..1 (soldiers)
  food: number; // 0..1
  meds: number; // med kits carried
  kills: number;
  // soldier AI
  action: Action;
  reason: string;
  need: Need | null; // what scavenge is after
  scores: Record<string, number>;
  path: number[];
  targetPlace: number; // place id, or -1
  targetCrate: number; // crate id, or -1
  targetId: number; // civilian id being rescued, or -1
  rescueSince?: number; // tick the current rescue started
  skipId?: number; // civilian given up on (unreachable), ignored until skipUntil
  skipUntil?: number;
  // layer 2: squad
  squadId?: number;
  role?: Role;
  roleTarget?: number; // civilian to rescue / soldier to cover
  busy: number; // ticks left searching a building
  shootCd: number;
  // civilian
  recruited: boolean;
  leader: number; // soldier id being followed, or -1
  wanderCd: number;
}

export interface Zombie {
  id: number;
  kind: 'walker' | 'runner';
  x: number;
  y: number;
  px: number;
  py: number;
  hp: number;
  atkCd: number;
  alertUntil: number;
  wx: number; // wander target
  wy: number;
  lastHitBy: number;
}

export interface Crate {
  id: number;
  x: number;
  y: number;
  need: Need;
  units: number;
}

export interface PendingDrop {
  at: number; // landing tick
  x: number;
  y: number;
  what: 'soldier' | Need;
}

export interface Stock {
  food: number;
  ammo: number;
  med: number;
}

export interface Stats {
  kills: number;
  rescued: number;
  soldiersLost: number;
  civiliansLost: number;
  peakZombies: number;
  spent: number;
}

export interface WorldState {
  version: number;
  seed: number;
  tick: number;
  rng: number;
  nextId: number;
  phase: Phase;
  money: number;
  priority: Priority;
  humans: Human[];
  zombies: Zombie[];
  crates: Crate[];
  drops: PendingDrop[];
  stock: Stock[]; // per map.places index
  marker: { x: number; y: number } | null;
  nextSpawn: number;
  soldiersBought: number;
  noSoldierSince: number; // tick the last soldier died, or -1
  squads: Squad[];
  stats: Stats;
  log: LogEvent[];
}

/** Things that only exist for drawing (not saved). */
export interface Fx {
  shots: { x1: number; y1: number; x2: number; y2: number; t: number }[];
}

export interface World {
  state: WorldState;
  map: GameMap;
  rng: Rng;
  flow: FlowField;
  fx: Fx;
}

// ── create / load ───────────────────────────────────────────────────────
export function newWorld(seed: number): World {
  const map = generateMap(seed);
  const rng = new Rng(seed);
  const state: WorldState = {
    version: SAVE_VERSION,
    seed,
    tick: 0,
    rng: 0,
    nextId: 1,
    phase: 'deploy',
    money: START_MONEY,
    priority: 'balanced',
    humans: [],
    zombies: [],
    crates: [],
    drops: [],
    stock: map.places.map((p) => initialStock(p.kind, rng)),
    marker: null,
    nextSpawn: 0,
    soldiersBought: 0,
    noSoldierSince: -1,
    squads: [],
    stats: { kills: 0, rescued: 0, soldiersLost: 0, civiliansLost: 0, peakZombies: 0, spent: 0 },
    log: [],
  };
  const world: World = { state, map, rng, flow: new FlowField(map), fx: { shots: [] } };
  for (let i = 0; i < CIVILIANS_AT_START; i++) {
    const p = randomWalkablePoint(world);
    state.humans.push(makeHuman(world, 'civilian', p.x, p.y));
  }
  state.rng = rng.state;
  return world;
}

export function loadWorld(state: WorldState): World {
  const map = generateMap(state.seed);
  state.squads ??= []; // saves from before layer 2
  // older saves could have people / zombies that walked off the map edge: put them back
  for (const e of [...state.humans, ...state.zombies]) {
    if (walkableAt(map, e.x, e.y)) continue;
    const c = tileCenter(map, nearestWalkable(map, e.x, e.y));
    e.x = e.px = c.x;
    e.y = e.py = c.y;
    if ('path' in e) e.path = [];
  }
  return { state, map, rng: new Rng(state.rng), flow: new FlowField(map), fx: { shots: [] } };
}

function initialStock(kind: string, rng: Rng): Stock {
  switch (kind) {
    case 'supermarket':
      return { food: 5, ammo: 0, med: 0 };
    case 'police':
      return { food: 0, ammo: 5, med: 0 };
    case 'hospital':
      return { food: 0, ammo: 0, med: 4 };
    default:
      return { food: rng.next() < 0.5 ? 1 : 0, ammo: rng.next() < 0.25 ? 1 : 0, med: rng.next() < 0.2 ? 1 : 0 };
  }
}

export function makeHuman(world: World, kind: Human['kind'], x: number, y: number): Human {
  const { state, rng } = world;
  const used = new Set(state.humans.map((h) => h.name));
  const free = NAMES.filter((n) => !used.has(n));
  const name = free.length ? rng.pick(free) : `${rng.pick(NAMES)}${state.nextId}`;
  return {
    id: state.nextId++,
    kind,
    name,
    x,
    y,
    px: x,
    py: y,
    hp: 1,
    ammo: kind === 'soldier' ? 1 : 0,
    food: kind === 'soldier' ? 1 : 0.6 + rng.next() * 0.4,
    meds: kind === 'soldier' ? 1 : 0,
    kills: 0,
    action: 'idle',
    reason: '',
    need: null,
    scores: {},
    path: [],
    targetPlace: -1,
    targetCrate: -1,
    targetId: -1,
    busy: 0,
    shootCd: 0,
    recruited: false,
    leader: -1,
    wanderCd: 0,
  };
}

function makeZombie(world: World, kind: Zombie['kind'], x: number, y: number): Zombie {
  // from day 4 new zombies take two hits
  const hp = gameClock(world.state.tick).day >= 4 ? 2 : 1;
  return { id: world.state.nextId++, kind, x, y, px: x, py: y, hp, atkCd: 0, alertUntil: 0, wx: x, wy: y, lastHitBy: -1 };
}

export function randomWalkablePoint(world: World) {
  const { map, rng } = world;
  for (;;) {
    const i = rng.int(0, map.w * map.h);
    if (walkableTile(map, i)) return tileCenter(map, i);
  }
}

// ── helpers ─────────────────────────────────────────────────────────────
export const soldiers = (s: WorldState) => s.humans.filter((h) => h.kind === 'soldier');

export function placeNear(world: World, x: number, y: number, maxTiles = 3): string | undefined {
  let best: string | undefined;
  let bestD = maxTiles * TILE;
  for (const p of world.map.places) {
    if (p.kind === 'house') continue;
    const c = tileCenter(world.map, p.door);
    const d = Math.hypot(c.x - x, c.y - y);
    if (d < bestD) {
      bestD = d;
      best = p.name;
    }
  }
  return best;
}

export function log(world: World, e: Omit<LogEvent, 't'>) {
  pushLog(world.state.log, { t: world.state.tick, where: e.x !== undefined ? placeNear(world, e.x, e.y!) : undefined, ...e });
}

/** Move straight toward a point, sliding along walls. Returns true when arrived. */
export function moveToward(world: World, e: { x: number; y: number }, tx: number, ty: number, speed: number): boolean {
  const dx = tx - e.x;
  const dy = ty - e.y;
  const d = Math.hypot(dx, dy);
  if (d <= speed) {
    e.x = tx;
    e.y = ty;
    return true;
  }
  const nx = e.x + (dx / d) * speed;
  const ny = e.y + (dy / d) * speed;
  const { map } = world;
  if (walkableAt(map, nx, ny)) {
    e.x = nx;
    e.y = ny;
  } else if (walkableAt(map, nx, e.y)) e.x = nx;
  else if (walkableAt(map, e.x, ny)) e.y = ny;
  return false;
}

/** Walk a tile path. Returns true when the path is finished. */
export function followPath(world: World, h: Human, speed: number): boolean {
  if (!h.path.length) return true;
  const c = tileCenter(world.map, h.path[0]);
  if (moveToward(world, h, c.x, c.y, speed)) h.path.shift();
  return h.path.length === 0;
}

export function pathTo(world: World, h: Human, tile: number) {
  h.path = findPath(world.map, tileIndex(world.map, h.x, h.y), tile);
}

export function alertZombies(world: World, x: number, y: number, radius: number, until: number) {
  for (const z of world.state.zombies) {
    if (Math.abs(z.x - x) < radius && Math.abs(z.y - y) < radius) z.alertUntil = Math.max(z.alertUntil, until);
  }
}

// ── player commands ─────────────────────────────────────────────────────
export function deploy(world: World, x: number, y: number): boolean {
  const { state, map } = world;
  if (state.phase !== 'deploy') return false;
  const c = tileCenter(map, nearestWalkable(map, x, y));
  const h = makeHuman(world, 'soldier', c.x, c.y);
  state.humans.push(h);
  state.phase = 'play';
  log(world, { type: 'landed', level: 'major', who: h.name, x: c.x, y: c.y });
  // first zombies spawn away from the landing point
  for (let i = 0; i < ZOMBIES_AT_START; i++) spawnZombie(world, 'walker', 18);
  state.nextSpawn = 60;
  state.rng = world.rng.state;
  return true;
}

export function orderAirdrop(world: World, what: PendingDrop['what'], x: number, y: number): boolean {
  const { state, map } = world;
  const price = what === 'soldier' ? soldierPrice(state) : PRICES[what];
  if (state.phase !== 'play' || state.money < price) return false;
  const c = tileCenter(map, nearestWalkable(map, x, y));
  state.money -= price;
  state.stats.spent += price;
  if (what === 'soldier') state.soldiersBought++;
  state.drops.push({ at: state.tick + AIRDROP_DELAY, x: c.x, y: c.y, what });
  return true;
}

export function setMarker(world: World, x: number, y: number) {
  const c = tileCenter(world.map, nearestWalkable(world.map, x, y));
  world.state.marker = { x: c.x, y: c.y };
}

export function clearMarker(world: World) {
  world.state.marker = null;
}

// ── spawning ────────────────────────────────────────────────────────────
function spawnZombie(world: World, kind: Zombie['kind'], minTilesFromHumans: number) {
  const { state, rng } = world;
  if (state.zombies.length >= MAX_ZOMBIES) return;
  const minD = minTilesFromHumans * TILE;
  for (let tries = 0; tries < 30; tries++) {
    const p = randomWalkablePoint(world);
    if (state.humans.every((h) => Math.hypot(h.x - p.x, h.y - p.y) > minD)) {
      state.zombies.push(makeZombie(world, kind, p.x + rng.next() * 4 - 2, p.y + rng.next() * 4 - 2));
      return;
    }
  }
}

function runnerChance(day: number) {
  return day >= 2 ? Math.min(0.5, 0.12 * day) : 0;
}

function spawning(world: World) {
  const { state, rng } = world;
  const day = gameClock(state.tick).day;
  if (state.tick >= state.nextSpawn) {
    spawnZombie(world, rng.next() < runnerChance(day) ? 'runner' : 'walker', 14);
    // spawn interval shrinks over time: 45 ticks at start → 9 ticks by ~day 4
    state.nextSpawn = state.tick + Math.max(9, 45 - Math.floor(state.tick / 150));
  }
  // nightly horde at 20:00 game time
  const minuteOfDay = (state.tick + 8 * 60) % TICKS_PER_DAY;
  if (minuteOfDay === 20 * 60) {
    const n = 8 + day * 5;
    for (let i = 0; i < n; i++) spawnZombie(world, rng.next() < runnerChance(day) + 0.1 ? 'runner' : 'walker', 16);
    alertZombies(world, 0, 0, 1e9, state.tick + 200);
    log(world, { type: 'wave', level: 'major', data: { n, day } });
  }
}

// ── one simulation tick ─────────────────────────────────────────────────
export function step(world: World): void {
  const { state, map, rng } = world;
  if (state.phase !== 'play') return;
  state.tick++;

  if (state.tick % 60 === 0) state.money += REWARD.hourly;
  if (state.tick % TICKS_PER_DAY === 0) restock(world);

  landDrops(world);
  spawning(world);

  if (state.tick % 5 === 0) {
    world.flow.build(state.humans.map((h) => tileIndex(map, h.x, h.y)));
  }

  // layer 2: squads re-form every 30 ticks, leaders hand out roles every 10
  if (state.tick % 30 === 1) updateSquads(world);
  if (state.tick % 10 === 0) assignRoles(world);
  if (state.tick % 20 === 0) shareSupplies(world);

  for (const h of state.humans) {
    h.px = h.x;
    h.py = h.y;
    if (h.kind === 'soldier') {
      // civilians are fed from the group's supplies in layer 1, so only soldiers get hungry
      h.food = Math.max(0, h.food - FOOD_DECAY);
      if (h.food <= 0) h.hp -= STARVE_DAMAGE;
      if ((state.tick + h.id) % 5 === 0) decideSoldier(world, h);
      actSoldier(world, h);
    } else {
      actCivilian(world, h);
    }
  }

  for (const z of state.zombies) {
    z.px = z.x;
    z.py = z.y;
    actZombie(world, z);
  }
  separateZombies(world);

  resolveDeaths(world);
  state.stats.peakZombies = Math.max(state.stats.peakZombies, state.zombies.length);
  world.fx.shots = world.fx.shots.filter((s) => state.tick - s.t < 3);

  // Lose: no soldier on the map and none on the way for 3 game hours.
  // (Followers alone can't fight, so they only buy the player time.)
  const hasSoldier = state.humans.some((h) => h.kind === 'soldier');
  const soldierComing = state.drops.some((d) => d.what === 'soldier');
  if (hasSoldier || soldierComing) state.noSoldierSince = -1;
  else if (state.noSoldierSince < 0) {
    state.noSoldierSince = state.tick;
    log(world, { type: 'nosoldier', level: 'major', data: { hours: NO_SOLDIER_GRACE / 60 } });
  } else if (state.tick - state.noSoldierSince >= NO_SOLDIER_GRACE || !state.humans.some((h) => h.recruited)) {
    state.phase = 'over';
    log(world, { type: 'over', level: 'major', data: { day: gameClock(state.tick).day } });
  }
  state.rng = rng.state;
}

function restock(world: World) {
  world.map.places.forEach((p, i) => {
    const s = world.state.stock[i];
    if (p.kind === 'supermarket') s.food = Math.min(5, s.food + 1);
    if (p.kind === 'police') s.ammo = Math.min(5, s.ammo + 1);
    if (p.kind === 'hospital') s.med = Math.min(4, s.med + 1);
  });
}

function landDrops(world: World) {
  const { state } = world;
  const landing = state.drops.filter((d) => d.at <= state.tick);
  if (!landing.length) return;
  state.drops = state.drops.filter((d) => d.at > state.tick);
  for (const d of landing) {
    if (d.what === 'soldier') {
      const h = makeHuman(world, 'soldier', d.x, d.y);
      state.humans.push(h);
      log(world, { type: 'landed', level: 'major', who: h.name, x: d.x, y: d.y });
    } else {
      state.crates.push({ id: state.nextId++, x: d.x, y: d.y, need: d.what, units: CRATE_UNITS });
      log(world, { type: 'airdrop', level: 'minor', x: d.x, y: d.y, data: { need: d.what } });
    }
    alertZombies(world, d.x, d.y, 8 * TILE, state.tick + 80); // planes are loud
  }
}

// ── civilians ───────────────────────────────────────────────────────────
function nearestZombie(world: World, x: number, y: number) {
  let best: Zombie | null = null;
  let bestD = Infinity;
  for (const z of world.state.zombies) {
    const d = Math.hypot(z.x - x, z.y - y);
    if (d < bestD) {
      bestD = d;
      best = z;
    }
  }
  return { z: best, d: bestD };
}

export function recruit(world: World, civ: Human, by: Human) {
  if (civ.recruited) return;
  civ.recruited = true;
  civ.leader = by.id;
  civ.path = [];
  world.state.money += REWARD.rescue;
  world.state.stats.rescued++;
  log(world, { type: 'rescued', level: 'major', who: civ.name, x: civ.x, y: civ.y, data: { by: by.name } });
}

function actCivilian(world: World, h: Human) {
  const { state, rng, map } = world;
  const { z, d } = nearestZombie(world, h.x, h.y);
  const sols = soldiers(state);

  if (!h.recruited) {
    // a soldier walking past picks them up
    for (const s of sols) {
      if (Math.hypot(s.x - h.x, s.y - h.y) < TILE * 1.2) {
        recruit(world, h, s);
        return;
      }
    }
  }

  if (z && d < 4 * TILE) {
    // run directly away from the closest zombie
    const ax = h.x - z.x;
    const ay = h.y - z.y;
    const len = Math.hypot(ax, ay) || 1;
    moveToward(world, h, h.x + (ax / len) * 20, h.y + (ay / len) * 20, SPEED.civilianFlee);
    h.path = [];
    return;
  }

  if (h.recruited) {
    let leader = sols.find((s) => s.id === h.leader);
    if (!leader && sols.length) {
      leader = sols.reduce((a, b) => (Math.hypot(a.x - h.x, a.y - h.y) < Math.hypot(b.x - h.x, b.y - h.y) ? a : b));
      h.leader = leader.id;
    }
    if (leader) {
      const dist = Math.hypot(leader.x - h.x, leader.y - h.y);
      if (dist > TILE * 1.6) {
        if (h.path.length === 0 || (state.tick + h.id) % 10 === 0) pathTo(world, h, tileIndex(map, leader.x, leader.y));
        followPath(world, h, SPEED.civilian * 1.3);
      }
      return;
    }
  }

  // wander slowly around the block
  h.wanderCd--;
  if (h.path.length) followPath(world, h, SPEED.civilian * 0.5);
  else if (h.wanderCd <= 0) {
    const t = nearestWalkable(map, h.x + (rng.next() - 0.5) * 8 * TILE, h.y + (rng.next() - 0.5) * 8 * TILE);
    pathTo(world, h, t);
    h.wanderCd = 60 + rng.int(0, 120);
  }
}

// ── zombies ─────────────────────────────────────────────────────────────
function actZombie(world: World, z: Zombie) {
  const { state, map, rng, flow } = world;
  const speed = z.kind === 'runner' ? SPEED.runner : SPEED.walker;
  if (z.atkCd > 0) z.atkCd--;

  // nearest human
  let target: Human | null = null;
  let td = Infinity;
  for (const h of state.humans) {
    const d = Math.hypot(h.x - z.x, h.y - z.y);
    if (d < td) {
      td = d;
      target = h;
    }
  }

  if (target && td < TILE * 1.5) {
    if (td > ZOMBIE_REACH * 0.7) moveToward(world, z, target.x, target.y, speed);
    if (td <= ZOMBIE_REACH && z.atkCd === 0) {
      target.hp -= target.kind === 'soldier' ? ZOMBIE_DAMAGE.soldier : ZOMBIE_DAMAGE.civilian;
      z.atkCd = ZOMBIE_ATTACK_COOLDOWN;
    }
    return;
  }

  const here = tileIndex(map, z.x, z.y);
  const fd = flow.dist[here];
  // zombies sense people from further away as the days go on
  const senseTiles = 12 + 3 * gameClock(state.tick).day;
  const chasing = fd >= 0 && (fd <= senseTiles || z.alertUntil > state.tick);
  if (chasing) {
    const n = flow.next(here);
    if (n >= 0) {
      const c = tileCenter(map, n);
      moveToward(world, z, c.x, c.y, speed);
      return;
    }
  }

  // wander
  if (moveToward(world, z, z.wx, z.wy, speed * 0.4)) {
    const t = nearestWalkable(map, z.x + (rng.next() - 0.5) * 6 * TILE, z.y + (rng.next() - 0.5) * 6 * TILE);
    const c = tileCenter(map, t);
    z.wx = c.x + (rng.next() - 0.5) * 8;
    z.wy = c.y + (rng.next() - 0.5) * 8;
  }
}

/** Push overlapping zombies apart (spatial hash, so it stays cheap at 300). */
function separateZombies(world: World) {
  const cell = 12;
  const grid = new Map<number, Zombie[]>();
  const key = (x: number, y: number) => Math.floor(x / cell) * 4096 + Math.floor(y / cell);
  for (const z of world.state.zombies) {
    const k = key(z.x, z.y);
    let b = grid.get(k);
    if (!b) grid.set(k, (b = []));
    b.push(z);
  }
  const { map } = world;
  for (const z of world.state.zombies) {
    const cx = Math.floor(z.x / cell);
    const cy = Math.floor(z.y / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const b = grid.get((cx + dx) * 4096 + cy + dy);
        if (!b) continue;
        for (const o of b) {
          if (o === z) continue;
          const ox = z.x - o.x;
          const oy = z.y - o.y;
          const d = Math.hypot(ox, oy);
          if (d > 0 && d < 7) {
            const push = (7 - d) * 0.25;
            const nx = z.x + (ox / d) * push;
            const ny = z.y + (oy / d) * push;
            if (walkableAt(map, nx, ny)) {
              z.x = nx;
              z.y = ny;
            }
          }
        }
      }
    }
  }
}

// ── deaths ──────────────────────────────────────────────────────────────
function resolveDeaths(world: World) {
  const { state } = world;
  const deadZ = state.zombies.filter((z) => z.hp <= 0);
  if (deadZ.length) {
    state.zombies = state.zombies.filter((z) => z.hp > 0);
    for (const z of deadZ) {
      state.money += REWARD.kill;
      state.stats.kills++;
      const killer = state.humans.find((h) => h.id === z.lastHitBy);
      if (killer) {
        killer.kills++;
        if ([10, 25, 50, 100, 200, 500].includes(killer.kills)) {
          log(world, { type: 'kills', level: 'major', who: killer.name, x: killer.x, y: killer.y, data: { n: killer.kills } });
        }
      }
    }
  }

  const deadH = state.humans.filter((h) => h.hp <= 0);
  if (!deadH.length) return;
  state.humans = state.humans.filter((h) => h.hp > 0);
  for (const h of deadH) {
    if (h.kind === 'soldier') state.stats.soldiersLost++;
    else state.stats.civiliansLost++;
    const starved = h.food <= 0;
    log(world, {
      type: 'died',
      level: h.kind === 'soldier' || h.recruited ? 'major' : 'minor',
      who: h.name,
      x: h.x,
      y: h.y,
      data: { kind: h.kind, kills: h.kills, cause: starved ? 'starved' : 'bitten' },
    });
    if (!starved) {
      // the bitten rise again
      state.zombies.push(makeZombie(world, 'walker', h.x, h.y));
    }
    // followers of a dead soldier look for a new leader
    for (const f of state.humans) if (f.leader === h.id) f.leader = -1;
  }
}

// ── clock ───────────────────────────────────────────────────────────────
export function gameClock(tick: number): { day: number; hh: string; mm: string } {
  const minutes = tick * GAME_MINUTES_PER_TICK + 8 * 60; // run starts day 1, 08:00
  const day = Math.floor(minutes / 1440) + 1;
  const m = minutes % 1440;
  return { day, hh: String(Math.floor(m / 60)).padStart(2, '0'), mm: String(m % 60).padStart(2, '0') };
}
