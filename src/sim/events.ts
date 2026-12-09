// Radio events and the other survivor groups (Infection Free Zone has both: traders, groups asking
// to join, hostile bands). Every day or two a message comes in over the radio with a choice to
// make. Each run meets the same four groups, but how they feel about the zone starts differently
// and moves with every choice — so no two runs go the same way. The commander can take the calls
// himself (the player hands them over), and an unanswered call is settled after a few hours.
import type { World } from './world';
import { log, makeHuman, addSoldier, gameClock, isNight, spawnPack, TICKS_PER_DAY } from './world';
import { tileCenter } from './nav';
import { addResearch } from './research';
import { soldiersWanted, stockCap } from './base';

export type FactionKind = 'traders' | 'survivors' | 'raiders' | 'army';
export interface Faction {
  kind: FactionKind;
  name: string;
  rel: number; // −100 (at war) … 100 (allies)
  met: boolean;
}

export type EventKind = 'trade' | 'refugees' | 'distress' | 'tribute' | 'raid' | 'airdrop' | 'scientist' | 'merc' | 'gift';
export interface RadioEvent {
  kind: EventKind;
  faction: number;
  tick: number;
  n: number; // people / amount, by kind
  cost: number; // wood / food / metal asked, by kind
}

export interface Choice {
  label: string;
  note?: string; // why it can't be picked
  ok: boolean;
}

export const EVENT_WAIT = 4 * 60; // an unanswered call is settled by the commander after this long
const NAMES: Record<FactionKind, string[]> = {
  traders: ['九龍商隊', '維港船隊', '廟街行商'],
  survivors: ['獅子山營', '城門水塘營', '大帽山村'],
  raiders: ['黑旗幫', '鐵鏈黨', '夜鴉'],
  army: ['機場守軍', '昂船洲守軍', '石崗守軍'],
};
export const FACTION_ICON: Record<FactionKind, string> = { traders: '🛒', survivors: '🏕', raiders: '☠️', army: '🪖' };

const clamp = (v: number) => Math.max(-100, Math.min(100, Math.round(v)));
export const mood = (rel: number) => (rel >= 50 ? '盟友' : rel >= 15 ? '友善' : rel > -15 ? '中立' : rel > -50 ? '敵視' : '死敵');

function ensureFactions(world: World): Faction[] {
  const { state, rng } = world;
  if (!state.factions) {
    const pick = (k: FactionKind) => NAMES[k][rng.int(0, NAMES[k].length)];
    state.factions = [
      { kind: 'traders', name: pick('traders'), rel: rng.int(0, 31), met: false },
      { kind: 'survivors', name: pick('survivors'), rel: rng.int(-10, 31), met: false },
      { kind: 'raiders', name: pick('raiders'), rel: rng.int(-45, -9), met: false },
      { kind: 'army', name: pick('army'), rel: rng.int(-5, 26), met: false },
    ];
  }
  return state.factions;
}

const stockOf = (world: World) => world.state.stock[world.state.base!.place];
const civs = (world: World) => world.state.humans.filter((h) => h.kind === 'civilian' && h.recruited).length;

/** What the message says. */
export function eventText(world: World, ev: RadioEvent): { title: string; text: string } {
  const f = ensureFactions(world)[ev.faction];
  const who = `${FACTION_ICON[f.kind]} ${f.name}（${mood(f.rel)}）`;
  switch (ev.kind) {
    case 'trade':
      return { title: '📻 商隊經過', text: `${who}：「有木就有得傾。${ev.cost} 份木換 ${ev.n} 份貨，你揀。」` };
    case 'refugees':
      return { title: '📻 有人想加入', text: `${who}有 ${ev.n} 個人行到嚟門口，想入嚟住。有人包住手臂，唔知係咪畀咬過。` };
    case 'distress':
      return { title: '📻 求救訊號', text: `${who}：「我哋畀喪屍圍住，喺地圖外面唔遠，頂唔到幾耐！」派 2 個兵去要用彈藥，仲可能有人受傷。` };
    case 'tribute':
      return { title: '📻 勒索', text: `${who}：「呢區係我哋睇嘅。交 ${ev.cost} 份木同 ${ev.n} 份糧，大家相安無事。唔交？今晚你就知。」` };
    case 'raid':
      return { title: '📻 夜襲', text: `${who}趁夜炸開咗你幾段路障，仲引咗一群喪屍過嚟。` };
    case 'airdrop':
      return { title: '📻 軍方補給', text: `${who}：「我哋有架直升機經過你嗰區，可以掟一箱落嚟。要咩？」` };
    case 'scientist':
      return { title: '📻 一個研究員', text: `${who}有個以前喺大學做病毒研究嘅人想搬過嚟，帶埋佢啲筆記。佢要 ${ev.cost} 份糧做安家費。` };
    case 'merc':
      return { title: '📻 有人搵工', text: `${who}：「我有個老兵想轉地方。${ev.cost} 份金屬，佢聽日就到。」` };
    case 'gift':
      return { title: '📻 盟友送禮', text: `${who}：「多謝你哋之前幫手。呢啲嘢你哋用得著。」` };
  }
}

/** The answers on offer (the first that is `ok` is never worse than doing nothing). */
export function eventChoices(world: World, ev: RadioEvent): Choice[] {
  const base = world.state.base!;
  const st = stockOf(world);
  const wood = base.materials ?? 0;
  const can = (ok: boolean, note: string) => ({ ok, note: ok ? undefined : note });
  switch (ev.kind) {
    case 'trade':
      return [
        { label: `🔫 換 ${ev.n} 份彈藥`, ...can(wood >= ev.cost, `木唔夠（要 ${ev.cost}）`) },
        { label: `💊 換 ${ev.n} 份藥`, ...can(wood >= ev.cost, `木唔夠（要 ${ev.cost}）`) },
        { label: `🔩 換 ${ev.n} 份金屬`, ...can(wood >= ev.cost, `木唔夠（要 ${ev.cost}）`) },
        { label: '唔使喇', ok: true },
      ];
    case 'refugees':
      return [
        { label: `🙋 全部收留（${ev.n} 人，有風險）`, ok: true },
        { label: `🩺 只收睇落冇事嘅（${Math.ceil(ev.n / 2)} 人）`, ok: true },
        { label: '🚫 唔收', ok: true },
      ];
    case 'distress': {
      const fit = world.state.humans.filter((s) => s.kind === 'soldier' && s.hp > 0.6 && s.ammo > 0.4).length;
      return [
        { label: '🚑 派 2 個兵去救', ...can(fit >= 3, '要有 3 個夠血夠彈嘅兵（留一個睇門口）') },
        { label: '📻 唔理', ok: true },
      ];
    }
    case 'tribute':
      return [
        { label: `💰 交（🪵${ev.cost} + 🍞${ev.n}）`, ...can(wood >= ev.cost && st.food >= ev.n, '嘢唔夠交') },
        { label: '✊ 唔交', ok: true },
      ];
    case 'airdrop':
      return [
        { label: '🔫 彈藥 ×6', ok: true },
        { label: '💊 藥 ×6', ok: true },
        { label: '🍞 糧 ×8', ok: true },
      ];
    case 'scientist':
      return [
        { label: `🔬 請佢過嚟（🍞${ev.cost}）`, ...can(st.food >= ev.cost, `糧唔夠（要 ${ev.cost}）`) },
        { label: '唔使喇', ok: true },
      ];
    case 'merc':
      return [
        { label: `🪖 請佢（🔩${ev.cost}）`, ...can((base.metal ?? 0) >= ev.cost, `金屬唔夠（要 ${ev.cost}）`) },
        { label: '唔使喇', ok: true },
      ];
    case 'raid':
    case 'gift':
      return [{ label: '知道', ok: true }];
  }
}

/**
 * What the commander would answer. He weighs how strong the zone is (soldiers against what the land
 * needs, walls standing, the dead nearby), what the stores are shortest of, and what the group will
 * think of it afterwards.
 */
export function commanderPick(world: World, ev: RadioEvent): number {
  const { state } = world;
  const base = state.base!;
  const st = stockOf(world);
  const cap = stockCap(world);
  const ch = eventChoices(world, ev);
  const wood = base.materials ?? 0;
  const f = ensureFactions(world)[ev.faction];
  const sols = state.humans.filter((h) => h.kind === 'soldier');
  const fit = sols.filter((s) => s.hp > 0.6 && s.ammo > 0.4).length;
  const short = soldiersWanted(world) - sols.length; // > 0: fewer soldiers than the land needs
  const breached = state.barricades.some((b) => b.hp <= 0);
  const door = tileCenter(world.map, base.door);
  const deadNear = state.zombies.filter((z) => Math.hypot(z.x - door.x, z.y - door.y) < 14 * 16).length;
  const strong = short <= 0 && !breached;
  switch (ev.kind) {
    case 'trade': {
      // with wood to spare, buy whatever the stores are shortest of; metal when a plan is waiting on it
      if (wood < ev.cost * 2) return 3;
      const ammo = st.ammo / cap.ammo, med = st.med / cap.med;
      if ((base.metal ?? 0) < 8) return 2;
      if (Math.min(ammo, med) > 0.8) return wood >= ev.cost * 6 ? 2 : 3; // full up: metal if rolling in wood, else keep it
      return ammo <= med ? 0 : 1;
    }
    case 'refugees': {
      // people are worth having while there is food; the risk of one of them turning indoors is only
      // worth running with soldiers at hand to deal with it
      const fed = Math.min(st.food, cap.food) >= 2 + civs(world) / 6; // (against the reserve aimed for, as when taking people in for food)
      if (!fed) return st.food >= 1 ? 1 : 2;
      return fit >= 3 || gameClock(state.tick).day < 4 ? 0 : 1;
    }
    case 'distress':
      // only from a position of strength: daylight, walls whole, the dead not at the door, soldiers to spare
      return ch[0].ok && !isNight(state.tick) && !breached && deadNear < 12 && fit >= 5 ? 0 : 1;
    case 'tribute':
      // pay when it is cheap for us, or when we could not take the raid; a strong zone short of wood tells them where to go
      if (!ch[0].ok) return 1;
      if (wood >= ev.cost * 2) return 0;
      return strong ? 1 : 0;
    case 'airdrop': {
      const r = [st.ammo / cap.ammo, st.med / cap.med, st.food / cap.food];
      return r.indexOf(Math.min(...r));
    }
    case 'scientist':
      return ch[0].ok && st.food >= ev.cost + 2 ? 0 : 1;
    case 'merc':
      // a rifle for hire is worth the metal when the zone is short of soldiers, or has metal lying about
      return ch[0].ok && (short > 0 ? (base.metal ?? 0) >= ev.cost : (base.metal ?? 0) >= ev.cost * 3) ? 0 : 1;
    default:
      void f;
      return 0;
  }
}

function join(world: World, n: number) {
  const { state, rng } = world;
  const door = tileCenter(world.map, state.base!.door);
  for (let i = 0; i < n; i++) {
    const c = makeHuman(world, 'civilian', door.x + (rng.next() - 0.5) * 14, door.y + (rng.next() - 0.5) * 14);
    c.recruited = true;
    c.leader = -1;
    state.humans.push(c);
  }
}

/** The raiders make good on a threat: walls down and the dead called in. */
function raid(world: World) {
  const { state, rng } = world;
  const up = state.barricades.filter((b) => b.hp > 0);
  const n = Math.min(up.length, 2 + rng.int(0, 2));
  for (let i = 0; i < n; i++) up.splice(rng.int(0, up.length), 1)[0].hp = 0;
  const pack = spawnPack(world, 6 + gameClock(state.tick).day);
  return { walls: n, pack };
}

/** Answer the call (the player's tap, the commander, or the timeout). */
export function chooseEvent(world: World, pick: number) {
  const { state, rng } = world;
  const ev = state.event;
  const base = state.base;
  if (!ev || !base) return;
  const f = ensureFactions(world)[ev.faction];
  const ch = eventChoices(world, ev);
  if (!ch[pick]?.ok) pick = ch.length - 1; // can't afford it after all: the last answer is always "no"
  const st = stockOf(world);
  const data: Record<string, string | number> = { kind: ev.kind, who: f.name, pick };
  switch (ev.kind) {
    case 'trade':
      if (pick < 3) {
        base.materials! -= ev.cost;
        if (pick === 0) st.ammo += ev.n;
        else if (pick === 1) st.med += ev.n;
        else base.metal = (base.metal ?? 0) + ev.n;
        f.rel = clamp(f.rel + 6);
      }
      break;
    case 'refugees': {
      const n = pick === 0 ? ev.n : pick === 1 ? Math.ceil(ev.n / 2) : 0;
      if (n) join(world, n);
      // taking everyone in: one in four times somebody was bitten, and turns inside the main building
      if (pick === 0 && gameClock(state.tick).day >= 4 && rng.next() < 0.25) {
        const k = 1 + rng.int(0, 2);
        state.infested ??= [];
        state.infested[base.place] = (state.infested[base.place] ?? 0) + k;
        data.bitten = k;
      }
      f.rel = clamp(f.rel + (pick === 0 ? 15 : pick === 1 ? 4 : -15));
      data.n = n;
      break;
    }
    case 'distress':
      if (pick === 0) {
        const squad = state.humans
          .filter((s) => s.kind === 'soldier' && s.hp > 0.6 && s.ammo > 0.4)
          .sort((a, b) => b.hp + b.ammo - (a.hp + a.ammo))
          .slice(0, 2);
        for (const s of squad) s.ammo = Math.max(0.1, s.ammo - 0.3);
        if (rng.next() < 0.3) {
          const s = squad[rng.int(0, squad.length)];
          s.hp = Math.max(0.15, s.hp - 0.3);
          data.hurt = s.name;
        }
        const n = 2 + rng.int(0, 3);
        join(world, n);
        data.n = n;
        if (rng.next() < 0.25) {
          base.samples = (base.samples ?? 0) + 1;
          data.sample = 1;
        }
        f.rel = clamp(f.rel + 20);
      } else f.rel = clamp(f.rel - 10);
      break;
    case 'tribute':
      if (pick === 0) {
        base.materials! -= ev.cost;
        st.food -= ev.n;
        f.rel = clamp(f.rel + 12);
      } else {
        f.rel = clamp(f.rel - 20);
        state.raidAt = state.tick + ((22 * 60 - (state.tick % TICKS_PER_DAY) + TICKS_PER_DAY) % TICKS_PER_DAY || TICKS_PER_DAY); // tonight, 22:00
      }
      break;
    case 'airdrop':
      if (pick === 0) st.ammo += 6;
      else if (pick === 1) st.med += 6;
      else st.food += 8;
      f.rel = clamp(f.rel + 3);
      break;
    case 'scientist':
      if (pick === 0) {
        st.food -= ev.cost;
        join(world, 1);
        addResearch(world, 6);
        if (rng.next() < 0.3) {
          base.samples = (base.samples ?? 0) + 1;
          data.sample = 1;
        }
        f.rel = clamp(f.rel + 5);
      }
      break;
    case 'merc':
      if (pick === 0) {
        base.metal! -= ev.cost;
        const door = tileCenter(world.map, base.door);
        addSoldier(world, door.x + 6, door.y + 6, 'rifle');
        f.rel = clamp(f.rel + 5);
      }
      break;
    case 'gift': {
      st.ammo += 4;
      st.med += 3;
      st.food += 4;
      break;
    }
    case 'raid':
      break;
  }
  f.met = true;
  state.event = undefined;
  log(world, { type: 'radio', level: 'major', data });
}

/** Pick what comes over the radio next. */
function nextEvent(world: World): RadioEvent | null {
  const { state, rng } = world;
  const fs = ensureFactions(world);
  const base = state.base!;
  const day = gameClock(state.tick).day;
  const pool: [EventKind, number, number][] = []; // kind, faction index, weight
  const at = (k: FactionKind) => fs.findIndex((f) => f.kind === k);
  const tr = fs[at('traders')], sv = fs[at('survivors')], rd = fs[at('raiders')], ar = fs[at('army')];
  if (tr.rel > -30 && (base.materials ?? 0) >= 30) pool.push(['trade', at('traders'), 3 + tr.rel / 25]); // (no point calling on a base with nothing to sell)
  if (tr.rel >= 15 && day >= 4) pool.push(['merc', at('traders'), 1]);
  if (sv.rel > -40) pool.push(['refugees', at('survivors'), 3], ['distress', at('survivors'), 2]);
  if (sv.rel >= 50) pool.push(['gift', at('survivors'), 1.5]);
  pool.push(['scientist', at('survivors'), (base.sites ?? []).some((s) => s.kind === 'lab') ? 1.5 : 0.3]);
  // (on the raiders' own ground they come sooner and more often)
  if (rd.rel < 40 && day >= (state.raidHome ? 3 : 6)) pool.push(['tribute', at('raiders'), Math.min(2.5, 1.5 - rd.rel / 60) * (state.raidHome ? 2 : 1)]);
  if (rd.rel >= 40) pool.push(['merc', at('raiders'), 1.5]);
  if (ar.rel > -20) pool.push(['airdrop', at('army'), 1.5 + ar.rel / 40]);
  if (ar.rel >= 30) pool.push(['distress', at('army'), 1]);
  // never the same kind of call twice running
  const last = state.lastEvent;
  for (const p of pool) if (p[0] === last && pool.length > 1) p[2] = 0;
  let roll = rng.next() * pool.reduce((a, p) => a + Math.max(0, p[2]), 0);
  let got = pool[0];
  for (const p of pool) {
    roll -= Math.max(0, p[2]);
    if (roll <= 0) {
      got = p;
      break;
    }
  }
  const [kind, faction] = got;
  state.lastEvent = kind;
  const f = fs[faction];
  const ev: RadioEvent = { kind, faction, tick: state.tick, n: 0, cost: 0 };
  if (kind === 'trade') (ev.cost = Math.round(30 * (1 - f.rel / 250))), (ev.n = 6);
  else if (kind === 'refugees') ev.n = 3 + rng.int(0, 4);
  else if (kind === 'tribute') (ev.cost = 15 + 5 * Math.min(10, day)), (ev.n = 2 + Math.floor(day / 4));
  else if (kind === 'scientist') ev.cost = 4;
  else if (kind === 'merc') ev.cost = 20;
  return ev;
}

/** Every tick while there is a base. */
export function eventsTick(world: World) {
  const { state } = world;
  if (!state.base) return;
  // a refused tribute comes due
  if (state.raidAt !== undefined && state.tick >= state.raidAt) {
    state.raidAt = undefined;
    const fs = ensureFactions(world);
    const r = raid(world);
    log(world, { type: 'radio', level: 'major', data: { kind: 'raid', who: fs.find((f) => f.kind === 'raiders')!.name, pick: 0, walls: r.walls, n: r.pack } });
  }
  const ev = state.event;
  if (ev) {
    // nobody answered (or the commander takes the calls): settle it
    if (state.radioAuto || state.tick - ev.tick >= EVENT_WAIT) chooseEvent(world, commanderPick(world, ev));
    return;
  }
  if (state.tick % 30 !== 11) return;
  // first call on the 2nd day; after that every day or two, in daylight
  state.nextEvent ??= TICKS_PER_DAY + 9 * 60 + world.rng.int(0, 240);
  if (state.tick < state.nextEvent) return;
  const h = Number(gameClock(state.tick).hh);
  if (h < 8 || h > 16) return;
  state.nextEvent = state.tick + TICKS_PER_DAY + world.rng.int(0, TICKS_PER_DAY);
  const next = nextEvent(world);
  if (!next) return;
  state.event = next;
  ensureFactions(world)[next.faction].met = true;
  if (next.kind === 'gift') return chooseEvent(world, 0);
  log(world, { type: 'radio', level: 'major', data: { kind: next.kind, who: state.factions![next.faction].name, pick: -1 } });
}
