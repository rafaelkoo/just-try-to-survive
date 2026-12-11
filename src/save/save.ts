// IndexedDB save: one current run + small settings/meta records.
// Every call fails soft — a broken store must never crash the game.
import { SAVE_VERSION, WorldState } from '../sim/world';
import type { GameMap } from '../sim/map';
import { Meta, EMPTY_META } from '../sim/meta';
import { FROM_FIVE } from '../sim/perks';
import { GEAR, commanderLevel, oldTier } from '../sim/gear';

const DB_NAME = 'just-try-to-survive';
const STORE = 'kv';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function put(key: string, value: unknown): Promise<boolean> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch (err) {
    console.warn('[save] put failed', key, err);
    return false;
  }
}

async function get<T>(key: string): Promise<T | undefined> {
  try {
    const db = await open();
    const value = await new Promise<T | undefined>((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return value;
  } catch (err) {
    console.warn('[save] get failed', key, err);
    return undefined;
  }
}

async function del(key: string): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    /* ignore */
  }
}

export interface SavedRun {
  savedAt: number;
  state: WorldState;
}

export const saveRun = (state: WorldState) =>
  put('run', { savedAt: Date.now(), state: structuredClone(state) } satisfies SavedRun);

export async function loadRun(): Promise<SavedRun | undefined> {
  const run = await get<SavedRun>('run');
  if (!run || run.state?.version !== SAVE_VERSION) return undefined;
  return run;
}

export const clearRun = () => del('run');

export interface Settings {
  fps: 30 | 60 | 120;
  /** draw at the screen's full pixel density (3x on a Galaxy S24) instead of capping at 2x */
  sharp?: boolean;
  debug: boolean; // show AI scores + debug log lines
  auto: boolean; // auto commander spends the money for you
  view: 'top2d' | 'iso25d' | 'drone3d'; // camera tilt preset
  dark: number; // night darkness 0–1
  weather: boolean; // rain, storms and lightning
  radioAuto?: boolean; // the commander answers the radio calls
  boonAuto?: boolean; // the commander picks the field upgrades
  skillAuto?: boolean; // the commander uses the doctrine's skill (unset: on)
}

export const DEFAULT_SETTINGS: Settings = { fps: 30, debug: false, auto: true, view: 'drone3d', dark: 0.88, weather: true };
export const saveSettings = (s: Settings) => put('settings', s);
export const loadSettings = async (): Promise<Settings> => ({ ...DEFAULT_SETTINGS, ...(await get<Settings>('settings')) });

/** Ask the browser not to evict our data (best effort). */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* ignore */
  }
}

/** Medals and unlocks: kept between runs, never cleared by 新一局. */
export const saveMeta = (m: Meta) => put('meta', m);
export const loadMeta = async (): Promise<Meta> => {
  const m = { ...EMPTY_META, ...(await get<Meta>('meta')) };
  m.upgrades = { ...(m.upgrades ?? {}) };
  m.perks = { ...(m.perks ?? {}) };
  if (m.ladder !== 3) {
    // the shop went from five small levels to three big ones: nothing bought gets weaker, and a level that
    // cost more than its new rung is paid back (old level 4 = 21 medals, new level 2 = 18)
    const conv = (o: Record<string, number | undefined>) => {
      for (const k of Object.keys(o)) {
        const old = Math.max(0, Math.min(5, Math.floor(o[k] ?? 0)));
        if (old === 4) m.medals += 3;
        o[k] = FROM_FIVE[old];
      }
    };
    conv(m.upgrades as Record<string, number | undefined>);
    conv(m.perks as Record<string, number | undefined>);
    m.ladder = 3;
    await put('meta', m); // (at once: converting twice would take levels away)
  }
  if (!m.gearLv) {
    // equipment tiers used to rise with the commander's level; they are bought now. Start from what each piece had.
    const lv = commanderLevel(m.earned);
    m.gearLv = {};
    for (const g of GEAR) if (oldTier(lv, g) > 0) m.gearLv[g.id] = oldTier(lv, g);
    await put('meta', m);
  }
  return m;
};

// ── real-city maps (downloaded once from OpenStreetMap, then played offline) ──
export interface StoredRealMap {
  key: string;
  savedAt: number;
  map: GameMap;
}
export interface RealMapEntry {
  key: string;
  name: string;
  savedAt: number;
}
export const saveRealMap = async (m: StoredRealMap) => {
  const ok = await put(`realmap:${m.key}`, m);
  const list = (await get<RealMapEntry[]>('realmaps')) ?? [];
  const next = [{ key: m.key, name: m.map.real?.name ?? m.key, savedAt: m.savedAt }, ...list.filter((e) => e.key !== m.key)].slice(0, 12);
  await put('realmaps', next);
  return ok;
};
export const loadRealMap = (key: string) => get<StoredRealMap>(`realmap:${key}`);
export const listRealMaps = async () => (await get<RealMapEntry[]>('realmaps')) ?? [];
export const deleteRealMap = async (key: string) => {
  await del(`realmap:${key}`);
  await put('realmaps', ((await get<RealMapEntry[]>('realmaps')) ?? []).filter((e) => e.key !== key));
};
