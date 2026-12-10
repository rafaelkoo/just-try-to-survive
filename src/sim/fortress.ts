// The fortress phase: once a district is freed (or the zone carries on into endless mode) every horde beaten off
// earns defence points, and those buy special upgrades — the wall the army can fight from, and unique upgrades
// for the towers, the wall line and the turrets.
import { TILE } from './map';
import { tileCenter } from './nav';
import type { World, WorldState, Human } from './world';
import { log } from './world';
import type { ZombieKind } from './classes';

export type Special = 'rampart' | 'searchlight' | 'tesla' | 'mortar' | 'oil' | 'twin';
export const SPECIALS: { id: Special; label: string; group: string; desc: string; cost: number; needs?: Special }[] = [
  { id: 'rampart', label: '🏯 城牆', group: '圍牆', cost: 15, desc: '路障改建做城牆：血 +50%；企喺牆邊（1.6 格內）嘅兵當係守城——射程 +2 格、命中 +10%、畀咬少一半；有警報時士兵會企到牆邊' },
  { id: 'oil', label: '🔥 火油槽', group: '圍牆', cost: 30, needs: 'rampart', desc: '喪屍每抓一下牆，自己受 1 點傷' },
  { id: 'searchlight', label: '🔦 探照燈陣', group: '哨塔', cost: 20, desc: '哨塔上嘅兵射程再 +2 格、命中再 +10%' },
  { id: 'tesla', label: '⚡ 電網', group: '哨塔', cost: 30, desc: '哨塔 3 格內嘅喪屍行慢一半' },
  { id: 'mortar', label: '💣 迫擊炮', group: '哨塔', cost: 45, needs: 'searchlight', desc: '有人守嘅哨塔每 90 tick 向 12 格內最密嗰堆喪屍開一炮：2 格內 4 點傷' },
  { id: 'twin', label: '🔫 雙管炮台', group: '炮台', cost: 30, desc: '自動炮台開火快 40%' },
];

/** Points and specials are a thing once the district is freed or the zone has gone on into endless mode. */
export const fortressOn = (s: WorldState) => !!s.liberated || s.endless !== undefined;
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
  if (!fortressOn(world.state)) return '要解放咗成區、或者入咗無盡模式先有';
  if (b.specials?.includes(id)) return '已經有';
  const sp = SPECIALS.find((x) => x.id === id)!;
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
  if (id === 'rampart') for (const w of world.state.barricades) if (w.hp > 0) w.hp *= 1.5; // the standing line is raised as it is
  log(world, { type: 'special', level: 'major', data: { id } });
  return null;
}

/** Commander: buys what it can afford, in list order (the wall first). */
export function commanderSpecials(world: World) {
  if (!world.state.base || !fortressOn(world.state)) return;
  for (const sp of SPECIALS) if (!specialProblem(world, sp.id)) return void buySpecial(world, sp.id);
}

/** Standing at the rampart: on the base's side, within 1.6 tiles of a piece of wall that is up. */
const WALL_REACH = 1.6 * TILE;
export function onRampart(world: World, h: { x: number; y: number }): boolean {
  if (!hasSpecial(world, 'rampart')) return false;
  for (const w of world.state.barricades) {
    if (w.hp <= 0) continue;
    const c = tileCenter(world.map, w.tile);
    if (Math.abs(c.x - h.x) <= WALL_REACH && Math.abs(c.y - h.y) <= WALL_REACH) return true;
  }
  return false;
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
  }
}
