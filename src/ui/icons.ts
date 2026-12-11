// Tactical SVG icons (Rafael's icon pack, tactical-icons.js) replacing the OS emoji in the app.
// DOM: a MutationObserver swaps emoji in text for inline SVG as the UI is drawn, so the many
// strings that carry emoji (labels, log lines, toasts) need no change.
// Canvas: iconImage() gives a cached image of an icon to draw next to canvas text.
interface Icon { key: string; emoji: string; label: string; cat: string; tone: string; count: number; svg: string }

const ICONS: Icon[] = [
    // --- 1. 兵種與人類單位 (Units & Roles) ---
    {
      key: 'soldier', emoji: '🪖', label: '步兵 / 守軍', cat: 'units', tone: 'c-light', count: 12,
      svg: '<path d="M5 14a7 7 0 0 1 14 0H5z"/><path d="M4 14h16"/><path d="M7 14v2.5c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V14"/><path d="M12 7v3"/>'
    },
    {
      key: 'sniper', emoji: '🎯', label: '狙擊手 / 狙擊點', cat: 'units', tone: 'c-cyan', count: 11,
      svg: '<polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" fill="currentColor" fill-opacity="0.12"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/>'
    },
    {
      key: 'medic', emoji: '⛑', label: '醫護兵 / 醫療站', cat: 'units', tone: 'c-coral', count: 6,
      svg: '<rect x="4" y="5" width="16" height="14" rx="2" fill="currentColor" fill-opacity="0.15"/><path d="M12 8.5v7M8.5 12h7" stroke-width="2.4"/><path d="M8 5V3h8v2"/>'
    },
    {
      key: 'engineer', emoji: '🔧', label: '工程兵 / 工場', cat: 'units', tone: 'c-amber', count: 5,
      svg: '<path d="M14.7 6.3a4.5 4.5 0 0 0-5.9 5.9L4 17l3 3 4.8-4.8a4.5 4.5 0 0 0 5.9-5.9l-2.6 2.6-2-2 2.6-2.6z"/>'
    },
    {
      key: 'civilians', emoji: '👥', label: '平民 / 人口', cat: 'units', tone: 'c-light', count: 3,
      svg: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19.5c0-3 2.4-5 5.5-5s5.5 2 5.5 5"/><circle cx="16.8" cy="9.2" r="2.2"/><path d="M15.5 19.5h5c0-2.3-1.4-3.8-3.6-4.1"/>'
    },
    {
      key: 'recruit', emoji: '🙋', label: '倖存者加入', cat: 'units', tone: 'c-cyan', count: 6,
      svg: '<circle cx="11" cy="7" r="2.6"/><path d="M6.5 19.5v-5.5c0-1.6 1.3-2.8 3-2.8h3c1.5 0 2.8-.9 3.6-2.4l1.4-2.8"/><path d="M14 13v6.5"/>'
    },
    {
      key: 'stray', emoji: '🧍', label: '未收留平民', cat: 'units', tone: 'c-muted', count: 1,
      svg: '<circle cx="12" cy="6.5" r="2.5"/><path d="M9 12.5h6v4l-1.2 4h-3.6L9 16.5v-4z"/>'
    },
    {
      key: 'walk', emoji: '🚶', label: '自行抵達據點', cat: 'units', tone: 'c-light', count: 1,
      svg: '<circle cx="12.5" cy="5.5" r="2.2"/><path d="M9.5 19.5l2-5.5 2.5 2v3.5M11.5 14l1-4.2-3 1.5M12.5 9.8l3 1.8"/>'
    },
    {
      key: 'retreat', emoji: '🏃', label: '戰術撤退', cat: 'units', tone: 'c-amber', count: 1,
      svg: '<circle cx="15" cy="5.5" r="2"/><path d="M6 17l4.5-3 2.5 2 3-5-3-1.5-3 2M14 19l-1-3"/>'
    },
    {
      key: 'nurse', emoji: '💉', label: '護士 / 醫療處理', cat: 'units', tone: 'c-coral', count: 1,
      svg: '<path d="M18 3l3 3m-4.5-1.5l-9 9L5 19l5.5-2.5 9-9M11.5 8.5l4 4"/>'
    },
    {
      key: 'squad', emoji: '🤝', label: '組成小隊', cat: 'units', tone: 'c-cyan', count: 4,
      svg: '<path d="M3 12l4-4 3 2 4-2 4 4"/><path d="M7 14l4 4 6-6"/><path d="M4 13l3 3"/>'
    },
    {
      key: 'share', emoji: '🤲', label: '分享物資', cat: 'units', tone: 'c-amber', count: 1,
      svg: '<path d="M4 14l3.5 3.5h9L20 14"/><rect x="8.5" y="6" width="7" height="6" rx="1"/>'
    },
    {
      key: 'strong', emoji: '💪', label: '自主求生提示', cat: 'units', tone: 'c-amber', count: 1,
      svg: '<path d="M7 18h10a3 3 0 0 0 2-5.2l-3.5-2.8 1-4.5-3-.5-2 5H8a3 3 0 0 0-3 3v2a3 3 0 0 0 2 3z"/>'
    },

    // --- 2. 喪屍與威脅 (Zombies & Threats) ---
    {
      key: 'zombie', emoji: '🧟', label: '喪屍 / 屍群', cat: 'threats', tone: 'c-green', count: 6,
      svg: '<circle cx="12" cy="10" r="6"/><circle cx="9.8" cy="9.5" r="1" fill="currentColor"/><circle cx="14.2" cy="9.5" r="1" fill="currentColor"/><path d="M9.5 16v3m2.5-3v3m2.5-3v3"/>'
    },
    {
      key: 'brute', emoji: '🦍', label: '巨型喪屍 (Brute)', cat: 'threats', tone: 'c-purple', count: 2,
      svg: '<path d="M6 19v-7l2-5h8l2 5v7"/><path d="M9 10h6M10 13.5h4"/><path d="M4 13l2-2m14 2l-2-2"/>'
    },
    {
      key: 'blast', emoji: '💥', label: '自爆 / 穿甲爆破', cat: 'threats', tone: 'c-orange', count: 5,
      svg: '<path d="M12 2l2.2 5.2L20 5l-2.6 5.4L22 13l-5.4 2.2L18 21l-5.2-2.6L9 22l-.6-5.6L3 15l4-4.2L4.5 5l5.4 2.2L12 2z"/>'
    },
    {
      key: 'horde', emoji: '🌙', label: '夜晚屍潮來襲', cat: 'threats', tone: 'c-purple', count: 2,
      svg: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>'
    },
    {
      key: 'alert', emoji: '🚨', label: '哨塔警報', cat: 'threats', tone: 'c-coral', count: 3,
      svg: '<path d="M7 18h10l-1-7a4 4 0 0 0-8 0l-1 7z"/><path d="M5 18h14M12 3v2M4.5 7.5l1.5 1.5M19.5 7.5L18 9"/>'
    },
    {
      key: 'warn', emoji: '⚠️', label: '緊急警告', cat: 'threats', tone: 'c-amber', count: 3,
      svg: '<path d="M12 3L2.5 19.5h19L12 3z"/><path d="M12 9.5v4.5m0 2.8h.01"/>'
    },
    {
      key: 'skull', emoji: '💀', label: '陣亡 / 感染', cat: 'threats', tone: 'c-coral', count: 3,
      svg: '<path d="M6 11a6 6 0 1 1 12 0c0 2.2-1.1 3.7-2.2 4.6V18H8.2v-2.4C7.1 14.7 6 13.2 6 11z"/><circle cx="9.8" cy="11" r="1" fill="currentColor"/><circle cx="14.2" cy="11" r="1" fill="currentColor"/>'
    },
    {
      key: 'gameover', emoji: '☠️', label: '全軍覆沒', cat: 'threats', tone: 'c-coral', count: 3,
      svg: '<circle cx="12" cy="9.5" r="5"/><path d="M5 19l14-4M19 19L5 15"/><circle cx="10.2" cy="9.2" r=".9" fill="currentColor"/><circle cx="13.8" cy="9.2" r=".9" fill="currentColor"/>'
    },

    // --- 3. 據點建築與防禦設施 (Base & Defense) ---
    {
      key: 'base', emoji: '🏠', label: '據點總部', cat: 'base', tone: 'c-cyan', count: 11,
      svg: '<path d="M12 2.5l8 4.2V13c0 4.4-3.2 7.5-8 8.5-4.8-1-8-4.1-8-8.5V6.7l8-4.2z" fill="currentColor" fill-opacity="0.15"/><path d="M8.5 14v-3.5L12 8l3.5 2.5V14M12 14v3"/>'
    },
    {
      key: 'district', emoji: '🏘', label: '擴展隔籬街區', cat: 'base', tone: 'c-cyan', count: 7,
      svg: '<rect x="3" y="9" width="8" height="11"/><rect x="13" y="5" width="8" height="15"/><path d="M6 13h2m-2 3h2m8-7h2m-2 4h2m-2 4h2"/>'
    },
    {
      key: 'building', emoji: '🏢', label: '搜刮 / 清剿大廈', cat: 'base', tone: 'c-light', count: 4,
      svg: '<rect x="5" y="3" width="14" height="18"/><path d="M9 7h2m2 0h2M9 11h2m2 0h2M9 15h2m2 0h2M10 21v-3h4v3"/>'
    },
    {
      key: 'barricade', emoji: '🧱', label: '路障 / 加固防線', cat: 'base', tone: 'c-amber', count: 7,
      svg: '<rect x="3" y="6" width="18" height="12" rx="1"/><path d="M3 10h18M3 14h18M9 6v4m6 0v4M9 14v4m6-12v4"/>'
    },
    {
      key: 'steelwall', emoji: '🔩', label: '鋼板防禦路障', cat: 'base', tone: 'c-cyan', count: 1,
      svg: '<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M7 9l10 6M17 9L7 15"/><circle cx="6.5" cy="8" r=".8" fill="currentColor"/><circle cx="17.5" cy="16" r=".8" fill="currentColor"/>'
    },
    {
      key: 'watchtower', emoji: '🗼', label: '軍事哨塔', cat: 'base', tone: 'c-cyan', count: 8,
      svg: '<polygon points="7,6 17,6 15.5,10 8.5,10" fill="currentColor" fill-opacity="0.2"/><path d="M9 10L6 20m9-10l3 10M7.5 15h9M12 3v3m-3 0h6"/>'
    },
    {
      key: 'turret', emoji: '🔫', label: '自動炮台 / 彈藥', cat: 'base', tone: 'c-amber', count: 12,
      svg: '<rect x="5" y="10" width="9" height="5" rx="1" fill="currentColor" fill-opacity="0.2"/><path d="M14 11.5h7M14 13.5h5M7 15l-2 5m7-5l2 5M9 7v3"/>'
    },
    {
      key: 'tent', emoji: '⛺', label: '野戰醫療帳篷', cat: 'base', tone: 'c-coral', count: 8,
      svg: '<path d="M3 19L12 5l9 14H3z"/><path d="M12 11v4m-2-2h4"/>'
    },
    {
      key: 'armory', emoji: '🛡', label: '軍械庫 / 防守', cat: 'base', tone: 'c-cyan', count: 8,
      svg: '<path d="M12 3l7 3.5v5.5c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6.5L12 3z"/><path d="M12 7.5v8"/>'
    },
    {
      key: 'vest', emoji: '🦺', label: '防彈衣裝備', cat: 'base', tone: 'c-amber', count: 1,
      svg: '<path d="M7 4h3l2 3 2-3h3l2 5-2 2v9H7v-9L5 9l2-5z"/><path d="M7 13h10"/>'
    },
    {
      key: 'mag', emoji: '🔋', label: '擴大彈匣', cat: 'base', tone: 'c-amber', count: 1,
      svg: '<path d="M8 4h8v10l-2 6H8V4z"/><path d="M10.5 8h3m-3 3.5h3"/>'
    },
    {
      key: 'autofeed', emoji: '🔗', label: '炮台自動供彈鏈', cat: 'base', tone: 'c-cyan', count: 1,
      svg: '<path d="M9.5 14.5l5-5"/><path d="M7.5 11.5l-2 2a3.5 3.5 0 0 0 5 5l2-2"/><path d="M16.5 12.5l2-2a3.5 3.5 0 0 0-5-5l-2 2"/>'
    },
    {
      key: 'garden', emoji: '🌱', label: '據點菜園', cat: 'base', tone: 'c-green', count: 4,
      svg: '<path d="M12 20v-8"/><path d="M12 12c0-4.2 3-6.5 7-6.5 0 4-2.3 6.5-7 6.5z"/><path d="M12 14c0-3.5-2.5-5.5-6-5.5 0 3.5 2 5.5 6 5.5z"/>'
    },
    {
      key: 'farm', emoji: '🌾', label: '農夫 / 糧食生產', cat: 'base', tone: 'c-green', count: 2,
      svg: '<path d="M12 21V5m0 4l4-3m-4 7l4-3m-4 7l4-3M12 9L8 6m4 7l-4-3m4 7l-4-3"/>'
    },
    {
      key: 'bed', emoji: '🛏', label: '據點床位上限', cat: 'base', tone: 'c-light', count: 1,
      svg: '<path d="M3 18v-8m18 8v-5a2 2 0 0 0-2-2H9v7M3 15h18"/><circle cx="6.2" cy="11.5" r="1.5"/>'
    },
    {
      key: 'radio', emoji: '📻', label: '收音機 / 訊號收人', cat: 'base', tone: 'c-cyan', count: 5,
      svg: '<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M7 9l8-5"/><circle cx="9.5" cy="14.5" r="2.2"/><path d="M14.5 13h2.5m-2.5 3h2.5"/>'
    },
    {
      key: 'build', emoji: '🔨', label: '落單 / 起建築', cat: 'base', tone: 'c-amber', count: 9,
      svg: '<path d="M14 5l5 5-2 2-5-5 2-2z"/><path d="M13 11L5 19"/>'
    },
    {
      key: 'crane', emoji: '🏗', label: '工程施工中', cat: 'base', tone: 'c-amber', count: 3,
      svg: '<path d="M6 20V5h14M6 9l5-4M17 5v7"/><rect x="14.5" y="12" width="5" height="4"/>'
    },
    {
      key: 'blueprint', emoji: '📋', label: '工程排程 / 儲料', cat: 'base', tone: 'c-cyan', count: 4,
      svg: '<rect x="5" y="4" width="14" height="17" rx="1.5"/><path d="M9 3h6v3H9V3zM8.5 11h7m-7 4h5"/>'
    },
    {
      key: 'plan', emoji: '📐', label: '設施藍圖', cat: 'base', tone: 'c-cyan', count: 1,
      svg: '<path d="M4 20L20 4v16H4z"/><path d="M11 20v-2m4 2v-2"/>'
    },

    // --- 4. 物資、空投與指揮指令 (Supplies & Aerial Command) ---
    {
      key: 'food', emoji: '🥫', label: '軍用口糧 / 食物箱', cat: 'supply', tone: 'c-amber', count: 2,
      svg: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M5 10h14M12 5v14"/>'
    },
    {
      key: 'crate', emoji: '📦', label: '空投物資箱', cat: 'supply', tone: 'c-amber', count: 3,
      svg: '<path d="M5 9a7 7 0 0 1 14 0" fill="currentColor" fill-opacity="0.14"/><path d="M6 9l6 5 6-5"/><rect x="8.5" y="14" width="7" height="6" rx="1" fill="currentColor" fill-opacity="0.2"/>'
    },
    {
      key: 'pack', emoji: '🎒', label: '搜刮物資 / 送彈藥', cat: 'supply', tone: 'c-amber', count: 3,
      svg: '<rect x="6" y="7" width="12" height="13" rx="3"/><path d="M9 7V5a3 3 0 0 1 6 0v2M6 13h12"/>'
    },
    {
      key: 'wood', emoji: '🪵', label: '建材 / 木料', cat: 'supply', tone: 'c-amber', count: 2,
      svg: '<ellipse cx="7" cy="12" rx="3" ry="5"/><path d="M7 7h10c1.7 0 3 2.2 3 5s-1.3 5-3 5H7"/>'
    },
    {
      key: 'money', emoji: '💰', label: '軍費 / 開局資金', cat: 'supply', tone: 'c-amber', count: 3,
      svg: '<circle cx="12" cy="12" r="8"/><path d="M12 7v10m2.5-7.5c0-1-1.1-1.8-2.5-1.8s-2.5.8-2.5 1.8 1 1.6 2.5 2 2.5 1 2.5 2-1.1 1.8-2.5 1.8-2.5-.8-2.5-1.8"/>'
    },
    {
      key: 'parachute', emoji: '🪂', label: '空降落地', cat: 'supply', tone: 'c-cyan', count: 3,
      svg: '<path d="M4 11a8 8 0 0 1 16 0c-2.5-1.5-5-1.5-8-1.5S6.5 9.5 4 11z"/><path d="M6.5 11L12 18l5.5-7M12 18v3"/>'
    },
    {
      key: 'plane', emoji: '✈️', label: '戰術運輸直升機空投', cat: 'supply', tone: 'c-cyan', count: 2,
      svg: '<path d="M3 6h18M12 6v4"/><path d="M7 10h7l3 3v3H6l-1-3 2-3z" fill="currentColor" fill-opacity="0.18"/><path d="M17 13h5v-2.5M7 16l-1.5 3M15 16l1.5 3M4 19h14"/>'
    },
    {
      key: 'rally', emoji: '🚩', label: '戰術集合點', cat: 'supply', tone: 'c-coral', count: 2,
      svg: '<circle cx="12" cy="17" r="4" fill="currentColor" fill-opacity="0.16"/><path d="M12 17V4m0 0l7 3-7 3M5 20h14"/>'
    },
    {
      key: 'track', emoji: '📍', label: '鏡頭追蹤士兵', cat: 'supply', tone: 'c-cyan', count: 2,
      svg: '<path d="M12 21s6-5.5 6-11a6 6 0 1 0-12 0c0 5.5 6 11 6 11z"/><circle cx="12" cy="10" r="2.2"/>'
    },
    {
      key: 'pin', emoji: '📌', label: '指派固定工作', cat: 'supply', tone: 'c-amber', count: 2,
      svg: '<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5zM12 14v7"/>'
    },
    {
      key: 'sos', emoji: '🆘', label: '優先救人 / 營救', cat: 'supply', tone: 'c-coral', count: 3,
      svg: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8m-4-4h8"/>'
    },
    {
      key: 'balance', emoji: '⚖️', label: '平衡優先模式', cat: 'supply', tone: 'c-cyan', count: 2,
      svg: '<path d="M12 4v16M5 8h14M7 19h10"/><path d="M5 8l-2 5h4L5 8zm14 0l-2 5h4l-2-5z"/>'
    },
    {
      key: 'broadcast', emoji: '📣', label: '防守通報', cat: 'supply', tone: 'c-amber', count: 3,
      svg: '<path d="M4 11v4h3l7 4V7l-7 4H4z"/><path d="M17.5 9.5a4 4 0 0 1 0 7"/>'
    },
    {
      key: 'callhelp', emoji: '📢', label: '小隊求救訊號', cat: 'supply', tone: 'c-coral', count: 1,
      svg: '<path d="M4 11v4h3l7 4V7l-7 4H4z"/><path d="M18 8a6 6 0 0 1 0 10"/>'
    },
    {
      key: 'ai', emoji: '🤖', label: '自動指揮官 AI', cat: 'supply', tone: 'c-cyan', count: 5,
      svg: '<rect x="5" y="7" width="14" height="12" rx="2.5"/><path d="M12 3v4"/><circle cx="9.5" cy="13" r="1.2" fill="currentColor"/><circle cx="14.5" cy="13" r="1.2" fill="currentColor"/><path d="M9 16.5h6"/>'
    },

    // --- 5. 勳章、地圖與系統介面 (Meta, Maps & UI Chrome) ---
    {
      key: 'medal', emoji: '🎖', label: '戰役勳章', cat: 'meta', tone: 'c-amber', count: 12,
      svg: '<path d="M8 3h8l-1.5 6h-5L8 3z"/><circle cx="12" cy="15" r="5"/><path d="M12 12.2l.9 1.9 2.1.3-1.5 1.4.4 2-1.9-1-1.9 1 .4-2-1.5-1.4 2.1-.3.9-1.9z"/>'
    },
    {
      key: 'star', emoji: '⭐', label: '新任隊長', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3z"/>'
    },
    {
      key: 'unlock', emoji: '🔓', label: '解鎖項目', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.6"/>'
    },
    {
      key: 'done', emoji: '✅', label: '已解鎖 / 滿級 / 完成', cat: 'meta', tone: 'c-green', count: 8,
      svg: '<circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.2l2.6 2.6 5-5.2"/>'
    },
    {
      key: 'unchecked', emoji: '⬜', label: '待建工程項目', cat: 'meta', tone: 'c-muted', count: 1,
      svg: '<rect x="4.5" y="4.5" width="15" height="15" rx="2.5"/>'
    },
    {
      key: 'upgrade', emoji: '⬆', label: '升級強化', cat: 'meta', tone: 'c-cyan', count: 2,
      svg: '<path d="M12 19V5m-6 6l6-6 6 6"/>'
    },
    {
      key: 'export', emoji: '⬇', label: '匯出戰報記錄', cat: 'meta', tone: 'c-cyan', count: 2,
      svg: '<path d="M12 4v11m-5-4l5 5 5-5M5 20h14"/>'
    },
    {
      key: 'pause_fac', emoji: '⏸', label: '設施停用中', cat: 'meta', tone: 'c-muted', count: 1,
      svg: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>'
    },
    {
      key: 'log', emoji: '📜', label: '戰場事件記錄', cat: 'meta', tone: 'c-light', count: 3,
      svg: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4.5"/>'
    },
    {
      key: 'help', emoji: '❔', label: '玩法說明', cat: 'meta', tone: 'c-cyan', count: 3,
      svg: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.3a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2-2.5 3.6m0 2.7h.01"/>'
    },
    {
      key: 'map', emoji: '🗺', label: '戰區地圖', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6z"/><path d="M9 4v14m6-12v14"/>'
    },
    {
      key: 'city', emoji: '🏙', label: '市中心地圖', cat: 'meta', tone: 'c-light', count: 1,
      svg: '<path d="M3 20V10h5v10M8 20V5h6v15M14 20v-8h7v8M2 20h20"/>'
    },
    {
      key: 'bridge', emoji: '🌉', label: '河畔城地圖', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<path d="M2 15h20M5 15V7m14 8V7"/><path d="M5 8c2.2 3.5 4.5 5 7 5s4.8-1.5 7-5"/><path d="M3 19c2-1 4-1 6 0s4 1 6 0 4-1 6 0"/>'
    },
    {
      key: 'suburb', emoji: '🏡', label: '郊區地圖', cat: 'meta', tone: 'c-green', count: 1,
      svg: '<path d="M3 12l7-6 7 6v8H3v-8z"/><path d="M18 20v-5m0 0a3 3 0 1 0-1-5.8"/>'
    },
    {
      key: 'hourglass', emoji: '⏳', label: '最長生存時間', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<path d="M6 4h12M6 20h12M7.5 4v3.5L12 12l4.5-4.5V4M7.5 20v-3.5L12 12l4.5 4.5V20"/>'
    },
    {
      key: 'candle', emoji: '🕯', label: '最後倒下紀念', cat: 'meta', tone: 'c-coral', count: 1,
      svg: '<rect x="9" y="11" width="6" height="9" rx="1"/><path d="M12 4c1.6 2 2 3.4 2 4.5a2 2 0 1 1-4 0C10 7.4 10.4 6 12 4z"/>'
    },
    {
      key: 'tap', emoji: '👆', label: '觸控操作教學', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<path d="M11 12V5.5a1.5 1.5 0 0 1 3 0V11l4 1.5a2 2 0 0 1 1.2 2.3l-.8 4.2a2 2 0 0 1-2 1.6H10a2 2 0 0 1-1.7-1L5.2 14a1.5 1.5 0 0 1 2.4-1.8L11 15"/>'
    },
    // --- added 2026-12: emoji the app had gained since the first pack (Rafael's tactical icon set, v2);
    //     the last eight are drawn here in the same two-layer style ---
    {
      key: 'lab', emoji: '🔬', label: '科研實驗室', cat: 'research', tone: 'c-cyan', count: 1,
      svg: '<path d="M9 4h6v5l4 8a2 2 0 0 1-1.8 3H6.8A2 2 0 0 1 5 17l4-8V4z" fill="currentColor" fill-opacity="0.15"/><path d="M8 4h8M7.5 15h9"/>'
    },
    {
      key: 'vial', emoji: '🧪', label: '疫苗樣本', cat: 'research', tone: 'c-green', count: 1,
      svg: '<path d="M10 3h4v12a2 2 0 0 1-4 0V3z" fill="currentColor" fill-opacity="0.18"/><path d="M8.5 3h7M10 11h4"/>'
    },
    {
      key: 'dna', emoji: '🧬', label: '基因 / 疫苗進度', cat: 'research', tone: 'c-cyan', count: 1,
      svg: '<path d="M7 4c0 5 10 5 10 10s-10 5-10 10M17 4c0 5-10 5-10 10s10 5 10 10"/><path d="M8.5 7h7M8.5 17h7"/>'
    },
    {
      key: 'telescope', emoji: '🔭', label: '遠距偵察', cat: 'research', tone: 'c-cyan', count: 1,
      svg: '<path d="M4 13l12-6 3 5-12 6-3-5z" fill="currentColor" fill-opacity="0.15"/><path d="M11 14l-3 7m5-7l3 7"/>'
    },
    {
      key: 'vehicle', emoji: '🚙', label: '遠征載具', cat: 'supply', tone: 'c-cyan', count: 1,
      svg: '<path d="M4 13l2-5h11l3 5v4H4v-4z" fill="currentColor" fill-opacity="0.16"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/>'
    },
    {
      key: 'truck', emoji: '🚚', label: '補給車隊', cat: 'supply', tone: 'c-amber', count: 1,
      svg: '<rect x="3" y="7" width="11" height="9" fill="currentColor" fill-opacity="0.15"/><path d="M14 10h4l3 3v3h-7v-6z"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17.5" cy="17.5" r="1.8"/>'
    },
    {
      key: 'bread', emoji: '🍞', label: '糧食口糧', cat: 'supply', tone: 'c-amber', count: 1,
      svg: '<rect x="4" y="8" width="16" height="10" rx="3" fill="currentColor" fill-opacity="0.16"/><path d="M8 8c0-2 2-3 4-3s4 1 4 3M8 13h8"/>'
    },
    {
      key: 'stew', emoji: '🍲', label: '熱食補給', cat: 'supply', tone: 'c-amber', count: 1,
      svg: '<path d="M5 11h14v4a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5v-4z" fill="currentColor" fill-opacity="0.15"/><path d="M3 11h18M9 6v2m3-3v3m3-2v2"/>'
    },
    {
      key: 'pill', emoji: '💊', label: '醫療藥品', cat: 'supply', tone: 'c-coral', count: 1,
      svg: '<rect x="5" y="9" width="14" height="6" rx="3" transform="rotate(-35 12 12)" fill="currentColor" fill-opacity="0.15"/><path d="M10 10l4 4"/>'
    },
    {
      key: 'stethoscope', emoji: '🩺', label: '醫療檢查', cat: 'units', tone: 'c-coral', count: 1,
      svg: '<path d="M6 4v5a4 4 0 0 0 8 0V4M10 13v3a4 4 0 0 0 8 0v-3"/><circle cx="18" cy="11" r="2"/>'
    },
    {
      key: 'hospital', emoji: '🏥', label: '醫院建築', cat: 'base', tone: 'c-coral', count: 1,
      svg: '<rect x="4" y="4" width="16" height="16" rx="1.5" fill="currentColor" fill-opacity="0.14"/><path d="M12 8v6M9 11h6M9 20v-4h6v4"/>'
    },
    {
      key: 'ambulance', emoji: '🚑', label: '救護支援', cat: 'supply', tone: 'c-coral', count: 1,
      svg: '<path d="M3 8h11v8H3z" fill="currentColor" fill-opacity="0.14"/><path d="M14 10h4l3 3v3h-7M8.5 10v4m-2-2h4"/><circle cx="7" cy="17.5" r="1.6"/><circle cx="17.5" cy="17.5" r="1.6"/>'
    },
    {
      key: 'combat', emoji: '⚔', label: '戰鬥強化', cat: 'units', tone: 'c-amber', count: 1,
      svg: '<path d="M5 19L19 5M15 5h4v4M19 19L5 5M9 5H5v4"/>'
    },
    {
      key: 'knife', emoji: '🔪', label: '近戰突擊', cat: 'units', tone: 'c-coral', count: 1,
      svg: '<path d="M5 19l4-4 9-9-3-3-9 9 3 3-4 4z" fill="currentColor" fill-opacity="0.15"/>'
    },
    {
      key: 'fire', emoji: '🔥', label: '火力 / 燃燒', cat: 'threats', tone: 'c-orange', count: 1,
      svg: '<path d="M12 3c3 3.5 5 6 5 9.5a5 5 0 1 1-10 0c0-2.5 1.5-4.5 3-6.5.5 2 1.5 2.5 2 2.5 0-2 0-4 0-5.5z" fill="currentColor" fill-opacity="0.18"/>'
    },
    {
      key: 'bomb', emoji: '💣', label: '爆破裝置', cat: 'threats', tone: 'c-orange', count: 1,
      svg: '<circle cx="11" cy="14" r="6" fill="currentColor" fill-opacity="0.16"/><path d="M15 10l3-3m1-2l1-1m-3 0l1 1"/>'
    },
    {
      key: 'flashlight', emoji: '🔦', label: '探照燈 / 夜視', cat: 'supply', tone: 'c-amber', count: 1,
      svg: '<path d="M4 10h8l4-3v10l-4-3H4v-4z" fill="currentColor" fill-opacity="0.16"/><path d="M18 9l3-1.5M18 12h3.5M18 15l3 1.5"/>'
    },
    {
      key: 'bolt', emoji: '⚡', label: '電力 / 加速', cat: 'supply', tone: 'c-amber', count: 1,
      svg: '<polygon points="13,2 5,13 11,13 10,22 19,10 13,10" fill="currentColor" fill-opacity="0.2"/>'
    },
    {
      key: 'tree', emoji: '🌳', label: '公園 / 樹林', cat: 'base', tone: 'c-green', count: 1,
      svg: '<circle cx="12" cy="9" r="5" fill="currentColor" fill-opacity="0.16"/><path d="M12 14v7m-3 0h6"/>'
    },
    {
      key: 'ruin', emoji: '🏚', label: '廢墟建築', cat: 'base', tone: 'c-muted', count: 1,
      svg: '<path d="M4 11l8-6 8 6v9H4v-9z" fill="currentColor" fill-opacity="0.12"/><path d="M9 14l2-2 2 3 2-1"/>'
    },
    {
      key: 'camp', emoji: '🏕', label: '野外營地', cat: 'base', tone: 'c-green', count: 1,
      svg: '<path d="M3 19L12 5l9 14H3z" fill="currentColor" fill-opacity="0.14"/><path d="M12 19v-5"/>'
    },
    {
      key: 'fortress', emoji: '🏯', label: '堅固要塞', cat: 'base', tone: 'c-amber', count: 1,
      svg: '<path d="M5 20V9h14v11M4 9l8-5 8 5M9 20v-4h6v4" fill="currentColor" fill-opacity="0.14"/>'
    },
    {
      key: 'citydusk', emoji: '🌆', label: '城區街景', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<path d="M3 20V11h5v9M8 20V6h6v14M14 20v-8h7v8" fill="currentColor" fill-opacity="0.14"/>'
    },
    {
      key: 'desert', emoji: '🏜', label: '沙漠迷彩', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<path d="M3 18c4-4 7-4 10 0s5 2 8-1v3H3v-2z" fill="currentColor" fill-opacity="0.16"/><circle cx="17" cy="7" r="2.5"/>'
    },
    {
      key: 'fog', emoji: '🌫', label: '濃霧天氣', cat: 'threats', tone: 'c-muted', count: 1,
      svg: '<path d="M4 9h14M6 13h14M3 17h13"/>'
    },
    {
      key: 'wave', emoji: '🌊', label: '海域 / 河道', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<path d="M3 10c2.5-2 5-2 7.5 0s5 2 7.5 0 2.5-1 3-1M3 15c2.5-2 5-2 7.5 0s5 2 7.5 0 2.5-1 3-1"/>'
    },
    {
      key: 'moon', emoji: '🌘', label: '深夜時段', cat: 'threats', tone: 'c-purple', count: 1,
      svg: '<path d="M15 4a8 8 0 1 0 5 14 6.5 6.5 0 0 1-5-14z" fill="currentColor" fill-opacity="0.16"/>'
    },
    {
      key: 'door', emoji: '🚪', label: '撤離 / 出入口', cat: 'base', tone: 'c-light', count: 1,
      svg: '<rect x="6" y="4" width="12" height="16" fill="currentColor" fill-opacity="0.12"/><circle cx="15" cy="12" r="1" fill="currentColor"/>'
    },
    {
      key: 'shop', emoji: '🛒', label: '物資補給站', cat: 'supply', tone: 'c-amber', count: 1,
      svg: '<path d="M4 6h3l2 9h9l2-6H8" fill="currentColor" fill-opacity="0.12"/><circle cx="10" cy="18.5" r="1.5"/><circle cx="17" cy="18.5" r="1.5"/>'
    },
    {
      key: 'gift', emoji: '🎁', label: '補給獎勵', cat: 'supply', tone: 'c-amber', count: 1,
      svg: '<rect x="4" y="9" width="16" height="11" rx="1" fill="currentColor" fill-opacity="0.15"/><path d="M12 9v11M4 13h16M8 9c0-2 1.5-3 4-3s4 1 4 3"/>'
    },
    {
      key: 'palette', emoji: '🎨', label: '軍服塗裝', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity="0.14"/><circle cx="9" cy="10" r="1.2" fill="currentColor"/><circle cx="14" cy="9.5" r="1.2" fill="currentColor"/><circle cx="15" cy="14" r="1.2" fill="currentColor"/>'
    },
    {
      key: 'trophy', emoji: '🏅', label: 'MVP / 榮譽', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<circle cx="12" cy="9" r="5" fill="currentColor" fill-opacity="0.18"/><path d="M9 13.5L7 20l5-2 5 2-2-6.5"/>'
    },
    {
      key: 'party', emoji: '🎉', label: '戰役勝利', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<polygon points="5,19 10,6 18,14" fill="currentColor" fill-opacity="0.18"/><path d="M15 5v3m4 1h-3m2-5l-2 2"/>'
    },
    {
      key: 'grad', emoji: '🎓', label: '訓練 / 專家', cat: 'units', tone: 'c-cyan', count: 1,
      svg: '<polygon points="12,5 21,10 12,15 3,10" fill="currentColor" fill-opacity="0.16"/><path d="M7 12v4c0 1.5 2.2 3 5 3s5-1.5 5-3v-4"/>'
    },
    {
      key: 'train', emoji: '🚆', label: '港鐵路線', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<rect x="6" y="4" width="12" height="13" rx="2" fill="currentColor" fill-opacity="0.14"/><path d="M6 12h12M9 17l-2 3m8-3l2 3"/>'
    },
    {
      key: 'infinite', emoji: '♾', label: '無盡模式', cat: 'meta', tone: 'c-purple', count: 1,
      svg: '<path d="M8.5 16c-2.5 0-4.5-1.8-4.5-4s2-4 4.5-4c3 0 4 8 7 8 2.5 0 4.5-1.8 4.5-4s-2-4-4.5-4c-3 0-4 8-7 8z"/>'
    },
    {
      key: 'dice', emoji: '🎲', label: '隨機地圖', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<rect x="4" y="4" width="16" height="16" rx="2.5" fill="currentColor" fill-opacity="0.14"/><circle cx="9" cy="9" r="1" fill="currentColor"/><circle cx="15" cy="9" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="9" cy="15" r="1" fill="currentColor"/><circle cx="15" cy="15" r="1" fill="currentColor"/>'
    },
    {
      key: 'search1', emoji: '🔎', label: '搜尋 / 偵察', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<circle cx="10.5" cy="10.5" r="5.5" fill="currentColor" fill-opacity="0.12"/><path d="M14.5 14.5L20 20"/>'
    },
    {
      key: 'search2', emoji: '🔍', label: '放大檢視', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<circle cx="10.5" cy="10.5" r="5.5" fill="currentColor" fill-opacity="0.12"/><path d="M14.5 14.5L20 20"/>'
    },
    {
      key: 'trash', emoji: '🗑', label: '刪除 / 清除', cat: 'meta', tone: 'c-coral', count: 1,
      svg: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" fill="currentColor" fill-opacity="0.12"/>'
    },
    {
      key: 'closex', emoji: '✖', label: '關閉 / 取消', cat: 'meta', tone: 'c-muted', count: 1,
      svg: '<path d="M6 6l12 12M18 6L6 18"/>'
    },
    {
      key: 'arrowr', emoji: '➡', label: '前往 / 下一步', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<path d="M5 12h14m-5-5l5 5-5 5"/>'
    },
    {
      key: 'refresh', emoji: '🔄', label: '重新整理 / 重置', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<path d="M19 8a7 7 0 0 0-12-2M5 16a7 7 0 0 0 12 2"/><path d="M19 4v4h-4M5 20v-4h4"/>'
    },
    {
      key: 'dotgreen', emoji: '🟢', label: '狀態正常', cat: 'meta', tone: 'c-green', count: 1,
      svg: '<circle cx="12" cy="12" r="5" fill="currentColor" fill-opacity="0.85"/>'
    },
    {
      key: 'ban', emoji: '🚫', label: '禁止 / 停用', cat: 'meta', tone: 'c-coral', count: 1,
      svg: '<circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity="0.12"/><path d="M7 7l10 10"/>'
    },
    {
      key: 'anxious', emoji: '😰', label: '士氣動搖', cat: 'threats', tone: 'c-amber', count: 1,
      svg: '<polygon points="12,3 21,19 3,19" fill="currentColor" fill-opacity="0.14"/><path d="M12 9v4.5"/><circle cx="12" cy="16.2" r="1" fill="currentColor"/>'
    },
    {
      key: 'mechleg', emoji: '🦾', label: '機械裝甲', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<circle cx="7" cy="7" r="2.6" fill="currentColor" fill-opacity="0.16"/><path d="M9 8.6l4.6 3.8"/><circle cx="15.5" cy="14" r="2"/><path d="M15.5 16v2.5M12.8 21.5v-3h5.4v3"/>'
    },
    {
      key: 'exo', emoji: '🦿', label: '外骨骼', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<circle cx="9" cy="5" r="2.2" fill="currentColor" fill-opacity="0.16"/><path d="M10 7l3.2 4"/><circle cx="14" cy="12.6" r="1.8"/><path d="M13.4 14.4L12 19.5h6.5M12 19.5H9.5"/>'
    },
    {
      key: 'recycle', emoji: '♻', label: '物資回收', cat: 'meta', tone: 'c-green', count: 1,
      svg: '<path d="M8.5 5H15l3 5.2m0 0l.9-3.1m-.9 3.1l-3.2-.6"/><path d="M19.3 14.5l-2.8 5h-6m0 0l2.5-2m-2.5 2l2.5 2"/><path d="M7.5 19.5l-3-5.2 3-5.2m0 0l-3.2.6m3.2-.6l.9 3.1"/>'
    },
    {
      key: 'meal', emoji: '🍽', label: '每日耗糧', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<circle cx="12" cy="12" r="4.6" fill="currentColor" fill-opacity="0.16"/><path d="M4 4.5v15M2.5 4.5V8c0 1 .7 2 1.5 2s1.5-1 1.5-2V4.5"/><path d="M20 4.5v15M20 4.5c-1.6 1.2-2.2 3.4-2.2 6.5H20"/>'
    },
    {
      key: 'fist', emoji: '✊', label: '士氣 / 死守', cat: 'meta', tone: 'c-amber', count: 1,
      svg: '<path d="M7 11.5V8a1.5 1.5 0 0 1 3 0v3M10 7.2a1.5 1.5 0 0 1 3 0V11M13 7.8a1.5 1.5 0 0 1 3 0V11M16 9.5a1.5 1.5 0 0 1 3 0V14c0 3.6-2.5 6.5-6 6.5S7 18 7 14.5v-3h5.5c1.3 0 2.2.9 2.2 2.2" fill="currentColor" fill-opacity="0.16"/>'
    },
    {
      key: 'station', emoji: '🚉', label: '港鐵站', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<path d="M3 9l9-5.5L21 9"/><rect x="7" y="10" width="10" height="8" rx="2" fill="currentColor" fill-opacity="0.16"/><path d="M7 14h10M9.5 20.5l1-2.5M14.5 20.5l-1-2.5"/>'
    },
    {
      key: 'wilt', emoji: '🥀', label: '陣亡悼念', cat: 'meta', tone: 'c-coral', count: 1,
      svg: '<path d="M9 21c0-6 1.2-10 5-12"/><circle cx="16.2" cy="7.8" r="2.6" fill="currentColor" fill-opacity="0.16"/><path d="M9.3 15.5l-3-1.6M16.2 10.4v2.4"/>'
    },
    {
      key: 'dish', emoji: '📡', label: '偵察報告', cat: 'meta', tone: 'c-cyan', count: 1,
      svg: '<path d="M5 11a8 8 0 0 0 8 8L5 11z" fill="currentColor" fill-opacity="0.16"/><path d="M9 15l4-4M14.5 4.5a5 5 0 0 1 5 5M14.5 8a1.5 1.5 0 0 1 1.5 1.5M7 21.5h8"/>'
    },
    {
      key: 'heli', emoji: '🚁', label: '武裝直升機', cat: 'base', tone: 'c-cyan', count: 1,
      svg: '<path d="M3 6h18M12 6v4"/><path d="M7 10h7l3 3v3H6l-1-3 2-3z" fill="currentColor" fill-opacity="0.18"/><path d="M17 13h5v-2.5M7 16l-1.5 3M15 16l1.5 3M4 19h14"/>'
    },
    {
      key: 'battery', emoji: '🛰', label: '重型迫擊炮陣地', cat: 'base', tone: 'c-amber', count: 1,
      svg: '<path d="M5 19h14M8 19l2-6h4l2 6" fill="currentColor" fill-opacity="0.16"/><path d="M10.5 13l5-8 2.5 1.5-5 8"/><path d="M18 3.5l1.5 1M4 8l2 1M5 4.5l1.5 1.5"/>'
    },
  ];

const TONE: Record<string, string> = {
  'c-light': '#e6edf5', 'c-muted': '#94a3b8', 'c-cyan': '#38d6f5', 'c-amber': '#f0b443',
  'c-green': '#4cff50', 'c-purple': '#c060ff', 'c-coral': '#ff5a7a', 'c-orange': '#ff8c38',
};
const strip = (s: string) => s.replace(/\uFE0F/g, '');
const byKey = new Map<string, Icon>();
const byEmoji = new Map<string, Icon>();
for (const it of ICONS) {
  byKey.set(it.key, it);
  byEmoji.set(strip(it.emoji), it);
}
const keys = [...byEmoji.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const EMOJI = new RegExp(`(?:${keys.join('|')})\uFE0F?`, 'gu');
const HAS = new RegExp(`(?:${keys.join('|')})`, 'u');

const find = (keyOrEmoji: string) => byKey.get(keyOrEmoji) ?? byEmoji.get(strip(keyOrEmoji));

/** An icon as an <svg> element (by key, e.g. 'turret', or by its emoji). */
export function iconEl(keyOrEmoji: string): SVGSVGElement | null {
  const it = find(keyOrEmoji);
  if (!it) return null;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', `t-ico ${it.tone}`);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = it.svg;
  return svg;
}

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'OPTION', 'SELECT', 'svg', 'SVG']);

/** Swap the emoji in one text node for icons. */
function swapText(node: Text) {
  const t = node.data;
  if (!HAS.test(t)) return;
  const parent = node.parentNode;
  if (!parent || SKIP.has((parent as Element).nodeName)) return;
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of t.matchAll(EMOJI)) {
    const icon = iconEl(m[0]);
    if (!icon) continue;
    if (m.index! > last) frag.append(t.slice(last, m.index));
    frag.append(icon);
    last = m.index! + m[0].length;
  }
  if (last === 0) return;
  if (last < t.length) frag.append(t.slice(last));
  parent.replaceChild(frag, node);
}

/** Swap every emoji under this node. */
export function applyIcons(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return swapText(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (SKIP.has(root.nodeName)) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walk.nextNode()) texts.push(walk.currentNode as Text);
  for (const t of texts) swapText(t);
}

/** Keep swapping emoji for icons as the UI changes. */
export function watchIcons(root: HTMLElement) {
  applyIcons(root);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') swapText(m.target as Text);
      else m.addedNodes.forEach((n) => applyIcons(n));
    }
  }).observe(root, { subtree: true, childList: true, characterData: true });
}

/** Text with its leading icon split off (for canvas labels). */
export function splitIcon(text: string): { icon: Icon | undefined; rest: string } {
  const m = text.match(new RegExp(`^(?:${keys.join('|')})\uFE0F?\\s*`, 'u'));
  if (!m) return { icon: undefined, rest: text };
  return { icon: find(m[0].trim()), rest: text.slice(m[0].length) };
}

const images = new Map<string, HTMLImageElement>();
/** A cached image of an icon for drawing on the canvas (in the icon's own colour unless given). */
export function iconImage(icon: Icon, color?: string): HTMLImageElement {
  const c = color ?? TONE[icon.tone] ?? '#e6edf5';
  const id = icon.key + c;
  let img = images.get(id);
  if (!img) {
    img = new Image();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="${c}" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" color="${c}">${icon.svg}</svg>`;
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    images.set(id, img);
  }
  return img;
}
