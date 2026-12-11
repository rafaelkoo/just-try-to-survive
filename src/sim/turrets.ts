// Auto turrets: engineers build them on the base's land; they shoot on their own, use the
// base's ammo, and zombies that reach them tear them up. Engineers repair them fast,
// civilians can too but at half speed.
import { TILE } from './map';
import { tileCenter, tileIndex, walkableTile } from './nav';
import type { World } from './world';
import { capstone } from './classes';
import { DOC_BEAM, hitBonus, afterHit, silent, docLevel } from './doctrine';
import { boon } from './boons';
import { gear } from './gear';
import { alertZombies, insideBase, lightFire } from './world';
import { hasTech } from './research';
import { perk, AUTOFEED_TICKS } from './perks';

export interface Turret {
  tile: number;
  hp: number;
  cd: number; // ticks until it can fire
  mag?: number; // magazine 0–1 (1 = 10 shots); refilled by ammo runners
  reload?: number; // ticks left on a self-reload from the stock (autofeed perk)
  mod?: TurretMod; // refitted one way or the other (for good)
}
/** A turret can be refitted once, one way or the other:
 *  fire — incendiary rounds: a little less reach, but every hit burns everything within 1.5 tiles;
 *  ap — anti-materiel: half the rate of fire, goes for the toughest thing in range, four times the damage, knocks it back. */
export type TurretMod = 'fire' | 'ap';
export const TURRET_MOD: Record<TurretMod, { label: string; desc: string; wood: number; metal: number }> = {
  fire: { label: '🔥 燃燒彈', desc: '射程短少少，但每次打中，目標 1.5 格內全部一齊燒；清密集行屍、跑屍', wood: 20, metal: 25 },
  ap: { label: '🎯 反器材', desc: '射慢一倍，專揀最厚血嗰隻（大隻佬、攻城巨屍、爆炸屍），傷害 ×4，仲會擊退', wood: 20, metal: 25 },
};
export function turretModProblem(world: World, t: Turret, mod: TurretMod): string | null {
  const b = world.state.base;
  if (!b) return '未有據點';
  if (t.mod) return '呢座已經改裝過';
  const c = TURRET_MOD[mod];
  const short: string[] = [];
  if ((b.materials ?? 0) < c.wood) short.push(`🪵${c.wood - Math.floor(b.materials ?? 0)}`);
  if ((b.metal ?? 0) < c.metal) short.push(`🔩${c.metal - (b.metal ?? 0)}`);
  return short.length ? `仲欠 ${short.join(' ')}` : null;
}
export function refitTurret(world: World, tile: number, mod: TurretMod): string | null {
  const b = world.state.base;
  const t = b?.turrets?.find((x) => x.tile === tile && x.hp > 0);
  if (!b || !t) return '搵唔到呢座炮台';
  const why = turretModProblem(world, t, mod);
  if (why) return why;
  b.materials! -= TURRET_MOD[mod].wood;
  b.metal = (b.metal ?? 0) - TURRET_MOD[mod].metal;
  t.mod = mod;
  return null;
}
/** Commander: with metal to spare, refits a turret now and then — two burners to every heavy gun. */
export function commanderRefits(world: World) {
  const b = world.state.base;
  if (!b || (b.metal ?? 0) < 120 || (b.materials ?? 0) < 80) return;
  const plain = (b.turrets ?? []).find((t) => t.hp > 0 && !t.mod);
  if (!plain) return;
  const ap = (b.turrets ?? []).filter((t) => t.mod === 'ap').length, fire = (b.turrets ?? []).filter((t) => t.mod === 'fire').length;
  refitTurret(world, plain.tile, ap * 2 < fire ? 'ap' : 'fire');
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
    hp: (mk >= 3 ? 80 : mk >= 2 ? 60 : TURRET_HP) * (1 + 0.2 * lv) * (hasTech(world, 'alloy') ? 1.25 : 1) * (capstone(world.state.upgrades, 'engineer') ? 1.5 : 1) * (1 + 0.1 * gear(world.state, 'toolkit')), // (★ level-3 engineers: heavier mounts)
    range: (mk >= 2 ? 6 : 5) * TILE,
    cooldown: Math.max(4, Math.round(Math.max(6, (mk >= 2 ? 10 : TURRET_COOLDOWN) - lv) * (world.state.base?.specials?.includes('twin') ? 0.6 : 1) / (1 + 0.1 * boon(world.state, 'turrets')) * (world.state.doctrine === 'tech' ? 0.8 - 0.02 * (docLevel(world.state) - 1) : 1))),
    hit: (mk >= 3 ? 0.65 : TURRET_HIT) + 0.05 * lv,
    damage: mk >= 3 ? 2 : TURRET_DAMAGE,
  };
}

/** Every tick: each working turret picks the nearest zombie in range and fires. */
/** With the autofeed perk, the belt starts refilling a turret once its magazine is below this. */
export const AUTOFEED_BELOW = 0.6;

/** Reload time for a turret on the base's own land when the autofeed perk is not bought. */
export const BELT_TICKS = 120;
/** Does this turret reload itself from the store? With the autofeed perk: all of them. Without: those on base land. */
export function onBelt(world: World, t: Turret): boolean {
  if (perk(world.state.perks, 'autofeed') > 0) return true;
  const c = tileCenter(world.map, t.tile);
  return insideBase(world, c.x, c.y);
}

export function turretsTick(world: World) {
  const { state, map, rng } = world;
  const base = state.base;
  if (!base?.turrets?.length) return;
  const st = turretStats(world);
  for (const t of base.turrets) {
    if (t.hp <= 0) continue;
    // fires from its own magazine. Without the autofeed perk, ammo runners (civilians) keep it topped up.
    // With it, a belt from the base's stock tops it up as soon as it runs low — while it goes on firing —
    // so no civilian has to walk out to it.
    t.mag ??= 1;
    // A turret standing on the base's own land is on the belt anyway (slowly); the perk makes it quicker and
    // reaches the ones posted outside the walls too.
    const feed = AUTOFEED_TICKS[perk(state.perks, 'autofeed')] || (onBelt(world, t) ? BELT_TICKS : 0);
    const stock = state.stock[base.place];
    if (feed && t.mag < AUTOFEED_BELOW && stock.ammo > 0) {
      t.reload = (t.reload ?? feed) - 1;
      if (t.reload <= 0) {
        t.reload = undefined;
        stock.ammo--;
        t.mag = 1;
      }
    }
    if (t.cd > 0) {
      t.cd--;
      continue;
    }
    if (t.mag < TURRET_AMMO - 1e-9) continue; // empty
    const c = tileCenter(map, t.tile);
    let target = null;
    const reach = t.mod === 'fire' ? st.range * 0.85 : st.range;
    let best = reach;
    let toughest = 0;
    for (const z of state.zombies) {
      if (z.hp <= 0 || Math.abs(z.x - c.x) > reach || Math.abs(z.y - c.y) > reach) continue;
      const d = Math.hypot(z.x - c.x, z.y - c.y);
      if (d > reach) continue;
      if (t.mod === 'ap') {
        // the heavy gun goes for the toughest thing it can see (a bomber counts as tough: it must not reach the wall)
        const w = z.hp + (z.kind === 'bomber' ? 6 : 0) + (z.kind === 'titan' ? 100 : 0);
        if (w > toughest) (toughest = w), (target = z);
      } else if (d < best) {
        best = d;
        target = z;
      }
    }
    if (!target) continue;
    t.cd = t.mod === 'ap' ? st.cooldown * 2 : st.cooldown;
    t.mag -= TURRET_AMMO;
    // the base's doctrine arms its turrets too: a fire base's are flame projectors (on oil), the others fire the
    // doctrine's rounds (pierce, chain, acid, crits)
    const flame = state.doctrine === 'fire' && (state.base?.oil ?? 0) >= 0.05;
    if (flame) state.base!.oil! -= 0.05;
    world.fx.shots.push({ x1: c.x, y1: c.y, x2: target.x, y2: target.y, t: state.tick, turret: true, beam: flame ? 'flame' : DOC_BEAM[state.doctrine ?? ''] });
    if (rng.next() < st.hit) {
      if (t.mod === 'fire' || flame) {
        // incendiary: everything within a tile and a half of the hit burns
        for (const z of state.zombies) {
          if (z.hp <= 0 || Math.abs(z.x - target.x) > 1.5 * TILE || Math.abs(z.y - target.y) > 1.5 * TILE) continue;
          z.hp -= st.damage;
          if (z.lastHitBy < 0) z.lastHitBy = TURRET_SHOOTER;
        }
        world.fx.burns.push({ x: target.x, y: target.y, t: state.tick });
        if (world.fx.burns.length > 80) world.fx.burns.splice(0, world.fx.burns.length - 80);
        if (flame && rng.next() < 0.15) lightFire(world, target.x, target.y, 40, TURRET_SHOOTER);
      } else {
        const dealt = t.mod === 'ap' ? st.damage * 4 : st.damage;
        target.hp -= dealt + hitBonus(world, target, dealt);
        afterHit(world, { id: TURRET_SHOOTER, x: c.x, y: c.y }, target, dealt, reach);
        if (target.lastHitBy < 0) target.lastHitBy = TURRET_SHOOTER;
        if (t.mod === 'ap' && target.kind !== 'titan') {
          // thrown back a tile and a half
          const d = Math.hypot(target.x - c.x, target.y - c.y) || 1;
          const nx = target.x + ((target.x - c.x) / d) * 1.5 * TILE, ny = target.y + ((target.y - c.y) / d) * 1.5 * TILE;
          if (walkableTile(map, tileIndex(map, nx, ny))) (target.x = nx), (target.y = ny);
        }
      }
    }
    if (state.tick % 4 === 0 && !silent(state)) alertZombies(world, c.x, c.y, 6 * TILE, state.tick + 30); // quieter than a rifle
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

// ── medic field tents ──────────────────────────────────────────────────────
export interface Tent {
  tile: number;
  hp: number;
  /** an ammo camp, not a medic tent: soldiers (and turrets) around it re-arm straight from the base's store */
  ammo?: boolean;
}
/** Ammo camp: how far it reaches, and below what a soldier / turret takes a fresh load. */
export const DEPOT_RADIUS = 4 * TILE;
export const DEPOT_BELOW = 0.6;
/** Standing ammo camps (only useful while the store has ammo). */
export const depots = (world: World) => (world.state.base?.tents ?? []).filter((t) => t.ammo && t.hp > 0);
export const nearDepot = (world: World, x: number, y: number) => depots(world).some((t) => { const c = tileCenter(world.map, t.tile); return Math.hypot(c.x - x, c.y - y) <= DEPOT_RADIUS; });

/** Tent stats: in-game upgrade (tent2) and the medal perk together. */
export function tentStats(world: World) {
  const up = world.state.base?.facilities?.includes('tent2') ?? false;
  const lv = perk(world.state.perks, 'tent');
  return {
    up,
    hp: (up ? 70 : 50) * (1 + 0.2 * lv),
    radius: (up ? 4 : 3) * TILE,
    /** hp per tick for a soldier inside */
    heal: (up ? 0.0035 : 0.002) * (1 + 0.25 * lv) * (hasTech(world, 'antibiotic') ? 1.5 : 1),
    civilians: up,
  };
}

/** Every 5 ticks: soldiers (and, upgraded, civilians) near a standing tent heal. */
export function tentsTick(world: World) {
  const { state, map } = world;
  const tents = state.base?.tents;
  if (!tents?.length || state.tick % 5) return;
  const st = tentStats(world);
  for (const t of tents) {
    if (t.hp <= 0) continue;
    const c = tileCenter(map, t.tile);
    if (t.ammo) {
      // ammo camp: one share from the store = half a load for a soldier (same as a runner's delivery), or a full belt for a turret
      const stock = state.stock[state.base!.place];
      for (const h of state.humans) {
        if (stock.ammo < 1) break;
        if (h.kind !== 'soldier' || h.ammo >= DEPOT_BELOW || h.inside !== undefined) continue;
        if (Math.hypot(h.x - c.x, h.y - c.y) > DEPOT_RADIUS) continue;
        stock.ammo -= 1;
        h.ammo = Math.min(1, h.ammo + 0.5);
      }
      for (const tu of state.base!.turrets ?? []) {
        if (stock.ammo < 1) break;
        if (tu.hp <= 0 || (tu.mag ?? 1) >= DEPOT_BELOW) continue;
        const tc = tileCenter(map, tu.tile);
        if (Math.hypot(tc.x - c.x, tc.y - c.y) > DEPOT_RADIUS) continue;
        stock.ammo -= 1;
        tu.mag = 1;
      }
      continue;
    }
    for (const h of state.humans) {
      if (h.hp >= 1 || (h.kind === 'civilian' && !st.civilians)) continue;
      if (Math.abs(h.x - c.x) > st.radius || Math.abs(h.y - c.y) > st.radius) continue;
      if (Math.hypot(h.x - c.x, h.y - c.y) > st.radius) continue;
      h.hp = Math.min(1, h.hp + st.heal * 5);
    }
  }
}

/** A turret or tent this zombie can claw at, if any. */
export function structureInReach(world: World, x: number, y: number, reach: number): { obj: { hp: number; tile: number }; what: 'turret' | 'tent' } | undefined {
  const t = turretInReach(world, x, y, reach);
  if (t) return { obj: t, what: 'turret' };
  for (const tn of world.state.base?.tents ?? []) {
    if (tn.hp <= 0) continue;
    const c = tileCenter(world.map, tn.tile);
    if (Math.abs(c.x - x) < reach && Math.abs(c.y - y) < reach) return { obj: tn, what: 'tent' };
  }
  return undefined;
}
