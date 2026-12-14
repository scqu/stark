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
  document.getElementById('topbar-title').hidden = false;
  document.getElementById('topbar-switch').hidden = true;
  document.title = !t || t === 'Stark' ? 'Stark' : `${t} · Stark`;
}

/** Kopfleiste mit Umschalter „Pläne | Übungen“ statt Titel. active: 'plaene' | 'uebungen' */
export function setSwitchTitle(active, title) {
  setTitle(title);
  document.getElementById('topbar-title').hidden = true;
  const sw = document.getElementById('topbar-switch');
  sw.hidden = false;
  sw.querySelectorAll('a').forEach(a => {
    if (a.dataset.switch === active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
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

// ---------- Updates (nur manuell) ----------

let swRegistration = null;
export function setSwRegistration(reg) { swRegistration = reg; }

function waitInstalled(worker) {
  if (!worker) return Promise.resolve(null);
  if (worker.state === 'installed') return Promise.resolve(worker);
  return new Promise(resolve => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') resolve(worker);
      else if (worker.state === 'redundant') resolve(null);
    });
  });
}

/**
 * Sucht nach einer neuen Version und übernimmt sie sofort (die App lädt dann neu).
 * Ergebnis: 'updating' | 'current' | 'offline' | 'unsupported' | 'error'
 */
export async function checkForUpdate() {
  if (!swRegistration) return 'unsupported';
  if (!navigator.onLine) return 'offline';
  try {
    await swRegistration.update();
  } catch {
    return 'error';
  }
  const worker = swRegistration.waiting || await waitInstalled(swRegistration.installing);
  if (!worker) return 'current';
  worker.postMessage({ type: 'SKIP_WAITING' });
  return 'updating';
}

// ---------- Debug-Modus ----------
// Schaltet selten gebrauchte Funktionen frei (neue Pläne/Übungen anlegen, Trainings löschen,
// Vorschläge erfassen, Pläne sortieren und ausblenden).
// Gilt nur bis zum Schließen der App (sessionStorage): Standard ist immer „aus“.
const DEBUG_KEY = 'stark.debug';
try { localStorage.removeItem(DEBUG_KEY); } catch { /* alter Speicherort bis 1.1.7 */ }
export function isDebug() {
  try { return sessionStorage.getItem(DEBUG_KEY) === '1'; } catch { return false; }
}
export function setDebug(on) {
  try { if (on) sessionStorage.setItem(DEBUG_KEY, '1'); else sessionStorage.removeItem(DEBUG_KEY); } catch { /* ignorieren */ }
  applyDebugUi();
}
/** Glühbirne (Vorschlag erfassen) nur im Debug-Modus zeigen. */
export function applyDebugUi() {
  const btn = document.getElementById('suggest-btn');
  if (btn) btn.hidden = !isDebug();
}
