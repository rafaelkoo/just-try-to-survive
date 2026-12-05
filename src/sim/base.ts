// Base automation: soldiers found the stronghold themselves, civilians work in it,
// and the base plans its own upgrades. More civilians → more food, ammo and materials.
import { TILE } from './map';
import { tileCenter, tileIndex, walkableTile } from './nav';
import type { World, Human, Base } from './world';
import { log, insideBase, baseRing, placeWalls, MAX_BASE_SIZE, TICKS_PER_DAY } from './world';

export type Job = 'farm' | 'ammo' | 'build' | 'med';
export type Project = 'walls2' | 'farm' | 'workshop' | 'clinic' | 'walls3' | 'expand' | 'tower';

export const JOB_LABEL: Record<Job, string> = { farm: '🌱 種菜', ammo: '🔫 整子彈', build: '🧱 做建材 / 修路障', med: '⛑ 整藥' };

export const PROJECTS: Record<Project, { label: string; cost: number; desc: string }> = {
  walls2: { label: '🧱 加固路障', cost: 15, desc: '路障 30 → 50 滴血' },
  farm: { label: '🌱 菜園', cost: 12, desc: '種菜嘅平民產量 ×2' },
  workshop: { label: '🔧 工場', cost: 12, desc: '整子彈嘅平民產量 ×2' },
  clinic: { label: '⛑ 醫療站', cost: 15, desc: '平民可以整醫療包，據點入面休息回血快 2 倍' },
  walls3: { label: '🔩 鋼板路障', cost: 30, desc: '路障 50 → 75 滴血' },
  tower: { label: '🗼 哨塔', cost: 15, desc: '隊長會派兵上塔（狙擊手優先）：射程 +3 格、命中 +15%、受傷減半' },
  expand: { label: '🏗 擴建據點', cost: 20, desc: '圍牆向外推一格，地方大咗，可以容納更多平民做嘢' },
};

/** Civilians who can work, by base size. The rest wait for an expansion. */
export const CAPACITY = [0, 6, 12, 20];
export const baseCapacity = (world: World) => CAPACITY[world.state.base?.size ?? 1];
/** Expansions get dearer: 20, 40, 60 materials. */
export const projectCost = (world: World, p: Project) => (p === 'expand' ? 20 * (world.state.base?.size ?? 1) : PROJECTS[p].cost);

/** Wall hit points per level. */
export const WALL_HP = [30, 30, 50, 75];

export const SCRAP_PRICE = 40; // $ per 10 spare materials once every project is done
export const FOUND_WORK = 60; // ticks of a soldier working at the door to found a base
const PRODUCE_TICKS = 360; // one unit of food / ammo per worker every 6 game hours (×2 with the facility)
const MATERIAL_TICKS = 180; // one material per builder every 3 game hours
const MED_TICKS = 480;
/** Storage grows with the base: 6 / 10 / 14 / 18 food and ammo. */
export const stockCap = (world: World) => {
  const size = world.state.base?.size ?? 1;
  return { food: 2 + 4 * size, ammo: 2 + 4 * size, med: 2 + size };
};

/** Fill in fields older saves don't have. */
export function normaliseBase(b: Base) {
  b.level ??= 1;
  b.size ??= 1;
  b.towers ??= [];
  b.materials ??= 0;
  b.facilities ??= [];
  b.project ??= null;
  b.work ??= { farm: 0, ammo: 0, build: 0, med: 0 };
}

export const wallMax = (world: World) => WALL_HP[world.state.base?.level ?? 1];
export const hasFacility = (world: World, f: Project) => !!world.state.base?.facilities?.includes(f);
/** Extra gun range for soldiers inside a base with a watchtower. */
/** The tower this person is standing on, if any. */
export function towerAt(world: World, h: { x: number; y: number }) {
  const b = world.state.base;
  if (!b?.towers?.length) return undefined;
  const t = tileIndex(world.map, h.x, h.y);
  return b.towers.find((w) => w.tile === t);
}
/** Extra gun range for a soldier standing on a tower. */
export const towerBonus = (world: World, h: Human) => (towerAt(world, h) ? 3 * TILE : 0);
/** Towers allowed: 2 at size 1, +1 per expansion. */
export const maxTowers = (world: World) => 1 + (world.state.base?.size ?? 1);

/** Put a tower just inside the wall ring, as far as possible from the other towers. */
export function placeTower(world: World): number {
  const { map, state } = world;
  const base = state.base!;
  const r = baseRing(world);
  const dx = base.door % map.w;
  const dy = Math.floor(base.door / map.w);
  const taken = new Set(base.towers!.map((t) => t.tile));
  let best = -1;
  let bestScore = -Infinity;
  for (let y = dy - r + 1; y <= dy + r - 1; y++) {
    for (let x = dx - r + 1; x <= dx + r - 1; x++) {
      if (x < 0 || y < 0 || x >= map.w || y >= map.h) continue;
      const tile = y * map.w + x;
      if (taken.has(tile) || !walkableTile(map, tile)) continue;
      // must touch a wall
      let wallNear = false;
      for (const b of state.barricades) {
        const bx = b.tile % map.w;
        const by = Math.floor(b.tile / map.w);
        if (Math.max(Math.abs(bx - x), Math.abs(by - y)) <= 1) wallNear = true;
      }
      if (!wallNear) continue;
      let spread = 99;
      for (const t of base.towers!) spread = Math.min(spread, Math.max(Math.abs((t.tile % map.w) - x), Math.abs(Math.floor(t.tile / map.w) - y)));
      if (spread > bestScore) {
        bestScore = spread;
        best = tile;
      }
    }
  }
  return best;
}

/** After the walls move (expansion), move the towers out with them. */
export function replaceTowers(world: World) {
  const base = world.state.base!;
  const n = base.towers!.length;
  base.towers = [];
  for (let i = 0; i < n; i++) {
    const t = placeTower(world);
    if (t >= 0) base.towers.push({ tile: t, guard: -1 });
  }
}

// ── founding ─────────────────────────────────────────────────────────────
const PLACE_VALUE: Record<string, number> = { police: 1.25, supermarket: 1.2, hospital: 1.05, house: 0.7 };

/** Best building for this soldier to fortify, or -1. */
export function pickBaseSite(world: World, h: Human): number {
  const { map, state } = world;
  let best = -1;
  let bestScore = 0;
  map.places.forEach((p, i) => {
    const door = tileCenter(map, p.door);
    const d = Math.hypot(door.x - h.x, door.y - h.y) / TILE;
    if (d > 25) return;
    let danger = 0;
    for (const z of state.zombies) if (Math.hypot(z.x - door.x, z.y - door.y) < 5 * TILE) danger++;
    const score = (PLACE_VALUE[p.kind] / (1 + d / 12)) * (1 / (1 + danger * 0.5));
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

// ── jobs ─────────────────────────────────────────────────────────────────
/** Give every civilian sheltering in the base the job the base needs most. Every 30 ticks. */
export function assignJobs(world: World) {
  const { state } = world;
  const base = state.base;
  if (!base) return;
  const inside = state.humans.filter((h) => h.kind === 'civilian' && h.recruited && insideBase(world, h.x, h.y));
  // only as many as the base has room for get a job; the rest wait for an expansion
  const cap = baseCapacity(world);
  const workers = inside.slice(0, cap);
  for (const h of state.humans) if (h.kind === 'civilian' && !workers.includes(h)) h.job = undefined;
  const stock = state.stock[base.place];
  const CAP = stockCap(world);
  const sols = state.humans.filter((h) => h.kind === 'soldier').length || 1;
  const count: Record<Job, number> = { farm: 0, ammo: 0, build: 0, med: 0 };
  const prev = new Map(workers.map((w) => [w.id, w.job]));
  for (const w of workers) {
    // how much each job is wanted, minus a little for every worker already on it
    const projectCostNow = base.project ? projectCost(world, base.project) : 0;
    const wallsHurt = state.barricades.some((b) => b.hp < wallMax(world) * 0.8);
    const want: Record<Job, number> = {
      farm: (1 - stock.food / CAP.food) * (0.6 + sols * 0.2),
      ammo: (1 - stock.ammo / CAP.ammo) * (0.6 + sols * 0.2),
      build: (base.project && base.materials! < projectCostNow ? 0.7 : 0.25) + (wallsHurt ? 0.4 : 0),
      med: hasFacility(world, 'clinic') ? (1 - stock.med / CAP.med) * 0.6 : -1,
    };
    let job: Job = 'build';
    for (const j of Object.keys(want) as Job[]) {
      if (want[j] < 0) continue; // job not available (e.g. medicine needs a clinic)
      if (want[j] - count[j] * 0.35 > want[job] - count[job] * 0.35) job = j;
    }
    w.job = job;
    count[job]++;
  }
  for (const w of workers) {
    if (prev.get(w.id) && prev.get(w.id) !== w.job) {
      log(world, { type: 'job', level: 'debug', who: w.name, x: w.x, y: w.y, data: { job: w.job! } });
    }
  }
}

// ── production + projects (every tick) ───────────────────────────────────
export function baseTick(world: World) {
  const { state } = world;
  const base = state.base;
  if (!base) return;
  normaliseBase(base);
  const stock = state.stock[base.place];
  const CAP = stockCap(world);
  const work = base.work!;

  // a trickle even with nobody working: whatever the soldiers bring back
  if (state.tick % 480 === 0) {
    stock.food = Math.min(CAP.food, stock.food + 1);
    stock.ammo = Math.min(CAP.ammo, stock.ammo + 1);
  }

  // civilians eat from the base: one meal each every 2 days; hungry workers do half the work
  const civs = state.humans.filter((h) => h.kind === 'civilian' && h.recruited);
  base.hunger = (base.hunger ?? 0) + civs.length / (TICKS_PER_DAY * 2);
  while (base.hunger >= 1) {
    base.hunger -= 1;
    if (stock.food > 0) {
      stock.food--;
      base.fed = true;
    } else base.fed = false;
  }
  const effort = base.fed === false ? 0.5 : 1;

  // workers this tick: civilians on a job + idle soldiers inside the walls lend a quarter of a hand building
  const now: Record<Job, number> = { farm: 0, ammo: 0, build: 0, med: 0 };
  for (const h of state.humans) {
    if (!insideBase(world, h.x, h.y)) continue;
    if (h.kind === 'civilian' && h.recruited && h.job) now[h.job] += effort;
    else if (h.kind === 'soldier' && h.action === 'idle') now.build += 0.25;
  }
  work.farm += now.farm;
  work.ammo += now.ammo;
  work.med += now.med;
  // builders repair the most damaged wall first (half their effort), the rest makes materials
  const max = wallMax(world);
  const hurt = state.barricades.filter((b) => b.hp < max).sort((a, b) => a.hp - b.hp)[0];
  if (hurt && now.build > 0) {
    hurt.hp = Math.min(max, hurt.hp + now.build * 0.08);
    work.build += now.build * 0.5;
  } else work.build += now.build;

  const farmRate = hasFacility(world, 'farm') ? PRODUCE_TICKS / 2 : PRODUCE_TICKS;
  const ammoRate = hasFacility(world, 'workshop') ? PRODUCE_TICKS / 2 : PRODUCE_TICKS;
  while (work.farm >= farmRate) {
    work.farm -= farmRate;
    if (stock.food < CAP.food) stock.food++;
  }
  while (work.ammo >= ammoRate) {
    work.ammo -= ammoRate;
    if (stock.ammo < CAP.ammo) stock.ammo++;
  }
  while (work.med >= MED_TICKS) {
    work.med -= MED_TICKS;
    if (stock.med < CAP.med) stock.med++;
  }

  while (work.build >= MATERIAL_TICKS) {
    work.build -= MATERIAL_TICKS;
    base.materials!++;
  }

  if (state.tick % 30 === 0) planAndBuild(world);
}

/** Pick the next upgrade from what the base lacks; finish it once there are enough materials. */
function planAndBuild(world: World) {
  const { state } = world;
  const base = state.base!;
  const stock = state.stock[base.place];
  const CAP = stockCap(world);
  if (!base.project) {
    const built = base.facilities!;
    const todo = (Object.keys(PROJECTS) as Project[]).filter((p) => {
      if (p === 'expand') return base.size! < MAX_BASE_SIZE;
      if (p === 'tower') return base.towers!.length < maxTowers(world) && placeTower(world) >= 0;
      return !built.includes(p) && (p !== 'walls3' || built.includes('walls2'));
    });
    if (!todo.length) {
      // nothing left to build: sell scrap to the passing convoys
      if (base.materials! >= 10) {
        base.materials! -= 10;
        state.money += SCRAP_PRICE;
        log(world, { type: 'scrap', level: 'minor', data: { money: SCRAP_PRICE } });
      }
      return;
    }
    const waiting = state.humans.filter((h) => h.kind === 'civilian' && h.recruited).length - baseCapacity(world);
    const othersDone = todo.length === 1 && todo[0] === 'expand';
    const breaches = state.barricades.filter((b) => b.hp <= 0).length;
    const need: Record<Project, number> = {
      walls2: 0.7 + breaches * 0.4,
      farm: 0.4 + (1 - stock.food / CAP.food),
      workshop: 0.4 + (1 - stock.ammo / CAP.ammo),
      clinic: 0.45,
      walls3: 0.3 + breaches * 0.3,
      tower: 0.55 + breaches * 0.2 - base.towers!.length * 0.15,
      // more room is wanted once people are waiting for work
      // stronger walls and food come first; then expand once people are queuing for work
      expand: (built.includes('walls2') ? 0.25 : 0) + Math.min(0.6, Math.max(0, waiting) * 0.06) + (othersDone ? 0.3 : 0),
    };
    base.project = todo.sort((a, b) => need[b] - need[a])[0];
    const leader = state.humans.find((h) => h.kind === 'soldier');
    log(world, { type: 'plan', level: 'minor', who: leader?.name, data: { project: base.project, cost: projectCost(world, base.project) } });
    return;
  }
  const cost = projectCost(world, base.project);
  if (base.materials! < cost) return;
  base.materials! -= cost;
  if (base.project === 'tower') {
    const t = placeTower(world);
    if (t >= 0) base.towers!.push({ tile: t, guard: -1 });
    const c = tileCenter(world.map, t >= 0 ? t : base.door);
    log(world, { type: 'built', level: 'major', x: c.x, y: c.y, data: { project: 'tower', n: base.towers!.length } });
    base.project = null;
    return;
  }
  if (base.project === 'expand') {
    base.size!++;
    placeWalls(world);
    replaceTowers(world);
    const c = tileCenter(world.map, base.door);
    log(world, { type: 'built', level: 'major', x: c.x, y: c.y, data: { project: 'expand', size: base.size!, cap: baseCapacity(world) } });
    base.project = null;
    return;
  }
  base.facilities!.push(base.project);
  if (base.project === 'walls2' || base.project === 'walls3') {
    base.level = base.project === 'walls2' ? 2 : 3;
    const gain = WALL_HP[base.level] - WALL_HP[base.level - 1];
    for (const b of state.barricades) b.hp = Math.min(WALL_HP[base.level], b.hp + gain);
  }
  const c = tileCenter(world.map, base.door);
  log(world, { type: 'built', level: 'major', x: c.x, y: c.y, data: { project: base.project } });
  base.project = null;
}

/** A random walkable tile inside the base, for civilians to stand on while they work. */
export function spotInBase(world: World): number {
  const { map, state, rng } = world;
  const door = state.base!.door;
  const dx = door % map.w;
  const dy = Math.floor(door / map.w);
  const r = baseRing(world);
  for (let i = 0; i < 12; i++) {
    const x = dx + rng.int(-(r - 1), r);
    const y = dy + rng.int(-(r - 1), r);
    if (x < 0 || y < 0 || x >= map.w || y >= map.h) continue;
    const t = y * map.w + x;
    if (walkableTile(map, t)) return t;
  }
  return door;
}
