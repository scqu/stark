// Einstellungen: Vorschläge (erster Punkt), Datensicherung (Export/Import), App-Infos.

import { setContext, setTitle, rerender, APP_VERSION, checkForUpdate, isDebug, setDebug } from '../core.js';
import { listSuggestions, get, del, getMeta, setMeta, put } from '../db.js';
import { esc, html, icons, toast, undoToast, confirmDialog, choiceDialog, promptDialog, copyText, formatDate, plural } from '../ui.js';
import { buildBackup, backupToFile, deliverFile, markBackupDone, readBackupFile, applyImport, BACKUP_TYPES, ALL_TYPES, normalizeTypes } from '../backup.js';
import { buildPrompt, describeContext, syncDoneSuggestions } from '../suggestions.js';
import { getRestSeconds, setRestSeconds, formatDuration } from '../workout.js';
import { reminderNotice } from './common.js';
import { refreshRecords } from '../records.js';
import { getWeeklyGoal, setWeeklyGoal, MAX_WEEKLY_GOAL } from '../stats.js';

export async function renderSettings(page) {
  setTitle('Einstellungen');
  setContext('Einstellungen');

  const [suggestions, lastBackupAt, notice, savedTypes] = await Promise.all([
    listSuggestions(), getMeta('lastBackupAt'), reminderNotice(), getMeta('backupTypes'),
  ]);
  let types = normalizeTypes(Array.isArray(savedTypes) && savedTypes.length ? savedTypes : ALL_TYPES);
  const openCount = suggestions.filter(s => s.status === 'open').length;

  if (notice) { notice.removeAttribute('href'); page.appendChild(notice); }

  page.appendChild(html(`
    <ul class="list">
      <li>
        <a class="list-item" href="#/einstellungen/vorschlaege" data-action="open-suggestions">
          <div class="grow">
            <div class="title">Vorschläge</div>
            <div class="sub">Änderungswünsche sammeln und als Prompt kopieren</div>
          </div>
          ${openCount ? `<span class="badge" aria-label="${openCount} offen">${openCount}</span>` : ''}
          ${icons.chevron}
        </a>
      </li>
    </ul>`));

  page.appendChild(html('<h3 class="section-title">Datensicherung</h3>'));
  const backupCard = html(`
    <div class="card" style="padding:14px">
      <p class="muted small" style="margin:0 0 12px">
        Deine Daten liegen nur auf diesem Gerät. Sichere sie regelmäßig als Datei, z. B. in iCloud Drive.
        <br>Letztes Backup: <strong data-last-backup>${lastBackupAt ? esc(formatDate(lastBackupAt)) : 'noch nie'}</strong>
      </p>
      <fieldset class="backup-types" data-backup-types>
        <legend class="label">Was sichern?</legend>
        ${BACKUP_TYPES.map(t => `
          <label class="check-row">
            <input type="checkbox" data-type="${t.key}" ${types.includes(t.key) ? 'checked' : ''}>
            <span>${esc(t.label)}</span>
            ${t.key === 'exercises' ? '<span class="muted small" data-ex-hint hidden>nötig für Pläne</span>' : ''}
          </label>`).join('')}
      </fieldset>
      <div class="stack">
        <button type="button" class="btn block" data-action="export">${icons.share}<span>Exportieren</span></button>
        <button type="button" class="btn block secondary" data-action="import">${icons.upload}<span>Importieren</span></button>
        <input type="file" accept="application/json,.json" data-import-input hidden>
      </div>
    </div>`);
  page.appendChild(backupCard);

  // Export-Datei vorbereiten, damit das Teilen-Menü direkt im Klick geöffnet werden kann
  let prepared = null;
  const prepare = async () => { prepared = types.length ? backupToFile(await buildBackup(types)) : null; };
  await prepare();

  // Auswahl der Datenarten (wird gemerkt). Pläne brauchen ihre Übungen.
  const typeBox = backupCard.querySelector('[data-backup-types]');
  const exportBtn = backupCard.querySelector('[data-action="export"]');
  const syncTypeUi = () => {
    const exBox = typeBox.querySelector('[data-type="exercises"]');
    const needEx = types.includes('plans');
    exBox.checked = types.includes('exercises');
    exBox.disabled = needEx;
    typeBox.querySelector('[data-ex-hint]').hidden = !needEx;
    exportBtn.disabled = !types.length;
    exportBtn.querySelector('span').textContent = types.length === ALL_TYPES.length ? 'Exportieren' : 'Auswahl exportieren';
  };
  syncTypeUi();
  typeBox.addEventListener('change', async () => {
    types = normalizeTypes([...typeBox.querySelectorAll('[data-type]:checked')].map(el => el.dataset.type));
    syncTypeUi();
    prepared = null;
    await setMeta('backupTypes', types);
    await prepare();
  });
  // Neue Vorschläge (über die Glühbirne) sollen im Export enthalten sein
  const onChange = () => { prepare(); };
  window.addEventListener('stark:data-changed', onChange);

  exportBtn.addEventListener('click', async () => {
    if (!types.length) return;
    const full = types.length === ALL_TYPES.length;
    const file = prepared || backupToFile(await buildBackup(types));
    const result = await deliverFile(file);
    if (result === 'cancelled') return;
    if (full) await markBackupDone(); // Erinnerung nur durch ein vollständiges Backup zurücksetzen
    toast(`${full ? 'Backup' : 'Teil-Backup'} ${result === 'shared' ? 'geteilt' : 'heruntergeladen'}`);
    rerender();
  });

  const fileInput = backupCard.querySelector('[data-import-input]');
  backupCard.querySelector('[data-action="import"]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    let result;
    try {
      result = await readBackupFile(file);
    } catch (err) {
      await choiceDialog({ title: 'Import nicht möglich', message: err.message, buttons: [{ label: 'OK', value: true }] });
      return;
    }
    const { data, include, warnings } = result;
    const counts = {
      exercises: plural(data.exercises.length, 'Übung', 'Übungen'),
      plans: plural(data.plans.length, 'Trainingsplan', 'Trainingspläne'),
      workouts: plural(data.workouts.length, 'Training', 'Trainings'),
      suggestions: plural(data.suggestions.length, 'Vorschlag', 'Vorschläge'),
    };
    const summary = include.map(k => counts[k]).join(', ');
    const partialNote = include.length < ALL_TYPES.length
      ? `\n\nTeil-Backup: Nur diese Datenarten werden ersetzt oder ergänzt, alles andere bleibt unverändert.` : '';
    const mode = await choiceDialog({
      title: 'Backup importieren?',
      message: `Die Datei enthält ${summary}.${partialNote}${warnings.length ? '\n\n' + warnings.join('\n') : ''}\n\nSollen deine bestehenden Daten ersetzt werden?`,
      buttons: [
        { label: 'Bestehende Daten ersetzen', value: 'replace', style: 'danger' },
        { label: 'Zusammenführen', value: 'merge', style: 'primary' },
        { label: 'Abbrechen', value: null, style: 'plain' },
      ],
    });
    if (!mode) return;
    try {
      await applyImport(data, mode, include);
    } catch (err) {
      console.error(err);
      toast('Import fehlgeschlagen');
      return;
    }
    await refreshRecords().catch(console.error); // Rekorde passend zum importierten Verlauf
    window.dispatchEvent(new CustomEvent('stark:workout-changed'));
    toast(mode === 'replace' ? 'Daten ersetzt' : 'Daten zusammengeführt');
    rerender();
  });

  // ---------- Pausentimer ----------
  let restSec = await getRestSeconds();
  const restLabel = (s) => (s ? `${formatDuration(s * 1000)} min` : 'aus');
  page.appendChild(html('<h3 class="section-title">Pausentimer</h3>'));
  const restCard = html(`
    <div class="card" style="padding:14px">
      <div class="sets-count" style="border:0;margin:0;padding:0">
        <span class="label">Pause nach jedem Satz</span>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="rest-minus" aria-label="Pause um 15 Sekunden verkürzen">−</button>
          <span class="value rest-value" data-rest-value>${restLabel(restSec)}</span>
          <button type="button" class="step-btn" data-action="rest-plus" aria-label="Pause um 15 Sekunden verlängern">+</button>
        </div>
      </div>
    </div>`);
  page.appendChild(restCard);
  restCard.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action^="rest-"]');
    if (!btn) return;
    restSec = Math.max(0, Math.min(900, restSec + (btn.dataset.action === 'rest-plus' ? 15 : -15)));
    restCard.querySelector('[data-rest-value]').textContent = restLabel(restSec);
    await setRestSeconds(restSec);
  });

  // ---------- Wochenziel (Startseite) ----------
  let goal = await getWeeklyGoal();
  const goalLabel = (n) => (n === 1 ? '1 Training' : `${n} Trainings`);
  page.appendChild(html('<h3 class="section-title">Wochenziel</h3>'));
  const goalCard = html(`
    <div class="card" style="padding:14px">
      <div class="sets-count" style="border:0;margin:0;padding:0">
        <span class="label">Trainings pro Woche</span>
        <div class="stepper">
          <button type="button" class="step-btn" data-action="goal-minus" aria-label="Wochenziel verringern">−</button>
          <span class="value rest-value" data-goal-value>${goalLabel(goal)}</span>
          <button type="button" class="step-btn" data-action="goal-plus" aria-label="Wochenziel erhöhen">+</button>
        </div>
      </div>
    </div>`);
  page.appendChild(goalCard);
  goalCard.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action^="goal-"]');
    if (!btn) return;
    goal = Math.max(1, Math.min(MAX_WEEKLY_GOAL, goal + (btn.dataset.action === 'goal-plus' ? 1 : -1)));
    goalCard.querySelector('[data-goal-value]').textContent = goalLabel(goal);
    await setWeeklyGoal(goal);
  });

  page.appendChild(html('<h3 class="section-title">Erweitert</h3>'));
  const debugRow = html(`
    <ul class="list">
      <li>
        <label class="list-item">
          <div class="grow">
            <div class="title">Debug-Modus</div>
            <div class="sub">Vorschläge erfassen, Pläne anlegen, sortieren und ausblenden, Übungen anlegen, Trainings löschen. Schaltet sich beim Schließen der App aus.</div>
          </div>
          <input type="checkbox" class="switch" role="switch" data-debug-toggle ${isDebug() ? 'checked' : ''} aria-label="Debug-Modus">
        </label>
      </li>
    </ul>`);
  page.appendChild(debugRow);
  debugRow.querySelector('[data-debug-toggle]').addEventListener('change', (e) => {
    setDebug(e.target.checked);
    toast(e.target.checked ? 'Debug-Modus an' : 'Debug-Modus aus');
  });

  const updateBtn = html(`<button type="button" class="btn block secondary mt-lg" data-action="check-update">${icons.refresh}<span>Nach Updates suchen</span></button>`);
  page.appendChild(updateBtn);
  updateBtn.addEventListener('click', async () => {
    const label = updateBtn.querySelector('span');
    updateBtn.disabled = true;
    label.textContent = 'Suche …';
    const result = await checkForUpdate();
    if (result === 'updating') { label.textContent = 'Update wird installiert …'; return; }
    updateBtn.disabled = false;
    label.textContent = 'Nach Updates suchen';
    toast({
      current: `Stark ist aktuell (Version ${APP_VERSION})`,
      offline: 'Keine Internetverbindung',
      unsupported: 'Updates sind hier nicht möglich',
      error: 'Update-Suche fehlgeschlagen',
    }[result]);
  });
  page.appendChild(html(`<p class="app-version" data-version>Version ${esc(APP_VERSION)}</p>`));

  return () => window.removeEventListener('stark:data-changed', onChange);
}

export async function renderSuggestions(page) {
  setTitle('Vorschläge');
  setContext('Einstellungen › Vorschläge');

  const all = await listSuggestions();
  const open = all.filter(s => s.status === 'open');
  const done = all.filter(s => s.status === 'done');

  page.appendChild(html(`
    <div class="card" style="padding:14px;margin-bottom:8px">
      <p class="muted small" style="margin:0 0 12px">
        Neue Vorschläge erfasst du im Debug-Modus auf jedem Bildschirm über die Glühbirne oben links.
        „Prompt kopieren“ erzeugt einen Auftrag für Claude Code mit allen offenen Vorschlägen.
      </p>
      <button type="button" class="btn block" data-action="copy-prompt" ${open.length ? '' : 'disabled'}>
        ${icons.copy}<span>Prompt kopieren${open.length ? ` (${open.length})` : ''}</span>
      </button>
    </div>`));

  const renderItem = (s) => `
    <div class="suggestion ${s.status === 'done' ? 'is-done' : ''}" data-suggestion-id="${esc(s.id)}">
      <div class="suggestion-meta">
        <span class="suggestion-id">${esc(s.id)}</span>
        <span class="status ${s.status}">${s.status === 'done' ? 'erledigt' : 'offen'}</span>
        <span>${esc(formatDate(s.createdAt))}</span>
      </div>
      <p class="suggestion-text">${esc(s.text)}</p>
      <div class="suggestion-context">Kontext: ${esc(describeContext(s.context))}</div>
      ${s.status === 'open' ? `
        <div class="suggestion-actions">
          <button type="button" class="btn ghost" data-action="edit-suggestion" aria-label="Vorschlag ${esc(s.id)} bearbeiten">${icons.edit}<span>Bearbeiten</span></button>
          <button type="button" class="btn ghost" data-action="delete-suggestion" aria-label="Vorschlag ${esc(s.id)} löschen">${icons.trash}<span>Löschen</span></button>
        </div>` : `<div class="suggestion-context">Erledigt am ${esc(formatDate(s.doneAt))}</div>`}
    </div>`;

  page.appendChild(html(`<h3 class="section-title">Offen (${open.length})</h3>`));
  page.appendChild(open.length
    ? html(`<div class="list" id="open-suggestions">${open.map(renderItem).join('')}</div>`)
    : html('<div class="empty" style="padding:20px">Keine offenen Vorschläge.</div>'));

  if (done.length) {
    page.appendChild(html(`<h3 class="section-title">Erledigt (${done.length})</h3>`));
    page.appendChild(html(`<div class="list" id="done-suggestions">${done.map(renderItem).join('')}</div>`));
  }

  page.appendChild(html(`
    <div class="stack mt-lg">
      <button type="button" class="btn plain block" data-action="sync-done">Erledigte jetzt abgleichen</button>
    </div>`));

  page.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'copy-prompt') {
      const ok = await copyText(buildPrompt(open));
      toast(ok ? 'Prompt kopiert – jetzt in Claude Code einfügen' : 'Kopieren nicht möglich');
    }
    if (btn.dataset.action === 'edit-suggestion') {
      const id = btn.closest('[data-suggestion-id]').dataset.suggestionId;
      const s = open.find(x => x.id === id);
      if (!s) return;
      const text = await promptDialog({ title: 'Vorschlag bearbeiten', value: s.text, multiline: true, confirmLabel: 'Speichern' });
      if (!text || text === s.text) return;
      await put('suggestions', { ...s, text });
      toast('Vorschlag gespeichert');
      rerender();
    }
    if (btn.dataset.action === 'delete-suggestion') {
      const id = btn.closest('[data-suggestion-id]').dataset.suggestionId;
      const ok = await confirmDialog({ title: 'Vorschlag löschen?', message: `${id} wird gelöscht.`, confirmLabel: 'Löschen', danger: true });
      if (!ok) return;
      const snapshot = await get('suggestions', id);
      await del('suggestions', id);
      rerender();
      undoToast('Vorschlag gelöscht', async () => { await put('suggestions', snapshot); rerender(); });
    }
    if (btn.dataset.action === 'sync-done') {
      const n = await syncDoneSuggestions();
      toast(n ? `${n === 1 ? '1 Vorschlag' : n + ' Vorschläge'} als erledigt markiert` : 'Keine neuen erledigten Vorschläge');
      if (n) rerender();
    }
  });
}
