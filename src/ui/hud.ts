// HUD: top clock, bottom time controls, menu sheet, toast. Plain DOM, no framework.

export type Speed = 0 | 1 | 2 | 4;

export interface HudHandlers {
  onSpeed: (s: Speed) => void;
  onMenu: () => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export class Hud {
  private clock = el('div', 'clock', '第 1 日 08:00');
  private status = el('div', 'status', '');
  private toastEl = el('div', 'toast');
  private speedBtns = new Map<Speed, HTMLButtonElement>();
  private toastTimer = 0;

  constructor(private root: HTMLElement, h: HudHandlers) {
    const top = el('div', 'topbar');
    top.append(this.clock, this.status);

    const bottom = el('div', 'bottombar');
    const menu = el('button', 'btn menu', '☰');
    menu.setAttribute('aria-label', '選單');
    menu.onclick = h.onMenu;
    bottom.append(menu);
    const labels: [Speed, string][] = [
      [0, '❚❚'],
      [1, '1x'],
      [2, '2x'],
      [4, '4x'],
    ];
    for (const [s, label] of labels) {
      const b = el('button', 'btn', label);
      b.setAttribute('aria-label', s === 0 ? '暫停' : `${s} 倍速`);
      b.onclick = () => h.onSpeed(s);
      this.speedBtns.set(s, b);
      bottom.append(b);
    }

    root.append(top, bottom, this.toastEl);
  }

  setClock(text: string) {
    if (this.clock.textContent !== text) this.clock.textContent = text;
  }

  setStatus(text: string) {
    this.status.textContent = text;
  }

  setSpeed(s: Speed) {
    for (const [k, b] of this.speedBtns) b.classList.toggle('on', k === s);
  }

  toast(text: string, ms = 1800) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  /** Modal card with a title, optional text and buttons. Returns a close function. */
  sheet(title: string, text: string, buttons: { label: string; primary?: boolean; onClick: () => void }[]) {
    const wrap = el('div', 'sheet');
    const card = el('div', 'card');
    card.append(el('h1', undefined, title));
    if (text) {
      for (const line of text.split('\n')) card.append(el('p', undefined, line));
    }
    const close = () => wrap.remove();
    for (const b of buttons) {
      const btn = el('button', b.primary ? 'btn on' : 'btn', b.label);
      btn.onclick = () => {
        close();
        b.onClick();
      };
      card.append(btn);
    }
    wrap.append(card);
    this.root.append(wrap);
    return close;
  }
}
