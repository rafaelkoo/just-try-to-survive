// Layer 2: squads, a shared blackboard, and the leader handing out roles.
//
// Soldiers never message each other directly. They write what they see on their
// squad's blackboard; the leader reads the board and gives each member a role;
// a role only adds a bonus to that member's own Utility AI scores, so in an
// emergency a soldier can still ignore it.
import { TILE } from './map';
import { World, Human, WorldState, log, soldiers, strays, humanById, isNight } from './world';
import { tileCenter } from './nav';

export type Role = 'lead' | 'guard' | 'scavenger' | 'rescuer' | 'cover' | 'tower';

export interface BoardEntry {
  kind: 'civilian' | 'threat' | 'help';
  x: number;
  y: number;
  id: number; // civilian id / soldier id calling for help / -1 for threats
  n: number; // zombies seen (threat)
  by: string; // who wrote it
  t: number; // tick written
}

export interface Squad {
  id: number;
  leader: number; // soldier id
  members: number[]; // soldier ids, leader included
  board: BoardEntry[];
}

export const SQUAD_RADIUS = 10 * TILE; // soldiers this close (chained) form one squad
export const MAX_SQUAD = 4;
const SIGHT = 8 * TILE;
const EXPIRE: Record<BoardEntry['kind'], number> = { civilian: 300, threat: 150, help: 60 };

export const ROLE_LABEL: Record<Role, string> = {
  lead: '隊長',
  guard: '守衛',
  scavenger: '搜物資',
  rescuer: '救人',
  cover: '支援隊友',
  tower: '守塔',
};

export function squadOf(s: WorldState, h: Human): Squad | undefined {
  return s.squads.find((q) => q.id === h.squadId);
}

const byId = (s: WorldState, id: number) => humanById(s, id);

// ── forming squads ───────────────────────────────────────────────────────
/** Group soldiers that are near each other. Keeps squad ids and leaders when it can. */
export function updateSquads(world: World) {
  const { state } = world;
  const sols = soldiers(state);
  const unassigned = new Set(sols.map((h) => h.id));
  const groups: Human[][] = [];
  const cells = new Map<number, Human[]>();
  for (const h of sols) {
    const k = Math.floor(h.x / SQUAD_RADIUS) * 4096 + Math.floor(h.y / SQUAD_RADIUS);
    const c = cells.get(k);
    if (c) c.push(h);
    else cells.set(k, [h]);
  }

  // flood-fill clusters, then cut big clusters into squads of MAX_SQUAD
  for (const start of sols) {
    if (!unassigned.has(start.id)) continue;
    const cluster: Human[] = [];
    const queue = [start];
    unassigned.delete(start.id);
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi];
      cluster.push(cur);
      // (only the soldiers in the nine cells round this one: with four hundred of them, everyone against
      // everyone was a visible hitch every time squads were redrawn)
      const cx = Math.floor(cur.x / SQUAD_RADIUS), cy = Math.floor(cur.y / SQUAD_RADIUS);
      for (let gy = cy - 1; gy <= cy + 1; gy++) {
        for (let gx = cx - 1; gx <= cx + 1; gx++) {
          const cell = cells.get(gx * 4096 + gy);
          if (!cell) continue;
          for (const o of cell) {
            if (!unassigned.has(o.id)) continue;
            if (Math.hypot(o.x - cur.x, o.y - cur.y) <= SQUAD_RADIUS) {
              unassigned.delete(o.id);
              queue.push(o);
            }
          }
        }
      }
    }
    // keep old squad-mates together when cutting
    cluster.sort((a, b) => (a.squadId ?? 0) - (b.squadId ?? 0) || a.id - b.id);
    for (let i = 0; i < cluster.length; i += MAX_SQUAD) groups.push(cluster.slice(i, i + MAX_SQUAD));
  }

  const old = state.squads;
  const next: Squad[] = [];
  for (const g of groups) {
    // reuse the old squad most members came from
    const counts = new Map<number, number>();
    for (const h of g) if (h.squadId !== undefined) counts.set(h.squadId, (counts.get(h.squadId) ?? 0) + 1);
    let reuse: Squad | undefined;
    let best = 0;
    for (const [id, c] of counts) {
      const q = old.find((o) => o.id === id);
      if (q && c > best && !next.includes(q)) {
        best = c;
        reuse = q;
      }
    }
    const squad: Squad = reuse ?? { id: state.nextId++, leader: -1, members: [], board: [] };
    const before = new Set(squad.members);
    squad.members = g.map((h) => h.id);
    for (const h of g) h.squadId = squad.id;

    // leader: keep the old one if still here, else the most experienced healthy soldier
    const oldLeader = squad.leader;
    if (!squad.members.includes(squad.leader)) {
      const pick = [...g].sort((a, b) => b.kills + b.hp * 10 - (a.kills + a.hp * 10))[0];
      squad.leader = pick.id;
    }
    next.push(squad);

    const joined = g.filter((h) => !before.has(h.id));
    if (g.length >= 2 && (!reuse || joined.length)) {
      const leader = byId(state, squad.leader)!;
      log(world, {
        type: 'squad',
        level: 'major',
        who: leader.name,
        x: leader.x,
        y: leader.y,
        data: { names: g.map((h) => h.name).join('、'), joined: joined.map((h) => h.name).join('、'), isNew: reuse ? 0 : 1 },
      });
    } else if (reuse && oldLeader !== squad.leader && oldLeader !== -1 && g.length >= 2) {
      const leader = byId(state, squad.leader)!;
      log(world, { type: 'leader', level: 'major', who: leader.name, x: leader.x, y: leader.y });
    }
  }
  state.squads = next;
}

// ── blackboard ───────────────────────────────────────────────────────────
function upsert(board: BoardEntry[], e: BoardEntry) {
  const same =
    e.kind === 'threat'
      ? board.find((b) => b.kind === 'threat' && Math.hypot(b.x - e.x, b.y - e.y) < 4 * TILE)
      : board.find((b) => b.kind === e.kind && b.id === e.id);
  if (same) Object.assign(same, e);
  else board.push(e);
}

/** A tower lookout's alarm goes onto every squad's board. */
export function postThreat(world: World, x: number, y: number, n: number, by: string) {
  for (const squad of world.state.squads) upsert(squad.board, { kind: 'threat', x, y, id: -1, n, by, t: world.state.tick });
}

/** A soldier writes what it can see onto its squad's board. Called every decision (0.5 s). */
export function writeBoard(world: World, h: Human, nearZombies: number) {
  const { state } = world;
  const squad = squadOf(state, h);
  if (!squad) return;
  const t = state.tick;
  for (const o of strays(state)) {
    if (Math.hypot(o.x - h.x, o.y - h.y) <= SIGHT) upsert(squad.board, { kind: 'civilian', x: o.x, y: o.y, id: o.id, n: 0, by: h.name, t });
  }
  if (nearZombies >= 4) upsert(squad.board, { kind: 'threat', x: h.x, y: h.y, id: -1, n: nearZombies, by: h.name, t });

  const inTrouble = h.hp < 0.4 || (h.action === 'flee' && nearZombies >= 3) || (h.ammo < 0.1 && nearZombies > 0);
  const already = squad.board.some((b) => b.kind === 'help' && b.id === h.id);
  if (inTrouble && squad.members.length > 1) {
    if (!already) log(world, { type: 'help', level: 'minor', who: h.name, x: h.x, y: h.y });
    upsert(squad.board, { kind: 'help', x: h.x, y: h.y, id: h.id, n: nearZombies, by: h.name, t });
  }
}

function cleanBoard(world: World, squad: Squad) {
  const { state } = world;
  squad.board = squad.board.filter((b) => {
    if (state.tick - b.t > EXPIRE[b.kind]) return false;
    if (b.kind === 'civilian') {
      const c = byId(state, b.id);
      return !!c && !c.recruited;
    }
    if (b.kind === 'help') return squad.members.includes(b.id);
    return true;
  });
}

// ── leader hands out roles ───────────────────────────────────────────────
export function assignRoles(world: World) {
  const { state } = world;
  // towers: forget guards who died or were given another job
  const towers = state.base?.towers ?? [];
  for (const t of towers) {
    const g = byId(state, t.guard);
    if (!g || g.role !== 'tower') t.guard = -1;
  }
  for (const squad of state.squads) {
    cleanBoard(world, squad);
    const members = squad.members.map((id) => byId(state, id)).filter((h): h is Human => !!h);
    const leader = members.find((m) => m.id === squad.leader);
    if (!leader) continue;
    const prevRoles = new Map(members.map((m) => [m.id, m.role]));
    for (const m of members) {
      m.role = m.id === squad.leader ? 'lead' : 'guard';
      m.roleTarget = -1;
    }
    if (members.length >= 2) {
      const free = () => members.filter((m) => m.role === 'guard');

      // 1. someone calling for help → the closest healthy free member covers them
      for (const call of squad.board.filter((b) => b.kind === 'help')) {
        const helper = free()
          .filter((m) => m.id !== call.id && m.hp > 0.5 && m.ammo > 0.25)
          .sort((a, b) => Math.hypot(a.x - call.x, a.y - call.y) - Math.hypot(b.x - call.x, b.y - call.y))[0];
        if (helper) {
          helper.role = 'cover';
          helper.roleTarget = call.id;
          if (prevRoles.get(helper.id) !== 'cover') {
            log(world, { type: 'cover', level: 'minor', who: helper.name, x: helper.x, y: helper.y, data: { target: call.by } });
          }
        }
      }

      // 1b. towers at the base → snipers first, then riflemen, climb up
      //     (half the squad by day, everyone who fits at night or when told to defend)
      manTowers(world, squad, free(), prevRoles);

      // 2. squad short on supplies → the healthiest free member goes to fetch
      const low = members.some((m) => m.ammo < 0.4 || m.food < 0.35 || (m.meds === 0 && m.hp < 0.7));
      if (low) {
        const fetcher = free().sort((a, b) => b.hp - a.hp)[0];
        if (fetcher) fetcher.role = 'scavenger';
      }

      // 3. a civilian on the board → one free member goes for them (not when told to defend)
      const civ = squad.board.find((b) => b.kind === 'civilian');
      if (civ && state.priority !== 'defend') {
        const rescuer = free().sort((a, b) => Math.hypot(a.x - civ.x, a.y - civ.y) - Math.hypot(b.x - civ.x, b.y - civ.y))[0];
        if (rescuer) {
          rescuer.role = 'rescuer';
          rescuer.roleTarget = civ.id;
        }
      }
    }
    if (members.length === 1) manTowers(world, squad, members, prevRoles);
    for (const m of members) {
      if (prevRoles.get(m.id) !== m.role) {
        log(world, { type: 'role', level: 'debug', who: m.name, x: m.x, y: m.y, data: { role: m.role ?? 'guard' } });
      }
    }
  }
}

// ── sharing supplies between squad-mates standing together ──────────────
export function shareSupplies(world: World) {
  const { state } = world;
  for (const squad of state.squads) {
    const members = squad.members.map((id) => byId(state, id)).filter((h): h is Human => !!h);
    for (const giver of members) {
      for (const taker of members) {
        if (giver === taker || Math.hypot(giver.x - taker.x, giver.y - taker.y) > 1.5 * TILE) continue;
        let what = '';
        if (giver.ammo > 0.6 && taker.ammo < 0.25) {
          giver.ammo -= 0.25;
          taker.ammo += 0.25;
          what = 'ammo';
        } else if (giver.food > 0.6 && taker.food < 0.25) {
          giver.food -= 0.25;
          taker.food += 0.25;
          what = 'food';
        } else if (giver.meds >= 2 && taker.meds === 0) {
          giver.meds--;
          taker.meds++;
          what = 'med';
        }
        if (what) log(world, { type: 'share', level: 'minor', who: giver.name, x: giver.x, y: giver.y, data: { to: taker.name, need: what } });
      }
    }
  }
}

/** Threat entries on this soldier's board near a point (used to avoid dangerous supply runs). */
export function knownThreatNear(state: WorldState, h: Human, x: number, y: number, radius = 5 * TILE): boolean {
  const squad = squadOf(state, h);
  return !!squad && squad.board.some((b) => b.kind === 'threat' && Math.hypot(b.x - x, b.y - y) < radius);
}

const TOWER_PREF: Record<string, number> = { sniper: 0, rifle: 1, engineer: 2, medic: 3 };

/** Leader puts soldiers on free towers. Lone soldiers only climb at night. */
function manTowers(world: World, squad: Squad, free: Human[], prevRoles: Map<number, Role | undefined>) {
  const { state } = world;
  const base = state.base;
  if (!base?.towers?.length) return;
  const door = tileCenter(world.map, base.door);
  const leader = byId(state, squad.leader);
  if (!leader || Math.hypot(leader.x - door.x, leader.y - door.y) > 20 * TILE) return; // squad is away from home
  const urgent = isNight(state.tick) || state.priority === 'defend' || squad.board.some((b) => b.kind === 'threat');
  if (squad.members.length === 1 && !urgent) return;
  const quota = urgent ? free.length : Math.ceil(squad.members.length / 2);
  const pool = free
    .filter((m) => m.hp > 0.35 && m.ammo > 0.15 && m.cls !== 'warrior') // (a blade is no use up a tower)
    .sort((a, b) => TOWER_PREF[a.cls ?? 'rifle'] - TOWER_PREF[b.cls ?? 'rifle']);
  let used = 0;
  for (const m of pool) {
    if (used >= quota) break;
    // keep the tower they already hold, else the closest empty one
    let t = base.towers.find((w) => w.guard === m.id);
    if (!t) {
      // rooftop nests are for snipers only, and snipers take them first
      const sniper = m.cls === 'sniper';
      t = base.towers
        .filter((w) => w.guard === -1 && (!w.nest || sniper))
        .sort((a, b) => {
          if (sniper && !!a.nest !== !!b.nest) return a.nest ? -1 : 1;
          const ca = tileCenter(world.map, a.tile);
          const cb = tileCenter(world.map, b.tile);
          return Math.hypot(ca.x - m.x, ca.y - m.y) - Math.hypot(cb.x - m.x, cb.y - m.y);
        })[0];
    }
    if (!t) break;
    t.guard = m.id;
    m.role = 'tower';
    m.roleTarget = t.tile;
    used++;
    if (prevRoles.get(m.id) !== 'tower') {
      const c = tileCenter(world.map, t.tile);
      log(world, { type: 'tower', level: 'debug', who: m.name, x: c.x, y: c.y, data: { cls: m.cls ?? 'rifle' } });
    }
  }
}
