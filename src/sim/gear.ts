// The commander: a level that grows with every medal ever earned, and equipment he carries into a run.
// Each piece does two things — a plain bonus that grows with its tier (the piece's tier rises as the commander
// gains levels past the one that unlocked it), and a script: one way the commander or his men behave differently
// for as long as it is carried. Fourteen pieces in all, for six slots. Slots: one at level 1, one more at levels 2, 4, 6, 8 and 10 (six). Tiers I–V are
// bought with medals, piece by piece — or won: at the end of a run the days survived decide the tier of a reward,
// three pieces to pick one from (LOOT). The commander has to be senior enough for a tier before it counts (TIER_LEVEL).
import type { WorldState } from './world';

/** All-time medals needed for each level (index 0 = level 1). */
export const CMD_LEVELS = [0, 60, 150, 300, 500, 800, 1200, 1700, 2400, 3300];
export const CMD_MAX = CMD_LEVELS.length;
export function commanderLevel(earned: number): number {
  let lv = 1;
  for (let i = 0; i < CMD_LEVELS.length; i++) if (earned >= CMD_LEVELS[i]) lv = i + 1;
  return lv;
}
/** Medals still to earn for the next level (0 at the top). */
export const toNextLevel = (earned: number) => (commanderLevel(earned) >= CMD_MAX ? 0 : CMD_LEVELS[commanderLevel(earned)] - earned);
/** Commander levels at which a slot opens (the first is there from the start). */
export const SLOT_LEVELS = [1, 2, 4, 6, 8, 10];
export const gearSlots = (level: number) => SLOT_LEVELS.filter((l) => level >= l).length;
/** Tiers a piece can be taken to, and the medals for the next one (index = the tier it has now). */
export const GEAR_MAX = 5;
export const GEAR_COST = [0, 40, 80, 150, 250];
export const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
/** Commander level needed before a piece works at each tier (index = tier). Below it the piece works at the tier he can handle. */
export const TIER_LEVEL = [0, 1, 3, 5, 7, 9];
export const tierCap = (level: number) => TIER_LEVEL.filter((l) => level >= l).length - 1;
/**
 * The reward for a run: when it ends, the days the commander survived decide the tier of equipment offered —
 * three pieces to choose one from. Under ten days, nothing.
 */
export const LOOT: [day: number, tier: number][] = [[10, 2], [20, 3], [50, 4], [100, 5]];
export const lootTier = (days: number) => LOOT.reduce((t, [d, tier]) => (days >= d ? tier : t), 0);
/** Medals instead, when the piece offered is already held at that tier or better. */
export const lootMedals = (tier: number) => 30 * tier;

export type GearId = 'scope' | 'plans' | 'ironwall' | 'focus' | 'radio' | 'laser' | 'arc' | 'flame' | 'medkit' | 'toolkit' | 'marksman' | 'shield' | 'logistics' | 'conscript';
export interface Gear {
  id: GearId;
  label: string;
  level: number; // commander level that unlocks it
  stat: (tier: number) => string;
  script: string;
}
export const GEAR: Gear[] = [
  // one for each kind of soldier, and two for the zone behind them (the first eight lean on riflemen and the wall)
  { id: 'medkit', label: '🩺 戰地醫療包', level: 1, stat: (t) => `醫護兵醫人多 +${15 * t}%；身邊 2 格內嘅兵每秒回 ${(0.3 * t).toFixed(1)}% 血`, script: '群體救護：醫護兵醫一個人，身邊 2 格內嘅兵一齊回血' },
  { id: 'toolkit', label: '🔧 工兵工具箱', level: 2, stat: (t) => `炮台血 +${10 * t}%、修炮台快 ${20 * t}%`, script: '全民起炮台：唔使工程兵，平民同其他兵都可以起同修炮台' },
  { id: 'marksman', label: '🎯 精準瞄準鏡', level: 3, stat: (t) => `狙擊手射程 +${0.5 * t} 格、每槍傷害 +${t}`, script: '定身彈：狙擊手打中嘅喪屍畀震退一格，2 秒內行唔郁' },
  { id: 'shield', label: '🛡 重型戰盾', level: 4, stat: (t) => `近戰兵畀咬少 ${6 * t}%、引怪範圍 +${0.5 * t} 格`, script: '連環衝鋒：近戰兵衝鋒冷卻由 12 秒減到 6 秒' },
  { id: 'logistics', label: '📦 後勤總部', level: 5, stat: (t) => `平民生產同起嘢快 ${8 * t}%`, script: '速成訓練：平民受訓做民兵快一倍' },
  { id: 'conscript', label: '📢 徵兵令', level: 6, stat: (t) => `據點想要嘅兵同民兵上限 +${10 * t}%`, script: '老兵帶新兵：民兵受訓完即刻有第一級軍階' },
  { id: 'scope', label: '🔭 偵察鏡', level: 1, stat: (t) => `屍潮預警早 ${t} 個鐘`, script: '預先佈防：收到預警，全軍即刻去屍潮嚟嗰面城牆企好' },
  { id: 'plans', label: '📐 工兵圖則', level: 2, stat: (t) => `起牆、修牆快 ${10 * t}%`, script: '先補受襲面：城牆同維護塔由上次屍潮打嗰面起先' },
  { id: 'ironwall', label: '🛡 鐵壁陣', level: 3, stat: (t) => `路障血 +${8 * t}%`, script: '夜晚全軍上牆：唔使等佔晒成區，一有路障夜晚就守牆' },
  { id: 'focus', label: '🎯 集火令', level: 5, stat: (t) => `打大隻佬、攻城巨屍每槍 +${t} 傷害`, script: '集火：射程內有大隻佬或者攻城巨屍，所有兵先打佢' },
  { id: 'radio', label: '📡 戰術電台', level: 6, stat: (t) => `防守點數 +${20 * t}%`, script: '空中優先：指揮官先買直升機，之後先買其他要塞升級' },
  { id: 'flame', label: '🔥 火焰噴射器', level: 4, stat: (t) => `步兵（3.5 格內）同近戰兵改用火焰：燒晒 ${(1 + 0.2 * t).toFixed(1)} 格內所有喪屍，地面再燒 ${3 + t} 秒；用火油，唔用子彈`, script: '煉油：指揮官會起煉油房、派平民煉火油；冇油就用返步槍' },
  // (ammo is never short once a zone has grown, so these two change what a rifle shot does instead of what it costs)
  { id: 'arc', label: '⚡ 電弧步槍', level: 7, stat: (t) => `用槍嘅兵打中之後，電弧再連 ${1 + t} 隻（每跳 2 格內）`, script: '電擊：畀電到嘅喪屍慢一半，維持 2 秒' },
  { id: 'laser', label: '🔴 雷射步槍', level: 8, stat: (t) => `用槍嘅兵每槍貫穿多 ${t} 隻、射程 +${0.5 * t} 格`, script: '無聲：開槍唔會引喪屍過嚟' },
];
export const gearOf = (id: string) => GEAR.find((g) => g.id === id);
/** The tier a piece had under the old rule (it rose with the commander's level, III at most): what a saved shop starts from. */
export const oldTier = (level: number, g: Gear) => (level < g.level ? 0 : Math.min(3, 1 + Math.floor((level - g.level) / 2)));
/** A piece's tier: 0 while the commander's level has not unlocked it, otherwise what has been bought (I to start with). */
export const gearTier = (level: number, g: Gear, bought?: Partial<Record<string, number>>) => (level < g.level ? 0 : Math.max(1, Math.min(GEAR_MAX, tierCap(level), bought?.[g.id] ?? 1)));
/** The tier held (bought or won), whatever the commander's level makes of it. */
export const heldTier = (g: Gear, bought?: Partial<Record<string, number>>) => Math.max(1, Math.min(GEAR_MAX, bought?.[g.id] ?? 1));
/** What goes into a run: the equipped pieces (as many as there are slots) with their tiers. */
export function loadout(earned: number, equipped: string[] | undefined, bought?: Partial<Record<string, number>>): Partial<Record<GearId, number>> {
  const lv = commanderLevel(earned);
  const out: Partial<Record<GearId, number>> = {};
  for (const id of (equipped ?? []).slice(0, gearSlots(lv))) {
    const g = gearOf(id);
    if (g && gearTier(lv, g, bought) > 0) out[g.id] = gearTier(lv, g, bought);
  }
  return out;
}
/** Tier of a piece carried in this run (0 = not carried). */
export const gear = (s: WorldState, id: GearId) => s.gear?.[id] ?? 0;
