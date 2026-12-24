// Aktives Training und Trainingsprotokoll (Store "workouts").
//
// Workout {
//   id, status: 'active' | 'finished',
//   planId, planName,                 // Kopie zum Startzeitpunkt (Plan kann später geändert/gelöscht werden)
//   free (optional)                   // Freies Training: ohne Plan (planId null), Übungen frei gewählt, ändert keinen Plan
//   mobility (optional)               // aus einem Plan „Zählt nicht zum Wochenziel“: kein Wochenziel, keine Serie, keine Rekorde
//   date (JJJJ-MM-TT), startedAt, finishedAt, updatedAt,
//   entries: [ {
//     id, planItemId (null bei im Training hinzugefügten Übungen), exerciseId, exerciseName, collapsed (nur Anzeige),
//     timed (optional)                // Zeit-Übung: Dauer statt Gewicht/Wdh. (weight und reps sind 0)
//     sets: [ { weight, reps, done, targetWeight, targetReps, seconds?, targetSeconds? } ]
//   } ],
//   restEndsAt (optional)             // Ende der laufenden Pause als Uhrzeit (ISO) – läuft auch bei geschlossener App weiter
//   countdown (optional)              // laufender Countdown einer Zeit-Übung { entryId, set (Index), endsAt (ISO) }
// }
//
// Es gibt immer höchstens ein aktives Training. Es wird bei jeder Änderung gespeichert.

import { openDB, get, put, del, uid, now, getMeta, setMeta } from './db.js';

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function notifyWorkoutChanged() {
  window.dispatchEvent(new CustomEvent('stark:workout-changed'));
}

/** Trainings mit einem Status, über den Index (lädt nur diese Trainings). */
async function byStatus(status, first = false) {
  const db = await openDB();
  const index = db.transaction('workouts').objectStore('workouts').index('status');
  return promisify(first ? index.get(status) : index.getAll(status));
}

export async function getActiveWorkout() {
  return (await byStatus('active', true)) || null;
}

export async function listFinishedWorkouts() {
  return (await byStatus('finished'))
    .sort((a, b) => (b.finishedAt || b.startedAt).localeCompare(a.finishedAt || a.startedAt));
}

export const getWorkout = (id) => get('workouts', id);

/** Löscht ein beendetes Training aus dem Verlauf. Sollwerte im Plan bleiben unverändert. */
export async function deleteWorkout(id) {
  await del('workouts', id);
}

function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Satz im Training aus einem Sollwert (Plan) oder ohne Sollwert (target = false). */
export function workoutSet(s, target = true) {
  const set = { weight: s.weight, reps: s.reps, done: false, targetWeight: target ? s.weight : null, targetReps: target ? s.reps : null };
  if (s.seconds) { set.seconds = s.seconds; set.targetSeconds = target ? s.seconds : null; }
  return set;
}

export function newEntry(exercise, planItem = null) {
  const sets = planItem && planItem.sets.length
    ? planItem.sets.map(s => workoutSet(s))
    : [{ weight: 0, reps: 10, done: false, targetWeight: null, targetReps: null }];
  return {
    id: uid('we_'),
    planItemId: planItem ? planItem.id : null,
    exerciseId: exercise.id,
    exerciseName: exercise.name,
    sets,
    repMin: planItem ? planItem.repMin || null : null,
    repMax: planItem ? planItem.repMax || null : null,
    ...(planItem && planItem.timed ? { timed: true } : {}),
  };
}

/** Startet ein Training aus einem Plan. Gibt { workout } oder { running } zurück. */
export async function startWorkout(plan, exById) {
  const running = await getActiveWorkout();
  if (running) return { running };
  const t = now();
  const workout = {
    id: uid('wo_'),
    status: 'active',
    planId: plan.id,
    planName: plan.name,
    ...(plan.mobility ? { mobility: true } : {}),
    date: localDate(),
    startedAt: t,
    finishedAt: null,
    updatedAt: t,
    entries: plan.items
      .filter(i => exById.has(i.exerciseId))
      .map(i => newEntry(exById.get(i.exerciseId), i))
      // Nur die erste Übung aufgeklappt starten
      .map((e, idx) => ({ ...e, collapsed: idx > 0 })),
  };
  await put('workouts', workout);
  notifyWorkoutChanged();
  return { workout };
}

export const FREE_WORKOUT_NAME = 'Freies Training';

/** Startet ein freies Training ohne Plan. Gibt { workout } oder { running } zurück. */
export async function startFreeWorkout() {
  const running = await getActiveWorkout();
  if (running) return { running };
  const t = now();
  const workout = {
    id: uid('wo_'),
    status: 'active',
    free: true,
    planId: null,
    planName: FREE_WORKOUT_NAME,
    date: localDate(),
    startedAt: t,
    finishedAt: null,
    updatedAt: t,
    entries: [],
  };
  await put('workouts', workout);
  notifyWorkoutChanged();
  return { workout };
}

export async function saveWorkout(workout) {
  workout.updatedAt = now();
  await put('workouts', workout);
}

/**
 * Beendet das Training: speichert es im Verlauf und übernimmt die abgehakten
 * Werte als neue Sollwerte in den Plan (nur Gewicht/Wiederholungen, Aufbau bleibt).
 * Gibt zurück, ob Sollwerte im Plan aktualisiert wurden.
 */
export async function finishWorkout(workout) {
  const db = await openDB();
  const tx = db.transaction(['workouts', 'plans'], 'readwrite');
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  const t = now();
  const finished = { ...workout, status: 'finished', finishedAt: t, updatedAt: t, restEndsAt: null, countdown: null };
  tx.objectStore('workouts').put(finished);

  let planUpdated = false;
  const plansStore = tx.objectStore('plans');
  const plan = workout.planId ? await promisify(plansStore.get(workout.planId)) : null;
  if (plan) {
    const byItem = new Map(workout.entries.filter(e => e.planItemId).map(e => [e.planItemId, e]));
    const items = plan.items.map(item => {
      const entry = byItem.get(item.id);
      if (!entry || !!entry.timed !== !!item.timed) return item; // Art im Plan inzwischen umgestellt
      const sets = item.sets.map((s, i) => {
        const actual = entry.sets[i];
        if (!actual || !actual.done) return s;
        if (item.timed) {
          if (actual.seconds === s.seconds) return s;
          planUpdated = true;
          return { ...s, seconds: actual.seconds };
        }
        if (actual.weight !== s.weight || actual.reps !== s.reps) planUpdated = true;
        return { weight: actual.weight, reps: actual.reps };
      });
      return { ...item, sets };
    });
    if (planUpdated) plansStore.put({ ...plan, items, updatedAt: t });
  }
  await done;
  notifyWorkoutChanged();
  return { workout: finished, planUpdated };
}

// ---------- Anzeige-Hilfen ----------

/** Bewegtes Gewicht: Summe Gewicht × Wiederholungen aller erledigten Sätze. */
export function workoutVolume(w) {
  return Math.round(w.entries.reduce((n, e) => n + e.sets.reduce((m, s) => m + (s.done ? s.weight * s.reps : 0), 0), 0) * 10) / 10;
}

/** Anzahl aller bzw. der abgehakten Sätze eines Trainings. */
export const countSets = (w) => w.entries.reduce((n, e) => n + e.sets.length, 0);
export const countDone = (w) => w.entries.reduce((n, e) => n + e.sets.filter(s => s.done).length, 0);

export function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return h ? `${h}:${mm}:${String(s).padStart(2, '0')}` : `${mm}:${String(s).padStart(2, '0')}`;
}

// ---------- Pausentimer ----------

export const DEFAULT_REST_SECONDS = 90;

/** Pausendauer aus den Einstellungen (0 = aus). */
export async function getRestSeconds() {
  const v = await getMeta('restSeconds', DEFAULT_REST_SECONDS);
  return Number.isFinite(v) && v >= 0 ? v : DEFAULT_REST_SECONDS;
}
export async function setRestSeconds(sec) {
  await setMeta('restSeconds', Math.max(0, Math.min(900, Math.round(sec))));
}

/** Verbleibende Pause in ms (negativ = vorbei) oder null, wenn keine Pause läuft. */
export function restRemaining(workout) {
  if (!workout || !workout.restEndsAt) return null;
  return Date.parse(workout.restEndsAt) - Date.now();
}

export function elapsed(workout) {
  const end = workout.finishedAt ? new Date(workout.finishedAt) : new Date();
  return end - new Date(workout.startedAt);
}
