// Base automation: soldiers found the stronghold themselves, civilians work in it,
// and the base plans its own upgrades. More civilians → more food, ammo and materials.
import { TILE } from './map';
import { tileCenter, tileIndex, walkableTile } from './nav';
import type { World, Human, Base } from './world';
import { log, insideBase, placeWalls, baseDoors, baseDistance, MAX_BASE_SIZE, BASE_RING, TICKS_PER_DAY } from './world';

export type Job = 'farm' | 'ammo' | 'build' | 'med';
export type Project = 'walls2' | 'farm' | 'workshop' | 'clinic' | 'walls3' | 'annex' | 'tower';

export const JOB_LABEL: Record<Job, string> = { farm: '🌱 種菜', ammo: '🔫 整子彈', build: '🧱 做建材 / 修路障', med: '⛑ 整藥' };

export const PROJECTS: Record<Project, { label: string; cost: number; desc: string }> = {
  walls2: { label: '🧱 加固路障', cost: 15, desc: '路障 30 → 50 滴血' },
  farm: { label: '🌱 菜園', cost: 12, desc: '種菜嘅平民產量 ×2' },
  workshop: { label: '🔧 工場', cost: 12, desc: '整子彈嘅平民產量 ×2' },
  clinic: { label: '⛑ 醫療站', cost: 15, desc: '平民可以整醫療包，據點入面休息回血快 2 倍' },
  walls3: { label: '🔩 鋼板路障', cost: 30, desc: '路障 50 → 75 滴血' },
  tower: { label: '🗼 哨塔', cost: 15, desc: '隊長會派兵上塔（狙擊手優先）：射程 +3 格、命中 +15%、受傷減半' },
  annex: { label: '🏘 買埋隔籬建築', cost: 15, desc: '多一座建築同院子：+6 個平民位、存貨上限加大、多一座哨塔；超市 / 警署 / 醫院仲有生產加成' },
};

const owned = (world: World) => world.state.base?.places?.length ?? 1;
/** Civilians who can work: 6 per building. The rest wait for the next annex. */
export const baseCapacity = (world: World) => 6 * owned(world);
/** Each extra building costs more: 15, 25, 35 materials. */
export const projectCost = (world: World, p: Project) => (p === 'annex' ? 15 + 10 * (owned(world) - 1) : PROJECTS[p].cost);
/** What a building of this kind adds when the base owns it. */
export const ANNEX_BONUS: Record<string, string> = {
  supermarket: '種菜 ×1.5',
  police: '整子彈 ×1.5',
  hospital: '唔使醫療站都可以整藥，整藥 ×1.5',
  house: '多啲位',
};
/** ×1.5 production when the base owns a building of that kind. */
const ownsKind = (world: World, kind: string) => (world.state.base?.places ?? []).some((i) => world.map.places[i].kind === kind);

/** Best neighbouring building to buy next: close to the base, useful kind first. */
export function pickAnnex(world: World): number {
  const { map, state } = world;
  const base = state.base!;
  const doors = baseDoors(world);
  const value: Record<string, number> = { supermarket: 1.4, police: 1.4, hospital: 1.3, house: 1 };
  let best = -1;
  let bestScore = 0;
  map.places.forEach((p, i) => {
    if (base.places!.includes(i)) return;
    let d = Infinity;
    for (const door of doors) {
      d = Math.min(d, Math.max(Math.abs((p.door % map.w) - (door % map.w)), Math.abs(Math.floor(p.door / map.w) - Math.floor(door / map.w))));
    }
    if (d > 12) return; // only next-door buildings
    const already = ownsKind(world, p.kind) && p.kind !== 'house' ? 0.8 : 1;
    const score = (value[p.kind] * already) / (1 + d / 9);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

/** Wall hit points per level. */
export const WALL_HP = [30, 30, 50, 75];

export const SCRAP_PRICE = 40; // $ per 10 spare materials once every project is done
export const FOUND_WORK = 60; // ticks of a soldier working at the door to found a base
const PRODUCE_TICKS = 360; // one unit of food / ammo per worker every 6 game hours (×2 with the facility)
const MATERIAL_TICKS = 180; // one material per builder every 3 game hours
const MED_TICKS = 480;
/** Storage grows with the base: 6 / 10 / 14 / 18 food and ammo. */
export const stockCap = (world: World) => {
  const size = owned(world);
  return { food: 2 + 4 * size, ammo: 2 + 4 * size, med: 2 + size };
};

/** Fill in fields older saves don't have. */
export function normaliseBase(b: Base) {
  b.level ??= 1;
  b.places ??= [b.place];
  b.size ??= 1;
  if ((b.project as string) === 'expand') b.project = null; // old ring-expansion project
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
/** Towers allowed: 2 with one building, +1 per extra building. */
export const maxTowers = (world: World) => 1 + owned(world);

/** Put a tower just inside the walls of one of the yards, as far as possible from the other towers. */
export function placeTower(world: World): number {
  const { map, state } = world;
  const base = state.base!;
  const taken = new Set(base.towers!.map((t) => t.tile));
  let best = -1;
  let bestScore = -Infinity;
  for (const door of baseDoors(world)) {
    const dx = door % map.w;
    const dy = Math.floor(door / map.w);
    for (let y = dy - BASE_RING + 1; y <= dy + BASE_RING - 1; y++) {
      for (let x = dx - BASE_RING + 1; x <= dx + BASE_RING - 1; x++) {
        if (x < 0 || y < 0 || x >= map.w || y >= map.h) continue;
        const tile = y * map.w + x;
        if (taken.has(tile) || !walkableTile(map, tile)) continue;
        const c = tileCenter(map, tile);
        if (baseDistance(world, c.x, c.y) >= BASE_RING) continue;
        // must touch a wall
        let wallNear = false;
        for (const b of state.barricades) {
          if (Math.max(Math.abs((b.tile % map.w) - x), Math.abs(Math.floor(b.tile / map.w) - y)) <= 1) wallNear = true;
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
      med: hasFacility(world, 'clinic') || ownsKind(world, 'hospital') ? (1 - stock.med / CAP.med) * 0.6 : -1,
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

  // facilities double output; owning a supermarket / police station / hospital adds ×1.5
  const farmRate = PRODUCE_TICKS / ((hasFacility(world, 'farm') ? 2 : 1) * (ownsKind(world, 'supermarket') ? 1.5 : 1));
  const ammoRate = PRODUCE_TICKS / ((hasFacility(world, 'workshop') ? 2 : 1) * (ownsKind(world, 'police') ? 1.5 : 1));
  const medRate = MED_TICKS / (ownsKind(world, 'hospital') ? 1.5 : 1);
  while (work.farm >= farmRate) {
    work.farm -= farmRate;
    if (stock.food < CAP.food) stock.food++;
  }
  while (work.ammo >= ammoRate) {
    work.ammo -= ammoRate;
    if (stock.ammo < CAP.ammo) stock.ammo++;
  }
  while (work.med >= medRate) {
    work.med -= medRate;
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
      if (p === 'annex') return base.places!.length < MAX_BASE_SIZE && pickAnnex(world) >= 0;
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
    const othersDone = todo.length === 1 && todo[0] === 'annex';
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
      annex: (built.includes('walls2') ? 0.3 : 0) + Math.min(0.6, Math.max(0, waiting) * 0.06) + (othersDone ? 0.3 : 0),
    };
    base.project = todo.sort((a, b) => need[b] - need[a])[0];
    if (base.project === 'annex') base.annexTarget = pickAnnex(world);
    const leader = state.humans.find((h) => h.kind === 'soldier');
    const target = base.project === 'annex' ? world.map.places[base.annexTarget!].name : '';
    log(world, { type: 'plan', level: 'minor', who: leader?.name, data: { project: base.project, cost: projectCost(world, base.project), target } });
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
  if (base.project === 'annex') {
    let target = base.annexTarget ?? -1;
    if (target < 0 || base.places!.includes(target)) target = pickAnnex(world);
    if (target >= 0) {
      base.places!.push(target);
      base.size = base.places!.length;
      placeWalls(world);
      const p = world.map.places[target];
      const c = tileCenter(world.map, p.door);
      log(world, {
        type: 'built',
        level: 'major',
        x: c.x,
        y: c.y,
        data: { project: 'annex', name: p.name, bonus: ANNEX_BONUS[p.kind], cap: baseCapacity(world) },
      });
    }
    base.annexTarget = undefined;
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

/** A random walkable tile inside one of the base's yards, for civilians to stand on while they work. */
export function spotInBase(world: World): number {
  const { map, rng } = world;
  const doors = baseDoors(world);
  const door = doors[rng.int(0, doors.length)];
  const dx = door % map.w;
  const dy = Math.floor(door / map.w);
  const r = BASE_RING;
  for (let i = 0; i < 12; i++) {
    const x = dx + rng.int(-(r - 1), r);
    const y = dy + rng.int(-(r - 1), r);
    if (x < 0 || y < 0 || x >= map.w || y >= map.h) continue;
    const t = y * map.w + x;
    if (walkableTile(map, t)) return t;
  }
  return door;
}
