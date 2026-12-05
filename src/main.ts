import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { randomSeed } from './sim/rng';
import { TILE } from './sim/map';
import { World, newWorld, loadWorld, step, gameClock, TICKS_PER_SECOND } from './sim/world';
import { Renderer } from './render/renderer';
import { CameraController } from './ui/camera';
import { Hud, Speed } from './ui/hud';
import {
  saveRun,
  loadRun,
  clearRun,
  loadSettings,
  saveSettings,
  requestPersistence,
  Settings,
} from './save/save';

const AUTOSAVE_MS = 30_000;
const TICK_MS = 1000 / TICKS_PER_SECOND;
const MAX_TICKS_PER_FRAME = 20; // stop a long stall from freezing the phone

const canvas = document.getElementById('game') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud')!;

let world: World;
let settings: Settings;
let speed: Speed = 0;
let lastSpeed: Speed = 1; // speed to resume with
let acc = 0;
let lastTime = performance.now();
let lastRender = 0;
let lastSave = performance.now();
let dirty = true;
let menuOpen = false;

const renderer = new Renderer(canvas);
const hud = new Hud(hudRoot, {
  onSpeed: (s) => setSpeed(s),
  onMenu: () => openMenu(),
});
const camera = new CameraController(canvas, { w: 1, h: 1 });
camera.onChange = () => (dirty = true);

function setSpeed(s: Speed) {
  speed = s;
  if (s !== 0) lastSpeed = s;
  hud.setSpeed(s);
  dirty = true;
}

function startWorld(w: World) {
  world = w;
  renderer.buildMapLayer(w.map);
  camera.setBounds({ w: w.map.w * TILE, h: w.map.h * TILE });
  camera.cam.x = (w.map.w * TILE) / 2;
  camera.cam.y = (w.map.h * TILE) / 2;
  // start zoomed out enough to see a few streets
  camera.cam.zoom = Math.max(0.35, (window.innerWidth / (w.map.w * TILE)) * 1.5);
  acc = 0;
  dirty = true;
  updateClock();
}

function updateClock() {
  const c = gameClock(world.state.tick);
  hud.setClock(`第 ${c.day} 日 ${c.hh}:${c.mm}`);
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

// ── main loop: fixed-step sim, capped-FPS render, idle when nothing changes ──
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(now - lastTime, 1000);
  lastTime = now;

  if (speed > 0 && !menuOpen) {
    acc += dt * speed;
    let n = 0;
    while (acc >= TICK_MS && n < MAX_TICKS_PER_FRAME) {
      step(world);
      acc -= TICK_MS;
      n++;
    }
    if (n === MAX_TICKS_PER_FRAME) acc = 0; // fell behind: drop the backlog
    if (n > 0) {
      dirty = true;
      updateClock();
    }
    if (now - lastSave > AUTOSAVE_MS) void save('auto');
  }

  const frameMs = 1000 / settings.fps;
  if (!dirty || now - lastRender < frameMs - 2) return;
  lastRender = now;
  // keep moving smoothly between ticks while running
  dirty = speed > 0 && !menuOpen;
  renderer.draw(world, camera.cam, speed > 0 ? Math.min(acc / TICK_MS, 1) : 1);
}

// ── menus ──
function openMenu() {
  menuOpen = true;
  const wasSpeed = speed;
  setSpeed(0);
  const c = gameClock(world.state.tick);
  hud.sheet('Just Try to Survive', `第 ${c.day} 日 ${c.hh}:${c.mm}\n種子：${world.state.seed}`, [
    {
      label: '繼續',
      primary: true,
      onClick: () => {
        menuOpen = false;
        setSpeed(wasSpeed || lastSpeed);
      },
    },
    {
      label: `畫面：${settings.fps} fps（撳嚟切換）`,
      onClick: () => {
        settings.fps = settings.fps === 30 ? 60 : 30;
        void saveSettings(settings);
        hud.toast(settings.fps === 30 ? '30 fps：慳電' : '60 fps：順啲但耗電');
        openMenu();
      },
    },
    { label: '存檔', onClick: () => { void save('manual'); openMenu(); } },
    {
      label: '新一局',
      onClick: () =>
        hud.sheet('開新一局？', '而家呢局會冇咗。', [
          { label: '開新一局', primary: true, onClick: () => void newRun() },
          { label: '取消', onClick: () => openMenu() },
        ]),
    },
  ]);
}

async function newRun() {
  await clearRun();
  startWorld(newWorld(randomSeed()));
  menuOpen = false;
  setSpeed(1);
  void save('auto');
}

function startScreen(hasSave: boolean, savedText: string) {
  menuOpen = true;
  const buttons = hasSave
    ? [
        { label: `繼續（${savedText}）`, primary: true, onClick: () => { menuOpen = false; setSpeed(1); } },
        { label: '新一局', onClick: () => void newRun() },
      ]
    : [{ label: '開始', primary: true, onClick: () => void newRun() }];
  hud.sheet('Just Try to Survive', '第 0 層測試版：鏡頭、加速、存檔、離線。\n一隻手指拖動，兩隻手指縮放。', buttons);
}

// ── lifecycle: pause + save when the app is hidden (landing, locking the phone) ──
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (speed > 0) {
      lastSpeed = speed;
      setSpeed(0);
    }
    void save('hidden');
  } else {
    lastTime = performance.now();
    dirty = true;
  }
});
window.addEventListener('pagehide', () => void save('hidden'));
window.addEventListener('resize', resize);

// ── offline status ──
function updateNetStatus() {
  hud.setStatus(navigator.onLine ? '' : '✈️ 離線');
}
window.addEventListener('online', updateNetStatus);
window.addEventListener('offline', updateNetStatus);

registerSW({
  immediate: true,
  onOfflineReady() {
    hud.toast('✅ 已可離線玩', 2500);
  },
});

// ── boot ──
(async () => {
  settings = await loadSettings();
  void requestPersistence();
  resize();
  updateNetStatus();
  const saved = await loadRun();
  if (saved) {
    startWorld(loadWorld(saved.state));
    const c = gameClock(saved.state.tick);
    startScreen(true, `第 ${c.day} 日 ${c.hh}:${c.mm}`);
  } else {
    startWorld(newWorld(randomSeed()));
    startScreen(false, '');
  }
  hud.setSpeed(0);
  requestAnimationFrame(frame);
})();
