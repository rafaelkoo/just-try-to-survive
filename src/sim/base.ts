// Base automation, Age-of-Empires style:
//   • soldiers found the base; it owns whole city blocks (its "land")
//   • civilians are the villagers: they farm, make ammo, make materials, and BUILD —
//     walking to each wall / tower blueprint and putting it up piece by piece
//   • a rule-based build order decides what to do next from what the base lacks
//     (close the walls first, then economy, towers, stronger walls, more land)
//   • the player can add orders; queued items are built first
import { TILE } from './map';
import { tileCenter, tileIndex } from './nav';
import type { World, Human, Base } from './world';
import { log, insideBase, replanWalls, MAX_BASE_SIZE, TICKS_PER_DAY } from './world';
import { annexCandidates, towerSite, wallCoverage, ownedPlaces, BUILD_COST } from './territory';

export type Job = 'farm' | 'ammo' | 'build' | 'med';
export type Project = 'walls2' | 'farm' | 'workshop' | 'clinic' | 'walls3' | 'annex' | 'tower';

export const JOB_LABEL: Record<Job, string> = { farm: '🌱 種菜', ammo: '🔫 整子彈', build: '🔨 起嘢 / 修路障', med: '⛑ 整藥' };

export const PROJECTS: Record<Project, { label: string; cost: number; desc: string }> = {
  walls2: { label: '🧱 加固路障', cost: 15, desc: '所有路障 30 → 50 滴血' },
  farm: { label: '🌱 菜園', cost: 12, desc: '種菜嘅平民產量 ×2' },
  workshop: { label: '🔧 工場', cost: 12, desc: '整子彈嘅平民產量 ×2' },
  clinic: { label: '⛑ 醫療站', cost: 15, desc: '平民可以整醫療包' },
  walls3: { label: '🔩 鋼板路障', cost: 30, desc: '所有路障 50 → 75 滴血' },
  tower: { label: '🗼 哨塔', cost: 0, desc: `平民去起（${BUILD_COST.tower} 建材）。隊長派兵上塔：射程 +3 格、命中 +15%、受傷減半` },
  annex: { label: '🏘 收埋隔籬街區', cost: 15, desc: '領地擴大到隔籬街區：+6 個平民位、存貨上限加大、多一座哨塔；圍牆會重新規劃到新街口' },
};

const owned = (world: World) => world.state.base?.places?.length ?? 1;
/** Civilians who can work: 6 per block. */
export const baseCapacity = (world: World) => 6 * owned(world);
/** Each extra block costs more: 15, 25, 35… materials (walls on the new line cost extra). */
export const projectCost = (world: World, p: Project) => (p === 'annex' ? 15 + 10 * (owned(world) - 1) : PROJECTS[p].cost);
/** What a block adds when it has one of these buildings. */
export const ANNEX_BONUS: Record<string, string> = {
  supermarket: '種菜 ×1.5',
  police: '整子彈 ×1.5',
  hospital: '唔使醫療站都可以整藥，整藥 ×1.5',
  house: '多啲位',
};
const ownsKind = (world: World, kind: string) => ownedPlaces(world).some((i) => world.map.places[i].kind === kind);

/** Best neighbouring block to take next: useful building first, then the one that adds the fewest walls. */
export function pickAnnex(world: World): number {
  const { map } = world;
  const value: Record<string, number> = { supermarket: 1.4, police: 1.4, hospital: 1.3, house: 1 };
  let best = -1;
  let bestScore = 0;
  for (const i of annexCandidates(world)) {
    const p = map.places[i];
    const already = ownsKind(world, p.kind) && p.kind !== 'house' ? 0.8 : 1;
    const score = value[p.kind] * already;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** Wall hit points per level. */
export const WALL_HP = [30, 30, 50, 75];

export const SCRAP_PRICE = 40; // $ per 10 spare materials once every project is done
export const FOUND_WORK = 60; // ticks of a soldier working at the door to found a base
const PRODUCE_TICKS = 360; // one unit of food / ammo per worker every 6 game hours (×2 with the facility)
const MATERIAL_TICKS = 120; // one material per idle builder every 2 game hours
const MED_TICKS = 480;
/** Storage grows with the land. */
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
  b.orders ??= [];
  b.work ??= { farm: 0, ammo: 0, build: 0, med: 0 };
}

export const wallMax = (world: World) => WALL_HP[world.state.base?.level ?? 1];
export const hasFacility = (world: World, f: Project) => !!world.state.base?.facilities?.includes(f);
/** The tower this person is standing on, if any. */
export function towerAt(world: World, h: { x: number; y: number }) {
  const b = world.state.base;
  if (!b?.towers?.length) return undefined;
  const t = tileIndex(world.map, h.x, h.y);
  return b.towers.find((w) => w.tile === t);
}
/** Extra gun range for a soldier standing on a tower. */
export const towerBonus = (world: World, h: Human) => (towerAt(world, h) ? 3 * TILE : 0);
/** Towers allowed: 2 with one block, +1 per extra block. */
export const maxTowers = (world: World) => 1 + owned(world);
const towersPlanned = (world: World) => (world.state.base?.towers?.length ?? 0) + (world.state.base?.blueprints ?? []).filter((b) => b.kind === 'tower').length;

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
  // only as many as the base has room for get a job; the rest wait for more land
  const cap = baseCapacity(world);
  const workers = inside.slice(0, cap);
  for (const h of state.humans) if (h.kind === 'civilian' && !workers.includes(h)) h.job = undefined;
  const stock = state.stock[base.place];
  const CAP = stockCap(world);
  const sols = state.humans.filter((h) => h.kind === 'soldier').length || 1;
  const blueprints = (base.blueprints ?? []).length;
  const wallsHurt = state.barricades.filter((b) => b.hp < wallMax(world) * 0.75).length;
  const projectCostNow = base.project ? projectCost(world, base.project) : 0;
  const count: Record<Job, number> = { farm: 0, ammo: 0, build: 0, med: 0 };
  const prev = new Map(workers.map((w) => [w.id, w.job]));
  for (const w of workers) {
    // how much each job is wanted, minus a little for every worker already on it
    const want: Record<Job, number> = {
      farm: (1 - stock.food / CAP.food) * (0.6 + sols * 0.2),
      ammo: (1 - stock.ammo / CAP.ammo) * (0.6 + sols * 0.2),
      // builders: put up blueprints and fix walls (AoE villagers); when there's nothing to build they make materials
      build: 0.25 + Math.min(0.9, blueprints * 0.08) + Math.min(0.6, wallsHurt * 0.15) + (base.project && base.materials! < projectCostNow ? 0.3 : 0),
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

// ── production + build order (every tick) ────────────────────────────────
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

  // production by workers on the land. Builders only make materials while they have
  // nothing to build (they are off building walls otherwise — see world.ts actCivilian).
  const now: Record<Job, number> = { farm: 0, ammo: 0, build: 0, med: 0 };
  for (const h of state.humans) {
    if (!insideBase(world, h.x, h.y)) continue;
    if (h.kind === 'civilian' && h.recruited && h.job) {
      if (h.job === 'build' && h.targetId >= 0) continue;
      now[h.job] += effort;
    } else if (h.kind === 'civilian' && h.recruited) {
      // no work place yet: they still pull planks and scrap out of the rubble (half speed)
      now.build += 0.5 * effort;
    } else if (h.kind === 'soldier' && h.action === 'idle') now.build += 0.25;
  }
  work.farm += now.farm;
  work.ammo += now.ammo;
  work.med += now.med;
  work.build += now.build;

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

  if (state.tick % 30 === 0) buildOrder(world);
}

/** Materials the unbuilt blueprints still need: kept aside before starting anything else. */
const blueprintDebt = (world: World) =>
  (world.state.base?.blueprints ?? []).filter((b) => !b.paid).reduce((a, b) => a + BUILD_COST[b.kind], 0);

/** Projects available right now. */
function available(world: World): Project[] {
  const base = world.state.base!;
  const built = base.facilities!;
  return (Object.keys(PROJECTS) as Project[]).filter((p) => {
    if (p === 'annex') return base.places!.length < MAX_BASE_SIZE && pickAnnex(world) >= 0;
    if (p === 'tower') return towersPlanned(world) < maxTowers(world) && towerSite(world) >= 0;
    return !built.includes(p) && (p !== 'walls3' || built.includes('walls2'));
  });
}

/**
 * The build order, like an Age of Empires AI script: a set of rules scored from the
 * situation. The best rule becomes the current project; materials are saved for it.
 * Player orders always go first.
 */
function buildOrder(world: World) {
  const { state } = world;
  const base = state.base!;
  const stock = state.stock[base.place];
  const CAP = stockCap(world);

  if (!base.project) {
    // player orders first, if still possible
    while (base.orders!.length && !base.project) {
      const o = base.orders!.shift()!;
      if (available(world).includes(o)) {
        base.project = o;
        base.fromPlayer = true;
      }
    }
  }

  if (!base.project) {
    const todo = available(world);
    if (!todo.length) {
      // nothing left to build: sell scrap to the passing convoys
      if (base.materials! - blueprintDebt(world) >= 10) {
        base.materials! -= 10;
        state.money += SCRAP_PRICE;
        log(world, { type: 'scrap', level: 'minor', data: { money: SCRAP_PRICE } });
      }
      return;
    }
    const closed = wallCoverage(world); // 1 = every wall on the line is up
    const lineDone = !(base.blueprints ?? []).some((b) => b.kind === 'wall'); // every wall piece has been built once
    const soldiersNow = state.humans.filter((h) => h.kind === 'soldier').length;
    // like an AoE AI: only take more land when there's an army to hold it
    const canHoldMore = soldiersNow >= 2 * base.places!.length && (base.towers?.length ?? 0) >= base.places!.length + 1;
    const waiting = state.humans.filter((h) => h.kind === 'civilian' && h.recruited).length - baseCapacity(world);
    const breaches = state.barricades.filter((b) => b.hp <= 0).length;
    const built = base.facilities!;
    const rule: Record<Project, number> = {
      // economy first when it is short, but only small things until the walls are closed
      farm: 0.4 + (1 - stock.food / CAP.food),
      workshop: 0.4 + (1 - stock.ammo / CAP.ammo),
      // defence once the line is (nearly) closed
      tower: lineDone ? 0.6 + breaches * 0.2 - towersPlanned(world) * 0.12 : 0,
      walls2: lineDone ? 0.7 + breaches * 0.4 : 0,
      walls3: lineDone ? 0.3 + breaches * 0.3 : 0,
      clinic: 0.45,
      // grow when people are queuing for work, once the current land is safe
      annex: lineDone && closed >= 0.8 && canHoldMore ? (built.includes('walls2') ? 0.35 : 0.1) + Math.min(0.6, Math.max(0, waiting) * 0.06) : 0,
    };
    const pick = todo.filter((p) => rule[p] > 0).sort((a, b) => rule[b] - rule[a])[0];
    if (!pick) return;
    base.project = pick;
    base.fromPlayer = false;
    if (pick === 'annex') base.annexTarget = pickAnnex(world);
    const leader = state.humans.find((h) => h.kind === 'soldier');
    const target = pick === 'annex' ? world.map.places[base.annexTarget!].name : '';
    log(world, { type: 'plan', level: 'minor', who: leader?.name, data: { project: pick, cost: projectCost(world, pick), target } });
    return;
  }

  // save up: materials for blueprints already placed come first (unless the player asked for this)
  const cost = projectCost(world, base.project);
  const reserve = base.fromPlayer ? 0 : blueprintDebt(world);
  if (base.materials! - reserve < cost) return;
  base.materials! -= cost;
  completeProject(world, base.project);
  base.project = null;
  base.fromPlayer = false;
}

function completeProject(world: World, p: Project) {
  const { state } = world;
  const base = state.base!;
  if (p === 'tower') {
    // a blueprint: builders put it up
    const t = towerSite(world);
    if (t >= 0) {
      base.blueprints!.push({ tile: t, kind: 'tower', work: 0, paid: false, queued: true });
      const c = tileCenter(world.map, t);
      log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'towerSite', cost: BUILD_COST.tower, target: '' } });
    }
    return;
  }
  if (p === 'annex') {
    let target = base.annexTarget ?? -1;
    if (target < 0 || base.places!.includes(target)) target = pickAnnex(world);
    if (target >= 0) {
      base.places!.push(target);
      base.size = base.places!.length;
      const { added, removed } = replanWalls(world);
      const q = world.map.places[target];
      const c = tileCenter(world.map, q.door);
      log(world, {
        type: 'built',
        level: 'major',
        x: c.x,
        y: c.y,
        data: { project: 'annex', name: q.name, bonus: ANNEX_BONUS[q.kind], cap: baseCapacity(world), added, removed },
      });
    }
    base.annexTarget = undefined;
    return;
  }
  base.facilities!.push(p);
  if (p === 'walls2' || p === 'walls3') {
    base.level = p === 'walls2' ? 2 : 3;
    const gain = WALL_HP[base.level] - WALL_HP[base.level - 1];
    for (const b of state.barricades) b.hp = Math.min(WALL_HP[base.level], b.hp + gain);
  }
  const c = tileCenter(world.map, base.door);
  log(world, { type: 'built', level: 'major', x: c.x, y: c.y, data: { project: p } });
}

/** Player order: queue a project; the base saves up and builds it before its own plans. */
export function queueOrder(world: World, p: Project): boolean {
  const base = world.state.base;
  if (!base) return false;
  normaliseBase(base);
  if (!available(world).includes(p)) return false;
  if (base.project && !base.fromPlayer) base.project = null; // shelve the AI's own plan
  base.orders!.push(p);
  return true;
}

export { available as availableProjects };
