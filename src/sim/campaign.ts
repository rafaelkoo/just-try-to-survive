// The war for Hong Kong (the Total War layer): a map of districts, each held by the dead, by one of
// the four other groups, or by the player. The player picks a district next to one he holds and
// fights for it — that fight is the game as it always was. Between fights the other groups move:
// they spread into empty districts, raiders strike at the player's, allies send supplies.
// Plain data + pure functions: it lives in the saved meta, outside any one run.
import type { Faction, FactionKind } from './events';
import type { Carry } from './world';

export type Owner = 'dead' | 'player' | FactionKind;

export interface District {
  name: string;
  q: string; // what to ask the map search for
  lat: number;
  lon: number;
  x: number; // place on the schematic map, 0–100
  y: number;
}

/** Hong Kong, as 23 districts on a schematic map (north at the top). */
export const DISTRICTS: District[] = [
  { name: '上水', q: 'Sheung Shui, Hong Kong', lat: 22.502, lon: 114.128, x: 55, y: 3 },
  { name: '元朗', q: 'Yuen Long, Hong Kong', lat: 22.445, lon: 114.022, x: 22, y: 12 },
  { name: '大埔', q: 'Tai Po, Hong Kong', lat: 22.45, lon: 114.168, x: 66, y: 14 },
  { name: '屯門', q: 'Tuen Mun, Hong Kong', lat: 22.391, lon: 113.977, x: 9, y: 25 },
  { name: '荃灣', q: 'Tsuen Wan, Hong Kong', lat: 22.371, lon: 114.114, x: 27, y: 31 },
  { name: '沙田', q: 'Sha Tin, Hong Kong', lat: 22.3817, lon: 114.1877, x: 64, y: 29 },
  { name: '葵涌', q: 'Kwai Chung, Hong Kong', lat: 22.357, lon: 114.128, x: 34, y: 42 },
  { name: '東涌', q: 'Tung Chung, Hong Kong', lat: 22.289, lon: 113.941, x: 9, y: 58 },
  { name: '深水埗', q: 'Sham Shui Po, Hong Kong', lat: 22.3303, lon: 114.1622, x: 44, y: 51 },
  { name: '黃大仙', q: 'Wong Tai Sin, Hong Kong', lat: 22.342, lon: 114.1935, x: 70, y: 43 },
  { name: '九龍城', q: 'Kowloon City, Hong Kong', lat: 22.3283, lon: 114.19, x: 62, y: 54 },
  { name: '旺角', q: 'Mong Kok, Hong Kong', lat: 22.3193, lon: 114.1694, x: 47, y: 61 },
  { name: '觀塘', q: 'Kwun Tong, Hong Kong', lat: 22.312, lon: 114.225, x: 81, y: 56 },
  { name: '將軍澳', q: 'Tseung Kwan O, Hong Kong', lat: 22.308, lon: 114.26, x: 90, y: 64 },
  { name: '油麻地', q: 'Yau Ma Tei, Hong Kong', lat: 22.308, lon: 114.17, x: 45, y: 71 },
  { name: '紅磡', q: 'Hung Hom, Hong Kong', lat: 22.305, lon: 114.185, x: 62, y: 68 },
  { name: '尖沙咀', q: 'Tsim Sha Tsui, Hong Kong', lat: 22.2976, lon: 114.1722, x: 50, y: 80 },
  { name: '西環', q: 'Kennedy Town, Hong Kong', lat: 22.283, lon: 114.128, x: 20, y: 89 },
  { name: '中環', q: 'Central, Hong Kong', lat: 22.2819, lon: 114.1581, x: 36, y: 91 },
  { name: '灣仔', q: 'Wan Chai, Hong Kong', lat: 22.277, lon: 114.173, x: 51, y: 92 },
  { name: '銅鑼灣', q: 'Causeway Bay, Hong Kong', lat: 22.28, lon: 114.184, x: 66, y: 90 },
  { name: '北角', q: 'North Point, Hong Kong', lat: 22.291, lon: 114.2, x: 81, y: 84 },
  { name: '香港仔', q: 'Aberdeen, Hong Kong', lat: 22.248, lon: 114.153, x: 38, y: 100 },
];

const ROADS: [string, string][] = [
  ['上水', '元朗'], ['上水', '大埔'], ['大埔', '沙田'], ['元朗', '屯門'], ['屯門', '荃灣'], ['元朗', '荃灣'],
  ['荃灣', '葵涌'], ['荃灣', '沙田'], ['荃灣', '東涌'], ['葵涌', '深水埗'], ['沙田', '黃大仙'], ['沙田', '九龍城'],
  ['深水埗', '旺角'], ['深水埗', '九龍城'], ['黃大仙', '九龍城'], ['黃大仙', '觀塘'], ['九龍城', '觀塘'], ['九龍城', '紅磡'],
  ['旺角', '九龍城'], ['旺角', '油麻地'], ['油麻地', '紅磡'], ['油麻地', '尖沙咀'], ['紅磡', '尖沙咀'], ['觀塘', '將軍澳'],
  ['尖沙咀', '中環'], ['尖沙咀', '灣仔'], ['紅磡', '銅鑼灣'], ['觀塘', '北角'], ['西環', '中環'], ['中環', '灣仔'],
  ['灣仔', '銅鑼灣'], ['銅鑼灣', '北角'], ['西環', '香港仔'], ['灣仔', '香港仔'],
];
const idx = (n: string) => DISTRICTS.findIndex((d) => d.name === n);
/** Roads, tunnels and ferries between districts, as index pairs. */
export const LINKS: [number, number][] = ROADS.map(([a, b]) => [idx(a), idx(b)]);
export const neighbours = (i: number) => LINKS.filter(([a, b]) => a === i || b === i).map(([a, b]) => (a === i ? b : a));

export interface Campaign {
  owner: Owner[]; // per district
  factions: Faction[];
  turn: number; // fights fought
  news: string[]; // what happened lately (newest first)
  carry?: Carry; // veterans and stores from the last district taken
  gift?: number; // wood sent by allies for the next fight
  fighting?: number; // district the current run is for
  won?: boolean; // all of Hong Kong is the player's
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
  seed('raiders', 3);
  seed('survivors', 2);
  seed('traders', 2);
  seed('army', 1);
  return {
    owner,
    factions: [
      { kind: 'traders', name: pickOne(NAMES.traders), rel: rnd(31), met: true },
      { kind: 'survivors', name: pickOne(NAMES.survivors), rel: rnd(41) - 10, met: true },
      { kind: 'raiders', name: pickOne(NAMES.raiders), rel: -45 + rnd(36), met: true },
      { kind: 'army', name: pickOne(NAMES.army), rel: rnd(31) - 5, met: true },
    ],
    turn: 0,
    news: ['香港淪陷。揀一個喪屍佔咗嘅區落腳，由嗰度開始收復。'],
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
  if (o === 'player') return '呢區已經係你嘅';
  if (!held(c)) return o === 'dead' ? null : '第一仗要揀喪屍佔嘅區';
  const near = neighbours(i).some((j) => c.owner[j] === 'player' || (c.owner[j] !== 'dead' && (factionOf(c, c.owner[j])?.rel ?? -99) >= 15));
  return near ? null : '要貼住你嘅區（或者友善勢力嘅區，佢哋肯借路）';
}

/** How much worse the dead are here: every district held draws more of them. */
export const districtLevel = (c: Campaign) => held(c);

function say(c: Campaign, line: string) {
  c.news.unshift(line);
  c.news.length = Math.min(c.news.length, 8);
}

/** The fight for district `i` is over. Returns what to tell the player. */
export function afterBattle(c: Campaign, i: number, won: boolean, factions: Faction[] | undefined, carry: Carry | undefined) {
  c.turn++;
  c.fighting = undefined;
  // how the groups feel now is whatever the radio left it at
  for (const f of factions ?? []) {
    const mine = factionOf(c, f.kind);
    if (mine) mine.rel = f.rel;
  }
  const was = c.owner[i];
  if (won) {
    c.owner[i] = 'player';
    c.carry = carry;
    const f = factionOf(c, was);
    if (f) {
      f.rel = Math.max(-100, f.rel - 40); // taking their ground is an act of war
      say(c, `⚔️ 你由${f.name}手上搶咗${DISTRICTS[i].name}，佢哋同你反面`);
    } else say(c, `🏙 收復咗${DISTRICTS[i].name}`);
  } else {
    c.carry = undefined;
    say(c, `☠️ ${DISTRICTS[i].name}一戰失敗`);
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
    // an enemy strikes one of the player's districts next to theirs (never his last one)
    if (f.rel <= -15 && held(c) > 1) {
      const targets = [...new Set(mine.flatMap(neighbours))].filter((i) => c.owner[i] === 'player');
      if (targets.length && Math.random() < (f.kind === 'raiders' ? 0.3 : 0.15)) {
        const t = pickOne(targets);
        const backup = neighbours(t).filter((j) => c.owner[j] === 'player').length;
        if (Math.random() < Math.max(0.1, 0.4 - 0.12 * backup)) {
          c.owner[t] = f.kind;
          say(c, `💥 ${f.name}攻陷咗你嘅${DISTRICTS[t].name}！`);
        } else say(c, `🛡 ${f.name}打${DISTRICTS[t].name}，守住咗`);
      }
    }
    // an ally sends wood for the next fight
    if (f.rel >= 50 && Math.random() < 0.4) {
      c.gift = (c.gift ?? 0) + 20;
      say(c, `🎁 ${f.name}送咗 20 份木嚟，下一仗用得著`);
    }
  }
}

/** What the player starts the next fight with, on top of the usual: veterans, stores, allies' gifts, and 4 wood per district held. */
export function startingCarry(c: Campaign): Carry {
  const base = c.carry ?? { classes: [], wood: 0, metal: 0, brick: 0 };
  return { ...base, wood: base.wood + (c.gift ?? 0) + 4 * held(c) };
}
