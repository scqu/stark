// Gemeinsamer Satz-Editor für Planeditor und Training: Satzzeilen, Plus/Minus,
// Eingabefelder, Anzahl der Sätze, Verschiebemodus, automatisches Speichern und
// die Auswahl „Übung hinzufügen“. Beide Ansichten unterscheiden sich nur über Optionen.

import { registerFlusher } from '../core.js';
import { saveExercise } from '../db.js';
import { esc, html, icons, toast, openSheet, promptDialog, formatKg, parseKg } from '../ui.js';
import { makeSortable } from '../sortable.js';

export const WEIGHT_STEP = 0.5;
export const SECONDS_STEP = 5;
export const DEFAULT_SECONDS = 30;

/** Sätze beim Umschalten auf Zeit (Dauer statt Gewicht/Wdh.) oder zurück. */
export const timedSets = (sets) => sets.map(s => ({ ...s, weight: 0, reps: 0, seconds: s.seconds || DEFAULT_SECONDS }));
export const repSets = (sets) => sets.map(({ seconds: _s, ...s }) => ({ ...s, weight: 0, reps: 10 }));

// ---------- Automatisches Speichern ----------

/**
 * Speichert verzögert nach Änderungen und beim Verlassen der Ansicht (flushAll).
 * Gibt { schedule(delay), now(), dispose() } zurück.
 */
export function createAutosave(save, defaultDelay = 400) {
  let timer = null;
  let dirty = false;
  const now = async () => {
    clearTimeout(timer);
    if (!dirty) return;
    dirty = false;
    await save();
  };
  const schedule = (delay = defaultDelay) => {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(now, delay);
  };
  const unregister = registerFlusher(now);
  const cancel = () => { clearTimeout(timer); dirty = false; };
  return { schedule, now, cancel, dispose: unregister };
}

// ---------- HTML ----------

function stepperHtml(field, value, i, { inputmode, label, what }) {
  return `
        <div class="stepper">
          <button type="button" class="step-btn" data-action="${field}-minus" aria-label="${what} Satz ${i + 1} verringern">−</button>
          <input class="num-input" data-field="${field}" type="text" inputmode="${inputmode}"${inputmode === 'numeric' ? ' pattern="[0-9]*"' : ''} autocomplete="off"
            value="${esc(value)}" aria-label="${label}">
          <button type="button" class="step-btn" data-action="${field}-plus" aria-label="${what} Satz ${i + 1} erhöhen">+</button>
        </div>`;
}

/**
 * Eine Satzzeile.
 * opts.workout: Zeile im Training (Wiederholungen mit Plus/Minus, Haken zum Abhaken)
 * opts.timed:   Zeit-Übung: Dauer in Sekunden statt Gewicht/Wdh. (im Training mit Countdown-Knopf)
 * opts.after:   zusätzliches HTML unter der Zeile (Hinweise, „Letztes Mal“)
 */
export function setRowHtml(set, i, { workout = false, timed = false, after = '' } = {}) {
  const check = workout
    ? `
        <button type="button" class="check-btn" data-action="toggle-done" aria-pressed="${!!set.done}"
          aria-label="Satz ${i + 1} ${set.done ? 'nicht mehr ' : ''}abhaken">${icons.check}</button>`
    : '';
  let cells;
  if (timed) {
    const seconds = stepperHtml('seconds', set.seconds || 0, i,
      { inputmode: 'numeric', label: `Dauer Satz ${i + 1} in Sekunden`, what: 'Dauer' });
    const third = workout
      ? `
        <button type="button" class="btn secondary countdown-btn" data-action="countdown" aria-label="Countdown Satz ${i + 1} starten">${icons.play}</button>`
      : '<span class="unit muted">Sek.</span>';
    cells = seconds + third;
  } else {
    const weight = stepperHtml('weight', formatKg(set.weight), i,
      { inputmode: 'decimal', label: `Gewicht Satz ${i + 1} in kg`, what: 'Gewicht' });
    const reps = workout
      ? stepperHtml('reps', set.reps, i, { inputmode: 'numeric', label: `Wiederholungen Satz ${i + 1}`, what: 'Wiederholungen' })
      : `
        <input class="reps-input" data-field="reps" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off"
          value="${esc(set.reps)}" aria-label="Wiederholungen Satz ${i + 1}">`;
    cells = weight + reps;
  }
  return `
      <div class="set-row${workout ? ' workout-set' : ''}${timed ? ' timed-set' : ''}${set.done ? ' done' : ''}" data-set-index="${i}">
        <span class="set-no">${i + 1}</span>${cells}${check}
        ${after}
      </div>`;
}

/** Kopfzeile der Satztabelle. */
export function setHeadHtml(workout = false, timed = false) {
  if (timed) {
    return workout
      ? '<div class="set-head workout-set"><span>Satz</span><span>Dauer (Sek.)</span><span>Start</span><span>Erl.</span></div>'
      : '<div class="set-head"><span>Satz</span><span>Dauer (Sek.)</span><span></span></div>';
  }
  return workout
    ? '<div class="set-head workout-set"><span>Satz</span><span>Gewicht (kg)</span><span>Wdh.</span><span>Erl.</span></div>'
    : '<div class="set-head"><span>Satz</span><span>Gewicht (kg)</span><span>Wdh.</span></div>';
}

/** Schalter „Zeit statt Wiederholungen“ für eine Übung im Plan. */
export function timedToggleHtml(on) {
  return `
          <label class="sets-count timed-toggle">
            <span class="label">Zeit statt Wiederholungen</span>
            <input type="checkbox" class="switch" role="switch" data-timed-toggle ${on ? 'checked' : ''} aria-label="Zeit statt Wiederholungen">
          </label>`;
}

/** Zeile „Sätze − n +“, optional mit Wdh.-Bereich (nur Zahlen) rechtsbündig darunter. */
export function setsCountHtml(n, range = '') {
  const stepper = `
            <div class="stepper">
              <button type="button" class="step-btn" data-action="sets-minus" aria-label="Letzten Satz entfernen">−</button>
              <span class="value" data-sets-count>${n}</span>
              <button type="button" class="step-btn" data-action="sets-plus" aria-label="Satz hinzufügen">+</button>
            </div>`;
  return `
          <div class="sets-count">
            <span class="label">Sätze</span>
            ${range ? `<div class="sets-count-right">${stepper}
              <span class="sets-range" aria-label="Wiederholungsbereich ${esc(range)}">${esc(range)}</span>
            </div>` : stepper}
          </div>`;
}

/** Knöpfe „Übung hinzufügen“ und „Reihenfolge ändern“ unter der Liste. */
export function listButtonsHtml(addAction) {
  return `
    <div class="stack mt">
      <button type="button" class="btn secondary block" data-action="${addAction}">${icons.plus}<span>Übung hinzufügen</span></button>
      <button type="button" class="btn secondary block" data-action="toggle-reorder" aria-pressed="false">${icons.grip}<span>Reihenfolge ändern</span></button>
    </div>`;
}

// ---------- Verhalten ----------

/**
 * Bindet Plus/Minus, Eingabefelder und „Sätze“ an eine Liste von Einträgen
 * (Planeinträge oder Übungen im Training). Jeder Eintrag hat { id, sets: [{ weight, reps }] }.
 *
 * opts.find(el)          -> { li, entry } zum angeklickten Element
 * opts.newSet(last)      -> neuer Satz beim Tippen auf „+“ (last = bisher letzter Satz)
 * opts.canRemoveSet(entry) -> true oder ein Hinweistext, warum der letzte Satz bleibt
 * opts.onValue(li, entry, row, set, field)  nach Änderung von Gewicht oder Wiederholungen
 * opts.onSets(li, entry) nach Hinzufügen/Entfernen eines Satzes (Eintrag neu zeichnen)
 * opts.save(delay)       Speichern anstoßen
 * Andere Aktionen (Haken, Notizen, Entfernen …) behandelt die Ansicht selbst.
 */
export function bindSetEditor(listEl, { find, newSet, canRemoveSet = () => true, onValue = () => {}, onSets, save }) {
  const setOf = (entry, el) => {
    const row = el.closest('[data-set-index]');
    return row && entry ? { row, set: entry.sets[Number(row.dataset.setIndex)] } : {};
  };

  listEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const { li, entry } = find(btn);
    if (!entry) return;

    if (/^(weight|reps|seconds)-(plus|minus)$/.test(action)) {
      const { row, set } = setOf(entry, btn);
      if (!set) return;
      const plus = action.endsWith('plus');
      if (action.startsWith('seconds')) {
        set.seconds = Math.max(SECONDS_STEP, (set.seconds || 0) + (plus ? SECONDS_STEP : -SECONDS_STEP));
        row.querySelector('[data-field="seconds"]').value = String(set.seconds);
        onValue(li, entry, row, set, 'seconds');
      } else if (action.startsWith('weight')) {
        set.weight = Math.max(0, Math.round((set.weight + (plus ? WEIGHT_STEP : -WEIGHT_STEP)) * 1000) / 1000);
        row.querySelector('[data-field="weight"]').value = formatKg(set.weight);
        onValue(li, entry, row, set, 'weight');
      } else {
        set.reps = Math.max(0, set.reps + (plus ? 1 : -1));
        row.querySelector('[data-field="reps"]').value = String(set.reps);
        onValue(li, entry, row, set, 'reps');
      }
      save();
      return;
    }
    if (action === 'sets-plus') {
      entry.sets.push(newSet(entry.sets[entry.sets.length - 1] || { weight: 0, reps: 10 }));
      onSets(li, entry);
      save(0);
      return;
    }
    if (action === 'sets-minus') {
      if (entry.sets.length <= 1) { toast('Mindestens ein Satz'); return; }
      const ok = canRemoveSet(entry);
      if (ok !== true) { toast(ok); return; }
      entry.sets.pop();
      onSets(li, entry);
      save(0);
    }
  });

  listEl.addEventListener('input', (e) => {
    const input = e.target.closest('[data-field]');
    if (!input) return;
    const { li, entry } = find(input);
    const { row, set } = setOf(entry, input);
    if (!set) return;
    if (input.dataset.field === 'weight') {
      const v = parseKg(input.value);
      input.setAttribute('aria-invalid', v === null ? 'true' : 'false');
      if (v === null) return;
      set.weight = v;
    } else {
      const digits = input.value.replace(/\D/g, '').slice(0, 4);
      if (digits !== input.value) input.value = digits;
      set[input.dataset.field === 'seconds' ? 'seconds' : 'reps'] = digits === '' ? 0 : Number(digits);
    }
    onValue(li, entry, row, set, input.dataset.field);
    save();
  });

  // Beim Verlassen eines Feldes sauber formatieren
  listEl.addEventListener('focusout', (e) => {
    const input = e.target.closest('[data-field]');
    if (!input) return;
    const { set } = setOf(find(input).entry, input);
    if (!set) return;
    input.value = input.dataset.field === 'weight' ? formatKg(set.weight) : String(set[input.dataset.field]);
    input.removeAttribute('aria-invalid');
  });

  // Komplettes Feld beim Antippen markieren, damit man direkt tippen kann
  listEl.addEventListener('focus', (e) => {
    if (e.target.matches('[data-field], [data-range]')) setTimeout(() => e.target.select(), 0);
  }, true);
}

/**
 * Verschiebemodus: Griffe erst nach Tippen auf „Reihenfolge ändern“, dann Ziehen per Griff.
 * onOrder(ids) bekommt die neue Reihenfolge. Gibt die Aufräumfunktion zurück.
 */
export function bindReorder(listEl, reorderBtn, { itemSelector, onOrder }) {
  reorderBtn.addEventListener('click', () => {
    const on = listEl.classList.toggle('no-reorder') === false;
    listEl.classList.toggle('reorder', on);
    reorderBtn.setAttribute('aria-pressed', String(on));
    reorderBtn.querySelector('span').textContent = on ? 'Fertig' : 'Reihenfolge ändern';
  });
  return makeSortable(listEl, {
    handleSelector: '.drag-handle',
    itemSelector,
    scrollContainer: document.getElementById('view'),
    onEnd: onOrder,
  });
}

/** Ordnet Einträge nach einer Liste von IDs neu. */
export const reorderById = (entries, ids) => {
  const byId = new Map(entries.map(x => [x.id, x]));
  return ids.map(id => byId.get(id)).filter(Boolean);
};

// ---------- Übung auswählen ----------

/**
 * Sheet „Übung hinzufügen“: Suche (ab 9 Übungen), Liste, „Neue Übung anlegen“.
 * exercises wird beim Anlegen ergänzt (sortiert). onPick(exercise, created) wird mit der
 * gewählten oder neu angelegten Übung aufgerufen.
 */
export function openExercisePicker(exercises, onPick) {
  const content = html(`
    <div>
      <div class="stack" style="margin-bottom:12px">
        <button type="button" class="btn secondary block" data-action="create-exercise">${icons.plus}<span>Neue Übung anlegen</span></button>
      </div>
      ${exercises.length > 8 ? '<input class="input search" type="search" placeholder="Übung suchen" aria-label="Übung suchen" autocomplete="off">' : ''}
      ${exercises.length
        ? `<ul class="list">${exercises.map(ex => `
            <li data-name="${esc(ex.name.toLocaleLowerCase('de'))}">
              <button type="button" class="list-item" data-pick="${esc(ex.id)}">
                <div class="grow"><div class="title">${esc(ex.name)}</div></div>
                ${icons.plus.replace('<svg ', '<svg class="chevron" ')}
              </button>
            </li>`).join('')}</ul>`
        : '<div class="empty">Noch keine Übungen vorhanden.</div>'}
    </div>`);
  const sheet = openSheet({ title: 'Übung hinzufügen', content });

  const search = content.querySelector('.search');
  search?.addEventListener('input', () => {
    const q = search.value.trim().toLocaleLowerCase('de');
    content.querySelectorAll('li[data-name]').forEach(li => { li.hidden = q && !li.dataset.name.includes(q); });
  });

  content.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      sheet.close();
      const ex = exercises.find(x => x.id === pick.dataset.pick);
      if (ex) onPick(ex, false);
      return;
    }
    if (e.target.closest('[data-action="create-exercise"]')) {
      sheet.close();
      const name = await promptDialog({ title: 'Neue Übung', label: 'Name', placeholder: 'z. B. Rudern am Kabel', confirmLabel: 'Anlegen' });
      if (!name || !name.trim()) return;
      const ex = await saveExercise({ name, notes: '' });
      exercises.push(ex);
      exercises.sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));
      onPick(ex, true);
    }
  });
}
