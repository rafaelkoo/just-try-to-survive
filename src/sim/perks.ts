// Base perks: out-of-game upgrades bought with medals, beside the class upgrades.
// Each is small and has 3 levels, so a long string of runs slowly makes the next one
// easier (Rafael's call: more to unlock = plays longer). Fixed for the run at its start.

export type PerkId = 'materials' | 'walls' | 'produce' | 'civilians' | 'recruit' | 'lookout' | 'airdrop' | 'defence' | 'autofeed' | 'resupply' | 'repair' | 'store' | 'salvage' | 'turret' | 'tent' | 'nest' | 'armory' | 'expand' | 'lab' | 'expedition' | 'indoor' | 'doors' | 'beds' | 'ration' | 'melee';
export type Perks = Partial<Record<PerkId, number>>;

/** Three levels, each a step you can feel (was five small ones). */
export const MAX_PERK = 3;
/** Medals for the next level (same ladder as class upgrades; the same 33 in all as the five-level ladder was). */
export const PERK_COST = [6, 12, 15];
/**
 * What a level is worth, in the units every per-level number in the code is written in (the old five-level
 * ladder): level 1 = old level 2, level 2 = old level 4, level 3 = old level 5.
 */
export const STRENGTH = [0, 2, 4, 5];
/** A level on the old five-step ladder as a level on this one (saved medal shops are converted once). */
export const FROM_FIVE = [0, 1, 1, 2, 2, 3];

export type PerkCat = 'defence' | 'base' | 'science';
export const PERK_CAT: Record<PerkId, PerkCat> = {
  walls: 'defence', lookout: 'defence', defence: 'defence', turret: 'defence', autofeed: 'defence', resupply: 'defence', repair: 'defence', nest: 'defence', doors: 'defence', armory: 'defence', melee: 'defence',
  materials: 'base', produce: 'base', civilians: 'base', recruit: 'base', expand: 'base', beds: 'base', ration: 'base', airdrop: 'base', store: 'base', salvage: 'base',
  tent: 'science', lab: 'science', expedition: 'science', indoor: 'science',
};

export const PERKS: { id: PerkId; label: string; desc: string }[] = [
  { id: 'materials', label: '🪵 起始建材', desc: '新據點開局多啲木同磚，早啲封好街口' },
  { id: 'walls', label: '🧱 堅固路障', desc: '路障更加耐打' },
  { id: 'produce', label: '🌾 勤力平民', desc: '平民種菜、整子彈、整藥、做建材都快啲' },
  { id: 'civilians', label: '📻 多啲倖存者', desc: '開局多啲平民' },
  { id: 'recruit', label: '🙋 快啲收人', desc: '主據點收留平民快啲' },
  { id: 'lookout', label: '🗼 哨塔射程', desc: '塔上面嘅兵射得更遠、更難畀咬親' },
  {
    id: 'defence',
    label: '📣 防守通報',
    desc: '路障被打就叫兵去守（唔使靠哨塔見到）',
  },
  { id: 'turret', label: '🔫 炮台改良', desc: '炮台更硬、更準、射得更快' },
  { id: 'tent', label: '⛺ 帳篷改良', desc: '醫療帳篷回血更快、更硬' },
  { id: 'nest', label: '🎯 狙擊點改良', desc: '天台狙擊點射得更遠更準' },
  { id: 'armory', label: '🛡 軍械訓練', desc: '軍械庫研究平啲，步兵準啲' },
  { id: 'autofeed', label: '🔗 炮台自動供彈', desc: '據點範圍內嘅炮台本身識自己上彈（慢）；呢個強化令上彈更快，牆外面嘅炮台都唔使等平民送' },
  { id: 'resupply', label: '🎒 士兵自動補給', desc: '士兵喺據點入面本身就會自己由存貨補滿彈藥同糧食；呢個強化令佢補得更密、每份補得更多、牆外面都補到' },
  { id: 'repair', label: '🧱 緊急搶修', desc: '路障一冧就多啲人去補，修得快又慳木' },
  { id: 'store', label: '📦 大倉庫', desc: '糧食同彈藥儲多啲先停手' },
  { id: 'salvage', label: '♻️ 物資回收', desc: '木多過 150 就自動處理：金屬 / 磚唔夠就換（4 木換 1），夠就賣錢（每份 $1）' },
  { id: 'expand', label: '🏘 擴張規劃', desc: '擴建平啲，新路障線起得快啲' },
  { id: 'beds', label: '🛏 雙層床', desc: '每層多啲床位（少啲人瞓走廊）' },
  { id: 'ration', label: '🥫 慳糧', desc: '平民食少啲糧' },
  { id: 'melee', label: '🔪 近身格鬥', desc: '近身打得更準更重' },
  { id: 'doors', label: '🚪 加固大門', desc: '喪屍冇咁易衝入大廈' },
  { id: 'indoor', label: '🏢 室內戰術', desc: '兵入大廈清怪更安全、更準' },
  { id: 'lab', label: '🔬 研究經費', desc: '研究快啲' },
  { id: 'expedition', label: '🚙 遠征老手', desc: '遠征安全啲、帶返嚟嘅料多啲' },
  { id: 'airdrop', label: '✈️ 平啲空投', desc: '空投平啲' },
];

/** The strength of a perk for this run (0, 2, 4, 5: see STRENGTH). */
export const perk = (p: Perks | undefined, id: PerkId) => STRENGTH[Math.max(0, Math.min(MAX_PERK, Math.floor(p?.[id] ?? 0)))];

/** Turret self-reload time from the base stock, by autofeed level (0 = can't). */
export const AUTOFEED_TICKS = [0, 90, 60, 40, 20, 10] /* indexed by strength */;
/** Soldier self-resupply inside the base: ticks between top-ups, by resupply level (0 = can't). */
export const RESUPPLY_TICKS = [120, 90, 60, 40, 20, 10]; // (level 0 too: every soldier helps himself inside the base)

/** What each level gives, in real numbers, for the shop: [level 1, level 2, level 3]. */
export const PERK_LEVELS: Record<PerkId, [string, string, string]> = {
  materials: ['新據點 +16 木 +4 磚', '+32 木 +8 磚', '+40 木 +10 磚'],
  walls: ['路障血 +40%', '+80%', '+100%（兩倍）'],
  produce: ['平民生產快 30%', '快 60%', '快 75%'],
  civilians: ['開局多 6 個平民', '多 12 個', '多 15 個'],
  recruit: ['收留一個平民 4 個鐘 → 2 個鐘 40 分', '→ 1 個鐘 20 分', '→ 40 分鐘'],
  lookout: ['塔上射程 +2 格、受傷少 20%', '+4 格、少 40%', '+5 格、少 50%'],
  defence: ['路障被打：報埋數量，每 4 隻派 1 個兵；防守嘅兵受傷少 24%', '每 3 隻派 1 個、放低手上嘢即刻去；受傷少 48%', '受傷少 60%'],
  turret: ['炮台血 +40%、命中 +10%、射快啲', '血 +80%、命中 +20%', '血 +100%、命中 +25%'],
  tent: ['帳篷回血快 50%、血 +40%', '快 100%、血 +80%', '快 125%、血 +100%'],
  nest: ['狙擊點射程 +2 格、命中 +10%', '+4 格、+20%', '+5 格、+25%'],
  armory: ['軍械庫研究平 24%、步兵命中 +6%', '平 48%、+12%', '平 60%、+15%'],
  autofeed: ['炮台 60 tick 上一次彈（本身 120），牆外面嘅都得', '20 tick', '10 tick'],
  resupply: ['士兵 60 tick 補一次（本身 120），每份補多 10%', '20 tick、補多 30%、牆外 6 格都補到', '10 tick、補多 40%、牆外 9 格'],
  repair: ['修路障快 20%、每份木修多 50%，路障一冧多啲人去補', '快 40%、修多 100%', '快 50%、修多 125%'],
  store: ['每座大廈糧同彈藥儲備 +6', '+12', '+15'],
  salvage: ['多餘嘅木每個鐘處理 10 份（換金屬 / 磚，夠就賣錢）', '20 份', '25 份'],
  expand: ['擴建平 24%、起路障快 60%、做建材快 40%', '平 48%、快 120%、快 80%', '平 60%、快 150%、快 100%'],
  beds: ['每層多 2 張床', '多 4 張', '多 5 張'],
  ration: ['平民食少 16% 糧', '少 32%', '少 40%'],
  melee: ['近戰兵命中 +8%；其他兵近身命中 +12%', '+16% / +24%，近身一下 2 滴血', '+20% / +30%'],
  doors: ['喪屍衝入大廈機會少 30%', '少 60%', '少 75%'],
  indoor: ['入大廈清怪：畀咬少 30%、命中 +8%', '少 60%、+16%', '少 75%、+20%'],
  lab: ['研究快 40%', '快 80%', '快 100%（兩倍）'],
  expedition: ['遠征遇伏少 6%、搵到嘅料多 40%', '少 12%、多 80%', '少 15%、多 100%'],
  airdrop: ['空投兵平 $60、物資箱平 $20', '平 $120 / $40', '平 $150 / $50'],
};
