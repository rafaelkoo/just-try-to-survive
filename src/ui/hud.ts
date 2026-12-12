// HUD: top clock + money, event ticker, two-row bottom bar, unit panel, sheets.
// Plain DOM, no framework.
import type { Priority } from '../sim/world';

export type Speed = 0 | 1 | 2 | 5;

export const PRIORITY_LABEL: Record<Priority, string> = {
  balanced: '⚖️ 平衡',
  rescue: '🆘 先救人',
  scavenge: '📦 先搜物資',
  defend: '🛡 先防守',
};

export interface HudHandlers {
  onSpeed: (s: Speed) => void;
  onMenu: () => void;
  onLog: () => void;
  onPriority: () => void;
  onView: () => void;
  onRotate: (dir: 1 | -1) => void;
}

export interface SheetButton {
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class Hud {
  private clock = el('div', 'clock', '第 1 日 08:00');
  private money = el('div', 'money', '');
  private counts = el('div', 'counts', '');
  private baseLine = el('div', 'baseline hidden', '');
  /** Last text set on each element (textContent can't be compared: emoji in it become icons). */
  private last = new Map<HTMLElement, string>();
  private put(e: HTMLElement, text: string) {
    if (this.last.get(e) === text) return;
    this.last.set(e, text);
    e.textContent = text;
  }
  private ticker = el('div', 'ticker');
  private toastEl = el('div', 'toast');
  private priorityBtn = el('button', 'btn wide', PRIORITY_LABEL.balanced);
  private viewBtn = el('button', 'btn view', '3D 航拍');
  /** The base doctrine's active skill (hidden until a doctrine is chosen). */
  readonly skillBtn = el('button', 'btn skillbtn hidden', '');
  private speedBtns = new Map<Speed, HTMLButtonElement>();
  private toastTimer = 0;
  private tickerTimer = 0;
  readonly panel = el('div', 'panel hidden');
  /** Slide-out store table on the left edge: tap the tab to open / close. */
  private drawer = el('div', 'drawer hidden');
  private drawerTab = el('button', 'btn drawertab', '📦');
  private drawerBody = el('div', 'drawerbody');
  private drawerKey = '';

  constructor(private root: HTMLElement, h: HudHandlers) {
    const top = el('div', 'topbar');
    const right = el('div', 'right');
    right.append(this.money); // (soldiers / people / dead counts live in the 📦 drawer: the phone cut them off here)
    const row = el('div', 'toprow');
    row.append(this.clock, right);
    top.append(row, this.baseLine);

    const bottom = el('div', 'bottombar');
    const row1 = el('div', 'row');
    const menu = el('button', 'btn menu', '☰');
    menu.setAttribute('aria-label', '選單');
    menu.onclick = h.onMenu;
    const logBtn = el('button', 'btn', '📜 記錄');
    logBtn.onclick = h.onLog;
    this.priorityBtn.onclick = h.onPriority;
    row1.append(menu, logBtn, this.priorityBtn);

    // camera: view preset + rotate, floating at the right edge
    const camBar = el('div', 'cambar');
    const rotL = el('button', 'btn icon', '⟲');
    rotL.setAttribute('aria-label', '向左轉');
    rotL.onclick = () => h.onRotate(-1);
    const rotR = el('button', 'btn icon', '⟳');
    rotR.setAttribute('aria-label', '向右轉');
    rotR.onclick = () => h.onRotate(1);
    this.viewBtn.onclick = h.onView;
    camBar.append(this.viewBtn, rotL, rotR, this.skillBtn);

    const row2 = el('div', 'row');
    const labels: [Speed, string][] = [
      [0, '❚❚'],
      [1, '1x'],
      [2, '2x'],
      [5, '5x'],
    ];
    for (const [s, label] of labels) {
      const b = el('button', 'btn', label);
      b.setAttribute('aria-label', s === 0 ? '暫停' : `${s} 倍速`);
      b.onclick = () => h.onSpeed(s);
      this.speedBtns.set(s, b);
      row2.append(b);
    }
    bottom.append(row1, row2);

    this.drawerTab.setAttribute('aria-label', '倉庫');
    this.drawerTab.onclick = () => this.drawer.classList.toggle('open');
    this.drawer.append(this.drawerBody, this.drawerTab);
    root.append(top, camBar, this.drawer, this.ticker, this.panel, bottom, this.toastEl);
  }
  setView(label: string) {
    this.viewBtn.textContent = label;
  }


  setClock(text: string) {
    this.put(this.clock, text);
  }

  setMoney(money: number, counts: string) {
    const m = `$${money}`;
    this.put(this.money, m);
    this.put(this.counts, counts);
  }

  /** Second top row: the base's materials, research and expedition (hidden without a base). */
  setBaseLine(text: string) {
    this.baseLine.classList.toggle('hidden', !text);
    this.put(this.baseLine, text);
  }

  /** The store table: [label, amount, note?] rows; a row with only a label is a heading. Empty = no base, hide the tab. */
  setStore(rows: [string, string?, string?][]) {
    this.drawer.classList.toggle('hidden', !rows.length);
    const key = rows.map((r) => r.join('|')).join('\n');
    if (key === this.drawerKey) return;
    this.drawerKey = key;
    const table = document.createElement('table');
    for (const [label, amount, note] of rows) {
      const tr = table.insertRow();
      if (amount === undefined) {
        const th = document.createElement('th');
        th.colSpan = 3;
        th.textContent = label;
        tr.append(th);
        continue;
      }
      tr.insertCell().textContent = label;
      const n = tr.insertCell();
      n.textContent = amount;
      n.className = 'num';
      const x = tr.insertCell();
      x.textContent = note ?? '';
      x.className = 'note';
    }
    this.drawerBody.replaceChildren(table);
  }

  setPriority(p: Priority) {
    this.priorityBtn.textContent = PRIORITY_LABEL[p];
  }

  setSpeed(s: Speed) {
    for (const [k, b] of this.speedBtns) b.classList.toggle('on', k === s);
  }

  /** Latest important event, shown under the clock for a few seconds. */
  showTicker(text: string) {
    this.ticker.textContent = text;
    this.ticker.classList.add('show');
    clearTimeout(this.tickerTimer);
    this.tickerTimer = window.setTimeout(() => this.ticker.classList.remove('show'), 4000);
  }

  toast(text: string, ms = 1800) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  /**
   * Modal card: title, optional text, optional custom content, buttons.
   * Returns a close function. onDismiss runs when tapping outside the card.
   */
  /** Where the last sheet was scrolled when a button closed it, so re-opening the same sheet stays put. */
  private scrollMemo: { title: string; top: number; at: number } | null = null;

  sheet(title: string, text: string, buttons: SheetButton[], content?: HTMLElement, onDismiss?: () => void) {
    // one sheet at a time; the same sheet re-drawn from one of its own controls keeps its scroll position
    for (const old of this.root.querySelectorAll('.sheet')) {
      const oc = old.querySelector('.card') as HTMLElement | null;
      if (oc && old.getAttribute('data-title') === title && !this.scrollMemo) this.scrollMemo = { title, top: oc.scrollTop, at: Date.now() };
      old.remove();
    }
    const wrap = el('div', 'sheet');
    wrap.setAttribute('data-title', title);
    const card = el('div', 'card');
    card.append(el('h1', undefined, title));
    if (text) for (const line of text.split('\n')) card.append(el('p', undefined, line));
    if (content) card.append(content);
    const close = () => wrap.remove();
    for (const b of buttons) {
      const btn = el('button', b.primary ? 'btn on' : 'btn', b.label);
      btn.disabled = !!b.disabled;
      btn.onclick = () => {
        this.scrollMemo = { title, top: card.scrollTop, at: Date.now() };
        close();
        b.onClick();
      };
      card.append(btn);
    }
    if (onDismiss) {
      // the sheet fills the screen, so there is no "outside" to tap: a close button in the corner instead
      const x = el('button', 'sheetx', '✕');
      x.setAttribute('aria-label', '關閉');
      x.onclick = () => {
        close();
        onDismiss();
      };
      card.classList.add('closable');
      wrap.append(x);
    }
    wrap.append(card);
    this.root.append(wrap);
    // same sheet re-opened right after one of its buttons (buy, toggle…): keep the scroll position
    const m = this.scrollMemo;
    if (m && m.title === title && Date.now() - m.at < 1500) card.scrollTop = m.top;
    this.scrollMemo = null;
    return close;
  }
}
