// The war for Hong Kong (the Total War layer): a map of railway stations, each held by the dead, by one of
// the four other groups, or by the player. The player picks a district next to one he holds and
// fights for it — that fight is the game as it always was. Between fights the other groups move:
// they spread into empty districts, raiders strike at the player's, allies send supplies.
// Plain data + pure functions: it lives in the saved meta, outside any one run.
import type { Faction, FactionKind } from './events';
import type { Carry, ModId, BuffId, Buffs, Vet } from './world';

export type Owner = 'dead' | 'player' | FactionKind;

export interface District {
  name: string;
  lat: number;
  lon: number;
  x: number; // column on the war map's grid, 0–20
  y: number; // row, 0–26
  label: string; // which side of the dot its name goes: r l t b tl tr bl br
}

// The war map is Hong Kong's railway: 35 of its stations, joined the way the trains run. It is our
// own diagram on a grid, drawn the way transit diagrams are (level, upright and 45° track only):
// which stations a line serves, and in what order, are facts; where they sit on the grid is ours.
const ST: [string, number, number, number, number, string][] = [
  ['上水', 22.5012, 114.128, 12, 0, 'r'], ['大埔墟', 22.4445, 114.1705, 12, 3, 'r'], ['沙田', 22.3826, 114.1869, 12, 6, 'l'], ['大圍', 22.3728, 114.1786, 12, 8, 'l'],
  ['馬鞍山', 22.4249, 114.2318, 17, 5, 't'], ['元朗', 22.446, 114.0347, 3, 2, 't'], ['屯門', 22.3949, 113.9731, 1, 4, 'b'], ['荃灣', 22.3737, 114.1177, 2, 8, 't'],
  ['青衣', 22.3585, 114.1077, 2, 12, 'b'], ['東涌', 22.2892, 113.9414, 0, 14, 'b'], ['荔景', 22.3484, 114.1262, 4, 10, 'tr'], ['美孚', 22.3377, 114.138, 6, 12, 'r'],
  ['深水埗', 22.3307, 114.1623, 8, 14, 'tr'], ['南昌', 22.3268, 114.1537, 6, 15, 'l'], ['九龍塘', 22.337, 114.176, 12, 12, 'l'], ['黃大仙', 22.3417, 114.1939, 14, 12, 'b'],
  ['鑽石山', 22.34, 114.2015, 16, 12, 'tr'], ['啟德', 22.3305, 114.1994, 15, 15, 'r'], ['觀塘', 22.3122, 114.2263, 18, 15, 'r'], ['油塘', 22.2978, 114.237, 18, 18, 'l'],
  ['調景嶺', 22.3044, 114.2528, 20, 20, 'b'], ['將軍澳', 22.3074, 114.26, 20, 17, 't'], ['旺角', 22.3193, 114.1694, 9, 15, 'r'], ['油麻地', 22.313, 114.1706, 9, 17, 'l'],
  ['柯士甸', 22.3046, 114.1667, 6, 18, 'l'], ['紅磡', 22.3029, 114.1816, 12, 18, 'r'], ['尖沙咀', 22.2976, 114.1722, 9, 20, 'l'], ['堅尼地城', 22.2812, 114.1288, 3, 23, 'b'],
  ['中環', 22.282, 114.1578, 7, 23, 't'], ['金鐘', 22.2793, 114.1645, 10, 23, 'br'], ['灣仔', 22.2775, 114.1731, 12, 23, 't'], ['銅鑼灣', 22.2803, 114.185, 14, 23, 'b'],
  ['北角', 22.2913, 114.2005, 16, 23, 'tl'], ['柴灣', 22.2646, 114.2371, 19, 25, 'b'], ['黃竹坑', 22.248, 114.1681, 10, 26, 'l'],
];
export const DISTRICTS: District[] = ST.map(([name, lat, lon, x, y, label]) => ({ name, lat, lon, x, y, label }));

export interface Line {
  name: string;
  color: string;
  stops: string[]; // in order; a leading "|" = the track runs straight first, then turns 45° into this station
}
/** The lines, with the stations of ours they call at, in order. */
export const LINES: Line[] = [
  { name: '荃灣綫', color: '#e2231a', stops: ['荃灣', '荔景', '美孚', '深水埗', '旺角', '油麻地', '尖沙咀', '|金鐘', '中環'] },
  { name: '觀塘綫', color: '#00a040', stops: ['油麻地', '旺角', '九龍塘', '黃大仙', '鑽石山', '觀塘', '油塘', '調景嶺'] },
  { name: '港島綫', color: '#0075c2', stops: ['堅尼地城', '中環', '金鐘', '灣仔', '銅鑼灣', '北角', '柴灣'] },
  { name: '將軍澳綫', color: '#7d499d', stops: ['北角', '油塘', '調景嶺', '將軍澳'] },
  { name: '東鐵綫', color: '#5eb7e8', stops: ['上水', '大埔墟', '沙田', '大圍', '九龍塘', '紅磡', '|金鐘'] },
  { name: '屯馬綫', color: '#9c2e00', stops: ['屯門', '元朗', '美孚', '南昌', '柯士甸', '紅磡', '啟德', '鑽石山', '大圍', '馬鞍山'] },
  { name: '東涌綫', color: '#f3982d', stops: ['東涌', '青衣', '荔景', '|南昌', '柯士甸', '|中環'] },
  { name: '南港島綫', color: '#b5bd00', stops: ['金鐘', '黃竹坑'] },
];
const bare = (n: string) => n.replace('|', '');
const idx = (n: string) => DISTRICTS.findIndex((d) => d.name === bare(n));
/** Track between neighbouring stations: [a, b, line, straight first?]. */
export const LINKS: [number, number, number, boolean][] = LINES.flatMap((l, li) => l.stops.slice(1).map((s, k) => [idx(l.stops[k]), idx(s), li, s.startsWith('|')] as [number, number, number, boolean]));
export const neighbours = (i: number) => [...new Set(LINKS.filter(([a, b]) => a === i || b === i).map(([a, b]) => (a === i ? b : a)))];
/** How many of a line's stations the player holds, and whether that is all of them (the trains run). */
export const lineHeld = (c: Campaign, l: Line) => l.stops.filter((s) => c.owner[idx(s)] === 'player').length;
export const linesRunning = (c: Campaign) => LINES.filter((l) => lineHeld(c, l) === l.stops.length);

export interface Campaign {
  owner: Owner[]; // per district
  factions: Faction[];
  turn: number; // fights fought
  news: string[]; // what happened lately (newest first)
  carry?: Carry; // veterans and stores from the last district taken
  gift?: number; // wood sent by allies for the next fight
  fighting?: number; // district the current run is for
  won?: boolean; // all of Hong Kong is the player's
  mods?: ModId[][]; // per station: what is different about fighting there
  supplies?: number; // the war chest: stations held pay into it every turn
  fallen?: Vet[]; // veterans lost lately: can be brought back for medals
  fort?: number[]; // per station: how well it is dug in (0–3), against being retaken
  threat?: Threat; // an attack on one of his stations, not answered yet
}

/** What each kind of station gives for as long as it is held (all of them add up). */
export const BUFFS: Record<BuffId, { label: string; desc: string }> = {
  wood: { label: '🪵 貨倉', desc: '每一仗開局 +20 木' },
  metal: { label: '🔩 工廠', desc: '每一仗開局 +8 金屬' },
  ammo: { label: '🔫 軍火庫', desc: '每一仗開局 +6 彈藥' },
  med: { label: '🏥 醫院', desc: '每一仗開局 +4 藥' },
  money: { label: '💰 商業區', desc: '每一仗開局 +$100' },
  people: { label: '🏘 屋邨', desc: '每一仗開局多 2 個平民' },
  research: { label: '🎓 大學', desc: '研究快 15%' },
  farm: { label: '🌾 農地', desc: '種菜快 10%' },
  drops: { label: '✈️ 機場', desc: '空投平 10%' },
  walls: { label: '🧱 石礦', desc: '路障血 +10%' },
  supply: { label: '🚉 轉車站', desc: '每回合補給 +1' },
};
/** Every station's speciality (after what the place is known for). */
const STATION_BUFF: Record<string, BuffId> = {
  上水: 'farm', 大埔墟: 'farm', 元朗: 'farm', 沙田: 'med', 大圍: 'people', 馬鞍山: 'people', 屯門: 'people', 荃灣: 'wood',
  青衣: 'supply', 東涌: 'drops', 荔景: 'wood', 美孚: 'supply', 深水埗: 'people', 南昌: 'supply', 九龍塘: 'research', 黃大仙: 'people',
  鑽石山: 'walls', 啟德: 'metal', 觀塘: 'metal', 油塘: 'supply', 調景嶺: 'supply', 將軍澳: 'people', 旺角: 'ammo', 油麻地: 'med',
  柯士甸: 'supply', 紅磡: 'supply', 尖沙咀: 'money', 堅尼地城: 'research', 中環: 'money', 金鐘: 'ammo', 灣仔: 'ammo', 銅鑼灣: 'money',
  北角: 'supply', 柴灣: 'med', 黃竹坑: 'metal',
};
export const buffOf = (i: number): BuffId => STATION_BUFF[DISTRICTS[i].name] ?? 'wood';
/** What the stations held add up to right now. */
export function buffsNow(c: Campaign): Buffs {
  const b: Buffs = {};
  c.owner.forEach((o, i) => {
    if (o === 'player') b[buffOf(i)] = (b[buffOf(i)] ?? 0) + 1;
  });
  return b;
}

/** An attack on one of the player's stations, waiting for his answer: fight for it, or leave it to the garrison. */
export interface Threat {
  station: number;
  by: FactionKind;
}
export const DEFEND_DAYS = 6;
/** Chance the garrison holds without him. */
export const holdChance = (c: Campaign, t: number) => 1 - Math.max(0.05, 0.4 - 0.12 * neighbours(t).filter((j) => c.owner[j] === 'player').length - 0.1 * (c.fort?.[t] ?? 0));

/** Leave it to the garrison: the dice decide. */
export function autoDefend(c: Campaign) {
  const th = c.threat;
  if (!th) return;
  c.threat = undefined;
  const f = factionOf(c, th.by)!;
  if (Math.random() < holdChance(c, th.station)) say(c, `🛡 駐軍守住咗${DISTRICTS[th.station].name}，${f.name}退咗`);
  else {
    c.owner[th.station] = th.by;
    if (c.fort) c.fort[th.station] = 0;
    say(c, `💥 ${f.name}攻陷咗你嘅${DISTRICTS[th.station].name}！`);
  }
}

/** He fought for it himself: the station is kept, or lost with everyone in it. */
export function afterDefence(c: Campaign, won: boolean, factions: Faction[] | undefined, carry: Carry | undefined, pendingVets?: Carry['vets']) {
  const th = c.threat;
  c.fighting = undefined;
  if (!th) return;
  c.threat = undefined;
  for (const f of factions ?? []) {
    const mine = factionOf(c, f.kind);
    if (mine) mine.rel = f.rel;
  }
  const f = factionOf(c, th.by)!;
  const before = pendingVets ?? [];
  if (won) {
    c.carry = carry;
    const now = new Set((carry?.vets ?? []).map((v) => v.name));
    const lost = before.filter((v) => !now.has(v.name));
    bury(c, lost);
    say(c, `🛡 你親自守住咗${DISTRICTS[th.station].name}！${f.name}元氣大傷`);
    if (lost.length) say(c, `🕯 老兵陣亡：${lost.map((v) => v.name).join('、')}`);
    c.supplies = (c.supplies ?? 0) + 3; // what the attackers left behind
  } else {
    c.carry = undefined;
    bury(c, before);
    c.owner[th.station] = th.by;
    if (c.fort) c.fort[th.station] = 0;
    say(c, `💥 ${DISTRICTS[th.station].name}失守${before.length ? `，${before.length} 個老兵全部陣亡` : ''}`);
  }
}

/** Days a fight for a station lasts: hold out that long and it is taken. */
export const HOLD_DAYS = 10;
export const FORT_MAX = 3;
/** Supplies to dig a station in one level deeper. */
export const fortCost = (c: Campaign, i: number) => 4 * ((c.fort?.[i] ?? 0) + 1);
/** One pack of supplies taken along to a fight. */
export const PACK = { supplies: 5, wood: 60, brick: 15, metal: 10 };

const MOD_IDS: ModId[] = ['fog', 'brutes', 'swarm', 'dear', 'hungry', 'runners', 'bombers'];
function rollMods(): ModId[] {
  const r = Math.random();
  const n = r < 0.4 ? 0 : r < 0.85 ? 1 : 2;
  const pool = [...MOD_IDS];
  const out: ModId[] = [];
  for (let k = 0; k < n; k++) out.push(pool.splice(rnd(pool.length), 1)[0]);
  return out;
}

/** Medal prices in the war: dig in without supplies, draw a station's conditions again, bring a fallen veteran back. */
export const MEDAL_FORT = 150;
export const MEDAL_REROLL = 100;
export const MEDAL_REVIVE = 200;
/** Draw a station's special conditions again (only one not yet taken). */
export function rerollMods(c: Campaign, i: number) {
  c.mods ??= [];
  const before = (c.mods[i] ?? []).join();
  for (let k = 0; k < 6; k++) {
    c.mods[i] = rollMods();
    if (c.mods[i].join() !== before) break;
  }
}
/** Bring the fallen veterans back (they rejoin the column for the next fight). */
export function reviveVets(c: Campaign, n: number): number {
  const back = (c.fallen ?? []).splice(0, n);
  if (!back.length) return 0;
  c.carry ??= { classes: [], wood: 0, metal: 0, brick: 0 };
  c.carry.vets = [...(c.carry.vets ?? []), ...back];
  c.carry.classes = [...c.carry.classes, ...back.map((v) => v.cls)];
  say(c, `🎖 老兵歸隊：${back.map((v) => v.name).join('、')}`);
  return back.length;
}
/** Remember who fell (the last six), so they can be brought back for medals. */
function bury(c: Campaign, lost: Vet[]) {
  if (lost.length) c.fallen = [...lost, ...(c.fallen ?? [])].slice(0, 6);
}

/** Dig a station of the player's in deeper. */
export function fortify(c: Campaign, i: number, withMedals = false): string | null {
  if (c.owner[i] !== 'player') return '呢個站唔係你嘅';
  c.fort ??= [];
  if ((c.fort[i] ?? 0) >= FORT_MAX) return '已經加固到頂';
  const cost = fortCost(c, i);
  if (!withMedals && (c.supplies ?? 0) < cost) return `補給唔夠（要 ${cost}）`;
  if (!withMedals) c.supplies = (c.supplies ?? 0) - cost;
  c.fort[i] = (c.fort[i] ?? 0) + 1;
  return null;
}

const NAMES: Record<FactionKind, string[]> = {
  traders: ['九龍商隊', '維港船隊', '廟街行商'],
  survivors: ['獅子山營', '城門水塘營', '大帽山村'],
  raiders: ['黑旗幫', '鐵鏈黨', '夜鴉'],
  army: ['機場守軍', '昂船洲守軍', '石崗守軍'],
};
const rnd = (n: number) => Math.floor(Math.random() * n);
const pickOne = <T,>(a: T[]) => a[rnd(a.length)];

/** A new war: the four groups each start with a district or two; everything else belongs to the dead. */
export function newCampaign(): Campaign {
  const owner: Owner[] = DISTRICTS.map(() => 'dead');
  const free = () => owner.map((o, i) => (o === 'dead' ? i : -1)).filter((i) => i >= 0);
  const seed = (k: FactionKind, n: number) => {
    const home = pickOne(free());
    owner[home] = k;
    for (let j = 1; j < n; j++) {
      const next = neighbours(home).filter((i) => owner[i] === 'dead');
      if (next.length) owner[pickOne(next)] = k;
    }
  };
  seed('raiders', 4);
  seed('survivors', 3);
  seed('traders', 3);
  seed('army', 2);
  return {
    owner,
    factions: [
      { kind: 'traders', name: pickOne(NAMES.traders), rel: rnd(31), met: true },
      { kind: 'survivors', name: pickOne(NAMES.survivors), rel: rnd(41) - 10, met: true },
      { kind: 'raiders', name: pickOne(NAMES.raiders), rel: -45 + rnd(36), met: true },
      { kind: 'army', name: pickOne(NAMES.army), rel: rnd(31) - 5, met: true },
    ],
    turn: 0,
    mods: DISTRICTS.map(() => rollMods()),
    supplies: 0,
    fort: [],
    news: ['香港淪陷。揀一個喪屍佔咗嘅站落腳，沿住鐵路一站一站收復。'],
  };
}

export const held = (c: Campaign) => c.owner.filter((o) => o === 'player').length;
export const factionOf = (c: Campaign, k: Owner) => c.factions.find((f) => f.kind === k);

/**
 * Can the player fight for this district now? The first landing can be anywhere the dead hold;
 * after that it must touch a district of his own — or one of a friendly group, who let him through.
 */
export function canAttack(c: Campaign, i: number): string | null {
  const o = c.owner[i];
  if (o === 'player') return '呢個站已經係你嘅';
  if (!held(c)) return o === 'dead' ? null : '第一仗要揀喪屍佔嘅站';
  const near = neighbours(i).some((j) => c.owner[j] === 'player' || (c.owner[j] !== 'dead' && (factionOf(c, c.owner[j])?.rel ?? -99) >= 15));
  return near ? null : '要同你嘅站相連（或者同友善勢力嘅站相連，佢哋肯借路）';
}

/** How much worse the dead are here: every district held draws more of them. */
export const districtLevel = (c: Campaign) => Math.round(held(c) * 0.4); // +15% for every 2–3 stations held

function say(c: Campaign, line: string) {
  c.news.unshift(line);
  c.news.length = Math.min(c.news.length, 8);
}

/** The fight for district `i` is over. Returns what to tell the player. */
export function afterBattle(c: Campaign, i: number, won: boolean, factions: Faction[] | undefined, carry: Carry | undefined, pendingVets?: Carry['vets']) {
  c.turn++;
  c.fighting = undefined;
  // how the groups feel now is whatever the radio left it at
  for (const f of factions ?? []) {
    const mine = factionOf(c, f.kind);
    if (mine) mine.rel = f.rel;
  }
  const was = c.owner[i];
  const before = c.carry?.vets ?? pendingVets ?? [];
  if (won) {
    c.owner[i] = 'player';
    c.carry = carry;
    const now = new Set((carry?.vets ?? []).map((v) => v.name));
    const lost = before.filter((v) => !now.has(v.name));
    bury(c, lost);
    if (lost.length) say(c, `🕯 老兵陣亡：${lost.map((v) => v.name).join('、')}`);
    const f = factionOf(c, was);
    if (f) {
      f.rel = Math.max(-100, f.rel - 40); // taking their ground is an act of war
      say(c, `⚔️ 你由${f.name}手上搶咗${DISTRICTS[i].name}，佢哋同你反面`);
    } else say(c, `🏙 收復咗${DISTRICTS[i].name}`);
  } else {
    c.carry = undefined;
    bury(c, before);
    say(c, `☠️ ${DISTRICTS[i].name}一戰失敗${before.length ? `，${before.length} 個老兵全部陣亡` : ''}`);
  }
  if (c.owner.every((o) => o === 'player')) {
    c.won = true;
    say(c, '🎉 成個香港光復！');
    return;
  }
  worldTurn(c);
}

/** The other groups take their turn. */
function worldTurn(c: Campaign) {
  // the stations held pay into the war chest; a line held end to end pays double for its trains
  const income = held(c) + 2 * linesRunning(c).length + (buffsNow(c).supply ?? 0);
  if (income) c.supplies = (c.supplies ?? 0) + income;
  for (const f of c.factions) {
    const mine = c.owner.map((o, i) => (o === f.kind ? i : -1)).filter((i) => i >= 0);
    if (!mine.length) continue;
    // spread into a neighbouring district of the dead
    if (Math.random() < 0.2) {
      const open = [...new Set(mine.flatMap(neighbours))].filter((i) => c.owner[i] === 'dead');
      if (open.length) {
        const t = pickOne(open);
        c.owner[t] = f.kind;
        say(c, `📻 ${f.name}佔咗${DISTRICTS[t].name}`);
      }
    }
    // an enemy moves on one of the player's stations next to theirs (never his last one): it waits
    // for his answer — go and fight for it, or leave it to the garrison
    if (f.rel <= -15 && held(c) > 1 && !c.threat) {
      const targets = [...new Set(mine.flatMap(neighbours))].filter((i) => c.owner[i] === 'player');
      if (targets.length && Math.random() < (f.kind === 'raiders' ? 0.3 : 0.15)) {
        const t = pickOne(targets);
        c.threat = { station: t, by: f.kind };
        say(c, `🚨 ${f.name}攻緊你嘅${DISTRICTS[t].name}！`);
      }
    }
    // an ally sends wood for the next fight
    if (f.rel >= 50 && Math.random() < 0.4) {
      c.gift = (c.gift ?? 0) + 20;
      say(c, `🎁 ${f.name}送咗 20 份木嚟，下一仗用得著`);
    }
  }
}

/**
 * What the player starts the next fight with, on top of the usual: the veterans, the stores brought
 * from the last station, allies' gifts, packs of supplies from the war chest — and for every line he
 * holds end to end, the trains bring 15 wood and a rifleman.
 */
export function startingCarry(c: Campaign, packs = 0): Carry {
  const base = c.carry ?? { classes: [], wood: 0, metal: 0, brick: 0 };
  const lines = linesRunning(c).length;
  return {
    ...base,
    classes: [...base.classes, ...Array(Math.min(3, lines)).fill('rifle')],
    wood: base.wood + (c.gift ?? 0) + 15 * lines + packs * PACK.wood,
    brick: base.brick + packs * PACK.brick,
    metal: base.metal + packs * PACK.metal,
  };
}
