// Verlauf: beendete Trainings mit Übungen und Werten. Einzelne Trainings sind löschbar.

import { setContext, setTitle, navigate } from '../core.js';
import { esc, html, formatKg, plural, icons, confirmDialog, toast } from '../ui.js';
import { listFinishedWorkouts, getWorkout, deleteWorkout, getActiveWorkout, elapsed, formatDuration } from '../workout.js';

function formatDay(w) {
  return new Date(w.startedAt).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}
function formatTime(iso) {
  return new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

/** Kurzfassung der erledigten Sätze, z. B. "3 × 10 · 60 kg" oder "60 kg × 10, 62,5 kg × 8". */
export function setsLine(sets) {
  const done = sets.filter(s => s.done);
  const missed = sets.length - done.length;
  let text;
  if (!done.length) text = 'nicht gemacht';
  else if (done.every(s => s.weight === done[0].weight && s.reps === done[0].reps)) {
    text = `${done.length} × ${done[0].reps} Wdh. · ${formatKg(done[0].weight)} kg`;
  } else {
    text = done.map(s => `${formatKg(s.weight)} kg × ${s.reps}`).join(', ');
  }
  if (done.length && missed) text += ` (${missed} nicht gemacht)`;
  return text;
}

export async function renderHistory(page) {
  setTitle('Verlauf');
  setContext('Verlauf');
  const [workouts, active] = await Promise.all([listFinishedWorkouts(), getActiveWorkout()]);

  if (active) {
    page.appendChild(html(`
      <a class="notice info" href="#/training">
        ${icons.play}
        <span><strong>Training läuft</strong>„${esc(active.planName)}“ seit ${formatDuration(elapsed(active))}. Es erscheint hier, sobald du es beendest.</span>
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

  const list = html('<div class="history-list" id="history-list"></div>');
  for (const w of workouts) {
    list.appendChild(html(`
      <a class="card history-card" href="#/verlauf/${esc(w.id)}" data-workout-id="${esc(w.id)}">
        <div class="history-head">
          <div class="grow">
            <div class="title">${esc(w.planName)}</div>
            <div class="sub">${esc(formatDay(w))} · ${esc(formatTime(w.startedAt))} Uhr · ${esc(formatDuration(elapsed(w)))}</div>
          </div>
          ${icons.chevron}
        </div>
        <ul class="history-exercises">
          ${w.entries.map(e => `<li><span class="ex-name">${esc(e.exerciseName)}</span><span class="ex-sets">${esc(setsLine(e.sets))}</span></li>`).join('')}
        </ul>
      </a>`));
  }
  page.appendChild(list);
  page.appendChild(html(`<p class="muted small mt" style="text-align:center">${plural(workouts.length, 'Training', 'Trainings')}</p>`));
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

  page.appendChild(html(`
    <div class="card workout-head">
      <div class="grow">
        <div class="label">${esc(formatDay(w))}</div>
        <div class="workout-plan">${esc(w.planName)}</div>
        <div class="sub">${esc(formatTime(w.startedAt))}–${esc(formatTime(w.finishedAt))} Uhr · ${done} von ${plural(total, 'Satz', 'Sätzen')} erledigt</div>
      </div>
      <div class="workout-timer">${esc(formatDuration(elapsed(w)))}</div>
    </div>`));

  for (const e of w.entries) {
    const rows = e.sets.map((s, i) => {
      const target = s.targetWeight !== null && s.targetWeight !== undefined
        ? `<span class="target">Soll ${esc(formatKg(s.targetWeight))} × ${esc(s.targetReps)}</span>` : '';
      return `
        <div class="history-set ${s.done ? 'done' : 'missed'}">
          <span class="set-no">${i + 1}</span>
          <span class="vals">${esc(formatKg(s.weight))} kg × ${esc(s.reps)} ${target}</span>
          <span class="state">${s.done ? icons.check : 'nicht gemacht'}</span>
        </div>`;
    }).join('');
    page.appendChild(html(`
      <div class="card history-entry">
        <div class="title">${esc(e.exerciseName)}</div>
        <div class="history-sets">${rows}</div>
      </div>`));
  }

  const del = html(`
    <div class="stack mt-lg">
      <button type="button" class="btn block danger-outline" data-action="delete-workout">${icons.trash}<span>Training löschen</span></button>
    </div>`);
  page.appendChild(del);
  del.querySelector('button').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Training löschen?',
      message: `Das Training „${w.planName}“ vom ${formatDay(w)} wird endgültig aus dem Verlauf gelöscht. Die Sollwerte im Plan bleiben unverändert.`,
      confirmLabel: 'Löschen', danger: true,
    });
    if (!ok) return;
    await deleteWorkout(w.id);
    toast('Training gelöscht');
    navigate('#/verlauf', { replace: true });
  });
}
