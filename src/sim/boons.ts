// Field upgrades: picked during a run, gone with it. As the kills add up the commander's "battle level" rises, and
// each level offers three upgrades to choose one from (the way a survivors game does). They are a different thing
// from the commander's equipment: equipment is owned between runs and changes how weapons and orders work; these are
// plain strengths of this one garrison, taken a level at a time.
import type { World, WorldState } from './world';
import { log, insideBase, zombiesWithin } from './world';
import { wallMax as wallMaxOf } from './base';
import { TILE } from './map';
import { tileCenter } from './nav';
import type { GearId } from './gear';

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

/**
 * Fusions: a field upgrade taken to its top level merges with the piece of equipment the commander is wearing that
 * suits it, into a skill found nowhere else. Like the upgrades themselves it lasts for this run only.
 */
export type FusionId = 'beam' | 'napalm' | 'execute' | 'mountain' | 'selfheal' | 'airstrike' | 'eagle' | 'defib';
export const FUSIONS: { id: FusionId; boon: BoonId; gear: GearId; label: string; desc: string }[] = [
  { id: 'beam', boon: 'rapid', gear: 'laser', label: '🔴 光束機槍', desc: '雷射貫穿彈道上所有喪屍，冇上限' },
  { id: 'napalm', boon: 'blast', gear: 'flame', label: '🔥 燃燒彈', desc: '每次爆破彈爆開都會點著地面，火焰噴射器燒地耐一倍' },
  { id: 'execute', boon: 'aim', gear: 'focus', label: '🎯 處決', desc: '打大隻佬、裝甲屍、衝鋒屍、攻城巨屍傷害加倍' },
  { id: 'mountain', boon: 'hide', gear: 'ironwall', label: '🛡 不動如山', desc: '企喺城牆或者缺口嘅兵，畀咬再減半' },
  { id: 'selfheal', boon: 'walls', gear: 'plans', label: '📐 自癒城牆', desc: '企得住嘅路障每秒自己修 1%，唔使料' },
  { id: 'airstrike', boon: 'turrets', gear: 'radio', label: '📡 空襲呼叫', desc: '每 5 個鐘向牆外最密嗰堆喪屍炸一次（3 格內 6 點傷）' },
  { id: 'eagle', boon: 'reach', gear: 'scope', label: '🔭 鷹眼', desc: '哨塔同狙擊點上面嘅兵命中 +30%、傷害 +1' },
  { id: 'defib', boon: 'mend', gear: 'arc', label: '⚡ 電擊復甦', desc: '有兵陣亡嗰下即刻電返生（30% 血），每 5 個鐘一次' },
];
/** Is this fusion active in the run? */
export const fused = (s: WorldState, id: FusionId) => !!s.fusions?.includes(id);
/** The fusion a field upgrade would make with what the commander is wearing (whatever its level so far). */
export const fusionFor = (s: WorldState, id: BoonId) => FUSIONS.find((f) => f.boon === id && (s.gear?.[f.gear] ?? 0) > 0);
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
  // at the top level it merges with the matching piece the commander wears
  const f = fusionFor(state, b.id);
  if (f && b.max && boon(state, b.id) >= b.max && !fused(state, f.id)) {
    state.fusions = [...(state.fusions ?? []), f.id];
    log(world, { type: 'fusion', level: 'major', data: { id: f.id } });
  }
}

/** Every 10 ticks, for the fusions that work on their own: the wall that mends itself, the air strike. */
export function fusionTick(world: World) {
  const { state } = world;
  if (fused(state, 'selfheal')) {
    const max = wallMaxOf(world);
    for (const w of state.barricades) if (w.hp > 0 && w.hp < max && !w.old) w.hp = Math.min(max, w.hp + 0.01 * max);
  }
  if (fused(state, 'airstrike') && state.tick % 300 === 8 && state.zombies.length >= 12) {
    // the thickest of a dozen sampled groups outside the walls
    const zs = state.zombies;
    let best: (typeof zs)[number] | null = null, bestN = 3;
    for (let k = 0; k < 12; k++) {
      const z = zs[Math.floor((k * zs.length) / 12)];
      if (z.hp <= 0 || insideBase(world, z.x, z.y)) continue;
      const n = zombiesWithin(world, z.x, z.y, 3 * TILE).length;
      if (n > bestN) (bestN = n), (best = z);
    }
    if (best) {
      for (const o of zombiesWithin(world, best.x, best.y, 3 * TILE)) {
        o.hp -= 6;
        if (o.lastHitBy < 0) o.lastHitBy = -2; // (credited like a turret's kill)
      }
      world.fx.blasts.push({ x: best.x, y: best.y, t: state.tick });
    }
  }
}
