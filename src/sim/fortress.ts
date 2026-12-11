// The fortress phase: once a district is freed (or the zone carries on into endless mode) every horde beaten off
// earns defence points, and those buy special upgrades — the wall the army can fight from, and unique upgrades
// for the towers, the wall line and the turrets.
import { TILE } from './map';
import { tileCenter, nearestWalkable } from './nav';
import type { World, WorldState, Human, Gunship } from './world';
import { TURRET_SHOOTER } from './turrets';
import { log, insideBase, lightFire } from './world';
import { gear } from './gear';
import { wallMax } from './base';
import { pieceMax } from './territory';
import type { ZombieKind } from './classes';

export type Special = 'searchlight' | 'tesla' | 'mortar' | 'oil' | 'twin';
export const SPECIALS: { id: Special; label: string; group: string; desc: string; cost: number; needs?: Special }[] = [
  { id: 'oil', label: '🔥 火油槽', group: '圍牆', cost: 30, desc: '要起咗城牆；喪屍每抓一下牆，自己受 1 點傷' },
  { id: 'searchlight', label: '🔦 探照燈陣', group: '哨塔', cost: 20, desc: '哨塔上嘅兵射程再 +2 格、命中再 +10%' },
  { id: 'tesla', label: '⚡ 電網', group: '哨塔', cost: 30, desc: '哨塔 3 格內嘅喪屍行慢一半' },
  { id: 'mortar', label: '💣 迫擊炮', group: '哨塔', cost: 45, needs: 'searchlight', desc: '有人守嘅哨塔每 90 tick 向 12 格內最密嗰堆喪屍開一炮：2 格內 4 點傷' },
  { id: 'twin', label: '🔫 雙管炮台', group: '炮台', cost: 30, desc: '自動炮台開火快 40%' },
];

/** Points and specials are a thing once the district is freed or the zone has gone on into endless mode. */
export const fortressOn = (s: WorldState) => !!s.liberated || s.endless !== undefined || s.siege !== undefined;
export const hasSpecial = (world: World, id: Special) => !!world.state.base?.specials?.includes(id);

/** What beating one of them off is worth. */
// (a late-game night kills hundreds: at ten times these rates three weeks of endless brought 5,000 points against 170 of things to buy)
const POINTS: Record<ZombieKind, number> = { walker: 0.01, runner: 0.015, brute: 0.1, bomber: 0.03, titan: 3, armored: 0.04, charger: 0.06 };
export function earnKill(world: World, kind: ZombieKind) {
  const b = world.state.base;
  if (b && fortressOn(world.state)) b.points = (b.points ?? 0) + POINTS[kind] * (1 + 0.2 * gear(world.state, 'radio'));
}
/** Dawn with the walls still held: a little on top. */
export const DAWN_POINTS = 5;
export function earnDawn(world: World) {
  const b = world.state.base;
  if (b && fortressOn(world.state)) b.points = (b.points ?? 0) + DAWN_POINTS;
}

export function specialProblem(world: World, id: Special): string | null {
  const b = world.state.base;
  if (!b) return '未有據點';
  if (!fortressOn(world.state)) return '要佔晒成區、或者入咗無盡模式先有';
  if (b.specials?.includes(id)) return '已經有';
  const sp = SPECIALS.find((x) => x.id === id)!;
  if (id === 'oil' && !hasRampart(world)) return '要先起城牆';
  if (sp.needs && !b.specials?.includes(sp.needs)) return `要先有${SPECIALS.find((x) => x.id === sp.needs)!.label}`;
  if ((b.points ?? 0) < sp.cost) return `防守點數唔夠（要 ${sp.cost}，有 ${Math.floor(b.points ?? 0)}）`;
  return null;
}
export function buySpecial(world: World, id: Special): string | null {
  const why = specialProblem(world, id);
  if (why) return why;
  const b = world.state.base!;
  const sp = SPECIALS.find((x) => x.id === id)!;
  b.points = (b.points ?? 0) - sp.cost;
  (b.specials ??= []).push(id);
  log(world, { type: 'special', level: 'major', data: { id } });
  return null;
}

// ── the rampart: the wall line rebuilt piece by piece by the builders, in wood and brick ──
export const hasRampart = (world: World) => world.state.barricades.some((w) => w.ramp && w.hp > 0);
/** Wall pieces not yet rebuilt (and not already ordered). */
export const rampartsLeft = (world: World) => {
  const ordered = new Set((world.state.base?.blueprints ?? []).filter((b) => b.kind === 'rampart').map((b) => b.tile));
  return world.state.barricades.filter((w) => !w.ramp && !w.old && w.hp > 0 && !ordered.has(w.tile));
};
export const rampartsOrdered = (world: World) => (world.state.base?.blueprints ?? []).filter((b) => b.kind === 'rampart').length;
/** Order wall pieces rebuilt as rampart (each is paid for as its builder starts): all that are left, or the `max`
 *  nearest the main door. Returns how many were ordered. */
export function orderRamparts(world: World, max = Infinity): number {
  const b = world.state.base;
  if (!b || !fortressOn(world.state)) return 0;
  // (engineer's plans: the side the last horde came by is rebuilt first; otherwise from the main door outwards)
  const last = world.state.lastAnchor;
  const home = gear(world.state, 'plans') && last !== undefined && last >= 0 ? tileCenter(world.map, last) : tileCenter(world.map, b.door);
  const far = (t: number) => { const c = tileCenter(world.map, t); return Math.hypot(c.x - home.x, c.y - home.y); };
  const todo = rampartsLeft(world).sort((x, y) => far(x.tile) - far(y.tile)).slice(0, max);
  for (const w of todo) (b.blueprints ??= []).push({ tile: w.tile, kind: 'rampart', work: 0, paid: false, queued: true });
  if (todo.length && max === Infinity) log(world, { type: 'special', level: 'major', data: { id: 'rampart', n: todo.length } });
  return todo.length;
}
/** Commander: in the fortress phase, with some wood and brick in hand, keeps up to two dozen pieces of the wall being rebuilt at a time. */
export function commanderRamparts(world: World) {
  const b = world.state.base;
  if (!b || !fortressOn(world.state)) return;
  const going = rampartsOrdered(world);
  if (going < 12 && (b.materials ?? 0) >= 150 && (b.brick ?? 0) >= 30) orderRamparts(world, 24 - going);
}
// ── towers refitted one by one ──
/** A watchtower can be given one job of its own (for good):
 *  decoy — a siren: the dead within 8 tiles come for this tower (and the wall in front of it) instead of wherever they were going;
 *  mend — a repair rig: standing wall pieces within 2 tiles mend themselves slowly, for wood. */
export type TowerMod = 'decoy' | 'mend';
export const TOWER_MOD: Record<TowerMod, { label: string; desc: string; wood: number; metal: number }> = {
  decoy: { label: '🚨 聲波誘餌', desc: '8 格內嘅喪屍會行過嚟打呢座塔前面段牆，唔去其他地方：將屍潮引去你想守嗰段', wood: 25, metal: 15 },
  mend: { label: '🔧 自動維護', desc: '2 格內企得穩嘅路障會自己慢慢回血（用木），唔使人行出去修', wood: 25, metal: 15 },
};
export const DECOY = { reach: 8 * TILE, every: 20, hold: 45 };
export const MEND = { reach: 2 * TILE, every: 10, hp: 4, wood: 0.12 };
export function towerModProblem(world: World, tile: number): string | null {
  const b = world.state.base;
  const t = b?.towers?.find((x) => x.tile === tile);
  if (!b || !t) return '搵唔到呢座哨塔';
  if (t.nest) return '天台狙擊點唔可以改裝';
  if (t.mod) return '呢座已經改裝過';
  const short: string[] = [];
  if ((b.materials ?? 0) < 25) short.push(`🪵${25 - Math.floor(b.materials ?? 0)}`);
  if ((b.metal ?? 0) < 15) short.push(`🔩${15 - (b.metal ?? 0)}`);
  return short.length ? `仲欠 ${short.join(' ')}` : null;
}
export function refitTower(world: World, tile: number, mod: TowerMod): string | null {
  const why = towerModProblem(world, tile);
  if (why) return why;
  const b = world.state.base!;
  b.materials! -= TOWER_MOD[mod].wood;
  b.metal = (b.metal ?? 0) - TOWER_MOD[mod].metal;
  b.towers!.find((x) => x.tile === tile)!.mod = mod;
  return null;
}
export function towerModsTick(world: World) {
  const { state } = world;
  const b = state.base;
  if (!b?.towers?.length) return;
  for (const t of b.towers) {
    if (!t.mod) continue;
    const c = tileCenter(world.map, t.tile);
    if (t.mod === 'decoy' && (state.tick + t.tile) % DECOY.every === 0) {
      for (const z of state.zombies) {
        if (z.hp <= 0 || Math.abs(z.x - c.x) > DECOY.reach || Math.abs(z.y - c.y) > DECOY.reach) continue;
        (z.lx = c.x), (z.ly = c.y), (z.lureUntil = state.tick + DECOY.hold);
      }
    } else if (t.mod === 'mend' && (state.tick + t.tile) % MEND.every === 0 && (b.materials ?? 0) >= 5) {
      const max = wallMax(world);
      for (const w of state.barricades) {
        if (w.hp <= 0 || w.old) continue;
        const top = pieceMax(max, w);
        if (w.hp >= top) continue;
        const wc = tileCenter(world.map, w.tile);
        if (Math.abs(wc.x - c.x) > MEND.reach || Math.abs(wc.y - c.y) > MEND.reach) continue;
        w.hp = Math.min(top, w.hp + MEND.hp);
        b.materials = (b.materials ?? 0) - MEND.wood;
      }
    }
  }
}
/** Commander: with wood and metal to spare, fits a repair rig to a plain tower by the wall now and then. (Decoys are
 *  the player's call: where to draw a horde is a decision, not housekeeping.) */
export function commanderTowers(world: World) {
  const b = world.state.base;
  if (!b || (b.materials ?? 0) < 150 || (b.metal ?? 0) < 80) return;
  let plain = (b.towers ?? []).filter((x) => !x.nest && !x.mod);
  const last = world.state.lastAnchor;
  if (gear(world.state, 'plans') && last !== undefined && last >= 0) {
    const a = tileCenter(world.map, last);
    const d = (t: { tile: number }) => { const c = tileCenter(world.map, t.tile); return Math.hypot(c.x - a.x, c.y - a.y); };
    plain = plain.sort((p, q) => d(p) - d(q)); // (engineer's plans: the side last attacked first)
  }
  if (plain[0]) refitTower(world, plain[0].tile, 'mend');
}

// ── the heavy mortar battery: one to a run ──
/** Built once (armoury research `battery`). Every 5 minutes of the clock it drops a heavy shell on the thickest group
 *  of the dead anywhere in or round the town, for 2 shares of ammo from the store. */
export const BATTERY = { every: 300, radius: 3 * TILE, damage: 6, ammo: 2, least: 6 };
export function batteryTick(world: World) {
  const { state } = world;
  const b = state.base;
  if (!b || !b.facilities?.includes('battery') || state.tick % BATTERY.every !== 150) return;
  const stock = state.stock[b.place];
  const zs = state.zombies;
  if (stock.ammo < BATTERY.ammo || zs.length < BATTERY.least) return;
  let best = -1, bestN = BATTERY.least - 1;
  const n = Math.min(16, zs.length);
  for (let k = 0; k < n; k++) {
    const z = zs[Math.floor((k * zs.length) / n)];
    if (z.hp <= 0 || insideBase(world, z.x, z.y)) continue; // never on our own streets
    let near = 0;
    for (const o of zs) if (o.hp > 0 && Math.abs(o.x - z.x) <= BATTERY.radius && Math.abs(o.y - z.y) <= BATTERY.radius) near += o.kind === 'titan' ? 6 : o.kind === 'brute' ? 2 : 1;
    if (near > bestN) (bestN = near), (best = k);
  }
  if (best < 0) return;
  const hit = zs[Math.floor((best * zs.length) / n)];
  stock.ammo -= BATTERY.ammo;
  for (const z of zs) {
    if (z.hp <= 0 || Math.hypot(z.x - hit.x, z.y - hit.y) > BATTERY.radius) continue;
    z.hp -= BATTERY.damage;
    if (z.lastHitBy < 0) z.lastHitBy = TURRET_SHOOTER;
  }
  const from = tileCenter(world.map, b.door);
  world.fx.blasts.push({ x: hit.x, y: hit.y, t: state.tick });
  world.fx.shells.push({ x1: from.x, y1: from.y, x2: hit.x, y2: hit.y, t: state.tick });
  if (state.doctrine === 'fire') napalm(world, hit.x, hit.y, BATTERY.radius); // (a fire base loads napalm)
}

/** A fire base's shells are napalm: a few patches of burning ground where they land. */
function napalm(world: World, x: number, y: number, r: number) {
  for (let k = 0; k < 3; k++) lightFire(world, x + (world.rng.next() - 0.5) * r, y + (world.rng.next() - 0.5) * r, 60, TURRET_SHOOTER);
}

/** 🚁 Gunships: air cover bought with defence points, up to three. Each flies to the thickest knot of the dead
 *  near the zone and rakes it; with nothing to shoot it circles over the main door. Nothing on the ground can
 *  reach it. */
export const AIR = { max: 3, speed: 5, reach: 5 * TILE, every: 3, shots: 3, hit: 0.8, damage: 1, think: 10 };
export const airCost = (world: World) => 50 + 30 * (world.state.base?.air?.length ?? 0);
export function airProblem(world: World): string | null {
  const b = world.state.base;
  if (!b) return '未有據點';
  if (!fortressOn(world.state)) return '要佔晒成區、或者入咗無盡模式先有';
  if ((b.air?.length ?? 0) >= AIR.max) return `已經有 ${AIR.max} 架`;
  if ((b.points ?? 0) < airCost(world)) return `防守點數唔夠（要 ${airCost(world)}，有 ${Math.floor(b.points ?? 0)}）`;
  return null;
}
export function buyAir(world: World): string | null {
  const why = airProblem(world);
  if (why) return why;
  const b = world.state.base!;
  b.points = (b.points ?? 0) - airCost(world);
  const c = tileCenter(world.map, b.door);
  (b.air ??= []).push({ x: c.x, y: c.y, px: c.x, py: c.y, a: 0, cd: 0 });
  log(world, { type: 'special', level: 'major', data: { id: 'air' } });
  return null;
}
export function airTick(world: World) {
  const { state } = world;
  const b = state.base;
  if (!b?.air?.length) return;
  const zs = state.zombies;
  const home = tileCenter(world.map, b.door);
  b.air.forEach((g: Gunship, gi: number) => {
    g.px = g.x;
    g.py = g.y;
    // where to: the thickest group of the dead (sampled), nearer the middle of the zone counting for more;
    // each gunship takes a different one
    if ((state.tick + gi * 3) % AIR.think === 0) {
      let best = -1, bestScore = 0;
      const n = Math.min(14, zs.length);
      for (let k = 0; k < n; k++) {
        const z = zs[Math.floor((k * zs.length) / n)];
        if (z.hp <= 0) continue;
        if (b.air!.some((o, oi) => oi < gi && o.tx !== undefined && Math.hypot(o.tx - z.x, o.ty! - z.y) < 6 * TILE)) continue;
        let near = 0;
        for (const o of zs) if (o.hp > 0 && Math.abs(o.x - z.x) <= 3 * TILE && Math.abs(o.y - z.y) <= 3 * TILE) near++;
        // (out in the open country counts double: the point is to thin a horde before it reaches the wall,
        // where the dead would only pile up against it)
        const cty = world.map.city;
        const out = !!cty && (z.x < cty.x0 * TILE || z.x > cty.x1 * TILE || z.y < cty.y0 * TILE || z.y > cty.y1 * TILE);
        const score = (near * (out ? 2 : 1)) / (1 + Math.hypot(z.x - home.x, z.y - home.y) / (60 * TILE));
        if (score > bestScore) (bestScore = score), (best = k);
      }
      if (best >= 0) {
        const z = zs[Math.floor((best * zs.length) / n)];
        (g.tx = z.x), (g.ty = z.y);
      } else {
        // nothing about: a slow circle over the main door
        const t = state.tick / 90 + gi * 2.1;
        (g.tx = home.x + Math.cos(t) * 4 * TILE), (g.ty = home.y + Math.sin(t) * 4 * TILE);
      }
    }
    if (g.tx !== undefined) {
      const dx = g.tx - g.x, dy = g.ty! - g.y;
      const d = Math.hypot(dx, dy);
      if (d > 2 * TILE) {
        g.x += (dx / d) * AIR.speed;
        g.y += (dy / d) * AIR.speed;
        g.a = Math.atan2(dy, dx);
      }
    }
    // a burst at whatever is under it
    if (g.cd > 0) return void g.cd--;
    let fired = 0;
    for (const z of zs) {
      if (z.hp <= 0 || Math.abs(z.x - g.x) > AIR.reach || Math.abs(z.y - g.y) > AIR.reach) continue;
      if (Math.hypot(z.x - g.x, z.y - g.y) > AIR.reach) continue;
      world.fx.strafes.push({ x1: g.x, y1: g.y, x2: z.x, y2: z.y, t: state.tick });
      if (world.rng.next() < AIR.hit) {
        z.hp -= AIR.damage;
        if (z.lastHitBy < 0) z.lastHitBy = TURRET_SHOOTER;
      }
      if (++fired >= AIR.shots) break;
    }
    if (fired) g.cd = AIR.every;
  });
  if (world.fx.strafes.length > 60) world.fx.strafes.splice(0, world.fx.strafes.length - 60);
}

/** Reinforcements: once the specials are in, points keep buying men. A veteran rifleman is flown in to the main door. */
// (each one called makes the next dearer: at a flat price a big late base bought six men a day)
export const reinforceCost = (world: World) => 25 + 5 * (world.state.base?.reinforced ?? 0);
export function reinforceProblem(world: World): string | null {
  const b = world.state.base;
  if (!b) return '未有據點';
  if (!fortressOn(world.state)) return '要佔晒成區、或者入咗無盡模式先有';
  if ((b.points ?? 0) < reinforceCost(world)) return `防守點數唔夠（要 ${reinforceCost(world)}，有 ${Math.floor(b.points ?? 0)}）`;
  return null;
}
export function callReinforcement(world: World): string | null {
  const why = reinforceProblem(world);
  if (why) return why;
  const { state, map } = world;
  const b = state.base!;
  b.points = (b.points ?? 0) - reinforceCost(world);
  b.reinforced = (b.reinforced ?? 0) + 1;
  const c = tileCenter(map, b.door);
  state.drops.push({ at: state.tick + 20, x: c.x, y: c.y, what: 'soldier', cls: 'rifle' });
  log(world, { type: 'special', level: 'minor', data: { id: 'reinforce' } });
  return null;
}
/** Commander: spends defence points as they come in — the specials in a sensible order, then men. */
const BUY_ORDER: Special[] = ['searchlight', 'twin', 'tesla', 'oil', 'mortar'];
export function commanderSpecials(world: World) {
  const b = world.state.base;
  if (!b || !fortressOn(world.state)) return;
  if (gear(world.state, 'radio') && (b.air?.length ?? 0) < AIR.max) {
    // (tactical radio: air cover before anything else)
    if (!airProblem(world)) buyAir(world);
    return;
  }
  for (const id of BUY_ORDER) {
    if (b.specials?.includes(id)) continue;
    if (id === 'twin' && !(b.turrets ?? []).some((t) => t.hp > 0)) continue; // nothing to fit it to
    if (id === 'oil' && !hasRampart(world)) continue;
    buySpecial(world, id); // (not enough yet: it waits for this one instead of skipping ahead)
    return;
  }
  // then air cover, then men (keeping a little in hand)
  if (!airProblem(world)) return void buyAir(world);
  if ((b.air?.length ?? 0) < AIR.max) return; // saving up for the next gunship
  if ((b.points ?? 0) >= reinforceCost(world) + 10) callReinforcement(world);
}
/** Saves from the one version where the rampart was bought whole with points: every piece becomes one. */
export function legacyRampart(state: WorldState) {
  const sp = state.base?.specials as string[] | undefined;
  if (!sp?.includes('rampart')) return;
  state.base!.specials = sp.filter((x) => x !== 'rampart') as Special[];
  for (const w of state.barricades) w.ramp = true;
}

/** Standing at the rampart: on the base's side, within 1.6 tiles of a piece of wall that is up. */
const WALL_REACH = 1.6 * TILE;
export function onRampart(world: World, h: { x: number; y: number }): boolean {
  for (const w of world.state.barricades) {
    if (!w.ramp || w.hp <= 0) continue;
    const c = tileCenter(world.map, w.tile);
    if (Math.abs(c.x - h.x) <= WALL_REACH && Math.abs(c.y - h.y) <= WALL_REACH) return true;
  }
  return false;
}

/** A soldier's own stretch of rampart for the night watch: the garrison spreads itself along the wall, one step inside it. */
let postTick = -1, postSrc: unknown = null, postList: World['state']['barricades'] = [];
export function wallPost(world: World, h: Human): number {
  // (rampart pieces if there are any yet; before that, any standing piece of the line)
  // (the list is the same for every soldier asking in the same tick)
  if (postTick !== world.state.tick || postSrc !== world.state.barricades) {
    postList = world.state.barricades.filter((w) => w.ramp && w.hp > 0);
    if (!postList.length) postList = world.state.barricades.filter((w) => w.hp > 0 && !w.old);
    (postTick = world.state.tick), (postSrc = world.state.barricades);
  }
  let posts = postList;
  const b = world.state.base;
  if (!posts.length || !b) return -1;
  // scope: with a horde reported, everyone takes the stretch of wall on the side it is coming from
  const inc = world.state.incoming;
  if (inc && inc.anchor >= 0 && gear(world.state, 'scope') && posts.length > 12) {
    const a = tileCenter(world.map, inc.anchor);
    const d = (p: { tile: number }) => {
      const c = tileCenter(world.map, p.tile);
      return Math.hypot(c.x - a.x, c.y - a.y);
    };
    posts = [...posts].sort((p, q) => d(p) - d(q)).slice(0, Math.max(12, Math.ceil(posts.length / 3)));
  }
  const w = posts[(h.id * 7919) % posts.length];
  const c = tileCenter(world.map, w.tile);
  const home = tileCenter(world.map, b.door);
  const len = Math.hypot(home.x - c.x, home.y - c.y) || 1;
  return nearestWalkable(world.map, c.x + ((home.x - c.x) / len) * TILE, c.y + ((home.y - c.y) / len) * TILE);
}

/** Tesla coils: is this spot within 3 tiles of a tower? */
export function nearTower(world: World, x: number, y: number): boolean {
  for (const t of world.state.base?.towers ?? []) {
    if (t.nest) continue;
    const c = tileCenter(world.map, t.tile);
    if (Math.abs(c.x - x) <= 3 * TILE && Math.abs(c.y - y) <= 3 * TILE) return true;
  }
  return false;
}

const MORTAR = { every: 90, range: 12 * TILE, radius: 2 * TILE, damage: 4 };
/** Mortars: every manned tower lobs a shell at the thickest knot of the dead within range. */
export function mortarTick(world: World) {
  const { state } = world;
  const b = state.base;
  if (!b || state.tick % MORTAR.every !== 0 || !hasSpecial(world, 'mortar') || !state.zombies.length) return;
  for (const t of b.towers ?? []) {
    if (t.nest || t.guard < 0) continue;
    const guard = state.humans.find((h: Human) => h.id === t.guard);
    const c = tileCenter(world.map, t.tile);
    if (!guard || Math.hypot(guard.x - c.x, guard.y - c.y) > TILE) continue; // he has to be up there
    const inRange = state.zombies.filter((z) => z.hp > 0 && Math.hypot(z.x - c.x, z.y - c.y) <= MORTAR.range && Math.hypot(z.x - c.x, z.y - c.y) > 2 * TILE);
    if (inRange.length < 3) continue; // not worth a shell
    let best = inRange[0], bestN = 0;
    for (let k = 0; k < Math.min(10, inRange.length); k++) {
      const z = inRange[Math.floor((k * inRange.length) / Math.min(10, inRange.length))];
      const n = inRange.filter((o) => Math.abs(o.x - z.x) <= MORTAR.radius && Math.abs(o.y - z.y) <= MORTAR.radius).length;
      if (n > bestN) (best = z), (bestN = n);
    }
    for (const z of inRange) {
      if (Math.hypot(z.x - best.x, z.y - best.y) > MORTAR.radius) continue;
      z.hp -= MORTAR.damage;
      z.lastHitBy = guard.id;
    }
    world.fx.blasts.push({ x: best.x, y: best.y, t: state.tick });
    world.fx.shells.push({ x1: c.x, y1: c.y, x2: best.x, y2: best.y, t: state.tick });
    if (state.doctrine === 'fire') napalm(world, best.x, best.y, MORTAR.radius);
  }
}
