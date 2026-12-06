// Base perks: out-of-game upgrades bought with medals, beside the class upgrades.
// Each is small and has 3 levels, so a long string of runs slowly makes the next one
// easier (Rafael's call: more to unlock = plays longer). Fixed for the run at its start.

export type PerkId = 'materials' | 'walls' | 'produce' | 'civilians' | 'recruit' | 'lookout' | 'airdrop' | 'defence' | 'autofeed' | 'turret' | 'tent' | 'nest' | 'armory' | 'expand';
export type Perks = Partial<Record<PerkId, number>>;

export const MAX_PERK = 3;
/** Medals for the next level (same ladder as class upgrades). */
export const PERK_COST = [2, 4, 6];

export const PERKS: { id: PerkId; label: string; desc: string }[] = [
  { id: 'materials', label: '🪵 起始建材', desc: '新據點每級多 8 份木同 2 份磚，早啲封好街口' },
  { id: 'walls', label: '🧱 堅固路障', desc: '路障每級血 +20%' },
  { id: 'produce', label: '🌾 勤力平民', desc: '平民種菜、整子彈、整藥、做建材每級快 15%' },
  { id: 'civilians', label: '📻 多啲倖存者', desc: '開局每級多 3 個平民' },
  { id: 'recruit', label: '🙋 快啲收人', desc: '主據點收留平民每級快 1 個鐘' },
  { id: 'lookout', label: '🗼 哨塔射程', desc: '塔上面嘅兵每級射程再 +1 格、受傷再少 10%' },
  {
    id: 'defence',
    label: '📣 防守通報',
    desc: '路障被打就通知士兵（唔使哨塔）。1 級：叫最近 1 個去；2 級：報埋有幾多隻，每 4 隻派 1 個；3 級：每 3 隻派 1 個。去防守嘅兵每級受傷少 12%',
  },
  { id: 'turret', label: '🔫 炮台改良', desc: '炮台每級：血 +20%、命中 +5%、射得快啲（冷卻 −1）' },
  { id: 'tent', label: '⛺ 帳篷改良', desc: '醫療帳篷每級：回血快 25%、血 +20%' },
  { id: 'nest', label: '🎯 狙擊點改良', desc: '天台狙擊點每級：射程 +1 格、命中 +5%' },
  { id: 'armory', label: '🛡 軍械訓練', desc: '軍械庫研究每級平 20%；步兵每級命中 +3%' },
  { id: 'autofeed', label: '🔗 炮台自動供彈', desc: '炮台冇彈就自己由據點存貨上彈（唔使等平民送）。1 級上一次彈要 90 tick、2 級 45、3 級 10' },
  { id: 'expand', label: '🏘 擴張規劃', desc: '每級：擴建平 20%、起路障快 30%、平民做建材快 20%' },
  { id: 'airdrop', label: '✈️ 平啲空投', desc: '每級：空投兵平 $40、物資箱平 $15' },
];

export const perk = (p: Perks | undefined, id: PerkId) => Math.min(MAX_PERK, p?.[id] ?? 0);

/** Turret self-reload time from the base stock, by autofeed level (0 = can't). */
export const AUTOFEED_TICKS = [0, 90, 45, 10];
