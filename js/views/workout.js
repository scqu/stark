// Aktives Training: Sätze abhaken, Werte anpassen, Übungen/Sätze ändern, Stoppuhr, Beenden.

import { setContext, setTitle, navigate, onSecond, isDebug, rerender, flushAll } from '../core.js';
import { listExercises, get } from '../db.js';
import { esc, html, icons, toast, undoToast, confirmDialog, choiceDialog, formatKg, formatSeconds, plural, repRangeHint, formatRepRange, formatRepNumbers } from '../ui.js';
import { createAutosave, setRowHtml, setHeadHtml, setsCountHtml, listButtonsHtml, bindSetEditor, bindReorder, reorderById, openExercisePicker } from './set-editor.js';
import { notesButtonHtml, notesBoxHtml, toggleNotes, bindNotesEditing } from './common.js';
import { getActiveWorkout, saveWorkout, finishWorkout, deleteWorkout, newEntry, workoutSet, elapsed, formatDuration, notifyWorkoutChanged, getRestSeconds, restRemaining, listFinishedWorkouts, workoutVolume } from '../workout.js';
import { refreshRecords } from '../records.js';


const countSets = (w) => w.entries.reduce((n, e) => n + e.sets.length, 0);
const countDone = (w) => w.entries.reduce((n, e) => n + e.sets.filter(s => s.done).length, 0);

const anyDone = (entry) => entry.sets.some(s => s.done);
const allDone = (entry) => entry.sets.length > 0 && entry.sets.every(s => s.done);
// Fertige Übungen zuerst, sonst Reihenfolge beibehalten: Eine gerade fertige Übung landet
// hinter den bereits fertigen, also in der Reihenfolge, in der sie erledigt wurden.
const doneFirst = (entries) => [...entries.filter(allDone), ...entries.filter(e => !allDone(e))];

// Abgehakte Sätze bekommen keinen Hinweis mehr (Gewicht erhöhen/reduzieren gilt erst fürs nächste Mal).
const setHint = (set, entry) => (set.done || entry.timed ? '' : repRangeHint(set.reps, entry.repMin, entry.repMax));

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
  workout.entries = doneFirst(workout.entries); // auch für Trainings, die vor diesem Update gestartet wurden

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
    if (!s || !s.done) return '';
    const val = entry.timed ? (s.seconds ? formatSeconds(s.seconds) : '') : `${formatKg(s.weight)} kg × ${s.reps}`;
    return val ? `<div class="set-last" data-last>Letztes Mal ${esc(val)}</div>` : '';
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
  let finished = false;
  const autosave = createAutosave(async () => { if (!finished) await saveWorkout(workout); }, 250);
  const scheduleSave = (delay) => {
    updateContext();
    updateProgress();
    autosave.schedule(delay);
  };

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
      <div class="rest-bar countdown-bar" data-countdown hidden role="timer" aria-live="off">
        <span class="rest-text" data-countdown-text></span>
        <button type="button" class="btn ghost rest-skip" data-action="stop-countdown">Stopp</button>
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
  let wakeLock = null;   // Bildschirm während Pause und Countdown anlassen
  let restAwake = false, countdownAwake = false;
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
  const syncAwake = () => keepAwake(restAwake || countdownAwake);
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
      restAwake = false;
      syncAwake();
      return;
    }
    restEl.hidden = false;
    if (left > 0) {
      restEl.classList.remove('rest-over');
      restText.textContent = `Pause ${formatDuration(left + 999)}`;
      restAwake = true;
    } else {
      restEl.classList.add('rest-over');
      restText.textContent = 'Pause vorbei – nächster Satz!';
      if (!alerted) { alerted = true; beep(); }
      restAwake = false;
    }
    syncAwake();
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

  // ---------- Countdown für Zeit-Übungen (feste Endzeit im Training gespeichert) ----------
  // Am Ende: Ton und Satz abhaken. Der nächste Satz startet nicht von selbst.
  const cdEl = head.querySelector('[data-countdown]');
  const cdText = head.querySelector('[data-countdown-text]');
  let cdBtn = null; // Knopf des laufenden Satzes
  const countdownTarget = () => {
    const cd = workout.countdown;
    const entry = cd && workout.entries.find(e => e.id === cd.entryId);
    const set = entry && entry.sets[cd.set];
    return set ? { cd, entry, set } : null;
  };
  const countdownButton = (cd) => listEl.querySelector(`[data-entry-id="${CSS.escape(cd.entryId)}"] [data-set-index="${cd.set}"] [data-action="countdown"]`);
  function resetCountdownButton() {
    if (!cdBtn) return;
    cdBtn.classList.remove('running');
    cdBtn.innerHTML = icons.play;
    cdBtn.setAttribute('aria-label', cdBtn.getAttribute('aria-label').replace('stoppen', 'starten'));
    cdBtn = null;
  }
  function updateCountdown() {
    const t = countdownTarget();
    if (!t) {
      if (workout.countdown) { workout.countdown = null; scheduleSave(0); }
      resetCountdownButton();
      cdEl.hidden = true;
      countdownAwake = false;
      syncAwake();
      return;
    }
    const left = Date.parse(t.cd.endsAt) - Date.now();
    if (left <= 0) { finishCountdown(t, left > -5000); return; }
    const time = formatDuration(left + 999);
    cdEl.hidden = false;
    cdText.textContent = `${t.entry.exerciseName} · Satz ${t.cd.set + 1}: ${time}`;
    const btn = countdownButton(t.cd);
    if (btn !== cdBtn) {
      resetCountdownButton();
      cdBtn = btn;
      if (btn) {
        btn.classList.add('running');
        btn.setAttribute('aria-label', btn.getAttribute('aria-label').replace('starten', 'stoppen'));
      }
    }
    if (cdBtn) cdBtn.textContent = time;
    countdownAwake = true;
    syncAwake();
  }
  function stopCountdown() {
    workout.countdown = null;
    updateCountdown();
  }
  // Zeit um: Ton (nur wenn gerade eben abgelaufen) und Satz abhaken – ohne Pausentimer
  function finishCountdown({ entry, set, cd }, sound) {
    workout.countdown = null;
    if (sound) beep();
    if (!set.done) {
      set.done = true;
      const li = listEl.querySelector(`[data-entry-id="${CSS.escape(entry.id)}"]`);
      const row = li && li.querySelector(`[data-set-index="${cd.set}"]`);
      if (row) markDone(li, entry, row, set);
    }
    updateCountdown();
    scheduleSave(0);
  }
  function startCountdown(entry, index) {
    const set = entry.sets[index];
    if (!set || !(set.seconds > 0)) return;
    unlockAudio();
    if (workout.restEndsAt) stopRest();
    resetCountdownButton();
    workout.countdown = { entryId: entry.id, set: index, endsAt: new Date(Date.now() + set.seconds * 1000).toISOString() };
    updateCountdown();
    scheduleSave(0);
  }
  head.querySelector('[data-action="stop-countdown"]').addEventListener('click', () => { stopCountdown(); scheduleSave(0); });

  const stopTick = onSecond(() => {
    timerEl.textContent = formatDuration(elapsed(workout));
    if (workout.restEndsAt) updateRest();
    if (workout.countdown) updateCountdown();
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
  page.appendChild(html(listButtonsHtml('add-entry')));
  page.appendChild(html(`
    <div class="stack mt-lg">
      <button type="button" class="btn block" data-action="finish">${icons.check}<span>Training beenden</span></button>
      <p class="muted small" style="margin:0;text-align:center">Alles wird automatisch gespeichert, auch wenn du die App schließt.</p>
    </div>`));

  function entryHtml(entry) {
    const timed = !!entry.timed;
    const rows = entry.sets.map((s, i) => setRowHtml(s, i, { workout: true, timed, after: hintHtml(s, entry) + lastHtml(entry, i) })).join('');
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
              <span class="sub" style="display:block" data-summary>${esc(entrySummary(entry))}</span>
            </span>
          </button>
          ${ex ? notesButtonHtml(entry.exerciseName) : ''}
          <button type="button" class="icon-btn danger" data-action="remove-entry" ${anyDone(entry) ? 'hidden' : ''} aria-label="${esc(entry.exerciseName)} aus dem Training entfernen">${icons.trash}</button>
        </div>
        ${ex ? notesBoxHtml(ex.id, ex.notes) : ''}
        <div class="plan-item-body">
          ${range || free || timed ? '' : '<div class="body-range muted small">Kein Wdh.-Bereich – im Plan eintragen</div>'}
          ${setsCountHtml(entry.sets.length, formatRepNumbers(entry.repMin, entry.repMax))}
          <div class="sets-table">
            ${setHeadHtml(true, timed)}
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
    if (workout.countdown && workout.countdown.entryId === entry.id) { cdBtn = null; updateCountdown(); }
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
  /** Fertige Übungen nach oben: verschiebt nur Karten, die nicht schon richtig stehen (kein Neuzeichnen). */
  function sortDone() {
    const sorted = doneFirst(workout.entries);
    if (sorted.every((e, i) => e === workout.entries[i])) return false;
    workout.entries = sorted;
    const cards = new Map([...listEl.children].map(li => [li.dataset.entryId, li]));
    sorted.forEach((e, i) => {
      const li = cards.get(e.id);
      if (li && listEl.children[i] !== li) listEl.insertBefore(li, listEl.children[i]);
    });
    return true;
  }
  // Nicht ganz sichtbare Übung direkt unter den fixierten Kopf scrollen (dessen Höhe hängt von der Pause ab)
  const viewEl = document.getElementById('view');
  function scrollToEntry(entry) {
    const card = listEl.querySelector(`[data-entry-id="${CSS.escape(entry.id)}"]`)?.getBoundingClientRect();
    if (!card) return;
    const top = head.getBoundingClientRect().bottom;
    if (card.top < top || card.bottom > viewEl.getBoundingClientRect().bottom) viewEl.scrollTop += card.top - top;
  }
  const updateSummary = (li, entry) => { li.querySelector('[data-summary]').textContent = entrySummary(entry); };

  const setCollapsed = (entry, collapsed) => {
    entry.collapsed = collapsed;
    const li = listEl.querySelector(`[data-entry-id="${CSS.escape(entry.id)}"]`);
    if (!li) return;
    li.classList.toggle('collapsed', collapsed);
    li.querySelector('[data-action="toggle-collapse"]').setAttribute('aria-expanded', String(!collapsed));
  };

  // Übung komplett abgehakt: einklappen, zu den fertigen nach oben und die nächste offene Übung aufklappen.
  function advanceFrom(entry) {
    setCollapsed(entry, true);
    const idx = workout.entries.indexOf(entry);
    const order = [...workout.entries.slice(idx + 1), ...workout.entries.slice(0, idx)];
    const next = order.find(e => !allDone(e));
    sortDone();
    if (!next) return;
    setCollapsed(next, false);
    scrollToEntry(next);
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
    if (action === 'toggle-done') {
      const { row, set } = setOf(entry, btn);
      if (!set) return;
      set.done = !set.done;
      // Von Hand abgehakt: laufenden Countdown dieses Satzes beenden. Zeit-Übungen ohne Pause.
      const cd = workout.countdown;
      if (cd && cd.entryId === entry.id && cd.set === Number(row.dataset.setIndex)) stopCountdown();
      if (set.done && !entry.timed) { unlockAudio(); startRest(); }
      markDone(li, entry, row, set);
      scheduleSave(0);
      return;
    }
    if (action === 'countdown') {
      const { row, set } = setOf(entry, btn);
      if (!set) return;
      const index = Number(row.dataset.setIndex);
      const cd = workout.countdown;
      if (cd && cd.entryId === entry.id && cd.set === index) { stopCountdown(); scheduleSave(0); return; }
      if (set.done) { set.done = false; markDone(li, entry, row, set); } // nochmal: Haken zurücknehmen
      startCountdown(entry, index);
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

  /** Haken-Zustand eines Satzes anzeigen (abgehakt oder nicht); fertige Übung zuklappen. */
  function markDone(li, entry, row, set) {
    row.classList.toggle('done', set.done);
    const check = row.querySelector('[data-action="toggle-done"]');
    check.setAttribute('aria-pressed', String(set.done));
    check.setAttribute('aria-label', `Satz ${Number(row.dataset.setIndex) + 1} ${set.done ? 'nicht mehr ' : ''}abhaken`);
    updateHint(row, set, entry);
    updateSummary(li, entry);
    updateDoneState(li, entry);
    if (set.done && allDone(entry)) advanceFrom(entry);
    else if (sortDone()) scrollToEntry(entry); // Haken zurückgenommen: wieder zu den offenen
  }

  // Hinweis „Gewicht erhöhen/reduzieren“, wenn die Wiederholungen außerhalb des Bereichs liegen
  function updateHint(row, set, entry) {
    const el = row && row.querySelector('[data-hint]');
    if (!el) return;
    const hint = setHint(set, entry);
    if (el.textContent !== hint) el.textContent = hint;
    el.hidden = !hint;
  }

  // Gewicht, Wiederholungen und Anzahl der Sätze (gemeinsam mit dem Planeditor)
  bindSetEditor(listEl, {
    find: findEntry,
    newSet: (last) => workoutSet(last, false),
    // Abgehakte Sätze lassen sich nur im Debug-Modus entfernen
    canRemoveSet: (entry) => (!entry.sets[entry.sets.length - 1].done || isDebug()
      ? true : 'Abgehakte Sätze lassen sich nur im Debug-Modus entfernen'),
    onValue: (li, entry, row, set, field) => { if (field === 'reps') updateHint(row, set, entry); },
    onSets: (li, entry) => {
      rerenderEntry(entry);
      if (sortDone()) scrollToEntry(entry); // durch den neuen oder entfernten Satz offen bzw. fertig
    },
    save: scheduleSave,
  });

  const unsortable = bindReorder(listEl, page.querySelector('[data-action="toggle-reorder"]'), {
    itemSelector: '.plan-item',
    onOrder: (order) => { workout.entries = reorderById(workout.entries, order); sortDone(); scheduleSave(0); },
  });

  // ---------- Übung hinzufügen ----------
  const addBtn = page.querySelector('[data-action="add-entry"]');
  addBtn.addEventListener('click', () => {
    openExercisePicker(exercises, (ex, created) => {
      exById.set(ex.id, ex);
      const entry = newEntry(ex);
      // Freies Training: Werte vom letzten Mal vorausfüllen (nur erledigte Sätze)
      const last = free ? (lastSets.get(ex.id) || []).filter(s => s.done) : [];
      if (last.length) {
        entry.sets = last.map(s => workoutSet(s, false));
        if (last[0].seconds) entry.timed = true; // Zeit-Übung bleibt Zeit-Übung
      }
      workout.entries.push(entry);
      renderEntries();
      scheduleSave(0);
      listEl.lastElementChild?.scrollIntoView({ block: 'center' });
      toast(created ? `${ex.name} angelegt und hinzugefügt` : `${ex.name} hinzugefügt`);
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
      autosave.cancel();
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
    autosave.cancel();
    const result = await finishWorkout(workout);
    await showSummary(result);
    navigate('#/verlauf/' + workout.id, { replace: true });
  });

  /** Zusammenfassung nach dem Beenden: Dauer, Sätze, Gewicht, neue Rekorde. */
  async function showSummary({ workout: fin, planUpdated }) {
    let newRecords = [];
    try {
      const records = await refreshRecords();
      // Übungen sind schon geladen: keine weitere Datenbankabfrage nötig
      const names = new Map(fin.entries.map(e => [e.exerciseId, exById.get(e.exerciseId)?.name || e.exerciseName]));
      newRecords = [...names]
        .filter(([id]) => records.get(id)?.workoutId === fin.id)
        .sort((a, b) => a[1].localeCompare(b[1], 'de', { sensitivity: 'base' }))
        .map(([id, name]) => `• ${name}: ${formatKg(records.get(id).weight)} kg × ${records.get(id).reps}`);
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
  updateCountdown(); // läuft ein Countdown (auch nach dem Schließen der App), weiterzählen
  // Freies Training ohne Übungen: Auswahl gleich öffnen
  if (free && !workout.entries.length) addBtn.click();

  return async () => {
    stopTick();
    keepAwake(false);
    resetCountdownButton();
    if (audio) audio.close().catch(() => {});
    unsortable();
    await unbindNotes();
    await autosave.now();
    autosave.dispose();
    notifyWorkoutChanged();
  };
}
