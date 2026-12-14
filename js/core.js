// Gemeinsamer Zustand für alle Module (Kontext, Titel, Navigation, Speichern).

export const APP_VERSION = self.APP_VERSION || '0.0.0';

// ---------- Kontext für Vorschläge ----------

const context = { screen: 'Start', route: '#/start', details: '' };

/** Von jeder Ansicht aufgerufen: beschreibt den aktuellen Bildschirm für Vorschläge. */
export function setContext(screen, details = '') {
  context.screen = screen;
  context.details = details;
  context.route = location.hash || '#/start';
}
export const getContext = () => ({ ...context });

// ---------- Titel & Navigation ----------

export function setTitle(t) {
  document.getElementById('topbar-title').textContent = t;
  document.title = !t || t === 'Stark' ? 'Stark' : `${t} · Stark`;
}

let renderHook = () => {};
export function setRenderHook(fn) { renderHook = fn; }
/** Aktuelle Ansicht neu zeichnen (z. B. nach Import). */
export const rerender = () => renderHook();

export function navigate(hash, { replace = false } = {}) {
  if (replace) { history.replaceState(null, '', hash); renderHook(); }
  else location.hash = hash;
}

// ---------- Ausstehende Speicherungen ----------

const flushers = new Set();
export function registerFlusher(fn) { flushers.add(fn); return () => flushers.delete(fn); }
export async function flushAll() {
  for (const fn of [...flushers]) {
    try { await fn(); } catch (e) { console.error(e); }
  }
}

// ---------- Service Worker ----------

export function getServiceWorkerVersion() {
  return new Promise((resolve) => {
    const ctrl = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (!ctrl) return resolve(null);
    const ch = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 1500);
    ch.port1.onmessage = (e) => { clearTimeout(timer); resolve(e.data && e.data.version); };
    ctrl.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
  });
}

// ---------- Sekundentakt (stromsparend) ----------
// Ein einziger Timer für alle Anzeigen (Stoppuhr, Banner). Er läuft nur, solange
// jemand zuhört UND die App sichtbar ist. Im Hintergrund schläft er komplett.

const secondListeners = new Set();
let secondTimer = null;

function scheduleSecond() {
  clearTimeout(secondTimer);
  secondTimer = null;
  if (!secondListeners.size || document.visibilityState !== 'visible') return;
  // Auf die nächste volle Sekunde ausrichten, damit alle Anzeigen gemeinsam springen
  secondTimer = setTimeout(() => {
    for (const fn of [...secondListeners]) { try { fn(); } catch (e) { console.error(e); } }
    scheduleSecond();
  }, 1000 - (Date.now() % 1000) + 5);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    for (const fn of [...secondListeners]) { try { fn(); } catch (e) { console.error(e); } }
  }
  scheduleSecond();
});

/** Ruft fn jede Sekunde auf, solange die App sichtbar ist. Gibt eine Abmeldefunktion zurück. */
export function onSecond(fn) {
  secondListeners.add(fn);
  scheduleSecond();
  return () => { secondListeners.delete(fn); scheduleSecond(); };
}
