// Auto commander: spends the money for the player, so the game can run hands-off.
// Same airdrops the player can order; it just decides when and where.
import { dropPrice } from './world';
import { CLASSES, SoldierClass } from './classes';
import { TILE } from './map';
import { tileCenter } from './nav';
import { pickBaseSite, soldiersWanted } from './base';
import { gear } from './gear';
import {
  World,
  Human,
  PRICES,
  log,
  orderAirdrop,
  soldiers,
  soldierPrice,
} from './world';

const RESERVE = 60; // keep a little for emergencies

export function autoCommand(world: World) {
  const { state } = world;
  if (!state.auto || state.phase !== 'play') return;
  const sols = soldiers(state);
  const allowed = state.classes?.length ? state.classes : (['rifle'] as SoldierClass[]);
  const home = state.base ? tileCenter(world.map, state.base.door) : null;
  const pending = (what: string) => state.drops.some((d) => d.what === what);
  const buy = (what: Parameters<typeof orderAirdrop>[1], x: number, y: number, why: string, cls: SoldierClass = 'rifle') => {
    if (!orderAirdrop(world, what, x, y, cls)) return false;
    log(world, { type: 'auto', level: 'minor', x, y, data: { what, cls, why } });
    return true;
  };

  // 1. nobody left: get a soldier in, at home if there is one
  if (!sols.length) {
    if (!pending('soldier')) {
      const spot = home ?? state.humans.find((h) => h.recruited) ?? { x: (world.map.w * TILE) / 2, y: (world.map.h * TILE) / 2 };
      buy('soldier', spot.x, spot.y, '冇兵喇', allowed[0]);
    }
    return;
  }
  const lead = sols[0];

  // 2. emergencies: ammo, medicine, food for the soldier worst off (one crate at a time)
  const crateNear = (h: Human, need: string) => state.crates.some((c) => c.need === need && Math.hypot(c.x - h.x, c.y - h.y) < 15 * TILE) || pending(need);
  const baseStock = state.base ? state.stock[state.base.place] : null;
  const low = (key: 'ammo' | 'food') => [...sols].sort((a, b) => a[key] - b[key])[0];
  const lowAmmo = low('ammo');
  if (lowAmmo.ammo < 0.2 && !(baseStock && baseStock.ammo > 0) && !crateNear(lowAmmo, 'ammo') && state.money >= dropPrice(state, 'ammo')) {
    if (buy('ammo', lowAmmo.x, lowAmmo.y, `${lowAmmo.name} 就快冇子彈`)) return;
  }
  const hurt = [...sols].sort((a, b) => a.hp - b.hp)[0];
  if (hurt.hp < 0.4 && hurt.meds === 0 && !(baseStock && baseStock.med > 0) && !crateNear(hurt, 'med') && state.money >= dropPrice(state, 'med')) {
    if (buy('med', hurt.x, hurt.y, `${hurt.name} 傷得重`)) return;
  }
  const hungry = low('food');
  if (hungry.food < 0.2 && !(baseStock && baseStock.food > 0) && !crateNear(hungry, 'food') && state.money >= dropPrice(state, 'food')) {
    if (buy('food', hungry.x, hungry.y, `${hungry.name} 好肚餓`)) return;
  }

  // 3. no base by mid-morning: drop one rather than wait
  if (!state.base && !state.founding && !pending('base') && state.tick > 360 && state.money >= PRICES.base + RESERVE) {
    const site = pickBaseSite(world, lead);
    if (site >= 0) {
      const c = tileCenter(world.map, world.map.places[site].door);
      if (buy('base', c.x, c.y - TILE, '起據點')) return;
    }
  }

  // 4. reinforcements, picking the class the team lacks
  // (the elite corps: only up to the number the base wants, never more)
  if (gear(state, 'elitecorps') && sols.length >= soldiersWanted(world)) return;
  const want = pickClass(world, sols, allowed);
  const price = soldierPrice(state, want.cls);
  if (state.money >= price + RESERVE && !pending('soldier')) {
    const spot = home ?? lead;
    buy('soldier', spot.x, spot.y, want.why, want.cls);
  }
}

/**
 * Which class the next reinforcement should be. Every class gets a score: how far the army is below the share of
 * it that suits this stage of the run, plus whatever the situation right now calls for (walls down, heavy dead about,
 * men hurt, turrets wrecked, posts empty). The highest score is dropped, with the reason in the log.
 * The same choice is made for a civilian who finishes militia training (`prefer` = the class his old trade suits).
 */
export function pickClass(world: World, sols: Human[], allowed: SoldierClass[], prefer?: SoldierClass): { cls: SoldierClass; why: string } {
  const { state } = world;
  const base = state.base;
  const n = Math.max(1, sols.length);
  const has = (c: SoldierClass) => sols.filter((h) => (h.cls ?? 'rifle') === c).length;
  const ok = (c: SoldierClass) => allowed.includes(c);
  const blocks = base?.places?.length ?? 1;
  const lineDone = !!base && !(base.blueprints ?? []).some((b) => b.kind === 'wall');
  const siege = state.siege !== undefined || state.endless !== undefined;
  // the army that suits each stage: riflemen while the camp is going up, a heavier mix once it is a fortress
  const share: Record<SoldierClass, number> = !lineDone
    ? { rifle: 0.7, sniper: 0.15, engineer: 0.1, medic: 0.05, warrior: 0 }
    : siege
      ? { rifle: 0.4, sniper: 0.25, warrior: 0.17, engineer: 0.1, medic: 0.08 }
      : { rifle: 0.5, sniper: 0.2, warrior: 0.12, engineer: 0.1, medic: 0.08 };
  // what is going on right now
  let heavies = 0;
  for (const z of state.zombies) if (z.kind === 'brute' || z.kind === 'titan' || z.kind === 'armored' || z.kind === 'charger') heavies++;
  let down = 0, heaps = 0;
  for (const b of state.barricades) {
    if (b.old) continue;
    if (b.hp <= 0) down++;
    if ((b.pile ?? 0) >= 12) heaps++;
  }
  const avgHp = sols.length ? sols.reduce((a, h) => a + h.hp, 0) / n : 1;
  const hurt = sols.filter((h) => h.hp < 0.5).length;
  const empty = (base?.towers ?? []).filter((t) => t.guard < 0).length;
  const wrecked = (base?.turrets ?? []).filter((t) => t.hp <= 0).length;
  const turretRoom = (base?.turrets?.length ?? 0) < 2 * blocks;
  const tentRoom = (base?.tents ?? []).filter((t) => !t.ammo).length < blocks;

  const score: Record<SoldierClass, number> = { rifle: 0.05, sniper: 0, medic: 0, engineer: 0, warrior: 0 };
  const why: Record<SoldierClass, string> = { rifle: `增援（${CLASSES.rifle.label}）`, sniper: '隊入面狙擊手唔夠', medic: '隊入面醫護兵唔夠', engineer: '隊入面工程兵唔夠', warrior: '隊入面近戰兵唔夠' };
  for (const c of Object.keys(score) as SoldierClass[]) score[c] += share[c] - has(c) / n;
  const add = (c: SoldierClass, v: number, reason: string) => {
    if (v <= 0) return;
    score[c] += v;
    if (v >= 0.2) why[c] = reason;
  };
  // heavy dead about: snipers put them down (more of them, more pull) — and empty towers want a rifle that reaches
  add('sniper', heavies >= 10 ? 0.5 : heavies >= 2 ? 0.3 : 0, `有 ${heavies} 隻重型喪屍，要狙擊手`);
  add('sniper', empty > has('sniper') ? 0.2 : 0, '哨塔冇人守，要狙擊手');
  // the wall is down: someone to stand in the gap, and someone to mend it
  add('warrior', base && n >= 3 && down > has('warrior') ? Math.min(0.5, 0.2 + 0.05 * down) : 0, `路障冧咗 ${down} 段，要近戰兵頂住缺口`);
  add('warrior', heaps >= 2 ? 0.2 : 0, '牆腳屍堆多，要近戰兵劈走');
  add('engineer', base && down > 0 && has('engineer') === 0 ? 0.6 : 0, '路障爛咗要人修');
  add('engineer', wrecked >= 2 ? 0.3 : 0, `有 ${wrecked} 座炮台爛咗，要工程兵整`);
  add('engineer', lineDone && turretRoom && has('engineer') < Math.ceil(blocks / 2) ? 0.4 : 0, '要工程兵起自動炮台');
  // men hurt: a medic for every dozen or so
  add('medic', (avgHp < 0.6 || hurt >= 3) && has('medic') < Math.ceil(n / 12) ? 0.5 : 0, `有 ${hurt} 個兵傷得重，要醫護兵`);
  add('medic', lineDone && tentRoom && has('medic') === 0 ? 0.3 : 0, '要醫護兵起醫療帳篷');
  // a trainee's old trade counts for something (a nurse makes a medic sooner than a stranger does)
  if (prefer) score[prefer] += 0.3;
  // never more specialists than there is work for
  if (has('engineer') >= Math.max(2, Math.ceil(blocks / 2) + 1)) score.engineer = -1;
  if (has('medic') >= Math.max(1, Math.ceil(n / 8))) score.medic = -1;
  if (!base || n < 3) score.warrior = -1;

  let best: SoldierClass = 'rifle';
  for (const c of Object.keys(score) as SoldierClass[]) if (ok(c) && score[c] > score[best]) best = c;
  return { cls: best, why: why[best] };
}
