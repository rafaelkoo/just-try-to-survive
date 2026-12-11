// Base perks: out-of-game upgrades bought with medals, beside the class upgrades.
// Each is small and has 3 levels, so a long string of runs slowly makes the next one
// easier (Rafael's call: more to unlock = plays longer). Fixed for the run at its start.

export type PerkId = 'materials' | 'walls' | 'produce' | 'civilians' | 'recruit' | 'lookout' | 'airdrop' | 'defence' | 'autofeed' | 'resupply' | 'repair' | 'store' | 'salvage' | 'turret' | 'tent' | 'nest' | 'armory' | 'expand' | 'lab' | 'expedition' | 'indoor' | 'doors' | 'beds' | 'ration' | 'melee';
export type Perks = Partial<Record<PerkId, number>>;

export const MAX_PERK = 5;
/** Medals for the next level (same ladder as class upgrades). */
export const PERK_COST = [2, 4, 6, 9, 12];

export type PerkCat = 'defence' | 'base' | 'science';
export const PERK_CAT: Record<PerkId, PerkCat> = {
  walls: 'defence', lookout: 'defence', defence: 'defence', turret: 'defence', autofeed: 'defence', resupply: 'defence', repair: 'defence', nest: 'defence', doors: 'defence', armory: 'defence', melee: 'defence',
  materials: 'base', produce: 'base', civilians: 'base', recruit: 'base', expand: 'base', beds: 'base', ration: 'base', airdrop: 'base', store: 'base', salvage: 'base',
  tent: 'science', lab: 'science', expedition: 'science', indoor: 'science',
};

export const PERKS: { id: PerkId; label: string; desc: string }[] = [
  { id: 'materials', label: '🪵 起始建材', desc: '新據點每級多 8 份木同 2 份磚，早啲封好街口' },
  { id: 'walls', label: '🧱 堅固路障', desc: '路障每級血 +20%' },
  { id: 'produce', label: '🌾 勤力平民', desc: '平民種菜、整子彈、整藥、做建材每級快 15%' },
  { id: 'civilians', label: '📻 多啲倖存者', desc: '開局每級多 3 個平民' },
  { id: 'recruit', label: '🙋 快啲收人', desc: '主據點收留平民每級快 40 分鐘' },
  { id: 'lookout', label: '🗼 哨塔射程', desc: '塔上面嘅兵每級射程再 +1 格、受傷再少 10%' },
  {
    id: 'defence',
    label: '📣 防守通報',
    desc: '路障被打就叫兵去守，每級派多啲；防守嘅兵每級受傷少 12%',
  },
  { id: 'turret', label: '🔫 炮台改良', desc: '炮台每級：血 +20%、命中 +5%、射得快啲（冷卻 −1）' },
  { id: 'tent', label: '⛺ 帳篷改良', desc: '醫療帳篷每級：回血快 25%、血 +20%' },
  { id: 'nest', label: '🎯 狙擊點改良', desc: '天台狙擊點每級：射程 +1 格、命中 +5%' },
  { id: 'armory', label: '🛡 軍械訓練', desc: '軍械庫研究每級平 12%；步兵每級命中 +3%' },
  { id: 'autofeed', label: '🔗 炮台自動供彈', desc: '據點範圍內嘅炮台本身識自己上彈（慢）；呢個強化令上彈更快，牆外面嘅炮台都唔使等平民送' },
  { id: 'resupply', label: '🎒 士兵自動補給', desc: '士兵喺據點入面本身就會自己由存貨補滿彈藥同糧食。每級：補得更密（120 → 90 / 60 / 40 / 20 / 10 tick 一次）；2 級起每份存貨補多 10%；3 級起牆外 3 / 6 / 9 格內都補到' },
  { id: 'repair', label: '🧱 緊急搶修', desc: '路障一冧，每級多啲平民即刻去補；修路障每級快 10%、每份木修多 25%' },
  { id: 'store', label: '📦 大倉庫', desc: '每級：每座大廈嘅糧食同彈藥儲備目標 +3' },
  { id: 'salvage', label: '♻️ 物資回收', desc: '木多過 150 就自動處理：金屬 / 磚唔夠就換（4 木換 1），夠就賣錢（每份 $1）；每級每個鐘處理多 5 份' },
  { id: 'expand', label: '🏘 擴張規劃', desc: '每級：擴建平 12%、起路障快 30%、平民做建材快 20%' },
  { id: 'beds', label: '🛏 雙層床', desc: '每級：每層多 1 張床（少啲人瞓走廊）' },
  { id: 'ration', label: '🥫 慳糧', desc: '每級：平民食少 8% 糧' },
  { id: 'melee', label: '🔪 近身格鬥', desc: '每級：近戰兵命中 +4%；其他兵近身命中 +6%，3 級起一下打 2 滴血' },
  { id: 'doors', label: '🚪 加固大門', desc: '每級：喪屍衝入大廈嘅機會少 15%' },
  { id: 'indoor', label: '🏢 室內戰術', desc: '每級：兵入大廈清怪，畀咬嘅機會少 15%、命中 +4%' },
  { id: 'lab', label: '🔬 研究經費', desc: '每級：研究快 20%' },
  { id: 'expedition', label: '🚙 遠征老手', desc: '每級：遠征遇伏機會少 3%、搵到嘅料多 20%' },
  { id: 'airdrop', label: '✈️ 平啲空投', desc: '每級：空投兵平 $30、物資箱平 $10' },
];

export const perk = (p: Perks | undefined, id: PerkId) => Math.min(MAX_PERK, p?.[id] ?? 0);

/** Turret self-reload time from the base stock, by autofeed level (0 = can't). */
export const AUTOFEED_TICKS = [0, 90, 60, 40, 20, 10];
/** Soldier self-resupply inside the base: ticks between top-ups, by resupply level (0 = can't). */
export const RESUPPLY_TICKS = [120, 90, 60, 40, 20, 10]; // (level 0 too: every soldier helps himself inside the base)
