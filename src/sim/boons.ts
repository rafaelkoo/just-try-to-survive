// Field upgrades: picked during a run, gone with it. As the kills add up the commander's "battle level" rises, and
// each level offers three upgrades to choose one from (the way a survivors game does). They are a different thing
// from the commander's equipment: equipment is owned between runs and changes how weapons and orders work; these are
// plain strengths of this one garrison, taken a level at a time.
import type { World, WorldState } from './world';
import { log, insideBase, zombiesWithin, soldiers } from './world';
import { turretStats } from './turrets';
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
export type FusionId = 'beam' | 'napalm' | 'execute' | 'mountain' | 'selfheal' | 'airstrike' | 'eagle' | 'defib' | 'surplus' | 'legion' | 'triage' | 'autoturret' | 'deadeye' | 'bulwark';
export const FUSIONS: { id: FusionId; boon: BoonId; gear: GearId; label: string; desc: string }[] = [
  { id: 'beam', boon: 'rapid', gear: 'laser', label: '🔴 光束機槍', desc: '雷射貫穿彈道上所有喪屍，冇上限' },
  { id: 'napalm', boon: 'blast', gear: 'flame', label: '🔥 燃燒彈', desc: '每次爆破彈爆開都會點著地面，火焰噴射器燒地耐一倍' },
  { id: 'execute', boon: 'aim', gear: 'focus', label: '🎯 處決', desc: '打大隻佬、裝甲屍、衝鋒屍、攻城巨屍傷害加倍' },
  { id: 'mountain', boon: 'hide', gear: 'ironwall', label: '🛡 不動如山', desc: '企喺城牆或者缺口嘅兵，畀咬再減半' },
  { id: 'selfheal', boon: 'walls', gear: 'plans', label: '📐 自癒城牆', desc: '企得住嘅路障每秒自己修 1%，唔使料' },
  { id: 'airstrike', boon: 'turrets', gear: 'radio', label: '📡 空襲呼叫', desc: '每 5 個鐘向牆外最密嗰堆喪屍炸一次（3 格內 6 點傷）' },
  { id: 'eagle', boon: 'reach', gear: 'scope', label: '🔭 鷹眼', desc: '哨塔同狙擊點上面嘅兵命中 +30%、傷害 +1' },
  { id: 'defib', boon: 'mend', gear: 'arc', label: '⚡ 電擊復甦', desc: '有兵陣亡嗰下即刻電返生（30% 血），每 5 個鐘一次' },
  { id: 'surplus', boon: 'harvest', gear: 'logistics', label: '📦 物資大豐收', desc: '每 4 個鐘倉庫自動多 20 木、5 金屬、5 磚' },
  { id: 'legion', boon: 'recruits', gear: 'conscript', label: '🪖 精兵團', desc: '徵兵每次落 4 個，全部係換咗裝嘅機槍手' },
  { id: 'triage', boon: 'mend', gear: 'medkit', label: '🩺 急救站', desc: '據點入面嘅兵回血快三倍' },
  { id: 'autoturret', boon: 'turrets', gear: 'toolkit', label: '🔧 自動維修炮台', desc: '炮台自己慢慢修，打爛咗都會自己起返' },
  { id: 'deadeye', boon: 'reach', gear: 'marksman', label: '🎯 一槍一個', desc: '狙擊手打中攻城巨屍以外嘅任何喪屍都即死' },
  { id: 'bulwark', boon: 'hide', gear: 'shield', label: '🛡 鐵衛', desc: '近戰兵畀咬再少七成' },
];
/** Is this fusion active in the run? */
export const fused = (s: WorldState, id: FusionId) => !!s.fusions?.includes(id);
/** The fusions a field upgrade would make with what the commander is wearing (whatever its level so far). */
export const fusionsFor = (s: WorldState, id: BoonId) => FUSIONS.filter((f) => f.boon === id && (s.gear?.[f.gear] ?? 0) > 0);
/** The level at which a field upgrade merges (its top; the repeatable one after its third time). */
export const fuseAt = (b: Boon) => b.max || 3;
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
    // the commander picks: at once when the player has left it to him, otherwise if nobody chose in time
    if (state.boonAuto || state.tick - state.boonPick.t >= BOON_WAIT) takeBoon(world, commanderBoon(world, state.boonPick.options));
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
    const n = fused(state, 'legion') ? 4 : 2;
    for (let i = 0; i < n; i++) state.drops.push({ at: state.tick + 20 + 10 * i, x: c.x + (i - (n - 1) / 2) * 12, y: c.y, what: 'soldier', cls: 'rifle', elite: fused(state, 'legion') || undefined });
  }
  log(world, { type: 'boon', level: 'major', data: { id: b.id, lv: boon(state, b.id) } });
  // at the top level it merges with the matching piece the commander wears
  for (const f of fusionsFor(state, b.id)) {
    if (boon(state, b.id) < fuseAt(b) || fused(state, f.id)) continue;
    state.fusions = [...(state.fusions ?? []), f.id];
    log(world, { type: 'fusion', level: 'major', data: { id: f.id } });
  }
}

/** Every 10 ticks, for the fusions that work on their own: the wall that mends itself, the air strike. */
export function fusionTick(world: World) {
  const { state } = world;
  const base = state.base;
  if (fused(state, 'surplus') && base && state.tick % 240 === 8) {
    base.materials = (base.materials ?? 0) + 20;
    base.metal = (base.metal ?? 0) + 5;
    base.brick = (base.brick ?? 0) + 5;
  }
  if (fused(state, 'triage') && boon(state, 'mend')) for (const h of soldiers(state)) if (h.hp < 1 && h.hp > 0 && insideBase(world, h.x, h.y)) h.hp = Math.min(1, h.hp + 0.004 * boon(state, 'mend'));
  if (fused(state, 'autoturret') && base?.turrets) {
    const max = turretStats(world).hp;
    for (const t of base.turrets) if (t.hp < max) t.hp = Math.min(max, t.hp + 0.01 * max);
  }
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

/**
 * The commander's pick among the offered field upgrades. In order: one that completes a fusion with a piece he is
 * wearing; then what the base is short of right now (walls down → thicker walls; men hurt → mending / toughness;
 * turrets wrecked → overclock; few soldiers → recruits); then whatever is furthest along towards a fusion or its
 * top level (finishing one beats starting three); the firing upgrades as the default.
 */
export function commanderBoon(world: World, options: string[]): string {
  const s = world.state;
  const sol = soldiers(s);
  const down = s.barricades.filter((b) => !b.old && b.hp <= 0).length;
  const hurt = sol.filter((h) => h.hp < 0.5).length;
  const score = (id: string) => {
    const b = boonOf(id);
    if (!b) return -1;
    const lv = boon(s, b.id);
    let v = 0;
    const fus = fusionsFor(s, b.id).filter((f) => !fused(s, f.id));
    if (fus.length) v += lv + 1 >= fuseAt(b) ? 10 : 2 + lv; // (the one that makes the fusion now, above all)
    if (b.id === 'walls' && down >= 2) v += 3;
    if ((b.id === 'mend' || b.id === 'hide') && hurt >= Math.max(3, sol.length / 6)) v += 3;
    if (b.id === 'turrets' && (s.base?.turrets ?? []).some((t) => t.hp <= 0)) v += 2;
    if (b.id === 'recruits' && sol.length < 12) v += 3;
    if (b.id === 'harvest' && s.base && (s.stock[s.base.place]?.food ?? 99) < 10) v += 2;
    if (b.id === 'rapid' || b.id === 'aim') v += 1;
    v += 0.3 * lv; // (carry on with what is already going)
    return v;
  };
  return options.reduce((best, id) => (score(id) > score(best) ? id : best), options[0]);
}
