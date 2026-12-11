// The fortress phase: once a district is freed (or the zone carries on into endless mode) every horde beaten off
// earns defence points, and those buy special upgrades — the wall the army can fight from, and unique upgrades
// for the towers, the wall line and the turrets.
import { TILE } from './map';
import { tileCenter, nearestWalkable } from './nav';
import type { World, WorldState, Human } from './world';
import { log } from './world';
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
const POINTS: Record<ZombieKind, number> = { walker: 0.01, runner: 0.015, brute: 0.1, bomber: 0.03 };
export function earnKill(world: World, kind: ZombieKind) {
  const b = world.state.base;
  if (b && fortressOn(world.state)) b.points = (b.points ?? 0) + POINTS[kind];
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
  const home = tileCenter(world.map, b.door);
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
  for (const id of BUY_ORDER) {
    if (b.specials?.includes(id)) continue;
    if (id === 'twin' && !(b.turrets ?? []).some((t) => t.hp > 0)) continue; // nothing to fit it to
    if (id === 'oil' && !hasRampart(world)) continue;
    buySpecial(world, id); // (not enough yet: it waits for this one instead of skipping ahead)
    return;
  }
  // everything bought (or not applicable): men, keeping a little in hand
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
export function wallPost(world: World, h: Human): number {
  // (rampart pieces if there are any yet; before that, any standing piece of the line)
  let posts = world.state.barricades.filter((w) => w.ramp && w.hp > 0);
  if (!posts.length) posts = world.state.barricades.filter((w) => w.hp > 0 && !w.old);
  const b = world.state.base;
  if (!posts.length || !b) return -1;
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
  }
}
