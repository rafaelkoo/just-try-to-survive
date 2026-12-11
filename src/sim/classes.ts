// Layer 3: soldier classes and zombie kinds.
import { TILE } from './map';

export type SoldierClass = 'rifle' | 'sniper' | 'medic' | 'engineer' | 'warrior';

export interface ClassStats {
  label: string;
  icon: string;
  desc: string;
  range: number; // world units
  cooldown: number; // ticks between shots
  hit: number; // chance
  damage: number;
  ammoPerShot: number; // fraction of a full load
  meds: number; // med kits at landing
  extraPrice: number; // on top of the normal soldier price
  repair: number; // barricade hp repaired per tick
  melee?: boolean; // fights hand to hand: no bullets, no noise, charges instead of backing off
  armor?: number; // share of a bite shrugged off (padding)
}

export const CLASSES: Record<SoldierClass, ClassStats> = {
  rifle: {
    label: '步兵',
    icon: '🪖',
    desc: '樣樣都識少少。',
    range: 5 * TILE,
    cooldown: 5,
    hit: 0.7,
    damage: 1,
    ammoPerShot: 0.02,
    meds: 1,
    extraPrice: 0,
    repair: 0.25,
  },
  sniper: {
    label: '狙擊手',
    icon: '🎯',
    desc: '射得遠、一槍重傷，但射得慢。專打大隻佬。',
    range: 9 * TILE,
    cooldown: 14,
    hit: 0.9,
    damage: 3,
    ammoPerShot: 0.03,
    meds: 1,
    extraPrice: 50,
    repair: 0.15,
  },
  medic: {
    label: '醫護兵',
    icon: '⛑',
    desc: '帶 3 個醫療包，會走去醫受傷嘅隊友。槍法一般。',
    range: 4 * TILE,
    cooldown: 6,
    hit: 0.6,
    damage: 1,
    ammoPerShot: 0.02,
    meds: 3,
    extraPrice: 50,
    repair: 0.15,
  },
  engineer: {
    label: '工程兵',
    icon: '🔧',
    desc: '修據點路障快三倍。',
    range: 4 * TILE,
    cooldown: 5,
    hit: 0.65,
    damage: 1,
    ammoPerShot: 0.02,
    meds: 1,
    extraPrice: 50,
    repair: 0.75,
  },
  warrior: {
    label: '近戰兵',
    icon: '⚔️',
    desc: '著住護甲埋身打：唔使彈藥、唔會嘈到引喪屍，畀咬少四成傷。頂住缺口、清大廈最啱。',
    range: 1.3 * TILE,
    cooldown: 8,
    hit: 0.8,
    damage: 2,
    ammoPerShot: 0,
    meds: 1,
    extraPrice: 50,
    repair: 0.2,
    melee: true,
    armor: 0.4,
  },
};

export type ZombieKind = 'walker' | 'runner' | 'brute' | 'bomber' | 'titan' | 'armored' | 'charger';

export interface ZombieStats {
  label: string;
  speed: number;
  hp: number;
  bite: { soldier: number; civilian: number };
  wallDamage: number; // per hit on a barricade
  reward: number;
  radius: number; // drawing + separation
}

export const ZOMBIES: Record<ZombieKind, ZombieStats> = {
  walker: { label: '行屍', speed: 1.0, hp: 1, bite: { soldier: 0.08, civilian: 0.22 }, wallDamage: 1.5, reward: 1, radius: 4.2 },
  runner: { label: '跑屍', speed: 1.9, hp: 1, bite: { soldier: 0.08, civilian: 0.22 }, wallDamage: 1.5, reward: 1, radius: 3.6 },
  brute: { label: '大隻佬', speed: 0.6, hp: 8, bite: { soldier: 0.2, civilian: 0.5 }, wallDamage: 8, reward: 15, radius: 7 },
  bomber: { label: '爆炸屍', speed: 0.9, hp: 1, bite: { soldier: 0, civilian: 0 }, wallDamage: 0, reward: 3, radius: 4.6 },
  // the second tier, from the third week on: a walker that takes a magazine to put down, and a brute that runs
  armored: { label: '裝甲屍', speed: 0.9, hp: 6, bite: { soldier: 0.12, civilian: 0.3 }, wallDamage: 3, reward: 4, radius: 4.8 },
  charger: { label: '衝鋒屍', speed: 1.7, hp: 5, bite: { soldier: 0.16, civilian: 0.4 }, wallDamage: 6, reward: 6, radius: 5.4 },
  // the siege giant: comes with a great assault, slow, shrugs off rifle fire for a long time and takes a wall piece down in a few blows
  titan: { label: '攻城巨屍', speed: 0.5, hp: 60, bite: { soldier: 0.3, civilian: 0.6 }, wallDamage: 45, reward: 60, radius: 10 },
};

/** Bomber blast. */
export const BLAST = { radius: 1.6 * TILE, soldier: 0.35, civilian: 0.6, zombie: 3, wall: 20 };

// ── out-of-game upgrades (bought with medals, kept between runs) ─────────
export const MAX_UPGRADE = 3;
export const UPGRADE_COST = [6, 12, 15]; // medals for level 1–3
/** A level's worth in the old five-level units the numbers below are written in (as for perks). */
const UP_STRENGTH = [0, 2, 4, 5];

export const UPGRADE_DESC: Record<SoldierClass, string> = {
  rifle: '步兵升級',
  sniper: '狙擊手升級',
  medic: '醫護兵升級',
  engineer: '工程兵升級',
  warrior: '近戰兵升級',
};
/** What each level gives, in real numbers; level 3 also brings a skill of its own (★). */
export const UPGRADE_LEVELS: Record<SoldierClass, [string, string, string]> = {
  rifle: ['命中 +6%、受傷少 8%', '命中 +12%、受傷少 16%', '命中 +15%、受傷少 20%　★ 掃射：打中嗰陣，隔籬 1 格內多一隻一齊中'],
  sniper: ['射程 +1 格、射快啲', '射程 +2 格、再快啲', '射程 +2.5 格　★ 爆頭：打中細隻嘅有一半機會即死'],
  medic: ['多帶 2 個醫療包、醫人多 +10%', '多 4 個、+20%', '多 5 個、+25%　★ 戰地救護：3 格內嘅兵慢慢回血'],
  engineer: ['修路障快 40%、命中 +6%', '快 80%、+12%', '快 100%、+15%　★ 重裝炮台：所有炮台血 +50%'],
  warrior: ['命中 +6%、畀咬少 10%', '+12%、少 20%', '+15%、少 25%　★ 橫掃：一下打埋身邊另外兩隻'],
};
/** Has this run the level-3 skill of a class? */
export const capstone = (ups: Upgrades | undefined, cls: SoldierClass) => (ups?.[cls] ?? 0) >= MAX_UPGRADE;

/**
 * Mid-game re-equipment (armoury research 'elite'): a soldier who has earned his first stripe is turned into the
 * heavy version of his class. What each one gains is in world.ts `statsOf`.
 */
export const ELITE: Record<SoldierClass, { label: string; icon: string; desc: string }> = {
  rifle: { label: '機槍手', icon: '🪖', desc: '射速 2.5 倍、每發慳四成彈藥、命中 −8%' },
  sniper: { label: '重狙手', icon: '🎯', desc: '傷害 +3、射程 +1 格' },
  medic: { label: '軍醫', icon: '⛑', desc: '醫人多 +25%、命中 +10%' },
  engineer: { label: '戰鬥工兵', icon: '🔧', desc: '維修快 50%、傷害 +1' },
  warrior: { label: '盾兵', icon: '⚔️', desc: '盾兵：畀咬再少 20%、傷害 +1、引怪範圍 4 格、守缺口只受三分一傷；或者雙手斧兵：傷害 +2、一下劈晒身邊所有、打大隻再 +2（撳個兵可以轉）' },
};
/** Metal to re-equip one soldier. */
export const ELITE_COST = 12;

export type Upgrades = Partial<Record<SoldierClass, number>>;

/** Class stats with this run's upgrades applied. */
export function upgradedStats(cls: SoldierClass, ups: Upgrades | undefined): ClassStats & { armor: number; healBonus: number } {
  const base = CLASSES[cls];
  const lv = UP_STRENGTH[Math.max(0, Math.min(MAX_UPGRADE, Math.floor(ups?.[cls] ?? 0)))];
  const s = { ...base, armor: base.armor ?? 0, healBonus: 0 };
  if (cls === 'rifle') {
    s.hit += 0.03 * lv;
    s.armor = 0.04 * lv;
  } else if (cls === 'sniper') {
    s.range += 0.5 * TILE * lv;
    s.cooldown = Math.max(10, s.cooldown - 1 * lv);
  } else if (cls === 'medic') {
    s.meds += lv;
    s.healBonus = 0.05 * lv;
  } else if (cls === 'engineer') {
    s.repair *= 1 + 0.2 * lv;
    s.hit += 0.03 * lv;
  } else if (cls === 'warrior') {
    s.hit += 0.03 * lv;
    s.armor += 0.05 * lv;
  }
  return s;
}
