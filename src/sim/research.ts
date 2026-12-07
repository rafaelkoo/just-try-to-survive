// Research: a lab (a workplace inside one of the base's buildings) turns workers' time into
// research points. Techs make the base stronger; three vaccine stages, each needing samples
// brought back by expeditions, win the run.
import type { World } from './world';
import { log } from './world';
import { placeOfTile } from './territory';
import { infestedAt } from './infest';

export type TechId = 'hydro' | 'powder' | 'concrete' | 'antibiotic' | 'recycling' | 'optics' | 'alloy' | 'logistics' | 'vaccine1' | 'vaccine2' | 'vaccine3';

export const TECHS: { id: TechId; label: string; cost: number; samples: number; desc: string }[] = [
  { id: 'hydro', label: '🌱 水耕種植', cost: 8, samples: 0, desc: '種菜快 25%' },
  { id: 'powder', label: '🔫 改良火藥', cost: 10, samples: 0, desc: '所有兵命中 +5%' },
  { id: 'concrete', label: '🧱 混凝土', cost: 12, samples: 0, desc: '路障血 +25%' },
  { id: 'antibiotic', label: '💉 抗生素', cost: 12, samples: 0, desc: '整藥快 50%、帳篷回血快 50%' },
  { id: 'recycling', label: '♻ 回收再造', cost: 10, samples: 0, desc: '平民做建材快 25%' },
  { id: 'optics', label: '🔭 瞄準鏡', cost: 12, samples: 0, desc: '哨塔同狙擊點射程 +1 格' },
  { id: 'alloy', label: '🔩 合金裝甲', cost: 14, samples: 0, desc: '炮台血 +25%' },
  { id: 'logistics', label: '🚙 遠征後勤', cost: 14, samples: 0, desc: '遠征搵到嘅料多 50%' },
  { id: 'vaccine1', label: '🧬 疫苗：分離病毒', cost: 20, samples: 1, desc: '要 1 個樣本（遠征帶返嚟），之後守 12 個鐘' },
  { id: 'vaccine2', label: '🧬 疫苗：動物測試', cost: 30, samples: 2, desc: '要 2 個樣本，之後守 24 個鐘' },
  { id: 'vaccine3', label: '🧬 疫苗：完成', cost: 40, samples: 3, desc: '要 3 個樣本，之後守 48 個鐘。守到 = 贏' },
];

/** Worker-ticks per research point (twice as fast in a lab, ×1.5 more if the base owns a hospital). */
export const RESEARCH_TICKS = 240;

export const hasTech = (world: World, id: TechId) => world.state.base?.research?.done.includes(id) ?? false;

/** Game hours each vaccine stage has to be kept going in the lab once its points and samples are in. */
export const HOLD_HOURS: Partial<Record<TechId, number>> = { vaccine1: 12, vaccine2: 24, vaccine3: 48 };
/** While a stage is held, the cultures draw the dead: an extra pack every this many ticks. */
export const HOLD_PACK_EVERY = 180;

/** The building the (first) lab is in, or -1. */
export function labPlace(world: World): number {
  const lab = world.state.base?.sites?.find((x) => x.kind === 'lab');
  return lab ? placeOfTile(world.map, lab.tile) : -1;
}

/**
 * Every tick: count down a vaccine stage being held. The clock stops while the dead are inside
 * the lab's building. Returns 'pack' when it's time for the world to send a pack at the base.
 */
export function holdTick(world: World): 'pack' | undefined {
  const base = world.state.base;
  const r = base?.research;
  if (!base || !r?.hold) return;
  const h = r.hold;
  const i = labPlace(world);
  const paused = i < 0 || infestedAt(world, i) > 0;
  if (paused !== !!h.paused) {
    h.paused = paused;
    log(world, { type: 'vaccine', level: 'major', data: { what: paused ? 'paused' : 'resumed', label: TECHS.find((t) => t.id === h.id)!.label } });
  }
  if (paused) return;
  h.left--;
  if (h.left > 0) return h.left % HOLD_PACK_EVERY === 0 ? 'pack' : undefined;
  r.hold = undefined;
  r.done.push(h.id);
  const t = TECHS.find((x) => x.id === h.id)!;
  log(world, { type: 'research', level: 'major', data: { tech: t.id, label: t.label, desc: '培養完成' } });
  if (h.id === 'vaccine3') {
    world.state.won = true;
    if (world.state.endless === undefined) world.state.phase = 'over'; // (already carrying on after freeing the district: play on)
    log(world, { type: 'vaccine', level: 'major', data: {} });
  }
  return;
}

/** What the lab works on next: the player's pick, else the first one not done (vaccine stages in order). */
export function currentTech(world: World) {
  if (!world.state.base) return undefined;
  const r = world.state.base.research ?? { done: [], points: 0 };
  const left = TECHS.filter((t) => !r.done.includes(t.id));
  // a vaccine stage being held: the researchers get on with other things meanwhile
  const firstVaccine = r.hold ? undefined : left.find((t) => t.id.startsWith('vaccine'));
  const ok = left.filter((t) => !t.id.startsWith('vaccine') || t === firstVaccine);
  const picked = ok.find((t) => t.id === r.pick);
  if (picked) return picked;
  // the commander's order: first four basics, then the vaccine whenever its samples are in hand, else the rest
  const basics = ok.filter((t) => ['hydro', 'powder', 'concrete', 'antibiotic'].includes(t.id));
  if (basics.length) return basics[0];
  if (firstVaccine && (world.state.base.samples ?? 0) >= firstVaccine.samples) return firstVaccine;
  return ok.find((t) => t !== firstVaccine) ?? firstVaccine;
}

/** Player: research this next. */
export function pickTech(world: World, id: TechId) {
  const r = world.state.base?.research;
  if (r) r.pick = id;
}

/** Add research points; finish the current tech when it has its points and samples. */
export function addResearch(world: World, points: number) {
  const base = world.state.base!;
  const r: NonNullable<typeof base.research> = (base.research ??= { done: [], points: 0 });
  const t = currentTech(world);
  // points for a tech don't pile up past its cost (waiting for samples doesn't bank the next stage)
  r.points = t ? Math.min(t.cost, r.points + points) : r.points;
  if (!t || r.points < t.cost || (base.samples ?? 0) < t.samples) return;
  r.points = 0;
  base.samples = (base.samples ?? 0) - t.samples;
  if (r.pick === t.id) r.pick = undefined;
  const hours = HOLD_HOURS[t.id];
  if (hours) {
    // a vaccine stage: now it has to be kept alive in the lab, and the smell brings the dead
    r.hold = { id: t.id, left: hours * 60, total: hours * 60 };
    log(world, { type: 'vaccine', level: 'major', data: { what: 'hold', label: t.label, hours } });
    return;
  }
  r.done.push(t.id);
  log(world, { type: 'research', level: 'major', data: { tech: t.id, label: t.label, desc: t.desc } });
}
