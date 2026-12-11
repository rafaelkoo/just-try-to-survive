// Field upgrades: picked during a run, gone with it. As the kills add up the commander's "battle level" rises, and
// each level offers three upgrades to choose one from (the way a survivors game does). They are a different thing
// from the commander's equipment: equipment is owned between runs and changes how weapons and orders work; these are
// plain strengths of this one garrison, taken a level at a time.
import type { World, WorldState } from './world';
import { log } from './world';
import { tileCenter } from './nav';

export type BoonId = 'rapid' | 'aim' | 'hide' | 'walls' | 'turrets' | 'harvest' | 'blast' | 'reach' | 'mend' | 'recruits';
export interface Boon {
  id: BoonId;
  label: string;
  max: number; // levels (0 = no limit)
  stat: (lv: number) => string;
}
export const BOONS: Boon[] = [
  { id: 'rapid', label: '⚡ 快槍', max: 5, stat: (l) => `所有兵射速 +${8 * l}%` },
  { id: 'aim', label: '🎯 神射', max: 5, stat: (l) => `所有兵命中 +${4 * l}%` },
  { id: 'hide', label: '🦺 硬淨', max: 5, stat: (l) => `所有兵畀咬少 ${8 * l}%` },
  { id: 'walls', label: '🧱 厚牆', max: 5, stat: (l) => `路障血 +${12 * l}%` },
  { id: 'turrets', label: '🔫 炮台超頻', max: 5, stat: (l) => `炮台射速 +${10 * l}%` },
  { id: 'harvest', label: '🌾 豐收', max: 5, stat: (l) => `平民生產 +${10 * l}%` },
  { id: 'blast', label: '💥 爆破彈', max: 5, stat: (l) => `每槍打中有 ${5 * l}% 機會爆開，1 格內全中` },
  { id: 'reach', label: '🗼 高台', max: 5, stat: (l) => `哨塔、狙擊點、城牆上射程 +${l} 格` },
  { id: 'mend', label: '🩹 療傷', max: 5, stat: (l) => `據點入面嘅兵每秒回 ${(0.2 * l).toFixed(1)}% 血` },
  { id: 'recruits', label: '🪖 徵兵', max: 0, stat: () => '即刻空降 2 個步兵（可以重複揀）' },
];
export const boonOf = (id: string) => BOONS.find((b) => b.id === id);
/** Level of a field upgrade in this run (0 = not taken). */
export const boon = (s: WorldState, id: BoonId) => s.boons?.[id] ?? 0;
/** Kills needed for battle level n (1-based): 100, 250, 450, 700, 1,000 … */
export const boonKills = (n: number) => 25 * n * (n + 3);
/** How long an offer waits before the commander takes the first one himself (nobody there to choose). */
const BOON_WAIT = 240;

/** Every 30 ticks: a new level reached → three to choose from; an offer left too long → the commander's pick. */
export function boonTick(world: World) {
  const { state, rng } = world;
  if (!state.base) return;
  if (state.boonPick) {
    if (state.tick - state.boonPick.t >= BOON_WAIT) takeBoon(world, state.boonPick.options[0]);
    return;
  }
  // (a run saved before these existed, already thousands of kills in: five levels to catch up on, not sixty)
  if (state.boonLevel === undefined) {
    let n = 0;
    while (state.stats.kills >= boonKills(n + 1)) n++;
    state.boonLevel = Math.max(0, n - 5);
  }
  const lv = state.boonLevel;
  if (state.stats.kills < boonKills(lv + 1)) return;
  const pool = BOONS.filter((b) => !b.max || boon(state, b.id) < b.max).map((b) => b.id as string);
  const options: string[] = [];
  while (options.length < 3 && pool.length) options.push(pool.splice(rng.int(0, pool.length - 1), 1)[0]);
  state.boonLevel = lv + 1;
  state.boonPick = { t: state.tick, options };
}

/** Take one of the offered upgrades. */
export function takeBoon(world: World, id: string) {
  const { state } = world;
  const b = boonOf(id);
  if (!b || !state.boonPick?.options.includes(id)) return;
  state.boons = { ...(state.boons ?? {}), [b.id]: boon(state, b.id) + 1 };
  state.boonPick = undefined;
  if (b.id === 'recruits' && state.base) {
    const c = tileCenter(world.map, state.base.door);
    for (let i = 0; i < 2; i++) state.drops.push({ at: state.tick + 20 + 10 * i, x: c.x + (i ? 12 : -12), y: c.y, what: 'soldier', cls: 'rifle' });
  }
  log(world, { type: 'boon', level: 'major', data: { id: b.id, lv: boon(state, b.id) } });
}
