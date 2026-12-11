import type { Campaign } from './campaign';
// Layer 3: medals earned per run, kept between runs, spent on unlocks.
// Unlocks add variety (classes, maps) — not raw power. The only "power" one is small.
import { CLASSES, SoldierClass, Upgrades } from './classes';
import { MAP_DESC, MAP_LABEL, MapKind } from './map';
import { WorldState, TICKS_PER_DAY, Kit, ModId } from './world';
import { Perks } from './perks';

export interface Meta {
  medals: number; // to spend
  earned: number; // all time
  unlocked: string[];
  bestDays: number;
  runs: number;
  freed?: number; // districts freed, all time
  bestDistrict?: number; // furthest the campaign got
  campaign?: Campaign; // the war for Hong Kong
  hkWon?: number; // times all of Hong Kong was retaken
  upgrades: Upgrades; // class levels 0–3
  perks: Perks; // base perk levels 0–3
  kit?: Kit; // one-run kit bought and waiting for the next run
  contracts?: ModId[]; // conditions ticked for the next single run (more medals)
  mastery?: number; // mastery levels bought
  skins?: string[]; // uniform sets bought
  skin?: string; // …and the one worn
  gearLv?: Partial<Record<string, number>>; // tiers bought for the commander's equipment (1–5)
  docXp?: Partial<Record<string, number>>; // experience of every base doctrine (medals earned in runs with it)
  lastDoctrine?: string; // the doctrine picked last (offered first, and taken when nobody chooses)
  ladder?: number; // 3 once the upgrade levels have been converted from the five-level ladder
  equip?: string[]; // commander's equipment carried into runs (gear.ts), in slot order
}

export const EMPTY_META: Meta = { medals: 0, earned: 0, unlocked: [], bestDays: 0, runs: 0, upgrades: {}, perks: {} };

export interface Unlock {
  id: string;
  label: string;
  desc: string;
  cost: number;
}

export const UNLOCKS: Unlock[] = [
  { id: 'class:sniper', label: `${CLASSES.sniper.icon} 狙擊手`, desc: CLASSES.sniper.desc, cost: 3 },
  { id: 'class:medic', label: `${CLASSES.medic.icon} 醫護兵`, desc: CLASSES.medic.desc, cost: 3 },
  { id: 'class:engineer', label: `${CLASSES.engineer.icon} 工程兵`, desc: CLASSES.engineer.desc, cost: 4 },
  { id: 'class:warrior', label: `${CLASSES.warrior.icon} 近戰兵`, desc: CLASSES.warrior.desc, cost: 4 },
  { id: 'map:river', label: MAP_LABEL.river, desc: MAP_DESC.river, cost: 5 },
  { id: 'map:suburb', label: MAP_LABEL.suburb, desc: MAP_DESC.suburb, cost: 5 },
  { id: 'cash', label: '💰 開局多 $100', desc: '每局開頭多啲錢，早啲買第二個兵或者起據點。', cost: 6 },
];

export const hasUnlock = (m: Meta, id: string) => m.unlocked.includes(id);

export function availableClasses(m: Meta): SoldierClass[] {
  return (['rifle', 'sniper', 'medic', 'engineer', 'warrior'] as SoldierClass[]).filter((c) => c === 'rifle' || hasUnlock(m, `class:${c}`));
}

export function availableMaps(m: Meta): MapKind[] {
  return (['grid', 'river', 'suburb'] as MapKind[]).filter((k) => k === 'grid' || hasUnlock(m, `map:${k}`));
}

/** Medals for one run: 1 per full day survived, 1 per 5 rescues, 1 per 100 kills, 1 per 3 big ones. */
/** One medal per `near` up to `knee`, then one per `far`. */
export const tapered = (n: number, knee: number, near: number, far: number) => Math.floor(Math.min(n, knee) / near) + Math.floor(Math.max(0, n - knee) / far);

export function medalsFor(s: WorldState): { total: number; parts: [string, number][] } {
  const parts: [string, number][] = [
    ['撐過嘅日子', Math.floor(s.tick / TICKS_PER_DAY)],
    ['救人（每 5 個）', Math.floor(s.stats.rescued / 5)],
    // (both taper: a late-game night kills hundreds, and paid in a straight line a long run brought 500–900 medals,
    // enough to buy out every permanent upgrade in one or two runs)
    ['殺敵（頭 2000 隻每 100 隻，之後每 500 隻）', tapered(s.stats.kills, 2000, 100, 500)],
    ['大隻佬（頭 100 隻每 10 隻，之後每 50 隻）', tapered(s.stats.brutes ?? 0, 100, 10, 50)],
    ['🧬 研究出疫苗', s.won ? 20 : 0],
    ['🏙 解放成區', s.liberated ? 30 + 10 * (s.district ?? 0) : 0],
    ['🚩 攻佔車站', s.held ? 10 : 0],
    ['🎲 特殊條件（每樣 +5）', s.held || s.won || s.liberated ? 5 * (s.mods?.length ?? 0) : 0],
    ['♾️ 無盡多守嘅日子（每日 +2）', s.endless === undefined ? 0 : Math.floor((s.tick - s.endless) / TICKS_PER_DAY) * 2],
  ];
  // a contract (conditions taken on by choice in a single run): a quarter more for each, whatever the outcome
  if (s.contract && s.mods?.length) parts.push([`📜 合約（${s.mods.length} 樣條件，每樣 +25%）`, Math.ceil(parts.reduce((a, [, n]) => a + n, 0) * 0.25 * s.mods.length)]);
  return { total: parts.reduce((a, [, n]) => a + n, 0), parts: parts.filter(([, n]) => n > 0) };
}
