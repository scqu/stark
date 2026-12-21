// Export, Import und Backup-Erinnerung.

import { exportAll, importAll, getMeta, setMeta, now, toRangeValue, cleanPlanSet } from './db.js';
import { APP_VERSION } from './core.js';

export const BACKUP_FORMAT = 'stark-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const REMINDER_DAYS = 6; // Hinweis, wenn in den letzten 6 Tagen kein Backup gemacht wurde

/** Datenarten, die einzeln gesichert werden können (Reihenfolge = Anzeige). */
export const BACKUP_TYPES = [
  { key: 'exercises', label: 'Übungen', slug: 'uebungen' },
  { key: 'plans', label: 'Trainingspläne', slug: 'plaene' },
  { key: 'workouts', label: 'Trainings (Verlauf)', slug: 'trainings' },
  { key: 'suggestions', label: 'Vorschläge', slug: 'vorschlaege' },
];
export const ALL_TYPES = BACKUP_TYPES.map(t => t.key);

/** Pläne brauchen ihre Übungen, sonst gehen Planeinträge beim Import verloren. */
export function normalizeTypes(types) {
  const set = new Set((types || ALL_TYPES).filter(k => ALL_TYPES.includes(k)));
  if (set.has('plans')) set.add('exercises');
  return ALL_TYPES.filter(k => set.has(k));
}

/** Baut den Inhalt der Backup-Datei (optional nur ausgewählte Datenarten). */
export async function buildBackup(types = ALL_TYPES) {
  const include = normalizeTypes(types);
  const all = await exportAll();
  const data = {};
  for (const k of include) data[k] = all[k];
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    appVersion: APP_VERSION,
    exportedAt: now(),
    include,
    data,
  };
}

export function backupFileName(date = new Date(), include = ALL_TYPES) {
  const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const part = include.length === ALL_TYPES.length ? '' : '-' + BACKUP_TYPES.filter(t => include.includes(t.key)).map(t => t.slug).join('-');
  return `stark-backup-${d}${part}.json`;
}

export function backupToFile(backup) {
  const json = JSON.stringify(backup, null, 2);
  return new File([json], backupFileName(new Date(), backup.include || ALL_TYPES), { type: 'application/json' });
}

/**
 * Teilt die Datei über das iOS-Teilen-Menü, sonst Download.
 * Muss direkt im Klick-Handler aufgerufen werden (ohne vorheriges await),
 * sonst verweigert Safari das Teilen-Menü.
 * Ergebnis: 'shared' | 'downloaded' | 'cancelled'
 */
export async function deliverFile(file) {
  if (navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Stark-Backup' });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
      console.warn('Teilen fehlgeschlagen, nutze Download', err);
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}

export async function markBackupDone() {
  await setMeta('lastBackupAt', now());
}

// ---------- Validierung ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * Prüft und bereinigt eine Backup-Datei.
 * Gibt { data, warnings } zurück oder wirft einen Fehler mit deutscher Meldung.
 */
export function validateBackup(raw) {
  if (!isObj(raw)) throw new Error('Die Datei enthält kein gültiges Stark-Backup.');
  if (raw.format !== BACKUP_FORMAT) throw new Error('Die Datei ist kein Stark-Backup.');
  if (!isNum(raw.formatVersion) || raw.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new Error('Das Backup stammt aus einer neueren App-Version. Bitte zuerst die App aktualisieren.');
  }
  const src = raw.data;
  if (!isObj(src)) throw new Error('Im Backup fehlen die Daten.');
  // Teil-Backup: „include“ nennt die enthaltenen Datenarten; ältere Backups enthalten alle.
  const partial = Array.isArray(raw.include);
  const include = partial ? normalizeTypes(raw.include) : ALL_TYPES;
  if (!include.length) throw new Error('Das Backup enthält keine Daten.');
  const d = { ...src };
  for (const key of ['exercises', 'plans', 'suggestions']) {
    if (partial && !include.includes(key)) { d[key] = []; continue; }
    if (!Array.isArray(d[key])) throw new Error(`Im Backup fehlt die Liste „${key}“.`);
  }
  const warnings = [];
  const t = now();

  const exercises = d.exercises.map((e, i) => {
    if (!isObj(e) || !isStr(e.id) || !e.id || !isStr(e.name)) throw new Error(`Übung Nr. ${i + 1} ist ungültig.`);
    return {
      id: e.id, name: e.name, notes: isStr(e.notes) ? e.notes : '',
      createdAt: isStr(e.createdAt) ? e.createdAt : t, updatedAt: isStr(e.updatedAt) ? e.updatedAt : t,
    };
  });
  const exIds = new Set(exercises.map(e => e.id));
  if (exIds.size !== exercises.length) throw new Error('Das Backup enthält doppelte Übungs-IDs.');

  let dropped = 0;
  const plans = d.plans.map((p, i) => {
    if (!isObj(p) || !isStr(p.id) || !p.id || !isStr(p.name) || !Array.isArray(p.items)) {
      throw new Error(`Trainingsplan Nr. ${i + 1} ist ungültig.`);
    }
    const items = [];
    for (const it of p.items) {
      if (!isObj(it) || !isStr(it.exerciseId) || !Array.isArray(it.sets)) throw new Error(`Plan „${p.name}“ enthält einen ungültigen Eintrag.`);
      if (!exIds.has(it.exerciseId)) { dropped++; continue; }
      const sets = it.sets.map(s => {
        if (!isObj(s) || !isNum(s.weight) || !isNum(s.reps) || s.weight < 0 || s.reps < 0) {
          throw new Error(`Plan „${p.name}“ enthält einen ungültigen Satz.`);
        }
        if (it.timed === true && !(isNum(s.seconds) && s.seconds > 0)) throw new Error(`Plan „${p.name}“ enthält einen ungültigen Satz.`);
        return cleanPlanSet(s, it.timed === true);
      });
      items.push({
        id: isStr(it.id) && it.id ? it.id : `pi_${Math.random().toString(36).slice(2, 14)}`, exerciseId: it.exerciseId, sets,
        repMin: it.timed === true ? null : toRangeValue(it.repMin), repMax: it.timed === true ? null : toRangeValue(it.repMax),
        ...(it.timed === true ? { timed: true } : {}),
      });
    }
    return {
      id: p.id, name: p.name, items,
      ...(isNum(p.order) ? { order: p.order } : {}),
      ...(p.hidden === true ? { hidden: true } : {}),
      ...(p.mobility === true ? { mobility: true } : {}),
      createdAt: isStr(p.createdAt) ? p.createdAt : t, updatedAt: isStr(p.updatedAt) ? p.updatedAt : t,
    };
  });
  if (dropped) warnings.push(`${dropped} Planeintrag/-einträge verweisen auf fehlende Übungen und werden übersprungen.`);

  const suggestions = d.suggestions.map((s, i) => {
    if (!isObj(s) || !isStr(s.id) || !s.id || !isStr(s.text)) throw new Error(`Vorschlag Nr. ${i + 1} ist ungültig.`);
    const ctx = isObj(s.context) ? s.context : {};
    return {
      id: s.id,
      createdAt: isStr(s.createdAt) ? s.createdAt : t,
      context: { screen: isStr(ctx.screen) ? ctx.screen : '–', route: isStr(ctx.route) ? ctx.route : '', details: isStr(ctx.details) ? ctx.details : '' },
      text: s.text,
      status: s.status === 'done' ? 'done' : 'open',
      doneAt: isStr(s.doneAt) ? s.doneAt : null,
      appVersion: isStr(s.appVersion) ? s.appVersion : undefined,
    };
  });

  // Trainings: nur beendete und gültige übernehmen. Ein Training, das beim Backup gerade lief,
  // würde sonst als „läuft noch“ zurückkommen (womöglich neben dem aktuell laufenden).
  let skippedActive = 0, skippedInvalid = 0;
  const workouts = [];
  for (const w of Array.isArray(d.workouts) ? d.workouts : []) {
    if (isObj(w) && w.status === 'active') { skippedActive++; continue; }
    const clean = cleanWorkout(w);
    if (clean) workouts.push(clean); else skippedInvalid++;
  }
  if (skippedActive) warnings.push(`${skippedActive === 1 ? 'Ein Training lief' : `${skippedActive} Trainings liefen`} beim Backup noch und ${skippedActive === 1 ? 'wird' : 'werden'} ausgelassen.`);
  if (skippedInvalid) warnings.push(`${skippedInvalid === 1 ? 'Ein Training ist' : `${skippedInvalid} Trainings sind`} ungültig und ${skippedInvalid === 1 ? 'wird' : 'werden'} übersprungen.`);

  return { data: { exercises, plans, suggestions, workouts }, include, warnings };
}

const isTime = (v) => isStr(v) && !Number.isNaN(Date.parse(v));

/** Prüft ein beendetes Training aus einem Backup. Gibt es bereinigt zurück oder null. */
function cleanWorkout(w) {
  if (!isObj(w) || !isStr(w.id) || !w.id || w.status !== 'finished') return null;
  if (!isTime(w.startedAt) || !Array.isArray(w.entries)) return null;
  const entries = [];
  for (const e of w.entries) {
    if (!isObj(e) || !isStr(e.exerciseId) || !Array.isArray(e.sets)) return null;
    const sets = [];
    for (const st of e.sets) {
      if (!isObj(st) || !isNum(st.weight) || !isNum(st.reps) || st.weight < 0 || st.reps < 0) return null;
      sets.push({
        weight: st.weight, reps: Math.round(st.reps), done: st.done === true,
        targetWeight: isNum(st.targetWeight) ? st.targetWeight : null,
        targetReps: isNum(st.targetReps) ? st.targetReps : null,
        ...(isNum(st.seconds) && st.seconds > 0 ? { seconds: Math.round(st.seconds), targetSeconds: isNum(st.targetSeconds) ? st.targetSeconds : null } : {}),
      });
    }
    entries.push({
      ...e,
      id: isStr(e.id) && e.id ? e.id : `we_${Math.random().toString(36).slice(2, 14)}`,
      planItemId: isStr(e.planItemId) ? e.planItemId : null,
      exerciseName: isStr(e.exerciseName) ? e.exerciseName : 'Übung',
      sets,
    });
  }
  return {
    ...w,
    planId: isStr(w.planId) ? w.planId : null,
    planName: isStr(w.planName) ? w.planName : 'Training',
    finishedAt: isTime(w.finishedAt) ? w.finishedAt : w.startedAt,
    restEndsAt: null,
    countdown: null,
    entries,
  };
}

export async function readBackupFile(file) {
  let text;
  try { text = await file.text(); } catch { throw new Error('Die Datei konnte nicht gelesen werden.'); }
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('Die Datei ist kein gültiges JSON.'); }
  return validateBackup(raw);
}

/** Ersetzen betrifft nur die Datenarten, die im Backup enthalten sind. */
export async function applyImport(data, mode, include = ALL_TYPES) {
  await importAll(data, mode, include);
}

// ---------- Erinnerung ----------

/** Liefert null oder { days, never } wenn eine Erinnerung angezeigt werden soll. */
export async function backupReminder() {
  const last = await getMeta('lastBackupAt');
  const ref = last || (await getMeta('firstUseAt'));
  if (!ref) return null;
  const age = Date.now() - new Date(ref).getTime();
  if (age <= REMINDER_DAYS * 86400000) return null;
  const days = Math.floor(age / 86400000);
  return { days, never: !last };
}
