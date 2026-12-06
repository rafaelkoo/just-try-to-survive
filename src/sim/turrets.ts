// Auto turrets: engineers build them on the base's land; they shoot on their own, use the
// base's ammo, and zombies that reach them tear them up. Engineers repair them fast,
// civilians can too but at half speed.
import { TILE } from './map';
import { tileCenter } from './nav';
import type { World } from './world';
import { alertZombies } from './world';
import { perk, AUTOFEED_TICKS } from './perks';

export interface Turret {
  tile: number;
  hp: number;
  cd: number; // ticks until it can fire
  mag?: number; // magazine 0–1 (1 = 10 shots); refilled by ammo runners
  reload?: number; // ticks left on a self-reload from the stock (autofeed perk)
}

export const TURRET_HP = 40;
export const TURRET_RANGE = 5 * TILE;
export const TURRET_COOLDOWN = 12;
export const TURRET_HIT = 0.55;
export const TURRET_DAMAGE = 1;
/** Magazine used per shot (a full magazine = 10 shots = 1 stock unit, brought by a runner). */
export const TURRET_AMMO = 0.1;
/** lastHitBy value for zombies a turret hit (kills still pay). */
export const TURRET_SHOOTER = -2;
/** Repair: hp per unit of work (an engineer puts in ~2/tick, a civilian 0.5). */
export const TURRET_REPAIR = 0.6;

/** In-game upgrade levels (base projects turret2 / turret3) and the medal perk, applied together. */
export function turretStats(world: World) {
  const f = world.state.base?.facilities ?? [];
  const mk = f.includes('turret3') ? 3 : f.includes('turret2') ? 2 : 1;
  const lv = perk(world.state.perks, 'turret');
  return {
    mk,
    hp: (mk >= 3 ? 80 : mk >= 2 ? 60 : TURRET_HP) * (1 + 0.2 * lv),
    range: (mk >= 2 ? 6 : 5) * TILE,
    cooldown: Math.max(6, (mk >= 2 ? 10 : TURRET_COOLDOWN) - lv),
    hit: (mk >= 3 ? 0.65 : TURRET_HIT) + 0.05 * lv,
    damage: mk >= 3 ? 2 : TURRET_DAMAGE,
  };
}

/** Every tick: each working turret picks the nearest zombie in range and fires. */
export function turretsTick(world: World) {
  const { state, map, rng } = world;
  const base = state.base;
  if (!base?.turrets?.length) return;
  const st = turretStats(world);
  for (const t of base.turrets) {
    if (t.hp <= 0) continue;
    if (t.cd > 0) {
      t.cd--;
      continue;
    }
    // fires from its own magazine: ammo runners (civilians) keep it topped up
    t.mag ??= 1;
    if (t.mag < TURRET_AMMO - 1e-9) {
      // autofeed perk: a belt from the base's stock reloads it after a while
      const feed = AUTOFEED_TICKS[perk(state.perks, 'autofeed')];
      const stock = state.stock[base.place];
      if (!feed || stock.ammo <= 0) continue;
      t.reload = (t.reload ?? feed) - 1;
      if (t.reload > 0) continue;
      t.reload = undefined;
      stock.ammo--;
      t.mag = 1;
    }
    const c = tileCenter(map, t.tile);
    let target = null;
    let best = st.range;
    for (const z of state.zombies) {
      if (z.hp <= 0 || Math.abs(z.x - c.x) > best || Math.abs(z.y - c.y) > best) continue;
      const d = Math.hypot(z.x - c.x, z.y - c.y);
      if (d < best) {
        best = d;
        target = z;
      }
    }
    if (!target) continue;
    t.cd = st.cooldown;
    t.mag -= TURRET_AMMO;
    world.fx.shots.push({ x1: c.x, y1: c.y, x2: target.x, y2: target.y, t: state.tick, turret: true });
    if (rng.next() < st.hit) {
      target.hp -= st.damage;
      if (target.lastHitBy < 0) target.lastHitBy = TURRET_SHOOTER;
    }
    if (state.tick % 4 === 0) alertZombies(world, c.x, c.y, 6 * TILE, state.tick + 30); // quieter than a rifle
  }
}

/** A working turret this zombie can reach and claw at, if any. */
export function turretInReach(world: World, x: number, y: number, reach: number): Turret | undefined {
  const base = world.state.base;
  if (!base?.turrets?.length) return undefined;
  for (const t of base.turrets) {
    if (t.hp <= 0) continue;
    const c = tileCenter(world.map, t.tile);
    if (Math.abs(c.x - x) < reach && Math.abs(c.y - y) < reach) return t;
  }
  return undefined;
}
