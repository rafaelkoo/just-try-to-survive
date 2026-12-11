// The commander: a level that grows with every medal ever earned, and equipment he carries into a run.
// Each piece does two things — a plain bonus that grows with its tier (the piece's tier rises as the commander
// gains levels past the one that unlocked it), and a script: one way the commander or his men behave differently
// for as long as it is carried. Slots: one, two from level 4, three from level 8.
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
export const gearSlots = (level: number) => (level >= 8 ? 3 : level >= 4 ? 2 : 1);

export type GearId = 'scope' | 'plans' | 'ironwall' | 'focus' | 'radio' | 'laser';
export interface Gear {
  id: GearId;
  label: string;
  level: number; // commander level that unlocks it
  stat: (tier: number) => string;
  script: string;
}
export const GEAR: Gear[] = [
  { id: 'scope', label: '🔭 偵察鏡', level: 1, stat: (t) => `屍潮預警早 ${t} 個鐘`, script: '預先佈防：收到預警，全軍即刻去屍潮嚟嗰面城牆企好' },
  { id: 'plans', label: '📐 工兵圖則', level: 2, stat: (t) => `起牆、修牆快 ${10 * t}%`, script: '先補受襲面：城牆同維護塔由上次屍潮打嗰面起先' },
  { id: 'ironwall', label: '🛡 鐵壁陣', level: 3, stat: (t) => `路障血 +${8 * t}%`, script: '夜晚全軍上牆：唔使等佔晒成區，一有路障夜晚就守牆' },
  { id: 'focus', label: '🎯 集火令', level: 5, stat: (t) => `打大隻佬、攻城巨屍每槍 +${t} 傷害`, script: '集火：射程內有大隻佬或者攻城巨屍，所有兵先打佢' },
  { id: 'radio', label: '📡 戰術電台', level: 6, stat: (t) => `防守點數 +${20 * t}%`, script: '空中優先：指揮官先買直升機，之後先買其他要塞升級' },
  { id: 'laser', label: '🔴 雷射步槍', level: 8, stat: (t) => `每槍用少 ${20 + 20 * t}% 彈藥、射程 +${0.5 * t} 格`, script: '無聲：開槍唔會引喪屍過嚟' },
];
export const gearOf = (id: string) => GEAR.find((g) => g.id === id);
/** A piece's tier at this commander level: 1 when unlocked, +1 every two levels after, 3 at most (0 = locked). */
export const gearTier = (level: number, g: Gear) => (level < g.level ? 0 : Math.min(3, 1 + Math.floor((level - g.level) / 2)));
/** What goes into a run: the equipped pieces (as many as there are slots) with their tiers. */
export function loadout(earned: number, equipped: string[] | undefined): Partial<Record<GearId, number>> {
  const lv = commanderLevel(earned);
  const out: Partial<Record<GearId, number>> = {};
  for (const id of (equipped ?? []).slice(0, gearSlots(lv))) {
    const g = gearOf(id);
    if (g && gearTier(lv, g) > 0) out[g.id] = gearTier(lv, g);
  }
  return out;
}
/** Tier of a piece carried in this run (0 = not carried). */
export const gear = (s: WorldState, id: GearId) => s.gear?.[id] ?? 0;
