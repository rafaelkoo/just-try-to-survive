import './style.css';
import { watchIcons, splitIcon, iconEl } from './ui/icons';
watchIcons(document.body); // the icon pack instead of OS emoji, everywhere in the UI
import { registerSW } from 'virtual:pwa-register';
import { randomSeed } from './sim/rng';
import { TILE } from './sim/map';
import {
  World,
  Human,
  Priority,
  PendingDrop,
  newWorld,
  loadWorld,
  step,
  gameClock,
  deploy,
  orderAirdrop,
  setMarker,
  clearMarker,
  soldierPrice,
  dropPrice,
  baseCandidate,
  PRICES,
  TICKS_PER_SECOND,
  continueEndless,
  carryFrom,
  RANKS,
  TRAITS,
  traitOf,
  shaken,
  rankOf,
  rankOfSoldier,
  MODS,
  ModId,
  Buffs,
  liberateNeed,
  liberateLeft,
  LIBERATE_HOLD,
  soldiers as liveSoldiers,
  Carry,
  endlessDays,
  siegeNight,
  waveMight,
  greatAssault,
  hordeFactor,
  airstrike,
  KIT,
  MASTERY_MAX,
  masteryCost,
} from './sim/world';
import { LogEvent } from './sim/log';
import { Renderer, SKINS, SKIN_COST } from './render/renderer';
import { GEAR, CMD_LEVELS, CMD_MAX, commanderLevel, toNextLevel, gearSlots, gearOf, gearTier, loadout, SLOT_LEVELS, GEAR_MAX, GEAR_COST, ROMAN, TIER_LEVEL, tierCap, heldTier, lootTier, lootMedals, LOOT, GEAR as ALL_GEAR, STYLES, SET_SIZE, StyleId, setOn } from './sim/gear';
import { MAP_THUMB, EMBLEM, BANNER, art } from './ui/art';
import { TURRET_MOD, TurretMod, turretModProblem, refitTurret } from './sim/turrets';
import { SPECIALS, fortressOn, specialProblem, buySpecial, rampartsLeft, rampartsOrdered, orderRamparts, reinforceCost, reinforceProblem, callReinforcement, AIR, airCost, airProblem, buyAir, TOWER_MOD, TowerMod, towerModProblem, refitTower } from './sim/fortress';
import { tileIndex } from './sim/nav';
import { CameraController } from './ui/camera';
import { VIEW_PRESETS, ViewMode } from './render/projection';
import { Hud, Speed, el } from './ui/hud';
import { logText, logTime, ACTION_LABEL } from './ui/logText';
import { squadOf, ROLE_LABEL } from './sim/squads';
import { CLASSES, ELITE, SoldierClass, MAX_UPGRADE, UPGRADE_COST, UPGRADE_LEVELS } from './sim/classes';
import { MAP_LABEL, MAP_DESC, MapKind, placeFloors, placeRooms } from './sim/map';
import { getRealMap, getRealMapAt, placeName, restoreRealMap, PRESETS, REAL_W, REAL_H } from './ui/realmap';
import { DOCTRINES, DOC_LEVELS, DoctrineId, docLevelOf, chooseDoctrine, doctrine, docLevel, needsCore, skillProblem, skillCd, useSkill } from './sim/doctrine';
import { commanderBoon, boon, boonOf, boonKills, takeBoon, FUSIONS, fusionsFor, fused, fuseAt } from './sim/boons';
import { PERKS, PERK_COST, MAX_PERK, PERK_CAT, PERK_LEVELS } from './sim/perks';
import { Meta, EMPTY_META, UNLOCKS, hasUnlock, availableClasses, availableMaps, medalsFor } from './sim/meta';
import { foodPerDay, buildableAt, EXTRA, extraFor, costText, PROJECTS, JOB_LABEL, wallMax, Job, Project, baseCapacity, projectCost, stockCap, maxTowers, ANNEX_BONUS, queueOrder, queueTrain, availableProjects, soldiersWanted, cycleSiteMode, lockJob, SITE_MODE_LABEL, siteLimit, maxTurrets, maxTents, nestSpots, placeNest, placeIndoor, queueRecruit, RECRUIT_FOOD, placeBuilding, placeProblem, moveTurret, RECRUIT_TICKS, annexChoices, chooseAnnex } from './sim/base';
import { SITE_SLOTS, SITE_JOB, roomsUsed, placeOfTile, openRooms } from './sim/territory';
import { clearedFloors, orderClear } from './sim/clearing';
import { TECHS, currentTech, pickTech } from './sim/research';
import { canSend } from './sim/expedition';
import { BLOCK_TYPES, RAISE, parkLotAt, lotAt, claimCost, claimProblem, claimPark, blockProblem, orderBlock, orderOn, cancelOrder, raiseProblem, orderRaise } from './sim/parks';
import { Campaign, DISTRICTS, LINKS, LINES, HOLD_DAYS, DEFEND_DAYS, FORT_MAX, PACK, BUFFS, buffOf, buffsNow, holdChance, autoDefend, afterDefence, fortCost, fortify, rerollMods, reviveVets, MEDAL_FORT, MEDAL_REROLL, MEDAL_REVIVE, lineHeld, newCampaign, canAttack, afterBattle, startingCarry, districtLevel, held, factionOf } from './sim/campaign';
import { eventText, eventChoices, chooseEvent, commanderPick, mood, FACTION_ICON } from './sim/events';
import { SKILL_LABEL, SKILL_JOB, skillOf, TRAIN_COST } from './sim/skills';
import { saveRun, loadRun, clearRun, loadSettings, saveSettings, requestPersistence, Settings, saveMeta, loadMeta, listRealMaps, deleteRealMap } from './save/save';

const AUTOSAVE_MS = 30_000;
const TICK_MS = 1000 / TICKS_PER_SECOND;
const PACE = 2;
const MAX_TICKS_PER_FRAME = 20; // stop a long stall from freezing the phone
const PRIORITY_ORDER: Priority[] = ['balanced', 'rescue', 'scavenge', 'defend'];

const canvas = document.getElementById('game') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud')!;

let world: World;
let settings: Settings;
/** A store figure short enough for its box: whole below ten thousand, then 12.3k / 2.18M. */
const big = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : String(Math.floor(n)));
/** The three levels of an upgrade, one to a line: bought ones ticked, the next one pointed at. */
const ladderText = (levels: readonly string[], have: number) => levels.map((s, i) => `${i < have ? '✅' : i === have ? '➡' : '　'} ${i + 1} 級：${s}`).join('\n');
let meta: Meta = { ...EMPTY_META };
let speed: Speed = 0;
let acc = 0;
let lastTime = performance.now();
let lastRender = 0;
let lastSave = performance.now();
let lastPanel = 0;
let dirty = true;
let selfAnimating = false;
let menuOpen = false;
let selectedId = -1;
let follow = false;
let lastSeenLog: LogEvent | undefined;
let overShown = false;
/** leaving the finished run (a map is being fetched / a new world is being made): don't pop the result back up */
let leaving = false;
let noSheetAt = 0;

const renderer = new Renderer(canvas);
const hud = new Hud(hudRoot, {
  onSpeed: (s) => setSpeed(s),
  onMenu: () => openMenu(),
  onLog: () => openLog(),
  onPriority: () => cyclePriority(),
  onView: () => cycleView(),
  onRotate: (dir) => camera.rotate(dir * (Math.PI / 4)),
});

const VIEW_ORDER: ViewMode[] = ['drone3d', 'iso25d', 'top2d'];
function cycleView() {
  const next = VIEW_ORDER[(VIEW_ORDER.indexOf(settings.view) + 1) % VIEW_ORDER.length];
  settings.view = next;
  camera.setMode(next);
  hud.setView(VIEW_PRESETS[next].label);
  hud.toast(VIEW_PRESETS[next].label);
  void saveSettings(settings);
}
const camera = new CameraController(canvas, { w: 1, h: 1 });
camera.onChange = () => {
  dirty = true;
  follow = false;
};
camera.onTap = (sx, sy) => onTap(sx, sy);

// ── basic state helpers ──
function setSpeed(s: Speed) {
  if (world?.state.phase !== 'play' && s !== 0) {
    if (world?.state.phase === 'deploy') hud.toast('先撳地圖揀落點');
    return;
  }
  speed = s;
  hud.setSpeed(s);
  dirty = true;
}

function startWorld(w: World) {
  world = w;
  renderer.buildMapLayer(w.map);
  camera.setBounds({ w: w.map.w * TILE, h: w.map.h * TILE });
  const sol = w.state.humans.find((h) => h.kind === 'soldier');
  camera.cam.x = sol ? sol.x : (w.map.w * TILE) / 2;
  camera.cam.y = sol ? sol.y : (w.map.h * TILE) / 2;
  camera.cam.zoom = Math.max(0.35, (window.innerWidth / (w.map.w * TILE)) * (sol ? 2.2 : 1.5));
  acc = 0;
  dirty = true;
  selectedId = -1;
  follow = false;
  overShown = false;
  leaving = false;
  lastSeenLog = w.state.log.at(-1);
  hud.panel.classList.add('hidden');
  hud.setPriority(w.state.priority);
  updateTopbar();
}

function updateTopbar() {
  const s = world.state;
  const c = gameClock(s.tick);
  hud.setClock(`第 ${c.day} 日 ${c.hh}:${c.mm}${s.endless !== undefined ? ` ♾️${endlessDays(s)}` : s.holdDays && !s.held ? ` 🚩${s.holdDays}` : ''}${s.siege !== undefined ? ` 🏯${siegeNight(s)}` : ''}`);
  const sol = s.humans.filter((h) => h.kind === 'soldier').length;
  const fol = s.humans.filter((h) => h.recruited).length;
  hud.setMoney(s.money, `🪖${sol} 👥${fol} 🧟${s.zombies.length}`);
  const b = s.base;
  if (!b) {
    // no base yet: the drawer still shows the headcount (it used to sit at the top right)
    hud.setStore([['人手'], ['🪖 士兵', String(sol)], ['👥 跟住嘅平民', String(fol)], ['🧟 地圖上喪屍', String(s.zombies.length)]]);
    return hud.setBaseLine('');
  }
  {
    const st = s.stock[b.place];
    const cap = stockCap(world);
    const civ = s.humans.filter((h) => h.kind === 'civilian' && h.recruited).length;
    const n = (v: number) => String(Math.floor(v));
    const mags = (b.turrets ?? []).filter((t) => t.hp > 0);
    hud.setStore([
      ['倉庫'],
      ['🍞 糧食', n(st.food), `目標 ${cap.food}`],
      ['🍽 每日食', foodPerDay(world).toFixed(1), `夠 ${foodPerDay(world) > 0 ? Math.floor(st.food / foodPerDay(world)) : '∞'} 日`],
      ['🔫 彈藥', n(st.ammo), `目標 ${cap.ammo}`],
      ['💊 藥', n(st.med), `目標 ${cap.med}`],
      ['建築材料'],
      ['🪵 木', n(b.materials ?? 0)],
      ['🔩 金屬', n(b.metal ?? 0)],
      ['🧱 磚', n(b.brick ?? 0)],
      ...(b.oil !== undefined || s.gear?.flame ? [['🛢 火油', n(b.oil ?? 0), s.gear?.flame ? '火焰噴射器用' : ''] as [string, string, string]] : []),
      ...(doctrine(s) ? [[`${doctrine(s)!.label}`, `Lv ${docLevel(s)}`, doctrine(s)!.modeLabel] as [string, string, string]] : []),
      ...(needsCore(s) ? [[doctrine(s)!.res, n(b.essence ?? 0), '流派核心整'] as [string, string, string]] : []),
      ['🧪 樣本', n(b.samples ?? 0)],
      ...(fortressOn(s) ? [['⭐ 防守點數', n(b.points ?? 0)] as [string, string]] : []),
      ['人手'],
      ['🪖 士兵', String(sol)],
      ['👥 平民', String(civ), `🛏 ${baseCapacity(world)}`],
      ['🧟 地圖上喪屍', String(s.zombies.length), s.hordeQueue?.some((q) => q.left > 0) ? `排緊隊 ${n(s.hordeQueue.reduce((a, q) => a + Math.max(0, q.left), 0))}` : ''],
      ...(mags.length ? [['🔫 炮台', String(mags.length), `冇彈 ${mags.filter((t) => (t.mag ?? 1) <= 0).length}`] as [string, string, string]] : []),
      // field upgrades taken in this run
      ...(Object.keys(s.boons ?? {}).length ? [['⬆ 戰場強化'] as [string], ...Object.entries(s.boons ?? {}).map(([id, lv]) => { const bn = boonOf(id); return [bn?.label ?? id, bn?.max ? `Lv ${lv}` : `×${lv}`, bn?.max ? bn.stat(lv ?? 1) : ''] as [string, string, string]; })] : []),
      ...((s.fusions ?? []).length ? [['✨ 融合技'] as [string], ...(s.fusions ?? []).map((id) => { const f = FUSIONS.find((x) => x.id === id); return [f?.label ?? id, '✨', f?.desc ?? ''] as [string, string, string]; })] : []),
      // what the commander is wearing this run (fixed when the run started)
      ['⭐ 指揮官裝備'],
      ...(wornGear().length ? wornGear().map(([g, tier]) => [g.label, ROMAN[tier], g.stat(tier)] as [string, string, string]) : [['冇裝備', '—', '勳章頁 → 指揮'] as [string, string, string]]),
      ...(Object.keys(STYLES) as StyleId[]).filter((sid) => setOn(s, sid)).map((sid) => [`${STYLES[sid].label} 套裝`, '✅', STYLES[sid].bonus] as [string, string, string]),
    ]);
  }
  {
    // the doctrine's active skill on its button
    const d = doctrine(s);
    const sb = hud.skillBtn;
    if (!d) sb.classList.add('hidden');
    else {
      sb.classList.remove('hidden');
      const why = skillProblem(world);
      const left = (s.skillAt ?? -99999) + skillCd(s) - s.tick;
      const txt = `${d.skill.label}\n${left > 0 ? `${Math.ceil(left / 60)}h` : d.skill.cost ? `${d.res.split(' ')[0]}${d.skill.cost}` : '可以用'}${s.skillAuto ?? true ? ' 🤖' : ''}`;
      if (sb.dataset.t !== txt) (sb.dataset.t = txt), (sb.textContent = txt);
      sb.classList.toggle('cool', !!why);
      sb.style.borderColor = d.color;
      sb.onclick = () => {
        const no = useSkill(world);
        hud.toast(no ? `✖ ${no}` : `${d.skill.label}！`);
        dirty = true;
        updateTopbar();
      };
    }
  }
  const cur = currentTech(world);
  const hasLab = (b.sites ?? []).some((x) => x.kind === 'lab');
  const hold = b.research?.hold;
  const res = hold ? `🧬 守 ${Math.ceil(hold.left / 60)}h${hold.paused ? '（停咗！）' : ''}` : !hasLab ? '🔬 —' : cur ? `🔬 ${Math.min(b.research?.points ?? 0, cur.cost)}/${cur.cost}${(b.research?.points ?? 0) >= cur.cost && cur.samples > (b.samples ?? 0) ? '（欠🧪）' : ''}` : '🔬 ✅';
  const ex = s.expedition ? ` 🚙 ${Math.max(0, Math.ceil((s.expedition.back - s.tick) / 60))}h` : '';
  // tonight's horde, once the scouts have reported: where from, about how many, how long
  const inc = s.incoming && s.incoming.at > s.tick ? ` 🧟 ${s.incoming.side || '四面'}~${Math.max(10, Math.round(s.incoming.n / 10) * 10)} ${Math.floor((s.incoming.at - s.tick) / 60)}h${String((s.incoming.at - s.tick) % 60).padStart(2, '0')}` : '';
  hud.setBaseLine(`🪵 ${Math.floor(b.materials ?? 0)} 🔩 ${b.metal ?? 0} 🧱 ${b.brick ?? 0} 🧪 ${b.samples ?? 0} ${res}${ex}${inc}`);
}

async function save(reason: string) {
  if (!world) return;
  const ok = await saveRun(world.state);
  lastSave = performance.now();
  if (!ok) hud.toast('⚠️ 存檔失敗');
  else if (reason === 'manual') hud.toast('已存檔');
}

function resize() {
  const { w, h } = renderer.resize();
  camera.setView(w, h);
  dirty = true;
}

/** Show new major events in the ticker. */
function checkNewLog() {
  const log = world.state.log;
  if (log.at(-1) === lastSeenLog) return;
  let latestMajor: LogEvent | undefined;
  for (let i = log.length - 1; i >= 0 && log[i] !== lastSeenLog; i--) {
    if (log[i].level === 'major') {
      latestMajor = log[i];
      break;
    }
  }
  lastSeenLog = log.at(-1);
  if (latestMajor) hud.showTicker(logText(latestMajor));
}

// ── main loop: fixed-step sim, capped-FPS render, idle when nothing changes ──
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(now - lastTime, 1000);
  lastTime = now;

  if (speed > 0 && !menuOpen && world.state.phase === 'play') {
    // "1x" runs the clock at twice the sim's base rate (20 game minutes a second): the old 1x felt like half
    // speed. So 1x / 2x / 5x are what used to be 2x / 4x / 10x.
    acc += dt * speed * PACE;
    let n = 0;
    // A big late zone can cost a phone more per tick than a frame has to spare. The sim gets a share of each
    // frame and no more: past that the clock runs slower than asked, but the map still scrolls and taps still
    // land. (Before, up to twenty slow ticks ran back to back and the screen froze for half a second at a time.)
    const t0 = performance.now();
    const spare = Math.max(8, (1000 / settings.fps) * 0.6);
    let late = false;
    while (acc >= TICK_MS && n < MAX_TICKS_PER_FRAME && world.state.phase === 'play') {
      step(world);
      acc -= TICK_MS;
      n++;
      if (performance.now() - t0 > spare) {
        late = true;
        break;
      }
    }
    if (n === MAX_TICKS_PER_FRAME || (late && acc > TICK_MS)) acc = Math.min(acc, TICK_MS); // fell behind: drop the backlog
    if (n > 0) {
      dirty = true;
      updateTopbar();
      checkNewLog();
    }
    if (now - lastSave > AUTOSAVE_MS) void save('auto');
  }
  // The run is over: the result sheet must be on screen. It used to be opened once and never again, so anything
  // that closed it without bringing it back (an error while building it, a button whose action failed) left a
  // frozen map with no way on. Now, with no sheet up for a second and a half (and no map being fetched), it reopens.
  if (world.state.phase === 'over') {
    if (document.querySelector('.sheet')) {
      leaving = false;
      noSheetAt = 0;
    } else if (!overShown && !menuOpen) showResult();
    else if (!leaving) {
      noSheetAt ||= performance.now();
      if (performance.now() - noSheetAt > 1500) {
        noSheetAt = 0;
        showResultAgain();
      }
    }
  }
  // a radio call: stop the clock and ask (unless the commander takes the calls)
  if (world.state.phase === 'play' && !menuOpen) {
    world.state.radioAuto = !!settings.radioAuto;
    world.state.boonAuto = !!settings.boonAuto;
    world.state.skillAuto = settings.skillAuto ?? true;
    const ev = world.state.event;
    if (ev && !settings.radioAuto && ev.tick !== eventShown) showEvent();
    else if (world.state.base && !world.state.doctrine && !document.querySelector('.sheet')) showDoctrines();
    else if (world.state.boonPick && !settings.boonAuto && !document.querySelector('.sheet')) showBoons();
  }

  if (selectedId >= 0 && now - lastPanel > 250) {
    lastPanel = now;
    updatePanel();
  }

  if (camera.animate(dt)) dirty = true;

  if (follow && selectedId >= 0) {
    const h = world.state.humans.find((o) => o.id === selectedId);
    if (h) {
      camera.cam.x = h.x;
      camera.cam.y = h.y;
    }
  }

  const frameMs = 1000 / settings.fps;
  const animating = selfAnimating || world.state.marker !== null || world.state.drops.length > 0;
  if (!(dirty || animating) || now - lastRender < frameMs - 2) return;
  lastRender = now;
  dirty = speed > 0 && !menuOpen && world.state.phase === 'play';
  selfAnimating = renderer.draw(world, camera.cam, speed > 0 ? Math.min(acc / TICK_MS, 1) : 1, {
    selected: selectedId,
    debug: (world.debug = settings.debug),
    now,
    dark: settings.dark,
    weather: settings.weather,
  });
}

// ── tapping the map ──
function onTap(sx: number, sy: number) {
  if (menuOpen) return;
  const p = camera.screenToWorld(sx, sy);
  const s = world.state;

  if (s.phase === 'deploy') {
    deploy(world, p.x, p.y);
    lastSeenLog = undefined;
    checkNewLog();
    setSpeed(1);
    updateTopbar();
    void save('auto');
    hud.toast('佢會自己生存，你負責支援 💪', 2500);
    return;
  }
  if (s.phase !== 'play') return;

  // tap on a person → select; tap on empty ground → airdrop menu
  let best: Human | null = null;
  let bestD = 26 / camera.cam.zoom;
  for (const h of s.humans) {
    const d = Math.hypot(h.x - p.x, h.y - p.y);
    if (d < bestD) {
      bestD = d;
      best = h;
    }
  }
  if (best) {
    select(best.id);
    return;
  }
  if (selectedId >= 0) {
    select(-1);
    return;
  }
  openDropMenu(p.x, p.y);
}

function pauseFor(fn: (resume: () => void) => void) {
  menuOpen = true;
  const wasSpeed = speed;
  hud.setSpeed(0);
  fn(() => {
    menuOpen = false;
    hud.setSpeed(wasSpeed);
    lastTime = performance.now();
    dirty = true;
  });
}

/** Pick what to put up on a claimed park. */
function openBlockMenu(li: number, resume: () => void) {
  const lot = world.state.base?.lots?.[li];
  if (!lot) return resume();
  const size = (lot.w * lot.h) / 49;
  // an order still saving up: how far it has got, and a way to call it off
  const saving = orderOn(world, li);
  if (saving) {
    const { bp, type } = saving;
    const got = (need: number, owe: number) => `${need - owe}/${need}`;
    const box = el('div');
    const bar = (label: string, need: number, owe: number) => {
      if (!need) return;
      const row = el('div', 'siterow');
      const meter = el('div', 'savebar');
      const fill = el('i');
      fill.style.width = `${Math.round(((need - owe) / need) * 100)}%`;
      meter.append(fill);
      row.append(el('span', undefined, `${label} ${got(need, owe)}`), meter);
      box.append(row);
    };
    bar('🪵 木', type.wood, bp.owe!.wood);
    bar('🧱 磚', type.brick, bp.owe!.brick);
    bar('🔩 金屬', type.metal, bp.owe!.metal);
    hud.sheet(
      `📋 預訂緊：${type.label}`,
      '平民會優先做欠嗰啲料，倉入面一有就撥過嚟（木會留返少少修牆）。儲齊就自動開工。',
      [
        {
          label: '✖ 取消預訂（已儲嘅料全部退返）',
          onClick: () => {
            cancelOrder(world, li);
            hud.toast('已取消預訂，料退返入倉');
            dirty = true;
            resume();
          },
        },
        { label: '返回', primary: true, onClick: resume },
      ],
      box,
      resume,
    );
    return;
  }
  hud.sheet(
    '🏗 起邊種樓？',
    `塊地 ${lot.w} × ${lot.h} 格。新樓入面乾淨，唔使清，每層都可以做工作間同瞓人。夠料就即刻扣料開工；唔夠都可以預訂，平民會優先儲夠料先起。`,
    [
      ...BLOCK_TYPES.map((t) => {
        const short = blockProblem(world, li, t);
        const why = blockProblem(world, li, t, true); // (something other than materials in the way)
        const rooms = Math.max(1, Math.floor(t.floors * size));
        const beds = Math.round(t.floors * 6 * size);
        return {
          label: `${why ? '' : short ? '📋 預訂 ' : ''}${t.label} ${t.floors} 層：${rooms} 間房、${beds} 張床　🪵${t.wood} 🧱${t.brick}${t.metal ? ` 🔩${t.metal}` : ''}${why ? `　✖ ${why}` : short ? `　（${short}）` : ''}`,
          disabled: !!why,
          onClick: () => {
            const err = orderBlock(world, li, t.id);
            hud.toast(err ? `✖ ${err}` : short ? `📋 預訂咗：${t.label}，儲夠料就開工` : `🏗 開工：${t.label}，建築工會去起`);
            dirty = true;
            resume();
          },
        };
      }),
      { label: '返回', onClick: resume },
    ],
    undefined,
    resume,
  );
}

let movingTurret = -1; // a turret picked up to be moved: the next tap on the map is where it goes
function openDropMenu(x: number, y: number) {
  const s = world.state;
  if (movingTurret >= 0) {
    const to = tileIndex(world.map, x, y);
    const w = world.map.w;
    if (Math.max(Math.abs((to % w) - (movingTurret % w)), Math.abs(Math.floor(to / w) - Math.floor(movingTurret / w))) <= 1) {
      movingTurret = -1;
      hud.toast('唔搬喇');
      return;
    }
    const err = moveTurret(world, movingTurret, to);
    if (err) hud.toast(`✖ ${err}（再撳第二度，或者撳返炮台取消）`);
    else hud.toast('🚚 炮台搬緊：工程兵會過去裝返');
    if (!err || err === '呢度冇用得嘅炮台') movingTurret = -1;
    dirty = true;
    return;
  }
  const drop = (what: PendingDrop['what'], label: string, cls: SoldierClass = 'rifle') => {
    if (orderAirdrop(world, what, x, y, cls)) {
      hud.toast(`✈️ ${label}空投途中`);
      updateTopbar();
      dirty = true;
    }
  };
  const solPrice = soldierPrice(s);
  const basePlace = baseCandidate(world, x, y);
  const pickClass = (resume: () => void) => {
    const classes = availableClasses(meta);
    if (classes.length === 1) return (drop('soldier', '新兵'), resume());
    hud.sheet(
      '揀兵種',
      '喺「🎖 勳章同解鎖」解鎖更多兵種。',
      [
        ...classes.map((c) => {
          const price = dropPrice(s, 'soldier', c);
          return {
            label: `${CLASSES[c].icon} ${CLASSES[c].label}　$${price}`,
            disabled: s.money < price,
            onClick: () => (drop('soldier', CLASSES[c].label, c), resume()),
          };
        }),
        { label: '取消', onClick: resume },
      ],
      classInfo(classes),
      resume,
    );
  };
  const tile = tileIndex(world.map, x, y);
  const onLand = buildableAt(world, tile); // the zone's land, or open ground just outside it (outposts)
  const buildHere = (resume: () => void) => {
    const kinds = [
      ['tower', '🗼 哨塔'],
      ['turret', '🔫 自動炮台'],
      ['tent', '⛺ 醫療帳篷'],
      ['depot', '📦 彈藥補給站'],
    ] as const;
    hud.sheet(
      '🔨 喺度起',
      `🪵 ${Math.floor(s.base?.materials ?? 0)}　🔩 ${s.base?.metal ?? 0}　🧱 ${s.base?.brick ?? 0}。起嘅時候先扣；平民會行過嚟起（炮台要工程兵、帳篷要醫護兵）。📦 彈藥補給站：4 格內嘅兵同炮台直接由存貨補彈（🪵12 🔩2）。菜園 / 工場 / 醫療站 / 建材房要撳據點嘅大廈，起喺大廈入面。`,
      [
        ...kinds.map(([k, label]) => {
          const why = placeProblem(world, k, tile);
          const cost = k === 'tower' ? '8 🪵 + 1 🔩（起時扣）' : k === 'turret' ? '10 🪵 + 3 🔩（工程兵起時扣）' : '10 🪵（醫護兵起時扣）';
          return {
            label: why ? `${label}　✖ ${why}` : `${label}　${cost}`,
            disabled: !!why,
            onClick: () => {
              const err = placeBuilding(world, k, tile);
              hud.toast(err ?? `${label}藍圖畫好，平民會過嚟起`);
              dirty = true;
              resume();
            },
          };
        }),
        { label: '取消', onClick: resume },
      ],
      undefined,
      resume,
    );
  };
  const floorsFree = (place: number) => openRooms(world, place) - roomsUsed(world, place).length;
  const buildInside = (place: number, resume: () => void) => {
    const kinds = [
      ['farm', '🌱 菜園'],
      ['workshop', '🔧 工場'],
      ['clinic', '⛑ 醫療站'],
      ['yard', '🪵 建材房'],
      ['forge', '🔩 熔爐'],
      ['kiln', '🧱 磚窯'],
      ['refinery', '🛢 煉油房'],
      ['core', '🏳 流派核心'],
      ['lab', '🔬 實驗室'],
    ] as const;
    const free = floorsFree(place);
    hud.sheet(
      `🏢 ${world.map.places[place].name}`,
      `${placeFloors(world.map.places[place])} 層（清咗 ${Math.min(clearedFloors(world, place), placeFloors(world.map.places[place]))} 層）、佔地 ${world.map.places[place].area ? `約 ${world.map.places[place].area! * 16} 平方米` : `${world.map.places[place].w}×${world.map.places[place].h} 格`}，可以做 ${placeRooms(world.map.places[place])} 個工作間（每間 ${SITE_SLOTS} 個工位）；清咗嘅層先用得，而家仲有 ${free} 間空。大廈越高、佔地越大，間數越多。建材 ${s.base?.materials ?? 0}，即刻扣；平民會行去門口起。`,
      [
        ...kinds.map(([k, label]) => {
          const cost = PROJECTS[k].cost;
          const bricks = EXTRA[k]?.brick ?? 0;
          const why0 = free <= 0 ? (openRooms(world, place) < placeRooms(world.map.places[place]) ? '要先派兵清上面嘅層' : '全部都用晒') : (s.base?.materials ?? 0) < cost ? `木唔夠（要 ${cost}）` : (s.base?.brick ?? 0) < bricks ? `磚唔夠（要 ${bricks}）` : null;
          const why = why0;
          return {
            label: why ? `${label}　✖ ${why}` : `${label}　${costText(world, k)}`,
            disabled: !!why,
            onClick: () => {
              const err = placeIndoor(world, k, place);
              hud.toast(err ?? `${label}會起喺${world.map.places[place].name}入面`);
              dirty = true;
              resume();
            },
          };
        }),
        { label: '取消', onClick: resume },
      ],
      undefined,
      resume,
    );
  };
  // a turret under (or right beside) the finger?
  const tx = tile % world.map.w, ty = Math.floor(tile / world.map.w);
  const turretHere = (s.base?.turrets ?? []).find((t) => t.hp > 0 && Math.max(Math.abs((t.tile % world.map.w) - tx), Math.abs(Math.floor(t.tile / world.map.w) - ty)) <= 1);
  const towerHere = (s.base?.towers ?? []).find((t) => !t.nest && Math.max(Math.abs((t.tile % world.map.w) - tx), Math.abs(Math.floor(t.tile / world.map.w) - ty)) <= 1);
  pauseFor((resume) => {
    const buttons = [
      // refits: one choice per turret / tower, for good
      ...(turretHere && !turretHere.mod
        ? (Object.keys(TURRET_MOD) as TurretMod[]).map((m) => {
            const why = turretModProblem(world, turretHere, m);
            return {
              label: `${TURRET_MOD[m].label}改裝：${TURRET_MOD[m].desc}　🪵${TURRET_MOD[m].wood} 🔩${TURRET_MOD[m].metal}${why ? `　✖ ${why}` : ''}`,
              disabled: !!why,
              onClick: () => {
                const err = refitTurret(world, turretHere.tile, m);
                hud.toast(err ? `✖ ${err}` : `${TURRET_MOD[m].label}：改裝好`);
                dirty = true;
                resume();
              },
            };
          })
        : []),
      ...(towerHere && !towerHere.mod
        ? (Object.keys(TOWER_MOD) as TowerMod[]).map((m) => {
            const why = towerModProblem(world, towerHere.tile);
            return {
              label: `${TOWER_MOD[m].label}塔：${TOWER_MOD[m].desc}　🪵${TOWER_MOD[m].wood} 🔩${TOWER_MOD[m].metal}${why ? `　✖ ${why}` : ''}`,
              disabled: !!why,
              onClick: () => {
                const err = refitTower(world, towerHere.tile, m);
                hud.toast(err ? `✖ ${err}` : `${TOWER_MOD[m].label}塔：改裝好`);
                dirty = true;
                resume();
              },
            };
          })
        : []),
      ...(turretHere
        ? [
            {
              label: '🚚 搬呢座炮台去第二度',
              primary: true,
              onClick: () => {
                movingTurret = turretHere.tile;
                hud.showTicker('🚚 撳地圖揀炮台嘅新位置（據點範圍或者外圍空地）');
                resume();
              },
            },
          ]
        : []),
      ...(s.base ? [{ label: '🏠 據點詳情', onClick: () => openBase(resume) }] : []),
      // a park: claim it, then build on it
      ...(s.base && lotAt(world, tile) >= 0 ? [{ label: '🏗 喺呢個公園起樓', primary: true, onClick: () => openBlockMenu(lotAt(world, tile), resume) }] : []),
      ...(s.base && lotAt(world, tile) < 0 && parkLotAt(world.map, tile)
        ? [(() => {
            const why = claimProblem(world, tile);
            return {
              label: why ? `🌳 收呢個公園　✖ ${why}` : `🌳 收呢個公園做地盤（🪵${claimCost(world)}）`,
              disabled: !!why,
              onClick: () => {
                const err = claimPark(world, tile);
                hud.toast(err ? `✖ ${err}` : '🌳 公園收咗：再撳佢可以起樓');
                dirty = true;
                resume();
              },
            };
          })()]
        : []),
      ...(s.strikes
        ? [{
            label: `💥 空襲呢度（仲有 ${s.strikes} 次）`,
            onClick: () => {
              airstrike(world, x, y);
              dirty = true;
              resume();
            },
          }]
        : []),
      ...(onLand ? [{ label: world.territory[tile] ? '🔨 喺度起建築' : '🔨 喺呢塊空地起（據點外圍）', onClick: () => buildHere(resume) }] : []),
      ...(s.base && basePlace >= 0 && (s.base.places ?? [s.base.place]).includes(basePlace) && clearedFloors(world, basePlace) < placeFloors(world.map.places[basePlace])
        ? [
            {
              label: `🧟 派兵清${world.map.places[basePlace].name}（清咗 ${clearedFloors(world, basePlace)}/${placeFloors(world.map.places[basePlace])} 層）${s.base.clearOrder === basePlace ? '　✅ 已落單' : ''}`,
              onClick: () => {
                const err = orderClear(world, basePlace);
                hud.toast(err ?? '士兵會優先入去逐層清（日頭先去，最多 3 個）');
                dirty = true;
                resume();
              },
            },
          ]
        : []),
      ...(s.base && basePlace >= 0 && (s.base.places ?? [s.base.place]).includes(basePlace)
        ? [{ label: `🏢 喺${world.map.places[basePlace].name}入面起（${floorsFree(basePlace)}/${placeRooms(world.map.places[basePlace])} 間空）`, onClick: () => buildInside(basePlace, resume) }]
        : []),
      // build a building of the zone higher
      ...(s.base && basePlace >= 0 && (s.base.places ?? [s.base.place]).includes(basePlace)
        ? [(() => {
            const going = (s.base!.blueprints ?? []).find((b) => b.kind === 'block' && b.raise === basePlace);
            const why = going ? `加建緊（${Math.round((going.work / (going.need ?? 1)) * 100)}%）` : raiseProblem(world, basePlace);
            return {
              label: `🏗 加建 ${RAISE.floors} 層（而家 ${placeFloors(world.map.places[basePlace])} 層）　🪵${RAISE.wood} 🧱${RAISE.brick} 🔩${RAISE.metal}${why ? `　✖ ${why}` : ''}`,
              disabled: !!why,
              onClick: () => {
                const err = orderRaise(world, basePlace);
                hud.toast(err ? `✖ ${err}` : `🏗 開工：加建 ${RAISE.floors} 層，建築工會去起`);
                dirty = true;
                resume();
              },
            };
          })()]
        : []),
      ...(s.base && basePlace >= 0 && (s.base.places ?? [s.base.place]).includes(basePlace) && nestSpots(world).includes(world.map.places[basePlace].door)
        ? [
            {
              label: `🎯 喺${world.map.places[basePlace].name}天台起狙擊點　8 🪵（狙擊手起時扣）`,
              onClick: () => {
                const err = placeNest(world, basePlace);
                hud.toast(err ?? '狙擊點藍圖畫好，狙擊手會去起');
                dirty = true;
                resume();
              },
            },
          ]
        : []),
      ...annexChoices(world)
        .filter((c) => c.place === basePlace)
        .map((c) => ({
          label: `🏘 收埋${c.name}（${c.bonus}）　${costText(world, 'annex')}`,
          onClick: () => {
            const err = chooseAnnex(world, c.place);
            hud.toast(err ?? `據點會儲料收${c.name}`);
            dirty = true;
            resume();
          },
        })),
      { label: `🪖 空降新兵　$${solPrice} 起`, disabled: s.money < solPrice, onClick: () => pickClass(resume) },
      { label: `🔫 彈藥箱　$${dropPrice(s, 'ammo')}`, disabled: s.money < dropPrice(s, 'ammo'), onClick: () => (drop('ammo', '彈藥箱'), resume()) },
      { label: `✚ 醫療箱　$${dropPrice(s, 'med')}`, disabled: s.money < dropPrice(s, 'med'), onClick: () => (drop('med', '醫療箱'), resume()) },
      { label: `🥫 食物箱　$${dropPrice(s, 'food')}`, disabled: s.money < dropPrice(s, 'food'), onClick: () => (drop('food', '食物箱'), resume()) },
      {
        label: '🚩 喺度設集合點',
        onClick: () => {
          setMarker(world, x, y);
          hud.toast('兵會去集合點附近活動');
          resume();
        },
      },
    ];
    if (!s.base && !s.drops.some((d) => d.what === 'base')) {
      buttons.push({
        label: basePlace >= 0 ? `🏠 將${world.map.places[basePlace].name}變據點　$${PRICES.base}` : '🏠 起據點（要撳近啲建築物）',
        disabled: basePlace < 0 || s.money < PRICES.base,
        onClick: () => (drop('base', '據點材料'), resume()),
      });
    }
    if (s.marker) buttons.push({ label: '✖ 移除集合點', onClick: () => (clearMarker(world), resume()) });
    buttons.push({ label: '取消', onClick: resume });
    hud.sheet(`空投支援（$${s.money}）`, '箱會落喺你撳嘅位置，兵會自己去拎。飛機聲會引喪屍過嚟。', buttons, undefined, resume);
  });
}

// ── unit panel ──
function select(id: number) {
  selectedId = id;
  follow = id >= 0;
  hud.panel.classList.toggle('hidden', id < 0);
  lastPanel = 0;
  updatePanel();
  dirty = true;
}

function bar(label: string, v: number, text: string) {
  const l = el('span', undefined, label);
  const b = el('div', 'bar');
  const i = el('i');
  i.style.width = `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
  i.style.background = v > 0.5 ? 'var(--safe)' : v > 0.25 ? 'var(--accent)' : 'var(--danger)';
  b.append(i);
  return [l, b, el('span', 'muted', text)];
}

function updatePanel() {
  if (selectedId < 0) return;
  const p = hud.panel;
  const h = world.state.humans.find((o) => o.id === selectedId);
  p.replaceChildren();
  if (!h) {
    p.append(el('div', 'name', '已經死咗'), el('div', 'muted', '撳地圖其他位置關閉'));
    return;
  }
  const head = el('div', 'head');
  const title = el('div');
  const cls = h.kind === 'soldier' ? CLASSES[h.cls ?? 'rifle'] : null;
  title.append(el('div', 'name', `${cls ? `${cls.icon} ${h.elite ? (h.cls === 'warrior' && h.eliteKind === 'axe' ? '雙手斧兵' : ELITE[h.cls ?? 'rifle'].label) : cls.label}` : h.recruited ? '👥' : '🧍'} ${h.name}`));
  const closeBtn = el('button', 'btn', '✕');
  closeBtn.style.flex = '0 0 44px';
  closeBtn.onclick = () => select(-1);
  head.append(title, closeBtn);
  p.append(head);

  if (h.kind === 'soldier') {
    p.append(el('div', 'doing', `${ACTION_LABEL[h.action]}${h.busy > 0 ? '（搜索中）' : ''}：${h.reason}`));
    const bars = el('div', 'bars');
    bars.append(
      ...bar('生命', h.hp, `${Math.round(h.hp * 100)}%`),
      ...bar('彈藥', h.ammo, `${Math.round(h.ammo * 100)}%`),
      ...bar('食物', h.food, `${Math.round(h.food * 100)}%`),
    );
    p.append(bars, el('div', 'muted', `醫療包 ${h.meds}　殺敵 ${h.kills}${h.vet !== undefined ? `（戰役累計 ${h.vet + h.kills}）` : ''}　性格：${TRAITS[traitOf(h)].label}（${TRAITS[traitOf(h)].desc}）${shaken(world.state, h) ? '　😰 驚緊' : ''}　軍階：${RANKS[rankOfSoldier(h)]}${rankOfSoldier(h) ? `（命中 +${2 * rankOfSoldier(h)}%、畀咬少 ${4 * rankOfSoldier(h)}%）` : ''}`));
    if (h.elite && h.cls === 'warrior') {
      // a re-equipped close-quarters man can be swapped between shield and axe
      const axe = h.eliteKind === 'axe';
      const sw = el('button', 'btn', axe ? '🛡 轉做盾兵（守缺口、引怪）' : '⚔️ 轉做雙手斧兵（劈晒身邊所有）');
      sw.onclick = () => {
        h.eliteKind = axe ? 'shield' : 'axe';
        select(h.id);
      };
      p.append(sw);
    }
    const squad = squadOf(world.state, h);
    if (squad && squad.members.length > 1) {
      const leader = world.state.humans.find((o) => o.id === squad.leader);
      const role = ROLE_LABEL[h.role ?? 'guard'];
      p.append(el('div', 'muted', `🤝 小隊 ${squad.members.length} 人　隊長：${leader?.name ?? '—'}　角色：${role}`));
      if (settings.debug) {
        const n = (k: string) => squad.board.filter((b) => b.kind === k).length;
        p.append(el('div', 'muted', `黑板：平民 ${n('civilian')}　危險 ${n('threat')}　求救 ${n('help')}`));
      }
    } else {
      p.append(el('div', 'muted', '單獨行動（10 格內有其他兵就會組隊）'));
    }
  } else {
    p.append(
      el(
        'div',
        'muted',
        h.job === 'train'
          ? `🪖 受訓做民兵，仲有 ${Math.max(0, Math.ceil(((h.trainDone ?? 0) - world.state.tick) / 60))} 個鐘`
          : h.job
          ? `喺據點做嘢：${JOB_LABEL[h.job]}${h.site !== undefined && h.site >= 0 ? `（喺${siteName(h.site)}，×2）` : ''}${SKILL_JOB[skillOf(h)] === h.job ? '（本行，快 50%）' : ''}${h.jobLock ? '　📌 你派嘅' : ''}`
          : h.recruited
            ? world.state.base
              ? '喺據點等位做嘢（要擴建）'
              : '已加入，跟住兵行'
            : h.seekBase
              ? '自己行緊去據點'
              : '平民：等緊人救',
      ),
    );
    p.append(el('div', 'muted', `以前做：${SKILL_LABEL[skillOf(h)]}`));
  }

  const recent = world.state.log
    .filter((e) => (e.who === h.name || e.data?.by === h.name) && e.level !== 'debug')
    .slice(-3)
    .reverse();
  if (recent.length) {
    const r = el('div', 'recent');
    for (const e of recent) r.append(el('div', undefined, `${logTime(e)}　${logText(e)}`));
    p.append(r);
  }

  const actions = el('div', 'actions');
  const followBtn = el('button', follow ? 'btn on' : 'btn', follow ? '📍 跟緊佢' : '📍 跟住佢');
  followBtn.onclick = () => {
    follow = !follow;
    updatePanel();
  };
  actions.append(followBtn);
  if (h.kind === 'civilian' && h.recruited && world.state.base && h.job !== 'train') {
    const order: (Job | undefined)[] = [undefined, 'farm', 'ammo', 'build', 'mats', 'metal', 'brick', 'oil', 'core', 'med', 'research', 'supply'];
    const jobBtn = el('button', h.jobLock ? 'btn on' : 'btn', h.jobLock ? `📌 ${JOB_LABEL[h.jobLock]}` : '🤖 指揮官派工');
    jobBtn.onclick = () => {
      let next = order[(order.indexOf(h.jobLock) + 1) % order.length];
      if (next === 'research' && !(world.state.base?.sites ?? []).some((x) => x.kind === 'lab')) next = 'supply';
      if (next === 'med' && !(world.state.base?.sites ?? []).some((x) => x.kind === 'clinic') && !(world.state.base?.places ?? []).some((i) => world.map.places[i].kind === 'hospital')) next = undefined;
      lockJob(world, h, next);
      hud.toast(next ? `${h.name} 固定做：${JOB_LABEL[next]}` : `${h.name} 交返畀指揮官派工`);
      dirty = true;
      updatePanel();
    };
    actions.append(jobBtn);
  }
  p.append(actions);
}

/** " · 仲欠 6 🔩" when the base is short of the metal / bricks a project needs. */
function missingExtra(p: Project) {
  const b = world.state.base!;
  const x = extraFor(world, p) ?? {};
  const m = Math.max(0, (x.metal ?? 0) - (b.metal ?? 0));
  const k = Math.max(0, (x.brick ?? 0) - (b.brick ?? 0));
  return m || k ? `　· 仲欠${m ? ` ${m} 🔩` : ''}${k ? ` ${k} 🧱` : ''}` : '';
}
const SITE_NAME = { farm: '🌱 菜園', workshop: '🔧 工場', clinic: '⛑ 醫療站', yard: '🪵 建材房', lab: '🔬 實驗室', forge: '🔩 熔爐', kiln: '🧱 磚窯', refinery: '🛢 煉油房', core: '🏳 流派核心' } as const;
function siteName(tile: number) {
  const st = world.state.base?.sites?.find((x) => x.tile === tile);
  const i = placeOfTile(world.map, tile);
  return (st ? SITE_NAME[st.kind] : '工作建築') + (i >= 0 ? `（${world.map.places[i].name}）` : '');
}

// ── priority ──
function cyclePriority() {
  const s = world.state;
  const i = PRIORITY_ORDER.indexOf(s.priority);
  s.priority = PRIORITY_ORDER[(i + 1) % PRIORITY_ORDER.length];
  hud.setPriority(s.priority);
  const tips: Record<Priority, string> = {
    balanced: '兵自己平衡各樣嘢',
    rescue: '兵會冒多啲險去救平民',
    scavenge: '兵會早啲去搜物資',
    defend: '兵會企定打，少啲走',
  };
  hud.toast(tips[s.priority]);
}

// ── log ──
function logList(levels: Set<string>, onJump: () => void) {
  const list = el('div', 'loglist');
  const entries = world.state.log.filter((e) => levels.has(e.level)).slice(-200).reverse();
  if (!entries.length) list.append(el('p', undefined, '仲未有嘢發生。'));
  for (const e of entries) {
    const b = el('button', e.level);
    b.append(el('span', 't', logTime(e)), document.createTextNode(logText(e)));
    b.onclick = () => {
      if (e.x !== undefined && e.y !== undefined) {
        camera.cam.x = e.x;
        camera.cam.y = e.y;
        camera.cam.zoom = Math.max(camera.cam.zoom, 1.2);
        follow = false;
        dirty = true;
      }
      onJump();
    };
    list.append(b);
  }
  return list;
}

function openLog(after?: () => void) {
  pauseFor((resume) => {
    const done = () => {
      resume();
      after?.();
    };
    let showMinor = false;
    let close = () => {};
    const render = () => {
      close();
      const levels = new Set(['major']);
      if (showMinor) levels.add('minor');
      if (showMinor && settings.debug) levels.add('debug'); // debug lines only under 全部
      const chips = el('div', 'chips');
      const majorBtn = el('button', showMinor ? 'btn' : 'btn on', '重要');
      const allBtn = el('button', showMinor ? 'btn on' : 'btn', '全部');
      majorBtn.onclick = () => ((showMinor = false), render());
      allBtn.onclick = () => ((showMinor = true), render());
      chips.append(majorBtn, allBtn);
      const content = el('div');
      content.append(chips, logList(levels, () => (close(), done())));
      close = hud.sheet(
        '📜 事件記錄',
        '撳一條記錄，鏡頭會跳去事發地點。',
        [
          { label: '⬇ 匯出記錄', onClick: () => (exportLog(), done()) },
          { label: '關閉', primary: true, onClick: done },
        ],
        content,
        done,
      );
    };
    render();
  });
}

function exportLog() {
  const s = world.state;
  const lines = [
    `Just Try to Survive — 種子 ${s.seed}`,
    `殺敵 ${s.stats.kills}　救人 ${s.stats.rescued}　陣亡兵 ${s.stats.soldiersLost}`,
    '',
    ...s.log.filter((e) => e.level !== 'debug').map((e) => `${logTime(e)}　${logText(e)}`),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `just-try-to-survive-${s.seed}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ── end of run ──
function showResult() {
  overShown = true;
  setSpeed(0);
  // first the reward for the days survived, if this run has earned one it has not had yet — but only once the run is
  // really over: a win that can still go on into endless pays out when the player leaves it, or when endless falls
  {
    const st = world.state;
    const goesOn = !!(st.won || st.liberated || st.held) && st.endless === undefined;
    if (!goesOn) {
      const tier = lootTier(Math.floor(st.tick / 1440));
      if (tier > (st.lootTier ?? 0)) return showLoot(tier, showResult);
    }
  }
  void save('auto');
  const s = world.state;
  const c = gameClock(s.tick);
  const stats = el('div', 'stats');
  const row = (k: string, v: string | number) => stats.append(el('span', undefined, k), el('b', undefined, String(v)));
  row('撐到', `第 ${c.day} 日 ${c.hh}:${c.mm}`);
  row('殺喪屍', s.stats.kills);
  row('救平民', s.stats.rescued);
  row('陣亡兵', s.stats.soldiersLost);
  row('最多喪屍', s.stats.peakZombies);
  row('空投花費', `$${s.stats.spent}`);
  const content = el('div');
  content.append(stats);
  // medals: awarded once per run
  const medals = medalsFor(s);
  // (a run carried on after the vaccine pays again at the end, for the extra only)
  const paid = s.medalsAwarded ? (s.medalsPaid ?? medals.total) : 0;
  const due = Math.max(0, medals.total - paid);
  if (!s.medalsAwarded || due > 0) {
    if (!s.medalsAwarded) meta.runs++;
    s.medalsAwarded = true;
    s.medalsPaid = medals.total;
    meta.medals += due;
    meta.earned += due;
    // the doctrine played gains what the run earned
    if (s.doctrine) meta.docXp = { ...(meta.docXp ?? {}), [s.doctrine]: (meta.docXp?.[s.doctrine] ?? 0) + due };
    meta.bestDays = Math.max(meta.bestDays, s.tick / 1440);
    if (s.liberated && !s.freedCounted) {
      s.freedCounted = true;
      meta.freed = (meta.freed ?? 0) + 1;
      meta.bestDistrict = Math.max(meta.bestDistrict ?? 0, (s.district ?? 0) + 1);
    }
    void saveMeta(meta);
    void save('auto');
  }
  const m = el('div', 'stats');
  m.append(el('span', undefined, '🎖 今局勳章'), el('b', undefined, `+${medals.total}`));
  for (const [k, n] of medals.parts) m.append(el('span', 'muted', `　${k}`), el('b', 'muted', `+${n}`));
  m.append(el('span', 'muted', '可用勳章'), el('b', 'muted', String(meta.medals)));
  {
    // the doctrine played, and what this run did for it
    const d = doctrine(s);
    if (d) {
      const xp = meta.docXp?.[d.id] ?? 0;
      const lv = docLevelOf(xp);
      const before = docLevelOf(Math.max(0, xp - medals.total));
      m.append(el('span', undefined, `${d.label}`), el('b', undefined, `Lv ${lv}${lv > before ? `（升咗 ${lv - before} 級！）` : ''}`));
      m.append(el('span', 'muted', '　流派經驗'), el('b', 'muted', lv < DOC_LEVELS.length ? `${xp}/${DOC_LEVELS[lv]}（+${medals.total}）` : `${xp}（最高）`));
    }
  }
  content.append(m);
  // (the extras must never cost the player the sheet itself)
  try {
    content.append(highlights());
  } catch (err) {
    console.error('result: highlights failed', err);
  }
  const recent = s.log.filter((e) => e.level === 'major').slice(-6);
  const r = el('div', 'loglist flat');
  for (const e of recent) {
    try {
      r.append(el('p', undefined, `${logTime(e)}　${logText(e)}`));
    } catch (err) {
      console.error('result: log line failed', e.type, err);
    }
  }
  content.append(r);
  menuOpen = true;
  // war for Hong Kong: put the outcome on the war map (once)
  const camp = s.campaign !== undefined ? meta.campaign : undefined;
  if (camp && !s.campaignDone) {
    s.campaignDone = true;
    const win = !!(s.won || s.liberated || s.held);
    const carried = win && liveSoldiers(s).length ? carryFrom(world) : undefined;
    if (s.defence) afterDefence(camp, win, s.factions, carried, s.carry?.vets);
    else afterBattle(camp, s.campaign!, win, s.factions, carried, s.carry?.vets);
    if (camp.won) meta.hkWon = (meta.hkWon ?? 0) + 1;
    void saveMeta(meta);
    void save('auto');
  }
  const canGoOn = !!(s.won || s.liberated || s.held) && s.endless === undefined;
  const canMoveOn = !camp && !!s.liberated && liveSoldiers(s).length > 0;
  const held = s.endless === undefined ? 0 : (s.tick - s.endless) / 1440;
  const zone = (s.district ?? 0) + 1;
  const title = canGoOn ? (s.liberated ? `🏙 第 ${zone} 區解放咗！` : s.won ? '🧬 研究出疫苗！你贏咗' : s.defence ? `🛡 頂住咗 ${s.holdDays} 日：守住咗！` : `🚩 守足 ${s.holdDays} 日：攻佔成功！`) : s.endless !== undefined ? '☠️ 全軍覆沒（無盡模式）' : '☠️ 全軍覆沒';
  const sub = canGoOn
    ? (s.liberated ? `成區都係你嘅。今局多 ${30 + 10 * (s.district ?? 0)} 個勳章。可以帶 4 個最叻嘅兵同五分一物資去下一區（喪屍多 25%），或者留低繼續守。` : '人類有希望喇。今局多 20 個勳章。可以繼續守落去：屍潮每日大 12%、喪屍每日硬 4%、打得痛 5%（越疊越多），多守一日多 2 個勳章。')
    : s.endless !== undefined ? `之後再守多咗 ${held.toFixed(1)} 日。` : '';
  hud.sheet(camp ? `${title.replace(/第 \d+ 區/, DISTRICTS[s.campaign!].name)}` : title, camp ? (s.defence ? (s.held || s.won || s.liberated ? `${DISTRICTS[s.campaign!].name}守住咗，敵人留低咗 3 份補給。生還嘅老兵會返隊。` : `${DISTRICTS[s.campaign!].name}失守，入面嘅人全部冇晒。`) : s.won || s.liberated || s.held ? `${DISTRICTS[s.campaign!].name}而家係你嘅。老兵同五分一物資會跟你去下一仗。想攞埋疫苗或者解放嘅額外勳章，可以留低繼續守（屍潮每日大 12%、越疊越多）。` : `${DISTRICTS[s.campaign!].name}攻唔落。其他勢力趁機行咗一步。`) : sub, [
    ...(camp ? [{ label: '🗺 返回香港戰略圖', primary: true, onClick: () => leaveWon(() => openCampaign()) }] : []),
    ...(canMoveOn ? [{ label: `➡️ 去下一區（第 ${zone + 1} 區）`, primary: true, onClick: () => leaveWon(() => void nextDistrict()) }] : []),
    ...(canGoOn ? [{ label: '♾️ 繼續守落去（無盡模式）', primary: !canMoveOn, onClick: () => goEndless() }] : []),
    { label: '📜 睇完整記錄', onClick: () => openLog(() => showResultAgain()) },
    { label: '⬇ 匯出記錄', onClick: () => { try { exportLog(); } catch (err) { hud.toast('✖ 匯出唔到'); console.error(err); } showResultAgain(); } },
    { label: `🎖 勳章同解鎖（${meta.medals}）`, onClick: () => openShop(() => showResultAgain()) },
    { label: '再嚟一局', primary: !canGoOn && !camp, onClick: () => leaveWon(() => newRun()) },
  ], content);
}
/** Leaving a won run without going on into endless: the equipment reward for the days survived comes now. */
function leaveWon(go: () => void) {
  const s = world.state;
  const tier = lootTier(Math.floor(s.tick / 1440));
  if (tier > (s.lootTier ?? 0)) return showLoot(tier, go);
  go();
}

/** Campaign: leave the freed district for the next one, with the veterans and a share of the stores. */
async function nextDistrict() {
  const s = world.state;
  const carry = carryFrom(world);
  const district = (s.district ?? 0) + 1;
  const real = world.map.real;
  if (s.mapKind !== 'real' || !real) return void startRun(s.mapKind ?? 'grid', undefined, { district, carry });
  // real city: the district next door, in the direction the player picks
  const dLat = REAL_H / 111320;
  const dLon = REAL_W / (111320 * Math.cos((real.lat * Math.PI) / 180));
  const go = (name: string, la: number, lo: number) => ({
    label: `${name}面`,
    onClick: () => void (async () => {
      menuOpen = true;
      leaving = true;
      hud.showTicker('🗺 準備下載下一區…');
      try {
        const lat = real.lat + la * dLat, lon = real.lon + lo * dLon;
        const label = (await placeName(lat, lon)) ?? `${real.name}（${name}）`;
        const key = await getRealMapAt(lat, lon, label, (t) => hud.showTicker(`🗺 ${t}`));
        await startRun('real', key, { district, carry });
      } catch (e) {
        hud.sheet('去唔到嗰邊', `${(e as Error).message}\n檢查吓有冇網，或者揀第二個方向。`, [{ label: '返回', primary: true, onClick: () => showResultAgain() }]);
      }
    })(),
  });
  menuOpen = true;
  hud.sheet('➡️ 去邊一面？', `由${real.name}出發，下一區係隔籬嗰格地圖（要上網下載一次）。`, [go('北', 1, 0), go('東', 0, 1), go('南', -1, 0), go('西', 0, -1), { label: '返回', onClick: () => showResultAgain() }]);
}

/** Where the base stands on freeing the district. */
function liberateText() {
  const s = world.state;
  const n = (s.base?.places ?? []).length;
  const left = liberateLeft(world);
  if (s.liberated) return `🏙 已解放（${n} 座）`;
  if (s.liberateSince !== undefined) return `🏙 解放倒數 ${Math.max(0, Math.ceil((LIBERATE_HOLD - (s.tick - s.liberateSince)) / 60))}h`;
  return `🏘 大廈 ${n}/${liberateNeed(world)}${left.unsafe ? `，${left.unsafe} 座未清` : ''}（夠數、清晒、守 24h = 解放）`;
}

let eventShown = -1;
/** A radio call from one of the other groups: the game waits while the player answers. */
/** The base is founded: pick its doctrine for this run (each has its own level from earlier runs). */
function showDoctrines() {
  const s = world.state;
  menuOpen = true;
  const done = (id: DoctrineId) => {
    chooseDoctrine(world, id);
    meta.lastDoctrine = id;
    void saveMeta(meta);
    menuOpen = false;
    dirty = true;
    updateTopbar();
    checkNewLog();
  };
  const order = [...DOCTRINES].sort((a, b) => (a.id === meta.lastDoctrine ? -1 : b.id === meta.lastDoctrine ? 1 : 0));
  hud.sheet(
    '🏳 揀據點流派',
    '一局一種。每種有自己嘅傷害方式、三樣設施（流派 Lv 1 / 3 / 5 開）同一個主動技（右邊個掣）。流派等級跟你用佢玩過嘅局數升。戴住佢配對嗰派嘅裝備套裝，資源出得快 50%、主動技冷卻短三成。',
    order.map((d) => {
      const lv = docLevelOf(s.docXp?.[d.id] ?? 0);
      const fac = d.facilities.map((f, k) => (lv >= [1, 3, 5][k] ? f : `🔒 Lv ${[1, 3, 5][k]}：${f}`));
      return {
        label: `${d.label}　Lv ${lv}\n${d.modeLabel}：${d.modeDesc}\n${fac.join('\n')}\n主動技 ${d.skill.label}：${d.skill.desc}${d.skill.cost ? `（${d.res} ${d.skill.cost}）` : ''}\n${d.res ? `資源：${d.res}` : '唔使資源'}　·　配 ${STYLES[d.pair].label}${d.cost ? `\n⚠ 代價：${d.cost}` : ''}`,
        primary: d.id === meta.lastDoctrine,
        onClick: () => done(d.id),
      };
    }),
  );
}

/** A battle level reached: three field upgrades, the player takes one (they last for this run only). */
function showBoons() {
  const pick = world.state.boonPick!;
  const s = world.state;
  menuOpen = true;
  const done = (id: string) => {
    takeBoon(world, id);
    menuOpen = false;
    dirty = true;
    updateTopbar();
    checkNewLog();
  };
  hud.sheet(
    `⬆ 戰場等級 ${s.boonLevel}：揀一樣強化`,
    `殺敵 ${s.stats.kills}。強化只喺今局有效，同指揮官裝備係兩套嘢，可以疊埋。\n下一級：殺夠 ${boonKills((s.boonLevel ?? 0) + 1)} 隻。`,
    pick.options.map((id) => {
      const b = boonOf(id)!;
      const lv = boon(s, b.id);
      // (what it will merge into at the top level, with the piece the commander is wearing)
      const merge = fusionsFor(s, b.id).filter((f) => !fused(s, f.id)).map((f) => (lv + 1 >= fuseAt(b) ? `\n✨ 即刻同${gearOf(f.gear)?.label ?? ''}融合：${f.label}（${f.desc}）` : `\n✨ ${b.max ? `滿 ${b.max} 級` : `揀夠 ${fuseAt(b)} 次`}會同${gearOf(f.gear)?.label ?? ''}融合成${f.label}`)).join('');
      return { label: (b.max ? `${b.label}　Lv ${lv} → ${lv + 1}：${b.stat(lv + 1)}` : `${b.label}：${b.stat(1)}`) + merge, onClick: () => done(id) };
    }).concat([
      {
        label: '🤖 以後交畀指揮官揀（設定可以改返）',
        onClick: () => {
          settings.boonAuto = true;
          s.boonAuto = true;
          void saveSettings(settings);
          done(commanderBoon(world, pick.options));
        },
      } as { label: string; onClick: () => void },
    ]),
  );
}

/**
 * The reward for the run, before its result is shown: by the days survived, three pieces of equipment at a set tier
 * to pick one from (kept for good). A run carried on after an earlier result is rewarded again only for a better tier.
 */
function showLoot(tier: number, then: () => void) {
  const s = world.state;
  const lv = commanderLevel(meta.earned);
  const days = Math.floor(s.tick / 1440);
  // (which three: fixed by the run, so reopening the sheet cannot re-roll them)
  let seed = (s.seed ^ (s.tick * 2654435761)) >>> 0;
  const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0), seed / 4294967296);
  const pool = ALL_GEAR.map((g) => g.id as string);
  const options: string[] = [];
  while (options.length < 3) options.push(pool.splice(Math.floor(next() * pool.length), 1)[0]);
  const take = (id: string) => {
    const g = gearOf(id)!;
    const had = heldTier(g, meta.gearLv);
    if (had >= tier) {
      meta.medals += lootMedals(tier);
      meta.earned += lootMedals(tier);
      hud.toast(`🎖 +${lootMedals(tier)} 勳章`);
    } else {
      meta.gearLv = { ...(meta.gearLv ?? {}), [g.id]: tier };
      hud.toast(`${g.label} 升到 ${ROMAN[tier]} 階`);
    }
    s.lootTier = tier;
    void saveMeta(meta);
    void save('auto');
    then();
  };
  const better = LOOT.find(([, t]) => t > tier);
  hud.sheet(
    `🎁 守咗 ${days} 日：揀一件裝備`,
    `三件 ${ROMAN[tier]} 階裝備，揀一件永久留低。指揮官要 Lv ${TIER_LEVEL[tier]} 先用得盡 ${ROMAN[tier]} 階，你而家 Lv ${lv}。${better ? `\n守到第 ${better[0]} 日先完，獎勵會係 ${ROMAN[better[1]]} 階。` : ''}`,
    options.map((id) => {
      const g = gearOf(id)!;
      const had = heldTier(g, meta.gearLv);
      const locked = lv < g.level;
      const note = had >= tier ? `已經有 ${ROMAN[had]} 階 → 換 🎖${lootMedals(tier)}` : `${ROMAN[had]} → ${ROMAN[tier]} 階：${g.stat(tier)}${locked ? `（指揮官 Lv ${g.level} 先裝備得）` : lv < TIER_LEVEL[tier] ? `（而家只用到 ${ROMAN[tierCap(lv)]} 階）` : ''}`;
      return { label: `${g.label}　${note}`, onClick: () => take(id) };
    }),
  );
}

function showEvent() {
  const ev = world.state.event!;
  eventShown = ev.tick;
  const { title, text } = eventText(world, ev);
  const ch = eventChoices(world, ev);
  menuOpen = true;
  const done = (i: number) => {
    chooseEvent(world, i);
    menuOpen = false;
    dirty = true;
    updateTopbar();
    checkNewLog();
  };
  const crest = ev.kind === 'airdrop' || ev.kind === 'merc' ? EMBLEM.army : ev.kind === 'distress' || ev.kind === 'scientist' || ev.kind === 'refugees' ? EMBLEM.medic : '';
  hud.sheet(
    title,
    text,
    [
      ...ch.map((c, i) => ({ label: c.ok ? c.label : `${c.label}　✖ ${c.note}`, disabled: !c.ok, primary: i === 0 && c.ok, onClick: () => done(i) })),
      {
        label: '🤖 以後都交畀指揮官答',
        onClick: () => {
          settings.radioAuto = true;
          void saveSettings(settings);
          world.state.radioAuto = true;
          hud.toast('指揮官會自己答電台（據點詳情可以改返）');
          done(commanderPick(world, ev));
        },
      },
    ],
    crest ? art(crest, 'crest') : undefined,
    () => {
      menuOpen = false; // closed without answering: the commander settles it in a few hours
    },
  );
}

function goEndless() {
  continueEndless(world);
  overShown = false;
  menuOpen = false;
  setSpeed(1);
  void save('auto');
}

function showResultAgain() {
  overShown = false;
  showResult();
}



// ── base details ──
function openBase(back: () => void) {
  const s = world.state;
  const b = s.base;
  if (!b) return back();
  const place = world.map.places[b.place];
  const stock = s.stock[b.place];
  const cap = stockCap(world);
  const box = el('div', 'bp');

  const section = (title: string) => {
    const sec = el('section');
    sec.append(el('h3', undefined, title));
    box.append(sec);
    return sec;
  };
  const meter = (v: number) => {
    const m = el('div', 'bar');
    const i = el('i');
    i.style.width = `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
    i.style.background = v > 0.5 ? 'var(--safe)' : v > 0.25 ? 'var(--accent)' : 'var(--danger)';
    m.append(i);
    return m;
  };
  const tile = (label: string, value: string, frac: number) => {
    const t = el('div', 'tile');
    t.append(el('div', 'k', label), el('div', 'v', value), meter(frac));
    return t;
  };
  const chip = (text: string, on = true) => el('span', on ? 'chip on' : 'chip', text);

  // header chips
  const head = el('div', 'chips2');
  head.append(...(s.district ? [chip(`🗺 第 ${s.district + 1} 區`)] : []), chip(liberateText()), chip(`🧱 路障 ${'★'.repeat(b.level ?? 1)}`), chip(`🗼 哨塔 ${b.towers?.length ?? 0}/${maxTowers(world)}`), chip(`🔫 炮台 ${(b.turrets ?? []).filter((t) => t.hp > 0).length}/${maxTurrets(world)}${(b.turrets ?? []).some((t) => t.hp <= 0) ? '（有爛）' : ''}`), chip(`⛺ 帳篷 ${(b.tents ?? []).filter((t) => t.hp > 0).length}/${maxTents(world)}`), chip(`🎯 狙擊點 ${(b.towers ?? []).filter((t) => t.nest).length}`), chip(`🏗 工事 ${b.fort ?? 0}${s.endless === undefined ? '/10' : ''}`), chip(`🔫 重武器 ${b.arms ?? 0}${s.endless === undefined ? '/10' : ''}`), ...(b.facilities?.includes('mech') ? [chip(`🦾 裝甲強化 ${b.plate ?? 0}${s.endless === undefined ? '/10' : ''}`)] : []), chip(`🧟 未清 ${(b.places ?? [b.place]).reduce((n, i) => n + Math.max(0, placeFloors(world.map.places[i]) - clearedFloors(world, i)), 0)} 層`));
  for (const [id, tier] of Object.entries(s.gear ?? {})) head.append(chip(`${gearOf(id)?.label ?? id} ${ROMAN[tier ?? 1]}`));
  box.append(head);

  // stock
  const st = section('存貨');
  const tiles = el('div', 'tiles');
  tiles.append(
    tile('🥫 糧', `${big(stock.food)}/${big(cap.food)}`, stock.food / cap.food),
    tile('🔫 彈藥', `${big(stock.ammo)}/${big(cap.ammo)}`, stock.ammo / cap.ammo),
    tile('✚ 藥', `${big(stock.med)}/${big(cap.med)}`, stock.med / cap.med),
  );
  st.append(tiles);
  if (b.fed === false) st.append(el('div', 'warn', '⚠️ 冇糧：平民做嘢慢一半'));

  // walls
  const wl = section('路障');
  const max = wallMax(world); // (with every strengthening counted, not the bare figure for the wall's grade)
  const standing = s.barricades.filter((w) => w.hp > 0).length;
  const avg = s.barricades.reduce((a, w) => a + w.hp, 0) / Math.max(1, s.barricades.length) / max;
  wl.append(el('div', 'line', `${standing}/${s.barricades.length} 個企得穩　·　每個最多 ${max} 血`), meter(avg));

  // project
  const pj = section('工程');
  if (b.project) {
    const cost = projectCost(world, b.project);
    const target = b.project === 'annex' && b.annexTarget !== undefined && b.annexTarget >= 0 ? `：${world.map.places[b.annexTarget].name}${b.annexByPlayer ? '（你揀嘅）' : '（AI 揀嘅）'}` : '';
    pj.append(el('div', 'line', `${PROJECTS[b.project].label}${target}　${Math.floor(b.materials ?? 0)}/${cost} 🪵${missingExtra(b.project)}`), meter((b.materials ?? 0) / cost));
    pj.append(el('div', 'muted', PROJECTS[b.project].desc));
  } else {
    pj.append(el('div', 'line', `全部起好晒　·　🪵 ${Math.floor(b.materials ?? 0)}（每 10 份賣 $40）`));
  }
  const fac = el('div', 'chips2');
  for (const f of ['walls2', 'walls3', 'turret2', 'turret3', 'tent2', 'nest2', 'armory', 'armor', 'mags', 'ap', 'elite', 'exo', 'mech', 'battery', 'kitchen', 'bunks', 'gates', 'range'] as const) fac.append(chip(`${(b.facilities ?? []).includes(f) ? '✅' : '⬜'} ${PROJECTS[f].label}`, (b.facilities ?? []).includes(f)));
  pj.append(fac);

  // work buildings (AoE style): built by civilians, staffed when needed
  const ws = section('工作建築');
  const sites = b.sites ?? [];
  const building = (b.blueprints ?? []).filter((x) => x.kind === 'farm' || x.kind === 'workshop' || x.kind === 'clinic');
  if (!sites.length && !building.length) ws.append(el('div', 'muted', '未有。據點夠料就會畫藍圖，平民行去起。'));
  for (const st of sites) {
    const job = SITE_JOB[st.kind];
    const n = world.state.humans.filter((h) => h.kind === 'civilian' && h.site === st.tile && h.job === job).length;
    const row = el('div', 'siterow');
    const btn = el('button', st.mode === 'auto' ? 'btn' : 'btn on', SITE_MODE_LABEL[st.mode]);
    btn.onclick = () => {
      const m = cycleSiteMode(world, st.tile);
      hud.toast(m === 'auto' ? '自動：缺嘢或者有閒人先派人去' : m === 'on' ? '長開：一直派滿人' : '停用：唔派人去');
      dirty = true;
      openBase(back);
    };
    row.append(el('span', undefined, `${SITE_NAME[st.kind]}　${n}/${SITE_SLOTS} 人`), btn);
    ws.append(row);
  }
  for (const bp of building) ws.append(el('div', 'line', `🏗 ${SITE_NAME[bp.kind as 'farm']} 起緊 ${Math.round((bp.work / (bp.kind === 'clinic' ? 150 : 120)) * 100)}%`));
  ws.append(el('div', 'muted', `AI 上限：菜園 ${siteLimit(world, 'farm')}、工場 ${siteLimit(world, 'workshop')}、建材房 ${siteLimit(world, 'yard')}、醫療站 1（你自己起就只受清咗嘅層數限制）。撳掣轉：自動 → 長開 → 停用`));

  // buildings owned
  const bl = section('建築');
  const owned = el('div', 'chips2');
  for (const i of b.places ?? [b.place]) {
    const q = world.map.places[i];
    owned.append(chip(`${i === b.place ? '🏠' : '🏘'} ${q.name}${i === b.place ? '' : `（${ANNEX_BONUS[q.kind]}）`}`));
  }
  bl.append(owned);

  // towers
  if (b.towers?.length) {
    const tw = section('哨塔');
    const names = b.towers.map((t) => {
      const g = s.humans.find((h) => h.id === t.guard);
      return g ? `${CLASSES[g.cls ?? 'rifle'].icon} ${g.name}` : '（冇人）';
    });
    tw.append(el('div', 'line', names.join('　')));
  }

  // fortress: defence points and the specials they buy
  {
    const on = fortressOn(s);
    const fz = section(`⭐ 要塞　防守點數 ${Math.floor(b.points ?? 0)}`);
    fz.prepend(art(EMBLEM.engineer, 'crest small'));
    if (!on) fz.append(el('div', 'line muted', '佔晒成區（夠數嘅大廈）、或者贏咗之後揀「繼續守落去」，攻防戰就開始：打退喪屍有防守點數（每 100 隻行屍 1 點、每 10 隻大隻佬 1 點、每朝仲守得住 +5），可以換哨塔 / 圍牆 / 炮台嘅特殊升級；仲可以用木同磚將路障改建做城牆，畀士兵上牆守。'));
    else {
      // the rampart: built by the builders, piece by piece, in wood and brick
      {
        const done = s.barricades.filter((w) => w.ramp).length;
        const left = rampartsLeft(world).length;
        const going = rampartsOrdered(world);
        const row = el('div', 'siterow');
        row.append(el('span', undefined, `🏯 城牆：改建咗 ${done}/${s.barricades.filter((w) => !w.old).length} 段${going ? `，起緊 ${going} 段` : ''}。每段 🪵6 🧱4，建築工去起；血 +50%，企喺牆邊嘅兵射程 +2 格、命中 +10%、畀咬少一半；夜晚士兵會上牆守`));
        if (left) {
          const btn = el('button', 'btn on', `起 ${left} 段`);
          btn.onclick = () => {
            orderRamparts(world);
            dirty = true;
            openBase(back);
          };
          row.append(btn);
        }
        fz.append(row);
      }
      for (const sp of SPECIALS) {
        const have = !!b.specials?.includes(sp.id);
        const why = have ? null : specialProblem(world, sp.id);
        const row = el('div', 'siterow');
        row.append(el('span', undefined, `${have ? '✅' : '⬜'} ${sp.label}（${sp.group}）：${sp.desc}`));
        if (!have) {
          const btn = el('button', why ? 'btn' : 'btn on', `⭐${sp.cost}`);
          btn.disabled = !!why;
          btn.onclick = () => {
            const r = buySpecial(world, sp.id);
            if (r) hud.toast(`✖ ${r}`);
            dirty = true;
            openBase(back);
          };
          row.append(btn);
        }
        fz.append(row);
      }
      // air cover: up to three gunships
      {
        const why = airProblem(world);
        const have = b.air?.length ?? 0;
        const row = el('div', 'siterow');
        row.append(el('span', undefined, `🚁 武裝直升機 ${have}/${AIR.max}：自己飛去最多喪屍嘅地方掃射，喪屍打唔到佢`));
        const btn = el('button', have >= AIR.max ? 'btn' : why ? 'btn' : 'btn on', have >= AIR.max ? '✅' : `⭐${airCost(world)}`);
        btn.disabled = !!why;
        btn.onclick = () => {
          const r = buyAir(world);
          if (r) hud.toast(`✖ ${r}`);
          dirty = true;
          openBase(back);
        };
        row.append(btn);
        fz.append(row);
      }
      // points keep their use once everything is bought: men
      {
        const why = reinforceProblem(world);
        const row = el('div', 'siterow');
        row.append(el('span', undefined, '🪖 援軍：一個步兵空降去主門口（每叫一次貴 5 點）'));
        const btn = el('button', why ? 'btn' : 'btn on', `⭐${reinforceCost(world)}`);
        btn.disabled = !!why;
        btn.onclick = () => {
          const r = callReinforcement(world);
          if (r) hud.toast(`✖ ${r}`);
          dirty = true;
          openBase(back);
        };
        row.append(btn);
        fz.append(row);
      }
      if (s.siege !== undefined) {
        const big = 3 - (siegeNight(s) % 3);
        fz.append(el('div', 'line muted', `🏯 攻防戰第 ${siegeNight(s)} 晚${s.endless === undefined ? `（屍潮 +${Math.round((hordeFactor(s) - 1) * 100)}%）` : ''}　· 喪屍攻擊力 +${Math.round((waveMight(s) - 1) * 100)}%　· ${greatAssault(s) ? '今晚大攻勢：兩面夾攻' : `仲有 ${big} 晚到大攻勢`}${s.auto ? '　· 指揮官會自己用點數（升級先，之後叫援軍）' : ''}`));
      }
    }
  }

  // people
  const workers = s.humans.filter((h) => h.job);
  const civN = s.humans.filter((h) => h.kind === 'civilian' && h.recruited).length;
  const beds = baseCapacity(world);
  // research + expeditions
  const rs = section(`🔬 研究　🧪 樣本 ${b.samples ?? 0}`);
  const hasLab = (b.sites ?? []).some((x) => x.kind === 'lab');
  const cur = currentTech(world);
  if (!hasLab) rs.append(el('div', 'muted', '未有實驗室：撳據點大廈喺入面起「🔬 實驗室」（封好街口之後 AI 都會自己起）。'));
  if (b.research?.hold) {
    const h = b.research.hold;
    rs.append(el('div', h.paused ? 'warn' : 'line', `🧬 ${TECHS.find((t) => t.id === h.id)!.label}：培養緊，仲要守 ${Math.ceil(h.left / 60)} 個鐘${h.paused ? '　· 喪屍喺實驗室大廈入面，停咗！' : ''}`), meter(1 - h.left / h.total));
  }
  if (hasLab && cur) rs.append(el('div', 'line', `而家研究：${cur.label}　${b.research?.points ?? 0}/${cur.cost} 點${cur.samples > (b.samples ?? 0) ? `　· 仲欠 ${cur.samples - (b.samples ?? 0)} 個樣本` : ''}`), meter((b.research?.points ?? 0) / cur.cost));
  for (const t of TECHS) {
    const done = b.research?.done.includes(t.id);
    const row = el('div', 'siterow');
    row.append(el('span', done ? 'muted' : undefined, `${done ? '✅' : t === cur ? '▶' : '⬜'} ${t.label}　${t.cost} 點${t.samples ? ` + ${t.samples} 🧪` : ''}：${t.desc}`));
    const nextVaccine = TECHS.find((x) => x.id.startsWith('vaccine') && !b.research?.done.includes(x.id));
    if (!done && t !== cur && hasLab && (!t.id.startsWith('vaccine') || t === nextVaccine)) {
      const btn = el('button', 'btn', '下一個做');
      btn.onclick = () => {
        pickTech(world, t.id);
        dirty = true;
        openBase(back);
      };
      row.append(btn);
    }
    rs.append(row);
  }
  // the other groups
  const fs = (s.factions ?? []).filter((f) => f.met);
  const fsec = section('📻 其他勢力');
  if (!fs.length) fsec.append(el('div', 'muted', '未有人搵過你。每一兩日會有人經電台搵你：商隊、想加入嘅人、求救、勒索…你點答會影響佢哋之後點對你。'));
  for (const f of fs) fsec.append(el('div', 'line', `${FACTION_ICON[f.kind]} ${f.name}　${mood(f.rel)}（${f.rel > 0 ? '+' : ''}${f.rel}）`));
  if (s.raidAt !== undefined) fsec.append(el('div', 'line', '⚠️ 你拒絕咗勒索：今晚 10 點會有人嚟搞事'));
  {
    const btn = el('button', 'btn', settings.radioAuto ? '🤖 電台：指揮官答（撳一下改做自己答）' : '🙋 電台：自己答（撳一下交畀指揮官）');
    btn.onclick = () => {
      settings.radioAuto = !settings.radioAuto;
      void saveSettings(settings);
      openBase(back);
    };
    fsec.append(btn);
  }
  const ex = s.expedition;
  const es = section('🚙 遠征');
  if (ex) {
    const left = Math.max(0, Math.ceil((ex.back - s.tick) / 60));
    es.append(el('div', 'line', `${ex.members.map((m) => m.name).join('、')} 喺出面，${left} 個鐘後返嚟　·　暫時搵到 🪵${ex.loot.wood} 🔩${ex.loot.metal} 🧱${ex.loot.brick} 🧪${ex.loot.samples}${ex.loot.survivors ? ` 🙋${ex.loot.survivors}` : ''}`));
  } else {
    const why = canSend(world, true);
    es.append(el('div', 'muted', '派 2 個兵出地圖外一日：帶返木、金屬、磚、物資，有時有倖存者同疫苗樣本；可能受傷。佢哋唔喺度嗰陣據點少咗人守。指揮官有餘兵就會自己派。'));
    const btn = el('button', why ? 'btn' : 'btn on', why ? `✖ ${why}` : b.expOrder ? '✅ 已落單：夠條件就出發' : '🚙 派遠征隊');
    btn.disabled = !!why && !b.expOrder;
    btn.onclick = () => {
      b.expOrder = true;
      hud.toast('遠征隊會喺朝早出發');
      dirty = true;
      openBase(back);
    };
    es.append(btn);
  }

  const pp = section(`平民　${civN} 人　🛏 床位 ${beds}${civN > beds ? `（${civN - beds} 人瞓走廊，做嘢慢一半）` : ''}`);
  const jobs = el('div', 'chips2');
  for (const j of ['farm', 'ammo', 'build', 'mats', 'metal', 'brick', 'oil', 'core', 'med', 'research', 'supply', 'train'] as Job[]) {
    const n = workers.filter((h) => h.job === j).length;
    if (n) jobs.append(chip(`${JOB_LABEL[j]} ×${n}`));
  }
  if (!workers.length) jobs.append(el('span', 'muted', '未有平民喺據點做嘢'));
  pp.append(jobs);
  if (civN > beds) pp.append(el('div', 'warn', `${civN - beds} 個平民冇床：派兵清多啲層，或者買多座大廈`));

  // orders the player has queued
  const queued = (b.orders ?? []).map((o) => PROJECTS[o].label);
  if (b.trainOrders) queued.push(`🪖 民兵 ×${b.trainOrders}`);
  if (b.recruitOrders) queued.push(`🙋 平民 ×${b.recruitOrders}`);
  if (b.recruitDone !== undefined && b.recruitDone >= 0) queued.push(`📻 收留緊（${Math.max(0, Math.ceil((b.recruitDone - world.state.tick) / 60))} 個鐘後到）`);
  if (queued.length) section('你落咗嘅單').append(el('div', 'line', queued.join('　')));

  hud.sheet(
    `🏠 ${place.name}`,
    '',
    [
      { label: '🔨 落單', onClick: () => openOrders(() => openBase(back)) },
      { label: '返回', primary: true, onClick: back },
    ],
    box,
    back,
  );
}

/** Player orders, like adding to an AoE build queue: they go before the AI's own plan. */
function openOrders(back: () => void) {
  const s = world.state;
  const b = s.base;
  if (!b) return back();
  const soldiersNow = s.humans.filter((h) => h.kind === 'soldier').length;
  const civs = s.humans.filter((h) => h.kind === 'civilian' && h.recruited);
  const guards = civs.filter((h) => skillOf(h) === 'guard' && h.job !== 'train').length;
  const info = el('div', 'stats');
  info.style.gridTemplateColumns = '1fr';
  info.append(
    el('span', 'muted', `🪵 ${Math.floor(b.materials ?? 0)}　🔩 ${b.metal ?? 0}　🧱 ${b.brick ?? 0}　彈藥 ${s.stock[b.place].ammo}　兵 ${soldiersNow}/${soldiersWanted(world)}（AI 想要嘅數）`),
    el('span', 'muted', `🪖 民兵：每個 ${TRAIN_COST.ammo} 彈藥 + ${TRAIN_COST.materials} 🪵，受訓半日（前保安快一倍）；射得比空投嘅兵差啲。據點起碼留 3 個平民做嘢。可訓練嘅前保安：${guards} 個`),
    el('span', 'muted', '工程單會排喺 AI 自己嘅計劃前面；夠料先開工（木、金屬、磚）。'),
  );
  const projects = availableProjects(world) as Project[];
  hud.sheet(
    '🔨 落單',
    'AI 照樣自己決定做乜，你落嘅單排第一。',
    [
      {
        label: `🙋 收留 1 個平民　${RECRUIT_FOOD} 糧${b.recruitOrders ? `（排緊 ${b.recruitOrders}）` : ''}`,
        onClick: () => {
          queueRecruit(world);
          hud.toast(`排咗隊：夠糧就收留，${RECRUIT_TICKS / 60} 個鐘後到`);
          openOrders(back);
        },
      },
      {
        label: `🪖 訓練 1 個民兵${b.trainOrders ? `（排緊 ${b.trainOrders}）` : ''}`,
        onClick: () => {
          queueTrain(world);
          hud.toast('排咗隊：夠彈藥同建材就會揀人受訓');
          openOrders(back);
        },
      },
      ...annexChoices(world).map((c) => ({
        label: `🏘 收埋${c.name}（${c.bonus}）　${costText(world, 'annex')}${b.annexByPlayer && b.annexTarget === c.place ? '（已揀）' : ''}`,
        disabled: b.annexByPlayer && b.annexTarget === c.place,
        onClick: () => {
          const err = chooseAnnex(world, c.place);
          hud.toast(err ?? `排咗隊：收埋${c.name}`);
          openOrders(back);
        },
      })),
      ...projects.filter((p) => p !== 'annex').map((p) => ({
        label: `${PROJECTS[p].label}　${costText(world, p)}${(b.orders ?? []).includes(p) ? '（已排）' : ''}`,
        disabled: (b.orders ?? []).includes(p),
        onClick: () => {
          if (queueOrder(world, p)) hud.toast(`排咗隊：${PROJECTS[p].label}`);
          openOrders(back);
        },
      })),
      { label: '返回', primary: true, onClick: back },
    ],
    info,
    back,
  );
}

// ── layer 3: classes, highlights, unlock shop ──
function classInfo(classes: SoldierClass[]) {
  const box = el('div', 'stats');
  for (const c of classes) box.append(el('span', undefined, `${CLASSES[c].icon} ${CLASSES[c].label}`), el('span', 'muted', CLASSES[c].desc));
  box.style.gridTemplateColumns = 'auto 1fr';
  return box;
}

/** End-of-run awards from the roster. */
function highlights() {
  const s = world.state;
  const box = el('div', 'stats');
  const roster = s.roster ?? [];
  if (!roster.length) return box;
  const end = s.tick;
  const life = (r: (typeof roster)[0]) => (r.died < 0 ? end : r.died) - r.landed;
  const best = (f: (r: (typeof roster)[0]) => number) => roster.reduce((a, b) => (f(b) > f(a) ? b : a));
  const add = (title: string, r: (typeof roster)[0], what: string) =>
    box.append(el('span', undefined, title), el('b', undefined, `${CLASSES[r.cls].icon} ${r.name}（${what}）`));
  const killer = best((r) => r.kills);
  if (killer.kills > 0) add('🎯 殺敵王', killer, `${killer.kills} 隻`);
  const saver = best((r) => r.rescues);
  if (saver.rescues > 0) add('🆘 救人王', saver, `${saver.rescues} 個`);
  const longest = best(life);
  add('⏳ 最長命', longest, `${Math.round(life(longest) / 60)} 個鐘`);
  const last = best((r) => r.died);
  if (last.died >= 0) add('🕯 最後倒下', last, gameClock(last.died).hh + ':' + gameClock(last.died).mm);
  return box;
}

type ShopTab = 'cmd' | 'class' | 'defence' | 'base' | 'science' | 'kit' | 'other';
let shopTab: ShopTab = 'class';
/** Medal shop: one tab per kind of upgrade, each upgrade a compact row (name, level pips, one line, price button). */
let shopOpen = ''; // the shop tile whose description is showing
let shopFlash = ''; // the tile just bought from: it plays the charge-up once
function openShop(after: () => void) {
  menuOpen = true;
  const ALL: SoldierClass[] = ['rifle', 'sniper', 'medic', 'engineer', 'warrior'];
  const box = el('div', 'shop');
  const TABS: [ShopTab, string][] = [['cmd', '⭐ 指揮'], ['class', '🪖 兵種'], ['defence', '🛡 防守'], ['base', '🏠 據點'], ['science', '🔬 科研'], ['kit', '🎒 出征'], ['other', '🗺 其他']];
  const render = () => {
    box.replaceChildren();
    // header: how far the permanent upgrades have got, how many can be bought right now, and the purse
    {
      const have = ALL.reduce((n, c) => n + (meta.upgrades[c] ?? 0), 0) + PERKS.reduce((n, p) => n + (meta.perks[p.id] ?? 0), 0);
      const all = ALL.length * MAX_UPGRADE + PERKS.length * MAX_PERK;
      let can = 0;
      for (const c of ALL) {
        const u = UNLOCKS.find((x) => x.id === `class:${c}`);
        const lv = meta.upgrades[c] ?? 0;
        if (!availableClasses(meta).includes(c)) can += u && meta.medals >= u.cost ? 1 : 0;
        else if (lv < MAX_UPGRADE && meta.medals >= UPGRADE_COST[lv]) can++;
      }
      for (const p of PERKS) if ((meta.perks[p.id] ?? 0) < MAX_PERK && meta.medals >= PERK_COST[meta.perks[p.id] ?? 0]) can++;
      const pct = Math.round((have / all) * 100);
      const head = el('div', 'shopsum');
      const ring = el('div', 'shopring');
      // a ring of 36 ticks, lit as far as the upgrades have got
      const lit = Math.round((pct / 100) * 36);
      let ticks = '';
      for (let i = 0; i < 36; i++) {
        const a = (i / 36) * Math.PI * 2 - Math.PI / 2;
        const c = Math.cos(a), sn = Math.sin(a);
        ticks += `<line x1="${(32 + 24 * c).toFixed(1)}" y1="${(32 + 24 * sn).toFixed(1)}" x2="${(32 + 30 * c).toFixed(1)}" y2="${(32 + 30 * sn).toFixed(1)}" class="${i < lit ? 'lit' : ''}"/>`;
      }
      ring.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="20" class="core"/>${ticks}</svg>`;
      ring.append(el('span', undefined, `${pct}%`));
      const txt = el('div', 'shopsumtxt');
      txt.append(el('b', undefined, `全部升級 ${have} / ${all} 級`), el('span', 'muted', can ? `而家買得起 ${can} 樣` : '儲多啲勳章先有得升'));
      head.append(ring, txt, el('div', 'shoppurse', `🎖 ${meta.medals}`));
      box.append(head);
    }
    // six tabs across, icon over label: all on screen at once, nothing to scroll
    const tabs = el('div', 'shoptabs');
    for (const [id, label] of TABS) {
      const t = el('button', id === shopTab ? 'btn on' : 'btn');
      const { icon, rest } = splitIcon(label);
      const ic = icon ? iconEl(icon.key) : null;
      if (ic) t.append(ic);
      t.append(el('span', undefined, rest));
      t.onclick = () => {
        shopTab = id;
        shopOpen = '';
        render();
      };
      tabs.append(t);
    }
    box.append(tabs);
    // tiles, two across: big icon, level, name, a bar of levels, the price. Tap a tile to read what it does.
    let grid: HTMLElement | null = null;
    const row = (title: string, level: string, desc: string, price: string, disabled: boolean, buy: () => void, lv?: [number, number], extra?: { label: string; disabled: boolean; buy: () => void }) => {
      if (!grid || grid.parentElement !== box || box.lastElementChild !== grid) box.append((grid = el('div', 'shopgrid')));
      const locked = level === '未解鎖';
      const done = !!lv && lv[0] >= lv[1];
      const open = shopOpen === title || shopTab === 'cmd'; // (equipment: always spelled out)
      const r = el('div', `shoptile${locked ? ' locked' : ''}${!disabled ? ' can' : ''}${open ? ' open' : ''}${done ? ' max' : ''}${shopFlash === title ? ' flash' : ''}`);
      const { icon, rest } = splitIcon(title);
      const top = el('div', 'tiletop');
      const ic = icon ? iconEl(icon.key) : null;
      if (ic) {
        // the icon sits in a hexagonal socket
        const sock = el('span', 'sock');
        sock.append(ic);
        top.append(sock);
      }
      top.append(el('span', 'tilelv', lv ? (locked ? '' : done ? 'MAX' : `Lv ${lv[0]}`) : level));
      r.append(top, el('b', undefined, icon ? rest : title));
      if (lv) {
        const bar = el('div', 'tilebar');
        for (let i = 0; i < lv[1]; i++) bar.append(el('i', i < lv[0] ? 'on' : ''));
        r.append(bar);
      }
      if (open) r.append(el('div', 'muted tiledesc', desc));
      const btn = el('button', done ? 'btn done' : disabled ? 'btn' : 'btn on', done ? '✅ 滿級' : price);
      btn.disabled = disabled;
      btn.onclick = (e) => {
        e.stopPropagation();
        buy();
        void saveMeta(meta);
        shopFlash = title;
        render();
        shopFlash = '';
      };
      r.append(btn);
      if (extra) {
        // a second thing to do with the same tile (equipment: wear it / take it up a tier)
        const b2 = el('button', extra.disabled ? 'btn' : 'btn on', extra.label);
        b2.disabled = extra.disabled;
        b2.onclick = (e) => {
          e.stopPropagation();
          extra.buy();
          void saveMeta(meta);
          shopFlash = title;
          render();
          shopFlash = '';
        };
        r.append(b2);
      }
      r.onclick = () => {
        shopOpen = open ? '' : title;
        render();
      };
      grid.append(r);
    };
    if (shopTab === 'cmd') {
      // the commander: level (from every medal ever earned), slots, and the equipment to fill them with
      const lv = commanderLevel(meta.earned);
      const slots = gearSlots(lv);
      const worn = (meta.equip ?? []).filter((id) => { const g = gearOf(id); return !!g && gearTier(lv, g, meta.gearLv) > 0; }).slice(0, slots);
      meta.equip = worn;
      const card = el('div', 'cmdcard');
      const next = toNextLevel(meta.earned);
      const from = CMD_LEVELS[lv - 1], to = CMD_LEVELS[Math.min(CMD_MAX - 1, lv)];
      const bar = el('div', 'savebar');
      const fill = el('i');
      fill.style.width = `${lv >= CMD_MAX ? 100 : Math.round(((meta.earned - from) / Math.max(1, to - from)) * 100)}%`;
      bar.append(fill);
      card.append(el('b', undefined, `指揮官 Lv ${lv}`), el('span', 'muted', lv >= CMD_MAX ? '已經最高級' : `再攞 ${next} 個勳章升 Lv ${lv + 1}（累積 ${meta.earned}）`), bar, el('span', 'muted', `裝備位 ${worn.length}/${slots}${slots < SLOT_LEVELS.length ? `（Lv ${SLOT_LEVELS[slots]} 多一個，最多 ${SLOT_LEVELS.length} 個）` : ''}　· 每件裝備可以用勳章升階或者守城攞戰利品，最高 ${ROMAN[GEAR_MAX]} 階；而家等級用到 ${ROMAN[tierCap(lv)]} 階`));
      box.append(card);
      for (const sid of Object.keys(STYLES) as StyleId[]) {
       // one heading per way of playing: what three of its pieces worn together bring
       const inSet = GEAR.filter((x) => x.style === sid);
       const n = inSet.filter((x) => worn.includes(x.id)).length;
       box.append(el('div', 'shopsec', `${STYLES[sid].label}　${n >= SET_SIZE ? '✅' : `${n}/${SET_SIZE}`} 套裝：${STYLES[sid].bonus}`));
       for (const g of inSet) {
        const tier = gearTier(lv, g, meta.gearLv);
        const held = heldTier(g, meta.gearLv); // (may be above what the commander's level can use yet)
        const on = worn.includes(g.id);
        const full = !on && worn.length >= slots;
        const cost = GEAR_COST[held] ?? 0;
        const desc = tier
          ? `而家 ${ROMAN[tier]} 階：${g.stat(tier)}${held > tier ? `\n🔒 有 ${ROMAN[held]} 階，指揮官要 Lv ${TIER_LEVEL[held]} 先用得盡` : ''}${held < GEAR_MAX ? `\n➡ ${ROMAN[held + 1]} 階：${g.stat(held + 1)}（指揮官 Lv ${TIER_LEVEL[held + 1]}）` : ''}\n指揮方式：${g.script}`
          : `指揮官 Lv ${g.level} 解鎖。${g.stat(1)}。指揮方式：${g.script}`;
        const descFull = `${desc}${g.cost ? `\n⚠ 代價：${g.cost}` : ''}`;
        row(g.label, tier ? (on ? `裝備緊 ${ROMAN[tier]}` : `${ROMAN[tier]} 階`) : '未解鎖', descFull, !tier ? `Lv ${g.level}` : on ? '卸下' : full ? '冇位' : '裝備', !tier || full, () => {
          meta.equip = on ? worn.filter((x) => x !== g.id) : [...worn, g.id];
        }, undefined, !tier ? undefined : held >= GEAR_MAX ? { label: '✅ 滿階', disabled: true, buy: () => undefined } : { label: `⬆ ${ROMAN[held + 1]} 階 🎖${cost}`, disabled: meta.medals < cost, buy: () => {
          meta.medals -= cost;
          meta.gearLv = { ...(meta.gearLv ?? {}), [g.id]: held + 1 };
          hud.toast(`${g.label} 升到 ${ROMAN[held + 1]} 階${lv < TIER_LEVEL[held + 1] ? `（指揮官 Lv ${TIER_LEVEL[held + 1]} 先用得盡）` : `：${g.stat(held + 1)}`}（下一局生效）`);
        } });
       }
      }
      box.append(el('div', 'shopsec', '🏳 據點流派等級（用佢玩嘅局賺幾多勳章，佢就升幾多）'));
      const dl = el('div', 'muted');
      dl.style.whiteSpace = 'pre-line';
      box.append(dl);
      dl.append(DOCTRINES.map((d) => { const xp = meta.docXp?.[d.id] ?? 0; const lv = docLevelOf(xp); return `${d.label} Lv ${lv}${lv < DOC_LEVELS.length ? `（${xp}/${DOC_LEVELS[lv]}）` : '（最高）'}`; }).join('\n'));
      box.append(el('div', 'muted', `🎁 獎勵：一局完咗，按守咗幾多日有三件裝備揀一件——10 日 II 階、20 日 III 階、50 日 IV 階、100 日 V 階。`));
    } else if (shopTab === 'class') {
      for (const c of ALL) {
        const name = `${CLASSES[c].icon} ${CLASSES[c].label}`;
        if (!availableClasses(meta).includes(c)) {
          const u = UNLOCKS.find((x) => x.id === `class:${c}`)!;
          row(name, '未解鎖', CLASSES[c].desc, `🔓 🎖${u.cost}`, meta.medals < u.cost, () => {
            meta.medals -= u.cost;
            meta.unlocked.push(u.id);
            hud.toast(`已解鎖 ${CLASSES[c].label}`);
          }, [0, MAX_UPGRADE]);
          continue;
        }
        const lv = meta.upgrades[c] ?? 0;
        const maxed = lv >= MAX_UPGRADE;
        row(name, '', ladderText(UPGRADE_LEVELS[c], lv), maxed ? '滿級' : `🎖${UPGRADE_COST[lv]}`, maxed || meta.medals < UPGRADE_COST[lv], () => {
          meta.medals -= UPGRADE_COST[lv];
          meta.upgrades[c] = lv + 1;
          hud.toast(`${CLASSES[c].label} ${lv + 1} 級：${UPGRADE_LEVELS[c][lv]}（下一局生效）`);
        }, [lv, MAX_UPGRADE]);
      }
    } else if (shopTab === 'kit') {
      // ── spent every run: kit for the next one ──
      box.append(el('div', 'shopsec', '🎒 下一局嘅裝備（用完即棄，開局就扣）'));
      for (const k of KIT) {
        const have = meta.kit?.[k.id] ?? 0;
        const full = have >= k.max;
        row(k.label, have ? `已買 ${have}/${k.max}` : '', k.desc, full ? '夠數' : `🎖${k.cost}`, full || meta.medals < k.cost, () => {
          meta.medals -= k.cost;
          (meta.kit ??= {})[k.id] = have + 1;
        });
      }
      // ── contracts: harder single runs for more medals ──
      box.append(el('div', 'shopsec', '📜 合約（單局模式；每樣條件勳章 +25%，唔使錢）'));
      for (const id of Object.keys(MODS) as ModId[]) {
        if (id === 'siege') continue;
        const on = !!meta.contracts?.includes(id);
        row(MODS[id].label, on ? '已接' : '', MODS[id].desc, on ? '✅ 取消' : '接', false, () => {
          meta.contracts = on ? meta.contracts!.filter((x) => x !== id) : [...(meta.contracts ?? []), id];
        });
      }
      // ── mastery: never runs out ──
      box.append(el('div', 'shopsec', '🎖 精通（升滿之後嘅出口）'));
      {
        const lv = meta.mastery ?? 0;
        const maxed = lv >= MASTERY_MAX;
        row('🎖 精通', `${lv}/${MASTERY_MAX}`, '每級：所有兵命中 +1%、路障血 +1%；價錢每級加 25', maxed ? '滿級' : `🎖${masteryCost(lv)}`, maxed || meta.medals < masteryCost(lv), () => {
          meta.medals -= masteryCost(lv);
          meta.mastery = lv + 1;
        });
      }
      // ── looks ──
      box.append(el('div', 'shopsec', '🎨 軍服（淨係外觀）'));
      for (const [id, sk] of Object.entries(SKINS)) {
        const owned = id === 'default' || !!meta.skins?.includes(id);
        const worn = (meta.skin ?? 'default') === id;
        row(sk.label, worn ? '著緊' : owned ? '已有' : '', sk.desc, worn ? '✅' : owned ? '著' : `🎖${SKIN_COST}`, worn || (!owned && meta.medals < SKIN_COST), () => {
          if (!owned) {
            meta.medals -= SKIN_COST;
            (meta.skins ??= []).push(id);
          }
          meta.skin = id;
          renderer.skin = id;
          dirty = true;
        });
      }
    } else if (shopTab === 'other') {
      for (const u of UNLOCKS.filter((x) => !x.id.startsWith('class:'))) {
        const owned = hasUnlock(meta, u.id);
        row(u.label, owned ? '已有' : '', u.desc, owned ? '✅' : `🎖${u.cost}`, owned || meta.medals < u.cost, () => {
          meta.medals -= u.cost;
          meta.unlocked.push(u.id);
          hud.toast(`已解鎖 ${u.label}`);
        });
      }
      box.append(el('div', 'muted', `累積勳章 ${meta.earned}　·　最耐撐到 ${meta.bestDays.toFixed(1)} 日　·　玩咗 ${meta.runs} 局${meta.freed ? `　·　解放 ${meta.freed} 區（最遠第 ${meta.bestDistrict} 區）` : ''}`));
    } else {
      for (const p of PERKS.filter((x) => PERK_CAT[x.id] === shopTab)) {
        const lv = meta.perks[p.id] ?? 0;
        const maxed = lv >= MAX_PERK;
        row(p.label, '', `${p.desc}\n${ladderText(PERK_LEVELS[p.id], lv)}`, maxed ? '滿級' : `🎖${PERK_COST[lv]}`, maxed || meta.medals < PERK_COST[lv], () => {
          meta.medals -= PERK_COST[lv];
          meta.perks[p.id] = lv + 1;
          hud.toast(`${p.label} ${lv + 1} 級：${PERK_LEVELS[p.id][lv]}（下一局生效）`);
        }, [lv, MAX_PERK]);
      }
    }
  };
  render();
  hud.sheet('🎖 勳章同解鎖', '撳一格睇佢做咩。升級下一局開始生效。', [{ label: '返回', primary: true, onClick: after }], box);
}

// ── menus ──
/** The commander's equipment in this run, with tiers (set when the run started; the shop changes the next one). */
const wornGear = () => Object.entries(world.state.gear ?? {}).flatMap(([id, tier]) => { const g = gearOf(id); return g && tier ? [[g, tier] as const] : []; });

/** A sheet with the equipment worn this run: what each piece gives and how it changes the commander's orders. */
function showGear(after: () => void) {
  const worn = wornGear();
  const box = el('div');
  if (!worn.length) box.append(el('div', 'muted', '今局冇裝備。喺開始畫面 → 🎖 勳章同解鎖 → ⭐ 指揮 揀，下一局生效。'));
  else {
    const table = el('table', 'geartable');
    const head = table.insertRow();
    for (const h of ['裝備', '階', '數值', '指揮方式']) head.append(el('th', undefined, h));
    for (const [g, tier] of worn) {
      const tr = table.insertRow();
      tr.insertCell().textContent = `${g.label}\n${STYLES[g.style].label}`;
      tr.insertCell().textContent = ROMAN[tier];
      tr.insertCell().textContent = g.stat(tier) + (g.cost ? `\n⚠ ${g.cost}` : '');
      tr.insertCell().textContent = g.script;
    }
    box.append(table);
    const sets = (Object.keys(STYLES) as StyleId[]).filter((sid) => setOn(world.state, sid));
    box.append(el('div', 'muted', sets.length ? `✅ 套裝效果：${sets.map((sid) => `${STYLES[sid].label}（${STYLES[sid].bonus}）`).join('；')}` : `套裝效果：同一派戴夠 ${SET_SIZE} 件先有`));
  }
  const lv = commanderLevel(meta.earned);
  hud.sheet('⭐ 指揮官裝備', `指揮官 Lv ${lv}　·　今局裝備 ${worn.length} 件（開局嗰陣定咗；喺勳章頁改嘅，下一局先生效）`, [{ label: '返回', primary: true, onClick: after }], box, after);
}

function openMenu() {
  pauseFor((resume) => {
    const c = gameClock(world.state.tick);
    hud.sheet(
      'Just Try to Survive',
      `第 ${c.day} 日 ${c.hh}:${c.mm}　種子：${world.state.seed}\n版本：${__BUILD__}`,
      [
        { label: '繼續', primary: true, onClick: resume },
        { label: '⭐ 指揮官裝備', onClick: () => showGear(() => openMenuAfter(resume)) },
        { label: '❔ 點樣玩', onClick: () => showHelp(() => openMenuAfter(resume)) },
        {
          label: `🏳 流派主動技：${settings.skillAuto ?? true ? '🤖 指揮官自動用' : '🙋 自己撳'}`,
          onClick: () => {
            settings.skillAuto = !(settings.skillAuto ?? true);
            world.state.skillAuto = settings.skillAuto;
            void saveSettings(settings);
            hud.toast(settings.skillAuto ? '喪屍逼到城牆，指揮官會自己用主動技' : '主動技只會喺你撳掣先用');
            openMenuAfter(resume);
          },
        },
        {
          label: `⬆ 戰場強化：${settings.boonAuto ? '🤖 指揮官揀' : '🙋 自己揀'}`,
          onClick: () => {
            settings.boonAuto = !settings.boonAuto;
            world.state.boonAuto = !!settings.boonAuto;
            void saveSettings(settings);
            hud.toast(settings.boonAuto ? '升級時指揮官會自己揀（優先湊融合技，再睇據點缺乜）' : '升級時會彈出三揀一畀你揀');
            openMenuAfter(resume);
          },
        },
        {
          label: `畫面：${settings.fps} fps`,
          onClick: () => {
            settings.fps = settings.fps === 30 ? 60 : settings.fps === 60 ? 120 : 30;
            void saveSettings(settings);
            hud.toast(settings.fps === 30 ? '30 fps：慳電' : settings.fps === 60 ? '60 fps：順啲但耗電' : '120 fps：最順（要 120Hz 螢幕，最耗電）');
            openMenuAfter(resume);
          },
        },
        {
          label: `畫質：${settings.sharp ? '清晰（原生解像度）' : '標準'}`,
          onClick: () => {
            settings.sharp = !settings.sharp;
            void saveSettings(settings);
            renderer.maxDpr = settings.sharp ? 3 : 2;
            window.dispatchEvent(new Event('resize'));
            hud.toast(settings.sharp ? '清晰：用螢幕原生解像度畫，靚啲但重啲' : '標準：最多 2 倍解像度，順啲');
            openMenuAfter(resume);
          },
        },
        {
          label: `夜色：${settings.dark >= 0.85 ? '深' : settings.dark >= 0.65 ? '中' : '淺'}`,
          onClick: () => {
            settings.dark = settings.dark >= 0.85 ? 0.7 : settings.dark >= 0.65 ? 0.5 : 0.88;
            void saveSettings(settings);
            dirty = true;
            hud.toast(settings.dark >= 0.85 ? '夜晚好黑，只有燈光照到嘅地方睇得清' : settings.dark >= 0.65 ? '夜晚中度黑' : '夜晚淺色，易睇啲');
            openMenuAfter(resume);
          },
        },
        {
          label: `天氣效果：${settings.weather ? '開' : '關'}`,
          onClick: () => {
            settings.weather = !settings.weather;
            void saveSettings(settings);
            dirty = true;
            hud.toast(settings.weather ? '會落雨同行雷' : '天氣效果已關（慳電）');
            openMenuAfter(resume);
          },
        },
        {
          label: `🤖 自動指揮：${settings.auto ? '開' : '關'}`,
          onClick: () => {
            settings.auto = !settings.auto;
            world.state.auto = settings.auto;
            world.state.classes = availableClasses(meta);
            void saveSettings(settings);
            hud.toast(settings.auto ? 'AI 會自己用錢空投兵同物資' : '自動指揮已關，空投由你決定');
            openMenuAfter(resume);
          },
        },
        {
          label: `AI 分數（debug）：${settings.debug ? '開' : '關'}`,
          onClick: () => {
            settings.debug = !settings.debug;
            void saveSettings(settings);
            hud.toast(settings.debug ? '撳兵會見到每個行動嘅分數' : 'debug 已關');
            dirty = true;
            openMenuAfter(resume);
          },
        },
        { label: '存檔', onClick: () => (void save('manual'), openMenuAfter(resume)) },
        {
          label: '新一局',
          onClick: () =>
            hud.sheet('開新一局？', '而家呢局會冇咗。', [
              { label: '開新一局', primary: true, onClick: () => void newRun() },
              { label: '取消', onClick: () => openMenuAfter(resume) },
            ]),
        },
      ],
      undefined,
      resume,
    );
  });
}

/** Re-open the menu without stacking another pause. */
function openMenuAfter(resume: () => void) {
  resume();
  openMenu();
}

function showHelp(after: () => void) {
  hud.sheet(
    '點樣玩',
    [
      '🪖 你嘅兵會自己決定做咩：打喪屍、走佬、搜物資、救平民。',
      '📦 你負責支援：撳地圖空地，用錢空投新兵或者物資箱。',
      '🤝 兵行埋一齊會自動組成小隊：隊長睇共用黑板分工，派人搜物資、救人或者支援求救嘅隊友。',
      '⚖️ 底部嘅優先次序掣，可以叫佢哋偏重救人、搜物資或者防守。',
      '🚩 喺空投選單設集合點，兵會去嗰附近活動。',
      '🏠 隊長會自己揀建築物起據點（你都可以用 $200 即刻空投一個）。路障擋喪屍唔擋人，夜晚兵會返據點。撳地圖 →「🏠 據點詳情」睇據點。',
      '👥 救返嚟嘅平民會喺據點做嘢：種菜、整子彈、起路障、整藥。每個平民以前有份工（農夫、技工、地盤佬、護士、前保安），做返本行快 50%。平民越多，生產越快；但佢哋都要食據點啲糧。',
      '🧱 據點會封街口：路障同哨塔先畫藍圖，平民要親身行去起，用木。據點佔幾個街區，夠兵守先會擴建。',
      '🙋 倖存者唔多，據點要靠糧食收人：有空位又有多餘糧，就會用 2 份糧收留一個（4 個鐘後到），好似 AoE 主城出農民；你都可以落單。',
      '🏘 擴建：AI 會自己揀隔籬邊個街區收；你都可以撳貼住據點嘅建築揀「收埋」，或者喺「🔨 落單」揀。',
      '🔨 撳據點範圍入面，或者據點外圍 6 格內嘅空地，可以揀「喺度起建築」，自己決定哨塔、炮台、帳篷擺邊；撳據點大廈可以喺入面起菜園、工場、醫療站、建材房；唔理就由 AI 自己擺。',
      '🏚 每座大廈入面都有喪屍，由地下逐層清上去。屋頂紅色數字 = 而家要打嗰層有幾多隻：未入過嘅大廈係地下；清咗地下先搜得、住得、起得據點。收咗做據點嘅大廈，上面每層再清先有多啲床位同工作間（每層有少少物資，有時救到倖存者）；撳大廈可以叫兵優先清。平民返工、夜晚、聽到警報都會躲入據點嘅大廈；但如果喪屍行到門口，可能衝入去咬人，兵會即刻去清。',
      '🔬 起實驗室（入大廈）研究科技；最後三段疫苗要遠征帶返嘅樣本 🧪，研究完就贏。🚙 遠征：指揮官有餘兵會派 2 個兵出地圖外一日，帶返料、倖存者同樣本。',
      '🪵 三種料：木（路障、大部分建築）、🔩 金屬（炮台、鋼板、軍械研究：搜警署 / 屋、清大廈、工場整子彈剩落嚟）、🧱 磚（加固路障、工作間、擴建：清大廈、平民做建材時缺磚就拆磚）。',
      '🪵 平民可以做建材（建材房入面快一倍）：據點離下次擴建差得越遠，指揮官派越多人做，儲夠就買多啲地。',
      '🪖 兵唔夠嘅時候，據點會揀平民受訓做民兵（前保安優先，護士變醫護兵、技工變工程兵），用彈藥同建材，受訓半日。',
      '📋 據點會自己決定起乜：加固路障、菜園、工場、醫療站、建材房、鋼板路障、哨塔、擴建。撳地圖 →「🏠 據點詳情」→「🔨 落單」可以加單，你嘅單排第一。',
      '📻 每日朝早會有一班倖存者出現，平時亦會陸續有人；有據點之後，部分人會自己行去據點加入。',
      '🗼 據點會起哨塔，隊長會派兵上塔（狙擊手優先），夜晚或者有危險就全部上。',
      '🚨 塔上面嘅兵睇到探照燈照到嘅範圍（建築物會擋住）。見到喪屍入據點或者埋緊嚟就會發警報：附近平民走去主建築門口躲，得閒嘅兵會過去頂住。',
      '🎒 平民可以做「送彈藥」：由主建築門口攞彈藥，送去據點附近冇乜子彈嘅兵同炮台。炮台只靠佢哋補彈。',
            '⛺ 醫護兵可以起野戰醫療帳篷：附近嘅兵慢慢回血。🎯 狙擊手可以喺據點建築天台起狙擊點：射得更遠、喪屍咬唔到。🛡 軍械庫起好之後可以研究步兵裝備。',
      '🔫 有工程兵就可以起自動炮台：自己射 5 格內嘅喪屍、據點範圍內自己由存貨上彈，牆外面嗰啲靠平民送（或者勳章強化「炮台自動供彈」）；畀喪屍打爛咗，工程兵整得快，平民都整得但慢一半。',
      '📣 勳章強化「防守通報」：路障被打就算冇哨塔都會叫兵去頂；升級之後會報埋有幾多隻、按數量派兵。',
      '🤖 選單入面嘅「自動指揮」開咗（預設開）就由 AI 用錢空投兵同物資，你可以淨係睇；想自己控制就閂咗佢。',
      '🦍 第 3 日開始有大隻佬（好硬、打爛路障快），第 4 日開始有爆炸屍（近身會爆，連喪屍都炸埋）。',
      '🎖 每局完結攞勳章，用嚟解鎖狙擊手、醫護兵、工程兵同新地圖。',
      '💰 殺喪屍、救平民同每個鐘都有錢。',
      '🌙 每晚 8 點有屍潮，喪屍會越嚟越多、越嚟越快。',
      '☠️ 所有兵同跟隨嘅平民都死晒就輸。',
      '👆 撳兵或者平民睇佢做緊咩。',
    ].join('\n'),
    [{ label: '明白', primary: true, onClick: after }],
  );
}

function newRun() {
  const maps = [...availableMaps(meta), 'real' as MapKind];
  menuOpen = true;
  const box = el('div', 'mapcards');
  for (const k of maps) {
    const card = el('button', 'mapcard');
    card.append(art(MAP_THUMB[k], 'thumb'), el('b', undefined, MAP_LABEL[k]), el('span', 'muted', MAP_DESC[k]));
    card.onclick = () => {
      card.closest('.sheet')?.remove();
      if (k === 'real') void openRealPicker();
      else void startRun(k);
    };
    box.append(card);
  }
  hud.sheet('揀地圖', '', [], box, () => {
    menuOpen = false;
  });
}

/** Real-city map: presets, a place name to search, or a map downloaded before. */
async function openRealPicker() {
  menuOpen = true;
  // only maps in the current format (older downloads were plain rectangles: they'd have to be fetched again anyway)
  const all = await listRealMaps();
  // old-format downloads are no use any more: clear them off the phone (unless the current run is on one)
  for (const m of all) if (!m.key.startsWith('v2:') && m.key !== world?.state.realKey) await deleteRealMap(m.key);
  const stored = all.filter((m) => m.key.startsWith('v2:'));
  const have = new Set(stored.map((m) => m.name));
  const box = el('div');
  const input = el('input') as HTMLInputElement;
  input.type = 'text';
  input.placeholder = '打地名，例如：旺角、Bracknell';
  input.className = 'textin';
  const go = el('button', 'btn on', '🔎 搵呢個地方');
  go.onclick = () => {
    const q = input.value.trim();
    if (q) void downloadAndStart(q, q);
  };
  box.append(input, go);
  hud.sheet(
    '🗺 真實地圖',
    `會喺 OpenStreetMap 下載一塊 ${REAL_W}×${REAL_H} 米嘅真實街區（要上網，大約 10–60 秒）。下載過嘅地圖會留喺手機，之後冇網都玩得。`,
    [
      ...stored.map((m) => ({ label: `📦 ${m.name}　已下載 · 離線玩得`, onClick: () => void startStored(m.key) })),
      ...PRESETS.filter((p) => !have.has(p.label)).map((p) => ({ label: `📍 ${p.label}　要下載`, onClick: () => void downloadAndStart(p.q, p.label) })),
      ...(stored.length ? [{ label: '🗑 刪除已下載嘅地圖…', onClick: () => void openRealDelete() }] : []),
      { label: '返回', onClick: () => newRun() },
    ],
    box,
    () => newRun(),
  );
}

/** Pick a downloaded map to delete from the phone. */
async function openRealDelete() {
  menuOpen = true;
  const stored = (await listRealMaps()).filter((m) => m.key.startsWith('v2:'));
  hud.sheet('🗑 刪除地圖', '刪咗之後要再上網下載先玩得返。而家呢局用緊嘅地圖唔可以刪。', [
    ...stored.map((m) => ({
      label: `🗑 ${m.name}${m.key === world?.state.realKey ? '（呢局用緊）' : ''}`,
      disabled: m.key === world?.state.realKey,
      onClick: () => void deleteRealMap(m.key).then(() => (hud.toast(`已刪除 ${m.name}`), stored.length > 1 ? openRealDelete() : openRealPicker())),
    })),
    { label: '返回', primary: true, onClick: () => void openRealPicker() },
  ]);
}

async function downloadAndStart(q: string, label: string) {
  menuOpen = true;
  leaving = true;
  hud.showTicker('🗺 準備下載地圖…');
  try {
    const key = await getRealMap(q, label, (s) => hud.showTicker(`🗺 ${s}`));
    await startRun('real', key);
  } catch (e) {
    hud.sheet('下載唔到地圖', `${(e as Error).message}\n檢查吓有冇網，或者揀第二個地方再試。`, [{ label: '返回', primary: true, onClick: () => void openRealPicker() }]);
  }
}

async function startStored(key: string) {
  if (await restoreRealMap(key)) await startRun('real', key);
  else hud.toast('搵唔到呢個地圖，要重新下載');
}

async function startRun(mapKind: MapKind, realKey?: string, campaign?: { district: number; carry: Carry }, war?: { factions: Campaign['factions']; raidHome: boolean; at: number; holdDays: number; mods: ModId[]; buffs?: Buffs; defence?: boolean; dayShift?: number }) {
  leaving = true;
  await clearRun();
  // the kit bought with medals goes out with this run and is used up; ticked contracts only count in a single run
  const kit = meta.kit;
  const contracts = !war && !campaign && meta.contracts?.length ? [...meta.contracts] : undefined;
  if (kit) {
    meta.kit = undefined;
    void saveMeta(meta);
  }
  startWorld(
    newWorld(randomSeed(), { kit, mastery: meta.mastery, gear: loadout(meta.earned, meta.equip, meta.gearLv), docXp: { ...(meta.docXp ?? {}) }, docDefault: (meta.lastDoctrine as DoctrineId | undefined) ?? 'tech', contract: !!contracts, mapKind, realKey, holdDays: war?.holdDays, dayShift: war?.dayShift, mods: war?.mods ?? contracts, buffs: war?.buffs, defence: war?.defence, factions: war?.factions, raidHome: war?.raidHome, campaign: war?.at, district: campaign?.district, carry: campaign?.carry, bonusMoney: hasUnlock(meta, 'cash') ? 100 : 0, auto: settings.auto, classes: availableClasses(meta), upgrades: { ...meta.upgrades }, perks: { ...meta.perks } }),
  );
  menuOpen = false;
  speed = 0;
  hud.setSpeed(0);
  hud.showTicker(war?.defence ? `🛡 守${DISTRICTS[war.at].name}：頂住 ${war.holdDays} 日就守得住。撳地圖揀落點` : war ? `🪂 ${DISTRICTS[war.at].name}：守到第 ${war.holdDays} 日就攞到呢個站${war.mods.length ? `（${war.mods.map((m) => MODS[m].label).join('、')}）` : ''}。撳地圖揀落點${campaign?.carry.classes.length ? `，${campaign.carry.classes.length} 個老兵會一齊落` : ''}` : campaign ? `🪂 第 ${campaign.district + 1} 區：撳地圖揀落點，${campaign.carry.classes.length} 個老兵會一齊落` : '🪂 撳地圖揀第一個兵嘅落點');
  void save('auto');
}

// ── the war for Hong Kong: the district map between fights ──
const OWNER_LABEL: Record<string, string> = { dead: '🧟 喪屍', player: '🟢 你', traders: '🛒', survivors: '🏕', raiders: '☠️', army: '🪖' };
let campPick = -1;
let campZoom = 1.4; // 1 = the whole network on screen; bigger = roomier, drag to move around
let campScroll: { left: number; top: number } | null = null;
function openCampaign() {
  menuOpen = true;
  if (meta.campaign && meta.campaign.owner.length !== DISTRICTS.length) meta.campaign = undefined; // an older war map: start afresh
  const c = (meta.campaign ??= newCampaign());
  const box = el('div');
  // a fight still going on?
  const live = world && world.state.campaign !== undefined && world.state.campaign === c.fighting && world.state.phase !== 'over';
  // the railway diagram: level, upright and 45° track on a grid; stations are dots in their holder's colour
  const map = el('div', 'cmap');
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag: string, attrs: Record<string, string | number>) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, String(attrs[k]));
    return e;
  };
  const GX = 14, GY = 20.5, PX = 24, PY = 24;
  const X = (gx: number) => PX + gx * GX, Y = (gy: number) => PY + gy * GY;
  const VW = PX * 2 + 20 * GX, VH = PY * 2 + 26 * GY;
  const svg = mk('svg', { viewBox: `0 0 ${VW} ${VH}` });
  svg.style.width = `${VW * campZoom}px`;
  svg.style.height = `${VH * campZoom}px`;
  // Victoria Harbour, between Tsim Sha Tsui's row and the Island line's
  {
    const y0 = Y(21.1), y1 = Y(22.3);
    svg.append(mk('path', { d: `M0,${y0} Q${VW * 0.26},${y0 - 9} ${VW * 0.5},${y0} T${VW},${y0 - 6} L${VW},${y1 - 2} Q${VW * 0.72},${y1 + 6} ${VW * 0.5},${y1} T0,${y1 + 3} Z`, fill: '#0f2538', 'fill-opacity': 0.82 }));
    const sea = mk('text', { x: VW - 12, y: (y0 + y1) / 2 + 3, 'text-anchor': 'end', class: 'sea' });
    sea.textContent = '維 多 利 亞 港';
    svg.append(sea);
  }
  const seen = new Map<string, number>();
  for (const [a, b, li, straightFirst] of LINKS) {
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    const A = DISTRICTS[a], B = DISTRICTS[b];
    const dx = B.x - A.x, dy = B.y - A.y;
    const d = Math.min(Math.abs(dx), Math.abs(dy));
    const mid = straightFirst ? [B.x - Math.sign(dx) * d, B.y - Math.sign(dy) * d] : [A.x + Math.sign(dx) * d, A.y + Math.sign(dy) * d];
    // a second line between the same two stations runs alongside the first
    const len = Math.hypot(dx * GX, dy * GY) || 1;
    const ox = (-(dy * GY) / len) * k * 4.5, oy = ((dx * GX) / len) * k * 4.5;
    const mine = c.owner[a] === 'player' && c.owner[b] === 'player';
    svg.append(mk('polyline', { points: `${X(A.x) + ox},${Y(A.y) + oy} ${X(mid[0]) + ox},${Y(mid[1]) + oy} ${X(B.x) + ox},${Y(B.y) + oy}`, fill: 'none', stroke: LINES[li].color, 'stroke-width': mine ? 6.5 : 4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: mine ? 1 : 0.8 }));
  }
  const FILL: Record<string, string> = { dead: '#59606b', player: '#35c05a', traders: '#e0b422', survivors: '#3a8fe0', raiders: '#a04fd0', army: '#9a6f3c' };
  const LPOS: Record<string, [number, number, string]> = { r: [12, 4, 'start'], l: [-12, 4, 'end'], t: [0, -11, 'middle'], b: [0, 19, 'middle'], tr: [9, -8, 'start'], tl: [-9, -8, 'end'], br: [9, 17, 'start'], bl: [-9, 17, 'end'] };
  DISTRICTS.forEach((d, i) => {
    const o = c.owner[i];
    const g = mk('g', {});
    const cx = X(d.x), cy = Y(d.y);
    if (i === campPick) g.append(mk('circle', { cx, cy, r: 13, fill: 'none', stroke: '#f0b33c', 'stroke-width': 3 }));
    if (c.fighting === i) g.append(mk('circle', { cx, cy, r: 13, fill: 'none', stroke: '#e0503c', 'stroke-width': 3, 'stroke-dasharray': '4 3' }));
    const open = o !== 'player' && !canAttack(c, i);
    g.append(mk('circle', { cx, cy, r: 7.5, fill: FILL[o], stroke: open ? '#ffffff' : '#0e1218', 'stroke-width': open ? 2.5 : 1.5 }));
    const [lx, ly, anchor] = LPOS[d.label] ?? LPOS.r;
    const t = mk('text', { x: cx + lx, y: cy + ly, 'text-anchor': anchor, class: o === 'player' ? 'mine' : '' });
    t.textContent = d.name;
    g.append(t);
    g.append(mk('circle', { cx, cy, r: 15, fill: 'transparent' })); // a finger-sized target
    g.addEventListener('click', () => {
      campPick = i;
      campScroll = { left: map.scrollLeft, top: map.scrollTop };
      openCampaign();
    });
    svg.append(g);
  });
  map.append(svg);
  // zoom: the whole network at once, or roomy and dragged about
  const zrow = el('div', 'siterow');
  const zb = el('button', 'btn', campZoom > 1 ? '🗺 睇全圖' : '🔍 放大');
  zb.onclick = () => {
    campZoom = campZoom > 1 ? 1 : 1.4;
    campScroll = null;
    openCampaign();
  };
  zrow.append(el('span', 'muted', campZoom > 1 ? '拖動地圖睇其他站' : '全圖'), zb);
  box.append(zrow);
  // keep the view where it was; the first time, centre on the picked station (or one of the player's)
  requestAnimationFrame(() => {
    if (campScroll) {
      map.scrollLeft = campScroll.left;
      map.scrollTop = campScroll.top;
    } else {
      const f = campPick >= 0 ? campPick : Math.max(0, c.owner.indexOf('player') >= 0 ? c.owner.indexOf('player') : DISTRICTS.findIndex((d) => d.name === '旺角'));
      map.scrollLeft = X(DISTRICTS[f].x) * campZoom - map.clientWidth / 2;
      map.scrollTop = Y(DISTRICTS[f].y) * campZoom - map.clientHeight / 2;
    }
  });
  box.append(map);
  box.append(el('div', 'muted', '圓點顏色：綠 你 · 灰 喪屍 · 黃 商隊 · 藍 倖存者營 · 紫 匪幫 · 啡 守軍 · 白邊 = 而家打得'));
  // the picked district
  const buttons: { label: string; primary?: boolean; disabled?: boolean; onClick: () => void }[] = [];
  // one of his stations is under attack: that comes first
  const th = live ? undefined : c.threat;
  if (th) {
    const fa = factionOf(c, th.by)!;
    box.append(el('div', 'warn', `🚨 ${fa.name}攻緊你嘅${DISTRICTS[th.station].name}！親自去守（頂住 ${DEFEND_DAYS} 日，屍潮一開始就係第 7 日嘅規模），或者交畀駐軍。`));
    buttons.push({ label: `🛡 親自守${DISTRICTS[th.station].name}`, primary: true, onClick: () => void defendBattle() });
    buttons.push({
      label: `🎲 交畀駐軍（守得住機會 ${Math.round(holdChance(c, th.station) * 100)}%）`,
      onClick: () => {
        autoDefend(c);
        void saveMeta(meta);
        openCampaign();
      },
    });
  }
  if (campPick >= 0) {
    const d = DISTRICTS[campPick];
    const o = c.owner[campPick];
    const f = factionOf(c, o);
    const why = canAttack(c, campPick);
    box.append(el('div', 'line', `📍 ${d.name}　${f ? `${OWNER_LABEL[o]} ${f.name}（${mood(f.rel)} ${f.rel > 0 ? '+' : ''}${f.rel}）` : OWNER_LABEL[o]}`));
    if (f && !why) box.append(el('div', 'muted', o === 'raiders' ? '呢度係匪幫老巢：佢哋會早啲嚟、密啲嚟夜襲。打落咗佢哋就少一區。' : `打${f.name}嘅地盤 = 開戰：關係 −40。`));
    box.append(el('div', 'line', `${BUFFS[buffOf(campPick)].label}：${BUFFS[buffOf(campPick)].desc}（佔住先有）`));
    const mods = c.mods?.[campPick] ?? [];
    if (o !== 'player') {
      box.append(el('div', 'muted', `守到第 ${HOLD_DAYS} 日就攞到呢個站。研究出疫苗或者解放有額外勳章。`));
      for (const m of mods) box.append(el('div', 'line', `${MODS[m].label}：${MODS[m].desc}（攞到多 5 個勳章）`));
    } else {
      const lv = c.fort?.[campPick] ?? 0;
      box.append(el('div', 'muted', `加固 ${lv}/${FORT_MAX} 級：每級令呢個站畀人攻陷嘅機會少 10%。`));
    }
    const go = () => { menuOpen = false; if (world.state.phase === 'play') setSpeed(1); };
    if (live) buttons.push({ label: `▶ 繼續打${DISTRICTS[c.fighting!].name}`, primary: true, onClick: go });
    else if (o !== 'player') {
      const why2 = th ? '先處理被攻嘅站' : why;
      buttons.push({ label: why2 ? `✖ ${why2}` : `⚔️ 進攻${d.name}（喪屍 +${Math.round(Math.min(150, 15 * districtLevel(c)))}%${districtLevel(c) ? `、屍潮早 ${districtLevel(c)} 日` : ''}）`, primary: !why2, disabled: !!why2, onClick: () => void campaignBattle(campPick, 0) });
      if (!why2 && (c.supplies ?? 0) >= PACK.supplies) buttons.push({ label: `⚔️ 進攻，帶埋 ${PACK.supplies} 份補給（開局 +🪵${PACK.wood} 🧱${PACK.brick} 🔩${PACK.metal}）`, onClick: () => void campaignBattle(campPick, 1) });
    } else if ((c.fort?.[campPick] ?? 0) < FORT_MAX) {
      const cost = fortCost(c, campPick);
      buttons.push({
        label: `🛡 加固${d.name}（📦${cost}）${(c.supplies ?? 0) < cost ? '　✖ 補給唔夠' : ''}`,
        disabled: (c.supplies ?? 0) < cost,
        onClick: () => {
          const err = fortify(c, campPick);
          if (err) hud.toast(`✖ ${err}`);
          void saveMeta(meta);
          campScroll = null;
          openCampaign();
        },
      });
    }
  } else if (live) buttons.push({ label: `▶ 繼續打${DISTRICTS[c.fighting!].name}`, primary: true, onClick: () => { menuOpen = false; if (world.state.phase === 'play') setSpeed(1); } });
  // the war chest and the veterans
  box.append(el('div', 'line', `📦 補給 ${c.supplies ?? 0}（每打一仗：每個站 +1、每條通車嘅綫 +2）`));
  {
    const b = buffsNow(c);
    const have = (Object.keys(b) as (keyof typeof BUFFS)[]).map((k) => `${BUFFS[k].label}×${b[k]}`);
    box.append(el('div', 'line', have.length ? `🏅 車站加成：${have.join('　')}` : '🏅 車站加成：未有。每個站佔住都有一樣好處，撳個站睇。'));
  }
  // medals have uses in the war too
  {
    const mrow = el('div', 'chips');
    const mbtn = (label: string, cost: number, can: boolean, go: () => void) => {
      const b = el('button', can && meta.medals >= cost ? 'btn on' : 'btn', `${label}（🎖${cost}）`);
      b.disabled = !can || meta.medals < cost;
      b.onclick = () => {
        meta.medals -= cost;
        go();
        void saveMeta(meta);
        campScroll = null;
        openCampaign();
      };
      mrow.append(b);
    };
    const pickOwner = campPick >= 0 ? c.owner[campPick] : undefined;
    if (campPick >= 0 && pickOwner === 'player' && (c.fort?.[campPick] ?? 0) < FORT_MAX) mbtn(`🛡 用勳章加固${DISTRICTS[campPick].name}`, MEDAL_FORT, !live, () => void fortify(c, campPick, true));
    if (campPick >= 0 && pickOwner !== 'player' && c.fighting !== campPick) mbtn(`🎲 重抽${DISTRICTS[campPick].name}嘅條件`, MEDAL_REROLL, !live, () => rerollMods(c, campPick));
    if (c.fallen?.length) mbtn(`🕯 復活${c.fallen[0].name}`, MEDAL_REVIVE, !live, () => void reviveVets(c, 1));
    if (mrow.childElementCount) box.append(el('div', 'line', `🎖 勳章 ${meta.medals}：`), mrow);
  }
  const vets = c.carry?.vets ?? [];
  if (vets.length) box.append(el('div', 'line', `🎖 老兵：${vets.map((v) => `${CLASSES[v.cls].icon}${v.name} ${RANKS[rankOf(v.kills)]}（${v.kills}）`).join('　')}`));
  // news
  const news = el('div', 'cnews');
  for (const n of c.news.slice(0, 5)) news.append(el('div', 'muted', n));
  box.append(news);
  // the lines: hold one end to end and its trains run
  const lbox = el('div', 'clines');
  for (const l of LINES) {
    const n = lineHeld(c, l);
    const chip = el('span', n === l.stops.length ? 'cline on' : 'cline', `${l.name} ${n}/${l.stops.length}${n === l.stops.length ? ' 🚆' : ''}`);
    chip.style.borderColor = l.color;
    lbox.append(chip);
  }
  box.append(el('div', 'muted', '成條綫都係你嘅 = 通車 🚆：每條通車嘅綫，下一仗多 15 木同 1 個步兵（最多 3 個）。'), lbox);
  for (const f of c.factions) {
    const n = c.owner.filter((o) => o === f.kind).length;
    box.append(el('div', 'line', `${FACTION_ICON[f.kind]} ${f.name}　${n ? `${n} 站` : '已經冇地盤'}　${mood(f.rel)}（${f.rel > 0 ? '+' : ''}${f.rel}）`));
  }
  buttons.push({
    label: '🗑 重新開始戰役',
    onClick: () =>
      hud.sheet('重新開始戰役？', '而家嘅香港地圖進度會冇咗（勳章同升級唔受影響）。', [
        { label: '重新開始', primary: true, onClick: () => { meta.campaign = newCampaign(); campPick = -1; void saveMeta(meta); openCampaign(); } },
        { label: '返回', onClick: () => openCampaign() },
      ]),
  });
  buttons.push({ label: '返回', onClick: () => startScreen(!!world, world ? `第 ${gameClock(world.state.tick).day} 日` : '') });
  hud.sheet(c.won ? '🎉 香港光復！' : `🗺 香港戰役　${held(c)}/${DISTRICTS.length} 站`, c.won ? '成個香港都係你嘅。可以重新開始一場新戰役。' : held(c) ? '沿住鐵路打：揀一個同你嘅站相連嘅站進攻。每打一仗，其他勢力都會行一步。' : '揀一個喪屍佔嘅站做第一個落腳點。', buttons, box);
}

/** Fight for a district: its real streets if they can be fetched, a generated city if not. */
/** Fight to keep a station of his own that is under attack: the same ground, a shorter stand, a bigger horde. */
async function defendBattle() {
  const c = meta.campaign!;
  const th = c.threat;
  if (!th) return openCampaign();
  const d = DISTRICTS[th.station];
  const go = async (kind: MapKind, key?: string) => {
    c.fighting = th.station;
    const carry = startingCarry(c, 0);
    carry.wood += 20 * (c.fort?.[th.station] ?? 0); // a station dug in has its own stores
    c.carry = undefined;
    c.gift = 0;
    void saveMeta(meta);
    const mods = [...new Set<ModId>(['siege', ...(c.mods?.[th.station] ?? [])])];
    await startRun(kind, key, { district: districtLevel(c), carry }, { factions: c.factions, raidHome: th.by === 'raiders', at: th.station, holdDays: DEFEND_DAYS, mods, buffs: buffsNow(c), defence: true, dayShift: districtLevel(c) });
  };
  menuOpen = true;
  leaving = true;
  hud.showTicker(`🗺 準備${d.name}嘅地圖…`);
  try {
    await go('real', await getRealMapAt(d.lat, d.lon, d.name, (t) => hud.showTicker(`🗺 ${t}`)));
  } catch (e) {
    const kinds = availableMaps(meta);
    hud.sheet(`攞唔到${d.name}嘅真實地圖`, `${(e as Error).message}\n可以用一張生成嘅城市代替，或者有網先再試。`, [
      { label: '🏙 用生成地圖打', primary: true, onClick: () => void go(kinds[Math.floor(Math.random() * kinds.length)]) },
      { label: '🔄 再試下載', onClick: () => void defendBattle() },
      { label: '返回', onClick: () => openCampaign() },
    ]);
  }
}

async function campaignBattle(i: number, packs = 0) {
  const c = meta.campaign!;
  const d = DISTRICTS[i];
  const o = c.owner[i];
  const go = async (kind: MapKind, key?: string) => {
    c.fighting = i;
    const carry = startingCarry(c, packs);
    c.supplies = (c.supplies ?? 0) - packs * PACK.supplies;
    c.carry = undefined;
    c.gift = 0;
    void saveMeta(meta);
    await startRun(kind, key, { district: districtLevel(c), carry }, { factions: c.factions, raidHome: o === 'raiders', at: i, holdDays: HOLD_DAYS, mods: c.mods?.[i] ?? [], buffs: buffsNow(c), dayShift: districtLevel(c) });
  };
  menuOpen = true;
  leaving = true;
  hud.showTicker(`🗺 準備${d.name}嘅地圖…`);
  try {
    const key = await getRealMapAt(d.lat, d.lon, d.name, (t) => hud.showTicker(`🗺 ${t}`));
    await go('real', key);
  } catch (e) {
    const kinds = availableMaps(meta);
    hud.sheet(`攞唔到${d.name}嘅真實地圖`, `${(e as Error).message}\n可以用一張生成嘅城市代替，或者有網先再試。`, [
      { label: '🏙 用生成地圖打', primary: true, onClick: () => void go(kinds[Math.floor(Math.random() * kinds.length)]) },
      { label: '🔄 再試下載', onClick: () => void campaignBattle(i, packs) },
      { label: '返回', onClick: () => openCampaign() },
    ]);
  }
}

function startScreen(hasSave: boolean, savedText: string) {
  menuOpen = true;
  const buttons = hasSave
    ? [
        {
          label: `繼續（${savedText}）`,
          primary: true,
          onClick: () => {
            menuOpen = false;
            if (world.state.phase === 'play') setSpeed(1);
            else if (world.state.phase === 'over') showResult();
            else hud.showTicker('🪂 撳地圖揀第一個兵嘅落點');
          },
        },
        { label: '🗺 香港戰役', onClick: () => openCampaign() },
        { label: '新一局（單一地圖）', onClick: () => void newRun() },
        { label: `🎖 勳章同解鎖（${meta.medals}）`, onClick: () => openShop(() => startScreen(hasSave, savedText)) },
        { label: '❔ 點樣玩', onClick: () => showHelp(() => startScreen(hasSave, savedText)) },
      ]
    : [
        { label: '開始（單一地圖）', primary: true, onClick: () => void newRun() },
        { label: '🗺 香港戰役', onClick: () => openCampaign() },
        { label: `🎖 勳章同解鎖（${meta.medals}）`, onClick: () => openShop(() => startScreen(hasSave, savedText)) },
        { label: '❔ 點樣玩', onClick: () => showHelp(() => startScreen(hasSave, savedText)) },
      ];
  hud.sheet('Just Try to Survive', `你嘅兵會自己生存。你做指揮官：空投支援、定優先次序。\n一隻手指拖動，兩隻手指縮放。\n版本：${__BUILD__}`, buttons);
  // title banner in place of the plain heading
  const card = document.querySelector('.sheet .card');
  const h = card?.querySelector('h1');
  if (card && h) {
    h.classList.add('sr');
    card.prepend(art(BANNER, 'banner'));
  }
}

// ── lifecycle: pause + save when the app is hidden (landing, locking the phone) ──
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (speed > 0) {
      speed = 0;
      hud.setSpeed(0);
    }
    void save('hidden');
  } else {
    lastTime = performance.now();
    dirty = true;
  }
});
window.addEventListener('pagehide', () => void save('hidden'));
window.addEventListener('resize', resize);

registerSW({
  immediate: true,
  onOfflineReady() {
    hud.toast('✅ 已可離線玩', 2500);
  },
  // The browser only looks for a new version when the app is opened afresh; left in the background and brought
  // back (how a phone app is normally used) it could sit on an old build for days. So: look whenever the app
  // comes back to the front, and every 15 minutes while it is open. A new build then installs and reloads by
  // itself (the run is saved as the page goes).
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    const look = () => void reg.update().catch(() => undefined);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') look();
    });
    setInterval(look, 15 * 60 * 1000);
  },
});

// handle for debugging from the browser console / tests
(window as unknown as { __game: unknown }).__game = {
  get world() {
    return world;
  },
  camera,
  step,
  select,
  orderAirdrop,
};

// ── boot ──
(async () => {
  settings = await loadSettings();
  renderer.maxDpr = settings.sharp ? 3 : 2;
  resize();
  camera.setMode(settings.view, true);
  hud.setView(VIEW_PRESETS[settings.view].label);
  meta = await loadMeta();
  renderer.skin = meta.skin ?? 'default';
  void requestPersistence();
  resize();
  let saved = await loadRun();
  // a run on a real-city map needs that map back from storage first
  if (saved?.state.realKey && !(await restoreRealMap(saved.state.realKey))) saved = undefined;
  if (saved) {
    const loaded = loadWorld(saved.state);
    loaded.state.auto ??= settings.auto;
    loaded.state.classes = availableClasses(meta);
    loaded.state.upgrades ??= { ...meta.upgrades };
    // (a run saved before doctrines: they come from the medal shop as it stands)
    loaded.state.docXp ??= { ...(meta.docXp ?? {}) };
    loaded.state.docDefault ??= (meta.lastDoctrine as DoctrineId | undefined) ?? 'tech';
    startWorld(loaded);
    const c = gameClock(saved.state.tick);
    startScreen(true, saved.state.phase === 'deploy' ? '未落地' : `第 ${c.day} 日 ${c.hh}:${c.mm}`);
  } else {
    startWorld(newWorld(randomSeed()));
    startScreen(false, '');
  }
  hud.setSpeed(0);
  requestAnimationFrame(frame);
})();
