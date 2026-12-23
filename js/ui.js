// UI-Hilfsfunktionen: Escaping, Formatierung, Dialoge, Sheets, Toasts.

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Erzeugt DOM aus einem HTML-String (Werte vorher mit esc() absichern). */
export function html(str) {
  const t = document.createElement('template');
  t.innerHTML = str.trim();
  return t.content.childElementCount === 1 ? t.content.firstElementChild : t.content;
}

export const icons = {
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/></svg>',
  chevron: '<svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  grip: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
  warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 13v7h14v-7"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7 10l5 5 5-5M5 15v5h14v-5"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  note: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h5"/></svg>',
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>',
};

// ---------- Formatierung ----------

const kgFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });

/** „6–10 Wdh.“, „ab 6 Wdh.“, „bis 10 Wdh.“ oder ''. */
export function formatRepRange(min, max) {
  if (min && max) return min === max ? `${min} Wdh.` : `${Math.min(min, max)}–${Math.max(min, max)} Wdh.`;
  if (min) return `ab ${min} Wdh.`;
  if (max) return `bis ${max} Wdh.`;
  return '';
}

/** Wdh.-Bereich nur als Zahlen, z. B. „8–12“, „8+“ oder „≤12“. */
export function formatRepNumbers(min, max) {
  if (min && max) return min === max ? `${min}` : `${Math.min(min, max)}–${Math.max(min, max)}`;
  if (min) return `${min}+`;
  if (max) return `≤${max}`;
  return '';
}

/** Hinweis zum Gewicht, wenn die Wiederholungen außerhalb des Bereichs liegen. */
export function repRangeHint(reps, min, max) {
  const lo = min && max ? Math.min(min, max) : min;
  const hi = min && max ? Math.max(min, max) : max;
  if (lo && reps < lo) return `Unter ${formatRepRange(min, max)} – Gewicht reduzieren`;
  if (hi && reps > hi) return `Über ${formatRepRange(min, max)} – Gewicht erhöhen`;
  return '';
}

/** Dauer einer Zeit-Übung: „45 Sek.“ oder „1:30 min“. */
export function formatSeconds(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  return n < 60 ? `${n} Sek.` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')} min`;
}

export function formatKg(n) {
  return kgFormat.format(Number(n) || 0);
}

/** Akzeptiert "62,5", "62.5", " 62 " – gibt eine Zahl ≥ 0 oder null zurück. */
export function parseKg(str) {
  const s = String(str ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (s === '') return 0;
  if (!/^\d*\.?\d*$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1000) / 1000;
}

export function formatDate(iso, withTime = true) {
  if (!iso) return '–';
  const d = new Date(iso);
  const opts = withTime
    ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: '2-digit', year: 'numeric' };
  return d.toLocaleString('de-DE', opts);
}

export function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

// ---------- Overlays ----------

const overlayRoot = () => document.getElementById('overlay-root');
let openOverlays = 0;

function mountOverlay(el, { onBackdrop } = {}) {
  overlayRoot().appendChild(el);
  openOverlays++;
  el.addEventListener('click', (e) => { if (e.target === el && onBackdrop) onBackdrop(); });
  const onKey = (e) => { if (e.key === 'Escape' && onBackdrop) onBackdrop(); };
  document.addEventListener('keydown', onKey);
  return () => {
    document.removeEventListener('keydown', onKey);
    el.remove();
    openOverlays--;
  };
}

export const hasOverlay = () => openOverlays > 0;

/**
 * Bottom-Sheet. content: Node. Gibt { close, el } zurück.
 */
export function openSheet({ title, content, onClose }) {
  const overlay = html(`
    <div class="overlay" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet">
        <div class="sheet-grabber"></div>
        <div class="sheet-head">
          <h2>${esc(title)}</h2>
          <button type="button" class="icon-btn" data-close aria-label="Schließen">${icons.close}</button>
        </div>
        <div class="sheet-body"></div>
      </div>
    </div>`);
  overlay.querySelector('.sheet-body').appendChild(content);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    unmount();
    onClose && onClose();
  };
  const unmount = mountOverlay(overlay, { onBackdrop: close });
  overlay.querySelector('[data-close]').addEventListener('click', close);
  return { close, el: overlay };
}

/**
 * Dialog mit frei wählbaren Buttons.
 * buttons: [{ label, value, style: 'primary'|'danger'|'plain'|'ghost' }]
 * Ergebnis: value des gedrückten Buttons, oder null bei Abbruch.
 */
export function choiceDialog({ title, message, buttons }) {
  return new Promise((resolve) => {
    const overlay = html(`
      <div class="overlay center" role="alertdialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="dialog">
          <h2>${esc(title)}</h2>
          ${message ? `<p class="dialog-msg">${esc(message)}</p>` : ''}
          <div class="dialog-actions"></div>
        </div>
      </div>`);
    const actions = overlay.querySelector('.dialog-actions');
    const finish = (v) => { unmount(); resolve(v); };
    const unmount = mountOverlay(overlay, { onBackdrop: () => finish(null) });
    for (const b of buttons) {
      const cls = { primary: '', danger: 'danger', plain: 'plain', ghost: 'ghost' }[b.style || 'primary'];
      const btn = html(`<button type="button" class="btn block ${cls}">${esc(b.label)}</button>`);
      btn.addEventListener('click', () => finish(b.value));
      actions.appendChild(btn);
    }
    actions.querySelector('button')?.focus({ preventScroll: true });
  });
}

export async function confirmDialog({ title, message, confirmLabel = 'OK', danger = false, cancelLabel = 'Abbrechen' }) {
  const v = await choiceDialog({
    title, message,
    buttons: [
      { label: confirmLabel, value: true, style: danger ? 'danger' : 'primary' },
      { label: cancelLabel, value: false, style: 'plain' },
    ],
  });
  return v === true;
}

export function promptDialog({ title, label, value = '', placeholder = '', confirmLabel = 'OK', multiline = false }) {
  return new Promise((resolve) => {
    const overlay = html(`
      <div class="overlay center" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <form class="dialog">
          <h2>${esc(title)}</h2>
          <div class="field">
            ${label ? `<label for="prompt-input">${esc(label)}</label>` : ''}
            ${multiline
              ? `<textarea id="prompt-input" class="textarea" maxlength="2000" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
              : `<input id="prompt-input" class="input" type="text" autocomplete="off" enterkeyhint="done"
              value="${esc(value)}" placeholder="${esc(placeholder)}">`}
          </div>
          <div class="dialog-actions">
            <button type="submit" class="btn block">${esc(confirmLabel)}</button>
            <button type="button" class="btn block plain" data-cancel>Abbrechen</button>
          </div>
        </form>
      </div>`);
    const finish = (v) => { unmount(); resolve(v); };
    const unmount = mountOverlay(overlay, { onBackdrop: () => finish(null) });
    const input = overlay.querySelector('#prompt-input');
    overlay.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) { input.focus(); return; }
      finish(v);
    });
    overlay.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
    input.focus();
    input.select();
  });
}

// ---------- Toast ----------

let toastTimer = null;
/**
 * Kurzer Hinweis unten. Optional mit Knopf, z. B. „Rückgängig“:
 * toast('Gelöscht', { action: 'Rückgängig', onAction: () => … })
 */
export function toast(message, opts = {}) {
  const { ms = opts.action ? 6000 : 2600, action = null, onAction = null } = typeof opts === 'number' ? { ms: opts } : opts;
  const root = document.getElementById('toast-root');
  root.innerHTML = '';
  const el = html(`<div class="toast${action ? ' has-action' : ''}" role="status"><span>${esc(message)}</span>${action ? `<button type="button" class="toast-action" data-toast-action>${esc(action)}</button>` : ''}</div>`);
  root.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), ms);
  el.querySelector('[data-toast-action]')?.addEventListener('click', async () => {
    clearTimeout(toastTimer);
    el.remove();
    try { await onAction(); } catch (err) { console.error(err); toast('Rückgängig nicht möglich'); }
  });
}

/** Hinweis „… gelöscht“ mit Knopf „Rückgängig“. */
export const undoToast = (message, onUndo) => toast(message, { action: 'Rückgängig', onAction: onUndo });

// ---------- Zwischenablage ----------

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* Fallback unten */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  ta.style.fontSize = '16px';
  document.body.appendChild(ta);
  ta.select();
  ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
