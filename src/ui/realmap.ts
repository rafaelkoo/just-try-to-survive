// Downloading a real city: Nominatim finds the place, Overpass gives its buildings and roads,
// osm.ts turns them into a game map, which is kept on the phone for offline play.
import { osmToGameMap, overpassQuery, OsmData } from '../sim/osm';
import { registerRealMap, GameMap } from '../sim/map';
import { saveRealMap, loadRealMap } from '../save/save';

export const REAL_W = 360; // metres east–west
export const REAL_H = 440; // metres north–south

export const PRESETS: { label: string; q: string }[] = [
  { label: '旺角', q: 'Mong Kok, Hong Kong' },
  { label: '中環', q: 'Central, Hong Kong' },
  { label: '銅鑼灣', q: 'Causeway Bay, Hong Kong' },
  { label: '尖沙咀', q: 'Tsim Sha Tsui, Hong Kong' },
  { label: '觀塘', q: 'Kwun Tong, Hong Kong' },
  { label: '沙田', q: 'Sha Tin, Hong Kong' },
];

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
];

async function withTimeout(url: string, init: RequestInit, ms: number) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** Find a place by name: its centre and a short display name. */
export async function findPlace(q: string): Promise<{ lat: number; lon: number; name: string } | null> {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=zh-HK,zh,en&q=${encodeURIComponent(q)}`;
  const r = await withTimeout(url, {}, 20000);
  if (!r.ok) throw new Error(`地名搜尋失敗（${r.status}）`);
  const j = (await r.json()) as { lat: string; lon: string; display_name: string }[];
  if (!j.length) return null;
  return { lat: +j[0].lat, lon: +j[0].lon, name: j[0].display_name.split(',')[0].trim() };
}

/** What a server said when it didn't send JSON (Overpass answers errors and "too busy" as an XML/HTML page). */
function serverSaid(text: string, status: number): string {
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const m = plain.match(/(Error[^.]*\.[^.]*\.?|runtime error[^.]*\.|rate_limited[^.]*\.?|Too Many Requests|timeout[^.]*\.?)/i);
  return `${status} ${(m ? m[0] : plain).slice(0, 110)}`;
}

async function fetchOsm(lat: number, lon: number, status: (s: string) => void): Promise<OsmData> {
  const body = 'data=' + encodeURIComponent(overpassQuery(lat, lon, REAL_W, REAL_H));
  const said: string[] = [];
  // two rounds: public servers are often busy for a few seconds
  for (let round = 0; round < 2; round++) {
    for (const [i, url] of OVERPASS.entries()) {
      status(`下載緊街道同大廈…（伺服器 ${i + 1}/${OVERPASS.length}${round ? '，再試' : ''}）`);
      const host = new URL(url).host;
      try {
        const r = await withTimeout(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 45000);
        const text = await r.text();
        if (r.ok && text.trimStart().startsWith('{')) {
          const j = JSON.parse(text) as OsmData & { remark?: string };
          if (j.elements?.length) return j;
          said.push(`${host}: ${j.remark ? j.remark.slice(0, 90) : '冇資料'}`);
        } else said.push(`${host}: ${serverSaid(text, r.status)}`);
      } catch (e) {
        said.push(`${host}: ${(e as Error).name === 'AbortError' ? '太耐冇回應' : (e as Error).message}`);
      }
    }
    if (round === 0) await new Promise((res) => setTimeout(res, 4000));
  }
  throw new Error(`全部伺服器都下載唔到：\n${said.slice(-OVERPASS.length).join('\n')}`);
}

/** A stored or freshly downloaded real map, registered for the game. Returns its key. */
export async function getRealMap(q: string, label: string, status: (s: string) => void): Promise<string> {
  status('搵緊地點…');
  const place = await findPlace(q);
  if (!place) throw new Error(`搵唔到「${q}」`);
  return getRealMapAt(place.lat, place.lon, label || place.name, status);
}

/** The same, for a known spot (campaign: the district next door). */
export async function getRealMapAt(lat: number, lon: number, label: string, status: (s: string) => void): Promise<string> {
  const key = `v2:${lat.toFixed(4)},${lon.toFixed(4)}`; // v2: real footprints + sea
  const cached = await loadRealMap(key);
  if (cached) {
    registerRealMap(key, cached.map);
    return key;
  }
  const data = await fetchOsm(lat, lon, status);
  status('轉換緊地圖…');
  const { map, info } = osmToGameMap(data, lat, lon, REAL_W, REAL_H, label);
  if (map.places.length < 12) throw new Error(`呢度得 ${map.places.length} 座大廈，太少，揀第二個方向`);
  const m: GameMap = { ...map, realKey: key, real: info };
  registerRealMap(key, m);
  await saveRealMap({ key, savedAt: Date.now(), map: m });
  return key;
}

/** What the neighbourhood at a spot is called (best effort; undefined when the lookup fails). */
export async function placeName(lat: number, lon: number): Promise<string | undefined> {
  try {
    const r = await withTimeout(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=16&accept-language=zh-HK,zh,en&lat=${lat}&lon=${lon}`, {}, 10000);
    if (!r.ok) return;
    const j = (await r.json()) as { name?: string; address?: Record<string, string> };
    const a = j.address ?? {};
    return a.neighbourhood || a.suburb || a.quarter || a.city_district || j.name || undefined;
  } catch {
    return;
  }
}

/** Load a stored map by key (for continuing a saved run). */
export async function restoreRealMap(key: string): Promise<boolean> {
  const m = await loadRealMap(key);
  if (!m) return false;
  registerRealMap(key, m.map);
  return true;
}
