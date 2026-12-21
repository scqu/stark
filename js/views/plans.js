// Trainingspläne: Liste und Editor (Übungen, Sätze, Sollwerte, Reihenfolge per Drag & Drop).

import { setContext, setTitle, setSwitchTitle, navigate, isDebug, rerender, flushAll } from '../core.js';
import { get, put, del, listPlans, listExercises, savePlan, newPlanItem, toRangeValue, savePlanOrder, setPlanHidden, setPlanMobility } from '../db.js';
import { esc, html, icons, toast, undoToast, confirmDialog, choiceDialog, promptDialog, formatKg, formatSeconds, plural, formatRepRange, repRangeHint } from '../ui.js';
import { createAutosave, setRowHtml, setHeadHtml, setsCountHtml, timedToggleHtml, timedSets, repSets, listButtonsHtml, bindSetEditor, bindReorder, reorderById, openExercisePicker } from './set-editor.js';
import { refreshRecords } from '../records.js';
import { notesButtonHtml, notesBoxHtml, toggleNotes, bindNotesEditing } from './common.js';
import { startWorkout, startFreeWorkout, getActiveWorkout, elapsed, formatDuration } from '../workout.js';


function setCount(plan) { return plan.items.reduce((n, i) => n + i.sets.length, 0); }

export async function renderList(page) {
  setSwitchTitle('plaene', 'Trainingspläne');
  setContext('Trainingspläne');
  const debug = isDebug();
  // Ausgeblendete Pläne sieht man nur im Debug-Modus (dort ein- und ausblendbar)
  const plans = (await listPlans()).filter(p => debug || !p.hidden);

  // Neue Pläne nur im Debug-Modus (Einstellungen)
  if (debug) {
    const toolbar = html(`
      <div class="toolbar">
        <button type="button" class="btn" data-action="new-plan">${icons.plus}<span>Neuer Plan</span></button>
      </div>`);
    page.appendChild(toolbar);
    toolbar.querySelector('button').addEventListener('click', createPlan);
  }

  // Freies Training: ohne Plan starten, Übungen im Training frei auswählen
  const freeBtn = html(`<button type="button" class="btn secondary block free-start" data-action="free-workout">${icons.play}<span>Freies Training</span></button>`);
  page.appendChild(freeBtn);
  freeBtn.addEventListener('click', () => playPlan(null));

  if (!plans.length) {
    page.appendChild(html(`
      <div class="empty">
        <strong>Noch keine Trainingspläne</strong>
        ${debug ? 'Erstelle einen Plan und füge Übungen mit Sätzen, Gewicht und Wiederholungen hinzu.' : 'Neue Pläne legst du im Debug-Modus an (Einstellungen) oder importierst sie.'}
      </div>`));
    return;
  }
  const list = html('<ul class="list no-reorder" id="plan-list"></ul>');
  const subText = (p) => `${plural(p.items.length, 'Übung', 'Übungen')} · ${plural(setCount(p), 'Satz', 'Sätze')}${p.mobility ? ' · Mobilität' : ''}${p.hidden ? ' · ausgeblendet' : ''}`;
  for (const p of plans) {
    list.appendChild(html(`
      <li class="list-row${p.hidden ? ' is-hidden' : ''}" data-plan-id="${esc(p.id)}" data-sort-id="${esc(p.id)}">
        ${debug ? `<button type="button" class="drag-handle" aria-label="${esc(p.name)} verschieben">${icons.grip}</button>` : ''}
        <button type="button" class="play-btn" data-action="play" aria-label="Training „${esc(p.name)}“ starten">${icons.play}</button>
        <a class="list-item" href="#/plaene/${esc(p.id)}">
          <div class="grow">
            <div class="title">${esc(p.name)}</div>
            <div class="sub" data-plan-sub>${subText(p)}</div>
          </div>
          ${icons.chevron}
        </a>
        ${debug ? `<button type="button" class="icon-btn" data-action="toggle-hidden" aria-pressed="${p.hidden ? 'true' : 'false'}"
          aria-label="${esc(p.name)} ${p.hidden ? 'einblenden' : 'ausblenden'}">${p.hidden ? icons.eyeOff : icons.eye}</button>` : ''}
      </li>`));
  }
  page.appendChild(list);

  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const row = btn.closest('[data-plan-id]');
    const plan = plans.find(p => p.id === row.dataset.planId);
    if (!plan) return;
    if (btn.dataset.action === 'play') { await playPlan(plan); return; }
    if (btn.dataset.action === 'toggle-hidden') {
      plan.hidden = !plan.hidden;
      await setPlanHidden(plan.id, plan.hidden);
      row.classList.toggle('is-hidden', plan.hidden);
      row.querySelector('[data-plan-sub]').textContent = subText(plan);
      btn.innerHTML = plan.hidden ? icons.eyeOff : icons.eye;
      btn.setAttribute('aria-pressed', String(plan.hidden));
      btn.setAttribute('aria-label', `${plan.name} ${plan.hidden ? 'einblenden' : 'ausblenden'}`);
      toast(plan.hidden ? 'Plan ausgeblendet' : 'Plan eingeblendet');
    }
  });

  if (!debug) return;

  // Reihenfolge ändern (nur Debug-Modus): Griffe erscheinen erst im Verschiebemodus
  const reorderBtn = html(`<button type="button" class="btn secondary block mt" data-action="toggle-plan-reorder" aria-pressed="false">${icons.grip}<span>Reihenfolge ändern</span></button>`);
  page.appendChild(reorderBtn);
  const unsortable = bindReorder(list, reorderBtn, {
    itemSelector: '.list-row',
    onOrder: (order) => { savePlanOrder(order).catch(console.error); },
  });
  return unsortable;
}

/** Startet ein Training (plan = null: freies Training). Läuft schon eins, gibt es nur einen Hinweis. */
async function playPlan(plan) {
  const running = await getActiveWorkout();
  if (running) {
    const go = await choiceDialog({
      title: 'Es läuft bereits ein Training',
      message: `„${running.planName}“ läuft seit ${formatDuration(elapsed(running))}. Beende es zuerst, bevor du ein neues startest.`,
      buttons: [
        { label: 'Zum laufenden Training', value: true, style: 'primary' },
        { label: 'OK', value: false, style: 'plain' },
      ],
    });
    if (go) navigate('#/training');
    return;
  }
  if (!plan) {
    const { workout } = await startFreeWorkout();
    if (workout) navigate('#/training');
    return;
  }
  const exById = new Map((await listExercises()).map(e => [e.id, e]));
  const { workout } = await startWorkout(plan, exById);
  if (workout) navigate('#/training');
}

async function createPlan() {
  const name = await promptDialog({ title: 'Neuer Trainingsplan', label: 'Name', placeholder: 'z. B. Oberkörper A', confirmLabel: 'Erstellen' });
  if (!name) return;
  const plan = await savePlan({ name, items: [] });
  navigate('#/plaene/' + plan.id);
}

function setsSummary(sets) {
  if (!sets.length) return 'Keine Sätze';
  const sameReps = sets.every(s => s.reps === sets[0].reps);
  const sameWeight = sets.every(s => s.weight === sets[0].weight);
  if (sameReps && sameWeight) return `${sets.length} × ${sets[0].reps} Wdh. · ${formatKg(sets[0].weight)} kg`;
  return `${plural(sets.length, 'Satz', 'Sätze')} · ${sets.map(s => s.reps).join('/')} Wdh.`;
}

function timedSummary(sets) {
  if (!sets.length) return 'Keine Sätze';
  return sets.every(s => s.seconds === sets[0].seconds)
    ? `${sets.length} × ${formatSeconds(sets[0].seconds)}`
    : `${plural(sets.length, 'Satz', 'Sätze')} · ${sets.map(s => s.seconds).join('/')} Sek.`;
}

function itemSummary(item) {
  if (item.timed) return timedSummary(item.sets);
  const range = formatRepRange(item.repMin, item.repMax);
  return range ? `${setsSummary(item.sets)} · Bereich ${range}` : setsSummary(item.sets);
}

/** Hinweis unter einem Satz, wenn die Wiederholungen außerhalb des Bereichs liegen. */
function hintHtml(set, item) {
  const hint = repRangeHint(set.reps, item.repMin, item.repMax);
  return `<div class="set-hint" data-hint ${hint ? '' : 'hidden'}>${esc(hint)}</div>`;
}

export async function renderEditor(page, [planId]) {
  const [plan, exercises] = await Promise.all([get('plans', planId), listExercises()]);
  if (!plan) {
    setTitle('Trainingsplan');
    setContext('Trainingsplan', 'nicht gefunden');
    page.appendChild(html('<div class="empty"><strong>Plan nicht gefunden</strong>Er wurde vielleicht gelöscht.</div>'));
    return;
  }
  const exById = new Map(exercises.map(e => [e.id, e]));
  const debug = isDebug(); // Löschen (Übung aus Plan, ganzer Plan) nur im Debug-Modus
  let lastItemName = '';

  setTitle('Plan bearbeiten');
  // Übersicht oben: Anzahl Übungen und Sätze im Plan
  const summaryEl = html('<p class="plan-summary" data-plan-summary aria-live="polite"></p>');
  const updatePlanSummary = () => {
    summaryEl.textContent = `${plural(plan.items.length, 'Übung', 'Übungen')} · ${plural(setCount(plan), 'Satz', 'Sätze')}`;
  };
  const updateContext = () => {
    updatePlanSummary();
    let details = `Plan „${plan.name}“ (${plural(plan.items.length, 'Übung', 'Übungen')})`;
    if (lastItemName) details += `, zuletzt bearbeitet: Übung „${lastItemName}“`;
    setContext('Trainingsplan bearbeiten', details);
  };
  updateContext();

  // ---------- Speichern (automatisch, verzögert) ----------
  const autosave = createAutosave(async () => {
    const saved = await savePlan(plan);
    plan.updatedAt = saved.updatedAt;
  });
  const scheduleSave = autosave.schedule;

  // ---------- Grundgerüst ----------
  page.appendChild(summaryEl);
  page.appendChild(html(`
    <div class="field">
      <label for="plan-name">Name des Plans</label>
      <input id="plan-name" class="input plan-name-input" type="text" maxlength="100" autocomplete="off"
        enterkeyhint="done" value="${esc(plan.name)}">
    </div>`));
  // Aufwärmen/Dehnen: zählt nicht zum Wochenziel, keine Serie, keine Rekorde, im Verlauf grau
  const mobilityRow = html(`
    <ul class="list mobility-setting">
      <li>
        <label class="list-item">
          <div class="grow">
            <div class="title">Zählt nicht zum Wochenziel</div>
            <div class="sub">Für Aufwärmen und Dehnen: keine Serie, keine Rekorde, im Verlauf grau.</div>
          </div>
          <input type="checkbox" class="switch" role="switch" data-mobility-toggle ${plan.mobility ? 'checked' : ''} aria-label="Zählt nicht zum Wochenziel">
        </label>
      </li>
    </ul>`);
  page.appendChild(mobilityRow);
  mobilityRow.querySelector('[data-mobility-toggle]').addEventListener('change', async (e) => {
    const on = e.target.checked;
    await autosave.now(); // offene Änderungen zuerst, damit nichts überschrieben wird
    if (on) plan.mobility = true; else delete plan.mobility;
    await setPlanMobility(plan.id, on);
    await refreshRecords();
    toast(on ? 'Zählt nicht mehr zum Wochenziel' : 'Zählt wieder zum Wochenziel');
  });
  page.appendChild(html('<h3 class="section-title">Übungen</h3>'));
  const listEl = html('<ul class="plan-items no-reorder" id="plan-items"></ul>');
  page.appendChild(listEl);
  page.appendChild(html(listButtonsHtml('add-item')));
  page.appendChild(html(`
    <div class="stack mt-lg">
      <p class="muted small" style="margin:0;text-align:center">Änderungen werden automatisch gespeichert.</p>
      ${debug ? `<button type="button" class="btn block danger-outline" data-action="delete-plan">${icons.trash}<span>Plan löschen</span></button>` : ''}
    </div>`));

  const nameInput = page.querySelector('#plan-name');
  nameInput.addEventListener('input', () => {
    plan.name = nameInput.value;
    updateContext();
    scheduleSave(600);
  });
  nameInput.addEventListener('blur', () => {
    if (!nameInput.value.trim()) { nameInput.value = plan.name = 'Unbenannter Plan'; scheduleSave(0); }
  });
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameInput.blur(); });

  // ---------- Übungseinträge ----------
  function itemHtml(item) {
    const ex = exById.get(item.exerciseId);
    const name = ex ? ex.name : 'Unbekannte Übung';
    const timed = !!item.timed;
    const rows = item.sets.map((s, i) => setRowHtml(s, i, { timed, after: timed ? '' : hintHtml(s, item) })).join('');
    return `
      <li class="plan-item" data-sort-id="${esc(item.id)}" data-item-id="${esc(item.id)}">
        <div class="plan-item-head">
          <button type="button" class="drag-handle" aria-label="${esc(name)} verschieben">${icons.grip}</button>
          <div class="grow">
            <div class="title">${esc(name)}</div>
            <div class="sub" data-summary>${esc(itemSummary(item))}</div>
          </div>
          ${ex ? notesButtonHtml(name) : ''}
          ${debug ? `<button type="button" class="icon-btn danger" data-action="remove-item" aria-label="${esc(name)} aus dem Plan entfernen">${icons.trash}</button>` : ''}
        </div>
        ${ex ? notesBoxHtml(ex.id, ex.notes) : ''}
        <div class="plan-item-body">
          ${setsCountHtml(item.sets.length)}
          ${timedToggleHtml(timed)}
          <div class="sets-count rep-range" ${timed ? 'hidden' : ''}>
            <span class="label">Wdh.-Bereich</span>
            <div class="range-inputs">
              <input class="reps-input" data-range="repMin" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off"
                value="${esc(item.repMin ?? '')}" placeholder="von" aria-label="Wiederholungen mindestens">
              <span aria-hidden="true">–</span>
              <input class="reps-input" data-range="repMax" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off"
                value="${esc(item.repMax ?? '')}" placeholder="bis" aria-label="Wiederholungen höchstens">
            </div>
          </div>
          <div class="sets-table">
            ${setHeadHtml(false, timed)}
            ${rows}
          </div>
        </div>
      </li>`;
  }

  function renderItems() {
    listEl.innerHTML = plan.items.length
      ? plan.items.map(itemHtml).join('')
      : '<li class="empty" style="padding:24px 8px">Noch keine Übungen im Plan.</li>';
  }
  renderItems();

  function rerenderItem(item) {
    const old = listEl.querySelector(`[data-item-id="${CSS.escape(item.id)}"]`);
    if (old) old.replaceWith(html(itemHtml(item)));
  }

  const findItem = (el) => {
    const li = el.closest('[data-item-id]');
    return li ? { li, entry: plan.items.find(i => i.id === li.dataset.itemId) } : {};
  };
  const updateSummary = (li, item) => {
    li.querySelector('[data-summary]').textContent = itemSummary(item);
    li.querySelectorAll('[data-set-index]').forEach(row => {
      const set = item.sets[Number(row.dataset.setIndex)];
      const hintEl = row.querySelector('[data-hint]');
      if (!hintEl) return;
      const hint = set ? repRangeHint(set.reps, item.repMin, item.repMax) : '';
      if (hintEl.textContent !== hint) hintEl.textContent = hint;
      hintEl.hidden = !hint;
    });
  };

  const noteItem = (item) => {
    const ex = item && exById.get(item.exerciseId);
    if (ex && ex.name !== lastItemName) { lastItemName = ex.name; updateContext(); }
  };

  listEl.addEventListener('focusin', (e) => noteItem(findItem(e.target).entry));

  // Gewicht, Wiederholungen und Anzahl der Sätze (gemeinsam mit dem Training)
  bindSetEditor(listEl, {
    find: findItem,
    newSet: (last) => (last.seconds ? { weight: 0, reps: 0, seconds: last.seconds } : { weight: last.weight, reps: last.reps }),
    onValue: (li, item) => updateSummary(li, item),
    onSets: (li, item) => { rerenderItem(item); updatePlanSummary(); },
    save: scheduleSave,
  });

  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { li, entry: item } = findItem(btn);
    if (!item) return;
    noteItem(item);
    const action = btn.dataset.action;

    if (action === 'toggle-notes') { toggleNotes(li, btn); return; }
    if (action === 'remove-item') {
      const ex = exById.get(item.exerciseId);
      const ok = await confirmDialog({
        title: 'Aus Plan entfernen?',
        message: `„${ex ? ex.name : 'Übung'}“ wird aus diesem Plan entfernt. Die Übung selbst bleibt erhalten.`,
        confirmLabel: 'Entfernen', danger: true,
      });
      if (!ok) return;
      const index = plan.items.indexOf(item);
      plan.items = plan.items.filter(i => i !== item);
      renderItems();
      updateContext();
      scheduleSave(0);
      await autosave.now();
      undoToast(`${ex ? ex.name : 'Übung'} entfernt`, async () => {
        await flushAll();
        const current = await get('plans', plan.id);
        if (!current) return;
        const items = [...current.items];
        items.splice(Math.min(index, items.length), 0, item);
        await savePlan({ ...current, items });
        rerender();
      });
    }
  });

  // Zeit statt Wiederholungen (Dauer pro Satz, im Training mit Countdown)
  listEl.addEventListener('change', (e) => {
    const toggle = e.target.closest('[data-timed-toggle]');
    if (!toggle) return;
    const { entry: item } = findItem(toggle);
    if (!item) return;
    noteItem(item);
    if (toggle.checked) {
      item.timed = true;
      item.sets = timedSets(item.sets);
      item.repMin = item.repMax = null;
    } else {
      delete item.timed;
      item.sets = repSets(item.sets);
    }
    rerenderItem(item);
    scheduleSave(0);
  });

  // Wiederholungsbereich (nur im Plan)
  listEl.addEventListener('input', (e) => {
    const rangeInput = e.target.closest('[data-range]');
    if (!rangeInput) return;
    const { li, entry: item } = findItem(rangeInput);
    if (!item) return;
    const digits = rangeInput.value.replace(/\D/g, '').slice(0, 3);
    if (digits !== rangeInput.value) rangeInput.value = digits;
    item[rangeInput.dataset.range] = toRangeValue(digits);
    updateSummary(li, item);
    scheduleSave();
  });

  // ---------- Verschiebemodus ----------
  const unsortable = bindReorder(listEl, page.querySelector('[data-action="toggle-reorder"]'), {
    itemSelector: '.plan-item',
    onOrder: (order) => { plan.items = reorderById(plan.items, order); scheduleSave(0); },
  });

  // ---------- Übung hinzufügen ----------
  page.querySelector('[data-action="add-item"]').addEventListener('click', () => {
    openExercisePicker(exercises, (ex, created) => {
      exById.set(ex.id, ex);
      plan.items.push(newPlanItem(ex.id));
      renderItems();
      updateContext();
      scheduleSave(0);
      listEl.lastElementChild?.scrollIntoView({ block: 'center' });
      toast(created ? `${ex.name} angelegt und hinzugefügt` : `${ex.name} hinzugefügt`);
    });
  });

  // ---------- Plan löschen ----------
  page.querySelector('[data-action="delete-plan"]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Plan löschen?',
      message: `„${plan.name}“ wird gelöscht. Die Übungen bleiben erhalten.`,
      confirmLabel: 'Plan löschen', danger: true,
    });
    if (!ok) return;
    await autosave.now(); // letzter Stand für „Rückgängig“
    autosave.dispose();
    const snapshot = await get('plans', plan.id);
    await del('plans', plan.id);
    navigate('#/plaene', { replace: true });
    undoToast('Plan gelöscht', async () => {
      await put('plans', snapshot);
      rerender();
    });
  });

  const unbindNotes = bindNotesEditing(listEl, exById);

  return async () => {
    unsortable();
    await unbindNotes();
    await autosave.now();
    autosave.dispose();
  };
}
