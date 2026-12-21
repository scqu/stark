// Start: Wochenziel mit Serie, letztes Training und die letzten neuen Rekorde.

import { setContext, setTitle } from '../core.js';
import { esc, html, icons, formatKg, plural } from '../ui.js';
import { getAll } from '../db.js';
import { listFinishedWorkouts, elapsed, formatDuration } from '../workout.js';
import { recordEvents } from '../records.js';
import { getWeeklyGoal, weekStats } from '../stats.js';
import { reminderNotice } from './common.js';

const day = (iso) => new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });

export async function renderStart(page) {
  setTitle(''); // Startseite ohne Titel und Schriftzug
  setContext('Start');
  const [notice, workouts, goal, exercises] = await Promise.all([reminderNotice(), listFinishedWorkouts(), getWeeklyGoal(), getAll('exercises')]);
  if (notice) page.appendChild(notice);
  page.appendChild(html(`
    <section class="hero hero-small">
      <svg class="hero-dumbbell" viewBox="0 0 400 180" role="img" aria-label="Hantel">
        <rect x="100" y="76" width="200" height="28" rx="8"/>
        <rect x="64" y="20" width="40" height="140" rx="16"/>
        <rect x="30" y="44" width="34" height="92" rx="13"/>
        <rect x="296" y="20" width="40" height="140" rx="16"/>
        <rect x="336" y="44" width="34" height="92" rx="13"/>
      </svg>
    </section>`));

  // ---------- Wochenziel mit Serie ----------
  const st = weekStats(workouts, goal);
  const pct = Math.min(100, Math.round(st.thisWeek / st.goal * 100));
  const streakText = st.streak
    ? `Serie: ${plural(st.streak, 'Woche', 'Wochen')} in Folge geschafft`
    : 'Noch keine Serie – erreiche dein Wochenziel';
  page.appendChild(html(`
    <a class="card start-card week-goal ${st.reached ? 'reached' : ''}" href="#/plaene" data-week-goal>
      <div class="start-label">Wochenziel</div>
      <div class="week-value"><strong data-week-count>${st.thisWeek}</strong> von ${plural(st.goal, 'Training', 'Trainings')} diese Woche</div>
      <div class="progress-track" role="progressbar" aria-label="Wochenziel" aria-valuemin="0" aria-valuemax="${st.goal}" aria-valuenow="${Math.min(st.thisWeek, st.goal)}">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>
      <div class="week-streak" data-streak>${esc(streakText)}</div>
    </a>`));

  // ---------- Letztes Training (ohne Aufwärmen/Dehnen) ----------
  const last = workouts.find(w => !w.mobility);
  page.appendChild(html(last ? `
    <a class="card start-card" href="#/verlauf/${esc(last.id)}" data-last-workout>
      <div class="start-label">Letztes Training</div>
      <div class="start-row">
        <div class="grow">
          <div class="title">${esc(last.planName)}</div>
          <div class="sub">${esc(day(last.startedAt))} · ${esc(formatDuration(elapsed(last)))}</div>
        </div>
        ${icons.chevron}
      </div>
    </a>` : `
    <div class="card start-card" data-last-workout>
      <div class="start-label">Letztes Training</div>
      <div class="sub">Noch kein Training. Starte eins über den Play-Button bei einem Plan.</div>
    </div>`));

  // ---------- Neue Rekorde (die letzten drei) ----------
  const names = new Map(exercises.map(e => [e.id, e.name]));
  const events = recordEvents(workouts).slice(0, 3);
  page.appendChild(html(`
    <div class="card start-card" data-recent-records>
      <div class="start-label">Neue Rekorde</div>
      ${events.length ? `<ul class="start-records">${events.map(ev => `
        <li><a href="#/uebungen/${esc(ev.exerciseId)}">
          <span class="grow"><span class="title">${esc(names.get(ev.exerciseId) || ev.exerciseName)}</span>
          <span class="sub">${esc(day(ev.date))}</span></span>
          <span class="rec">${esc(formatKg(ev.weight))} kg × ${esc(ev.reps)}</span>
        </a></li>`).join('')}</ul>`
        : '<div class="sub">Noch keine. Sobald du einen Bestwert übertriffst, steht er hier.</div>'}
    </div>`));
}
