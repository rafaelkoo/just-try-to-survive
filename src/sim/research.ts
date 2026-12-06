// Research: a lab (a workplace inside one of the base's buildings) turns workers' time into
// research points. Techs make the base stronger; three vaccine stages, each needing samples
// brought back by expeditions, win the run.
import type { World } from './world';
import { log } from './world';

export type TechId = 'hydro' | 'powder' | 'concrete' | 'antibiotic' | 'vaccine1' | 'vaccine2' | 'vaccine3';

export const TECHS: { id: TechId; label: string; cost: number; samples: number; desc: string }[] = [
  { id: 'hydro', label: '🌱 水耕種植', cost: 8, samples: 0, desc: '種菜快 25%' },
  { id: 'powder', label: '🔫 改良火藥', cost: 10, samples: 0, desc: '所有兵命中 +5%' },
  { id: 'concrete', label: '🧱 混凝土', cost: 12, samples: 0, desc: '路障血 +25%' },
  { id: 'antibiotic', label: '💉 抗生素', cost: 12, samples: 0, desc: '整藥快 50%、帳篷回血快 50%' },
  { id: 'vaccine1', label: '🧬 疫苗：分離病毒', cost: 20, samples: 1, desc: '要 1 個樣本（遠征帶返嚟）' },
  { id: 'vaccine2', label: '🧬 疫苗：動物測試', cost: 30, samples: 2, desc: '要 2 個樣本' },
  { id: 'vaccine3', label: '🧬 疫苗：完成', cost: 40, samples: 3, desc: '要 3 個樣本。完成 = 贏咗呢局' },
];

/** Worker-ticks per research point (twice as fast in a lab, ×1.5 more if the base owns a hospital). */
export const RESEARCH_TICKS = 240;

export const hasTech = (world: World, id: TechId) => world.state.base?.research?.done.includes(id) ?? false;

/** What the lab works on next: the player's pick, else the first one not done (vaccine stages in order). */
export function currentTech(world: World) {
  if (!world.state.base) return undefined;
  const r = world.state.base.research ?? { done: [], points: 0 };
  const left = TECHS.filter((t) => !r.done.includes(t.id));
  const firstVaccine = left.find((t) => t.id.startsWith('vaccine'));
  const ok = left.filter((t) => !t.id.startsWith('vaccine') || t === firstVaccine);
  return ok.find((t) => t.id === r.pick) ?? ok[0];
}

/** Player: research this next. */
export function pickTech(world: World, id: TechId) {
  const r = world.state.base?.research;
  if (r) r.pick = id;
}

/** Add research points; finish the current tech when it has its points and samples. */
export function addResearch(world: World, points: number) {
  const base = world.state.base!;
  const r = (base.research ??= { done: [], points: 0 });
  r.points += points;
  const t = currentTech(world);
  if (!t || r.points < t.cost || (base.samples ?? 0) < t.samples) return;
  r.points -= t.cost;
  base.samples = (base.samples ?? 0) - t.samples;
  r.done.push(t.id);
  if (r.pick === t.id) r.pick = undefined;
  log(world, { type: 'research', level: 'major', data: { tech: t.id, label: t.label, desc: t.desc } });
  if (t.id === 'vaccine3') {
    world.state.won = true;
    world.state.phase = 'over';
    log(world, { type: 'vaccine', level: 'major', data: {} });
  }
}
