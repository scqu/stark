// Rekorde und Fortschritt pro Übung – berechnet aus den beendeten Trainings.
//
// Bewertung eines Satzes: geschätztes Maximalgewicht für 1 Wiederholung (Epley):
//   Gewicht × (1 + Wiederholungen / 30)
// So zählen Gewicht und Wiederholungen gemeinsam. Bei gleicher Bewertung gewinnt
// der Satz mit mehr Wiederholungen (wichtig für Übungen ohne Gewicht, z. B. Sit-ups).
//
// Der Rekord wird in der Übung gespeichert:
//   exercise.record = { weight, reps, score, date, workoutId }
// Er ist abgeleitet und wird nach Beenden, Löschen und Import neu berechnet.
// Trainings aus Plänen „Zählt nicht zum Wochenziel“ (mobility) zählen nicht mit.

import { openDB, getMeta, setMeta } from './db.js';

const RECORDS_VERSION = 1;

export function setScore(weight, reps) {
  if (!(reps > 0)) return 0;
  return Math.round(weight * (1 + reps / 30) * 10) / 10;
}

/** true, wenn Satz a besser ist als b. */
function better(a, b) {
  if (!b) return true;
  if (a.score !== b.score) return a.score > b.score;
  return a.reps > b.reps;
}

/** Bester erledigter Satz einer Übung in einem Training (oder null). */
export function bestSet(entry) {
  let best = null;
  for (const s of entry.sets) {
    if (!s.done || !(s.reps > 0)) continue;
    const cand = { weight: s.weight, reps: s.reps, score: setScore(s.weight, s.reps) };
    if (better(cand, best)) best = cand;
  }
  return best;
}

const byStart = (a, b) => a.startedAt.localeCompare(b.startedAt);
// Zählt für Rekorde und Fortschritt: beendet und kein Aufwärm-/Dehnplan
const counted = (workouts) => workouts.filter(x => x.status === 'finished' && !x.mobility).sort(byStart);

/**
 * Fortschritt einer Übung: bester Satz je Training, älteste zuerst.
 * [{ workoutId, date, planName, weight, reps, score }]
 */
export function progressFor(exerciseId, workouts) {
  const out = [];
  for (const w of counted(workouts)) {
    let best = null;
    for (const e of w.entries) {
      if (e.exerciseId !== exerciseId) continue;
      const b = bestSet(e);
      if (b && better(b, best)) best = b;
    }
    if (best) out.push({ workoutId: w.id, date: w.startedAt, planName: w.planName, ...best });
  }
  return out;
}

/** Rekorde aller Übungen aus den beendeten Trainings. Map exerciseId -> record */
export function computeRecords(workouts) {
  const records = new Map();
  for (const w of counted(workouts)) {
    for (const e of w.entries) {
      const b = bestSet(e);
      if (b && better(b, records.get(e.exerciseId))) {
        records.set(e.exerciseId, { ...b, date: w.startedAt, workoutId: w.id });
      }
    }
  }
  return records;
}

const sameRecord = (a, b) => (!a && !b) || (a && b && a.weight === b.weight && a.reps === b.reps && a.workoutId === b.workoutId);

/** Berechnet alle Rekorde neu und speichert geänderte in den Übungen (eine Transaktion). */
export async function refreshRecords() {
  const db = await openDB();
  const tx = db.transaction(['workouts', 'exercises'], 'readwrite');
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  const getAllIn = (name) => new Promise((resolve, reject) => {
    const r = tx.objectStore(name).getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const [workouts, exercises] = await Promise.all([getAllIn('workouts'), getAllIn('exercises')]);
  const records = computeRecords(workouts);
  const store = tx.objectStore('exercises');
  for (const ex of exercises) {
    const rec = records.get(ex.id) || null;
    if (sameRecord(ex.record || null, rec)) continue;
    const next = { ...ex };
    if (rec) next.record = rec; else delete next.record;
    store.put(next);
  }
  await done;
  return records;
}

/** Einmalig nach dem Update: Rekorde aus dem bisherigen Verlauf nachtragen. */
export async function ensureRecords() {
  if ((await getMeta('recordsVersion')) === RECORDS_VERSION) return;
  await refreshRecords();
  await setMeta('recordsVersion', RECORDS_VERSION);
}

/**
 * Neue Rekorde im zeitlichen Verlauf: jedes Mal, wenn eine Übung ihren bisherigen
 * Bestwert übertrifft (das erste Training einer Übung zählt nicht). Neueste zuerst.
 * [{ exerciseId, exerciseName, weight, reps, score, date, workoutId }]
 */
export function recordEvents(workouts) {
  const best = new Map();
  const events = [];
  for (const w of counted(workouts)) {
    for (const e of w.entries) {
      const b = bestSet(e);
      if (!b) continue;
      const prev = best.get(e.exerciseId);
      if (prev && !better(b, prev)) continue;
      if (prev) events.push({ exerciseId: e.exerciseId, exerciseName: e.exerciseName, ...b, date: w.startedAt, workoutId: w.id });
      best.set(e.exerciseId, b);
    }
  }
  return events.reverse();
}
