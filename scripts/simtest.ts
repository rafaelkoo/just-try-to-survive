// Headless balance check: run many seeds with a simple auto-player.
// npx tsx scripts/simtest.ts [runs] [maxDays]
import { newWorld, step, deploy, orderAirdrop, gameClock, soldierPrice, soldiers, TICKS_PER_SECOND } from '../src/sim/world';

const runs = Number(process.argv[2] ?? 20);
const maxDays = Number(process.argv[3] ?? 10);
const autoplay = process.argv[4] !== 'idle';
const results: { days: number; mins1x: number; kills: number; rescued: number; peak: number; cause: string; soldiersMax: number }[] = [];
const actions: Record<string, number> = {};

for (let r = 0; r < runs; r++) {
  const w = newWorld(1000 + r);
  deploy(w, (w.map.w * 16) / 2, (w.map.h * 16) / 2);
  let soldiersMax = 1;
  const t0 = performance.now();
  while (w.state.phase === 'play' && w.state.tick < maxDays * 1440) {
    step(w);
    const sol = soldiers(w.state);
    soldiersMax = Math.max(soldiersMax, sol.length);
    for (const s of sol) actions[s.action] = (actions[s.action] ?? 0) + 1;
    if (autoplay && w.state.tick % 30 === 0 && sol.length) {
      const s = sol[0];
      if (s.ammo < 0.3 && w.state.money >= 80) orderAirdrop(w, 'ammo', s.x, s.y);
      else if (w.state.money >= soldierPrice(w.state) + 50) orderAirdrop(w, 'soldier', s.x, s.y);
    }
  }
  const ms = performance.now() - t0;
  const last = w.state.log.filter((l) => l.type === 'died' && l.data?.kind === 'soldier').at(-1);
  results.push({
    days: +(w.state.tick / 1440).toFixed(2),
    mins1x: +(w.state.tick / TICKS_PER_SECOND / 60).toFixed(1),
    kills: w.state.stats.kills,
    rescued: w.state.stats.rescued,
    peak: w.state.stats.peakZombies,
    cause: w.state.phase === 'over' ? String(last?.data?.cause ?? '?') : 'alive',
    soldiersMax,
  });
  if (r === 0) console.log(`run0 sim speed: ${((w.state.tick / ms) * 1000).toFixed(0)} ticks/s, end ${JSON.stringify(gameClock(w.state.tick))}`);
}
console.table(results);
const avg = (k: keyof (typeof results)[0]) => (results.reduce((a, b) => a + (b[k] as number), 0) / results.length).toFixed(1);
console.log('avg days', avg('days'), 'avg mins@1x', avg('mins1x'), 'kills', avg('kills'), 'rescued', avg('rescued'));
const tot = Object.values(actions).reduce((a, b) => a + b, 0);
console.log('soldier action share', Object.fromEntries(Object.entries(actions).map(([k, v]) => [k, (v / tot * 100).toFixed(1) + '%'])));
