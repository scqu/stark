// Stark – Einstiegspunkt: Router, Kopfzeile, Service Worker, Start-Aufgaben.

import { openDB, getMeta, setMeta, now } from './db.js';
import { toast, hasOverlay } from './ui.js';
import { APP_VERSION, getContext, setRenderHook, navigate, flushAll, onSecond, setSwRegistration } from './core.js';
import { openSuggestionSheet, syncDoneSuggestions } from './suggestions.js';
import * as startView from './views/start.js';
import * as exercisesView from './views/exercises.js';
import * as plansView from './views/plans.js';
import * as historyView from './views/history.js';
import * as settingsView from './views/settings.js';
import * as workoutView from './views/workout.js';
import { getActiveWorkout, elapsed, formatDuration, restRemaining, countSets, countDone } from './workout.js';
import { ensureRecords } from './records.js';

// ---------- Router ----------

// Jede Route: Muster, Tab, Titel, Zurück-Ziel, render(view, params, app)
const routes = [
  { re: /^#\/start$/, tab: 'start', view: startView.renderStart },
  { re: /^#\/uebungen$/, tab: 'plaene', view: exercisesView.renderList },
  { re: /^#\/uebungen\/neu$/, tab: 'plaene', back: '#/uebungen', view: exercisesView.renderEdit },
  { re: /^#\/uebungen\/([\w-]+)$/, tab: 'plaene', back: '#/uebungen', view: exercisesView.renderEdit },
  { re: /^#\/plaene$/, tab: 'plaene', view: plansView.renderList },
  { re: /^#\/plaene\/([\w-]+)$/, tab: 'plaene', back: '#/plaene', view: plansView.renderEditor },
  { re: /^#\/training$/, tab: 'plaene', back: '#/plaene', view: workoutView.renderWorkout },
  { re: /^#\/verlauf$/, tab: 'verlauf', view: historyView.renderHistory },
  { re: /^#\/verlauf\/([\w-]+)$/, tab: 'verlauf', back: '#/verlauf', view: historyView.renderHistoryDetail },
  { re: /^#\/einstellungen$/, tab: 'einstellungen', view: settingsView.renderSettings },
  { re: /^#\/einstellungen\/vorschlaege$/, tab: 'einstellungen', back: '#/einstellungen', view: settingsView.renderSuggestions },
];

const viewEl = document.getElementById('view');
const backBtn = document.getElementById('back-btn');
let currentCleanup = null;
let renderToken = 0;

async function render() {
  const token = ++renderToken;
  let hash = location.hash || '#/start';
  let route = null, params = [];
  for (const r of routes) {
    const m = hash.match(r.re);
    if (m) { route = r; params = m.slice(1); break; }
  }
  if (!route) { history.replaceState(null, '', '#/start'); hash = '#/start'; route = routes[0]; params = []; }

  if (currentCleanup) { try { await currentCleanup(); } catch (e) { console.error(e); } currentCleanup = null; }
  await flushAll();
  if (token !== renderToken) return;

  document.querySelectorAll('.tab, #settings-btn').forEach(t => {
    if (t.dataset.tab === route.tab) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  backBtn.hidden = !route.back;
  backBtn.dataset.target = route.back || '';

  const page = document.createElement('div');
  page.className = 'page';
  try {
    const cleanup = await route.view(page, params);
    if (token !== renderToken) { if (typeof cleanup === 'function') cleanup(); return; }
    currentCleanup = typeof cleanup === 'function' ? cleanup : null;
  } catch (err) {
    console.error(err);
    page.innerHTML = '<div class="empty"><strong>Fehler</strong>Die Ansicht konnte nicht geladen werden.</div>';
  }
  viewEl.replaceChildren(page);
  viewEl.scrollTop = 0;
  updateBanner();
}

// ---------- Banner für laufendes Training (über der Tab-Leiste) ----------

const bannerEl = document.getElementById('workout-banner');
let bannerWorkout = null;
let bannerStop = null;

async function refreshBanner() {
  bannerWorkout = await getActiveWorkout();
  updateBanner();
}

function updateBanner() {
  const show = !!bannerWorkout && location.hash !== '#/training';
  bannerEl.hidden = !show;
  if (bannerStop) { bannerStop(); bannerStop = null; }
  if (!show) return;
  bannerEl.querySelector('[data-banner-plan]').textContent = bannerWorkout.planName;
  const total = countSets(bannerWorkout);
  bannerEl.querySelector('[data-banner-sets]').textContent = total ? `${countDone(bannerWorkout)}/${total}` : '';
  const timeEl = bannerEl.querySelector('[data-banner-time]');
  const tick = () => {
    // Läuft eine Pause, zeigt das Banner den Countdown statt der Trainingsdauer
    const left = restRemaining(bannerWorkout);
    const resting = left !== null && left > 0;
    bannerEl.classList.toggle('resting', resting);
    timeEl.textContent = resting ? `Pause ${formatDuration(left + 999)}` : formatDuration(elapsed(bannerWorkout));
  };
  tick();
  bannerStop = onSecond(tick);
}

window.addEventListener('stark:workout-changed', refreshBanner);

setRenderHook(render);

backBtn.addEventListener('click', () => {
  const target = backBtn.dataset.target || '#/start';
  navigate(target);
});

document.getElementById('suggest-btn').addEventListener('click', () => {
  if (hasOverlay()) return;
  openSuggestionSheet(getContext());
});

// Tab erneut antippen: zurück zur Hauptseite des Tabs
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', (e) => {
    if (location.hash === tab.getAttribute('href')) { e.preventDefault(); viewEl.scrollTo({ top: 0 }); }
  });
});

window.addEventListener('hashchange', render);
window.addEventListener('pagehide', () => { flushAll(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(); });

// ---------- Service Worker & Updates ----------

async function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    // Neue Version ist aktiv. Beim allerersten Start nicht neu laden.
    if (!hadController || reloading) return;
    reloading = true;
    await flushAll();
    location.reload();
  });
  try {
    // Updates werden nur noch manuell geprüft (Einstellungen → „Nach Updates suchen“).
    // Lädt der Browser selbst eine neue Version, wartet sie, bis man sie dort übernimmt.
    setSwRegistration(await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }));
  } catch (err) {
    console.warn('Service Worker konnte nicht registriert werden:', err);
  }
}

// ---------- Start ----------

async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const already = await navigator.storage.persisted();
      if (!already) await navigator.storage.persist();
    }
  } catch (e) { console.warn('persist() fehlgeschlagen', e); }
}

async function boot() {
  try {
    await openDB();
  } catch (err) {
    viewEl.innerHTML = `<div class="page"><div class="empty"><strong>Speicher nicht verfügbar</strong>${String(err.message || err)}</div></div>`;
    return;
  }
  if (!(await getMeta('firstUseAt'))) await setMeta('firstUseAt', now());
  requestPersistence();
  await ensureRecords().catch(console.error); // einmalig: Rekorde aus dem bisherigen Verlauf

  // Hinweis nach einem Update
  const lastVersion = localStorage.getItem('stark.version');
  localStorage.setItem('stark.version', APP_VERSION);

  await refreshBanner();
  // Nur rendern, wenn nicht schon ein hashchange während des Starts gerendert hat
  if (renderToken === 0) await render();

  if (lastVersion && lastVersion !== APP_VERSION) toast(`Aktualisiert auf Version ${APP_VERSION}`);

  setupServiceWorker();
  // Erledigte Vorschläge aus suggestions-done.json übernehmen
  syncDoneSuggestions().then(n => {
    if (n > 0) { toast(`${n === 1 ? '1 Vorschlag' : n + ' Vorschläge'} als erledigt markiert`); render(); }
  });
}

boot();
