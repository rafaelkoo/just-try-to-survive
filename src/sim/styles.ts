// What the newer pieces of equipment and the style set bonuses do every few ticks: mines outside the wall, the
// war cry round the close-quarters men, the medical helicopter, the free riflemen of a mass army, and the
// steady mending of a sustain army.
import type { World } from './world';
import { soldiers, insideBase, zombiesWithin, say } from './world';
import { gear, setOn } from './gear';
import { tileCenter, tileIndex, walkableTile } from './nav';
import { TILE } from './map';

/** Every 10 ticks. */
export function stylesTick(world: World) {
  const { state, map, rng } = world;
  const base = state.base;
  if (!base) return;
  const sol = soldiers(state);

  // 💣 minefield: every two hours a few more mines go down a couple of tiles out from the wall line
  const mn = gear(state, 'mines');
  if (mn) {
    const mines = (state.mines ??= []);
    if (state.tick % 120 === 5 && mines.length < 12 + 4 * mn) {
      const home = tileCenter(map, base.door);
      const line = state.barricades.filter((b) => b.hp > 0 && !b.old);
      for (let k = 0; k < 2 + mn && line.length && mines.length < 12 + 4 * mn; k++) {
        const c = tileCenter(map, line[rng.int(0, line.length - 1)].tile);
        const d = Math.hypot(c.x - home.x, c.y - home.y) || 1;
        const x = c.x + ((c.x - home.x) / d) * 2.5 * TILE, y = c.y + ((c.y - home.y) / d) * 2.5 * TILE;
        if (walkableTile(map, tileIndex(map, x, y)) && !insideBase(world, x, y)) mines.push({ x, y });
      }
    }
    for (let i = mines.length - 1; i >= 0; i--) {
      const m = mines[i];
      if (!zombiesWithin(world, m.x, m.y, 0.6 * TILE).length) continue;
      for (const z of zombiesWithin(world, m.x, m.y, 1.5 * TILE)) {
        z.hp -= 6 + 2 * mn;
        if (z.lastHitBy < 0) z.lastHitBy = -2;
      }
      world.fx.blasts.push({ x: m.x, y: m.y, t: state.tick });
      mines.splice(i, 1);
    }
  }

  // 📯 war cry: everyone within three tiles of a close-quarters man is steadied and fires faster
  if (gear(state, 'warcry')) {
    const ws = sol.filter((h) => h.cls === 'warrior');
    if (ws.length) for (const h of sol) for (const w of ws) if (Math.abs(w.x - h.x) <= 3 * TILE && Math.abs(w.y - h.y) <= 3 * TILE) {
      h.rallyUntil = state.tick + 12;
      h.shakenUntil = undefined;
      break;
    }
  }

  // 🚑 medical helicopter: a badly hurt man outside the walls is flown home
  const mv = gear(state, 'medevac');
  if (mv && state.tick - (state.medevacAt ?? -999) >= 300 - 40 * mv) {
    const hurt = sol.find((h) => h.hp > 0 && h.hp < 0.25 && !insideBase(world, h.x, h.y));
    if (hurt) {
      const c = tileCenter(map, base.door);
      (hurt.x = c.x), (hurt.y = c.y), (hurt.px = c.x), (hurt.py = c.y);
      hurt.path = [];
      hurt.hp = Math.min(1, hurt.hp + 0.1 * mv);
      state.medevacAt = state.tick;
      say(world, hurt, ['救咗我返嚟…']);
    }
  }

  // 👥 mass set: a rifleman dropped at the main door every six hours
  if (setOn(state, 'mass') && state.tick % 360 === 5) {
    const c = tileCenter(map, base.door);
    state.drops.push({ at: state.tick + 20, x: c.x, y: c.y, what: 'soldier', cls: 'rifle' });
  }

  // 🩺 sustain set: everyone mends a little, wherever he is
  if (setOn(state, 'sustain')) for (const h of sol) if (h.hp > 0 && h.hp < 1) h.hp = Math.min(1, h.hp + 0.002);
}
