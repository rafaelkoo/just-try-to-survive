// Base doctrines (據點流派): picked when the base is founded, one per run. Each has its own way the army deals
// damage, three facilities that come with the doctrine's own level, an active skill on a button, and (but one) a
// resource of its own made in a 'core' work room. Each doctrine levels up on its own between runs (medals earned in
// runs played with it). Its paired equipment style, worn as a set of three, makes the resource faster and the skill
// come round sooner. (Design: Rafael's tech-magic-bases.html.)
import type { World, WorldState, Zombie } from './world';
import { log, soldiers, insideBase, zombiesWithin, zombiesOnLine, lightFire, addSoldier, say } from './world';
import { setOn, StyleId } from './gear';
import { ZOMBIES } from './classes';
import { tileCenter, tileIndex, walkableTile } from './nav';
import { TILE } from './map';
import { wallMax } from './base';

export type DoctrineId = 'tech' | 'magic' | 'bio' | 'fire' | 'stealth';
export type DamageMode = 'pierce' | 'chain' | 'acid' | 'burst' | 'crit';
export interface Doctrine {
  id: DoctrineId;
  label: string;
  color: string;
  res: string; // the resource it runs on ('' = none)
  mode: DamageMode;
  modeLabel: string;
  modeDesc: string;
  pair: StyleId; // the equipment style that suits it
  facilities: [string, string, string]; // at doctrine level 1, 3, 5
  skill: { label: string; desc: string; cost: number; cd: number };
  cost?: string; // what it takes away
}
export const DOCTRINES: Doctrine[] = [
  {
    id: 'tech', label: '🔬 科技基地', color: '#38d6f5', res: '⚡ 電力', mode: 'pierce', modeLabel: '🎯 貫穿光束',
    modeDesc: '全軍（同炮台）改用光束槍：射得快兩成（每級再快 2%）；每一槍穿透成條射線，線上嘅喪屍全部捱足傷害；被射中嘅會麻痹：行慢一半，15% 定身（每級 +1%）',
    pair: 'fire',
    facilities: ['🛸 自動無人機：自己修受損嘅路障', '📡 EMP 塔：震退貼牆嘅喪屍，慢佢哋一陣', '🛰 軌道光束：每 10 個鐘向牆外最密嗰堆轟一次'],
    skill: { label: '⚡ 粒子光束掃射', desc: '據點正中射出一道高能光束，轉足一圈掃過成條城牆外面，掃中嘅喪屍全部重創', cost: 20, cd: 720 },
  },
  {
    id: 'magic', label: '🧿 玄學異能基地', color: '#c060ff', res: '📜 符紙', mode: 'chain', modeLabel: '⚡ 電弧連鎖',
    modeDesc: '打中之後電弧一路跳落去：3 隻起（每 2 級多 1 隻），每跳都係全傷害，3 格內搵下一隻',
    pair: 'sustain',
    facilities: ['☯ 八卦結界：牆外 2.5 格內嘅喪屍慢一半兼持續灼傷', '⚡ 引雷祭壇：每 1.5 個鐘劈最近牆嘅 5 隻', '☠ 控屍符陣：殺死嘅大隻喪屍有機會起身做我方屍兵'],
    skill: { label: '🌩 天雷', desc: '牆外 8 個方位輪流揀最硬嘅喪屍，共 30 隻各捱 8 點雷擊', cost: 15, cd: 600 },
  },
  {
    id: 'bio', label: '☣️ 生化毒氣基地', color: '#4cff50', res: '☣ 毒劑', mode: 'acid', modeLabel: '🦠 孢子傳染',
    modeDesc: '打中就種孢子：孢子會自己生多、持續蝕血、令佢行慢；打中帶孢子嘅會傳去隔籬，死嗰陣爆開傳晒成堆',
    pair: 'melee',
    facilities: ['☣ 毒氣擴散器：牆外 4 格內嘅喪屍種孢子', '🧪 抗體過濾站：據點入面嘅兵持續回血', '🦠 腐化：孢子爆開範圍大六成、傷害加倍'],
    skill: { label: '☁ 毒霧彈', desc: '四個方位最密嗰堆各放一團 5 格毒霧，維持 5 個鐘，入面嘅全部種孢子', cost: 15, cd: 600 },
  },
  {
    id: 'fire', label: '🔥 焦土火海基地', color: '#ff8c38', res: '🛢 火油', mode: 'burst', modeLabel: '🔥 火焰兵團',
    modeDesc: '狙擊手以外全軍用火焰噴射器（燒晒一片、地面著火，用火油）；冇油就用步槍，越射越快',
    pair: 'fortress',
    facilities: ['🔥 燃油火牆壕溝：抓牆嘅喪屍每下捱 2 點，牆腳著火', '💣 凝固汽油迫擊炮：每 5 個鐘轟最密嗰堆，留低火海', '🌋 焦土：所有火燒耐一倍'],
    skill: { label: '🔥 火海', desc: '成條城牆外面平均燒起火（最多 60 處）', cost: 20, cd: 720 },
  },
  {
    id: 'stealth', label: '🌑 暗影潛行基地', color: '#818cf8', res: '', mode: 'crit', modeLabel: '🌑 暗殺暴擊',
    modeDesc: '打大隻佬或者滿血嘅一定暴擊，其他 25% 機會暴擊；暴擊 ×3（5 級 ×3.5）；暴擊殺死即刻再開一槍',
    pair: 'ranged',
    facilities: ['🌑 熄燈靜默：夜晚據點嘅聲傳得近好多', '🔇 紅外線消音：開槍唔會引喪屍', '🌙 夜鷹：夜晚命中 +15%'],
    skill: { label: '💨 煙幕', desc: '4 個鐘內喪屍追唔到據點嘅聲', cost: 0, cd: 720 },
    cost: '平民生產慢 10%',
  },
];
export const doctrineOf = (id: string | undefined) => DOCTRINES.find((d) => d.id === id);
/** How a doctrine's shots look (soldiers, towers and turrets alike). */
export const DOC_BEAM: Record<string, 'pierce' | 'chainshot' | 'acid' | 'silent' | 'burst' | undefined> = { tech: 'pierce', magic: 'chainshot', bio: 'acid', stealth: 'silent', fire: 'burst' };
/** Doctrine levels from the experience (medals earned in runs with it): 1–10. */
export const DOC_LEVELS = [0, 40, 100, 200, 350, 550, 800, 1100, 1500, 2000];
export const docLevelOf = (xp: number) => DOC_LEVELS.filter((x) => xp >= x).length;
/** This run's doctrine and its level (0 = none chosen yet). */
export const doctrine = (s: WorldState) => doctrineOf(s.doctrine);
export const docLevel = (s: WorldState) => (s.doctrine ? Math.max(1, s.docLevel ?? 1) : 0);
/** Is a doctrine's facility n (0, 1, 2) working (levels 1, 3, 5)? */
export const facility = (s: WorldState, id: DoctrineId, n: number) => s.doctrine === id && docLevel(s) >= [1, 3, 5][n];
const paired = (s: WorldState) => !!doctrine(s) && setOn(s, doctrine(s)!.pair);
/** Ticks between uses of the active skill (shorter with the paired style's set worn). */
export const skillCd = (s: WorldState) => Math.round((doctrine(s)?.skill.cd ?? 0) * (paired(s) ? 0.7 : 1));
/** How much the core work room's output is worth (the paired set makes it 50% more). */
export const coreRate = (s: WorldState) => (paired(s) ? 1.5 : 1);
/** The doctrine's resource in store (fire runs on the oil tank). */
export const essence = (s: WorldState) => (s.doctrine === 'fire' ? s.base?.oil ?? 0 : s.base?.essence ?? 0);
function spend(s: WorldState, n: number): boolean {
  if (!s.base || essence(s) < n) return false;
  if (s.doctrine === 'fire') s.base.oil = (s.base.oil ?? 0) - n;
  else s.base.essence = (s.base.essence ?? 0) - n;
  return true;
}
/** Does the doctrine need its core work room (stealth runs on nothing)? */
export const needsCore = (s: WorldState) => !!doctrine(s)?.res && s.doctrine !== 'fire';

/** Choose the doctrine for this run (at founding). */
export function chooseDoctrine(world: World, id: DoctrineId) {
  const s = world.state;
  if (s.doctrine) return;
  s.doctrine = id;
  s.docLevel = docLevelOf(s.docXp?.[id] ?? 0);
  log(world, { type: 'doctrine', level: 'major', data: { id } });
}

// ── the way the army deals damage ──
/** Whether the last hitBonus was a crit (stealth: a crit that kills fires again at once). */
let critNow = false;
/** Extra damage on this hit from the doctrine (acid marks, crits). */
export function hitBonus(world: World, z: Zombie, dmg: number): number {
  const s = world.state;
  critNow = false;
  if (!s.doctrine) return 0;
  let extra = 0;
  if (s.doctrine === 'bio' && (z.acidUntil ?? 0) > s.tick) extra += 1;
  if (s.doctrine === 'stealth') {
    // an assassin's shot: sure on the big ones and on anything not yet touched, a quarter of the time otherwise (more
    // at night with the night hawk); a crit does three times the damage (3.5 from level 5)
    const big = z.kind === 'brute' || z.kind === 'titan' || z.kind === 'armored' || z.kind === 'charger';
    const odds = 0.25 + (facility(s, 'stealth', 2) && isNightNow(s) ? 0.15 : 0);
    if (big || z.hp >= ZOMBIES[z.kind].hp || world.rng.next() < odds) { extra += dmg * (docLevel(s) >= 5 ? 2.5 : 2); critNow = true; }
  }
  return extra;
}
const isNightNow = (s: WorldState) => {
  const m = (s.tick + 480) % 1440;
  return m >= 20 * 60 || m < 5 * 60;
};
/** After a hit landed (damage already taken off): what the doctrine adds — pierce, chain, acid, extra burst shot. */
export function afterHit(world: World, shooter: { id: number; x: number; y: number; streak?: number }, z: Zombie, dmg: number, range: number) {
  const s = world.state;
  const d = s.doctrine;
  if (!d) return;
  const lv = docLevel(s);
  if (d === 'tech') {
    // a beam, not a bullet: everything on the line out to the gun's reach takes the full hit
    const dd = Math.hypot(z.x - shooter.x, z.y - shooter.y) || 1;
    const reach = Math.max(range, dd) + TILE;
    const ex = shooter.x + ((z.x - shooter.x) / dd) * reach, ey = shooter.y + ((z.y - shooter.y) / dd) * reach;
    const hit = dmg * (1 + 0.05 * lv);
    // and it numbs: everything the beam touches is slowed for 2 s, and 15% of them (+1% a level) locked solid for 2.5 s
    // (giants are only slowed)
    const numb = (o: Zombie) => {
      o.shockUntil = Math.max(o.shockUntil ?? 0, s.tick + 20);
      if (o.kind !== 'titan' && world.rng.next() < 0.15 + 0.01 * lv) o.stunUntil = Math.max(o.stunUntil ?? 0, s.tick + 25);
    };
    numb(z);
    for (const o of zombiesOnLine(world, shooter.x, shooter.y, ex, ey, reach, 0.45 * TILE)) {
      if (o === z) continue;
      o.hp -= hit;
      if (o.lastHitBy < 0 || o.hp <= 0) o.lastHitBy = shooter.id;
      numb(o);
    }
    world.fx.shots.push({ x1: z.x, y1: z.y, x2: ex, y2: ey, t: s.tick, beam: 'pierce' });
  } else if (d === 'magic') {
    // the arc runs on from one to the next nearest it has not touched, full damage each time
    const n = 3 + Math.floor(lv / 2);
    const done = new Set<Zombie>([z]);
    let at = z;
    for (let k = 0; k < n; k++) {
      let next: Zombie | undefined, best = Infinity;
      for (const o of zombiesWithin(world, at.x, at.y, 3 * TILE)) {
        if (done.has(o)) continue;
        const q = (o.x - at.x) ** 2 + (o.y - at.y) ** 2;
        if (q < best) (best = q), (next = o);
      }
      if (!next) break;
      done.add(next);
      next.hp -= dmg;
      if (next.lastHitBy < 0 || next.hp <= 0) next.lastHitBy = shooter.id;
      world.fx.shots.push({ x1: at.x, y1: at.y, x2: next.x, y2: next.y, t: s.tick, beam: 'arc' });
      at = next;
    }
  } else if (d === 'fire') {
    // incendiary rounds: now and then a hit sets the ground under the target alight
    if (world.rng.next() < 0.06) lightFire(world, z.x, z.y, 30 * (facility(s, 'fire', 2) ? 2 : 1), shooter.id);
  } else if (d === 'bio') {
    // spores: one more on every hit; hitting one that already carries them shakes some onto the nearest clean one
    const had = (z.acidUntil ?? 0) > s.tick ? z.spores ?? 0 : 0;
    infect(world, z, had + 1);
    z.acidBy = shooter.id;
    if (had > 0) {
      let near: Zombie | undefined, best = Infinity;
      for (const o of zombiesWithin(world, z.x, z.y, 1.5 * TILE)) {
        if (o === z || (o.acidUntil ?? 0) > s.tick) continue;
        const q = (o.x - z.x) ** 2 + (o.y - z.y) ** 2;
        if (q < best) (best = q), (near = o);
      }
      if (near) infect(world, near, Math.ceil(had / 2));
    }
  } else if (d === 'stealth') {
    // a crit that kills: the shooter has the next one lined up already
    if (critNow && z.hp <= 0 && 'shootCd' in shooter) (shooter as { shootCd: number }).shootCd = 0;
  }
}
/** Bio doctrine: spores on a zombie (at least `n`, up to 10 + the doctrine level), for 400 ticks from now. */
export const SPORE_TICKS = 400;
export function infect(world: World, z: Zombie, n: number) {
  const s = world.state;
  const cap = 10 + docLevel(s);
  const had = (z.acidUntil ?? 0) > s.tick ? z.spores ?? 0 : 0;
  z.spores = Math.min(cap, Math.max(had, n));
  z.acidUntil = s.tick + SPORE_TICKS;
}
/** Burst ramp (fire doctrine): firing again soon after the last shot comes round faster, and every 4th shot is doubled. */
export function burstCooldown(world: World, h: { lastShot?: number; streak?: number }, cd: number): { cd: number; extra: boolean } {
  const s = world.state;
  // tech: beam rifles cycle faster — 20% at level 1, 2% more each level (38% at level 10)
  if (s.doctrine === 'tech') return { cd: Math.max(2, Math.round(cd * (0.8 - 0.02 * (docLevel(s) - 1)))), extra: false };
  if (s.doctrine !== 'fire') return { cd, extra: false };
  const soon = h.lastShot !== undefined && s.tick - h.lastShot <= cd * 2 + 2;
  h.streak = soon ? Math.min(5, (h.streak ?? 0) + 1) : 0;
  h.lastShot = s.tick;
  const lv = docLevel(s);
  return { cd: Math.max(2, Math.round(cd * (1 - (0.06 + 0.005 * lv) * h.streak))), extra: h.streak > 0 && h.streak % 4 === 0 };
}

// ── facilities, every 10 ticks ──
export function doctrineTick(world: World) {
  const s = world.state;
  const base = s.base;
  const d = s.doctrine;
  if (!base || !d) return;
  const lv = docLevel(s);
  const T = s.tick - 7; // (this runs on ticks ending in 7: the timings below count from there)
  const pow = 1 + 0.1 * (lv - 1);
  const { map, rng } = world;
  const wallsUp = () => s.barricades.filter((b) => b.hp > 0 && !b.old);
  const nearWall = (r: number) => {
    const out = new Set<Zombie>();
    const line = wallsUp();
    if (!line.length) return out;
    const step = Math.max(1, Math.floor(line.length / 60)); // (a sample of the line on a big base)
    for (let i = 0; i < line.length; i += step) {
      const c = tileCenter(map, line[i].tile);
      for (const z of zombiesWithin(world, c.x, c.y, r)) if (!insideBase(world, z.x, z.y)) out.add(z);
    }
    return out;
  };
  const densest = () => {
    const zs = s.zombies;
    let best: Zombie | null = null, n = 3;
    for (let k = 0; k < 14 && zs.length; k++) {
      const z = zs[Math.floor((k * zs.length) / 14)];
      if (z.hp <= 0 || insideBase(world, z.x, z.y)) continue;
      const c = zombiesWithin(world, z.x, z.y, 3 * TILE).length;
      if (c > n) (n = c), (best = z);
    }
    return best;
  };
  const hurt = (z: Zombie, n: number) => {
    z.hp -= n * pow;
    if (z.lastHitBy < 0) z.lastHitBy = -2;
  };

  if (d === 'tech') {
    if (T % 30 === 0) {
      // drones mend two damaged pieces of wall
      const max = wallMax(world);
      let k = 0;
      for (const w of wallsUp()) {
        if (k >= 2 || !max || w.hp >= max * 0.9 || !spend(s, 0.5)) continue;
        w.hp = Math.min(max, w.hp + 0.1 * max);
        k++;
      }
    }
    if (facility(s, 'tech', 1) && T % 60 === 0) {
      // EMP: the dead against the wall thrown back and slowed (bombers are left alone: tried defusing them, and the
      // base did worse — a bomber going off at the wall takes a crowd of the others with it)
      const hit = nearWall(1.5 * TILE);
      // (it keeps 30 back for the drones: a tried version that drained the store left the walls unmended)
      if (hit.size && essence(s) >= 30 && spend(s, 0.5)) {
        const home = baseCentre(world);
        for (const z of hit) {
          z.shockUntil = s.tick + 30;
          if (z.kind === 'titan') continue;
          const dd = Math.hypot(z.x - home.x, z.y - home.y) || 1;
          const nx = z.x + ((z.x - home.x) / dd) * TILE, ny = z.y + ((z.y - home.y) / dd) * TILE;
          if (walkableTile(map, tileIndex(map, nx, ny)) && !world.walls.has(tileIndex(map, nx, ny)) && insideBase(world, nx, ny) === insideBase(world, z.x, z.y)) (z.x = nx), (z.y = ny); // (never through the wall)
        }
      }
    }
    if (facility(s, 'tech', 2) && T % 600 === 0) {
      const t = densest();
      if (t && essence(s) >= 40 && spend(s, 10)) {
        for (const z of zombiesWithin(world, t.x, t.y, 4 * TILE)) hurt(z, 10);
        world.fx.blasts.push({ x: t.x, y: t.y, t: s.tick });
      }
    }
  } else if (d === 'magic') {
    if (T % 30 === 0) {
      const ring = nearWall(2.5 * TILE);
      if (ring.size && (s.tick % 60 !== 0 || spend(s, 1))) for (const z of ring) (z.shockUntil = s.tick + 30), hurt(z, 1);
    }
    if (facility(s, 'magic', 1) && T % 90 === 0) {
      const ring = [...nearWall(4 * TILE)].slice(0, 5);
      if (ring.length && spend(s, 1)) for (const z of ring) (hurt(z, 4), (world.fx.bolts ??= []).push({ x: z.x, y: z.y, t: s.tick }));
    }
  } else if (d === 'bio') {
    if (T % 30 === 0) {
      const ring = nearWall(4 * TILE);
      if (ring.size && (s.tick % 60 !== 0 || spend(s, 1))) for (const z of ring) infect(world, z, 1);
    }
    if (facility(s, 'bio', 1)) for (const h of soldiers(s)) if (h.hp > 0 && h.hp < 1 && insideBase(world, h.x, h.y)) h.hp = Math.min(1, h.hp + 0.003);
    // acid doing its work, and the clouds of the gas shell
    // spores: every 10 ticks they eat 0.15 a spore (more with the doctrine's level), and every 60 they grow by one
    const eat = 0.15 * (1 + 0.1 * (docLevel(s) - 1)), cap = 10 + docLevel(s);
    for (const z of s.zombies) {
      if ((z.acidUntil ?? 0) <= s.tick || !z.spores) continue;
      hurt(z, eat * z.spores);
      if (T % 60 === 0) z.spores = Math.min(cap, z.spores + 1);
    }
  } else if (d === 'fire') {
    if (facility(s, 'fire', 1) && T % 300 === 0) {
      const t = densest();
      if (t && spend(s, 5)) {
        for (const z of zombiesWithin(world, t.x, t.y, 3 * TILE)) hurt(z, 6);
        for (let k = 0; k < 5; k++) lightFire(world, t.x + (rng.next() - 0.5) * 4 * TILE, t.y + (rng.next() - 0.5) * 4 * TILE, 60 * (facility(s, 'fire', 2) ? 2 : 1), -2);
        world.fx.blasts.push({ x: t.x, y: t.y, t: s.tick });
      }
    }
  }
  // the gas shell's clouds (bio skill)
  if (s.gas?.length) {
    s.gas = s.gas.filter((g) => g.until > s.tick);
    for (const g of s.gas) for (const z of zombiesWithin(world, g.x, g.y, 5 * TILE)) (infect(world, z, 3), hurt(z, 1));
  }
  if (world.fx.bolts && world.fx.bolts.length > 60) world.fx.bolts.splice(0, world.fx.bolts.length - 60);
  // the dead raised by the talisman wither away
  if (T % 10 === 0) for (const h of s.humans) if (h.thrall && h.hp > 0) h.hp -= 0.003;
}

/** Fire doctrine, level 1: a zombie clawing the wall takes 2 and sets the foot of it alight. */
export function trench(world: World, z: Zombie, wx: number, wy: number) {
  const s = world.state;
  if (!facility(s, 'fire', 0) || !spend(s, 0.05)) return;
  z.hp -= 2;
  if (z.lastHitBy < 0) z.lastHitBy = -2;
  if (world.rng.next() < 0.1) lightFire(world, wx, wy, 60 * (facility(s, 'fire', 2) ? 2 : 1), -2);
}
/** Magic doctrine, level 5: a heavy one put down may get up again — on our side, for a while. */
export function raiseThrall(world: World, z: Zombie) {
  const s = world.state;
  if (!facility(s, 'magic', 2) || !(z.kind === 'brute' || z.kind === 'armored' || z.kind === 'charger')) return;
  if (s.humans.filter((h) => h.thrall).length >= 10 || world.rng.next() > 0.2 || !spend(s, 2)) return;
  const h = addSoldier(world, z.x, z.y, 'warrior');
  h.thrall = true;
  h.name = '屍兵';
  say(world, h, ['……']);
}
/** Bio doctrine: one that dies carrying spores bursts — everything within 2.5 tiles (4 with corruption, level 5) takes
 *  the spores it carried (twice that with corruption) and catches three quarters of them. */
export function acidBurst(world: World, z: Zombie) {
  const s = world.state;
  if ((z.acidUntil ?? 0) <= s.tick || !z.spores) return;
  const rot = facility(s, 'bio', 2);
  const n = z.spores;
  for (const o of zombiesWithin(world, z.x, z.y, (rot ? 4 : 2.5) * TILE)) {
    if (o === z || o.hp <= 0) continue;
    o.hp -= n * (rot ? 0.5 : 0.25);
    if (o.lastHitBy < 0) o.lastHitBy = -2;
    infect(world, o, Math.ceil(n * 0.75));
  }
  if (n >= 6 && world.rng.next() < 0.3) world.fx.blasts.push({ x: z.x, y: z.y, t: s.tick });
}
/** Stealth doctrine: how far the zone's din carries (at night, level 1: far less). */
export const dinFactor = (s: WorldState) => (s.doctrine === 'stealth' && (isNightNow(s) || (s.smokeUntil ?? 0) > s.tick) ? 0.4 : 1) * ((s.smokeUntil ?? 0) > s.tick ? 0 : 1);
/** Stealth doctrine, level 3: gunfire draws nothing. */
export const silent = (s: WorldState) => facility(s, 'stealth', 1);

/** The middle of the base: the centre of all its land (not the HQ door, which can sit at one edge). Every active
 *  skill goes out from here, so it reaches every side alike. Kept until the land changes. */
let centreOf: { mask: Uint8Array; n: number; x: number; y: number } | undefined;
export function baseCentre(world: World): { x: number; y: number } {
  const { map } = world;
  const mask = world.territory;
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i] === 1 ? 1 : 0;
  if (centreOf && centreOf.mask === mask && centreOf.n === n) return centreOf;
  let sx = 0, sy = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] === 1) (sx += i % map.w), (sy += Math.floor(i / map.w));
  const c = n ? { x: (sx / n + 0.5) * TILE, y: (sy / n + 0.5) * TILE } : tileCenter(map, world.state.base!.door);
  centreOf = { mask, n, ...c };
  return c;
}

/** The active skill: on the button (or the commander's call). Returns a reason it cannot be used, or null. */
export function skillProblem(world: World): string | null {
  const s = world.state;
  const d = doctrine(s);
  if (!d || !s.base) return '未揀據點流派';
  const left = (s.skillAt ?? -99999) + skillCd(s) - s.tick;
  if (left > 0) return `冷卻緊（仲有 ${Math.ceil(left / 60)} 個鐘）`;
  if (essence(s) < d.skill.cost) return `${d.res} 唔夠（要 ${d.skill.cost}）`;
  return null;
}
export function useSkill(world: World): string | null {
  const why = skillProblem(world);
  if (why) return why;
  const s = world.state;
  const d = doctrine(s)!;
  const { map } = world;
  spend(s, d.skill.cost);
  s.skillAt = s.tick;
  const home = baseCentre(world);
  s.skillFrom = { x: home.x, y: home.y };
  const pow = 1 + 0.1 * (docLevel(s) - 1);
  const outside = () => s.zombies.filter((z) => z.hp > 0 && !insideBase(world, z.x, z.y));
  // which of `k` equal slices of the compass round the centre a point is in
  const slice = (x: number, y: number, k: number) => Math.floor(((Math.atan2(y - home.y, x - home.x) + Math.PI + Math.PI / k) / (Math.PI * 2)) * k) % k; // (slices centred on north / east / south / west)
  if (d.id === 'tech') {
    // a beam from the centre of the base, swung right round once: every side of the wall gets it alike. It reaches
    // past the farthest standing wall piece (6 tiles beyond, 12 tiles at least)
    let far = 0;
    for (const b of s.barricades) if (b.hp > 0 && !b.old) { const c = tileCenter(map, b.tile); far = Math.max(far, Math.hypot(c.x - home.x, c.y - home.y)); }
    const r = Math.min(60 * TILE, Math.max(12 * TILE, far + 6 * TILE));
    const a0 = world.rng.next() * Math.PI * 2, dir = world.rng.next() < 0.5 ? 1 : -1;
    s.sweep = { x: home.x, y: home.y, a0, a1: a0 + dir * Math.PI * 2, t: s.tick, pow, r };
  } else if (d.id === 'magic') {
    // 30 bolts on the toughest outside, shared round the compass: the toughest in each of eight slices in turn
    const bins: Zombie[][] = Array.from({ length: 8 }, () => []);
    for (const z of outside()) bins[slice(z.x, z.y, 8)].push(z);
    for (const b of bins) b.sort((a, b2) => b2.hp - a.hp);
    const out: Zombie[] = [];
    for (let k = 0; out.length < 30 && bins.some((b) => b.length > k); k++) for (const b of bins) if (b[k] && out.length < 30) out.push(b[k]);
    for (const z of out) {
      z.hp -= 8 * pow;
      if (z.lastHitBy < 0) z.lastHitBy = -2;
      (world.fx.bolts ??= []).push({ x: z.x, y: z.y, t: s.tick });
    }
  } else if (d.id === 'bio') {
    // a gas shell on the thickest group in each quarter round the centre (up to four clouds, wherever the dead are)
    const bins: Zombie[][] = [[], [], [], []];
    for (const z of outside()) bins[slice(z.x, z.y, 4)].push(z);
    for (const zs of bins) {
      if (!zs.length) continue;
      let best = zs[0], n = -1;
      for (let k = 0; k < 10; k++) {
        const z = zs[Math.floor((k * zs.length) / 10)];
        const c = zombiesWithin(world, z.x, z.y, 4 * TILE).length;
        if (c > n) (n = c), (best = z);
      }
      (s.gas ??= []).push({ x: best.x, y: best.y, until: s.tick + 300 });
    }
  } else if (d.id === 'fire') {
    // fire set 2 tiles out from the wall, outward from the centre: up to 60 patches spaced evenly right round the line
    // (every other piece on a small base)
    const line = s.barricades.filter((b) => b.hp > 0 && !b.old).map((b) => tileCenter(map, b.tile));
    line.sort((p, q) => Math.atan2(p.y - home.y, p.x - home.x) - Math.atan2(q.y - home.y, q.x - home.x));
    const gap = Math.max(2, line.length / 60);
    for (let f = 0; f < line.length; f += gap) {
      const c = line[Math.floor(f)];
      const dd = Math.hypot(c.x - home.x, c.y - home.y) || 1;
      lightFire(world, c.x + ((c.x - home.x) / dd) * 2 * TILE, c.y + ((c.y - home.y) / dd) * 2 * TILE, 200 * (facility(s, 'fire', 2) ? 2 : 1), -2);
    }
  } else if (d.id === 'stealth') {
    s.smokeUntil = s.tick + 240;
    for (const z of s.zombies) (z.alertUntil = 0), (z.hunting = false);
  }
  log(world, { type: 'skill', level: 'major', data: { id: d.id } });
  return null;
}
/** The tech skill's beam: how far it reaches, and how long the sweep takes. */
export const SWEEP_REACH = 22 * TILE;
export const SWEEP_TICKS = 60; // (a full turn)
/** Every tick while the beam is sweeping: anything under it takes a heavy hit, once per sweep. */
export function sweepTick(world: World) {
  const s = world.state;
  const sw = s.sweep;
  if (!sw) return;
  const p = (s.tick - sw.t) / SWEEP_TICKS;
  if (p > 1) return void (s.sweep = undefined);
  const a = sw.a0 + (sw.a1 - sw.a0) * p;
  const R = sw.r ?? SWEEP_REACH;
  const ex = sw.x + Math.cos(a) * R, ey = sw.y + Math.sin(a) * R;
  for (const z of zombiesOnLine(world, sw.x, sw.y, ex, ey, R, 0.9 * TILE)) {
    if (z.sweptAt === sw.t) continue;
    z.sweptAt = sw.t;
    z.hp -= 12 * sw.pow;
    if (z.lastHitBy < 0 || z.hp <= 0) z.lastHitBy = -2;
    if (world.rng.next() < 0.08) world.fx.burns.push({ x: z.x, y: z.y, t: s.tick });
  }
}

/** Commander (auto-command): uses the skill when the dead are thick at the walls. Every 30 ticks. */
export function commanderSkill(world: World) {
  const s = world.state;
  // (the player's setting; left unset, it follows auto-command)
  if (!(s.skillAuto ?? s.auto) || !s.doctrine || !s.base || skillProblem(world)) return;
  // the dead thick against the wall (a sample of the line), or inside it
  const line = s.barricades.filter((b) => b.hp > 0 && !b.old);
  let near = 0;
  const step = Math.max(1, Math.floor(line.length / 40));
  for (let i = 0; i < line.length; i += step) {
    const c = tileCenter(world.map, line[i].tile);
    near += zombiesWithin(world, c.x, c.y, 3 * TILE).length * step;
  }
  for (const z of s.zombies) if (z.hp > 0 && insideBase(world, z.x, z.y)) near += 3;
  if (near >= 60) useSkill(world);
}
