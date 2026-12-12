import { Rng } from './rng';
import { gear, GearId, setOn } from './gear';
import { boon, boonTick, fused, fusionTick } from './boons';
import { stylesTick } from './styles';
import { doctrineTick, sweepTick, commanderSkill, chooseDoctrine, trench, raiseThrall, acidBurst, dinFactor, facility } from './doctrine';
import { GameMap, MapKind, TILE, generateMap, mapThreat } from './map';
import { FlowField, findPath, nearestWalkable, tileCenter, tileIndex, walkableAt, walkableTile } from './nav';
import { LogEvent, pushLog } from './log';
import { NAMES } from './names';
import { decideSoldier, actSoldier, fieldCare } from './ai';
import { autoCommand } from './commander';
import { Squad, Role, updateSquads, assignRoles, shareSupplies } from './squads';
import { CLASSES, SoldierClass, ZOMBIES, ZombieKind, BLAST, Upgrades, upgradedStats } from './classes';
import { Job, Project, reequip, baseTick, assignJobs, fitOutRooms, advanceTurrets, planDepots, salvageTick, normaliseBase, wallMax, towerAt } from './base';
import { Skill, SKILLS, MILITIA_HIT_PENALTY } from './skills';
import { Perks, perk } from './perks';
import type { TechId } from './research';
import { hasTech, holdTick } from './research';
import { expeditionTick, awaySoldiers } from './expedition';
import { eventsTick, Faction, RadioEvent } from './events';
import { Lot, Built, applyBuilt, commanderBuilds, fundOrders } from './parks';
import type { Expedition } from './expedition';
import { initInfested, infestTick, shelterFor } from './infest';
import { Turret, Tent, commanderRefits, turretsTick, tentsTick, structureInReach, TURRET_SHOOTER } from './turrets';
import { runnerStep, soldierFeedTick } from './supply';
import { earnKill, earnDawn, hasSpecial, nearTower, onRampart, mortarTick, airTick, towerModsTick, batteryTick, commanderTowers, commanderRamparts, commanderSpecials, legacyRampart } from './fortress';
import { Alarm, towerWatch, wallWatch, nearAlarm, ALARM_FLEE } from './alarm';
import { Blueprint, Site, BuildKind, rebuildTerritory, planWalls, dropOldWalls, insideTerritory, spotInTerritory, nextJobFor, workOn, wallCoverage, workSpot, freeRoom } from './territory';

// ── tuning ──────────────────────────────────────────────────────────────
export const TICKS_PER_SECOND = 10; // sim ticks per real second at 1x
export const GAME_MINUTES_PER_TICK = 1; // 1x → a game day every 144 s
export const TICKS_PER_DAY = 1440;
export const SAVE_VERSION = 2; // layer 2/3 fields are filled in by loadWorld, so old saves still load

export const SPEED = { soldier: 2.0, civilian: 1.4, civilianFlee: 1.9 };
export const ZOMBIE_REACH = 9;
export const ZOMBIE_ATTACK_COOLDOWN = 10;
export const FOOD_DECAY = 1 / (TICKS_PER_DAY * 1.2);
export const STARVE_DAMAGE = 0.0006;
export const MAX_ZOMBIES = 300;
export const WAVE_CAP = 420; // nightly hordes can push past MAX_ZOMBIES
export const PRICES = { soldier: 300, ammo: 80, med: 80, food: 60, base: 200 } as const;
export const REWARD = { rescue: 40, hourly: 15 };
/** Each extra soldier costs more, so money can't snowball into an army. */
export const soldierPrice = (s: WorldState, cls: SoldierClass = 'rifle') =>
  Math.max(20, PRICES.soldier + 200 * s.soldiersBought + CLASSES[cls].extraPrice - 30 * perk(s.perks, 'airdrop'));
export const START_MONEY = 150;
export const AIRDROP_DELAY = 20;
export const SEARCH_TICKS = 20;
export const CRATE_UNITS = 3;
export const CIVILIANS_AT_START = 14;
export const CIVILIANS_WANDERING_MAX = 4; // keep topping up stray survivors to this many (every 6 hours)
export const ARRIVAL_REWARD = 20; // a survivor who finds the base on their own
export const ZOMBIES_AT_START = 20;
export const NO_SOLDIER_GRACE = 180; // ticks (3 game hours) to airdrop a new soldier
export const BARRICADE_HP = 30; // level 1; see WALL_HP in base.ts
export const MAX_BASE_SIZE = Infinity; // city blocks a base can own: no limit (each one costs more, and the AI needs the soldiers and towers to hold it)
export const START_MATERIALS = 12; // a new base starts with this much to build its first walls
export const BASE_PICK_RANGE = 2 * TILE; // how close to a building you must tap to fortify it

// ── state (everything here is saved) ────────────────────────────────────
export type Need = 'food' | 'ammo' | 'med';
export type Action =
  | 'idle'
  | 'fight'
  | 'flee'
  | 'scavenge'
  | 'rescue'
  | 'heal'
  | 'rest'
  | 'order'
  | 'support'
  | 'treat' // medic heals a squad-mate
  | 'repair' // fix the base's barricades
  | 'found' // set up a stronghold at a building
  | 'man' // stand guard on a tower
  | 'alarm' // answer a tower lookout's alarm
  | 'clear'; // clear the dead out of an owned building, storey by storey
export type Priority = 'balanced' | 'rescue' | 'scavenge' | 'defend';
export type Phase = 'deploy' | 'play' | 'over';

export interface Human {
  id: number;
  kind: 'soldier' | 'civilian';
  name: string;
  x: number;
  y: number;
  px: number;
  py: number;
  hp: number; // 0..1
  ammo: number; // 0..1 (soldiers)
  food: number; // 0..1
  meds: number; // med kits carried
  kills: number;
  cls?: SoldierClass; // layer 3 (missing = rifle)
  // soldier AI
  action: Action;
  reason: string;
  need: Need | null; // what scavenge is after
  scores: Record<string, number>;
  path: number[];
  targetPlace: number; // place id, or -1
  targetCrate: number; // crate id, or -1
  targetId: number; // civilian (rescue) / squad-mate (treat) / barricade tile (repair), or -1
  rescueSince?: number; // tick the current rescue started
  skipId?: number; // civilian given up on (unreachable), ignored until skipUntil
  skipUntil?: number;
  // layer 2: squad
  squadId?: number;
  role?: Role;
  roleTarget?: number; // civilian to rescue / soldier to cover
  busy: number; // ticks left searching a building
  inside?: number; // civilian sheltering inside this building (map.places index): off the street
  vet?: number; // a veteran of the campaign: kills in earlier fights
  saidAt?: number; // tick of the last thing he called out
  refillAt?: number; // resupply perk: earliest tick of his next top-up from the stock
  eatAt?: number; // …and of his next ration
  shakenUntil?: number; // rattled by a death close by, until this tick
  shootCd: number;
  meleeCd?: number; // ticks until the next blow at close quarters
  quiet?: boolean; // only a couple of them about: deal with it by hand rather than fire and call the rest
  // civilian
  recruited: boolean;
  leader: number; // soldier id being followed, or -1
  wanderCd: number;
  job?: Job; // civilian working in the base
  skill?: Skill; // what they did before the outbreak (civilians, and militia who were civilians)
  trainDone?: number; // tick militia training finishes
  eliteKind?: 'shield' | 'axe'; // a re-equipped close-quarters man: holds the line behind a shield, or cuts through them with a two-handed axe
  chargeAt?: number; // tick of his last charge (close-quarters men)
  rallyUntil?: number;
  thrall?: boolean; // one of the dead raised by the talisman (magic doctrine): withers away
  lastShot?: number; // (fire doctrine: the burst ramp)
  streak?: number; // within a close-quarters man's war cry until this tick
  elite?: boolean; // re-equipped as the heavy version of his class (ELITE)
  militia?: boolean; // a civilian who was trained to fight
  site?: number; // tile of the farm / workshop / clinic they work at (-1 / undefined: none)
  jobLock?: Job; // the player pinned this person to a job
  carry?: number; // ammo units an ammo runner is carrying
  supplyTo?: { kind: 'soldier' | 'turret'; id: number }; // where the runner is taking it
  seekBase?: boolean; // heard about the base and is walking there
}

export interface Zombie {
  id: number;
  kind: ZombieKind;
  x: number;
  y: number;
  px: number;
  py: number;
  hp: number;
  atkCd: number;
  alertUntil: number;
  wx: number; // wander target
  wy: number;
  lastHitBy: number;
  boom?: boolean; // bomber already exploded
  hunting?: boolean;
  /** id of the living person it last found nearest (looked up again every few ticks) */
  /** a decoy tower is calling it: where, and until when */
  lx?: number;
  ly?: number;
  stunUntil?: number;
  stunFree?: number; // can't be pinned again before this tick (a crowd of numbing shots used to hold the dead still for good)
  sweptAt?: number; // (the beam's sweep that last hit it: once per sweep)
  acidUntil?: number; // marked by acid rounds (bio doctrine): +1 from every hit, poisoned, slowed
  spores?: number; // bio doctrine: how many spores it carries (they grow, eat it, and spread when it is hit or dies)
  acidBy?: number; // pinned by a precision shot: does not move until this tick
  shockUntil?: number; // caught by an arc rifle: half speed until this tick
  lureUntil?: number;
  near?: number; // heading for the living this tick (others nearby fall in behind)
  feedUntil?: number; // down on a kill until this tick
  idleUntil?: number; // standing and swaying until this tick
}

export interface Crate {
  id: number;
  x: number;
  y: number;
  need: Need;
  units: number;
}

export interface PendingDrop {
  at: number; // landing tick
  x: number;
  y: number;
  what: 'soldier' | 'base' | Need;
  cls?: SoldierClass;
  elite?: boolean; // lands already re-equipped (field upgrade fusion 'legion')
  place?: number; // for 'base'
}

export interface Stock {
  food: number;
  ammo: number;
  med: number;
}

export interface Stats {
  kills: number;
  rescued: number;
  soldiersLost: number;
  civiliansLost: number;
  peakZombies: number;
  melee?: number; // blows landed at close quarters
  spent: number;
  brutes?: number; // big ones killed
}

export interface Base {
  place: number; // map.places index
  door: number; // tile
  built: number; // tick
  // base automation (missing in older saves; normaliseBase fills them in)
  level?: number; // walls level 1–3
  materials?: number; // 🪵 wood / planks: walls, repairs, most building
  research?: { done: TechId[]; points: number; pick?: TechId; hold?: { id: TechId; left: number; total: number; paused?: boolean } };
  samples?: number; // 🧪 virus samples (expeditions) for the vaccine
  expOrder?: boolean; // player: send an expedition
  lastExpedition?: number;
  fort?: number; // 🏗 fortification works done (repeatable project): +10% wall HP each
  arms?: number; // 🔫 heavy weapons issued (repeatable project): +2% hit each
  points?: number; // ⭐ defence points earned beating hordes off once the district is freed / in endless mode
  reinforced?: number; // men called in with defence points so far (each makes the next dearer)
  air?: Gunship[]; // helicopters bought with defence points (fortress.ts)
  specials?: import('./fortress').Special[]; // special upgrades bought with them
  plate?: number; // 🦾 armour plating added (repeatable, needs mech armour): bites hurt 5% less each time, on top of everything
  scrap?: number; // workshop scrap towards the next metal
  metal?: number; // 🔩 metal: turrets, steel walls, armory research (scavenged, cleared storeys, workshop scrap)
  essence?: number; // the doctrine's own resource (power, talismans, toxin), made in the core work room
  oil?: number; // 🛢 oil from the refineries: what the flamethrower burns instead of bullets
  brick?: number; // 🧱 bricks: reinforced walls, workplaces, new land (from rubble: cleared storeys, material makers)
  facilities?: Project[];
  sites?: Site[]; // farms / workshops / clinics standing on the land
  project?: Project | null; // what the base is saving materials for
  work?: Record<Job, number>; // work done towards the next unit of each product
  places?: number[]; // every building the base owns (first = the main one, holds the store)
  size?: number; // = places.length: worker places, storage and towers grow with it
  annexTarget?: number; // block the base is saving up to buy
  annexByPlayer?: boolean; // the player picked that block
  blueprints?: Blueprint[]; // walls / towers waiting for builders
  lots?: Lot[]; // parks claimed as the zone's ground (can be built on)
  orders?: Project[]; // player's build orders, done before the AI's own plan
  trainOrders?: number; // militia the player asked for
  recruitDone?: number; // tick the next survivor taken in arrives (-1 / undefined: none coming)
  recruitOrders?: number; // survivors the player asked for
  fromPlayer?: boolean; // current project came from the player
  repairDebt?: number; // fraction of a material owed for repairs
  towers?: { tile: number; guard: number; nest?: boolean; mod?: 'decoy' | 'mend' }[]; // guard = soldier id or -1; nest = sniper rooftop post at a building's door
  turrets?: Turret[]; // engineers' auto turrets
  tents?: Tent[]; // medics' field tents
  cleared?: Record<number, number>; // storeys cleared per owned building (missing in older saves: all cleared)
  clearing?: { place: number; floor: number; left: number; total: number }; // the storey being cleared now
  clearOrder?: number; // player: clear this building next
  armory?: number; // tile of the armory (riflemen research)
  turretAmmo?: number; // shots' worth of ammo loaded (1 = 10 shots)
  hunger?: number; // meals owed by the civilians
  fed?: boolean; // false when the last meal found an empty larder
  full?: { farm?: boolean; ammo?: boolean }; // the food / bullet store reached its reserve and has not dropped to nine tenths of it since
}

export interface Barricade {
  tile: number;
  hp: number;
  hitAt?: number; // tick it was last hit
  /** no longer on the planned line (the base grew past it): left standing until the new line is mostly up */
  old?: boolean;
  /** rebuilt as a rampart (fortress phase): half as strong again, and soldiers beside it fight from the wall */
  ramp?: boolean;
  /** the dead heaped against it (fortress phase): at PILE_CLIMB the next ones walk over the top until it is cleared */
  pile?: number;
}

/** One line per soldier ever deployed, for the end-of-run highlights. */
export interface RosterEntry {
  id: number;
  name: string;
  cls: SoldierClass;
  kills: number;
  rescues: number;
  landed: number;
  died: number; // tick, or -1 if alive
}

export interface WorldState {
  version: number;
  seed: number;
  mapKind?: MapKind; // layer 3 (missing = grid)
  realKey?: string; // real-city map: the stored map's key
  tick: number;
  rng: number;
  nextId: number;
  phase: Phase;
  money: number;
  priority: Priority;
  humans: Human[];
  zombies: Zombie[];
  crates: Crate[];
  drops: PendingDrop[];
  expedition?: Expedition; // squad away from the map
  won?: boolean; // the vaccine was finished
  freedCounted?: boolean; // this district is already in the all-time count
  buffs?: Buffs; // standing bonuses from stations held
  defence?: boolean; // a fight to keep a station
  dayShift?: number; // days of head start for the dead (the war escalates)
  holdDays?: number; // hold out this many days and the station is taken
  held?: boolean; // …done
  mods?: ModId[]; // what is different about this fight
  campaign?: number; // war for Hong Kong: the district this run is fought for
  campaignDone?: boolean; // …and its outcome is already on the war map
  raidHome?: boolean; // an enemy group's own ground: they raid harder
  built?: Built[]; // buildings put up on parks (re-applied to the map on load)
  raised?: Record<number, number>; // buildings built higher: place → storeys now
  factions?: Faction[]; // the other groups out there, and how they feel about the zone
  event?: RadioEvent; // a radio call waiting for an answer
  nextEvent?: number; // tick of the next call
  lastEvent?: string; // kind of the last call (no repeats)
  raidAt?: number; // tick a refused tribute comes due
  radioAuto?: boolean; // the commander answers the radio
  liberateSince?: number; // tick the district has been fully held and clear since
  liberated?: boolean; // the base took (nearly) every building on the map
  siege?: number; // tick the base came to hold enough of the district: the fortress phase (ramparts, defence points) starts there
  district?: number; // campaign: districts freed before this one (each makes the dead 25% worse)
  carry?: Carry; // campaign: what came along from the last district
  incoming?: { at: number; anchor: number; side: string; n: number; anchor2?: number; side2?: string }; // tonight's horde, as reported two hours ahead (a great assault has a second column)
  ring?: number; // blocks of open country round the town (generated maps from v0.0.58; older saves: none)
  strikes?: number; // air strikes left to call in (bought kit)
  mastery?: number; // mastery levels in force this run
  gear?: Partial<Record<GearId, number>>; // the commander's equipment this run, with tiers (gear.ts)
  lastAnchor?: number; // rim tile the last horde came in by
  tiers?: ZombieKind[]; // second-tier dead seen so far (announced the first time)
  waves?: number; // nightly hordes so far
  /** the part of tonight's horde still waiting off the map: fed in as the dead already here fall (the map holds only so many) */
  hordeQueue?: { anchor: number; left: number }[];
  contract?: boolean; // the special conditions were chosen: medals +25% each
  endless?: number; // tick the player chose to hold on after the vaccine
  medalsPaid?: number; // medals already handed out for this run
  alarms?: Alarm[]; // tower lookouts' sightings near the base
  stock: Stock[]; // per map.places index
  infested?: number[]; // infected inside each building (map.places index)
  marker: { x: number; y: number } | null;
  nextSpawn: number;
  soldiersBought: number;
  noSoldierSince: number;
  boons?: Partial<Record<import('./boons').BoonId, number>>; // field upgrades taken in this run, with levels
  fusions?: import('./boons').FusionId[]; // top-level field upgrades merged with a worn piece of equipment (this run only)
  defibAt?: number; // tick the last fallen soldier was shocked back (fusion 'defib')
  skillAuto?: boolean; // the commander uses the doctrine's active skill (setting)
  boonAuto?: boolean; // the commander picks the field upgrades (setting)
  boonLevel?: number; // battle levels reached (each one offered a choice)
  boonPick?: { t: number; options: string[] }; // …and the choice of three waiting
  lootTier?: number; // the tier of the equipment reward already taken for this run (the result sheet offers one by days survived)
  doctrine?: import('./doctrine').DoctrineId; // the base's doctrine for this run (picked at founding)
  docLevel?: number; // …and its level (from docXp when picked)
  docXp?: Partial<Record<string, number>>; // experience of every doctrine, brought in from the medal shop
  docDefault?: import('./doctrine').DoctrineId; // picked for the player if nobody chooses (the last one used)
  skillAt?: number; // tick the doctrine's active skill was last used
  gas?: { x: number; y: number; until: number }[];
  sweep?: { x: number; y: number; a0: number; a1: number; t: number; pow: number; r?: number }; skillFrom?: { x: number; y: number }; // the tech skill's beam, sweeping // clouds of the gas shell (bio skill)
  smokeUntil?: number; // smoke screen (stealth skill): the zone's din carries nowhere until this tick
  mines?: { x: number; y: number }[]; // laid outside the wall (equipment 'mines')
  medevacAt?: number; // tick of the last medical-helicopter lift
  fires?: { x: number; y: number; until: number; by: number }[]; // ground set alight by flamethrowers: burns whatever walks through
  overrunSince?: number; // tick since which the zone has been overrun with one soldier or none left (a day of it ends the run) // tick the last soldier died, or -1
  squads: Squad[];
  base: Base | null;
  /** soldiers founding a base: which building, and work done so far */
  founding?: { place: number; progress: number } | null;
  barricades: Barricade[];
  roster: RosterEntry[];
  medalsAwarded?: boolean;
  auto?: boolean; // auto commander spends the money
  classes?: SoldierClass[]; // classes unlocked for this run (for the auto commander)
  upgrades?: Upgrades; // class upgrade levels bought with medals, fixed for the run
  perks?: Perks; // base perks bought with medals, fixed for the run
  stats: Stats;
  log: LogEvent[];
}

/** Things that only exist for drawing (not saved). */
/** A gunship: flies to the thickest knot of the dead near the zone and rakes it from above. */
export interface Gunship {
  x: number;
  y: number;
  px: number; // where it was a tick ago (drawn in between)
  py: number;
  a: number; // heading, radians
  cd: number; // ticks to its next burst
  tx?: number; // where it is headed
  ty?: number;
}

export interface Fx {
  says: { id: number; text: string; t: number }[]; // what people call out (shown over their heads for a moment)
  shots: { x1: number; y1: number; x2: number; y2: number; t: number; sniper?: boolean; turret?: boolean; beam?: 'laser' | 'arc' | 'flame' | 'pierce' | 'chainshot' | 'acid' | 'silent' | 'burst' }[];
  blasts: { x: number; y: number; t: number }[];
  /** where the dead fell, for a while (drawn as stains: the ground before a held wall fills up) */
  corpses: { x: number; y: number; t: number; big?: boolean }[];
  /** mortar shells in the air (drawn as an arc from the tower to where it lands) */
  shells: { x1: number; y1: number; x2: number; y2: number; t: number }[];
  /** gunship bursts: from the aircraft down to the ground */
  strafes: { x1: number; y1: number; x2: number; y2: number; t: number }[];
  bolts?: { x: number; y: number; t: number }[]; // lightning from the sky (magic doctrine)
  /** incendiary turret hits: a patch of flame for a moment */
  burns: { x: number; y: number; t: number }[];
}

export interface World {
  state: WorldState;
  map: GameMap;
  rng: Rng;
  flow: FlowField;
  fx: Fx;
  /** barricade lookup by tile, rebuilt every tick (not saved) */
  walls: Map<number, Barricade>;
  /** base land mask (1 = inside), rebuilt when the land changes (not saved) */
  territory: Uint8Array;
  /** keep debug lines in the log and per-soldier AI scores (the debug setting); off = skipped, which is a good deal faster with a big base */
  debug?: boolean;
}

/** Campaign: veterans and stores brought from the district just freed. */
/** A soldier who has come through earlier fights of the campaign. */
export interface Vet {
  name: string;
  cls: SoldierClass;
  kills: number; // over the whole campaign
}

/** How long a line stays over a head, and the least gap before the same person speaks again. */
export const SAY_TICKS = 28;
/** Somebody calls something out (at most one line per person at a time, and not too many at once). */
export function say(world: World, h: Human, lines: string[]) {
  const fx = world.fx;
  if (fx.says.length >= 6 || fx.says.some((s) => s.id === h.id)) return;
  if ((h.saidAt ?? -999) > world.state.tick - 90) return;
  h.saidAt = world.state.tick;
  fx.says.push({ id: h.id, text: lines[(h.id + world.state.tick) % lines.length], t: world.state.tick });
}

/** What kind of person a soldier is. It tilts what he chooses to do, a little — nobody is a different unit. */
export type Trait = 'brave' | 'careful' | 'marksman' | 'quick' | 'kind' | 'steady';
export const TRAITS: Record<Trait, { label: string; desc: string }> = {
  brave: { label: '勇猛', desc: '唔易退，肯頂上前' },
  careful: { label: '謹慎', desc: '早啲拉開距離，少啲畀咬' },
  marksman: { label: '神槍手', desc: '命中 +5%' },
  quick: { label: '快手', desc: '搜物資同行路快啲' },
  kind: { label: '熱心', desc: '會行遠啲去救人、醫隊友' },
  steady: { label: '冷靜', desc: '隊友陣亡都唔會亂' },
};
const TRAIT_LIST = Object.keys(TRAITS) as Trait[];
export const traitOf = (h: Human): Trait => TRAIT_LIST[(Math.imul(h.id, 2654435761) >>> 0) % TRAIT_LIST.length];
/** Shaken: a comrade has just died close by. Aim suffers and the urge to run grows, for a while. */
export const shaken = (s: WorldState, h: Human) => (h.shakenUntil ?? 0) > s.tick;

/** Rank by kills (this fight's and, for veterans, the campaign's): each rank is +2% to hit and 4% off a bite. */
export const RANKS = ['新兵', '下士', '中士', '上士', '軍官'];
const RANK_AT = [30, 100, 250, 600];
export const rankOf = (kills: number) => RANK_AT.filter((k) => kills >= k).length;
export const rankOfSoldier = (h: Human) => rankOf((h.vet ?? 0) + h.kills);
/** A soldier's rank in this run (the veterans' manual makes kills count for more). */
export const rankFor = (s: WorldState, h: Human) => rankOf(((h.vet ?? 0) + h.kills) * (1 + 0.25 * gear(s, 'manual')));

/** What makes this fight different (war for Hong Kong: each station has its own). */
export type ModId = 'fog' | 'brutes' | 'swarm' | 'dear' | 'hungry' | 'runners' | 'bombers' | 'siege';
export const MODS: Record<ModId, { label: string; desc: string }> = {
  fog: { label: '🌫 大霧', desc: '所有兵射程短四分一' },
  brutes: { label: '🦍 大隻佬地盤', desc: '大隻佬多一倍' },
  swarm: { label: '🌊 屍海', desc: '每晚屍潮大三成' },
  dear: { label: '✈️ 航線受阻', desc: '所有空投貴一半' },
  hungry: { label: '🥀 瘦田', desc: '種菜慢四成' },
  runners: { label: '🏃 跑屍區', desc: '跑屍多好多' },
  bombers: { label: '💥 爆炸屍區', desc: '爆炸屍多一倍' },
  siege: { label: '⚔️ 圍攻', desc: '敵人已經引咗屍群嚟：屍潮一開始就係第 7 日嘅規模' },
};
export const hasMod = (s: WorldState, m: ModId) => !!s.mods?.includes(m);
/**
 * The day the dead think it is: the real day, plus the head start the war gives them (the more
 * stations the player holds, the further along the outbreak is when a fight begins), plus 6 when the
 * station is under siege. Horde size, their mix and how tough they are all go by this.
 */
export const warDay = (s: WorldState) => {
  const day = gameClock(s.tick).day;
  // (the head start comes on over the first three days: time to get a wall up before the worst arrives)
  return day + Math.round((s.dayShift ?? 0) * Math.min(1, day / 3)) + (hasMod(s, 'siege') ? 6 : 0);
};

/** Standing bonuses from stations held in the war for Hong Kong (how many stations give each). */
export type BuffId = 'wood' | 'metal' | 'ammo' | 'med' | 'money' | 'people' | 'research' | 'farm' | 'drops' | 'walls' | 'supply';
export type Buffs = Partial<Record<BuffId, number>>;

export interface Carry {
  vets?: Vet[]; // by name, with their record (classes below is the same list, kept for older saves)
  classes: SoldierClass[];
  wood: number;
  metal: number;
  brick: number;
  ammo?: number; // a bought supply crate: goes into the store when the base is founded
  food?: number;
  med?: number;
}

/** One-run kit bought with medals before setting out: used up by the next run, whatever happens in it. */
export interface Kit {
  soldier?: number; // extra riflemen dropping with the first soldier
  crate?: number; // +6 ammo, +6 food, +3 medicine in the store at founding
  mats?: number; // +30 wood, +10 brick, +5 metal at founding
  cash?: number; // +$200
  strike?: number; // air strikes to call in during the run
}
export const KIT: { id: keyof Kit; label: string; desc: string; cost: number; max: number }[] = [
  { id: 'soldier', label: '🪖 多一個步兵', desc: '開局同第一個兵一齊空降', cost: 60, max: 3 },
  { id: 'crate', label: '📦 補給箱', desc: '起好據點即刻入倉：彈藥 6、糧食 6、藥 3', cost: 20, max: 3 },
  { id: 'mats', label: '🪵 建材包', desc: '起好據點即刻入倉：木 30、磚 10、金屬 5', cost: 20, max: 3 },
  { id: 'cash', label: '💰 軍費', desc: '開局多 $200', cost: 20, max: 3 },
  { id: 'strike', label: '💥 空襲', desc: '局內撳地面叫一次空襲：5 格內嘅喪屍重傷（大隻佬都頂唔順兩次）', cost: 40, max: 5 },
];
/** Mastery: a small edge per level on top of everything else, bought again and again at a rising price. */
export const MASTERY_MAX = 30;
// (priced against a long run's haul of roughly 150–300 medals once kills taper)
export const masteryCost = (lv: number) => 75 + 25 * lv;
/** Air strike: radius and damage. */
export const STRIKE = { radius: 5 * TILE, damage: 8 };

/** Open country round a generated town, in blocks: hordes come in over it from the far edge. */
export const COUNTRY_RING = 2;
/** How long a fallen zombie stays on the ground as a stain. */
export const CORPSE_TICKS = 720;
/** Bodies heaped against one wall piece before the dead can walk over it. */
export const PILE_CLIMB = 40;
/** Fortress phase: a zombie that falls right at the wall adds to the heap against the nearest piece. */
function heapAgainstWall(world: World, z: Zombie) {
  const s = world.state;
  if (!(s.liberated || s.endless !== undefined || s.siege !== undefined) || !world.walls.size) return;
  const { map } = world;
  const tx = Math.floor(z.x / TILE), ty = Math.floor(z.y / TILE);
  let best: Barricade | undefined, bd = 1.6 * TILE;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const nx = tx + dx, ny = ty + dy;
    if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue;
    const w = world.walls.get(ny * map.w + nx);
    if (!w || w.hp <= 0 || w.old) continue;
    const d = Math.hypot((nx + 0.5) * TILE - z.x, (ny + 0.5) * TILE - z.y);
    if (d < bd) (bd = d), (best = w);
  }
  if (!best) return;
  const before = best.pile ?? 0;
  best.pile = before + (z.kind === 'titan' ? 8 : z.kind === 'brute' ? 3 : z.kind === 'armored' || z.kind === 'charger' ? 2 : 1);
  if (before < PILE_CLIMB && best.pile >= PILE_CLIMB) {
    const c = tileCenter(map, best.tile);
    log(world, { type: 'pile', level: 'major', x: c.x, y: c.y, data: {} });
  }
}

export interface NewRunOptions {
  ring?: number; // blocks of open country round the town (default COUNTRY_RING on generated maps)
  kit?: Kit; // bought for this run with medals
  mastery?: number; // mastery levels bought (each: +1% aim, +1% wall strength)
  gear?: Partial<Record<GearId, number>>; // the commander's equipment, with tiers
  docXp?: Partial<Record<string, number>>; // every doctrine's experience (medal shop)
  docDefault?: import('./doctrine').DoctrineId;
  contract?: boolean; // the special conditions were taken on by choice, for a bigger medal payout
  dayShift?: number; // war for Hong Kong: days of head start for the dead
  buffs?: Buffs; // war for Hong Kong: what the stations held give
  defence?: boolean; // …and this fight is to keep a station, not to take one
  holdDays?: number; // war for Hong Kong: hold out this many days and the station is taken
  mods?: ModId[]; // …and what is different about this fight
  factions?: Faction[]; // war for Hong Kong: the groups as the campaign has them
  raidHome?: boolean; // …and this district is an enemy group's own ground
  campaign?: number; // …and which district this fight is for
  district?: number;
  carry?: Carry;
  mapKind?: MapKind;
  realKey?: string;
  bonusMoney?: number;
  auto?: boolean;
  classes?: SoldierClass[];
  upgrades?: Upgrades;
  perks?: Perks;
}

// ── create / load ───────────────────────────────────────────────────────
function emptyFx(): Fx {
  return { says: [], shots: [], blasts: [], corpses: [], shells: [], strafes: [], burns: [] };
}

/** The kit rides along with whatever is carried over: extra riflemen with the first drop, stores for the founding. */
function withKit(carry: Carry | undefined, kit: Kit | undefined): Carry | undefined {
  if (!kit || !(kit.soldier || kit.crate || kit.mats)) return carry;
  const c: Carry = carry ? { ...carry, classes: [...carry.classes] } : { classes: [], wood: 0, metal: 0, brick: 0 };
  for (let i = 0; i < (kit.soldier ?? 0); i++) c.classes.push('rifle');
  c.wood += 30 * (kit.mats ?? 0);
  c.brick += 10 * (kit.mats ?? 0);
  c.metal += 5 * (kit.mats ?? 0);
  c.ammo = (c.ammo ?? 0) + 6 * (kit.crate ?? 0);
  c.food = (c.food ?? 0) + 6 * (kit.crate ?? 0);
  c.med = (c.med ?? 0) + 3 * (kit.crate ?? 0);
  return c;
}

/** Call in one of the air strikes bought for this run. */
export function airstrike(world: World, x: number, y: number): boolean {
  const { state } = world;
  if (!(state.strikes && state.strikes > 0) || state.phase !== 'play') return false;
  state.strikes--;
  for (const z of state.zombies) if (Math.hypot(z.x - x, z.y - y) <= STRIKE.radius) z.hp -= STRIKE.damage;
  for (let i = 0; i < 5; i++) world.fx.blasts.push({ x: x + (i ? Math.cos(i * 1.6) * STRIKE.radius * 0.55 : 0), y: y + (i ? Math.sin(i * 1.6) * STRIKE.radius * 0.55 : 0), t: state.tick + i * 2 });
  alertZombies(world, x, y, 14 * TILE, state.tick + 120); // and everything in earshot comes to look
  log(world, { type: 'strike', level: 'major', x, y, data: { left: state.strikes } });
  return true;
}

export function newWorld(seed: number, opts: NewRunOptions = {}): World {
  const mapKind = opts.mapKind ?? 'grid';
  const ring = opts.ring ?? (mapKind === 'real' ? 0 : COUNTRY_RING);
  const map = generateMap(seed, mapKind, 7, 9, opts.realKey, ring);
  const rng = new Rng(seed);
  const state: WorldState = {
    version: SAVE_VERSION,
    seed,
    mapKind,
    realKey: opts.realKey,
    district: opts.district || undefined,
    holdDays: opts.holdDays,
    dayShift: opts.dayShift || undefined,
    buffs: opts.buffs,
    defence: opts.defence || undefined,
    mods: opts.mods?.length ? [...opts.mods] : undefined,
    factions: opts.factions?.map((f) => ({ ...f })),
    raidHome: opts.raidHome || undefined,
    campaign: opts.campaign,
    ring: ring || undefined,
    carry: withKit(opts.carry, opts.kit),
    strikes: opts.kit?.strike || undefined,
    mastery: opts.mastery || undefined,
    gear: opts.gear && Object.keys(opts.gear).length ? { ...opts.gear } : undefined,
    contract: opts.contract || undefined,
    tick: 0,
    rng: 0,
    nextId: 1,
    phase: 'deploy',
    money: START_MONEY + (opts.bonusMoney ?? 0) + 100 * (opts.buffs?.money ?? 0) + 200 * (opts.kit?.cash ?? 0),
    priority: 'balanced',
    humans: [],
    zombies: [],
    crates: [],
    drops: [],
    stock: map.places.map((p) => initialStock(p.kind, mapKind, rng)),
    marker: null,
    nextSpawn: 0,
    soldiersBought: 0,
    noSoldierSince: -1,
    squads: [],
    base: null,
    barricades: [],
    roster: [],
    auto: opts.auto ?? false,
    classes: opts.classes ?? ['rifle'],
    docXp: opts.docXp,
    docDefault: opts.docDefault,
    upgrades: opts.upgrades ?? {},
    perks: opts.perks ?? {},
    stats: { kills: 0, rescued: 0, soldiersLost: 0, civiliansLost: 0, peakZombies: 0, spent: 0, brutes: 0 },
    log: [],
  };
  const world: World = { state, map, rng, flow: new FlowField(map), fx: emptyFx(), walls: new Map(), territory: new Uint8Array(map.w * map.h) };
  const civilians = CIVILIANS_AT_START + (mapKind === 'suburb' ? 6 : 0) + 3 * perk(opts.perks, 'civilians') + 2 * (opts.buffs?.people ?? 0);
  for (let i = 0; i < civilians; i++) {
    const p = randomWalkablePoint(world);
    state.humans.push(makeHuman(world, 'civilian', p.x, p.y));
  }
  initInfested(world);
  state.rng = rng.state;
  return world;
}

export function loadWorld(state: WorldState): World {
  const map = generateMap(state.seed, state.mapKind ?? 'grid', 7, 9, state.realKey, state.ring ?? 0);
  applyBuilt(map, state);
  // fields added after layer 1 — fill in so older saves keep working
  state.squads ??= [];
  legacyRampart(state);
  state.base ??= null;
  if (state.base) normaliseBase(state.base);
  const needsBlueprints = !!state.base && state.base.blueprints === undefined; // saves from before territories
  if (state.base) state.base.blueprints ??= [];
  state.founding ??= null;
  state.barricades ??= [];
  state.roster ??= state.humans
    .filter((h) => h.kind === 'soldier')
    .map((h) => ({ id: h.id, name: h.name, cls: h.cls ?? 'rifle', kills: h.kills, rescues: 0, landed: 0, died: -1 }));
  // older saves could have people / zombies that walked off the map edge: put them back
  for (const e of [...state.humans, ...state.zombies]) {
    if (walkableAt(map, e.x, e.y)) continue;
    const c = tileCenter(map, nearestWalkable(map, e.x, e.y));
    e.x = e.px = c.x;
    e.y = e.py = c.y;
    if ('path' in e) e.path = [];
  }
  const world: World = {
    state,
    map,
    rng: new Rng(state.rng),
    flow: new FlowField(map),
    fx: emptyFx(),
    walls: new Map(),
    territory: new Uint8Array(map.w * map.h),
  };
  if (state.base) {
    state.base.size = state.base.places!.length;
    if (needsBlueprints) replanWalls(world, true); // saves from before territories: walls go up on the new line
    else rebuildTerritory(world);
  }
  rebuildWalls(world);
  return world;
}

function initialStock(kind: string, mapKind: MapKind, rng: Rng): Stock {
  switch (kind) {
    case 'supermarket':
      return { food: 5, ammo: 0, med: 0 };
    case 'police':
      return { food: 0, ammo: 5, med: 0 };
    case 'hospital':
      return { food: 0, ammo: 0, med: 4 };
    default: {
      // suburb houses are better stocked: they're most of the supply
      const m = mapKind === 'suburb' ? 1.6 : 1;
      return {
        food: rng.next() < 0.5 * m ? 1 : 0,
        ammo: rng.next() < 0.25 * m ? 1 : 0,
        med: rng.next() < 0.2 * m ? 1 : 0,
      };
    }
  }
}

export function makeHuman(world: World, kind: Human['kind'], x: number, y: number, cls: SoldierClass = 'rifle'): Human {
  const { state, rng } = world;
  const used = new Set(state.humans.map((h) => h.name));
  const free = NAMES.filter((n) => !used.has(n));
  const name = free.length ? rng.pick(free) : `${rng.pick(NAMES)}${state.nextId}`;
  return {
    id: state.nextId++,
    kind,
    name,
    x,
    y,
    px: x,
    py: y,
    hp: 1,
    ammo: kind === 'soldier' ? 1 : 0,
    food: kind === 'soldier' ? 1 : 0.6 + rng.next() * 0.4,
    meds: kind === 'soldier' ? upgradedStats(cls, state.upgrades).meds : 0,
    kills: 0,
    cls: kind === 'soldier' ? cls : undefined,
    action: 'idle',
    reason: '',
    need: null,
    scores: {},
    path: [],
    targetPlace: -1,
    targetCrate: -1,
    targetId: -1,
    busy: 0,
    shootCd: 0,
    recruited: false,
    leader: -1,
    wanderCd: 0,
    skill: kind === 'civilian' ? rng.pick(SKILLS) : undefined,
  };
}

/** A trained civilian picks up a rifle (or a medic's bag / an engineer's tools). */
export function promoteToSoldier(world: World, h: Human, cls: SoldierClass) {
  const { state } = world;
  h.kind = 'soldier';
  h.cls = cls;
  h.militia = true;
  h.job = undefined;
  h.trainDone = undefined;
  h.recruited = false;
  h.leader = -1;
  h.ammo = 1;
  h.food = Math.max(h.food, 0.7);
  h.meds = upgradedStats(cls, state.upgrades).meds;
  h.action = 'idle';
  h.reason = '';
  h.path = [];
  h.targetId = -1;
  h.targetPlace = -1;
  h.targetCrate = -1;
  h.shootCd = 0;
  h.busy = 0;
  state.roster.push({ id: h.id, name: h.name, cls, kills: 0, rescues: 0, landed: state.tick, died: -1 });
  log(world, { type: 'trained', level: 'major', who: h.name, x: h.x, y: h.y, data: { cls } });
  // (conscription order: the old hands teach them — they come out with their first stripe)
  if (gear(state, 'conscript')) h.vet = (h.vet ?? 0) + 30;
}

export function addSoldier(world: World, x: number, y: number, cls: SoldierClass): Human {
  const { state } = world;
  const h = makeHuman(world, 'soldier', x, y, cls);
  state.humans.push(h);
  state.roster.push({ id: h.id, name: h.name, cls, kills: 0, rescues: 0, landed: state.tick, died: -1 });
  log(world, { type: 'landed', level: 'major', who: h.name, x, y, data: { cls } });
  return h;
}

function makeZombie(world: World, kind: ZombieKind, x: number, y: number): Zombie {
  // walkers and runners get tougher: 2 hits from day 4, 3 from day 8
  const base = ZOMBIES[kind].hp;
  const day = warDay(world.state);
  const small = kind === 'walker' || kind === 'runner';
  const e = endlessDays(world.state);
  // endless: the small ones take one more hit every 4 days, brutes two more a day
  const hp = (small ? (day >= 8 ? 3 : day >= 4 ? 2 : 1) + Math.floor(e / 4) : base + (kind === 'brute' ? Math.max(0, day - 5) + e * 2 : kind === 'titan' ? siegeNight(world.state) * 6 : kind === 'armored' ? Math.floor(day / 6) + e : kind === 'charger' ? Math.floor(day / 8) + e : 0));
  return { id: world.state.nextId++, kind, x, y, px: x, py: y, hp: e ? Math.round(hp * endlessHp(world.state) * 10) / 10 : hp, atkCd: 0, alertUntil: 0, wx: x, wy: y, lastHitBy: -1 };
}

/** How bad it is here: the city's size (real maps) and how far the campaign has got. */
export const threat = (world: World) => {
  // a dense city's extra dead take a while to find the zone: the map's share builds up over the first 12 days
  const ramp = Math.min(1, world.state.tick / (12 * TICKS_PER_DAY));
  return (1 + (mapThreat(world.map) - 1) * ramp) * Math.min(2.5, 1 + 0.15 * (world.state.district ?? 0)); // +15% per district already held, 2.5× at most
};

/** Buildings the base must hold to free the district: 9 in 10 (a few may be out of reach), 40 at most. */
export const liberateNeed = (world: World) => Math.min(40, Math.ceil(world.map.places.length * 0.9)); // big districts: 40 is plenty

export const LIBERATE_HOLD = TICKS_PER_DAY; // the district must stay clear this long
/** What still stands between the base and a free district: buildings to take, and its own that aren't safe. */
export function liberateLeft(world: World): { buildings: number; unsafe: number } {
  const b = world.state.base;
  if (!b) return { buildings: liberateNeed(world), unsafe: 0 };
  const places = b.places ?? [b.place];
  const unsafe = places.filter((i) => (b.cleared ? (b.cleared[i] ?? 0) < 1 : false) || (world.state.infested?.[i] ?? 0) > 0).length;
  return { buildings: Math.max(0, liberateNeed(world) - places.length), unsafe };
}

const EDGES = new WeakMap<GameMap, number[]>();
/** Walkable tiles on the rim of the map: where the dead walk in from. */
function edgeTiles(map: GameMap) {
  let e = EDGES.get(map);
  if (!e) {
    e = [];
    for (let y = 0; y < map.h; y++)
      for (let x = 0; x < map.w; x++) {
        if (x > 1 && y > 1 && x < map.w - 2 && y < map.h - 2) continue;
        if (walkableTile(map, y * map.w + x)) e.push(y * map.w + x);
      }
    EDGES.set(map, e);
  }
  return e;
}

/**
 * Where on the rim the dead can come in right now: never on the zone's own land, nor within 6 tiles
 * of it (they used to appear inside a base that reached the map's edge). If the zone has taken the
 * whole rim, anywhere on it will have to do.
 */
function openEdge(world: World): number[] {
  const map = world.map;
  const e = edgeTiles(map);
  const mask = world.state.base ? world.territory : undefined;
  if (!mask) return e;
  const R = 6;
  const out = e.filter((t) => {
    const x = t % map.w, y = Math.floor(t / map.w);
    for (let ny = Math.max(0, y - R); ny <= Math.min(map.h - 1, y + R); ny++)
      for (let nx = Math.max(0, x - R); nx <= Math.min(map.w - 1, x + R); nx++) if (mask[ny * map.w + nx]) return false;
    return true;
  });
  return out.length ? out : e;
}

const SIDE = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
/** A stretch of the map's rim for a horde to come in by, and which way that is from the middle. */
function hordeGate(world: World, anchor?: number): { tiles: number[]; side: string; anchor: number } | undefined {
  const { map, rng } = world;
  const e = openEdge(world);
  if (!e.length) return;
  const a = anchor !== undefined && anchor >= 0 ? anchor : e[rng.int(0, e.length)];
  const ax = a % map.w, ay = Math.floor(a / map.w);
  const tiles = e.filter((t) => Math.abs((t % map.w) - ax) + Math.abs(Math.floor(t / map.w) - ay) <= 24);
  const ang = Math.atan2(ax - map.w / 2, -(ay - map.h / 2));
  return { tiles: tiles.length ? tiles : e, side: SIDE[((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8], anchor: a };
}

/** Endless: the road in on the rim whose bearing from the middle of the map is nearest `turn` (radians) round from
 *  the first one's. */
function gateTurned(world: World, anchor: number, turn: number): { tiles: number[]; side: string; anchor: number } | undefined {
  const { map } = world;
  const e = openEdge(world);
  if (!e.length || anchor < 0) return;
  const cx = map.w / 2, cy = map.h / 2;
  const want = Math.atan2(Math.floor(anchor / map.w) - cy, (anchor % map.w) - cx) + turn;
  let best = e[0], bestC = -2;
  for (const t of e) {
    const c = Math.cos(Math.atan2(Math.floor(t / map.w) - cy, (t % map.w) - cx) - want);
    if (c > bestC) (best = t), (bestC = c);
  }
  return hordeGate(world, best);
}
/** A second road in, as far round the rim from the first as there is one. */
function farGate(world: World, anchor: number): { tiles: number[]; side: string; anchor: number } | undefined {
  const { map } = world;
  const e = openEdge(world);
  if (!e.length || anchor < 0) return;
  const ax = anchor % map.w, ay = Math.floor(anchor / map.w);
  let best = e[0], bestD = -1;
  for (const t of e) {
    const d = Math.abs((t % map.w) - ax) + Math.abs(Math.floor(t / map.w) - ay);
    if (d > bestD) (best = t), (bestD = d);
  }
  return hordeGate(world, best);
}

/** The whole rim of the map as one wide gate. */
function rimGate(world: World): { tiles: number[]; side: string; anchor: number } | undefined {
  const e = openEdge(world);
  return e.length ? { tiles: e, side: '', anchor: -1 } : undefined;
}

/** A pack called in from outside (raids): walks in by one road, heading for the zone. Returns its size. */
export function spawnPack(world: World, n0: number): number {
  const n = Math.round(n0 * threat(world));
  const gate = hordeGate(world);
  const day = warDay(world.state);
  for (let i = 0; i < n; i++) spawnAtGate(world, pickKind(world, day, true), gate);
  alertZombies(world, 0, 0, 1e9, world.state.tick + HORDE_DRAW);
  return n;
}

/** One of a horde walks in at the gate (hordes may pass the normal cap). */
function spawnAtGate(world: World, kind: ZombieKind, gate: { tiles: number[] } | undefined, cap0 = WAVE_CAP) {
  if (!gate) return spawnZombie(world, kind, 16, cap0);
  const { state, rng, map } = world;
  const cap = Math.round(cap0 * Math.min(1.5, threat(world)) * Math.min(1.4, endlessFactor(state)));
  if (state.zombies.length >= cap) return;
  const c = tileCenter(map, gate.tiles[rng.int(0, gate.tiles.length)]);
  const z = makeZombie(world, kind, c.x + rng.next() * 8 - 4, c.y + rng.next() * 8 - 4);
  // open country to cross first: the horde keeps its heading until it reaches the town's edge, and only then is
  // on the usual short call (so a town with country round it is attacked much as one without)
  if (map.city) z.alertUntil = Math.max(z.alertUntil, state.tick + HORDE_DRAW + Math.ceil((map.city.x0 * TILE) / Math.max(0.4, ZOMBIES[kind].speed)));
  state.zombies.push(z);
}

/** Full days held since the player chose to carry on after the vaccine (0 when not in endless). */
export function endlessDays(s: WorldState) {
  return s.endless === undefined ? 0 : Math.floor((s.tick - s.endless) / TICKS_PER_DAY) + 1;
}

/** Pin a zombie still for `ticks`, unless it was pinned only just now: after a pin it shrugs off the next ones for
 *  three times as long as the pin lasted. */
export function pin(z: Zombie, tick: number, ticks: number) {
  if ((z.stunFree ?? 0) > tick) return;
  z.stunUntil = tick + ticks;
  z.stunFree = tick + ticks * 4;
}
/** Endless: every horde is 12% bigger than the day before, compounding (×3 by day 10, ×30 by day 30: the map can only
 *  hold so many, the rest queue off the edge all night). Was 15% a day in a straight line: a base with no upgrades still
 *  stood on day 60. */
export const endlessFactor = (s: WorldState) => Math.pow(1.12, endlessDays(s));
/** Endless: the dead move 2% faster every day, up to 1.8× (they used to spend most of the night walking in from the
 *  rim and reach the wall by dawn). */
export const endlessPace = (s: WorldState) => (s.endless === undefined ? 1 : Math.min(1.8, 1 + 0.02 * endlessDays(s)));
/** Endless: the dead themselves get 4% tougher every day, compounding (×2.2 by day 20, ×4.8 by day 40). */
export const endlessHp = (s: WorldState) => Math.pow(1.04, endlessDays(s));

/** Nights of siege so far, tonight included (0 until the base holds the district). */
export function siegeNight(s: WorldState) {
  return s.siege === undefined ? 0 : Math.floor((s.tick - s.siege) / TICKS_PER_DAY) + 1;
}
/** Every third night of a siege the dead come from two sides at once. */
export const greatAssault = (s: WorldState) => siegeNight(s) > 0 && siegeNight(s) % 3 === 0;
/** How much bigger the nightly horde is: endless has its own count (15% a day); a siege before that adds 8% a night. */
export const hordeFactor = (s: WorldState) => (s.endless !== undefined ? endlessFactor(s) : 1 + 0.08 * siegeNight(s));

/** How much harder the dead hit (people and walls) as an endless run or a siege goes on: in endless 5% more a day,
 *  compounding; in a siege 3% more a night; without end. Their numbers stop at what the map can hold; this does not. */
export const waveMight = (s: WorldState) => Math.max(s.endless !== undefined ? Math.pow(1.05, endlessDays(s)) : 1, 1 + 0.03 * siegeNight(s)); // (endless: 5% a day, compounding)

/** After the vaccine: keep the zone going for as long as it lasts. */
/** What a freed district sends on to the next: its 4 best soldiers and a fifth of its stores. */
export function carryFrom(world: World): Carry {
  const s = world.state;
  // veterans who are still alive stay with the column; the best of the rest fill it up to six
  const total = (h: Human) => (h.vet ?? 0) + h.kills;
  const alive = soldiers(s);
  const old = alive.filter((h) => h.vet !== undefined).sort((a, b) => total(b) - total(a));
  const fresh = alive.filter((h) => h.vet === undefined).sort((a, b) => total(b) - total(a));
  const picked = [...old, ...fresh].slice(0, Math.max(4, Math.min(6, old.length + 2)));
  const vets: Vet[] = picked.map((h) => ({ name: h.name, cls: h.cls ?? 'rifle', kills: total(h) }));
  const b = s.base;
  const part = (n: number | undefined, max: number) => Math.min(max, Math.floor((n ?? 0) / 5));
  return { vets, classes: vets.map((v) => v.cls), wood: part(b?.materials, 80), metal: part(b?.metal, 40), brick: part(b?.brick, 40) };
}

export function continueEndless(world: World) {
  const s = world.state;
  if (!(s.won || s.liberated || s.held) || s.endless !== undefined) return;
  s.endless = s.tick;
  s.phase = 'play';
  log(world, { type: 'endless', level: 'major', data: {} });
}

export function randomWalkablePoint(world: World) {
  const { map, rng } = world;
  const c = map.city;
  for (;;) {
    // (in town: survivors, stray dead and supplies turn up in the streets, not out in the open country)
    const i = c ? (c.y0 + rng.int(0, c.y1 - c.y0)) * map.w + c.x0 + rng.int(0, c.x1 - c.x0) : rng.int(0, map.w * map.h);
    if (walkableTile(map, i)) return tileCenter(map, i);
  }
}

// ── helpers ─────────────────────────────────────────────────────────────
// Who is a soldier, who is still wandering the streets, and who has which id get asked for by every unit every
// tick; with hundreds of people that was the sim's biggest cost. The lists are worked out once per tick (and
// again if anyone joins or the list is replaced). Callers must not reorder or change the returned arrays.
interface Roll { src: Human[]; n: number; tick: number; sols: Human[]; strays: Human[]; byId: Map<number, Human>; noSite: number }
const rolls = new WeakMap<WorldState, Roll>();
function roll(s: WorldState): Roll {
  let r = rolls.get(s);
  if (r && r.src === s.humans && r.n === s.humans.length && r.tick === s.tick) return r;
  r = { src: s.humans, n: s.humans.length, tick: s.tick, sols: [], strays: [], byId: new Map(), noSite: 0 };
  for (const h of s.humans) {
    r.byId.set(h.id, h);
    if (h.kind === 'soldier') r.sols.push(h);
    else if (!h.recruited) r.strays.push(h);
    else if (h.job && h.job !== 'build' && h.job !== 'supply' && !(h.site !== undefined && h.site >= 0)) r.noSite++;
  }
  rolls.set(s, r);
  return r;
}
export const soldiers = (s: WorldState) => roll(s).sols;
/** Civilians nobody has taken in yet. */
export const strays = (s: WorldState) => roll(s).strays;
export const humanById = (s: WorldState, id: number | undefined) => (id === undefined ? undefined : roll(s).byId.get(id));
/** Recruited civilians with a trade but no work room (as of the start of this tick). */
export const noSiteCount = (s: WorldState) => roll(s).noSite;
export const classOf = (h: Human) => CLASSES[h.cls ?? 'rifle'];
/** Class stats with the run's medal upgrades applied. */
export const statsOf = (world: World, h: Human) => {
  const st = upgradedStats(h.cls ?? 'rifle', world.state.upgrades);
  // rank: experience tells
  const rank = rankFor(world.state, h);
  st.hit += 0.02 * rank;
  if (h.kind === 'soldier' && traitOf(h) === 'marksman') st.hit += 0.05;
  if (shaken(world.state, h) && !((h.rallyUntil ?? 0) > world.state.tick)) st.hit -= 0.05;
  if (h.kind === 'soldier') st.hit += 0.01 * Math.min(MASTERY_MAX, world.state.mastery ?? 0);
  st.armor = Math.min(0.8, st.armor + 0.04 * rank);
  if (hasMod(world.state, 'fog')) st.range *= 0.75;
  if (h.militia && !world.state.base?.facilities?.includes('range')) st.hit = Math.max(0.2, st.hit - MILITIA_HIT_PENALTY);
  if (hasTech(world, 'powder')) st.hit += 0.05;
  st.hit += 0.02 * (world.state.base?.arms ?? 0);
  if (h.kind === 'soldier' && fused(world.state, 'eagle') && towerAt(world, h)) (st.hit += 0.3), (st.damage += 1);
  if (h.kind === 'soldier') {
    // equipment for one kind of soldier each
    const c = h.cls ?? 'rifle';
    const mk = gear(world.state, 'medkit'), mm = gear(world.state, 'marksman'), sh = gear(world.state, 'shield');
    if (c === 'medic' && mk) (st.healBonus += 0.15 * mk), (st.meds += mk);
    if (c === 'sniper' && mm) (st.range += 0.5 * mm * TILE), (st.damage += mm);
    if (c === 'warrior' && sh) st.armor = Math.min(0.85, st.armor + 0.06 * sh);
  }
  if (h.kind === 'soldier') {
    const s = world.state;
    // pieces of equipment that work on every soldier, and the style sets
    const ec = gear(s, 'elitecorps');
    if (ec) (st.hit += 0.04 * ec), (st.armor = Math.min(0.85, st.armor + 0.06 * ec)), (st.damage += ec >= 4 ? 2 : 1);
    const wc = gear(s, 'warcry');
    if (wc && (h.rallyUntil ?? 0) > s.tick) (st.hit += 0.04 * wc), (st.cooldown = Math.max(2, Math.round(st.cooldown / (1 + 0.05 * wc))));
    const wn = gear(s, 'watchnet');
    if (wn && towerAt(world, h)) st.damage += wn >= 3 ? 2 : 1;
    if ((h.cls ?? 'rifle') === 'warrior' && gear(s, 'chainsaw')) st.damage += gear(s, 'chainsaw');
    if (setOn(s, 'fire')) st.cooldown = Math.max(2, Math.round(st.cooldown / 1.15));
    if (setOn(s, 'elite')) st.damage += 1;
    if (facility(s, 'stealth', 2)) { const m = (s.tick + 480) % 1440; if (m >= 1200 || m < 300) st.hit += 0.15; } // night hawk
  }
  if (h.kind === 'soldier' && world.state.boons) {
    // field upgrades picked in this run
    st.hit += 0.04 * boon(world.state, 'aim');
    const rp = boon(world.state, 'rapid');
    if (rp) st.cooldown = Math.max(2, Math.round(st.cooldown / (1 + 0.08 * rp)));
  }
  if (h.elite) {
    const c = h.cls ?? 'rifle';
    if (c === 'rifle') (st.cooldown = Math.max(2, Math.round(st.cooldown * 0.4))), (st.ammoPerShot *= 0.6), (st.hit -= 0.08);
    else if (c === 'sniper') (st.damage += 3), (st.range += TILE);
    else if (c === 'medic') (st.healBonus += 0.25), (st.hit += 0.1);
    else if (c === 'engineer') (st.repair *= 1.5), (st.damage += 1);
    else if (h.eliteKind === 'axe') st.damage += 2; // two-handed axe: all cut, no cover
    else (st.armor = Math.min(0.85, st.armor + 0.2)), (st.damage += 1); // shield
  }
  if (h.kind === 'soldier') {
    // heavy gear from the armoury: every soldier
    const g = world.state.base?.facilities ?? [];
    if (g.includes('exo')) (st.armor = Math.min(0.85, st.armor + 0.15)), (st.hit += 0.05);
    if (g.includes('mech')) (st.armor = Math.min(0.85, st.armor + 0.25)), (st.damage += 1);
  }
  // laser rifles reach further: everyone with a gun (what the beam does to a line of the dead is in ai.ts `shoot`)
  if (h.kind === 'soldier' && !st.melee && gear(world.state, 'laser')) st.range += 0.5 * gear(world.state, 'laser') * TILE;
  if ((h.cls ?? 'rifle') === 'rifle') {
    // armory research and the armory perk: riflemen only
    const f = world.state.base?.facilities ?? [];
    if (f.includes('armor')) st.armor = Math.min(0.8, st.armor + 0.25);
    if (f.includes('mags')) st.ammoPerShot *= 0.7;
    if (f.includes('ap')) st.damage += 1;
    st.hit += 0.03 * perk(world.state.perks, 'armory');
  }
  return st;
};

export function placeNear(world: World, x: number, y: number, maxTiles = 3): string | undefined {
  let best: string | undefined;
  let bestD = maxTiles * TILE;
  for (const p of world.map.places) {
    if (p.kind === 'house') continue;
    const c = tileCenter(world.map, p.door);
    const d = Math.hypot(c.x - x, c.y - y);
    if (d < bestD) {
      bestD = d;
      best = p.name;
    }
  }
  return best;
}

export function log(world: World, e: Omit<LogEvent, 't'>) {
  if (e.level === 'debug' && !world.debug) return;
  pushLog(world.state.log, { t: world.state.tick, where: e.x !== undefined ? placeNear(world, e.x, e.y!) : undefined, ...e });
}

/** Move straight toward a point, sliding along walls. Returns true when arrived. */
export function moveToward(world: World, e: { x: number; y: number }, tx: number, ty: number, speed: number): boolean {
  const dx = tx - e.x;
  const dy = ty - e.y;
  const d = Math.hypot(dx, dy);
  if (d <= speed) {
    e.x = tx;
    e.y = ty;
    return true;
  }
  const nx = e.x + (dx / d) * speed;
  const ny = e.y + (dy / d) * speed;
  const { map } = world;
  if (walkableAt(map, nx, ny)) {
    e.x = nx;
    e.y = ny;
  } else if (walkableAt(map, nx, e.y)) e.x = nx;
  else if (walkableAt(map, e.x, ny)) e.y = ny;
  return false;
}

/** Walk a tile path. Returns true when the path is finished. */
export function followPath(world: World, h: Human, speed: number): boolean {
  if (!h.path.length) return true;
  const c = tileCenter(world.map, h.path[0]);
  if (moveToward(world, h, c.x, c.y, speed)) h.path.shift();
  return h.path.length === 0;
}

export function pathTo(world: World, h: Human, tile: number) {
  h.path = findPath(world.map, tileIndex(world.map, h.x, h.y), tile);
}

/** A horde on the move keeps its heading this long before stragglers start to drop off. */
// (600 was tried first: with the whole map called in for ten hours every night, eight young bases in 48 fell
// before day 6 against one in 48 under the old homing zombies; 200 brought it back to one to three)
const HORDE_DRAW = 200;

export function alertZombies(world: World, x: number, y: number, radius: number, until: number) {
  for (const z of world.state.zombies) {
    if (Math.abs(z.x - x) < radius && Math.abs(z.y - y) < radius) z.alertUntil = Math.max(z.alertUntil, until);
  }
}

// ── stronghold ──────────────────────────────────────────────────────────
function rebuildWalls(world: World) {
  world.walls.clear();
  for (const b of world.state.barricades) world.walls.set(b.tile, b);
}

/** The owned door closest to this person. */
export function nearestDoor(world: World, h: { x: number; y: number }): number {
  const doors = baseDoors(world);
  let best = doors[0];
  let bd = Infinity;
  for (const d of doors) {
    const c = tileCenter(world.map, d);
    const dist = Math.hypot(c.x - h.x, c.y - h.y);
    if (dist < bd) {
      bd = dist;
      best = d;
    }
  }
  return best;
}

/** Doors of every building the base owns. */
export function baseDoors(world: World): number[] {
  const b = world.state.base;
  if (!b) return [];
  return (b.places ?? [b.place]).map((i) => world.map.places[i].door);
}

/** Inside the base's land (owned blocks + their streets). */
export const insideBase = (world: World, x: number, y: number) => insideTerritory(world, x, y);

/** The building under (or closest to) a tap, if near enough to fortify. */
export function baseCandidate(world: World, x: number, y: number): number {
  let best = -1;
  let bestD = BASE_PICK_RANGE;
  world.map.places.forEach((p, i) => {
    // distance from the tap to the building's rectangle (0 when tapping on it)
    const cx = Math.max(p.x * TILE, Math.min(x, (p.x + p.w) * TILE));
    const cy = Math.max(p.y * TILE, Math.min(y, (p.y + p.h + 1) * TILE)); // +1: include the door row
    const d = Math.hypot(cx - x, cy - y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Re-plan the wall line after the land changed (new base, bought a block). */
export function replanWalls(world: World, prebuilt = false) {
  rebuildTerritory(world);
  const r = planWalls(world, wallMax(world), prebuilt);
  rebuildWalls(world);
  // towers that ended up off the land (old saves) are dropped
  const base = world.state.base!;
  base.towers = (base.towers ?? []).filter((t) => world.territory[t.tile] === 1);
  return r;
}

/** Log a finished piece; announce when the whole wall line is closed. */
export function builtLog(world: World, kind: BuildKind, tile: number, by: string) {
  const c = tileCenter(world.map, tile);
  if (kind === 'farm' || kind === 'workshop' || kind === 'clinic' || kind === 'forge' || kind === 'kiln' || kind === 'refinery' || kind === 'core' || kind === 'turret' || kind === 'tent' || kind === 'depot' || kind === 'nest' || kind === 'armory') {
    log(world, { type: 'built', level: 'major', who: by, x: c.x, y: c.y, data: { project: kind } });
    return;
  }
  if (kind === 'rampart') {
    const left = (world.state.base?.blueprints ?? []).filter((b) => b.kind === 'rampart').length;
    if (left === 0) log(world, { type: 'special', level: 'major', x: c.x, y: c.y, data: { id: 'rampartDone', n: world.state.barricades.filter((w) => w.ramp).length } });
    return;
  }
  if (kind === 'tower') {
    log(world, { type: 'built', level: 'major', who: by, x: c.x, y: c.y, data: { project: 'tower', n: world.state.base?.towers?.length ?? 0 } });
    return;
  }
  log(world, { type: 'wallbuilt', level: 'debug', who: by, x: c.x, y: c.y });
  const left = (world.state.base?.blueprints ?? []).filter((b) => b.kind === 'wall').length;
  if (left === 0) log(world, { type: 'closed', level: 'major', x: c.x, y: c.y, data: { walls: world.state.barricades.length } });
}

/** Start a base at a building. Soldiers found it with bare hands: the walls are blueprints
 *  for the builders. An airdropped base (`prebuilt`) arrives with its walls up. */
export function buildBase(world: World, placeIdx: number, by?: string, prebuilt = false) {
  const { state, map } = world;
  const place = map.places[placeIdx];
  state.base = { place: placeIdx, door: place.door, built: state.tick, places: [placeIdx], cleared: { [placeIdx]: 1 } }; // the founders cleared the ground floor
  if (state.infested) state.infested[placeIdx] = 0;
  normaliseBase(state.base);
  state.base.materials = START_MATERIALS + 8 * perk(state.perks, 'materials');
  state.base.brick = 6 + 2 * perk(state.perks, 'materials'); // enough for the first workplaces
  state.base.metal = 2; // furniture and planks from the building itself
  if (state.buffs) {
    // stations held: their stores are waiting when the base is founded
    state.base.materials += 20 * (state.buffs.wood ?? 0);
    state.base.metal += 8 * (state.buffs.metal ?? 0);
    const st = state.stock[state.base.place];
    st.ammo += 6 * (state.buffs.ammo ?? 0);
    st.med += 4 * (state.buffs.med ?? 0);
  }
  if (state.carry) {
    // campaign: the stores hauled over from the last district
    state.base.materials += state.carry.wood;
    state.base.metal += state.carry.metal;
    state.base.brick += state.carry.brick;
    const st0 = state.stock[state.base.place];
    st0.ammo += state.carry.ammo ?? 0;
    st0.food += state.carry.food ?? 0;
    st0.med += state.carry.med ?? 0;
    state.carry = { ...state.carry, wood: 0, metal: 0, brick: 0, ammo: 0, food: 0, med: 0 };
  }
  state.founding = null;
  state.barricades = [];
  const { added } = replanWalls(world, prebuilt);
  const c = tileCenter(map, place.door);
  log(world, { type: 'base', level: 'major', who: by, x: c.x, y: c.y, data: { place: place.name, walls: added, prebuilt: prebuilt ? 1 : 0 } });
}

// ── player commands ─────────────────────────────────────────────────────
export function deploy(world: World, x: number, y: number, cls: SoldierClass = 'rifle'): boolean {
  const { state, map } = world;
  if (state.phase !== 'deploy') return false;
  const c = tileCenter(map, nearestWalkable(map, x, y));
  addSoldier(world, c.x, c.y, cls);
  // campaign: the veterans land with the first soldier
  const vets = state.carry?.vets;
  (state.carry?.classes ?? []).forEach((v, i) => {
    const h = addSoldier(world, c.x + (world.rng.next() - 0.5) * 12, c.y + (world.rng.next() - 0.5) * 12, vets?.[i]?.cls ?? v);
    const vet = vets?.[i];
    if (!vet) return;
    // a veteran keeps his name and his record
    h.name = vet.name;
    h.vet = vet.kills;
    const r = state.roster.find((x) => x.id === h.id);
    if (r) r.name = vet.name;
  });
  state.phase = 'play';
  // first zombies spawn away from the landing point
  for (let i = 0; i < ZOMBIES_AT_START; i++) spawnZombie(world, 'walker', 18);
  state.nextSpawn = 60;
  state.rng = world.rng.state;
  return true;
}

export function dropPrice(state: WorldState, what: PendingDrop['what'], cls: SoldierClass = 'rifle') {
  const p = what === 'soldier' ? soldierPrice(state, cls) : what === 'base' ? PRICES.base : Math.max(10, PRICES[what] - 10 * perk(state.perks, 'airdrop'));
  const q = hasMod(state, 'dear') && what !== 'base' ? Math.round(p * 1.5) : p;
  return what === 'base' ? q : Math.round(q * Math.max(0.6, 1 - 0.1 * (state.buffs?.drops ?? 0)));
}

export function orderAirdrop(world: World, what: PendingDrop['what'], x: number, y: number, cls: SoldierClass = 'rifle'): boolean {
  const { state, map } = world;
  const price = dropPrice(state, what, cls);
  if (state.phase !== 'play' || state.money < price) return false;
  let drop: PendingDrop;
  if (what === 'base') {
    if (state.base || state.drops.some((d) => d.what === 'base')) return false;
    const place = baseCandidate(world, x, y);
    if (place < 0) return false;
    const c = tileCenter(map, map.places[place].door);
    drop = { at: state.tick + AIRDROP_DELAY * 2, x: c.x, y: c.y, what, place };
  } else {
    const c = tileCenter(map, nearestWalkable(map, x, y));
    drop = { at: state.tick + AIRDROP_DELAY, x: c.x, y: c.y, what, cls: what === 'soldier' ? cls : undefined };
  }
  state.money -= price;
  state.stats.spent += price;
  if (what === 'soldier') state.soldiersBought++;
  state.drops.push(drop);
  return true;
}

export function setMarker(world: World, x: number, y: number) {
  const c = tileCenter(world.map, nearestWalkable(world.map, x, y));
  world.state.marker = { x: c.x, y: c.y };
}

export function clearMarker(world: World) {
  world.state.marker = null;
}

// ── spawning ────────────────────────────────────────────────────────────
function spawnZombie(world: World, kind: ZombieKind, minTilesFromHumans: number, cap0 = MAX_ZOMBIES) {
  // denser cities hold more of the dead at once (up to 1.5× the usual caps)
  const cap = Math.round(cap0 * Math.min(1.5, threat(world)) * Math.min(1.4, endlessFactor(world.state)));
  const { state, rng } = world;
  if (state.zombies.length >= cap) return;
  const minD = minTilesFromHumans * TILE;
  for (let tries = 0; tries < 30; tries++) {
    const p = randomWalkablePoint(world);
    if (state.humans.every((h) => Math.hypot(h.x - p.x, h.y - p.y) > minD)) {
      state.zombies.push(makeZombie(world, kind, p.x + rng.next() * 4 - 2, p.y + rng.next() * 4 - 2));
      return;
    }
  }
  // people everywhere (a zone that covers the map): they come in from outside instead
  const e = openEdge(world);
  if (!e.length) return;
  const c = tileCenter(world.map, e[rng.int(0, e.length)]);
  state.zombies.push(makeZombie(world, kind, c.x, c.y));
}

function runnerChance(day: number) {
  return day >= 2 ? Math.min(0.5, 0.12 * day) : 0;
}

/** Which kind a new zombie is. Brutes from day 3, bombers from day 4. */
function pickKind(world: World, day: number, wave: boolean): ZombieKind {
  // big ones get more common every day
  const r = world.rng.next();
  const brute = (day >= 3 ? Math.min(0.25, 0.02 * day) : 0) * (hasMod(world.state, 'brutes') ? 2 : 1);
  const bomber = (day >= 4 ? Math.min(0.2, 0.02 * day) : 0) * (hasMod(world.state, 'bombers') ? 2 : 1);
  if (r < brute) return 'brute';
  if (r < brute + bomber) return 'bomber';
  // the second tier: armoured dead from day 12 (3% more of the crowd each day, to a third of it), chargers from
  // day 18 (2% a day, to 15%)
  const armored = day >= 12 ? Math.min(0.34, 0.03 * (day - 11)) : 0;
  const charger = day >= 18 ? Math.min(0.15, 0.02 * (day - 17)) : 0;
  if (r < brute + bomber + armored + charger) {
    const k: ZombieKind = r < brute + bomber + charger ? 'charger' : 'armored';
    if (!world.state.tiers?.includes(k)) {
      (world.state.tiers ??= []).push(k);
      log(world, { type: 'tier', level: 'major', data: { kind: k } });
    }
    return k;
  }
  return world.rng.next() < runnerChance(day) + (wave ? 0.1 : 0) + (hasMod(world.state, 'runners') ? 0.25 : 0) ? 'runner' : 'walker';
}

/** Tonight's horde comes on in waves of its own: whatever the map cannot hold at once waits off its edge and walks
 *  in as the ones already here are killed, until dawn. (Before this a late horde of 1,900 was cut to the 590 the map
 *  holds, so nights stopped getting any harder.) */
function feedHorde(world: World) {
  const { state } = world;
  const q = state.hordeQueue;
  if (!q?.length) return;
  const day = warDay(state);
  // the columns take turns, one each, so the first does not fill the map and starve the others
  const gates = q.map((part) => (part.anchor >= 0 ? hordeGate(world, part.anchor) : rimGate(world)));
  let full = false;
  for (let k = 0; k < 600 && !full && q.some((p) => p.left > 0); k++) {
    for (let i = 0; i < q.length && !full; i++) {
      const part = q[i];
      if (part.left <= 0) continue;
      const before = state.zombies.length;
      spawnAtGate(world, pickKind(world, day, true), gates[i]);
      if (state.zombies.length === before) { full = true; break; } // the map is full for now
      const z = state.zombies[state.zombies.length - 1];
      z.alertUntil = Math.max(z.alertUntil, state.tick + HORDE_DRAW);
      part.left--;
    }
  }
  if (q.every((p) => p.left <= 0)) state.hordeQueue = undefined;
}

/** How many walk in with tonight's horde. */
function hordeSize(world: World, day: number): number {
  const { state } = world;
  return Math.round((8 + day * 7) * (day >= 8 ? 0.85 : 1) * (hasMod(state, 'swarm') ? 1.3 : 1) * threat(world) * hordeFactor(state)) + Math.floor(state.humans.filter((h) => h.kind === 'civilian' && h.recruited).length / 6);
}
/** How long before the nightly horde the scouts' report comes in. */
export const HORDE_WARNING = 120;

function spawning(world: World) {
  const { state } = world;
  const day = warDay(state);
  if (state.tick >= state.nextSpawn) {
    spawnZombie(world, pickKind(world, day, false), 14);
    // spawn interval shrinks over time: 45 ticks at start → 9 ticks by ~day 4
    state.nextSpawn = state.tick + Math.max(9, 45 - Math.floor(state.tick / 150));
  }
  // nightly horde at 20:00 game time
  const minuteOfDay = (state.tick + 8 * 60) % TICKS_PER_DAY;
  // two hours' warning: the scouts report where tonight's horde is gathering and roughly how many
  // (the road it will take is fixed now, so the report is true)
  const lead = HORDE_WARNING + 60 * gear(state, 'scope'); // (a scope sees them gathering sooner)
  if (minuteOfDay === 20 * 60 - lead) {
    const gate = day >= 8 ? hordeGate(world) : rimGate(world);
    const est = hordeSize(world, day);
    // siege, every third night: a second column, half as big again, from the far side
    const second = greatAssault(state) && gate ? farGate(world, gate.anchor) : undefined;
    const all = est + (second ? Math.round(est / 2) : 0);
    state.incoming = { at: state.tick + lead, anchor: gate?.anchor ?? -1, side: gate?.side ?? '', n: all, anchor2: second?.anchor, side2: second?.side };
    log(world, { type: 'incoming', level: 'major', data: { n: Math.max(10, Math.round(all / 10) * 10), side: gate?.side ?? '', side2: second?.side ?? '', night: siegeNight(state), hours: lead / 60 } });
  }
  if (state.hordeQueue && minuteOfDay === 6 * 60) state.hordeQueue = undefined; // dawn: whoever had not come yet does not
  else if (state.hordeQueue && state.tick % 20 === 9) {
    feedHorde(world);
    // endless: while the night's horde is coming on, every one of the dead on the map is kept pressing on the zone —
    // they no longer drift off and stand about in the open (a late base used to see 588 tough dead and not lose a wall)
    if (state.endless !== undefined) for (const z of state.zombies) z.alertUntil = Math.max(z.alertUntil, state.tick + HORDE_DRAW);
  }
  if (minuteOfDay === 20 * 60) {
    // a crowded zone is a loud one: every 6 people sheltered draw one more
    // (a horde that walks in together by one road hits harder than one scattered over the city: 15% fewer)
    const n = hordeSize(world, day);
    // the nightly horde may go past the normal cap
    // the first week they drift in from every side (a young base can't take a column yet); after that, one road
    const gate = day >= 8 ? hordeGate(world, state.incoming?.anchor) : rimGate(world);
    state.lastAnchor = (gate as { anchor?: number } | undefined)?.anchor ?? state.lastAnchor;
    const a2 = state.incoming?.anchor2;
    const second = greatAssault(state) ? (a2 !== undefined && a2 >= 0 ? hordeGate(world, a2) : gate ? farGate(world, gate.anchor) : undefined) : undefined;
    state.incoming = undefined;
    // a great assault brings siege giants: one, and one more for every six nights the siege has
    // lasted (first in, before the map's cap on the dead is reached)
    const titans = greatAssault(state) ? 1 + Math.floor(siegeNight(state) / 6) : 0;
    for (let i = 0; i < titans; i++) spawnAtGate(world, 'titan', i % 2 && second ? second : gate);
    let brutes = (Math.floor(day / 2) + endlessDays(state)) * (hasMod(state, 'brutes') ? 2 : 1);
    for (let i = 0; i < brutes; i++) spawnAtGate(world, 'brute', gate);
    // the crowd itself: as many as the map will hold now, the rest waiting their turn (see feedHorde)
    state.hordeQueue = [{ anchor: (gate as { anchor?: number } | undefined)?.anchor ?? -1, left: n }];
    state.waves = (state.waves ?? 0) + 1;
    let extra = 0;
    if (second) {
      extra = Math.round(n / 2);
      state.hordeQueue.push({ anchor: second.anchor, left: extra });
      const more = Math.floor(siegeNight(state) / 3) * (hasMod(state, 'brutes') ? 2 : 1);
      for (let i = 0; i < more; i++) spawnAtGate(world, 'brute', second);
      brutes += more;
    }
    // endless: the dead come at every side at once — from its first day a second column on the far side, from its
    // tenth all four sides; each column is the night's whole count (one road jammed with 600 of them was holding up
    // only a few wall pieces, however big the count grew)
    const ed = endlessDays(state);
    if (ed > 0 && gate) {
      const turns = ed >= 10 ? [Math.PI / 2, Math.PI, -Math.PI / 2] : [Math.PI];
      for (const turn of turns) {
        const g = gateTurned(world, gate.anchor, turn);
        if (!g || state.hordeQueue.some((q) => q.anchor === g.anchor)) continue;
        state.hordeQueue.push({ anchor: g.anchor, left: n });
        for (let i = 0; i < Math.ceil(brutes / 2); i++) spawnAtGate(world, 'brute', g);
      }
    }
    feedHorde(world);
    alertZombies(world, 0, 0, 1e9, state.tick + HORDE_DRAW);
    log(world, { type: 'wave', level: 'major', data: { n: n + extra + brutes + titans, day, w: state.waves, brutes, titans, side: gate?.side ?? '', side2: second?.side ?? '', night: siegeNight(state) } });
  }
  // endless, from the 3rd day: a second pack before dawn
  if (endlessDays(state) >= 3 && minuteOfDay === 3 * 60) {
    const n = Math.round((4 + day * 3) * threat(world) * endlessFactor(state));
    const gate = hordeGate(world);
    for (let i = 0; i < n; i++) spawnAtGate(world, pickKind(world, day, true), gate);
    alertZombies(world, 0, 0, 1e9, state.tick + HORDE_DRAW);
    log(world, { type: 'wave', level: 'major', data: { n, day, brutes: 0, dawn: 1, side: gate?.side ?? '' } });
  }
}

/** New survivors keep turning up: a trickle all day, and a group every morning. */
function survivors(world: World) {
  const { state, rng } = world;
  const day = gameClock(state.tick).day;
  const spawnCiv = (x: number, y: number) => {
    const h = makeHuman(world, 'civilian', x, y);
    // once there is a base, some have heard about it and head there on their own
    if (state.base && rng.next() < 0.2) h.seekBase = true;
    state.humans.push(h);
    return h;
  };
  const safeSpot = () => {
    for (let i = 0; i < 20; i++) {
      const p = randomWalkablePoint(world);
      if (state.zombies.every((z) => Math.hypot(z.x - p.x, z.y - p.y) > 6 * TILE)) return p;
    }
    return randomWalkablePoint(world);
  };
  if (state.tick % 360 === 0) {
    const wandering = state.humans.filter((h) => h.kind === 'civilian' && !h.recruited).length;
    if (wandering < CIVILIANS_WANDERING_MAX) {
      const p = safeSpot();
      spawnCiv(p.x, p.y);
    }
  }
  const minuteOfDay = (state.tick + 8 * 60) % TICKS_PER_DAY;
  if (day >= 2 && minuteOfDay === 6 * 60) {
    const n = Math.min(4, 2 + Math.floor(day / 3));
    const p = safeSpot();
    for (let i = 0; i < n; i++) spawnCiv(p.x + (rng.next() - 0.5) * 10, p.y + (rng.next() - 0.5) * 10);
    log(world, { type: 'survivors', level: 'major', x: p.x, y: p.y, data: { n } });
  }
}

// ── one simulation tick ─────────────────────────────────────────────────
export function step(world: World): void {
  const { state, map, rng } = world;
  if (state.phase !== 'play') return;
  state.tick++;

  if (state.tick % 60 === 0) state.money += REWARD.hourly;
  if (state.tick % 30 === 7) autoCommand(world);
  if (state.tick % TICKS_PER_DAY === 0) restock(world);
  if (state.base) {
    baseTick(world);
    expeditionTick(world);
    eventsTick(world);
    if (holdTick(world) === 'pack') {
      // the cultures draw a pack at the zone, bigger each day
      const dayNow = warDay(state);
      const n = Math.round((4 + dayNow) * threat(world));
      const gate = hordeGate(world);
      for (let i = 0; i < n; i++) spawnAtGate(world, pickKind(world, dayNow, true), gate);
      alertZombies(world, 0, 0, 1e9, state.tick + HORDE_DRAW);
      log(world, { type: 'vaccine', level: 'minor', data: { what: 'pack', n } });
    }
    infestTick(world);
    turretsTick(world);
    tentsTick(world);
    if (state.tick % 5 === 2) soldierFeedTick(world);
    if (state.tick % 10 === 4) fieldCare(world);
    // (a very big zone is re-staffed half as often: handing out three thousand jobs is a tick three times the usual length)
    if (state.tick % (state.humans.length > 1500 ? 60 : 30) === 15) assignJobs(world);
    if (state.tick % 60 === 45) fitOutRooms(world);
    if (state.tick % 240 === 100) advanceTurrets(world);
    if (state.tick % 240 === 160) planDepots(world);
    if (state.tick % 60 === 30) salvageTick(world);
    mortarTick(world);
    airTick(world);
    towerModsTick(world);
    if (state.fires?.length && state.tick % 5 === 1) firesTick(world);
    batteryTick(world);
    if (state.auto && state.tick % 240 === 200) {
      commanderRamparts(world);
      commanderSpecials(world);
      commanderRefits(world);
      commanderTowers(world);
    }
    // heaps settle and rot a little by themselves (one body an hour); burning oil on a rampart eats them away much faster
    if (state.tick % 30 === 11) {
      const oil = hasSpecial(world, 'oil');
      for (const w of state.barricades) if (w.pile) w.pile = Math.max(0, w.pile - (oil && w.ramp ? 1 : state.tick % 60 === 11 ? 1 : 0));
    }
    if ((state.tick + 8 * 60) % TICKS_PER_DAY === 6 * 60) earnDawn(world);
    if (state.tick % 30 === 7) dropOldWalls(world);
    if (state.tick % 240 === 160) commanderBuilds(world, freeRoom(world) >= 0);
    if (state.tick % 30 === 7) fundOrders(world);
    if (state.tick % 30 === 19) reequip(world);
    if (state.tick % 30 === 23) boonTick(world);
    if (state.fusions?.length && state.tick % 10 === 8) fusionTick(world);
    if (state.tick % 10 === 5) stylesTick(world);
    if (state.tick % 10 === 7) doctrineTick(world);
    if (state.sweep) sweepTick(world);
    if (state.tick % 30 === 17) commanderSkill(world);
    // nobody chose a doctrine (the choice is offered on screen at founding): the one used last
    if (!state.doctrine && state.tick - state.base.built >= 120) chooseDoctrine(world, state.docDefault ?? 'tech');
    // field medical kit: every medic patches up the men within two tiles as he goes (late on, nobody waits for a medic
    // to walk over — they mend at the base — so the kit works where the medics are, not only when one is called)
    const mk = gear(state, 'medkit');
    if (mk && state.tick % 10 === 3) {
      const sol = soldiers(state);
      for (const m of sol) {
        if (m.cls !== 'medic' || m.hp <= 0) continue;
        for (const o of sol) if (o.hp > 0 && o.hp < 1 && Math.abs(o.x - m.x) <= 2 * TILE && Math.abs(o.y - m.y) <= 2 * TILE) o.hp = Math.min(1, o.hp + 0.003 * mk);
      }
    }
    if (state.boons?.mend && state.tick % 10 === 6) for (const h of soldiers(state)) if (h.hp < 1 && h.hp > 0 && insideBase(world, h.x, h.y)) h.hp = Math.min(1, h.hp + 0.002 * state.boons.mend);
  }

  landDrops(world);
  spawning(world);
  survivors(world);
  rebuildWalls(world);

  if (state.tick % 5 === 0) {
    // (a sniper on a rooftop post still draws them — to the door under him, where they break in: infest.ts)
    world.flow.build(state.humans.map((h) => tileIndex(map, h.x, h.y)));
  }

  // layer 2: squads re-form every 30 ticks, leaders hand out roles every 10
  if (state.tick % 30 === 1) updateSquads(world);
  if (state.tick % 10 === 0) assignRoles(world);
  if (state.tick % 10 === 5) {
    towerWatch(world);
    wallWatch(world);
  }
  if (state.tick % 20 === 0) shareSupplies(world);

  // a big army thinks a little less often each (every 5 ticks up to 150 soldiers, 7 up to 300, 10 beyond): the
  // deciding is the dearest thing a soldier does, and four hundred of them need not all re-plan twice a second
  const nSol = soldiers(state).length;
  const think = nSol > 300 ? 10 : nSol > 150 ? 7 : 5;
  for (const h of state.humans) {
    h.px = h.x;
    h.py = h.y;
    if (h.kind === 'soldier') {
      // civilians are fed from the group's supplies, so only soldiers get hungry
      h.food = Math.max(0, h.food - FOOD_DECAY);
      if (h.food <= 0) h.hp -= STARVE_DAMAGE;
      if ((state.tick + h.id) % think === 0) decideSoldier(world, h);
      actSoldier(world, h);
    } else {
      actCivilian(world, h);
    }
  }

  for (const z of state.zombies) {
    z.px = z.x;
    z.py = z.y;
    actZombie(world, z);
  }
  separateZombies(world);

  // war for Hong Kong: the zone has stood its ground for the days asked — the station is taken
  if (state.holdDays && !state.held && state.base && state.tick >= state.holdDays * TICKS_PER_DAY && soldiers(state).length > 0) {
    state.held = true;
    if (state.endless === undefined) state.phase = 'over';
    log(world, { type: 'liberated', level: 'major', data: { what: 'held', days: state.holdDays } });
  }
  // the base holds enough of the district, every building of its own is clear on the ground floor with no
  // dead inside, and it stays that way for a full day: the district is free
  // the moment the base holds enough of the district the war turns into a siege: nothing left to take, so the
  // walls become ramparts, kills earn defence points and the dead heap up against the line (fortress.ts)
  if (state.base && state.siege === undefined && state.tick % 60 === 30 && liberateLeft(world).buildings === 0) {
    state.siege = state.tick;
    if (!state.liberated && state.endless === undefined) log(world, { type: 'siege', level: 'major', data: { n: state.base.places!.length } });
  }
  if (state.base && !state.liberated && state.tick % 60 === 30) {
    const left = liberateLeft(world);
    if (left.buildings > 0 || left.unsafe > 0) state.liberateSince = undefined;
    else if (state.liberateSince === undefined) {
      state.liberateSince = state.tick;
      log(world, { type: 'liberated', level: 'major', data: { what: 'hold', hours: LIBERATE_HOLD / 60 } });
    } else if (state.tick - state.liberateSince >= LIBERATE_HOLD) {
      state.liberated = true;
      if (state.endless === undefined) state.phase = 'over';
      log(world, { type: 'liberated', level: 'major', data: { n: state.base.places!.length } });
    }
  }

  resolveDeaths(world);
  state.stats.peakZombies = Math.max(state.stats.peakZombies, state.zombies.length);
  world.fx.shots = world.fx.shots.filter((s) => state.tick - s.t < 3);
  if (world.fx.says.length) world.fx.says = world.fx.says.filter((s) => state.tick - s.t < SAY_TICKS);
  world.fx.blasts = world.fx.blasts.filter((b) => state.tick - b.t < 8);
  if (world.fx.shells.length) world.fx.shells = world.fx.shells.filter((b) => state.tick - b.t < 10);
  if (world.fx.corpses.length > 500 || state.tick % 60 === 0) world.fx.corpses = world.fx.corpses.filter((c) => state.tick - c.t < CORPSE_TICKS).slice(-500);

  // Lose: no soldier on the map and none on the way for 3 game hours.
  // (Followers alone can't fight, so they only buy the player time.)
  const hasSoldier = state.humans.some((h) => h.kind === 'soldier') || awaySoldiers(world) > 0;
  const soldierComing = state.drops.some((d) => d.what === 'soldier');
  if (hasSoldier || soldierComing) state.noSoldierSince = -1;
  else if (state.noSoldierSince < 0) {
    state.noSoldierSince = state.tick;
    log(world, { type: 'nosoldier', level: 'major', data: { hours: NO_SOLDIER_GRACE / 60 } });
  } else if (state.tick - state.noSoldierSince >= NO_SOLDIER_GRACE || !state.humans.some((h) => h.recruited)) {
    state.phase = 'over';
    log(world, { type: 'over', level: 'major', data: { day: gameClock(state.tick).day } });
  }
  // Lose, the other way: the zone is overrun. One soldier or none left, next to nobody behind him, and the dead
  // standing thirty deep inside the walls for a whole day: nothing is coming back from that, and a run must be
  // able to end (a last man the dead could not get at once kept a lost base "alive" for ten days).
  if (state.base && state.phase === 'play' && state.tick % 30 === 13) {
    let sol = 0, civ = 0;
    for (const h of state.humans) h.kind === 'soldier' ? sol++ : h.recruited ? civ++ : 0;
    let inside = 0;
    // (civilians shut indoors do not hold a zone: with the army gone and the dead inside the walls for a day, it has
    // fallen — a late endless base used to sit with 0 soldiers and hundreds hiding indoors for 50 days)
    if (sol <= 2) for (const z of state.zombies) if (z.hp > 0 && insideBase(world, z.x, z.y) && ++inside >= 30) break;
    // (…or there is nobody left to hold: no people at all and the army down to the odd man dropped in — the dead then
    // have no one to come for, and a run with an empty base would never end)
    if (inside < 30 && !(sol <= 2 && civ === 0)) state.overrunSince = undefined;
    else if (state.overrunSince === undefined) state.overrunSince = state.tick;
    else if (state.tick - state.overrunSince >= TICKS_PER_DAY) {
      state.phase = 'over';
      log(world, { type: 'over', level: 'major', data: { day: gameClock(state.tick).day } });
    }
  }
  state.rng = rng.state;
}

export function isNight(tick: number) {
  const m = (tick + 8 * 60) % TICKS_PER_DAY;
  return m >= 20 * 60 || m < 6 * 60;
}

function restock(world: World) {
  world.map.places.forEach((p, i) => {
    const s = world.state.stock[i];
    if (p.kind === 'supermarket') s.food = Math.min(5, s.food + 1);
    if (p.kind === 'police') s.ammo = Math.min(5, s.ammo + 1);
    if (p.kind === 'hospital') s.med = Math.min(4, s.med + 1);
  });
}

function landDrops(world: World) {
  const { state } = world;
  const landing = state.drops.filter((d) => d.at <= state.tick);
  if (!landing.length) return;
  state.drops = state.drops.filter((d) => d.at > state.tick);
  for (const d of landing) {
    if (d.what === 'soldier') {
      const n = state.humans.length;
      addSoldier(world, d.x, d.y, d.cls ?? 'rifle');
      if (d.elite && state.humans.length > n) state.humans[state.humans.length - 1].elite = true;
    }
    else if (d.what === 'base') buildBase(world, d.place!, undefined, true);
    else {
      state.crates.push({ id: state.nextId++, x: d.x, y: d.y, need: d.what, units: CRATE_UNITS });
      log(world, { type: 'airdrop', level: 'minor', x: d.x, y: d.y, data: { need: d.what } });
    }
    alertZombies(world, d.x, d.y, 8 * TILE, state.tick + 80); // planes are loud
  }
}

// ── civilians ───────────────────────────────────────────────────────────
// Position snapshots for the two all-pairs searches (who's the nearest zombie / human). Hundreds of
// people and hundreds of the dead make these the sim's hot spot; flat arrays and squared distances
// give the same answers several times faster. Rebuilt whenever the list they mirror changes.
let zx = new Float64Array(512), zy = new Float64Array(512), zSrc: Zombie[] | null = null, zN = -1, zTick = -1;
function snapZombies(world: World) {
  const zs = world.state.zombies;
  if (zSrc === zs && zN === zs.length && zTick === world.state.tick) return;
  if (zs.length > zx.length) (zx = new Float64Array(zs.length * 2)), (zy = new Float64Array(zs.length * 2));
  for (let i = 0; i < zs.length; i++) (zx[i] = zs[i].x), (zy[i] = zs[i].y);
  (zSrc = zs), (zN = zs.length), (zTick = world.state.tick);
}
/** Nearest zombie to a point (positions as they stood when the humans started acting this tick). */
export function nearestZombie(world: World, x: number, y: number) {
  snapZombies(world);
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < zN; i++) {
    const dx = zx[i] - x, dy = zy[i] - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) (bestD = d), (best = i);
  }
  return best < 0 ? { z: null as Zombie | null, d: Infinity } : { z: world.state.zombies[best] as Zombie | null, d: Math.hypot(zx[best] - x, zy[best] - y) };
}
/**
 * The dead a straight shot from (x1, y1) through (x2, y2) passes on its way out to `reach`, nearest first: those
 * within `half` of the line. One pass over the position snapshot.
 */
export function zombiesOnLine(world: World, x1: number, y1: number, x2: number, y2: number, reach: number, half: number): Zombie[] {
  snapZombies(world);
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const out: { z: Zombie; a: number }[] = [];
  for (let i = 0; i < zN; i++) {
    const dx = zx[i] - x1, dy = zy[i] - y1;
    const a = dx * ux + dy * uy;
    if (a < 0 || a > reach) continue;
    const off = dx * uy - dy * ux;
    if (off > half || off < -half) continue;
    const z = world.state.zombies[i];
    if (z.hp > 0) out.push({ z, a });
  }
  return out.sort((p, q) => p.a - q.a).map((o) => o.z);
}
// ── close-quarters men: who draws the dead onto himself, and where the wall is down ──
let tauntTick = -1, tauntSrc: Human[] | null = null, taunters: Human[] = [];
/** Close-quarters men out on the ground this tick (the dead near one go for him before anyone else). */
function tauntersNow(world: World): Human[] {
  const s = world.state;
  if (tauntTick === s.tick && tauntSrc === s.humans) return taunters;
  taunters = soldiers(s).filter((h) => h.cls === 'warrior' && h.hp > 0);
  (tauntTick = s.tick), (tauntSrc = s.humans);
  return taunters;
}
/** How far a close-quarters man draws the dead onto himself (a shield-bearer further). */
export const tauntReach = (h: Human) => (h.elite && h.eliteKind !== 'axe' ? 4 : 2.5) * TILE;
let gapTick = -1, gapSrc: unknown = null, gaps = new Set<number>();
/** Tiles where the wall line is down right now. */
export function breaches(world: World): Set<number> {
  const s = world.state;
  if (gapTick === s.tick && gapSrc === s.barricades) return gaps;
  gaps = new Set();
  for (const b of s.barricades) if (b.hp <= 0 && !b.old) gaps.add(b.tile);
  (gapTick = s.tick), (gapSrc = s.barricades);
  return gaps;
}
/** Is this close-quarters man standing in a gap in the wall (he is the wall there: bites on him are halved, a shield-bearer's cut to a third)? */
export const holdingGap = (world: World, h: Human) => h.cls === 'warrior' && breaches(world).size > 0 && breaches(world).has(tileIndex(world.map, h.x, h.y));

/** Set the ground alight at a point for `ticks` (a fire already burning within a tile is fed instead). At most 40 burn at once. */
export function lightFire(world: World, x: number, y: number, ticks: number, by: number) {
  const fires = (world.state.fires ??= []);
  const until = world.state.tick + ticks;
  for (const f of fires) {
    if (Math.abs(f.x - x) < TILE && Math.abs(f.y - y) < TILE) {
      f.until = Math.max(f.until, until);
      return;
    }
  }
  // (the fire skill's ring (by −2) has its own 60, so the flamethrowers' patches never burn it away on one side)
  const ring = by === -2, cap = ring ? 60 : 40;
  let n = 0;
  for (const f of fires) if ((f.by === -2) === ring) n++;
  if (n >= cap) fires.splice(fires.findIndex((f) => (f.by === -2) === ring), 1);
  fires.push({ x, y, until, by });
}
/** Every 5 ticks: burning ground takes 1 off everything standing within a tile of it, and the flames show. */
function firesTick(world: World) {
  const { state } = world;
  state.fires = state.fires!.filter((f) => f.until > state.tick);
  for (const f of state.fires) {
    for (const z of zombiesWithin(world, f.x, f.y, TILE)) {
      z.hp -= 1;
      if (z.lastHitBy < 0 || z.hp <= 0) z.lastHitBy = f.by;
    }
    world.fx.burns.push({ x: f.x, y: f.y, t: state.tick });
  }
  if (world.fx.burns.length > 120) world.fx.burns.splice(0, world.fx.burns.length - 120);
}
/** The dead within `r` of a point (one pass over the position snapshot). */
export function zombiesWithin(world: World, x: number, y: number, r: number): Zombie[] {
  snapZombies(world);
  const out: Zombie[] = [];
  const rr = r * r;
  for (let i = 0; i < zN; i++) {
    const dx = zx[i] - x, dy = zy[i] - y;
    if (dx * dx + dy * dy <= rr && world.state.zombies[i].hp > 0) out.push(world.state.zombies[i]);
  }
  return out;
}
let hx = new Float64Array(512), hy = new Float64Array(512), hRef: Human[] = [], hN = 0, hSrc: Human[] | null = null, hLen = -1, hTick = -1;
/** People out on the street (indoors ones are out of the dead's reach), as they stand when the dead start acting. */
/** Tiles of the rooftop sniper posts (null when the base has none). */
function roofPosts(world: World): Set<number> | null {
  const ts = world.state.base?.towers;
  if (!ts?.length) return null;
  let s: Set<number> | null = null;
  for (const t of ts) if (t.nest) (s ??= new Set()).add(t.tile);
  return s;
}
function snapHumans(world: World) {
  const hs = world.state.humans;
  if (hSrc === hs && hLen === hs.length && hTick === world.state.tick) return;
  if (hs.length > hx.length) (hx = new Float64Array(hs.length * 2)), (hy = new Float64Array(hs.length * 2));
  hN = 0;
  hRef.length = 0;
  // (a sniper up on a rooftop post cannot be bitten from the street, so the dead do not try: they used to stand
  // under the post in their hundreds biting at nothing. They still come to his door and break in — infest.ts)
  const up = roofPosts(world);
  for (const h of hs) {
    if (h.inside !== undefined) continue;
    if (up && h.kind === 'soldier' && up.has(tileIndex(world.map, h.x, h.y))) continue;
    (hx[hN] = h.x), (hy[hN] = h.y);
    hRef.push(h);
    hN++;
  }
  (hSrc = hs), (hLen = hs.length), (hTick = world.state.tick);
}

export function recruit(world: World, civ: Human, by: Human) {
  if (civ.recruited) return;
  civ.recruited = true;
  civ.leader = by.id;
  civ.path = [];
  world.state.money += REWARD.rescue;
  world.state.stats.rescued++;
  const r = world.state.roster.find((e) => e.id === by.id);
  if (r) r.rescues++;
  log(world, { type: 'rescued', level: 'major', who: civ.name, x: civ.x, y: civ.y, data: { by: by.name } });
}

function actCivilian(world: World, h: Human) {
  const { state, rng, map } = world;
  // safely indoors where they mean to be: nothing to do this tick
  // (whether it is still the right place is only asked every 8th tick, each on their own beat: with thousands
  // indoors, asking all of them every tick was a tenth of the sim)
  if (h.inside !== undefined && h.recruited && state.base && ((state.tick + h.id) % 8 !== 0 || shelterFor(world, h) === h.inside)) return;
  let { z, d } = nearestZombie(world, h.x, h.y);
  // behind standing walls, zombies outside them aren't scary unless they're right there
  if (z && h.recruited && insideBase(world, h.x, h.y) && !insideBase(world, z.x, z.y) && wallCoverage(world) >= 0.6 && d > 1.5 * TILE) {
    z = null;
    d = Infinity;
  }
  const sols = soldiers(state);

  if (!h.recruited) {
    // a soldier walking past picks them up
    for (const s of sols) {
      if (Math.hypot(s.x - h.x, s.y - h.y) < TILE * 1.2) {
        recruit(world, h, s);
        return;
      }
    }
  }

  // sheltering indoors (work, night, nothing to do): walk to the door, then go in and stay off the street
  if (h.recruited && state.base && !(z && d < 2 * TILE && h.inside === undefined)) {
    const want = shelterFor(world, h);
    if (want < 0) h.inside = undefined;
    else if (h.inside === want) return; // indoors
    else {
      h.inside = undefined;
      const door = map.places[want].door;
      const c = tileCenter(map, door);
      if (Math.hypot(c.x - h.x, c.y - h.y) < 1.2 * TILE && !(world.state.infested?.[want] ?? 0)) {
        h.inside = want;
        h.path = [];
        return;
      }
      // not there yet: indoor workers fall through to the workplace walk below; others walk to the door
      if (!(h.site !== undefined && h.site >= 0)) {
        if (h.path.length === 0 || (state.tick + h.id) % 40 === 0) pathTo(world, h, door);
        followPath(world, h, SPEED.civilian * 1.1);
        return;
      }
    }
  }

  // walking to the base on their own: they join when they get inside the walls
  if (!h.recruited && h.seekBase && state.base && !(z && d < 4 * TILE)) {
    if (insideBase(world, h.x, h.y)) {
      h.recruited = true;
      h.leader = -1;
      h.path = [];
      state.money += ARRIVAL_REWARD;
      state.stats.rescued++;
      log(world, { type: 'arrived', level: 'major', who: h.name, x: h.x, y: h.y });
      return;
    }
    if (h.path.length === 0) pathTo(world, h, nearestDoor(world, h));
    followPath(world, h, SPEED.civilian);
    return;
  }

  if (z && d < 4 * TILE) {
    // run directly away from the closest zombie
    const ax = h.x - z.x;
    const ay = h.y - z.y;
    const len = Math.hypot(ax, ay) || 1;
    moveToward(world, h, h.x + (ax / len) * 20, h.y + (ay / len) * 20, SPEED.civilianFlee);
    h.path = [];
    return;
  }

  // a lookout's alarm close by: drop the work and run for the main building
  if (h.recruited && state.base) {
    const a = nearAlarm(world, h.x, h.y, ALARM_FLEE);
    if (a) {
      const door = tileCenter(map, state.base.door);
      const toDoor = Math.hypot(door.x - h.x, door.y - h.y);
      const alarmToDoor = Math.hypot(door.x - a.x, door.y - a.y);
      // hide at the door unless the alarm is right there; then just move away from it
      if (alarmToDoor > 4 * TILE && toDoor > 1.5 * TILE) {
        if (h.path.length === 0 || (state.tick + h.id) % 20 === 0) pathTo(world, h, state.base.door);
        followPath(world, h, SPEED.civilianFlee);
        h.targetId = -1;
        return;
      }
      if (alarmToDoor <= 4 * TILE) {
        const ax = h.x - a.x;
        const ay = h.y - a.y;
        const len = Math.hypot(ax, ay) || 1;
        moveToward(world, h, h.x + (ax / len) * 20, h.y + (ay / len) * 20, SPEED.civilianFlee);
        h.path = [];
        h.targetId = -1;
        return;
      }
      return; // at the door: wait it out
    }
  }

  // ammo runners: from the stock at the main door out to soldiers and turrets
  if (h.recruited && state.base && h.job === 'supply') {
    const to = runnerStep(world, h);
    if (to) {
      const tile = tileIndex(map, to.x, to.y);
      if (h.path.length === 0 || h.targetId !== tile || (state.tick + h.id) % 20 === 0) {
        h.targetId = tile;
        pathTo(world, h, tile);
      }
      followPath(world, h, SPEED.civilian * 1.25);
    } else h.path = [];
    return;
  }

  if (h.recruited) {
    // builders: walk to the next blueprint or damaged wall and work on it (AoE villagers)
    if (state.base && h.job === 'build') {
      if (h.targetId < 0 || (state.tick + h.id) % 20 === 0) {
        const job = nextJobFor(world, h.x, h.y, wallMax(world), 'civilian', h.targetId);
        if (job && job.tile !== h.targetId) {
          h.targetId = job.tile;
          pathTo(world, h, workSpot(world, job.tile));
        } else if (!job) h.targetId = -1;
      }
      if (h.targetId >= 0) {
        const c = tileCenter(map, workSpot(world, h.targetId));
        if (Math.hypot(c.x - h.x, c.y - h.y) > 1.3 * TILE) {
          if (h.path.length === 0) pathTo(world, h, workSpot(world, h.targetId));
          followPath(world, h, SPEED.civilian * 1.2);
          return;
        }
        const r = workOn(world, h.targetId, state.base.fed === false ? 0.5 : 1, wallMax(world));
        if (r !== 'working') {
          if (r !== 'stopped' && r !== 'repaired') builtLog(world, r, h.targetId, h.name);
          h.targetId = -1;
        }
        return;
      }
    } else if (h.targetId >= 0 && h.kind === 'civilian') h.targetId = -1;

    // workers at a farm / workshop / clinic walk there and stay close by
    if (state.base && h.site !== undefined && h.site >= 0 && h.job !== 'build') {
      const spot = workSpot(world, h.site);
      const c = tileCenter(map, spot);
      const dd = Math.hypot(c.x - h.x, c.y - h.y);
      if (dd > 1.4 * TILE) {
        if (h.path.length === 0 || (state.tick + h.id) % 40 === 0) pathTo(world, h, spot);
        followPath(world, h, SPEED.civilian * 1.1);
      } else if (h.path.length) followPath(world, h, SPEED.civilian * 0.4);
      else if (rng.next() < 0.02) moveToward(world, h, c.x + (rng.next() - 0.5) * TILE * 1.6, c.y + (rng.next() - 0.5) * TILE * 1.6, SPEED.civilian * 0.4);
      return;
    }

    // with a stronghold, followers shelter inside it and work
    if (state.base) {
      if (h.path.length) followPath(world, h, SPEED.civilian * (insideBase(world, h.x, h.y) ? 0.6 : 1.3));
      else if (!insideBase(world, h.x, h.y)) pathTo(world, h, nearestDoor(world, h));
      else if (rng.next() < 0.01) pathTo(world, h, spotInTerritory(world)); // move between work spots
      return;
    }
    let leader = sols.find((s) => s.id === h.leader);
    if (!leader && sols.length) {
      leader = sols.reduce((a, b) => (Math.hypot(a.x - h.x, a.y - h.y) < Math.hypot(b.x - h.x, b.y - h.y) ? a : b));
      h.leader = leader.id;
    }
    if (leader) {
      const dist = Math.hypot(leader.x - h.x, leader.y - h.y);
      if (dist > TILE * 1.6) {
        if (h.path.length === 0 || (state.tick + h.id) % 10 === 0) pathTo(world, h, tileIndex(map, leader.x, leader.y));
        followPath(world, h, SPEED.civilian * 1.3);
      }
      return;
    }
  }

  // wander slowly around the block
  h.wanderCd--;
  if (h.path.length) followPath(world, h, SPEED.civilian * 0.5);
  else if (h.wanderCd <= 0) {
    const t = nearestWalkable(map, h.x + (rng.next() - 0.5) * 8 * TILE, h.y + (rng.next() - 0.5) * 8 * TILE);
    pathTo(world, h, t);
    h.wanderCd = 60 + rng.int(0, 120);
  }
}

// ── zombies ─────────────────────────────────────────────────────────────
/**
 * Zombie step: like moveToward, but a standing barricade on the next tile stops
 * the zombie, and it hits the barricade instead. Humans walk through freely.
 */
function zombieMove(world: World, z: Zombie, tx: number, ty: number, speed: number) {
  if (world.walls.size) {
    const dx = tx - z.x;
    const dy = ty - z.y;
    const d = Math.hypot(dx, dy) || 1;
    const step = Math.min(speed, d);
    const nextTile = tileIndex(world.map, z.x + (dx / d) * (step + 4), z.y + (dy / d) * (step + 4));
    const wall = world.walls.get(nextTile);
    if (wall && wall.hp > 0 && (wall.pile ?? 0) < PILE_CLIMB && tileIndex(world.map, z.x, z.y) !== nextTile) {
      if (z.atkCd === 0) {
        hitWall(world, wall, ZOMBIES[z.kind].wallDamage * waveMight(world.state));
        if (hasSpecial(world, 'oil')) (z.hp -= 1), (z.lastHitBy = TURRET_SHOOTER); // burning oil down the wall
        if (world.state.doctrine === 'fire') { const wc = tileCenter(world.map, wall.tile); trench(world, z, wc.x, wc.y); }
        z.atkCd = ZOMBIE_ATTACK_COOLDOWN;
        if (z.kind === 'bomber') explode(world, z);
      }
      return;
    }
  }
  moveToward(world, z, tx, ty, speed);
}

function hitWall(world: World, wall: Barricade, dmg: number) {
  const was = wall.hp;
  wall.hp = Math.max(0, wall.hp - dmg);
  wall.hitAt = world.state.tick; // the defence call (perk) listens for this
  if (was > 0 && wall.hp === 0) {
    const c = tileCenter(world.map, wall.tile);
    log(world, { type: 'breach', level: 'major', x: c.x, y: c.y });
  }
}

function explode(world: World, z: Zombie) {
  if (z.boom) return;
  z.boom = true;
  z.hp = 0;
  const { state } = world;
  world.fx.blasts.push({ x: z.x, y: z.y, t: state.tick });
  let hurt = 0;
  for (const h of state.humans) {
    if (Math.hypot(h.x - z.x, h.y - z.y) <= BLAST.radius) {
      h.hp -= h.kind === 'soldier' ? BLAST.soldier * (state.base?.facilities?.includes('mech') ? 0.3 : 1) : BLAST.civilian; // (mech armour shrugs most of a blast off)
      hurt++;
    }
  }
  for (const o of state.zombies) {
    if (o !== z && o.hp > 0 && Math.hypot(o.x - z.x, o.y - z.y) <= BLAST.radius) {
      o.hp -= BLAST.zombie;
      if (o.lastHitBy < 0) o.lastHitBy = z.lastHitBy;
    }
  }
  for (const b of state.barricades) {
    const c = tileCenter(world.map, b.tile);
    if (Math.hypot(c.x - z.x, c.y - z.y) <= BLAST.radius + TILE / 2) hitWall(world, b, BLAST.wall);
  }
  for (const t of [...(state.base?.turrets ?? []), ...(state.base?.tents ?? [])]) {
    const c = tileCenter(world.map, t.tile);
    if (Math.hypot(c.x - z.x, c.y - z.y) <= BLAST.radius + TILE / 2) t.hp = Math.max(0, t.hp - BLAST.wall);
  }
  log(world, { type: 'blast', level: hurt ? 'major' : 'minor', x: z.x, y: z.y, data: { hurt } });
}

function actZombie(world: World, z: Zombie) {
  const { state, map, rng, flow } = world;
  if (z.hp <= 0) return;
  const stats = ZOMBIES[z.kind];
  if ((z.stunUntil ?? 0) > state.tick) return; // pinned by a precision shot
  const speed = ((z.acidUntil ?? 0) > state.tick ? 0.72 : 1) * stats.speed * endlessPace(state) * (hasSpecial(world, 'tesla') && nearTower(world, z.x, z.y) ? 0.5 : 1) * ((z.shockUntil ?? 0) > state.tick ? 0.5 : 1);
  if (z.atkCd > 0) z.atkCd--;

  // nearest human
  // (indoors people are out of reach: the dead break in at the door instead — infest.ts)
  snapHumans(world);
  let target: Human | null = null;
  let td = Infinity;
  // (with nobody within four tiles it looks round properly only every fourth tick and keeps to the one it
  // had in between: hundreds of the dead each measuring every living soul every tick is what slows a big town)
  if (z.near !== undefined && (state.tick + z.id) % 4 !== 0) {
    const o = humanById(state, z.near);
    if (o && o.hp > 0 && o.inside === undefined) {
      const d = Math.hypot(o.x - z.x, o.y - z.y);
      if (d >= 4 * TILE) (target = o), (td = d);
    }
  }
  if (!target) {
    let bi = -1, bd = Infinity;
    for (let i = 0; i < hN; i++) {
      const dx = hx[i] - z.x, dy = hy[i] - z.y;
      const d = dx * dx + dy * dy;
      if (d < bd) (bd = d), (bi = i);
    }
    if (bi >= 0) (target = hRef[bi]), (td = Math.sqrt(bd));
    z.near = target?.id;
  }

  // a close-quarters man near by draws it onto himself: it goes for him, not for the wall or the riflemen behind him
  // (giants are not turned)
  let drawnTo = false;
  if (z.kind !== 'titan') {
    const ts = tauntersNow(world);
    if (ts.length && !(target && target.cls === 'warrior' && td <= ZOMBIE_REACH)) {
      let best: Human | null = null, bd = Infinity;
      for (const o of ts) {
        const dx = o.x - z.x, dy = o.y - z.y;
        if (dx > 64 || dx < -64 || dy > 64 || dy < -64) continue;
        const d = Math.hypot(dx, dy);
        if (d <= tauntReach(o) + 0.5 * TILE * gear(state, 'shield') && d < bd) (bd = d), (best = o);
      }
      if (best) (target = best), (td = bd), (drawnTo = true);
    }
  }

  // a turret right here and nobody closer: tear it up
  const tur = structureInReach(world, z.x, z.y, TILE * 0.9);
  if (tur && !(target && td <= ZOMBIE_REACH)) {
    if (z.atkCd === 0) {
      if (z.kind === 'bomber') {
        explode(world, z);
        return;
      }
      tur.obj.hp = Math.max(0, tur.obj.hp - stats.wallDamage);
      z.atkCd = ZOMBIE_ATTACK_COOLDOWN;
      if (tur.obj.hp === 0) {
        const c = tileCenter(map, tur.obj.tile);
        log(world, { type: 'turretdown', level: 'major', x: c.x, y: c.y, data: { what: tur.what } });
      }
    }
    return;
  }

  if (target && (td < TILE * 1.5 || drawnTo)) {
    if (td > ZOMBIE_REACH * 0.7) zombieMove(world, z, target.x, target.y, speed);
    if (td <= ZOMBIE_REACH && z.atkCd === 0) {
      if (z.kind === 'bomber') {
        explode(world, z);
        return;
      }
      const bite = target.kind === 'soldier' ? stats.bite.soldier : stats.bite.civilian;
      const armor = target.kind === 'soldier' ? statsOf(world, target).armor : 0;
      // up on a tower is harder to reach (lookout perk: even more); defenders answering a call are braced (defence perk)
      const onTower = target.kind === 'soldier' && towerAt(world, target);
      const towerCut = onTower ? (onTower.nest ? 0 : 0.5 * (1 - 0.1 * perk(state.perks, 'lookout'))) : target.kind === 'soldier' && onRampart(world, target) ? 0.5 : 1; // a rooftop nest is out of reach; the rampart halves it
      const braced = target.kind === 'soldier' && target.action === 'alarm' ? 1 - 0.12 * perk(state.perks, 'defence') : 1;
      const plated = (target.kind === 'soldier' ? (1 / (1 + 0.06 * (state.base?.plate ?? 0))) * (1 - 0.08 * boon(state, 'hide')) : 1) * (holdingGap(world, target) ? (target.elite && target.eliteKind !== 'axe' ? 0.35 : 0.5) : 1) * (fused(state, 'mountain') && target.kind === 'soldier' && (onRampart(world, target) || holdingGap(world, target)) ? 0.5 : 1) * (fused(state, 'bulwark') && target.cls === 'warrior' ? 0.3 : 1) * (setOn(state, 'melee') && target.cls === 'warrior' ? 0.7 : 1);
      target.hp -= bite * towerCut * braced * (1 - armor) * plated * waveMight(state);
      z.atkCd = ZOMBIE_ATTACK_COOLDOWN;
    }
    return;
  }

  // a decoy tower's noise: it goes for the sound (and the wall in the way) unless someone living is right there
  if ((z.lureUntil ?? 0) > state.tick && !(target && td < 2.5 * TILE)) {
    z.hunting = true;
    zombieMove(world, z, z.lx!, z.ly!, speed);
    return;
  }

  // The dead have no plan. One only heads for the living when it can smell them (a few tiles), is
  // inside the din of the zone (the more people, the further it carries), has just heard a noise —
  // or is tagging along behind others that are. Everything else stands about and drifts.
  const here = tileIndex(map, z.x, z.y);
  const fd = flow.dist[here];
  z.hunting = false;
  // down on a kill: it stays there unless something living is right on top of it
  if ((z.feedUntil ?? 0) > state.tick && !(target && td < 2.5 * TILE)) return;
  const smell = fd >= 0 && fd <= SMELL_TILES;
  const din = fd >= 0 && inZoneDin(world, z.x, z.y);
  let drawn = smell || din || z.alertUntil > state.tick;
  if (!drawn && (state.tick + z.id) % 20 === 0) {
    // the herd: if one close by is on the move, follow it
    for (const o of state.zombies) {
      if (!o.hunting || o === z) continue;
      if (Math.abs(o.x - z.x) < 4 * TILE && Math.abs(o.y - z.y) < 4 * TILE) {
        z.alertUntil = state.tick + 150;
        drawn = true;
        break;
      }
    }
  }
  // …and attention wanders: one only following a noise (nothing to smell, outside the din) may lose the thread
  if (drawn && !smell && !din && (state.tick + z.id) % 30 === 0 && rng.next() < 0.04) {
    z.alertUntil = 0;
    drawn = false;
  }
  if (drawn && fd >= 0) {
    z.hunting = true;
    // a shambling gait: now and then it just stops and sways (not once the prey is close)
    if (fd > 3 && z.kind !== 'runner' && rng.next() < 0.12) return;
    const n = flow.next(here);
    if (n >= 0) {
      const c = tileCenter(map, n);
      zombieMove(world, z, c.x, c.y, speed);
      return;
    }
  }

  // nothing to go for: mostly it stands; sometimes it drifts a little way
  if ((z.idleUntil ?? 0) > state.tick) return;
  if (moveToward(world, z, z.wx, z.wy, speed * 0.35)) {
    z.idleUntil = state.tick + 40 + rng.int(0, 160);
    const t = nearestWalkable(map, z.x + (rng.next() - 0.5) * 5 * TILE, z.y + (rng.next() - 0.5) * 5 * TILE);
    const c = tileCenter(map, t);
    z.wx = c.x + (rng.next() - 0.5) * 8;
    z.wy = c.y + (rng.next() - 0.5) * 8;
  }
}

/** How far the dead can smell the living along the streets, in tiles. */
const SMELL_TILES = 8;
/**
 * The din of the zone: people talking, hammering, engines. It carries further the more people live
 * there, and the dead inside its reach drift towards it. (Tiles, measured from the main building.)
 */
export function zoneDin(world: World): number {
  const s = world.state;
  if (!s.base) return 0;
  const people = s.humans.length;
  // (a small camp is quiet: about 13 tiles at 20 people, 22 at 100, 34 at 300)
  return Math.min(40, 6 + 1.6 * Math.sqrt(people));
}
function inZoneDin(world: World, x: number, y: number): boolean {
  const b = world.state.base;
  if (!b) return false;
  const c = tileCenter(world.map, b.door);
  const r = zoneDin(world) * TILE * dinFactor(world.state);
  return (c.x - x) * (c.x - x) + (c.y - y) * (c.y - y) <= r * r;
}

/** Push overlapping zombies apart (spatial hash, so it stays cheap at 300). */
function separateZombies(world: World) {
  const cell = 12;
  const grid = new Map<number, Zombie[]>();
  const key = (x: number, y: number) => Math.floor(x / cell) * 4096 + Math.floor(y / cell);
  for (const z of world.state.zombies) {
    const k = key(z.x, z.y);
    let b = grid.get(k);
    if (!b) grid.set(k, (b = []));
    b.push(z);
  }
  const { map } = world;
  for (const z of world.state.zombies) {
    const cx = Math.floor(z.x / cell);
    const cy = Math.floor(z.y / cell);
    const rz = ZOMBIES[z.kind].radius;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const b = grid.get((cx + dx) * 4096 + cy + dy);
        if (!b) continue;
        for (const o of b) {
          if (o === z) continue;
          const ox = z.x - o.x;
          const oy = z.y - o.y;
          const d = Math.hypot(ox, oy);
          const min = rz + ZOMBIES[o.kind].radius - 1.4;
          if (d > 0 && d < min) {
            // brutes shove smaller zombies aside, not the other way round
            const push = (min - d) * (z.kind === 'titan' ? 0 : z.kind === 'brute' ? 0.05 : 0.25);
            const nx = z.x + (ox / d) * push;
            const ny = z.y + (oy / d) * push;
            if (walkableAt(map, nx, ny) && !world.walls.get(tileIndex(map, nx, ny))?.hp) {
              z.x = nx;
              z.y = ny;
            }
          }
        }
      }
    }
  }
}

// ── deaths ──────────────────────────────────────────────────────────────
function resolveDeaths(world: World) {
  const { state } = world;
  // bombers that were shot still go off (and can take others with them)
  for (const z of state.zombies) if (z.kind === 'bomber' && z.hp <= 0 && !z.boom) explode(world, z);

  const deadZ = state.zombies.filter((z) => z.hp <= 0);
  if (deadZ.length) {
    state.zombies = state.zombies.filter((z) => z.hp > 0);
    for (const z of deadZ) {
      world.fx.corpses.push({ x: z.x, y: z.y, t: state.tick, big: z.kind === 'brute' || z.kind === 'titan' });
      heapAgainstWall(world, z);
      if (state.doctrine === 'magic') raiseThrall(world, z);
      else if (state.doctrine === 'bio') acidBurst(world, z);
      if (z.lastHitBy === TURRET_SHOOTER) {
        state.money += ZOMBIES[z.kind].reward;
        state.stats.kills++;
        earnKill(world, z.kind);
        continue;
      }
      const killer = state.humans.find((h) => h.id === z.lastHitBy);
      if (!killer) continue; // blown up by its own blast with no help: no reward
      state.money += ZOMBIES[z.kind].reward;
      state.stats.kills++;
      earnKill(world, z.kind);
      if (z.kind === 'brute') {
        state.stats.brutes = (state.stats.brutes ?? 0) + 1;
        log(world, { type: 'brute', level: 'major', who: killer.name, x: z.x, y: z.y });
      }
      killer.kills++;
      const r = state.roster.find((e) => e.id === killer.id);
      if (r) r.kills = killer.kills;
      if ([10, 25, 50, 100, 200, 500].includes(killer.kills)) {
        log(world, { type: 'kills', level: 'major', who: killer.name, x: killer.x, y: killer.y, data: { n: killer.kills } });
      }
    }
  }

  // 🩸 blood bank: a fallen soldier may be pulled through
  const bb = gear(state, 'bloodbank');
  if (bb) for (const h of state.humans) if (h.kind === 'soldier' && h.hp <= 0 && world.rng.next() < 0.08 * bb) h.hp = 0.25;
  // ⚡ fusion: the first soldier to fall is shocked back onto his feet (once every 300 ticks)
  if (fused(state, 'defib') && state.tick - (state.defibAt ?? -999) >= 300) {
    const down = state.humans.find((h) => h.kind === 'soldier' && h.hp <= 0);
    if (down) {
      down.hp = 0.3;
      state.defibAt = state.tick;
      say(world, down, ['仲未死得！']);
    }
  }
  const deadH = state.humans.filter((h) => h.hp <= 0);
  if (!deadH.length) return;
  state.humans = state.humans.filter((h) => h.hp > 0);
  for (const h of deadH) {
    // those who saw a soldier go down are shaken (the steady ones aren't; the brave shake it off sooner; a leader close by steadies the rest)
    if (h.kind === 'soldier') {
      for (const o of state.humans) {
        if (o.kind !== 'soldier' || o.hp <= 0 || Math.abs(o.x - h.x) > 8 * TILE || Math.abs(o.y - h.y) > 8 * TILE) continue;
        const tr = traitOf(o);
        if (tr === 'steady' || gear(state, 'bloodbank')) continue; // (a blood bank behind them: they keep their nerve)
        o.shakenUntil = state.tick + (tr === 'brave' ? 40 : 90);
        say(world, o, [`${h.name}！`, '唔好呀…', '佢冇咗…頂住！', '醫護兵！']);
      }
    }
    // the ones that brought him down stay on the body a while
    if (h.food > 0) for (const z of state.zombies) if (Math.abs(z.x - h.x) < 2 * TILE && Math.abs(z.y - h.y) < 2 * TILE) z.feedUntil = state.tick + 90;
    if (h.kind === 'soldier') {
      state.stats.soldiersLost++;
      const r = state.roster.find((e) => e.id === h.id);
      if (r) r.died = state.tick;
    } else state.stats.civiliansLost++;
    const starved = h.food <= 0;
    log(world, {
      type: 'died',
      level: h.kind === 'soldier' || h.recruited ? 'major' : 'minor',
      who: h.name,
      x: h.x,
      y: h.y,
      data: { kind: h.kind, kills: h.kills, cause: starved ? 'starved' : 'bitten' },
    });
    // the bitten rise again — soldiers always, civilians 40% of the time
    if (!starved && (h.kind === 'soldier' || world.rng.next() < 0.4)) {
      state.zombies.push(makeZombie(world, 'walker', h.x, h.y));
    }
    // followers of a dead soldier look for a new leader
    for (const f of state.humans) if (f.leader === h.id) f.leader = -1;
  }
}

// ── clock ───────────────────────────────────────────────────────────────
export function gameClock(tick: number): { day: number; hh: string; mm: string } {
  const minutes = tick * GAME_MINUTES_PER_TICK + 8 * 60; // run starts day 1, 08:00
  const day = Math.floor(minutes / 1440) + 1;
  const m = minutes % 1440;
  return { day, hh: String(Math.floor(m / 60)).padStart(2, '0'), mm: String(m % 60).padStart(2, '0') };
}
