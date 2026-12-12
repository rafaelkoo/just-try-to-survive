// Base automation, Age-of-Empires style:
//   • soldiers found the base; it owns whole city blocks (its "land")
//   • civilians are the villagers: they farm, make ammo, make materials, and BUILD —
//     walking to each wall / tower blueprint and putting it up piece by piece
//   • a rule-based build order decides what to do next from what the base lacks
//     (close the walls first, then economy, towers, stronger walls, more land)
//   • the player can add orders; queued items are built first
import { liberateLeft } from './world';
import { TILE, placeFloors, ROOM_AREA, sizeFactor } from './map';
import type { Place } from './map';
import { walkableTile } from './nav';
import { tileCenter, tileIndex } from './nav';
import type { World, Human, Base } from './world';
import { log, rankFor, insideBase, replanWalls, promoteToSoldier, makeHuman, MAX_BASE_SIZE, TICKS_PER_DAY } from './world';
import { ELITE_COST } from './classes';
import { boon } from './boons';
import type { SoldierClass } from './classes';
import { pickClass } from './commander';
import { perk } from './perks';
import { supplyTargets, selfFed } from './supply';
import { gear, setOn } from './gear';
import { needsCore, coreRate } from './doctrine';
import { owedForOrders } from './parks';
import { onBelt } from './turrets';
import { turretStats, tentStats } from './turrets';
import { clearedFloors } from './clearing';
import { hasTech, currentTech, addResearch, RESEARCH_TICKS } from './research';
import { onRampart, hasSpecial } from './fortress';
import { skillOf, SKILL_JOB, SKILL_BONUS, SKILL_CLASS, TRAIN_TICKS, TRAIN_TICKS_GUARD, TRAIN_COST } from './skills';
import { annexCandidates, towerSite, facilitySite, freeRoom, freeRooms, placeOfTile, workSpot, INDOOR, wallCoverage, ownedPlaces, BUILD_COST, BUILD_WORK, SITE_SLOTS, SITE_JOB, Site, SiteKind } from './territory';

export type Job = 'farm' | 'ammo' | 'build' | 'med' | 'train' | 'supply' | 'mats' | 'research' | 'metal' | 'brick' | 'oil' | 'core';
export type Project = 'elite' | 'exo' | 'mech' | 'battery' | 'plate' | 'walls2' | 'farm' | 'workshop' | 'clinic' | 'yard' | 'lab' | 'forge' | 'kiln' | 'refinery' | 'core' | 'walls3' | 'annex' | 'tower' | 'turret' | 'turret2' | 'turret3' | 'tent' | 'tent2' | 'nest' | 'nest2' | 'armory' | 'armor' | 'mags' | 'ap' | 'kitchen' | 'bunks' | 'gates' | 'range' | 'fort' | 'arms';

export const JOB_LABEL: Record<Job, string> = { farm: '🌱 種菜', ammo: '🔫 整子彈', build: '🔨 起嘢 / 修路障', med: '⛑ 整藥', train: '🪖 受訓做民兵', supply: '🎒 送彈藥', mats: '🪵 做建材', research: '🔬 研究', metal: '🔩 煉金屬', brick: '🧱 燒磚', oil: '🛢 煉火油', core: '🏳 整流派資源' };

export const PROJECTS: Record<Project, { label: string; cost: number; desc: string }> = {
  walls2: { label: '🧱 加固路障', cost: 15, desc: '所有路障 30 → 50 滴血' },
  farm: { label: '🌱 菜園', cost: 12, desc: `平民去起；${SITE_SLOTS} 個位，喺度種菜產量 ×2。每個街區可以有一個` },
  workshop: { label: '🔧 工場', cost: 12, desc: `平民去起；${SITE_SLOTS} 個位，喺度整子彈產量 ×2。每兩個街區一個` },
  yard: { label: '🪵 建材房', cost: 10, desc: `平民去起；${SITE_SLOTS} 個位，平民喺度拆料做建材（快一倍），儲夠就可以買多啲地` },
  forge: { label: '🔩 熔爐', cost: 14, desc: `平民去起；${SITE_SLOTS} 個位，平民喺度將廢鐵煉做金屬（冇熔爐就冇人做）` },
  core: { label: '🏳 流派核心', cost: 14, desc: `平民去起；${SITE_SLOTS} 個位，平民喺度整據點流派用嘅資源（電力 / 符紙 / 毒劑）` },
  refinery: { label: '🛢 煉油房', cost: 14, desc: `平民去起；${SITE_SLOTS} 個位，平民喺度煉火油（冇煉油房就冇人做）。火焰噴射器用火油，唔用子彈` },
  kiln: { label: '🧱 磚窯', cost: 12, desc: `平民去起；${SITE_SLOTS} 個位，平民喺度燒磚（冇磚窯就冇人做）` },
  lab: { label: '🔬 實驗室', cost: 15, desc: `平民去起；${SITE_SLOTS} 個位，研究科技同疫苗（要遠征帶返樣本）。擁有醫院快 50%` },
  clinic: { label: '⛑ 醫療站', cost: 15, desc: `平民去起；${SITE_SLOTS} 個位，平民可以喺度整醫療包` },
  walls3: { label: '🔩 鋼板路障', cost: 30, desc: '所有路障 50 → 75 滴血' },
  tower: { label: '🗼 哨塔', cost: 0, desc: `平民去起（${BUILD_COST.tower} 建材）。隊長派兵上塔：射程 +3 格、命中 +15%、受傷減半` },
  turret: { label: '🔫 自動炮台', cost: 0, desc: `工程兵去起（${BUILD_COST.turret} 建材）。自己射 5 格內嘅喪屍；彈匣 10 發，靠平民（送彈藥）由據點攞 1 份彈藥送過去；會畀喪屍打爛，工程兵整得快，平民都整得但慢一半` },
  turret2: { label: '🔫 炮台 Mk2', cost: 20, desc: '所有炮台：血 40 → 60、射程 5 → 6 格、射快啲' },
  turret3: { label: '🔫 炮台 Mk3', cost: 35, desc: '所有炮台：血 60 → 80、命中 55% → 65%、傷害 ×2（打大隻佬快一倍）' },
  tent: { label: '⛺ 野戰醫療帳篷', cost: 0, desc: `醫護兵去起（${BUILD_COST.tent} 建材）。3 格內嘅兵慢慢回血；會畀喪屍打爛，醫護兵 / 工程兵整得快` },
  tent2: { label: '⛺ 帳篷升級', cost: 20, desc: '所有帳篷：血 50 → 70、範圍 3 → 4 格、回血快 75%、平民都醫埋' },
  nest: { label: '🎯 天台狙擊點', cost: 0, desc: `狙擊手去起（${BUILD_COST.nest} 建材），擺喺據點建築天台。只有狙擊手會上去：射程 +5 格、命中 +15%、喪屍咬唔到` },
  nest2: { label: '🎯 狙擊點升級', cost: 20, desc: '所有狙擊點：射程再 +2 格、命中再 +10%' },
  armory: { label: '🛡 軍械庫', cost: 12, desc: '平民去起。起好之後可以研究步兵裝備（防彈衣、擴大彈匣、穿甲彈）' },
  armor: { label: '🦺 防彈衣', cost: 15, desc: '步兵受傷少 25%' },
  elite: { label: '🎖 精銳換裝', cost: 60, desc: `有軍階（殺敵 30）嘅兵逐個換裝做重型版本，每個 🔩${ELITE_COST}：步兵 → 機槍手、狙擊手 → 重狙手、醫護兵 → 軍醫、工程兵 → 戰鬥工兵、近戰兵 → 重甲兵（要軍械庫）` },
  exo: { label: '🦿 外骨骼', cost: 40, desc: '所有兵：受傷少 15%、命中 +5%（要軍械庫）' },
  battery: { label: '🛰 重型迫擊炮陣地', cost: 150, desc: '每局一座：每 5 個鐘頭向全城最密嗰堆喪屍開一炮（3 格內 6 點傷），每炮用 2 份彈藥' },
  mech: { label: '🦾 機械裝甲', cost: 80, desc: '所有兵：受傷再少 25%、每槍傷害 +1、爆炸屍只炸到三成（要外骨骼）' },
  mags: { label: '🔋 擴大彈匣', cost: 15, desc: '步兵每發子彈用少 30% 彈藥' },
  ap: { label: '💥 穿甲彈', cost: 25, desc: '步兵傷害 1 → 2（打大隻佬快一倍）' },
  kitchen: { label: '🍲 公共廚房', cost: 15, desc: '平民食少 25% 糧' },
  bunks: { label: '🛏 雙層床', cost: 15, desc: '每層多 2 張床' },
  gates: { label: '🚪 加固大門', cost: 12, desc: '喪屍衝入據點大廈嘅機會減半' },
  range: { label: '🎯 靶場', cost: 15, desc: '民兵射得同正規兵一樣準（冇咗 −12% 命中）' },
  fort: { label: '🏗 加固工事', cost: 40, desc: '可以重複做（最多 10 次，越嚟越貴）：每次路障血 +10%' },
  arms: { label: '🔫 重武器', cost: 30, desc: '可以重複做（最多 10 次，無盡模式冇上限，越嚟越貴）：每次所有兵命中 +2%' },
  plate: { label: '🦾 裝甲強化', cost: 60, desc: '要有機械裝甲；可以重複做（最多 10 次，無盡模式冇上限，越嚟越貴）：每層裝甲再擋多啲，但越疊越冇咁有效（10 次受傷約 −37%、50 次 −75%）' },
  annex: { label: '🏘 收埋隔籬街區', cost: 15, desc: '領地擴大到隔籬街區：多一座大廈（清咗嘅層有床位同工作間）、存貨上限加大、多一座哨塔；圍牆會重新規劃到新街口' },
};

const owned = (world: World) => world.state.base?.places?.length ?? 1;
/** Beds per cleared storey of a 7×7 footprint (bigger footprints: more per storey). */
export const BEDS_PER_FLOOR = 6;
/** Beds scale with the ground a building covers (generated maps: by its rectangle, as before). */
const sizeFactor0 = (p: Place) => (p.area ? sizeFactor(p) : Math.max(1, Math.floor((p.w * p.h) / ROOM_AREA)));
/** Beds in the base: every cleared storey of every owned building. Taller buildings house more.
 * Not a cap: people beyond it still join (if there's food) but sleep in the corridors and work at half speed. */
export const baseCapacity = (world: World) =>
  ownedPlaces(world).reduce((n, i) => {
    const p = world.map.places[i];
    const floors = Math.min(clearedFloors(world, i), placeFloors(p));
    const per = BEDS_PER_FLOOR + perk(world.state.perks, 'beds') + (world.state.base?.facilities?.includes('bunks') ? 2 : 0);
    return n + Math.max(1, Math.round(floors * per * sizeFactor0(p)));
  }, 0);
/** Share of full work the civilians manage: those beyond the beds work at half speed. */
export const crowdFactor = (world: World, civs: number) => {
  const beds = baseCapacity(world);
  return civs <= beds || civs === 0 ? 1 : (beds + 0.5 * (civs - beds)) / civs;
};
/** Each extra block costs more: 15, 25, 35… materials (walls on the new line cost extra). */
export const projectCost = (world: World, p: Project) =>
  p === 'annex' ? Math.round((15 + 10 * Math.min(15, owned(world) - 1)) * (1 - 0.12 * perk(world.state.perks, 'expand'))) : RESEARCH.includes(p) ? Math.round(PROJECTS[p].cost * (1 - 0.12 * perk(world.state.perks, 'armory'))) : p === 'fort' || p === 'arms' || p === 'plate' ? Math.round(PROJECTS[p].cost * (1 + 0.5 * repeatLevel(world, p))) : PROJECTS[p].cost;
const RESEARCH: Project[] = ['armor', 'mags', 'ap', 'elite', 'exo', 'mech', 'battery'];

/** Metal and bricks a project needs on top of its wood (wood is PROJECTS[p].cost). */
export const EXTRA: Partial<Record<Project, { metal?: number; brick?: number }>> = {
  walls2: { brick: 8 },
  walls3: { metal: 12 },
  turret2: { metal: 6 },
  turret3: { metal: 12 },
  nest2: { metal: 3 },
  armory: { metal: 4 },
  armor: { metal: 5 },
  elite: { metal: 80 },
  exo: { metal: 60 },
  mech: { metal: 200, brick: 60 },
  battery: { metal: 250, brick: 80 },
  mags: { metal: 4 },
  ap: { metal: 8 },
  farm: { brick: 2 },
  workshop: { brick: 2 },
  yard: { brick: 2 },
  forge: { brick: 4 },
  kiln: { metal: 2 },
  refinery: { metal: 4 },
  core: { metal: 4, brick: 2 },
  clinic: { brick: 3 },
  annex: { brick: 4 },
  lab: { metal: 4, brick: 3 },
  kitchen: { brick: 4 },
  bunks: { metal: 3 },
  gates: { metal: 6 },
  range: { metal: 4 },
  fort: { metal: 10, brick: 10 },
  arms: { metal: 30 },
  plate: { metal: 80 },
};
/** Projects that can be done again and again (late-game sinks for piled-up materials). */
export const REPEAT_MAX = 10;
/** …but in endless mode they never run out: the horde grows every day, so must the base. */
export const repeatCap = (world: World) => (world.state.endless !== undefined ? Infinity : REPEAT_MAX);
const REPEATS: Project[] = ['fort', 'arms', 'plate'];
const repeatLevel = (world: World, p: Project) => (p === 'fort' ? world.state.base?.fort ?? 0 : p === 'arms' ? world.state.base?.arms ?? 0 : p === 'plate' ? world.state.base?.plate ?? 0 : 0);
/** Metal and bricks a project takes: the repeatable ones get dearer in metal / brick as well as in wood, 50% more a
 *  level (a late endless base had taken 🦾 plating 144 times on a pile of 7,000 metal). */
export const extraFor = (world: World, p: Project): { metal?: number; brick?: number } | undefined => {
  const x = EXTRA[p];
  if (!x || !REPEATS.includes(p)) return x;
  const k = 1 + 0.5 * repeatLevel(world, p);
  return { metal: x.metal && Math.round(x.metal * k), brick: x.brick && Math.round(x.brick * k) };
};
/** The base has the metal and bricks for this project. */
export const extraOk = (world: World, p: Project) => {
  const b = world.state.base!;
  const x = extraFor(world, p);
  return !x || ((b.metal ?? 0) >= (x.metal ?? 0) && (b.brick ?? 0) >= (x.brick ?? 0));
};
const payExtra = (world: World, p: Project) => {
  const b = world.state.base!;
  const x = extraFor(world, p);
  if (!x) return;
  b.metal! -= x.metal ?? 0;
  b.brick! -= x.brick ?? 0;
};
/** "8 🪵 + 6 🔩" style cost text. */
export const costText = (world: World, p: Project) => {
  const x = extraFor(world, p) ?? {};
  return [`${projectCost(world, p)} 🪵`, x.metal ? `${x.metal} 🔩` : '', x.brick ? `${x.brick} 🧱` : ''].filter(Boolean).join(' + ');
};
/** Bricks the base is short of for what it's saving for (and the next block of land). */
const brickShort = (world: World) => {
  const b = world.state.base!;
  const want = Math.max(12, b.project ? EXTRA[b.project]?.brick ?? 0 : 0);
  return (b.brick ?? 0) < want;
};
/** What a block adds when it has one of these buildings. */
export const ANNEX_BONUS: Record<string, string> = {
  supermarket: '種菜 ×1.5',
  police: '整子彈 ×1.5',
  hospital: '唔使醫療站都可以整藥，整藥 ×1.5',
  house: '多啲位',
};
const ownsKind = (world: World, kind: string) => ownedPlaces(world).some((i) => world.map.places[i].kind === kind);

/** Best neighbouring block to take next: useful building first, then the one that adds the fewest walls. */
export function pickAnnex(world: World): number {
  const { map } = world;
  const value: Record<string, number> = { supermarket: 1.4, police: 1.4, hospital: 1.3, house: 1 };
  let best = -1;
  let bestScore = 0;
  for (const i of annexCandidates(world)) {
    const p = map.places[i];
    const already = ownsKind(world, p.kind) && p.kind !== 'house' ? 0.8 : 1;
    const score = value[p.kind] * already;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/** Wall hit points per level. */
export const WALL_HP = [30, 30, 50, 75];

export const SCRAP_PRICE = 40; // $ per 10 spare materials once every project is done
export const FOUND_WORK = 60; // ticks of a soldier working at the door to found a base
const PRODUCE_TICKS = 360; // one unit of food / ammo per worker every 6 game hours (×2 with the facility)
const MATERIAL_TICKS = 120; // one material per idle builder every 2 game hours
/** Oil the base likes to keep in the tank while a flamethrower is carried. */
export const OIL_MARK = 600;
/** Metal / brick the base likes to keep in store: below it the forge and kiln get hands (and get built). */
export const STORE_MARK = 400;
const MATS_TICKS = 160; // material makers: one every ~2.7 game hours each (twice as fast in a yard)
const MED_TICKS = 480;
/** Storage grows with the land. */
/** Salvage perk (hourly): wood past the 150 the base keeps for itself is turned into metal or brick while those
 *  are short (4 wood each), otherwise sold ($1 a piece); 5 pieces an hour per level. */
export const SALVAGE_KEEP = 150;
export function salvageTick(world: World) {
  const { state } = world;
  const base = state.base;
  const lv = perk(state.perks, 'salvage');
  if (!base || !lv) return;
  let n = Math.min(5 * lv, Math.floor((base.materials ?? 0) - SALVAGE_KEEP));
  if (n <= 0) return;
  while (n >= 4 && ((base.metal ?? 0) < STORE_MARK / 2 || (base.brick ?? 0) < STORE_MARK / 2)) {
    if ((base.metal ?? 0) <= (base.brick ?? 0)) base.metal = (base.metal ?? 0) + 1;
    else base.brick = (base.brick ?? 0) + 1;
    base.materials! -= 4;
    n -= 4;
  }
  base.materials! -= n;
  state.money += n;
}
/** Meals the base's civilians eat per day (one each every two days, less with rationing / a kitchen). */
export const foodPerDay = (world: World) => {
  const s = world.state;
  const civs = s.humans.filter((h) => h.kind === 'civilian' && h.recruited).length;
  return (civs * (1 - 0.08 * perk(s.perks, 'ration')) * (s.base?.facilities?.includes('kitchen') ? 0.75 : 1) * (1 - 0.08 * gear(s, 'potluck'))) / 2;
};
/** The reserve the base aims to keep (it can hold more: nothing is thrown away). */
export const stockCap = (world: World) => {
  const size = owned(world);
  // (the first building keeps the old small reserve — a new base has walls to put up before it stocks up —
  // and every building after it adds a good deal more room)
  const more = 3 * perk(world.state.perks, 'store'); // big-store perk: +3 per building per level
  return { food: 6 + more + (10 + more) * (size - 1), ammo: 6 + more + (10 + more) * (size - 1), med: 2 + size };
};

/** Fill in fields older saves don't have. */
export function normaliseBase(b: Base) {
  b.level ??= 1;
  b.places ??= [b.place];
  b.size ??= 1;
  if ((b.project as string) === 'expand') b.project = null; // old ring-expansion project
  b.towers ??= [];
  b.turrets ??= [];
  b.tents ??= [];
  b.materials ??= 0;
  b.metal ??= 0;
  b.brick ??= 0;
  b.facilities ??= [];
  b.project ??= null;
  b.orders ??= [];
  b.work ??= { farm: 0, ammo: 0, build: 0, med: 0, train: 0, supply: 0, mats: 0, research: 0, metal: 0, brick: 0, oil: 0, core: 0 };
  b.work.train ??= 0;
  b.work.supply ??= 0;
  b.work.oil ??= 0;
  b.work.core ??= 0;
  b.work.mats ??= 0;
  b.work.metal ??= 0;
  b.work.brick ??= 0;
  b.work.research ??= 0;
  b.trainOrders ??= 0;
}

export const wallMax = (world: World) => Math.round(WALL_HP[world.state.base?.level ?? 1] * (1 + 0.2 * perk(world.state.perks, 'walls')) * (hasTech(world, 'concrete') ? 1.25 : 1) * (1 + 0.1 * (world.state.base?.fort ?? 0)) * (1 + 0.1 * (world.state.buffs?.walls ?? 0)) * (1 + 0.01 * Math.min(30, world.state.mastery ?? 0)) * (1 + 0.08 * gear(world.state, 'ironwall')) * (1 + 0.12 * boon(world.state, 'walls')) * (setOn(world.state, 'fortress') ? 1.3 : 1));
export const hasFacility = (world: World, f: Project) => !!world.state.base?.facilities?.includes(f);
/** The tower this person is standing on, if any. */
export function towerAt(world: World, h: { x: number; y: number }) {
  const b = world.state.base;
  if (!b?.towers?.length) return undefined;
  const t = tileIndex(world.map, h.x, h.y);
  return b.towers.find((w) => w.tile === t);
}
/** Extra gun range for a soldier standing on a tower. */
export const towerBonus = (world: World, h: Human) => {
  const t = towerAt(world, h);
  // field upgrade, and the ranged set: further from any height
  const high = (boon(world.state, 'reach') + (setOn(world.state, 'ranged') ? 2 : 0)) * TILE;
  if (!t) return onRampart(world, h) ? 2 * TILE + high : 0; // fighting from the rampart
  const optics = hasTech(world, 'optics') ? 1 : 0;
  if (t.nest) return (5 + optics + (world.state.base?.facilities?.includes('nest2') ? 2 : 0) + perk(world.state.perks, 'nest')) * TILE + high;
  return high + gear(world.state, 'watchnet') * TILE + (3 + optics + perk(world.state.perks, 'lookout') + (hasSpecial(world, 'searchlight') ? 2 : 0)) * TILE;
};
/** Extra hit chance up on a tower / nest. */
export const towerHit = (world: World, h: Human) => {
  const t = towerAt(world, h);
  if (!t) return onRampart(world, h) ? 0.1 : 0;
  if (t.nest) return 0.15 + (world.state.base?.facilities?.includes('nest2') ? 0.1 : 0) + 0.05 * perk(world.state.perks, 'nest');
  return 0.15 + (hasSpecial(world, 'searchlight') ? 0.1 : 0);
};
/** Towers allowed: 2 with one block, +1 per extra block. */
export const maxTowers = (world: World) => 1 + owned(world);
/** How many of each work building the land allows. */
export const siteLimit = (world: World, k: SiteKind) => (k === 'farm' ? 2 * owned(world) : k === 'workshop' || k === 'yard' ? owned(world) : Math.max(1, Math.floor(owned(world) / 2)));
/** Free floors for workplaces across the base's buildings (each floor holds one). */
export { freeRooms };
const sitesPlanned = (world: World, k: SiteKind) =>
  (world.state.base?.sites ?? []).filter((x) => x.kind === k).length + (world.state.base?.blueprints ?? []).filter((b) => b.kind === k).length;
const isSiteKind = (p: string): p is SiteKind => p === 'farm' || p === 'workshop' || p === 'clinic' || p === 'yard' || p === 'lab' || p === 'forge' || p === 'kiln' || p === 'refinery' || p === 'core';
export const SITE_MODE_LABEL: Record<Site['mode'], string> = { auto: '🤖 自動', on: '✅ 長開', off: '⏸ 停用' };

/** Player: cycle a work building auto → always on → off. */
export function cycleSiteMode(world: World, tile: number): Site['mode'] | null {
  const site = world.state.base?.sites?.find((x) => x.tile === tile);
  if (!site) return null;
  site.mode = site.mode === 'auto' ? 'on' : site.mode === 'on' ? 'off' : 'auto';
  assignJobs(world);
  return site.mode;
}

/** Player: pin a civilian to a job, or give them back to the commander (undefined). */
export function lockJob(world: World, h: Human, job: Job | undefined) {
  h.jobLock = job;
  assignJobs(world);
}

/** Old saves had facilities as upgrades with no building: give them a standing site. */
function ensureSites(world: World) {
  const base = world.state.base!;
  base.sites ??= [];
  for (const k of ['farm', 'workshop', 'clinic'] as const) {
    if (!base.facilities!.includes(k) || sitesPlanned(world, k) > 0) continue;
    const t = freeRoom(world);
    if (t >= 0) base.sites.push({ kind: k, tile: t, mode: 'auto' });
  }
  // older saves: farms / workshops / clinics / the armory stood on the street — move them indoors
  const out = (t: number) => placeOfTile(world.map, t) < 0;
  for (const x of base.sites) {
    if (!out(x.tile)) continue;
    const t = freeRoom(world);
    if (t < 0) continue;
    for (const h of world.state.humans) if (h.site === x.tile) h.site = -1;
    x.tile = t;
  }
  for (const bp of base.blueprints ?? []) {
    if (!INDOOR.includes(bp.kind) || !out(bp.tile)) continue;
    const t = freeRoom(world);
    if (t >= 0) bp.tile = t;
  }
  if (base.armory !== undefined && out(base.armory)) {
    const t = freeRoom(world);
    if (t >= 0) base.armory = t;
  }
}

/** Turrets allowed: 2 per block. */
export const maxTurrets = (world: World) => 2 * owned(world);
const turretsPlanned = (world: World) => (world.state.base?.turrets?.length ?? 0) + (world.state.base?.blueprints ?? []).filter((b) => b.kind === 'turret').length;
const hasClass = (world: World, cls: string) => world.state.humans.some((h) => h.kind === 'soldier' && h.cls === cls);
const tentsPlanned = (world: World) => (world.state.base?.tents ?? []).filter((t) => !t.ammo).length + (world.state.base?.blueprints ?? []).filter((b) => b.kind === 'tent').length;
/** Tents allowed: 1 per block. */
export const maxTents = (world: World) => owned(world);
/** Ammo camps: one for every three buildings (at least one). */
export const maxDepots = (world: World) => Math.max(1, Math.ceil(owned(world) / 3));
export const depotsPlanned = (world: World) => (world.state.base?.tents ?? []).filter((t) => t.ammo).length + (world.state.base?.blueprints ?? []).filter((b) => b.kind === 'depot').length;
/** Commander (every 4 hours): once the walls are up and there's ammo to hand out, put an ammo camp by the wall line. */
export function planDepots(world: World) {
  const base = world.state.base;
  if (!base || depotsPlanned(world) >= maxDepots(world)) return;
  if (world.state.humans.filter((h) => h.kind === 'soldier').length < 3) return;
  if (world.state.stock[base.place].ammo < 6 || (base.materials ?? 0) < BUILD_COST.depot * 2 || (base.metal ?? 0) < 4) return;
  if ((base.blueprints ?? []).some((b) => b.kind === 'wall')) return;
  const t = facilitySite(world);
  if (t < 0 || placeProblem(world, 'depot', t)) return;
  base.blueprints!.push({ tile: t, kind: 'depot', work: 0, paid: false, queued: true });
  const c = tileCenter(world.map, t);
  log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'siteBlueprint', kind: 'depot', work: BUILD_WORK.depot } });
}
/** Owned buildings with no sniper nest yet (nests sit at a building's door, drawn on its roof). */
export function nestSpots(world: World): number[] {
  const base = world.state.base;
  if (!base) return [];
  const used = new Set([...(base.towers ?? []).filter((t) => t.nest).map((t) => t.tile), ...(base.blueprints ?? []).filter((b) => b.kind === 'nest').map((b) => b.tile)]);
  return ownedPlaces(world)
    .map((i) => world.map.places[i].door)
    .filter((d) => !used.has(d));
}
/** A spot on the land for the armory. */
const armoryPlanned = (world: World) => world.state.base?.armory !== undefined || (world.state.base?.blueprints ?? []).some((b) => b.kind === 'armory');
/** Turrets need an engineer to build them. */
export const hasEngineer = (world: World) => world.state.humans.some((h) => h.kind === 'soldier' && h.cls === 'engineer');

const towersPlanned = (world: World) => (world.state.base?.towers ?? []).filter((t) => !t.nest).length + (world.state.base?.blueprints ?? []).filter((b) => b.kind === 'tower').length;

// ── founding ─────────────────────────────────────────────────────────────
const PLACE_VALUE: Record<string, number> = { police: 1.25, supermarket: 1.2, hospital: 1.05, house: 0.7 };

/** Best building for this soldier to fortify, or -1. */
export function pickBaseSite(world: World, h: Human): number {
  const { map, state } = world;
  let best = -1;
  let bestScore = 0;
  map.places.forEach((p, i) => {
    const door = tileCenter(map, p.door);
    const d = Math.hypot(door.x - h.x, door.y - h.y) / TILE;
    if (d > 25) return;
    let danger = 0;
    for (const z of state.zombies) if (Math.hypot(z.x - door.x, z.y - door.y) < 5 * TILE) danger++;
    const score = (PLACE_VALUE[p.kind] / (1 + d / 12)) * (1 / (1 + danger * 0.5));
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

// ── jobs ─────────────────────────────────────────────────────────────────
/** Give every civilian sheltering in the base the job the base needs most. Every 30 ticks. */
export function assignJobs(world: World) {
  const { state } = world;
  const base = state.base;
  if (!base) return;
  const inside = state.humans.filter((h) => h.kind === 'civilian' && h.recruited && insideBase(world, h.x, h.y));
  // trainees keep training wherever they are; they don't take a work place
  const trainees = state.humans.filter((h) => h.kind === 'civilian' && h.job === 'train');
  const workers = inside.filter((h) => h.job !== 'train'); // no cap: beyond the beds they just work slower
  for (const h of state.humans) if (h.kind === 'civilian' && h.job !== 'train' && !workers.includes(h)) (h.job = undefined), (h.site = -1);
  void trainees;
  const stock = state.stock[base.place];
  const CAP = stockCap(world);
  const sols = state.humans.filter((h) => h.kind === 'soldier').length || 1;
  // (a whole wall line ordered rebuilt as rampart is a long job, not an emergency: it never calls for more than a dozen builders)
  const ramps = (base.blueprints ?? []).filter((b) => b.kind === 'rampart').length;
  const saving = (base.blueprints ?? []).filter((b) => b.owe).length; // ordered ahead, not startable yet
  const blueprints = (base.blueprints ?? []).length - saving - ramps + Math.min(12, ramps);
  const wallsHurt = state.barricades.filter((b) => b.hp < wallMax(world) * 0.75).length;
  const projectCostNow = base.project ? projectCost(world, base.project) : 0;
  const count: Record<Job, number> = { farm: 0, ammo: 0, build: 0, med: 0, train: 0, supply: 0, mats: 0, research: 0, metal: 0, brick: 0, oil: 0, core: 0 };
  const prev = new Map(workers.map((w) => [w.id, w.job]));
  const hasClinic = (base.sites ?? []).some((x) => x.kind === 'clinic' && x.mode !== 'off');
  const supplyNeed = supplyTargets(world).length + ((base.turrets ?? []).some((t) => t.hp > 0 && !onBelt(world, t)) && !selfFed(world) ? 1 : 0);
  const want: Record<Job, number> = {
    train: -1, // training is started by trainMilitia, never handed out here
    // the store's size is only the reserve the base aims for; it can hold more
    // Past the reserve the pull goes negative, more so the bigger the pile: hands go to walls, wood and
    // research first and only whoever is left over keeps stocking up. (Tried a small positive pull instead:
    // people stayed on food and bullets while the walls went unmended, and early bases fell twice as often.)
    farm: (1 - stock.food / CAP.food) * (0.6 + sols * 0.2),
    ammo: (1 - stock.ammo / CAP.ammo) * (0.6 + sols * 0.2),
    // builders: put up blueprints and fix walls (AoE villagers); when there's nothing to build they make materials
    build: 0.25 + Math.min(0.9, blueprints * 0.08) + Math.min(0.6, wallsHurt * 0.15) + Math.min(1.5, state.barricades.filter((b) => b.hp <= 0).length * 0.1 * perk(state.perks, 'repair')) + (base.project && base.materials! < projectCostNow ? 0.3 : 0),
    med: hasClinic || ownsKind(world, 'hospital') ? (stock.med >= CAP.med * 5 ? -1 : (1 - stock.med / CAP.med) * 0.6) : -1, // (medicine: five times the reserve is plenty)
    // ammo runners: one per couple of soldiers / turrets that are running low (needs ammo in stock)
    supply: supplyNeed > 0 && stock.ammo > 0 ? 0.35 + Math.min(0.5, supplyNeed * 0.12) : -1,
    // material makers: more of them the further the base is from affording its next block of land (or current plan)
    mats: matsWant(world, projectCostNow),
    // smelters and brick makers: only with a forge / kiln to work in; busy while that store is under its mark
    metal: (base.sites ?? []).some((x) => x.kind === 'forge' && x.mode !== 'off') ? ((base.metal ?? 0) < STORE_MARK ? 0.15 + 0.4 * (1 - (base.metal ?? 0) / STORE_MARK) : -1) : -1,
    brick: (base.sites ?? []).some((x) => x.kind === 'kiln' && x.mode !== 'off') ? ((base.brick ?? 0) < STORE_MARK ? 0.15 + 0.4 * (1 - (base.brick ?? 0) / STORE_MARK) : -1) : -1,
    // oil: only with a refinery, and only while something burns it (the flamethrower) and the tank is under its mark
    oil: (gear(state, 'flame') || state.doctrine === 'fire') && (base.sites ?? []).some((x) => x.kind === 'refinery' && x.mode !== 'off') ? ((base.oil ?? 0) < OIL_MARK ? 0.2 + 0.5 * (1 - (base.oil ?? 0) / OIL_MARK) : -1) : -1,
    // the doctrine's resource: only with its core room, while the store is under 300
    core: needsCore(state) && (base.sites ?? []).some((x) => x.kind === 'core' && x.mode !== 'off') ? ((base.essence ?? 0) < 300 ? 0.25 + 0.5 * (1 - (base.essence ?? 0) / 300) : -1) : -1,
    // researchers: only with a lab; steady demand until the vaccine is done
    // (only a trickle when the lab already has the points and just waits for samples)
    research: (base.sites ?? []).some((x) => x.kind === 'lab' && x.mode !== 'off') && currentTech(world) ? ((base.research?.points ?? 0) >= currentTech(world)!.cost ? 0.05 : 0.45) : -1,
  };
  // work buildings: open slots. 'on' sites are filled first, 'off' ones never; 'auto' ones when
  // their stock is short or someone has nothing better to do.
  const sites = base.sites ?? [];
  const free = new Map<number, number>(sites.filter((x) => x.mode !== 'off').map((x) => [x.tile, SITE_SLOTS]));
  // (each takes the free work room nearest to where they are, so nobody crosses the district to work)
  const takeSite = (job: Job, onlyOn = false, who?: Human): number => {
    let pick: Site | undefined;
    let best = Infinity;
    for (const x of sites) {
      if (SITE_JOB[x.kind] !== job || x.mode === 'off' || (onlyOn && x.mode !== 'on')) continue;
      if ((free.get(x.tile) ?? 0) <= 0) continue;
      const c = tileCenter(world.map, x.tile);
      const d = (who ? Math.hypot(c.x - who.x, c.y - who.y) : 0) - (x.mode === 'on' ? 1e6 : 0);
      if (!pick || d < best) (pick = x), (best = d);
    }
    if (!pick) return -1;
    free.set(pick.tile, free.get(pick.tile)! - 1);
    return pick.tile;
  };
  // People stay at the job and the work room they already have while the base still wants that many there.
  // (Handing every job out afresh each time sent the whole zone walking from building to building all day:
  // with a few hundred people nobody ever reached their bench, and the streets were full.)
  const prevSite = new Map(workers.map((w) => [w.id, w.site ?? -1]));
  const siteByTile = new Map(sites.map((x) => [x.tile, x]));
  const keepSite = (job: Job, who: Human): number => {
    const t = prevSite.get(who.id) ?? -1;
    const x = t >= 0 ? siteByTile.get(t) : undefined;
    if (!x || SITE_JOB[x.kind] !== job || x.mode === 'off' || (free.get(t) ?? 0) <= 0) return -1;
    free.set(t, free.get(t)! - 1);
    return t;
  };
  for (const w of workers) w.site = -1;
  const putBack = (h: Human) => {
    if (h.carry) stock.ammo += h.carry;
    h.carry = 0;
    h.supplyTo = undefined;
  };

  // 1. people the player pinned to a job
  const rest: Human[] = [];
  for (const w of workers) {
    // a runner halfway through a delivery finishes it first
    if (w.job === 'supply' && w.carry && !(w.jobLock && w.jobLock !== 'supply')) {
      count.supply++;
      continue;
    }
    if (w.jobLock && w.jobLock !== 'train' && want[w.jobLock] >= 0) {
      w.job = w.jobLock;
      w.site = keepSite(w.jobLock, w);
      if (w.site < 0) w.site = takeSite(w.jobLock, false, w);
      count[w.job]++;
    } else rest.push(w);
  }
  // 2. always-on sites get their people (best at the trade first)
  for (const x of sites) {
    if (x.mode !== 'on') continue;
    const job = SITE_JOB[x.kind] as Job;
    if (want[job] < 0) continue;
    while ((free.get(x.tile) ?? 0) > 0) {
      const i = rest.findIndex((w) => SKILL_JOB[skillOf(w)] === job);
      const w = rest.splice(i >= 0 ? i : 0, 1)[0];
      if (!w) break;
      w.job = job;
      w.site = x.tile;
      free.set(x.tile, free.get(x.tile)! - 1);
      count[job]++;
    }
  }
  // 3. everyone else: what the base needs most, leaning to their own trade and to a free work building.
  // No job takes more hands than it has use for: builders by the work waiting, runners by who needs ammo,
  // the trades by their work rooms (plus a few working outside, which is what makes the commander fit out
  // another room). Whoever is left over rests indoors instead of milling about in the street.
  const down = state.barricades.filter((b) => b.hp <= 0 || (b.pile ?? 0) >= 10).length; // fallen pieces, and pieces with a heap to clear
  const room = (j: Job) => sites.filter((x) => SITE_JOB[x.kind] === j && x.mode !== 'off').length * SITE_SLOTS + 4;
  // (runners: one serves about three soldiers, and never a crowd of them)
  // a building ordered ahead: whatever it still lacks is the base's first call on its makers
  const owed = owedForOrders(world);
  if (owed.wood > 0) want.mats = Math.max(want.mats, 1.6);
  if (owed.metal > 0 && want.metal >= 0) want.metal = Math.max(want.metal, 1.6);
  if (owed.brick > 0 && want.brick >= 0) want.brick = Math.max(want.brick, 1.6);
  const most: Record<Job, number> = { train: 0, build: 3 + blueprints + down + Math.ceil(wallsHurt / 2), supply: Math.min(Math.ceil(supplyNeed / 3) + (supplyNeed ? 1 : 0), 2 + Math.floor(sols / 10)), farm: room('farm'), ammo: room('ammo'), med: room('med'), mats: room('mats'), research: room('research'), metal: room('metal') - 4, brick: room('brick') - 4, oil: room('oil') - 4, core: room('core') - 4 };
  // first how many hands each job gets (handed out one by one to whatever the base needs most just then)…
  const jobs = Object.keys(want) as Job[];
  const slots: Record<string, number> = {};
  for (const x of sites) if (x.mode === 'auto') slots[SITE_JOB[x.kind]] = (slots[SITE_JOB[x.kind]] ?? 0) + (free.get(x.tile) ?? 0);
  const quota: Record<Job, number> = { farm: 0, ammo: 0, build: 0, med: 0, train: 0, supply: 0, mats: 0, research: 0, metal: 0, brick: 0, oil: 0, core: 0 };
  // Food and bullets: once the store reaches its reserve the job shuts until it is down to nine tenths, and
  // meanwhile only hands nothing else wants keep stocking up. (Shutting at the mark and opening again a bite
  // later swung hundreds of people between jobs every half hour.)
  const full = (base.full ??= {});
  for (const j of ['farm', 'ammo'] as const) {
    if (stock[j === 'farm' ? 'food' : 'ammo'] >= CAP[j === 'farm' ? 'food' : 'ammo']) full[j] = true;
    else if (stock[j === 'farm' ? 'food' : 'ammo'] < CAP[j === 'farm' ? 'food' : 'ammo'] * 0.9) full[j] = false;
  }
  let handed = 0;
  for (const w of rest) {
    const own = SKILL_JOB[skillOf(w)];
    const score = (j: Job) => want[j] - (count[j] + quota[j]) * 0.35 + (j === own ? 0.25 : 0) + (want[j] > 0.05 && (slots[j] ?? 0) > 0 ? 0.15 : 0);
    let job: Job | undefined;
    for (const j of jobs) {
      // not available (medicine needs a clinic), or it has all the hands it can use
      if (want[j] < 0 || ((j === 'farm' || j === 'ammo') && full[j]) || count[j] + quota[j] >= most[j]) continue;
      if (job === undefined || score(j) > score(job)) job = j;
    }
    if (job === undefined) break;
    quota[job]++;
    handed++;
    if (job !== 'build' && slots[job]) slots[job]--;
  }
  // whoever is left over stocks up past the reserve, as far as there are work rooms for it
  for (let k = handed; k < rest.length; k++) {
    let job: 'farm' | 'ammo' | undefined;
    for (const j of ['farm', 'ammo'] as const) {
      if (!full[j] || count[j] + quota[j] >= most[j]) continue;
      if (job === undefined || want[j] - (count[j] + quota[j]) * 0.35 > want[job] - (count[job] + quota[job]) * 0.35) job = j;
    }
    if (job === undefined) break;
    quota[job]++;
  }
  // …then who: whoever already does that job carries on (in the same room), and only the gaps are filled
  const give = (w: Human, job: Job) => {
    w.job = job;
    quota[job]--;
    count[job]++;
  };
  const moved: Human[] = [];
  for (const w of rest) {
    const was = prev.get(w.id);
    if (was && was !== 'train' && quota[was] > 0) {
      give(w, was);
      if (was !== 'build') w.site = keepSite(was, w);
    } else moved.push(w);
  }
  for (const w of moved) {
    const own = SKILL_JOB[skillOf(w)];
    let job: Job | undefined = quota[own] > 0 ? own : undefined;
    if (job === undefined) for (const j of jobs) if (quota[j] > 0 && (job === undefined || quota[j] > quota[job])) job = j;
    w.job = job;
    if (job !== undefined) give(w, job);
  }
  // someone working outside their trade changes places with whoever holds a job in it without having the trade
  // (staying put must not keep a farmer on the lathe while a stranger to farming hoes the beans)
  const lay = new Map<Job, Human[]>();
  for (const w of rest) {
    if (!w.job || SKILL_JOB[skillOf(w)] === w.job) continue;
    const l = lay.get(w.job);
    if (l) l.push(w);
    else lay.set(w.job, [w]);
  }
  const swapped = new Set<Human>(); // (taken out of the lists lazily: a splice per swap was quadratic with thousands of people)
  for (const w of rest) {
    const own = SKILL_JOB[skillOf(w)];
    if (!w.job || w.job === own || swapped.has(w)) continue;
    const pool = lay.get(own);
    let other = pool?.pop();
    while (other && swapped.has(other)) other = pool!.pop();
    if (!other) continue;
    const mine = lay.get(w.job)!;
    swapped.add(w);
    const j = w.job;
    (w.job = own), (other.job = j);
    (w.site = -1), (other.site = -1);
    if (SKILL_JOB[skillOf(other)] !== j) mine.push(other);
  }
  // (work rooms last, so nobody takes the bench someone else is already standing at)
  for (const w of rest) if (w.job && w.job !== 'build' && (w.site ?? -1) < 0) w.site = takeSite(w.job, false, w);
  for (const w of workers) if (w.job !== 'supply' && w.carry) putBack(w);
  for (const w of workers) {
    if (prev.get(w.id) && prev.get(w.id) !== w.job) {
      log(world, { type: 'job', level: 'debug', who: w.name, x: w.x, y: w.y, data: { job: w.job! } });
    }
  }
}

// ── production + build order (every tick) ────────────────────────────────
export function baseTick(world: World) {
  const { state } = world;
  const base = state.base;
  if (!base) return;
  normaliseBase(base);
  // older runs: rooftop posts marked out at every door and never started. Past half a dozen on paper, the untouched
  // ones are struck off (three are kept; new ones are planned only as snipers turn up to man them).
  if (state.tick % 240 === 0 && base.blueprints) {
    const idle = base.blueprints.filter((b) => b.kind === 'nest' && b.work === 0 && !b.paid);
    if (idle.length > 6) {
      const drop = new Set(idle.slice(3));
      base.blueprints = base.blueprints.filter((b) => !drop.has(b));
    }
  }
  const stock = state.stock[base.place];
  const work = base.work!;

  // a trickle even with nobody working: whatever the soldiers bring back
  if (state.tick % 480 === 0) {
    stock.food++;
    stock.ammo++;
  }

  // civilians eat from the base: one meal each every 2 days; hungry workers do half the work
  const civs = state.humans.filter((h) => h.kind === 'civilian' && h.recruited);
  const appetite = (1 - 0.08 * perk(state.perks, 'ration')) * (base.facilities!.includes('kitchen') ? 0.75 : 1) * (1 - 0.08 * gear(state, 'potluck'));
  base.hunger = (base.hunger ?? 0) + (civs.length * appetite) / (TICKS_PER_DAY * 2);
  while (base.hunger >= 1) {
    base.hunger -= 1;
    if (stock.food > 0) {
      stock.food--;
      base.fed = true;
    } else base.fed = false;
  }
  const effort = (base.fed === false ? 0.5 : 1) * (1 + 0.15 * perk(state.perks, 'produce')) * (1 + 0.1 * boon(state, 'harvest')) * (1 + 0.08 * gear(state, 'logistics')) * (gear(state, 'potluck') ? 1 + 0.05 * Math.floor(civs.length / 100) : 1) * crowdFactor(world, civs.length);

  // production by workers on the land. Builders only make materials while they have
  // nothing to build (they are off building walls otherwise — see world.ts actCivilian).
  const now: Record<Job, number> = { farm: 0, ammo: 0, build: 0, med: 0, train: 0, supply: 0, mats: 0, research: 0, metal: 0, brick: 0, oil: 0, core: 0 };
  for (const h of state.humans) {
    if (!insideBase(world, h.x, h.y)) continue;
    if (h.kind === 'civilian' && h.recruited && h.job) {
      if (h.job === 'train' || h.job === 'supply') continue;
      if (h.job === 'build' && h.targetId >= 0) continue;
      // at their farm / workshop / clinic: ×2 (they have to be standing there)
      let atSite = 1;
      if (h.site !== undefined && h.site >= 0) {
        const c = tileCenter(world.map, workSpot(world, h.site));
        if (Math.hypot(c.x - h.x, c.y - h.y) < 2.2 * TILE) atSite = 2;
        else continue; // still walking over
      }
      now[h.job] += effort * atSite * (SKILL_JOB[skillOf(h)] === h.job ? SKILL_BONUS : 1);
    } else if (h.kind === 'civilian' && h.recruited) {
      // no work place yet: they still pull planks and scrap out of the rubble (half speed)
      now.build += 0.5 * effort;
    } else if (h.kind === 'soldier' && h.action === 'idle') now.build += 0.25;
  }
  work.farm += now.farm;
  work.ammo += now.ammo;
  work.med += now.med;
  work.build += now.build;
  work.mats += now.mats;
  work.metal = (work.metal ?? 0) + now.metal;
  work.brick = (work.brick ?? 0) + now.brick;
  work.oil = (work.oil ?? 0) + now.oil;
  work.core = (work.core ?? 0) + now.core * coreRate(state);
  work.research += now.research;

  // owning a supermarket / police station / hospital adds ×1.5 (work buildings' ×2 is per worker, above)
  const farmRate = (PRODUCE_TICKS / (ownsKind(world, 'supermarket') ? 1.5 : 1) / (hasTech(world, 'hydro') ? 1.25 : 1)) * (state.mods?.includes('hungry') ? 1.4 : 1) / (1 + 0.1 * (state.buffs?.farm ?? 0));
  const ammoRate = PRODUCE_TICKS / (ownsKind(world, 'police') ? 1.5 : 1);
  const medRate = MED_TICKS / (ownsKind(world, 'hospital') ? 1.5 : 1) / (hasTech(world, 'antibiotic') ? 1.5 : 1);
  while (work.farm >= farmRate) {
    work.farm -= farmRate;
    stock.food++; // the store has no ceiling: what isn't eaten piles up
  }
  while (work.ammo >= ammoRate) {
    work.ammo -= ammoRate;
    stock.ammo++;
    // stripping scrap for cartridges leaves usable metal: 1 in 3
    base.scrap = (base.scrap ?? 0) + 1;
    if (base.scrap >= 3) (base.scrap = 0), base.metal!++;
  }
  while (work.med >= medRate) {
    work.med -= medRate;
    stock.med++;
  }
  while (work.build >= MATERIAL_TICKS) {
    work.build -= MATERIAL_TICKS;
    base.materials!++;
  }
  const matsTicks = MATS_TICKS / (1 + 0.2 * perk(state.perks, 'expand')) / (hasTech(world, 'recycling') ? 1.25 : 1);
  while (work.mats >= matsTicks) {
    work.mats -= matsTicks;
    // material makers pull planks and bricks out of the rubble: bricks when the base is short of them
    if (brickShort(world)) base.brick!++;
    else base.materials!++;
  }

  // forge and kiln: metal is the slow one
  while ((work.metal ?? 0) >= matsTicks * 2) {
    work.metal! -= matsTicks * 2;
    base.metal = (base.metal ?? 0) + 1;
  }
  while ((work.brick ?? 0) >= matsTicks * 1.5) {
    work.brick! -= matsTicks * 1.5;
    base.brick = (base.brick ?? 0) + 1;
  }
  while ((work.oil ?? 0) >= matsTicks) {
    work.oil! -= matsTicks;
    base.oil = (base.oil ?? 0) + 1;
  }
  while ((work.core ?? 0) >= matsTicks) {
    work.core! -= matsTicks;
    base.essence = (base.essence ?? 0) + 1;
  }

  const resRate = RESEARCH_TICKS / (ownsKind(world, 'hospital') ? 1.5 : 1) / (1 + 0.2 * perk(state.perks, 'lab')) / (1 + 0.15 * (state.buffs?.research ?? 0));
  while (work.research >= resRate) {
    work.research -= resRate;
    addResearch(world, 1);
  }

  finishTraining(world);
  finishRecruit(world);
  if (state.tick % 30 === 0) {
    ensureSites(world);
    recruitRule(world);
    buildOrder(world);
    trainMilitia(world);
  }
}

// ── militia: the commander turns civilians into soldiers when the base needs more guns ──
/** Soldiers the base wants for the land it holds. */
const civCount = (world: World) => world.state.humans.filter((h) => h.kind === 'civilian' && h.recruited).length;
/** Soldiers the base wants: 2 per block + 1, and one more for every 10 people it shelters. */
export const soldiersWanted = (world: World) => Math.round((gear(world.state, 'elitecorps') ? 0.5 : 1) * (2 * (world.state.base?.places?.length ?? 1) + 1 + Math.floor(civCount(world) / 10)) * (1 + 0.1 * gear(world.state, 'conscript')));
/** Militia alive at once: one per block the base holds, plus one per 10 people sheltered (player orders included). */
export const militiaCap = (world: World) => Math.round((gear(world.state, 'elitecorps') ? 0.5 : 1) * ((world.state.base?.places?.length ?? 1) + Math.floor(civCount(world) / 10)) * (1 + 0.1 * gear(world.state, 'conscript')));

function finishTraining(world: World) {
  const { state } = world;
  for (const h of state.humans) {
    if (h.kind !== 'civilian' || h.job !== 'train' || h.trainDone === undefined || state.tick < h.trainDone) continue;
    // what he becomes is the commander's call, the same one as for a reinforcement: what the army is short of and
    // what the situation asks for, with his old trade weighing in (a nurse leans medic, a mechanic engineer)
    const allowed = state.classes?.length ? state.classes : (['rifle'] as SoldierClass[]);
    const { cls } = pickClass(world, state.humans.filter((o) => o.kind === 'soldier'), allowed, SKILL_CLASS[skillOf(h)]);
    promoteToSoldier(world, h, cls);
  }
}

function trainMilitia(world: World) {
  const { state } = world;
  const base = state.base!;
  const stock = state.stock[base.place];
  const civs = state.humans.filter((h) => h.kind === 'civilian' && h.recruited && insideBase(world, h.x, h.y));
  const training = civs.filter((h) => h.job === 'train').length;
  const workers = civs.length - training;
  const soldiersNow = state.humans.filter((h) => h.kind === 'soldier').length;
  const incoming = state.drops.filter((d) => d.what === 'soldier').length;
  const ordered = (base.trainOrders ?? 0) > 0;
  // the AI's own rule: short of soldiers for the land it holds, one or two at a time
  // (not while the walls are broken: a trainee in a breached base just dies)
  const breached = state.barricades.some((w) => w.hp <= 0);
  // (a big zone runs more than one class at a time: one more for every 25 people)
  const classes = 1 + Math.floor(civs.length / 25);
  const aiWants = soldiersNow + incoming + training < soldiersWanted(world) && training < classes && !breached;
  if (!ordered && !aiWants) return;
  const militia = state.humans.filter((h) => h.kind === 'soldier' && h.militia).length;
  if (militia + training >= militiaCap(world)) return;
  // never strip the base of the people who keep it fed and walled
  if (workers <= 3) return;
  const spare = ordered ? base.materials! : base.materials! - blueprintDebt(world);
  if (stock.ammo < TRAIN_COST.ammo || spare < TRAIN_COST.materials) return;
  // pick: former guards first, then whoever's own trade is least needed right now
  const pick = civs
    .filter((h) => h.job !== 'train')
    .sort((a, b) => rank(a) - rank(b))[0];
  if (!pick) return;
  stock.ammo -= TRAIN_COST.ammo;
  base.materials! -= TRAIN_COST.materials;
  if (ordered) base.trainOrders! -= 1;
  pick.job = 'train';
  pick.trainDone = state.tick + (skillOf(pick) === 'guard' ? TRAIN_TICKS_GUARD : TRAIN_TICKS) * (gear(state, 'logistics') ? 0.5 : 1);
  pick.targetId = -1;
  log(world, { type: 'train', level: 'major', who: pick.name, x: pick.x, y: pick.y, data: { skill: skillOf(pick), player: ordered ? 1 : 0 } });

  function rank(h: Human) {
    const sk = skillOf(h);
    if (sk === 'guard') return 0;
    if (!h.job) return 0.01; // resting with nothing to do: next after the former guards
    const cap = stockCap(world);
    const need: Record<string, number> = {
      farmer: 1 - stock.food / cap.food,
      mechanic: 1 - stock.ammo / cap.ammo,
      nurse: 1 - stock.med / cap.med,
      builder: Math.min(1, (base.blueprints?.length ?? 0) * 0.1),
    };
    return 1 + (need[sk] ?? 0.5);
  }
}

// ── survivors taken in for food (the AoE town centre making villagers) ──
/** Food per survivor, and how long until they turn up at the main building. */
export const RECRUIT_FOOD = 2;
export const RECRUIT_TICKS = 240;

function recruitRule(world: World) {
  const { state } = world;
  const base = state.base!;
  if (base.recruitDone !== undefined && base.recruitDone >= 0) return; // one at a time
  const stock = state.stock[base.place];
  const ordered = (base.recruitOrders ?? 0) > 0;
  const civs = state.humans.filter((h) => h.kind === 'civilian' && h.recruited).length;
  // no head count limit: the AI takes people in whenever the food keeps up (a buffer that grows with the mouths, and nobody hungry)
  // (the buffer is measured against the reserve the base aims for, not the whole pile: a mountain of food must not
  // pack more people in than its buildings can shelter and its soldiers can guard)
  const spare = Math.min(stock.food, stockCap(world).food) >= RECRUIT_FOOD + Math.ceil(civs / 6) && base.fed !== false;
  if (ordered ? stock.food < RECRUIT_FOOD : !spare) return;
  stock.food -= RECRUIT_FOOD;
  if (ordered) base.recruitOrders! -= 1;
  base.recruitDone = state.tick + Math.round((RECRUIT_TICKS - 40 * perk(state.perks, 'recruit')) * (1 - 0.15 * gear(state, 'potluck')));
  const c = tileCenter(world.map, base.door);
  log(world, { type: 'recruit', level: 'minor', x: c.x, y: c.y, data: { food: RECRUIT_FOOD, player: ordered ? 1 : 0 } });
}

function finishRecruit(world: World) {
  const { state } = world;
  const base = state.base!;
  if (base.recruitDone === undefined || base.recruitDone < 0 || state.tick < base.recruitDone) return;
  base.recruitDone = -1;
  const c = tileCenter(world.map, base.door);
  const h = makeHuman(world, 'civilian', c.x, c.y);
  h.recruited = true;
  h.leader = -1;
  state.humans.push(h);
  log(world, { type: 'recruited', level: 'major', who: h.name, x: c.x, y: c.y, data: { skill: h.skill ?? '' } });
}

/** Player order: take in one more survivor when there's food. */
export function queueRecruit(world: World): boolean {
  const base = world.state.base;
  if (!base) return false;
  base.recruitOrders = (base.recruitOrders ?? 0) + 1;
  return true;
}

/** Player order: train one more militia when the base can pay for it. */
export function queueTrain(world: World): boolean {
  const base = world.state.base;
  if (!base) return false;
  base.trainOrders = (base.trainOrders ?? 0) + 1;
  return true;
}

/** Materials the unbuilt blueprints still need: kept aside before starting anything else. */
const blueprintDebt = (world: World) =>
  (world.state.base?.blueprints ?? []).filter((b) => !b.paid && !b.owe).reduce((a, b) => a + BUILD_COST[b.kind], 0);

/** Projects available right now. */
function available(world: World): Project[] {
  const base = world.state.base!;
  const built = base.facilities!;
  return (Object.keys(PROJECTS) as Project[]).filter((p) => {
    if (p === 'annex') return base.places!.length < MAX_BASE_SIZE && pickAnnex(world) >= 0;
    if (p === 'tower') return towersPlanned(world) < maxTowers(world) && towerSite(world) >= 0;
    if (p === 'turret') return hasEngineer(world) && turretsPlanned(world) < maxTurrets(world) && towerSite(world) >= 0;
    if (p === 'tent') return hasClass(world, 'medic') && tentsPlanned(world) < Math.max(1, Math.ceil(maxTents(world) / 4)) && facilitySite(world) >= 0;
    if (p === 'tent2') return (base.tents?.length ?? 0) > 0 && !built.includes('tent2');
    if (p === 'nest') {
      // (a post is only worth having with a sniper to put on it: no more posts than snipers and two to spare,
      //  and no more than three on paper at a time — a commander left to it marked one out at every door in town)
      const posts = (base.towers ?? []).filter((t) => t.nest).length;
      const onPaper = (base.blueprints ?? []).filter((b) => b.kind === 'nest').length;
      const snipers = world.state.humans.filter((h) => h.kind === 'soldier' && h.cls === 'sniper').length;
      return hasClass(world, 'sniper') && nestSpots(world).length > 0 && onPaper < 3 && posts + onPaper < snipers + 2;
    }
    if (p === 'nest2') return (base.towers ?? []).some((t) => t.nest) && !built.includes('nest2');
    if (p === 'armory') return !armoryPlanned(world) && freeRoom(world) >= 0;
    if (REPEATS.includes(p)) return repeatLevel(world, p) < repeatCap(world) && (p !== 'plate' || built.includes('mech'));
    if (RESEARCH.includes(p)) return built.includes('armory') && !built.includes(p) && (p !== 'ap' || built.includes('armor')) && (p !== 'mech' || built.includes('exo'));
    if (p === 'turret2') return (base.turrets?.length ?? 0) > 0 && !built.includes('turret2');
    if (p === 'turret3') return built.includes('turret2') && !built.includes('turret3');
    if (isSiteKind(p)) return sitesPlanned(world, p) < siteLimit(world, p) && freeRoom(world) >= 0;
    return !built.includes(p) && (p !== 'walls3' || built.includes('walls2'));
  });
}

/**
 * The build order, like an Age of Empires AI script: a set of rules scored from the
 * situation. The best rule becomes the current project; materials are saved for it.
 * Player orders always go first.
 */
function buildOrder(world: World) {
  const { state } = world;
  const base = state.base!;
  const stock = state.stock[base.place];
  const CAP = stockCap(world);

  if (!base.project) {
    // player orders first, if still possible
    while (base.orders!.length && !base.project) {
      const o = base.orders!.shift()!;
      if (available(world).includes(o)) {
        base.project = o;
        base.fromPlayer = true;
        if (o === 'annex' && !(base.annexByPlayer && annexCandidates(world).includes(base.annexTarget ?? -1))) {
          base.annexTarget = pickAnnex(world);
          base.annexByPlayer = false;
        }
      }
    }
  }

  if (!base.project) {
    const todo = available(world);
    if (!todo.length) {
      // nothing left to build: sell scrap to the passing convoys
      if (base.materials! - blueprintDebt(world) >= 10) {
        base.materials! -= 10;
        state.money += SCRAP_PRICE;
        log(world, { type: 'scrap', level: 'minor', data: { money: SCRAP_PRICE } });
      }
      return;
    }
    const closed = wallCoverage(world); // 1 = every wall on the line is up
    const lineDone = !(base.blueprints ?? []).some((b) => b.kind === 'wall'); // every wall piece has been built once
    const soldiersNow = state.humans.filter((h) => h.kind === 'soldier').length;
    // like an AoE AI: only take more land when there's an army to hold it
    // (with a big pile of materials it dares to with fewer: one soldier per block + 2)
    const blocks = base.places!.length;
    const rich = base.materials! >= 2 * projectCost(world, 'annex');
    // the commander grows the zone when it can hold more: soldiers for the land and a tower per building
    // (planned is enough, and waived where there is nowhere left to stand one). Once it has enough
    // buildings to free the district it stops taking more and puts its soldiers into clearing them.
    // (Tried: no growth until every building held is opened up — the zone stalled at 8–9 buildings.)
    // (real cities: half as many — a tower at a far door, out in the open, takes days to get built —
    //  and sniper nests and towers still on paper count)
    const haveTowers = (base.towers?.length ?? 0) + (base.blueprints ?? []).filter((b) => b.kind === 'tower').length;
    const towersOk = haveTowers >= (world.map.real ? Math.ceil((blocks + 1) / 2) : blocks + 1) || (base.towers?.length ?? 0) >= blocks + 1 || towerSite(world) < 0; // (planned counts: one at a far door can wait for a quiet hour)
    const left = liberateLeft(world);
    const canHoldMore = soldiersNow >= (rich ? blocks + 2 : 2 * blocks) && towersOk && (left.buildings > 0 || !!state.liberated);
    const waiting = state.humans.filter((h) => h.kind === 'civilian' && h.recruited).length - baseCapacity(world);
    const breaches = state.barricades.filter((b) => b.hp <= 0).length;
    const built = base.facilities!;
    const rule: Record<Project, number> = {
      // economy first when it is short, but only small things until the walls are closed
      // a (another) farm / workshop when there's none yet, or the ones there are full of workers
      farm: sitesPlanned(world, 'farm') === 0 ? 0.4 + (1 - stock.food / CAP.food) : sitesFull(world, 'farm') ? 0.15 + (1 - stock.food / CAP.food) : 0,
      workshop: sitesPlanned(world, 'workshop') === 0 ? 0.4 + (1 - stock.ammo / CAP.ammo) : sitesFull(world, 'workshop') ? 0.15 + (1 - stock.ammo / CAP.ammo) : 0,
      // defence once the line is (nearly) closed
      tower: lineDone ? 0.6 + breaches * 0.2 - towersPlanned(world) * 0.12 : 0,
      turret: lineDone ? 0.75 + breaches * 0.15 - turretsPlanned(world) * 0.08 : 0,
      turret2: 0.35 + (base.turrets?.length ?? 0) * 0.08,
      tent: lineDone ? 0.6 : 0,
      tent2: 0.3 + (base.tents?.length ?? 0) * 0.08,
      nest: lineDone ? 0.7 : 0,
      nest2: 0.3 + (base.towers ?? []).filter((t) => t.nest).length * 0.08,
      armory: lineDone ? 0.65 : 0,
      // sinks for a rich zone: only once there's far more than they cost
      fort: lineDone && base.materials! > 3 * projectCost(world, 'fort') ? 0.5 : 0,
      // (heavy weapons only as far as they still help: every soldier's aim is at its ceiling well before 15 —
      //  a commander left to it took them past 700 and spent every piece of metal the armour and re-equipment needed)
      arms: lineDone && base.metal! > 60 && (base.arms ?? 0) < 15 ? 0.5 : 0,
      plate: lineDone && base.metal! > 200 ? 0.5 : 0,
      armor: 0.6,
      mags: 0.5,
      ap: 0.45,
      // heavy gear: once the walls are up and there is metal well beyond what it costs
      elite: lineDone && base.metal! > 130 ? 0.6 : 0,
      exo: lineDone && base.metal! > 90 ? 0.55 : 0,
      mech: lineDone && base.metal! > 260 ? 0.55 : 0,
      battery: lineDone && base.metal! > 320 && state.stock[base.place].ammo > 30 ? 0.5 : 0,
      turret3: 0.25 + (base.turrets?.length ?? 0) * 0.06,
      walls2: lineDone ? 0.7 + breaches * 0.4 : 0,
      walls3: lineDone ? 0.3 + breaches * 0.3 : 0,
      clinic: 0.45,
      // comforts once the line is up: by what the base is short of
      kitchen: lineDone ? 0.3 + (1 - stock.food / CAP.food) * 0.4 : 0,
      bunks: lineDone && waiting > 0 ? 0.35 + Math.min(0.4, waiting * 0.03) : 0,
      gates: lineDone ? 0.4 + ((state.infested ?? []).some((n, i) => n > 0 && base.places!.includes(i)) ? 0.4 : 0) : 0,
      range: state.humans.some((h) => h.militia) ? 0.4 : 0,
      // a yard once the walls are sited; another when the one there is full
      // a lab once the walls are up: research and the vaccine are the way to win
      lab: sitesPlanned(world, 'lab') === 0 && lineDone ? 0.9 : 0,
      // a forge / kiln once the walls are up and that store runs low; another when the one there is full and it is still low
      forge: lineDone && (base.metal ?? 0) < STORE_MARK / 2 ? (sitesPlanned(world, 'forge') === 0 ? 0.45 : sitesFull(world, 'forge') ? 0.2 : 0) : 0,
      kiln: lineDone && (base.brick ?? 0) < STORE_MARK / 2 ? (sitesPlanned(world, 'kiln') === 0 ? 0.45 : sitesFull(world, 'kiln') ? 0.2 : 0) : 0,
      // a refinery only when the commander carries the flamethrower; more of them while the tank stays low
      core: lineDone && needsCore(state) && (base.essence ?? 0) < 150 ? (sitesPlanned(world, 'core') === 0 ? 0.75 : sitesFull(world, 'core') ? 0.3 : 0) : 0,
      refinery: lineDone && (gear(state, 'flame') || state.doctrine === 'fire') && (base.oil ?? 0) < OIL_MARK / 2 ? (sitesPlanned(world, 'refinery') === 0 ? 0.6 : sitesFull(world, 'refinery') ? (state.doctrine === 'fire' ? (sitesPlanned(world, 'refinery') < 4 ? 0.65 : 0) : 0.3) : 0) : 0,
      yard: sitesPlanned(world, 'yard') === 0 ? (lineDone ? 0.5 : 0.2) : sitesFull(world, 'yard') ? 0.2 : 0,
      // grow when people are queuing for work, once the current land is safe
      // (a base with materials to spare doesn't wait for the last wall pieces: 80% of the line is enough)
      // (and only in the morning: the new stretch of wall needs daylight to go up before the night's horde)
      annex: (lineDone || rich) && closed >= 0.8 && canHoldMore && (state.tick + 8 * 60) % TICKS_PER_DAY >= 6 * 60 && (state.tick + 8 * 60) % TICKS_PER_DAY < 13 * 60 ? (built.includes('walls2') ? 0.35 : 0.1) + Math.min(0.6, Math.max(0, waiting) * 0.06) + (base.materials! >= projectCost(world, 'annex') ? 0.25 : 0) : 0,
    };
    // empty rooms while people have no workplace for their job: fit one out for the job with the most of them
    if (freeRoom(world) >= 0) {
      const KIND: Partial<Record<Job, SiteKind>> = { farm: 'farm', ammo: 'workshop', med: 'clinic', mats: 'yard', research: 'lab', metal: 'forge', brick: 'kiln', oil: 'refinery', core: 'core' };
      const noSite = new Map<SiteKind, number>();
      for (const h of state.humans) {
        if (h.kind !== 'civilian' || !h.recruited || !h.job || (h.site !== undefined && h.site >= 0)) continue;
        const k = KIND[h.job];
        if (k) noSite.set(k, (noSite.get(k) ?? 0) + 1);
      }
      for (const [k, n] of noSite) if (n >= 3 && sitesPlanned(world, k) < siteLimit(world, k)) rule[k] = Math.max(rule[k], 0.55 + Math.min(0.4, n * 0.05));
    }
    const pick = todo.filter((p) => rule[p] > 0 && extraOk(world, p)).sort((a, b) => rule[b] - rule[a])[0];
    if (!pick) return;
    base.project = pick;
    base.fromPlayer = false;
    if (pick === 'annex' && !(base.annexByPlayer && annexCandidates(world).includes(base.annexTarget ?? -1))) {
      base.annexTarget = pickAnnex(world);
      base.annexByPlayer = false;
    }
    const leader = state.humans.find((h) => h.kind === 'soldier');
    const target = pick === 'annex' ? world.map.places[base.annexTarget!].name : '';
    log(world, { type: 'plan', level: 'minor', who: leader?.name, data: { project: pick, cost: projectCost(world, pick), target } });
    return;
  }

  // save up: materials for blueprints already placed come first (unless the player asked for this)
  const cost = projectCost(world, base.project);
  const reserve = base.fromPlayer ? 0 : blueprintDebt(world);
  if (base.materials! - reserve < cost || !extraOk(world, base.project)) return;
  base.materials! -= cost;
  payExtra(world, base.project);
  completeProject(world, base.project);
  base.project = null;
  base.fromPlayer = false;
}

function completeProject(world: World, p: Project) {
  const { state } = world;
  const base = state.base!;
  if (p === 'tower') {
    // a blueprint: builders put it up
    const t = towerSite(world);
    if (t >= 0) {
      base.blueprints!.push({ tile: t, kind: 'tower', work: 0, paid: false, queued: true });
      const c = tileCenter(world.map, t);
      log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'towerSite', cost: BUILD_COST.tower, target: '' } });
    }
    return;
  }
  if (p === 'tent' || p === 'armory') {
    const t = p === 'armory' ? freeRoom(world) : facilitySite(world);
    if (t >= 0) {
      base.blueprints!.push({ tile: t, kind: p, work: 0, paid: p === 'armory', queued: true });
      const c = tileCenter(world.map, t);
      log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'siteBlueprint', kind: p, work: BUILD_WORK[p] } });
    }
    return;
  }
  if (p === 'nest') {
    const spot = nestSpots(world)[0];
    if (spot !== undefined) {
      base.blueprints!.push({ tile: spot, kind: 'nest', work: 0, paid: false, queued: true });
      const c = tileCenter(world.map, spot);
      log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'siteBlueprint', kind: 'nest', work: BUILD_WORK.nest } });
    }
    return;
  }
  if (p === 'turret') {
    const t = towerSite(world);
    if (t >= 0) {
      base.blueprints!.push({ tile: t, kind: 'turret', work: 0, paid: false, queued: true });
      const c = tileCenter(world.map, t);
      log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'siteBlueprint', kind: 'turret', work: BUILD_WORK.turret } });
    }
    return;
  }
  if (p === 'annex') {
    let target = base.annexTarget ?? -1;
    if (target < 0 || base.places!.includes(target)) target = pickAnnex(world);
    if (target >= 0) {
      base.places!.push(target);
      base.size = base.places!.length;
      const { added, removed } = replanWalls(world);
      const q = world.map.places[target];
      const c = tileCenter(world.map, q.door);
      log(world, {
        type: 'built',
        level: 'major',
        x: c.x,
        y: c.y,
        data: { project: 'annex', name: q.name, bonus: ANNEX_BONUS[q.kind], cap: baseCapacity(world), added, removed },
      });
    }
    base.annexTarget = undefined;
    base.annexByPlayer = false;
    return;
  }
  if (isSiteKind(p)) {
    // AoE style: paid now, then the builders walk to the building and fit out a floor
    const t = freeRoom(world);
    if (t >= 0) {
      base.blueprints!.push({ tile: t, kind: p, work: 0, paid: true, queued: true });
      const c = tileCenter(world.map, t);
      log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'siteBlueprint', kind: p, work: BUILD_WORK[p] } });
    } else base.materials! += projectCost(world, p); // nowhere to put it: refund
    return;
  }
  const turretHpBefore = turretStats(world).hp;
  const tentHpBefore = tentStats(world).hp;
  if (p === 'fort' || p === 'arms' || p === 'plate') {
    base[p] = (base[p] ?? 0) + 1;
    log(world, { type: 'built', level: 'minor', data: { project: p, level: base[p]! } });
    return;
  }
  base.facilities!.push(p);
  if (p === 'tent2') for (const t of base.tents ?? []) if (t.hp > 0) t.hp += tentStats(world).hp - tentHpBefore;
  if (p === 'turret2' || p === 'turret3') {
    const gain = turretStats(world).hp - turretHpBefore;
    for (const t of base.turrets ?? []) if (t.hp > 0) t.hp += gain;
  }
  if (p === 'walls2' || p === 'walls3') {
    base.level = p === 'walls2' ? 2 : 3;
    const gain = WALL_HP[base.level] - WALL_HP[base.level - 1];
    for (const b of state.barricades) b.hp = Math.min(WALL_HP[base.level], b.hp + gain);
  }
  const c = tileCenter(world.map, base.door);
  log(world, { type: 'built', level: 'major', x: c.x, y: c.y, data: { project: p } });
}

/** Player order: queue a project; the base saves up and builds it before its own plans. */
/** Can a work building or tower go on this tile? Returns why not, or null. */
/** How far outside the zone's land (tiles) towers, turrets and tents may be put up as outposts. */
export const OUTPOST = 6;
/** Open ground the player may build on: the zone's land, or walkable ground within OUTPOST tiles of it. */
export function buildableAt(world: World, tile: number): boolean {
  const { map } = world;
  if (!world.state.base || !walkableTile(map, tile)) return false;
  if (world.territory[tile]) return true;
  const x = tile % map.w, y = Math.floor(tile / map.w);
  for (let dy = -OUTPOST; dy <= OUTPOST; dy++)
    for (let dx = -OUTPOST; dx <= OUTPOST; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < map.w && ny < map.h && world.territory[ny * map.w + nx]) return true;
    }
  return false;
}

export function placeProblem(world: World, kind: 'tower' | 'turret' | 'tent' | 'depot', tile: number): string | null {
  const { state, map } = world;
  const base = state.base;
  if (!base) return '未有據點';
  if (!buildableAt(world, tile)) return `要起喺據點範圍或者外圍 ${OUTPOST} 格內嘅空地`;
  const taken = [...(base.towers ?? []).map((t) => t.tile), ...(base.blueprints ?? []).map((b) => b.tile), ...(base.sites ?? []).map((t) => t.tile), ...(base.turrets ?? []).map((t) => t.tile), ...(base.tents ?? []).map((t) => t.tile), ...(base.armory !== undefined ? [base.armory] : [])];
  const x = tile % map.w;
  const y = Math.floor(tile / map.w);
  if (taken.some((o) => Math.max(Math.abs((o % map.w) - x), Math.abs(Math.floor(o / map.w) - y)) < 2)) return '太貼其他建築';
  if (kind === 'tent') {
    if (!hasClass(world, 'medic')) return '要有醫護兵先起得';
    if (state.barricades.some((b) => b.tile === tile)) return '唔可以起喺路障上面';
    if (tentsPlanned(world) >= maxTents(world)) return `帳篷已經夠數（上限 ${maxTents(world)}）`;
  } else if (kind === 'depot') {
    if (state.barricades.some((b) => b.tile === tile)) return '唔可以起喺路障上面';
    if (depotsPlanned(world) >= maxDepots(world)) return `彈藥補給站已經夠數（上限 ${maxDepots(world)}）`;
    if ((base.metal ?? 0) < 2) return `金屬唔夠（要 2，有 ${base.metal ?? 0}）`;
  } else if (kind === 'turret') {
    if (!hasEngineer(world)) return '要有工程兵先起得';
    if (state.barricades.some((b) => b.tile === tile)) return '唔可以起喺路障上面';
    if (turretsPlanned(world) >= maxTurrets(world)) return `炮台已經夠數（上限 ${maxTurrets(world)}）`;
  } else if (towersPlanned(world) >= maxTowers(world)) return `哨塔已經夠數（上限 ${maxTowers(world)}）`;
  const cost = BUILD_COST[kind];
  if ((base.materials ?? 0) < cost) return `木唔夠（要 ${cost}，有 ${base.materials ?? 0}）`;
  return null;
}

/** Player: put a work building (paid now) or a tower (paid when built) here, AoE style. */
export function placeBuilding(world: World, kind: 'tower' | 'turret' | 'tent' | 'depot', tile: number): string | null {
  const why = placeProblem(world, kind, tile);
  if (why) return why;
  const base = world.state.base!;
  base.blueprints!.push({ tile, kind, work: 0, paid: false, queued: true });
  const c = tileCenter(world.map, tile);
  log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'siteBlueprint', kind, work: BUILD_WORK[kind], player: 1 } });
  return null;
}

/** Why a turret can't be moved from `from` to `to` (null = it can). */
export function moveProblem(world: World, from: number, to: number): string | null {
  const { state, map } = world;
  const base = state.base;
  if (!base) return '未有據點';
  if (!(base.turrets ?? []).some((t) => t.tile === from && t.hp > 0)) return '呢度冇用得嘅炮台';
  if (!hasEngineer(world)) return '要有工程兵先搬得';
  if (!buildableAt(world, to)) return `要搬去據點範圍或者外圍 ${OUTPOST} 格內嘅空地`;
  if (state.barricades.some((b) => b.tile === to)) return '唔可以擺喺路障上面';
  const taken = [...(base.towers ?? []).map((t) => t.tile), ...(base.blueprints ?? []).map((b) => b.tile), ...(base.sites ?? []).map((t) => t.tile), ...(base.turrets ?? []).filter((t) => t.tile !== from).map((t) => t.tile), ...(base.tents ?? []).map((t) => t.tile), ...(base.armory !== undefined ? [base.armory] : [])];
  const x = to % map.w, y = Math.floor(to / map.w);
  if (taken.some((o) => Math.max(Math.abs((o % map.w) - x), Math.abs(Math.floor(o / map.w) - y)) < 2)) return '太貼其他建築';
  return null;
}

/**
 * Move a turret: it is taken down and an engineer sets it up again at the new spot — half the work
 * of a new one, no materials. (The player's order, or the commander bringing a turret the zone has
 * outgrown back up to the wall line.)
 */
export function moveTurret(world: World, from: number, to: number, byPlayer = true): string | null {
  const why = moveProblem(world, from, to);
  if (why) return why;
  const base = world.state.base!;
  base.turrets = base.turrets!.filter((t) => t.tile !== from);
  base.blueprints!.push({ tile: to, kind: 'turret', work: BUILD_WORK.turret / 2, paid: true, queued: true });
  const c = tileCenter(world.map, to);
  log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'moveTurret', player: byPlayer ? 1 : 0 } });
  return null;
}

/** The commander: a turret left well behind the walls (the zone grew past it) goes forward to the line. */
export function advanceTurrets(world: World) {
  const { state, map } = world;
  const base = state.base;
  if (!base || !hasEngineer(world) || (base.blueprints ?? []).some((b) => b.kind === 'turret')) return;
  const line = [...state.barricades.map((b) => b.tile), ...(base.blueprints ?? []).filter((b) => b.kind === 'wall').map((b) => b.tile)];
  if (!line.length) return;
  const far = (t: number) => {
    const x = t % map.w, y = Math.floor(t / map.w);
    let d = Infinity;
    for (const w of line) d = Math.min(d, Math.max(Math.abs((w % map.w) - x), Math.abs(Math.floor(w / map.w) - y)));
    return d;
  };
  const behind = (base.turrets ?? []).filter((t) => t.hp > 0 && world.territory[t.tile] === 1 && far(t.tile) > 5).sort((a, b) => far(b.tile) - far(a.tile))[0];
  if (!behind) return;
  const to = towerSite(world);
  if (to >= 0 && far(to) <= 2) moveTurret(world, behind.tile, to, false);
}

/**
 * The civilians fit out work rooms themselves, several at a time, wherever the zone's buildings have
 * rooms standing empty: one for every trade with 3 or more people working outside for want of a room,
 * and — when people are resting with nothing to do — one more of whatever the stores are shortest of.
 * (The commander's build order only ever ran one job at a time, so a big zone filled its rooms slowly.)
 */
export function fitOutRooms(world: World) {
  const { state } = world;
  const base = state.base;
  if (!base) return;
  const pending = (base.blueprints ?? []).filter((b) => isSiteKind(b.kind as Project)).length;
  if (pending >= 4) return;
  const KIND: Partial<Record<Job, SiteKind>> = { farm: 'farm', ammo: 'workshop', med: 'clinic', mats: 'yard', research: 'lab', metal: 'forge', brick: 'kiln', oil: 'refinery', core: 'core' };
  const noSite = new Map<SiteKind, number>();
  let resting = 0;
  for (const h of state.humans) {
    if (h.kind !== 'civilian' || !h.recruited) continue;
    if (!h.job) resting++;
    else if (!(h.site !== undefined && h.site >= 0)) {
      const k = KIND[h.job];
      if (k) noSite.set(k, (noSite.get(k) ?? 0) + 1);
    }
  }
  const wants: SiteKind[] = [...noSite].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  if (resting >= 6) {
    // idle hands: more of what the stores are shortest of (food feeds the next people in)
    const st = state.stock[base.place];
    const cap = stockCap(world);
    const short: [SiteKind, number][] = [['farm', st.food / cap.food], ['workshop', st.ammo / cap.ammo], ['forge', (base.metal ?? 0) / STORE_MARK], ['kiln', (base.brick ?? 0) / STORE_MARK], ['yard', 0.9]];
    for (const [k, f] of short.sort((a, b) => a[1] - b[1])) if (!wants.includes(k) && !((k === 'forge' || k === 'kiln') && f >= 0.5)) wants.push(k);
  }
  let room = 4 - pending;
  for (const k of wants) {
    if (room <= 0) break;
    if (sitesPlanned(world, k) >= siteLimit(world, k)) continue;
    const t = freeRoom(world);
    if (t < 0) break;
    if (!placeIndoor(world, k, placeOfTile(world.map, t), true)) room--;
  }
}

/** Fit out the next free floor of this owned building as a farm / workshop / clinic… (paid now). */
export function placeIndoor(world: World, kind: SiteKind, place: number, byCivilians = false): string | null {
  const base = world.state.base;
  if (!base) return '未有據點';
  if (!ownedPlaces(world).includes(place)) return '要係據點嘅建築';
  const t = freeRoom(world, place);
  if (t < 0) return '呢座嘅工作間全部用晒';
  const cost = PROJECTS[kind].cost;
  if ((base.materials ?? 0) < cost) return `木唔夠（要 ${cost}，有 ${base.materials ?? 0}）`;
  if (!extraOk(world, kind)) return `磚唔夠（要 ${EXTRA[kind]?.brick ?? 0}，有 ${base.brick ?? 0}）`;
  base.materials! -= cost;
  payExtra(world, kind);
  base.blueprints!.push({ tile: t, kind, work: 0, paid: true, queued: true });
  const c = tileCenter(world.map, workSpot(world, t));
  log(world, { type: 'plan', level: 'minor', x: c.x, y: c.y, data: { project: 'siteBlueprint', kind, work: BUILD_WORK[kind], player: byCivilians ? 0 : 1 } });
  return null;
}

/** Player: put a sniper nest on this owned building's roof. */
export function placeNest(world: World, place: number): string | null {
  const base = world.state.base;
  if (!base) return '未有據點';
  if (!ownedPlaces(world).includes(place)) return '要係據點嘅建築';
  if (!hasClass(world, 'sniper')) return '要有狙擊手先起得';
  const door = world.map.places[place].door;
  if (!nestSpots(world).includes(door)) return '呢座已經有狙擊點';
  if ((base.materials ?? 0) < BUILD_COST.nest) return `木唔夠（要 ${BUILD_COST.nest}，有 ${base.materials ?? 0}）`;
  base.blueprints!.push({ tile: door, kind: 'nest', work: 0, paid: false, queued: true });
  return null;
}

/** How much the base wants material makers: by how far it is from its next block of land (or current plan). */
function matsWant(world: World, planCost: number) {
  const target = Math.max(1, planCost, projectCost(world, 'annex'));
  const short = 1 - Math.min(1, world.state.base!.materials! / target);
  return short > 0 ? 0.1 + 0.5 * short : 0.02;
}

/** Every slot of every working site of this kind is taken. */
function sitesFull(world: World, k: SiteKind) {
  const sites = (world.state.base?.sites ?? []).filter((x) => x.kind === k && x.mode !== 'off');
  if (!sites.length) return false;
  const job = SITE_JOB[k];
  const at = world.state.humans.filter((h) => h.kind === 'civilian' && h.job === job && h.site !== undefined && h.site >= 0).length;
  return at >= sites.length * SITE_SLOTS;
}

/** Blocks the base could take next (next door to its land), with what each would add. */
export function annexChoices(world: World): { place: number; name: string; bonus: string }[] {
  if (!world.state.base || ownedPlaces(world).length >= MAX_BASE_SIZE) return [];
  return annexCandidates(world).map((i) => ({ place: i, name: world.map.places[i].name, bonus: ANNEX_BONUS[world.map.places[i].kind] }));
}

/** Player: take this block next. The base saves materials for it before its own plans. */
export function chooseAnnex(world: World, place: number): string | null {
  const base = world.state.base;
  if (!base) return '未有據點';
  normaliseBase(base);
  if (base.places!.length >= MAX_BASE_SIZE) return `據點已經最大（${MAX_BASE_SIZE} 個街區）`;
  if (base.places!.includes(place)) return '已經係據點嘅';
  if (!annexCandidates(world).includes(place)) return '要貼住據點範圍先收得';
  base.annexTarget = place;
  base.annexByPlayer = true;
  if (base.project === 'annex') return null; // already saving for a block: now it's this one
  if (base.project && !base.fromPlayer) base.project = null; // shelve the AI's own plan
  if (!base.orders!.includes('annex')) base.orders!.unshift('annex');
  return null;
}

export function queueOrder(world: World, p: Project): boolean {
  const base = world.state.base;
  if (!base) return false;
  normaliseBase(base);
  if (!available(world).includes(p)) return false;
  if (base.project && !base.fromPlayer) base.project = null; // shelve the AI's own plan
  base.orders!.push(p);
  return true;
}

export { available as availableProjects };

/**
 * Mid-game re-equipment: with the 'elite' research done, soldiers who have earned a stripe are turned into the heavy
 * version of their class, two at a time, for metal each. Most kills first.
 */
export function reequip(world: World) {
  const { state } = world;
  const base = state.base;
  const price = gear(state, 'manual') ? 0 : ELITE_COST; // (the veterans' manual: re-equipment costs nothing)
  if (!base?.facilities?.includes('elite') || (base.metal ?? 0) < price) return;
  const due = state.humans.filter((h) => h.kind === 'soldier' && !h.elite && h.hp > 0 && rankFor(state, h) >= 1).sort((a, b) => b.kills - a.kills);
  for (const h of due.slice(0, 2)) {
    if ((base.metal ?? 0) < price) break;
    base.metal = (base.metal ?? 0) - price;
    h.elite = true;
    // close-quarters men: shields and axes in turn, shields first (the player can swap a man over in his panel)
    if (h.cls === 'warrior') h.eliteKind = state.humans.filter((o) => o.elite && o.cls === 'warrior' && o.eliteKind === 'shield').length <= state.humans.filter((o) => o.elite && o.cls === 'warrior' && o.eliteKind === 'axe').length ? 'shield' : 'axe';
    log(world, { type: 'elite', level: 'minor', who: h.name, x: h.x, y: h.y, data: { cls: h.cls ?? 'rifle' } });
  }
}
