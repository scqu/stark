// Aktives Training: Sätze abhaken, Werte anpassen, Übungen/Sätze ändern, Stoppuhr, Beenden.

import { setContext, setTitle, navigate, registerFlusher, onSecond, isDebug, rerender, flushAll } from '../core.js';
import { listExercises, saveExercise, get, getAll } from '../db.js';
import { esc, html, icons, toast, undoToast, confirmDialog, choiceDialog, promptDialog, openSheet, formatKg, parseKg, plural, repRangeHint, formatRepRange } from '../ui.js';
import { makeSortable } from '../sortable.js';
import { notesButtonHtml, notesBoxHtml, toggleNotes, bindNotesEditing } from './common.js';
import { getActiveWorkout, saveWorkout, finishWorkout, deleteWorkout, newEntry, elapsed, formatDuration, notifyWorkoutChanged, getRestSeconds, restRemaining, listFinishedWorkouts, workoutVolume } from '../workout.js';
import { refreshRecords } from '../records.js';

const WEIGHT_STEP = 0.5;

const countSets = (w) => w.entries.reduce((n, e) => n + e.sets.length, 0);
const countDone = (w) => w.entries.reduce((n, e) => n + e.sets.filter(s => s.done).length, 0);

const anyDone = (entry) => entry.sets.some(s => s.done);
const allDone = (entry) => entry.sets.length > 0 && entry.sets.every(s => s.done);

// Abgehakte Sätze bekommen keinen Hinweis mehr (Gewicht erhöhen/reduzieren gilt erst fürs nächste Mal).
const setHint = (set, entry) => (set.done ? '' : repRangeHint(set.reps, entry.repMin, entry.repMax));

function hintHtml(set, entry) {
  const hint = setHint(set, entry);
  return `<div class="set-hint" data-hint ${hint ? '' : 'hidden'}>${esc(hint)}</div>`;
}

function entrySummary(entry) {
  const done = entry.sets.filter(s => s.done).length;
  return `${done} von ${plural(entry.sets.length, 'Satz', 'Sätzen')} erledigt`;
}

export async function renderWorkout(page) {
  setTitle('Training');
  const [workout, exercises] = await Promise.all([getActiveWorkout(), listExercises()]);
  if (!workout) {
    setContext('Training', 'kein aktives Training');
    page.appendChild(html(`
      <div class="empty">
        <strong>Kein aktives Training</strong>
        Starte ein Training über den Play-Button bei einem Plan oder als freies Training.
        <div class="mt"><a class="btn" href="#/plaene">Zu den Plänen</a></div>
      </div>`));
    return;
  }
  const exById = new Map(exercises.map(e => [e.id, e]));

  // Werte vom letzten Mal (für „Letztes Mal“ unter jedem Satz). Bei einem Plan-Training
  // stammen sie aus dem letzten Training desselben Plans; nur Übungen, die dort noch nie
  // trainiert wurden, greifen auf das letzte Training der Übung zurück.
  const lastSets = new Map(); // exerciseId -> Sätze (beliebiges Training)
  const planLast = new Map(); // planItemId bzw. exerciseId -> Sätze (nur dieser Plan)
  for (const w of await listFinishedWorkouts()) { // neueste zuerst
    const samePlan = workout.planId && w.planId === workout.planId;
    for (const e of w.entries) {
      if (!lastSets.has(e.exerciseId)) lastSets.set(e.exerciseId, e.sets);
      if (!samePlan) continue;
      if (e.planItemId && !planLast.has(e.planItemId)) planLast.set(e.planItemId, e.sets);
      if (!planLast.has(e.exerciseId)) planLast.set(e.exerciseId, e.sets);
    }
  }
  const lastFor = (entry) => (entry.planItemId && planLast.get(entry.planItemId))
    || planLast.get(entry.exerciseId) || lastSets.get(entry.exerciseId) || [];
  const lastHtml = (entry, i) => {
    const s = lastFor(entry)[i];
    return s && s.done ? `<div class="set-last" data-last>Letztes Mal ${esc(formatKg(s.weight))} kg × ${esc(s.reps)}</div>` : '';
  };

  // Wiederholungsbereich aus dem Plan nachtragen (z. B. für Trainings, die vor dem Eintragen gestartet wurden)
  let rangeFilled = false;
  if (workout.planId && workout.entries.some(e => e.planItemId && !e.repMin && !e.repMax)) {
    const plan = await get('plans', workout.planId);
    const byItem = new Map((plan ? plan.items : []).map(i => [i.id, i]));
    for (const e of workout.entries) {
      const pi = byItem.get(e.planItemId);
      if (pi && !e.repMin && !e.repMax && (pi.repMin || pi.repMax)) {
        e.repMin = pi.repMin || null;
        e.repMax = pi.repMax || null;
        rangeFilled = true;
      }
    }
  }

  const free = !!workout.free;
  const updateContext = () => setContext('Training', `${free ? 'Freies Training' : `Plan „${workout.planName}“`} (${plural(workout.entries.length, 'Übung', 'Übungen')}, ${countDone(workout)}/${countSets(workout)} Sätze erledigt)`);
  updateContext();

  // ---------- Speichern: sofort (leicht verzögert) bei jeder Änderung ----------
  let saveTimer = null;
  let dirty = false;
  let finished = false;
  const saveNow = async () => {
    clearTimeout(saveTimer);
    if (!dirty || finished) return;
    dirty = false;
    await saveWorkout(workout);
  };
  const scheduleSave = (delay = 250) => {
    dirty = true;
    updateContext();
    updateProgress();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, delay);
  };
  const unregister = registerFlusher(saveNow);

  // ---------- Kopf: Plan, Stoppuhr, Fortschritt ----------
  const head = html(`
    <div class="workout-sticky">
      <div class="card workout-head">
        <div class="grow">
          <div class="label">Training</div>
          <div class="workout-plan">${esc(workout.planName)}</div>
          <div class="progress" role="progressbar" aria-label="Erledigte Sätze" aria-valuemin="0" data-progressbar>
            <div class="progress-track"><div class="progress-fill" data-progress-fill></div></div>
            <div class="progress-label"><span data-progress></span><span class="pct" data-progress-pct></span></div>
          </div>
        </div>
        <div class="workout-timer" data-timer aria-label="Trainingsdauer">${formatDuration(elapsed(workout))}</div>
      </div>
      <div class="rest-bar" data-rest hidden role="timer" aria-live="polite">
        <span class="rest-text" data-rest-text></span>
        <div class="rest-actions">
          <button type="button" class="btn ghost rest-adjust" data-action="rest-minus" aria-label="Pause um 15 Sekunden verkürzen">−15</button>
          <button type="button" class="btn ghost rest-skip" data-action="skip-rest">Überspringen</button>
          <button type="button" class="btn ghost rest-adjust" data-action="rest-plus" aria-label="Pause um 15 Sekunden verlängern">+15</button>
        </div>
      </div>
    </div>`);
  page.appendChild(head);
  const timerEl = head.querySelector('[data-timer]');
  const progressEl = head.querySelector('[data-progress]');
  // ---------- Pausentimer (feste Endzeit im Training gespeichert) ----------
  const restSeconds = await getRestSeconds();
  const restEl = head.querySelector('[data-rest]');
  const restText = head.querySelector('[data-rest-text]');
  let audio = null;      // AudioContext, erst nach einem Tippen erlaubt (iOS)
  let wakeLock = null;   // Bildschirm während der Pause anlassen
  let alerted = restRemaining(workout) !== null && restRemaining(workout) <= 0; // schon vorbei beim Öffnen: kein Ton

  const unlockAudio = () => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!audio && Ctx) audio = new Ctx();
      if (audio && audio.state === 'suspended') audio.resume();
    } catch { audio = null; }
  };
  const beep = () => {
    if (!audio) return;
    const t0 = audio.currentTime;
    for (let i = 0; i < 3; i++) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.25, t0 + i * 0.3);
      gain.gain.setValueAtTime(0, t0 + i * 0.3 + 0.18);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + i * 0.3);
      osc.stop(t0 + i * 0.3 + 0.2);
    }
  };
  const keepAwake = async (on) => {
    try {
      if (on && !wakeLock && navigator.wakeLock && document.visibilityState === 'visible') {
        wakeLock = 'pending'; // verhindert doppelte Anfragen im Sekundentakt
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock && wakeLock !== 'pending') {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch { wakeLock = null; }
  };

  function updateRest() {
    const left = restRemaining(workout);
    if (left === null || left < -60000) {
      // keine Pause oder seit über einer Minute vorbei: ausblenden
      if (workout.restEndsAt && left !== null) { workout.restEndsAt = null; scheduleSave(); }
      restEl.hidden = true;
      keepAwake(false);
      return;
    }
    restEl.hidden = false;
    if (left > 0) {
      restEl.classList.remove('rest-over');
      restText.textContent = `Pause ${formatDuration(left + 999)}`;
      keepAwake(true);
    } else {
      restEl.classList.add('rest-over');
      restText.textContent = 'Pause vorbei – nächster Satz!';
      if (!alerted) { alerted = true; beep(); }
      keepAwake(false);
    }
  }
  function startRest() {
    if (!restSeconds || countDone(workout) === countSets(workout)) return;
    workout.restEndsAt = new Date(Date.now() + restSeconds * 1000).toISOString();
    alerted = false;
    updateRest();
  }
  function stopRest() {
    workout.restEndsAt = null;
    updateRest();
  }
  head.querySelector('[data-action="skip-rest"]').addEventListener('click', () => { stopRest(); scheduleSave(0); });
  // ±15 s: verschiebt die gespeicherte Endzeit (auch nach Ablauf: +15 startet eine kurze Pause neu)
  const adjustRest = (sec) => {
    const left = restRemaining(workout);
    if (left === null) return;
    const end = (left > 0 ? Date.parse(workout.restEndsAt) : Date.now()) + sec * 1000;
    if (end <= Date.now()) { stopRest(); scheduleSave(0); return; }
    workout.restEndsAt = new Date(end).toISOString();
    alerted = false;
    updateRest();
    scheduleSave(0);
  };
  head.querySelector('[data-action="rest-minus"]').addEventListener('click', () => adjustRest(-15));
  head.querySelector('[data-action="rest-plus"]').addEventListener('click', () => { unlockAudio(); adjustRest(15); });
  updateRest();

  const stopTick = onSecond(() => {
    timerEl.textContent = formatDuration(elapsed(workout));
    if (workout.restEndsAt) updateRest();
  });
  function updateProgress() {
    const done = countDone(workout), total = countSets(workout);
    const pct = total ? Math.round(done / total * 100) : 0;
    progressEl.textContent = `${done} von ${plural(total, 'Satz', 'Sätzen')} erledigt`;
    head.querySelector('[data-progress-pct]').textContent = `${pct} %`;
    head.querySelector('[data-progress-fill]').style.width = pct + '%';
    const bar = head.querySelector('[data-progressbar]');
    bar.setAttribute('aria-valuemax', String(total));
    bar.setAttribute('aria-valuenow', String(done));
  }
  updateProgress();

  page.appendChild(html('<h3 class="section-title">Übungen</h3>'));
  const listEl = html('<ul class="plan-items workout-entries no-reorder" id="workout-entries"></ul>');
  page.appendChild(listEl);
  page.appendChild(html(`
    <div class="stack mt">
      <button type="button" class="btn secondary block" data-action="add-entry">${icons.plus}<span>Übung hinzufügen</span></button>
      <button type="button" class="btn secondary block" data-action="toggle-reorder" aria-pressed="false">${icons.grip}<span>Reihenfolge ändern</span></button>
    </div>`));
  // Verschiebemodus: Griffe nur nach Tippen auf den Knopf, Sätze dabei eingeklappt
  const reorderBtn = page.querySelector('[data-action="toggle-reorder"]');
  reorderBtn.addEventListener('click', () => {
    const on = listEl.classList.toggle('no-reorder') === false;
    listEl.classList.toggle('reorder', on);
    reorderBtn.setAttribute('aria-pressed', String(on));
    reorderBtn.querySelector('span').textContent = on ? 'Fertig' : 'Reihenfolge ändern';
  });
  page.appendChild(html(`
    <div class="stack mt-lg">
      <button type="button" class="btn block" data-action="finish">${icons.check}<span>Training beenden</span></button>
      <p class="muted small" style="margin:0;text-align:center">Alles wird automatisch gespeichert, auch wenn du die App schließt.</p>
    </div>`));

  function entryHtml(entry) {
    const rows = entry.sets.map((s, i) => `
      <div class="set-row workout-set ${s.done ? 'done' : ''}" data-set-index="${i}">
        <span class="set-no">${i + 1}</span>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="weight-minus" aria-label="Gewicht Satz ${i + 1} verringern">−</button>
          <input class="num-input" data-field="weight" type="text" inputmode="decimal" autocomplete="off"
            value="${esc(formatKg(s.weight))}" aria-label="Gewicht Satz ${i + 1} in kg">
          <button type="button" class="step-btn" data-action="weight-plus" aria-label="Gewicht Satz ${i + 1} erhöhen">+</button>
        </div>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="reps-minus" aria-label="Wiederholungen Satz ${i + 1} verringern">−</button>
          <input class="num-input" data-field="reps" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off"
            value="${esc(s.reps)}" aria-label="Wiederholungen Satz ${i + 1}">
          <button type="button" class="step-btn" data-action="reps-plus" aria-label="Wiederholungen Satz ${i + 1} erhöhen">+</button>
        </div>
        <button type="button" class="check-btn" data-action="toggle-done" aria-pressed="${s.done}"
          aria-label="Satz ${i + 1} ${s.done ? 'nicht mehr ' : ''}abhaken">${icons.check}</button>
        ${hintHtml(s, entry)}
        ${lastHtml(entry, i)}
      </div>`).join('');
    const range = formatRepRange(entry.repMin, entry.repMax);
    const ex = exById.get(entry.exerciseId);
    return `
      <li class="plan-item ${entry.collapsed ? 'collapsed' : ''} ${allDone(entry) ? 'all-done' : ''}" data-sort-id="${esc(entry.id)}" data-entry-id="${esc(entry.id)}">
        <div class="plan-item-head">
          <button type="button" class="drag-handle" aria-label="${esc(entry.exerciseName)} verschieben">${icons.grip}</button>
          <button type="button" class="collapse-btn" data-action="toggle-collapse" aria-expanded="${!entry.collapsed}"
            aria-label="${esc(entry.exerciseName)} ein- oder ausklappen">
            <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
            <span class="grow">
              <span class="title" style="display:block">${esc(entry.exerciseName)}</span>
              ${range ? `<span class="range-line" data-range-line>Wdh.-Bereich ${esc(range)}</span>` : ''}
              <span class="sub" style="display:block" data-summary>${esc(entrySummary(entry))}</span>
            </span>
          </button>
          ${ex ? notesButtonHtml(entry.exerciseName) : ''}
          <button type="button" class="icon-btn danger" data-action="remove-entry" ${anyDone(entry) ? 'hidden' : ''} aria-label="${esc(entry.exerciseName)} aus dem Training entfernen">${icons.trash}</button>
        </div>
        ${ex ? notesBoxHtml(ex.id, ex.notes) : ''}
        <div class="plan-item-body">
          ${range ? `<div class="range-line body-range">Wdh.-Bereich ${esc(range)}</div>` : (free ? '' : '<div class="body-range muted small">Kein Wdh.-Bereich – im Plan eintragen</div>')}
          <div class="sets-count">
            <span class="label">Sätze</span>
            <div class="stepper">
              <button type="button" class="step-btn" data-action="sets-minus" aria-label="Letzten Satz entfernen">−</button>
              <span class="value">${entry.sets.length}</span>
              <button type="button" class="step-btn" data-action="sets-plus" aria-label="Satz hinzufügen">+</button>
            </div>
          </div>
          <div class="sets-table">
            <div class="set-head workout-set"><span>Satz</span><span>Gewicht (kg)</span><span>Wdh.</span><span>Erl.</span></div>
            ${rows}
          </div>
        </div>
      </li>`;
  }

  function renderEntries() {
    listEl.innerHTML = workout.entries.length
      ? workout.entries.map(entryHtml).join('')
      : `<li class="empty" style="padding:24px 8px">${free ? 'Wähle deine Übungen mit „Übung hinzufügen“.' : 'Keine Übungen im Training.'}</li>`;
  }
  renderEntries();
  if (rangeFilled) scheduleSave(0);

  const rerenderEntry = (entry) => {
    const old = listEl.querySelector(`[data-entry-id="${CSS.escape(entry.id)}"]`);
    if (old) old.replaceWith(html(entryHtml(entry)));
  };
  const findEntry = (el) => {
    const li = el.closest('[data-entry-id]');
    return li ? { li, entry: workout.entries.find(e => e.id === li.dataset.entryId) } : {};
  };
  // Fertige Übung grau; Löschen nur, solange noch kein Satz erledigt ist
  const updateDoneState = (li, entry) => {
    li.classList.toggle('all-done', allDone(entry));
    li.querySelector('[data-action="remove-entry"]').hidden = anyDone(entry);
  };
  const setOf = (entry, el) => {
    const row = el.closest('[data-set-index]');
    return row && entry ? { row, set: entry.sets[Number(row.dataset.setIndex)] } : {};
  };
  const updateSummary = (li, entry) => { li.querySelector('[data-summary]').textContent = entrySummary(entry); };

  const setCollapsed = (entry, collapsed) => {
    entry.collapsed = collapsed;
    const li = listEl.querySelector(`[data-entry-id="${CSS.escape(entry.id)}"]`);
    if (!li) return;
    li.classList.toggle('collapsed', collapsed);
    li.querySelector('[data-action="toggle-collapse"]').setAttribute('aria-expanded', String(!collapsed));
  };

  // Übung komplett abgehakt: einklappen und die nächste offene Übung aufklappen.
  function advanceFrom(entry) {
    setCollapsed(entry, true);
    const idx = workout.entries.indexOf(entry);
    const order = [...workout.entries.slice(idx + 1), ...workout.entries.slice(0, idx)];
    const next = order.find(e => !e.sets.every(x => x.done));
    if (!next) return;
    setCollapsed(next, false);
    listEl.querySelector(`[data-entry-id="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { li, entry } = findEntry(btn);
    if (!entry) return;
    const action = btn.dataset.action;

    if (action === 'toggle-notes') { toggleNotes(li, btn); return; }
    if (action === 'toggle-collapse') {
      if (listEl.classList.contains('reorder')) return; // im Verschiebemodus kein Auf-/Zuklappen
      entry.collapsed = !entry.collapsed;
      li.classList.toggle('collapsed', entry.collapsed);
      btn.setAttribute('aria-expanded', String(!entry.collapsed));
      scheduleSave(0);
      return;
    }
    if (action === 'reps-plus' || action === 'reps-minus') {
      const { row, set } = setOf(entry, btn);
      if (!set) return;
      set.reps = Math.max(0, set.reps + (action === 'reps-plus' ? 1 : -1));
      row.querySelector('[data-field="reps"]').value = String(set.reps);
      updateHint(row, set, entry);
      scheduleSave();
      return;
    }
    if (action === 'toggle-done') {
      const { row, set } = setOf(entry, btn);
      if (!set) return;
      set.done = !set.done;
      if (set.done) { unlockAudio(); startRest(); }
      row.classList.toggle('done', set.done);
      btn.setAttribute('aria-pressed', String(set.done));
      updateHint(row, set, entry);
      updateSummary(li, entry);
      updateDoneState(li, entry);
      if (set.done && allDone(entry)) advanceFrom(entry);
      scheduleSave(0);
      return;
    }
    if (action === 'weight-plus' || action === 'weight-minus') {
      const { row, set } = setOf(entry, btn);
      if (!set) return;
      set.weight = Math.max(0, Math.round((set.weight + (action === 'weight-plus' ? WEIGHT_STEP : -WEIGHT_STEP)) * 1000) / 1000);
      row.querySelector('[data-field="weight"]').value = formatKg(set.weight);
      scheduleSave();
      return;
    }
    if (action === 'sets-plus') {
      const last = entry.sets[entry.sets.length - 1] || { weight: 0, reps: 10 };
      entry.sets.push({ weight: last.weight, reps: last.reps, done: false, targetWeight: null, targetReps: null });
      rerenderEntry(entry);
      scheduleSave(0);
      return;
    }
    if (action === 'sets-minus') {
      if (entry.sets.length <= 1) { toast('Mindestens ein Satz'); return; }
      entry.sets.pop();
      rerenderEntry(entry);
      scheduleSave(0);
      return;
    }
    if (action === 'remove-entry') {
      const ok = await confirmDialog({
        title: 'Aus Training entfernen?',
        message: `„${entry.exerciseName}“ wird aus diesem Training entfernt.${free ? '' : ' Der Plan bleibt unverändert.'}`,
        confirmLabel: 'Entfernen', danger: true,
      });
      if (!ok) return;
      const index = workout.entries.indexOf(entry);
      workout.entries = workout.entries.filter(x => x !== entry);
      renderEntries();
      scheduleSave(0);
      undoToast(`${entry.exerciseName} entfernt`, async () => {
        await flushAll();
        const current = await getActiveWorkout();
        if (!current || current.id !== workout.id) return; // Training inzwischen beendet
        current.entries.splice(Math.min(index, current.entries.length), 0, entry);
        await saveWorkout(current);
        rerender();
      });
    }
  });

  // Hinweis „Gewicht erhöhen/reduzieren“, wenn die Wiederholungen außerhalb des Bereichs liegen
  function updateHint(row, set, entry) {
    const el = row && row.querySelector('[data-hint]');
    if (!el) return;
    const hint = setHint(set, entry);
    if (el.textContent !== hint) el.textContent = hint;
    el.hidden = !hint;
  }

  listEl.addEventListener('input', (e) => {
    const input = e.target.closest('[data-field]');
    if (!input) return;
    const { entry } = findEntry(input);
    const { set } = setOf(entry, input);
    if (!set) return;
    if (input.dataset.field === 'weight') {
      const v = parseKg(input.value);
      input.setAttribute('aria-invalid', v === null ? 'true' : 'false');
      if (v === null) return;
      set.weight = v;
    } else {
      const digits = input.value.replace(/\D/g, '').slice(0, 4);
      if (digits !== input.value) input.value = digits;
      set.reps = digits === '' ? 0 : Number(digits);
      updateHint(input.closest('[data-set-index]'), set, entry);
    }
    scheduleSave();
  });

  listEl.addEventListener('focusout', (e) => {
    const input = e.target.closest('[data-field]');
    if (!input) return;
    const { entry } = findEntry(input);
    const { set } = setOf(entry, input);
    if (!set) return;
    input.value = input.dataset.field === 'weight' ? formatKg(set.weight) : String(set.reps);
    input.removeAttribute('aria-invalid');
  });

  listEl.addEventListener('focus', (e) => {
    if (e.target.matches('[data-field]')) setTimeout(() => e.target.select(), 0);
  }, true);

  const unsortable = makeSortable(listEl, {
    handleSelector: '.drag-handle',
    itemSelector: '.plan-item',
    scrollContainer: document.getElementById('view'),
    onEnd: (order) => {
      const byId = new Map(workout.entries.map(x => [x.id, x]));
      workout.entries = order.map(id => byId.get(id)).filter(Boolean);
      scheduleSave(0);
    },
  });

  // ---------- Übung hinzufügen ----------
  const addBtn = page.querySelector('[data-action="add-entry"]');
  addBtn.addEventListener('click', () => {
    const content = html(`
      <div>
        ${isDebug() ? `<div class="stack" style="margin-bottom:12px">
          <button type="button" class="btn secondary block" data-action="create-exercise">${icons.plus}<span>Neue Übung anlegen</span></button>
        </div>` : ''}
        ${exercises.length
          ? `<ul class="list">${exercises.map(ex => `
              <li><button type="button" class="list-item" data-pick="${esc(ex.id)}">
                <div class="grow"><div class="title">${esc(ex.name)}</div></div>
              </button></li>`).join('')}</ul>`
          : '<div class="empty">Noch keine Übungen vorhanden.</div>'}
      </div>`);
    const sheet = openSheet({ title: 'Übung hinzufügen', content });
    const add = (ex) => {
      const entry = newEntry(ex);
      // Freies Training: Werte vom letzten Mal vorausfüllen (nur erledigte Sätze)
      const last = free ? (lastSets.get(ex.id) || []).filter(s => s.done) : [];
      if (last.length) entry.sets = last.map(s => ({ weight: s.weight, reps: s.reps, done: false, targetWeight: null, targetReps: null }));
      workout.entries.push(entry);
      renderEntries();
      scheduleSave(0);
      listEl.lastElementChild?.scrollIntoView({ block: 'center' });
      toast(`${ex.name} hinzugefügt`);
    };
    content.addEventListener('click', async (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick) { sheet.close(); add(exById.get(pick.dataset.pick)); return; }
      if (e.target.closest('[data-action="create-exercise"]')) {
        sheet.close();
        const name = await promptDialog({ title: 'Neue Übung', label: 'Name', confirmLabel: 'Anlegen' });
        if (!name) return;
        const ex = await saveExercise({ name, notes: '' });
        exercises.push(ex);
        exById.set(ex.id, ex);
        add(ex);
      }
    });
  });

  // ---------- Beenden ----------
  page.querySelector('[data-action="finish"]').addEventListener('click', async () => {
    const done = countDone(workout), total = countSets(workout);
    if (!done) {
      // Nichts abgehakt: Training verwerfen statt einen leeren Eintrag im Verlauf zu speichern.
      const discard = await confirmDialog({
        title: 'Training beenden?',
        message: free
          ? 'Kein Satz abgehakt. Das Training wird nicht im Verlauf gespeichert.'
          : `Kein Satz abgehakt. Das Training wird nicht im Verlauf gespeichert und „${workout.planName}“ bleibt unverändert.`,
        confirmLabel: 'Training verwerfen', danger: true,
      });
      if (!discard) return;
      finished = true;
      clearTimeout(saveTimer);
      await deleteWorkout(workout.id);
      notifyWorkoutChanged();
      toast('Training verworfen, nichts gespeichert');
      navigate('#/start', { replace: true });
      return;
    }
    const ok = await confirmDialog({
      title: 'Training beenden?',
      message: free
        ? `${done} von ${plural(total, 'Satz', 'Sätzen')} abgehakt.\n\nDas freie Training wird im Verlauf gespeichert, aber nicht als Plan. Nicht abgehakte Sätze erscheinen dort als „nicht gemacht“.`
        : `${done} von ${plural(total, 'Satz', 'Sätzen')} abgehakt.\n\nDie abgehakten Werte werden als neue Sollwerte in „${workout.planName}“ übernommen. Nicht abgehakte Sätze werden im Verlauf als „nicht gemacht“ gespeichert.`,
      confirmLabel: 'Training beenden',
    });
    if (!ok) return;
    finished = true;
    clearTimeout(saveTimer);
    const result = await finishWorkout(workout);
    await showSummary(result);
    navigate('#/verlauf/' + workout.id, { replace: true });
  });

  /** Zusammenfassung nach dem Beenden: Dauer, Sätze, Gewicht, neue Rekorde. */
  async function showSummary({ workout: fin, planUpdated }) {
    let newRecords = [];
    try {
      const records = await refreshRecords();
      const names = new Map(fin.entries.map(e => [e.exerciseId, e.exerciseName]));
      const exs = await getAll('exercises');
      newRecords = exs
        .filter(ex => names.has(ex.id) && records.get(ex.id)?.workoutId === fin.id)
        .map(ex => `• ${ex.name}: ${formatKg(ex.record.weight)} kg × ${ex.record.reps}`);
    } catch (err) { console.error(err); }
    const done = countDone(fin), total = countSets(fin), volume = workoutVolume(fin);
    const lines = [
      `Dauer ${formatDuration(elapsed(fin))}`,
      `${done} von ${plural(total, 'Satz', 'Sätzen')} erledigt`,
      volume ? `${formatKg(volume)} kg bewegt` : '',
      planUpdated ? 'Sollwerte im Plan übernommen' : '',
    ].filter(Boolean);
    if (newRecords.length) lines.push('', newRecords.length === 1 ? 'Neuer Rekord:' : 'Neue Rekorde:', ...newRecords);
    await choiceDialog({
      title: 'Training beendet',
      message: lines.join('\n'),
      buttons: [{ label: 'Zum Verlauf', value: true }],
    });
  }

  const unbindNotes = bindNotesEditing(listEl, exById);
  // Freies Training ohne Übungen: Auswahl gleich öffnen
  if (free && !workout.entries.length) addBtn.click();

  return async () => {
    stopTick();
    keepAwake(false);
    if (audio) audio.close().catch(() => {});
    unsortable();
    await unbindNotes();
    await saveNow();
    unregister();
    notifyWorkoutChanged();
  };
}
