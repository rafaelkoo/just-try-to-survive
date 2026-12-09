// Auto commander: spends the money for the player, so the game can run hands-off.
// Same airdrops the player can order; it just decides when and where.
import { dropPrice } from './world';
import { CLASSES, SoldierClass } from './classes';
import { TILE } from './map';
import { tileCenter } from './nav';
import { pickBaseSite } from './base';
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
  const want = pickClass(world, sols, allowed);
  const price = soldierPrice(state, want.cls);
  if (state.money >= price + RESERVE && !pending('soldier')) {
    const spot = home ?? lead;
    buy('soldier', spot.x, spot.y, want.why, want.cls);
  }
}

function pickClass(world: World, sols: Human[], allowed: SoldierClass[]): { cls: SoldierClass; why: string } {
  const { state } = world;
  const has = (c: SoldierClass) => sols.filter((h) => (h.cls ?? 'rifle') === c).length;
  const ok = (c: SoldierClass) => allowed.includes(c);
  const brutes = state.zombies.filter((z) => z.kind === 'brute').length;
  const wallsHurt = state.barricades.some((b) => b.hp <= 0);
  const avgHp = sols.reduce((a, h) => a + h.hp, 0) / sols.length;
  const towers = state.base?.towers?.length ?? 0;
  if (ok('sniper') && (brutes >= 2 || towers > has('sniper')) && has('sniper') < 1 + Math.floor(sols.length / 3)) {
    return { cls: 'sniper', why: brutes >= 2 ? `有 ${brutes} 隻大隻佬` : '哨塔要狙擊手' };
  }
  if (ok('engineer') && state.base && wallsHurt && has('engineer') === 0) return { cls: 'engineer', why: '路障爛咗要人修' };
  // a base with its walls up and room for turrets wants an engineer to build them (one per 2 blocks)
  const blocks = state.base?.places?.length ?? 1;
  const lineDone = !!state.base && !(state.base.blueprints ?? []).some((b) => b.kind === 'wall');
  const turretRoom = (state.base?.turrets?.length ?? 0) < 2 * blocks;
  if (ok('engineer') && lineDone && turretRoom && has('engineer') < Math.ceil(blocks / 2)) return { cls: 'engineer', why: '要工程兵起自動炮台' };
  if (ok('medic') && avgHp < 0.6 && has('medic') === 0) return { cls: 'medic', why: '隊員傷得多' };
  // a closed base with room for a field tent wants a medic to put it up
  const tentRoom = (state.base?.tents ?? []).filter((t) => !t.ammo).length < blocks;
  if (ok('medic') && lineDone && tentRoom && has('medic') === 0) return { cls: 'medic', why: '要醫護兵起醫療帳篷' };
  // one in four of the line fights hand to hand: they hold a breach without drawing the horde, and never run dry
  if (ok('warrior') && state.base && sols.length >= 3 && has('warrior') < Math.floor(sols.length / 4)) return { cls: 'warrior', why: '要近戰兵頂住缺口' };
  return { cls: 'rifle', why: `增援（${CLASSES.rifle.label}）` };
}
