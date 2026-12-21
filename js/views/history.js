// Verlauf: beendete Trainings. Liste nur mit Titel, Datum und bewegtem Gewicht;
// Übungen und Werte erst in der Detailansicht. Löschen nur im Debug-Modus.
// Trainings aus Plänen „Zählt nicht zum Wochenziel“ (Aufwärmen/Dehnen) stehen grau in der Liste.

import { setContext, setTitle, navigate, isDebug, rerender } from '../core.js';
import { esc, html, formatKg, formatSeconds, plural, icons, confirmDialog, undoToast } from '../ui.js';
import { get, put, getAll } from '../db.js';
import { refreshRecords, bestSet } from '../records.js';
import { listFinishedWorkouts, getWorkout, deleteWorkout, getActiveWorkout, elapsed, formatDuration, workoutVolume } from '../workout.js';

function formatDay(w) {
  return new Date(w.startedAt).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}
function formatTime(iso) {
  return new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

export async function renderHistory(page) {
  setTitle('Verlauf');
  setContext('Verlauf');
  const [workouts, active] = await Promise.all([listFinishedWorkouts(), getActiveWorkout()]);

  if (active) {
    page.appendChild(html(`
      <a class="notice info" href="#/training">
        ${icons.play}
        <span><strong>Training läuft</strong>„${esc(active.planName)}“ läuft seit ${esc(formatTime(active.startedAt))} Uhr. Es erscheint hier, sobald du es beendest.</span>
      </a>`));
  }

  if (!workouts.length) {
    page.appendChild(html(`
      <div class="empty">
        <strong>Noch kein Verlauf</strong>
        Starte ein Training über den Play-Button bei einem Plan. Beendete Trainings erscheinen hier.
      </div>`));
    return;
  }

  const debug = isDebug();
  const list = html('<div class="history-list" id="history-list"></div>');
  let totalVolume = 0, mobilityCount = 0;
  for (const w of workouts) {
    const volume = workoutVolume(w);
    totalVolume += volume;
    if (w.mobility) mobilityCount++;
    list.appendChild(html(`
      <div class="history-item${w.mobility ? ' mobility' : ''}" data-workout-id="${esc(w.id)}">
      <a class="card history-card" href="#/verlauf/${esc(w.id)}">
        <div class="history-head">
          <div class="grow">
            <div class="title">${esc(w.planName)}</div>
            <div class="sub">${esc(formatDay(w))} · ${esc(formatTime(w.startedAt))} Uhr · ${esc(formatDuration(elapsed(w)))}</div>
            ${volume ? `<div class="sub" data-volume>${esc(formatKg(volume))} kg bewegt</div>` : ''}
            ${w.mobility ? '<div class="sub mobility-tag">Mobilität · zählt nicht zum Wochenziel</div>' : ''}
          </div>
          ${icons.chevron}
        </div>
      </a>
      ${debug ? `<button type="button" class="icon-btn danger history-del" data-action="delete-workout" aria-label="Training „${esc(w.planName)}“ löschen">${icons.trash}</button>` : ''}
      </div>`));
  }
  page.appendChild(list);
  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action="delete-workout"]');
    if (!btn) return;
    const w = workouts.find(x => x.id === btn.closest('[data-workout-id]').dataset.workoutId);
    if (w && await confirmDelete(w)) rerender();
  });
  const trainings = workouts.length - mobilityCount;
  page.appendChild(html(`<p class="muted small mt" style="text-align:center" data-history-total>${plural(trainings, 'Training', 'Trainings')}${mobilityCount ? ` · ${mobilityCount} × Mobilität` : ''}${totalVolume ? ` · ${esc(formatKg(Math.round(totalVolume * 10) / 10))} kg bewegt` : ''}</p>`));
}

export async function renderHistoryDetail(page, [id]) {
  setTitle('Training');
  const w = await getWorkout(id);
  if (!w || w.status !== 'finished') {
    setContext('Verlauf › Training', 'nicht gefunden');
    page.appendChild(html('<div class="empty"><strong>Training nicht gefunden</strong></div>'));
    return;
  }
  setContext('Verlauf › Training', `Plan „${w.planName}“ vom ${formatDay(w)}`);
  const done = w.entries.reduce((n, e) => n + e.sets.filter(s => s.done).length, 0);
  const total = w.entries.reduce((n, e) => n + e.sets.length, 0);
  const volume = workoutVolume(w);
  // Rekorde, die in diesem Training aufgestellt wurden (und noch gelten)
  // (alle Übungen einmal laden statt jede einzeln)
  const records = new Map((await getAll('exercises'))
    .filter(ex => ex.record && ex.record.workoutId === w.id).map(ex => [ex.id, ex.record]));

  page.appendChild(html(`
    <div class="card workout-head">
      <div class="grow">
        <div class="label">${esc(formatDay(w))}${w.mobility ? ' · Mobilität' : ''}</div>
        <div class="workout-plan">${esc(w.planName)}</div>
        <div class="sub">${esc(formatTime(w.startedAt))}–${esc(formatTime(w.finishedAt))} Uhr · ${done} von ${plural(total, 'Satz', 'Sätzen')} erledigt${volume ? ` · ${esc(formatKg(volume))} kg bewegt` : ''}</div>
      </div>
      <div class="workout-timer">${esc(formatDuration(elapsed(w)))}</div>
    </div>`));

  // Knopf zum zugehörigen Plan (falls es ihn noch gibt)
  if (w.planId && await get('plans', w.planId)) {
    page.appendChild(html(`
      <div class="stack" style="margin-bottom:12px">
        <a class="btn secondary block" href="#/plaene/${esc(w.planId)}" data-action="open-plan">${icons.chevron}<span>Zum Plan</span></a>
      </div>`));
  }

  const shownRecord = new Set();
  for (const e of w.entries) {
    // Rekord-Satz markieren (nur einmal pro Übung)
    const rec = records.get(e.exerciseId);
    const best = rec && !shownRecord.has(e.exerciseId) ? bestSet(e) : null;
    let recordIdx = -1;
    if (best) {
      if (rec.weight === best.weight && rec.reps === best.reps) {
        recordIdx = e.sets.findIndex(s => s.done && s.weight === best.weight && s.reps === best.reps);
        shownRecord.add(e.exerciseId);
      }
    }
    const rows = e.sets.map((s, i) => {
      let vals, target;
      if (e.timed) {
        vals = formatSeconds(s.seconds);
        target = s.targetSeconds ? `<span class="target">Soll ${esc(formatSeconds(s.targetSeconds))}</span>` : '';
      } else {
        vals = `${formatKg(s.weight)} kg × ${s.reps}`;
        target = s.targetWeight !== null && s.targetWeight !== undefined
          ? `<span class="target">Soll ${esc(formatKg(s.targetWeight))} × ${esc(s.targetReps)}</span>` : '';
      }
      return `
        <div class="history-set ${s.done ? 'done' : 'missed'}">
          <span class="set-no">${i + 1}</span>
          <span class="vals">${esc(vals)} ${target}${i === recordIdx ? ' <span class="record-badge" data-record-badge>Rekord</span>' : ''}</span>
          <span class="state">${s.done ? icons.check : 'nicht gemacht'}</span>
        </div>`;
    }).join('');
    page.appendChild(html(`
      <div class="card history-entry">
        <div class="title">${esc(e.exerciseName)}</div>
        <div class="history-sets">${rows}</div>
      </div>`));
  }

  if (!isDebug()) return;
  const del = html(`
    <div class="stack mt-lg">
      <button type="button" class="btn block danger-outline" data-action="delete-workout">${icons.trash}<span>Training löschen</span></button>
    </div>`);
  page.appendChild(del);
  del.querySelector('button').addEventListener('click', async () => {
    if (await confirmDelete(w)) navigate('#/verlauf', { replace: true });
  });
}

async function confirmDelete(w) {
  const ok = await confirmDialog({
    title: 'Training löschen?',
    message: `Das Training „${w.planName}“ vom ${formatDay(w)} wird aus dem Verlauf gelöscht.${w.planId ? ' Die Sollwerte im Plan bleiben unverändert.' : ''}`,
    confirmLabel: 'Löschen', danger: true,
  });
  if (!ok) return false;
  await deleteWorkout(w.id);
  await refreshRecords();
  undoToast('Training gelöscht', async () => {
    await put('workouts', w);
    await refreshRecords();
    rerender();
  });
  return true;
}
