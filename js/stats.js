// Wochenziel und Serie für die Startseite. Eine Woche läuft von Montag bis Sonntag (Ortszeit).

import { getMeta, setMeta } from './db.js';

export const DEFAULT_WEEKLY_GOAL = 3;
export const MAX_WEEKLY_GOAL = 14;

export async function getWeeklyGoal() {
  const v = await getMeta('weeklyGoal', DEFAULT_WEEKLY_GOAL);
  return Number.isInteger(v) && v >= 1 && v <= MAX_WEEKLY_GOAL ? v : DEFAULT_WEEKLY_GOAL;
}
export async function setWeeklyGoal(n) {
  await setMeta('weeklyGoal', Math.max(1, Math.min(MAX_WEEKLY_GOAL, Math.round(n))));
}

/** Montag 00:00 der Woche, in der d liegt (als Zeitstempel). */
export function weekStart(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x.getTime();
}

function prevWeek(ts) {
  const x = new Date(ts);
  x.setDate(x.getDate() - 7); // über setDate, damit die Zeitumstellung nicht stört
  return x.getTime();
}

/**
 * thisWeek: beendete Trainings in der laufenden Woche
 * streak:   Wochen in Folge mit erreichtem Ziel. Die laufende Woche zählt mit,
 *           sobald das Ziel erreicht ist; sonst beginnt die Zählung bei der Vorwoche.
 */
export function weekStats(finishedWorkouts, goal, now = new Date()) {
  const perWeek = new Map();
  for (const w of finishedWorkouts) {
    if (w.mobility) continue; // Aufwärmen/Dehnen zählt nicht zum Wochenziel
    const k = weekStart(w.startedAt);
    perWeek.set(k, (perWeek.get(k) || 0) + 1);
  }
  const current = weekStart(now);
  const thisWeek = perWeek.get(current) || 0;
  let streak = 0;
  let k = thisWeek >= goal ? current : prevWeek(current);
  while ((perWeek.get(k) || 0) >= goal) { streak++; k = prevWeek(k); }
  return { thisWeek, goal, streak, reached: thisWeek >= goal };
}
