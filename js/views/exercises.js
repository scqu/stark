// Übungen: Liste, Anlegen, Bearbeiten (mit Rekord und Fortschritt), Löschen nur im Debug-Modus.

import { setContext, setTitle, setSwitchTitle, navigate, isDebug, rerender, flushAll } from '../core.js';
import { get, put, listExercises, listPlans, saveExercise, plansUsingExercise, deleteExerciseCascade } from '../db.js';
import { esc, html, icons, toast, undoToast, confirmDialog, plural, formatKg } from '../ui.js';
import { listFinishedWorkouts } from '../workout.js';
import { progressFor } from '../records.js';

const shortDate = (iso) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' });
const setText = (s) => `${formatKg(s.weight)} kg × ${s.reps}`;

/** Kleine Kurve (statisches SVG) der Bestwerte je Training. */
function sparkline(points) {
  if (points.length < 2) return '';
  const W = 300, H = 64, P = 6;
  const vals = points.map(p => p.score);
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || 1;
  const xy = points.map((p, i) => [
    P + i * (W - 2 * P) / (points.length - 1),
    H - P - (p.score - min) / span * (H - 2 * P),
  ].map(v => Math.round(v * 10) / 10));
  const dots = xy.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3"/>`).join('');
  return `<svg class="progress-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf der Bestwerte"><polyline points="${xy.map(p => p.join(',')).join(' ')}"/>${dots}</svg>`;
}

export async function renderList(page) {
  setSwitchTitle('uebungen', 'Übungen');
  setContext('Übungen');
  const [exercises, plans] = await Promise.all([listExercises(), listPlans()]);
  const usage = new Map();
  for (const p of plans) {
    for (const id of new Set(p.items.map(i => i.exerciseId))) usage.set(id, (usage.get(id) || 0) + 1);
  }

  // Neue Übungen nur im Debug-Modus (Einstellungen)
  if (isDebug()) {
    page.appendChild(html(`
      <div class="toolbar">
        <a class="btn" href="#/uebungen/neu" data-action="new-exercise">${icons.plus}<span>Neue Übung</span></a>
      </div>`));
  }

  if (!exercises.length) {
    page.appendChild(html(`
      <div class="empty">
        <strong>Noch keine Übungen</strong>
        ${isDebug() ? 'Lege deine erste Übung an, z. B. „Bankdrücken“.' : 'Neue Übungen legst du im Debug-Modus an (Einstellungen) oder importierst sie.'}
      </div>`));
    return;
  }

  if (exercises.length > 8) {
    const search = html(`<input class="input search" type="search" placeholder="Übung suchen" aria-label="Übung suchen" autocomplete="off">`);
    page.appendChild(search);
    search.addEventListener('input', () => {
      const q = search.value.trim().toLocaleLowerCase('de');
      page.querySelectorAll('[data-exercise-id]').forEach(li => {
        li.hidden = q && !li.dataset.name.includes(q);
      });
    });
  }

  const list = html('<ul class="list" id="exercise-list"></ul>');
  for (const ex of exercises) {
    const n = usage.get(ex.id) || 0;
    const note = ex.notes.trim().split('\n')[0];
    const sub = [n ? `in ${plural(n, 'Plan', 'Plänen')}` : '', note].filter(Boolean).join(' · ');
    list.appendChild(html(`
      <li data-exercise-id="${esc(ex.id)}" data-name="${esc(ex.name.toLocaleLowerCase('de'))}">
        <a class="list-item" href="#/uebungen/${esc(ex.id)}">
          <div class="grow">
            <div class="title">${esc(ex.name)}</div>
            ${sub ? `<div class="sub">${esc(sub)}</div>` : ''}
          </div>
          ${icons.chevron}
        </a>
      </li>`));
  }
  page.appendChild(list);
  page.appendChild(html(`<p class="muted small mt" style="text-align:center">${plural(exercises.length, 'Übung', 'Übungen')}</p>`));
}

export async function renderEdit(page, [id]) {
  const isNew = !id;
  if (isNew && !isDebug()) {
    setTitle('Neue Übung');
    setContext('Neue Übung', 'nur im Debug-Modus');
    page.appendChild(html('<div class="empty"><strong>Nur im Debug-Modus</strong>Neue Übungen kannst du anlegen, wenn der Debug-Modus in den Einstellungen an ist.</div>'));
    return;
  }
  let ex = null;
  if (!isNew) {
    ex = await get('exercises', id);
    if (!ex) {
      setTitle('Übung');
      setContext('Übung', 'nicht gefunden');
      page.appendChild(html('<div class="empty"><strong>Übung nicht gefunden</strong>Sie wurde vielleicht gelöscht.</div>'));
      return;
    }
  }
  setTitle(isNew ? 'Neue Übung' : 'Übung bearbeiten');
  setContext(isNew ? 'Neue Übung' : 'Übung bearbeiten', isNew ? '' : `Übung „${ex.name}“`);

  const form = html(`
    <form class="exercise-form" autocomplete="off" novalidate>
      <div class="field">
        <label for="ex-name">Name</label>
        <input id="ex-name" name="name" class="input" type="text" required maxlength="100"
          enterkeyhint="next" placeholder="z. B. Kniebeuge" value="${esc(ex ? ex.name : '')}">
      </div>
      <div class="field">
        <label for="ex-notes">Notizen</label>
        <textarea id="ex-notes" name="notes" class="textarea" maxlength="5000"
          placeholder="Ausführung, Einstellungen am Gerät, Hinweise …">${esc(ex ? ex.notes : '')}</textarea>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn block">Speichern</button>
        ${isNew || !isDebug() ? '' : `<button type="button" class="btn block danger-outline" data-action="delete">${icons.trash}<span>Übung löschen</span></button>`}
      </div>
    </form>`);
  page.appendChild(form);

  // Verknüpfung zum letzten Training im Verlauf, in dem die Übung vorkam
  if (!isNew) {
    const finished = await listFinishedWorkouts();
    const last = finished.find(w => w.entries.some(en => en.exerciseId === ex.id));
    if (last) {
      const date = new Date(last.startedAt).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
      form.querySelector('.form-actions').before(html(`
        <div class="field">
          <span class="label">Zuletzt trainiert</span>
          <a class="list-item last-workout" href="#/verlauf/${esc(last.id)}" data-action="last-workout">
            <div class="grow">
              <div class="title">${esc(last.planName || 'Training')}</div>
              <div class="sub">${esc(date)}</div>
            </div>
            ${icons.chevron}
          </a>
        </div>`));
    }

    // Rekord und Fortschritt (bester Satz je Training)
    const progress = progressFor(ex.id, finished);
    const rec = ex.record;
    const recent = progress.slice(-30).reverse();
    form.querySelector('.form-actions').before(html(`
      <div class="field" data-progress-section>
        <span class="label">Rekord</span>
        ${rec
          ? `<div class="record-card" data-record>
              <div class="record-value">${esc(setText(rec))}</div>
              <div class="sub">am ${esc(shortDate(rec.date))} · ≈ ${esc(formatKg(rec.score))} kg Maximalkraft (1 Wdh.)</div>
            </div>`
          : '<div class="muted small" data-record>Noch kein Rekord – er entsteht aus deinen erledigten Sätzen im Training.</div>'}
        ${progress.length ? `
          <span class="label mt">Fortschritt</span>
          ${sparkline(progress.slice(-30))}
          <ul class="progress-list" data-progress-list>
            ${recent.map(p => `
              <li><a href="#/verlauf/${esc(p.workoutId)}">
                <span class="date">${esc(shortDate(p.date))}</span>
                <span class="best">${esc(setText(p))}</span>
                <span class="score">≈ ${esc(formatKg(p.score))} kg</span>
              </a></li>`).join('')}
          </ul>` : ''}
      </div>`));
  }

  const nameInput = form.querySelector('#ex-name');
  if (isNew) setTimeout(() => nameInput.focus(), 50);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = nameInput.value.trim();
    if (!name) { toast('Bitte einen Namen eingeben'); nameInput.focus(); return; }
    await saveExercise({ ...(ex || {}), name, notes: form.querySelector('#ex-notes').value });
    toast(isNew ? 'Übung angelegt' : 'Gespeichert');
    navigate('#/uebungen', { replace: true });
  });

  form.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
    if (await deleteExerciseWithWarning(ex)) navigate('#/uebungen', { replace: true });
  });
}

/** Löscht eine Übung nach Bestätigung. Warnt, wenn sie in Plänen vorkommt. */
export async function deleteExerciseWithWarning(ex) {
  const usage = await plansUsingExercise(ex.id);
  let ok;
  if (usage.length) {
    const names = usage.map(u => `• ${u.plan.name}${u.count > 1 ? ` (${u.count}×)` : ''}`).join('\n');
    ok = await confirmDialog({
      title: 'Übung wird in Plänen verwendet',
      message: `„${ex.name}“ kommt in ${plural(usage.length, 'Trainingsplan', 'Trainingsplänen')} vor:\n${names}\n\nBeim Löschen wird sie auch dort entfernt.`,
      confirmLabel: 'Trotzdem löschen',
      danger: true,
    });
  } else {
    ok = await confirmDialog({
      title: 'Übung löschen?',
      message: `„${ex.name}“ wird endgültig gelöscht.`,
      confirmLabel: 'Löschen',
      danger: true,
    });
  }
  if (!ok) return false;
  const snapshot = await get('exercises', ex.id);
  const plansBefore = usage.map(u => u.plan);
  await deleteExerciseCascade(ex.id);
  undoToast(usage.length ? 'Übung gelöscht und aus Plänen entfernt' : 'Übung gelöscht', async () => {
    await flushAll();
    await put('exercises', snapshot);
    for (const p of plansBefore) await put('plans', p);
    rerender();
  });
  return true;
}
