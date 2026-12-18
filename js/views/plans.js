// Trainingspläne: Liste und Editor (Übungen, Sätze, Sollwerte, Reihenfolge per Drag & Drop).

import { setContext, setTitle, setSwitchTitle, navigate, registerFlusher, isDebug, rerender, flushAll } from '../core.js';
import { get, put, del, listPlans, listExercises, savePlan, saveExercise, newPlanItem, toRangeValue, savePlanOrder, setPlanHidden } from '../db.js';
import { esc, html, icons, toast, undoToast, confirmDialog, choiceDialog, promptDialog, openSheet, formatKg, parseKg, plural, formatRepRange, repRangeHint } from '../ui.js';
import { makeSortable } from '../sortable.js';
import { notesButtonHtml, notesBoxHtml, toggleNotes, bindNotesEditing } from './common.js';
import { startWorkout, startFreeWorkout, getActiveWorkout, elapsed, formatDuration } from '../workout.js';

const WEIGHT_STEP = 0.5;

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
  const subText = (p) => `${plural(p.items.length, 'Übung', 'Übungen')} · ${plural(setCount(p), 'Satz', 'Sätze')}${p.hidden ? ' · ausgeblendet' : ''}`;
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
  reorderBtn.addEventListener('click', () => {
    const on = list.classList.toggle('no-reorder') === false;
    list.classList.toggle('reorder', on);
    reorderBtn.setAttribute('aria-pressed', String(on));
    reorderBtn.querySelector('span').textContent = on ? 'Fertig' : 'Reihenfolge ändern';
  });
  const unsortable = makeSortable(list, {
    handleSelector: '.drag-handle',
    itemSelector: '.list-row',
    scrollContainer: document.getElementById('view'),
    onEnd: (order) => { savePlanOrder(order).catch(console.error); },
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

function itemSummary(item) {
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
  let saveTimer = null;
  let dirty = false;
  const saveNow = async () => {
    clearTimeout(saveTimer);
    if (!dirty) return;
    dirty = false;
    const saved = await savePlan(plan);
    plan.updatedAt = saved.updatedAt;
  };
  const scheduleSave = (delay = 400) => {
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, delay);
  };
  const unregister = registerFlusher(saveNow);

  // ---------- Grundgerüst ----------
  page.appendChild(summaryEl);
  page.appendChild(html(`
    <div class="field">
      <label for="plan-name">Name des Plans</label>
      <input id="plan-name" class="input plan-name-input" type="text" maxlength="100" autocomplete="off"
        enterkeyhint="done" value="${esc(plan.name)}">
    </div>`));
  page.appendChild(html('<h3 class="section-title">Übungen</h3>'));
  const listEl = html('<ul class="plan-items no-reorder" id="plan-items"></ul>');
  page.appendChild(listEl);
  page.appendChild(html(`
    <div class="stack mt">
      <button type="button" class="btn secondary block" data-action="add-item">${icons.plus}<span>Übung hinzufügen</span></button>
      <button type="button" class="btn secondary block" data-action="toggle-reorder" aria-pressed="false">${icons.grip}<span>Reihenfolge ändern</span></button>
    </div>`));
  page.appendChild(html(`
    <div class="stack mt-lg">
      <p class="muted small" style="margin:0;text-align:center">Änderungen werden automatisch gespeichert.</p>
      ${isDebug() ? `<button type="button" class="btn block danger-outline" data-action="delete-plan">${icons.trash}<span>Plan löschen</span></button>` : ''}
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
    const rows = item.sets.map((s, i) => `
      <div class="set-row" data-set-index="${i}">
        <span class="set-no">${i + 1}</span>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="weight-minus" aria-label="Gewicht Satz ${i + 1} verringern">−</button>
          <input class="num-input" data-field="weight" type="text" inputmode="decimal" autocomplete="off"
            value="${esc(formatKg(s.weight))}" aria-label="Gewicht Satz ${i + 1} in kg">
          <button type="button" class="step-btn" data-action="weight-plus" aria-label="Gewicht Satz ${i + 1} erhöhen">+</button>
        </div>
        <input class="reps-input" data-field="reps" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off"
          value="${esc(s.reps)}" aria-label="Wiederholungen Satz ${i + 1}">
        ${hintHtml(s, item)}
      </div>`).join('');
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
          <div class="sets-count">
            <span class="label">Sätze</span>
            <div class="stepper">
              <button type="button" class="step-btn" data-action="sets-minus" aria-label="Satz entfernen">−</button>
              <span class="value" data-sets-count>${item.sets.length}</span>
              <button type="button" class="step-btn" data-action="sets-plus" aria-label="Satz hinzufügen">+</button>
            </div>
          </div>
          <div class="sets-count rep-range">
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
            <div class="set-head"><span>Satz</span><span>Gewicht (kg)</span><span>Wdh.</span></div>
            ${rows}
          </div>
        </div>
      </li>`;
  }

  function renderItems() {
    listEl.innerHTML = plan.items.map(itemHtml).join('');
    if (!plan.items.length) {
      listEl.innerHTML = '<li class="empty" style="padding:24px 8px">Noch keine Übungen im Plan.</li>';
    }
  }
  renderItems();

  function rerenderItem(item) {
    const old = listEl.querySelector(`[data-item-id="${CSS.escape(item.id)}"]`);
    if (old) old.replaceWith(html(itemHtml(item)));
  }

  const findItem = (el) => {
    const li = el.closest('[data-item-id]');
    return li ? { li, item: plan.items.find(i => i.id === li.dataset.itemId) } : {};
  };
  const updateSummary = (li, item) => {
    li.querySelector('[data-summary]').textContent = itemSummary(item);
    li.querySelectorAll('[data-set-index]').forEach(row => {
      const set = item.sets[Number(row.dataset.setIndex)];
      const hintEl = row.querySelector('[data-hint]');
      const hint = set ? repRangeHint(set.reps, item.repMin, item.repMax) : '';
      if (hintEl.textContent !== hint) hintEl.textContent = hint;
      hintEl.hidden = !hint;
    });
  };

  const noteItem = (item) => {
    const ex = item && exById.get(item.exerciseId);
    if (ex && ex.name !== lastItemName) { lastItemName = ex.name; updateContext(); }
  };

  listEl.addEventListener('focusin', (e) => { const { item } = findItem(e.target); noteItem(item); });

  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const { li, item } = findItem(btn);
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
      dirty = true;
      await saveNow();
      undoToast(`${ex ? ex.name : 'Übung'} entfernt`, async () => {
        await flushAll();
        const current = await get('plans', plan.id);
        if (!current) return;
        const items = [...current.items];
        items.splice(Math.min(index, items.length), 0, item);
        await savePlan({ ...current, items });
        rerender();
      });
      return;
    }
    if (action === 'sets-plus') {
      const last = item.sets[item.sets.length - 1] || { weight: 0, reps: 10 };
      item.sets.push({ weight: last.weight, reps: last.reps });
      rerenderItem(item);
      updatePlanSummary();
      scheduleSave(0);
      return;
    }
    if (action === 'sets-minus') {
      if (item.sets.length <= 1) { toast('Mindestens ein Satz'); return; }
      item.sets.pop();
      rerenderItem(item);
      updatePlanSummary();
      scheduleSave(0);
      return;
    }
    if (action === 'weight-plus' || action === 'weight-minus') {
      const row = btn.closest('[data-set-index]');
      const set = row && item.sets[Number(row.dataset.setIndex)];
      if (!set) return;
      const delta = action === 'weight-plus' ? WEIGHT_STEP : -WEIGHT_STEP;
      set.weight = Math.max(0, Math.round((set.weight + delta) * 1000) / 1000);
      row.querySelector('[data-field="weight"]').value = formatKg(set.weight);
      updateSummary(li, item);
      scheduleSave();
    }
  });

  listEl.addEventListener('input', (e) => {
    const rangeInput = e.target.closest('[data-range]');
    if (rangeInput) {
      const { li, item } = findItem(rangeInput);
      if (!item) return;
      const digits = rangeInput.value.replace(/\D/g, '').slice(0, 3);
      if (digits !== rangeInput.value) rangeInput.value = digits;
      item[rangeInput.dataset.range] = toRangeValue(digits);
      updateSummary(li, item);
      scheduleSave();
      return;
    }
    const input = e.target.closest('[data-field]');
    if (!input) return;
    const { li, item } = findItem(input);
    const row = input.closest('[data-set-index]');
    const set = item && row ? item.sets[Number(row.dataset.setIndex)] : null;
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
    }
    updateSummary(li, item);
    scheduleSave();
  });

  // Beim Verlassen eines Feldes sauber formatieren
  listEl.addEventListener('focusout', (e) => {
    const input = e.target.closest('[data-field]');
    if (!input) return;
    const { item } = findItem(input);
    const row = input.closest('[data-set-index]');
    if (!item || !row) return;
    const set = item.sets[Number(row.dataset.setIndex)];
    if (!set) return;
    input.value = input.dataset.field === 'weight' ? formatKg(set.weight) : String(set.reps);
    input.removeAttribute('aria-invalid');
  });

  // Komplettes Feld beim Antippen markieren, damit man direkt tippen kann
  listEl.addEventListener('focus', (e) => {
    if (e.target.matches('[data-field], [data-range]')) setTimeout(() => e.target.select(), 0);
  }, true);

  const unsortable = makeSortable(listEl, {
    handleSelector: '.drag-handle',
    itemSelector: '.plan-item',
    scrollContainer: document.getElementById('view'),
    onEnd: (order) => {
      const byId = new Map(plan.items.map(i => [i.id, i]));
      plan.items = order.map(id => byId.get(id)).filter(Boolean);
      scheduleSave(0);
    },
  });

  // ---------- Verschiebemodus ----------
  // Griffe nur im Verschiebemodus; dann sind die Sätze eingeklappt.
  const reorderBtn = page.querySelector('[data-action="toggle-reorder"]');
  reorderBtn.addEventListener('click', () => {
    const on = listEl.classList.toggle('no-reorder') === false;
    listEl.classList.toggle('reorder', on);
    reorderBtn.setAttribute('aria-pressed', String(on));
    reorderBtn.querySelector('span').textContent = on ? 'Fertig' : 'Reihenfolge ändern';
  });

  // ---------- Übung hinzufügen ----------
  page.querySelector('[data-action="add-item"]').addEventListener('click', () => openAddSheet());

  function openAddSheet() {
    const content = html(`
      <div>
        ${isDebug() ? `<div class="stack" style="margin-bottom:12px">
          <button type="button" class="btn secondary block" data-action="create-exercise">${icons.plus}<span>Neue Übung anlegen</span></button>
        </div>` : ''}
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

    const addExercise = (exerciseId) => {
      plan.items.push(newPlanItem(exerciseId));
      sheet.close();
      renderItems();
      updateContext();
      scheduleSave(0);
      const last = listEl.lastElementChild;
      last?.scrollIntoView({ block: 'center' });
      toast(`${exById.get(exerciseId).name} hinzugefügt`);
    };

    content.addEventListener('click', async (e) => {
      const pick = e.target.closest('[data-pick]');
      if (pick) { addExercise(pick.dataset.pick); return; }
      if (e.target.closest('[data-action="create-exercise"]')) {
        sheet.close();
        const name = await promptDialog({ title: 'Neue Übung', label: 'Name', placeholder: 'z. B. Rudern am Kabel', confirmLabel: 'Anlegen' });
        if (!name) return;
        const ex = await saveExercise({ name, notes: '' });
        exercises.push(ex);
        exercises.sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));
        exById.set(ex.id, ex);
        plan.items.push(newPlanItem(ex.id));
        renderItems();
        updateContext();
        scheduleSave(0);
        toast(`${ex.name} angelegt und hinzugefügt`);
      }
    });
  }

  // ---------- Plan löschen ----------
  page.querySelector('[data-action="delete-plan"]')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Plan löschen?',
      message: `„${plan.name}“ wird gelöscht. Die Übungen bleiben erhalten.`,
      confirmLabel: 'Plan löschen', danger: true,
    });
    if (!ok) return;
    await saveNow(); // letzter Stand für „Rückgängig“
    unregister();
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
    await saveNow();
    unregister();
  };
}
