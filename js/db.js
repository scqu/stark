// Datenhaltung in IndexedDB.
//
// Datenmodell (Schema-Version 2)
// ------------------------------
// exercises   { id, name, notes, record?, createdAt, updatedAt }
//   record    { weight, reps, score, date, workoutId } – bester Satz aus dem Verlauf (abgeleitet, js/records.js)
// plans       { id, name, items: PlanItem[], order?, hidden?, mobility?, createdAt, updatedAt }
//   order     Position in der Planliste (fehlt = hinten, nach Name); hidden = ausgeblendet
//   mobility  true = zählt nicht zum Wochenziel (Aufwärmen/Dehnen: keine Serie, keine Rekorde)
//             (alle optional, alte Datensätze brauchen keine Migration)
//   PlanItem  { id, exerciseId, sets: PlanSet[], repMin, repMax, timed? }
//   timed     true = Zeit-Übung: Dauer pro Satz statt Gewicht/Wdh. (weight und reps sind dann 0)
//   PlanSet   { weight (kg, Dezimalzahl), reps (ganze Zahl), seconds? (nur bei timed) }   -> Sollwerte
// suggestions { id, createdAt, context: { screen, route, details }, text, status: 'open'|'done', doneAt }
// meta        { key, value }  z. B. lastBackupAt, firstUseAt
//
// workouts    Trainings (laufend und beendet), Aufbau siehe js/workout.js.
//   Indizes: date, planId, status ('active' | 'finished', seit Schema-Version 2:
//   damit das laufende Training gefunden wird, ohne alle Trainings zu laden).
//
// Alle Zeitstempel sind ISO-Strings (UTC). Alle IDs sind Strings.

const DB_NAME = 'stark';
const DB_VERSION = 2;

export const STORES = ['exercises', 'plans', 'suggestions', 'workouts', 'meta'];
export const DATA_STORES = ['exercises', 'plans', 'suggestions', 'workouts'];

let dbPromise = null;

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaktion abgebrochen'));
  });
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion;
      // Migrationen schrittweise: Jede neue Schema-Version bekommt einen eigenen Block.
      if (oldVersion < 1) {
        const ex = db.createObjectStore('exercises', { keyPath: 'id' });
        ex.createIndex('name', 'name');
        db.createObjectStore('plans', { keyPath: 'id' });
        const sg = db.createObjectStore('suggestions', { keyPath: 'id' });
        sg.createIndex('status', 'status');
        const wo = db.createObjectStore('workouts', { keyPath: 'id' });
        wo.createIndex('date', 'date');
        wo.createIndex('planId', 'planId');
        db.createObjectStore('meta', { keyPath: 'key' });
      }
      if (oldVersion < 2) {
        // Index auf den Status: Daten bleiben unverändert, nur der Index kommt dazu.
        req.transaction.objectStore('workouts').createIndex('status', 'status');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Datenbank ist blockiert. Bitte andere Tabs der App schließen.'));
  });
  return dbPromise;
}

export async function getAll(store) {
  const db = await openDB();
  return promisify(db.transaction(store).objectStore(store).getAll());
}

export async function get(store, key) {
  const db = await openDB();
  return promisify(db.transaction(store).objectStore(store).get(key));
}

export async function put(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await txDone(tx);
  return value;
}

export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  await txDone(tx);
}

export async function getMeta(key, fallback = null) {
  const row = await get('meta', key);
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  await put('meta', { key, value });
}

// ---------- IDs & Zeit ----------

export function uid(prefix = '') {
  let rnd;
  if (crypto.randomUUID) rnd = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  else rnd = Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('');
  return prefix + rnd;
}

export const now = () => new Date().toISOString();

/** Wiederholungsbereich: ganze Zahl ≥ 1 oder null. */
export function toRangeValue(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? n : null;
}

// ---------- Übungen ----------

export async function listExercises() {
  const all = await getAll('exercises');
  return all.sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));
}

export async function saveExercise(ex) {
  const t = now();
  // Rekord immer aus der Datenbank übernehmen (er wird nur von records.js berechnet)
  const current = ex.id ? await get('exercises', ex.id) : null;
  const rec = {
    id: ex.id || uid('ex_'),
    name: String(ex.name || '').trim(),
    notes: String(ex.notes || ''),
    ...(current && current.record ? { record: current.record } : {}),
    createdAt: ex.createdAt || t,
    updatedAt: t,
  };
  return put('exercises', rec);
}

/** Pläne, in denen die Übung vorkommt (mit Anzahl Vorkommen). */
export async function plansUsingExercise(exerciseId) {
  const plans = await getAll('plans');
  return plans
    .map(p => ({ plan: p, count: p.items.filter(i => i.exerciseId === exerciseId).length }))
    .filter(x => x.count > 0);
}

/** Löscht eine Übung und entfernt sie in einer Transaktion aus allen Plänen. */
export async function deleteExerciseCascade(exerciseId) {
  const db = await openDB();
  const tx = db.transaction(['exercises', 'plans'], 'readwrite');
  const plansStore = tx.objectStore('plans');
  tx.objectStore('exercises').delete(exerciseId);
  const plans = await promisify(plansStore.getAll());
  const t = now();
  for (const p of plans) {
    const items = p.items.filter(i => i.exerciseId !== exerciseId);
    if (items.length !== p.items.length) plansStore.put({ ...p, items, updatedAt: t });
  }
  await txDone(tx);
}

// ---------- Pläne ----------

const planPos = (p) => (Number.isFinite(p.order) ? p.order : Infinity);

/** Alle Pläne in der eingestellten Reihenfolge (ohne Position: nach Name). */
export async function listPlans() {
  const all = await getAll('plans');
  return all.sort((a, b) => (planPos(a) - planPos(b)) || a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));
}

/** Speichert die Reihenfolge der Pläne (Liste von IDs) in einer Transaktion. */
export async function savePlanOrder(ids) {
  const db = await openDB();
  const tx = db.transaction('plans', 'readwrite');
  const store = tx.objectStore('plans');
  const all = await promisify(store.getAll());
  const pos = new Map(ids.map((id, i) => [id, i]));
  for (const p of all) {
    const order = pos.has(p.id) ? pos.get(p.id) : ids.length + (Number.isFinite(p.order) ? p.order : 0);
    if (p.order !== order) store.put({ ...p, order });
  }
  await txDone(tx);
}

/** Plan aus- oder einblenden. */
export async function setPlanHidden(id, hidden) {
  const p = await get('plans', id);
  if (p) await put('plans', { ...p, hidden: !!hidden });
}

export function newPlanItem(exerciseId, template) {
  const sets = template && template.length
    ? template.map(s => ({ weight: s.weight, reps: s.reps }))
    : [{ weight: 0, reps: 10 }, { weight: 0, reps: 10 }, { weight: 0, reps: 10 }];
  return { id: uid('pi_'), exerciseId, sets, repMin: null, repMax: null };
}

/** Sollwerte eines Satzes; Zeit-Übungen haben nur eine Dauer (Sekunden, ganze Zahl ≥ 1). */
export function cleanPlanSet(s, timed) {
  if (timed) return { weight: 0, reps: 0, seconds: Math.max(1, Math.round(Number(s.seconds) || 0)) };
  return { weight: Number(s.weight) || 0, reps: Math.max(0, Math.round(Number(s.reps) || 0)) };
}

/**
 * Schaltet „Zählt nicht zum Wochenziel“ für einen Plan um und überträgt es auf alle
 * Trainings dieses Plans (auch bereits beendete), in einer Transaktion.
 */
export async function setPlanMobility(planId, on) {
  const db = await openDB();
  const tx = db.transaction(['plans', 'workouts'], 'readwrite');
  const plans = tx.objectStore('plans');
  const p = await promisify(plans.get(planId));
  if (p) {
    const next = { ...p, updatedAt: now() };
    if (on) next.mobility = true; else delete next.mobility;
    plans.put(next);
  }
  const workouts = tx.objectStore('workouts');
  for (const w of await promisify(workouts.index('planId').getAll(planId))) {
    if (!!w.mobility === !!on) continue;
    const next = { ...w };
    if (on) next.mobility = true; else delete next.mobility;
    workouts.put(next);
  }
  await txDone(tx);
}

export async function savePlan(plan) {
  const t = now();
  const rec = {
    id: plan.id || uid('pl_'),
    name: String(plan.name || '').trim() || 'Unbenannter Plan',
    items: (plan.items || []).map(i => ({
      id: i.id || uid('pi_'),
      exerciseId: i.exerciseId,
      sets: i.sets.map(s => cleanPlanSet(s, i.timed)),
      // Optionaler Wiederholungsbereich pro Übung im Plan (null = keiner)
      repMin: i.timed ? null : toRangeValue(i.repMin),
      repMax: i.timed ? null : toRangeValue(i.repMax),
      ...(i.timed ? { timed: true } : {}),
    })),
    ...(Number.isFinite(plan.order) ? { order: plan.order } : {}),
    ...(plan.hidden ? { hidden: true } : {}),
    ...(plan.mobility ? { mobility: true } : {}),
    createdAt: plan.createdAt || t,
    updatedAt: t,
  };
  return put('plans', rec);
}

// ---------- Vorschläge ----------

export async function listSuggestions() {
  const all = await getAll('suggestions');
  return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function newSuggestionId() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    const rnd = Array.from(crypto.getRandomValues(new Uint8Array(4)), b => alphabet[b % alphabet.length]).join('');
    const id = `V-${ymd}-${rnd}`;
    if (!(await get('suggestions', id))) return id;
  }
}

/** Markiert Vorschläge als erledigt. Gibt die Anzahl neu markierter zurück. */
export async function markSuggestionsDone(ids) {
  const set = new Set(ids);
  if (!set.size) return 0;
  const db = await openDB();
  const tx = db.transaction('suggestions', 'readwrite');
  const store = tx.objectStore('suggestions');
  const all = await promisify(store.getAll());
  let n = 0;
  const t = now();
  for (const s of all) {
    if (set.has(s.id) && s.status !== 'done') {
      store.put({ ...s, status: 'done', doneAt: t });
      n++;
    }
  }
  await txDone(tx);
  return n;
}

// ---------- Export / Import ----------

export async function exportAll() {
  const [exercises, plans, suggestions, workouts] = await Promise.all(DATA_STORES.map(getAll));
  return { exercises, plans, suggestions, workouts };
}

/**
 * Schreibt importierte Daten.
 * mode 'replace': bestehende Daten der enthaltenen Datenarten werden vollständig ersetzt.
 * mode 'merge'  : Datensätze mit gleicher ID werden überschrieben, alle anderen bleiben.
 */
export async function importAll(data, mode, include = DATA_STORES) {
  const db = await openDB();
  const tx = db.transaction(DATA_STORES, 'readwrite');
  // Ein gerade laufendes Training bleibt auch beim Ersetzen erhalten.
  const active = include.includes('workouts')
    ? await promisify(tx.objectStore('workouts').index('status').get('active')) : null;
  for (const name of DATA_STORES) {
    if (!include.includes(name)) continue; // nicht im (Teil-)Backup: unverändert lassen
    const store = tx.objectStore(name);
    if (mode === 'replace') store.clear();
    for (const rec of data[name] || []) store.put(rec);
  }
  if (active && mode === 'replace') tx.objectStore('workouts').put(active);
  await txDone(tx);
}
