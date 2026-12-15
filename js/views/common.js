// Gemeinsame Bausteine für mehrere Ansichten.

import { backupReminder } from '../backup.js';
import { html, icons, esc } from '../ui.js';
import { get, saveExercise } from '../db.js';
import { registerFlusher } from '../core.js';

/** Hinweis, wenn das letzte Backup älter als 6 Tage ist (REMINDER_DAYS) (oder es nie eins gab). */
export async function reminderNotice() {
  const r = await backupReminder();
  if (!r) return null;
  const text = r.never
    ? 'Du hast noch kein Backup erstellt.'
    : `Dein letztes Backup ist ${r.days} Tage her.`;
  return html(`
    <a class="notice" href="#/einstellungen" data-backup-reminder>
      ${icons.warn}
      <span><strong>Zeit für ein Backup</strong>${text} Unter Einstellungen › Exportieren sicherst du deine Daten.</span>
    </a>`);
}

// ---------- Notizen einer Übung (einblendbar und bearbeitbar) ----------

export function notesButtonHtml(name) {
  return `<button type="button" class="icon-btn" data-action="toggle-notes" aria-expanded="false" aria-label="Notizen zu ${esc(name)} ein- oder ausblenden">${icons.note}</button>`;
}

export function notesBoxHtml(exerciseId, notes) {
  return `
    <div class="entry-notes" data-notes hidden>
      <textarea class="notes-input" data-notes-input data-exercise-id="${esc(exerciseId)}" rows="3" maxlength="5000"
        placeholder="Notiz zur Übung …" aria-label="Notiz zur Übung">${esc(notes || '')}</textarea>
    </div>`;
}

/** Blendet die Notiz unter dem Kopf eines Eintrags ein oder aus. */
export function toggleNotes(li, btn) {
  const box = li.querySelector('[data-notes]');
  if (!box) return;
  box.hidden = !box.hidden;
  btn.setAttribute('aria-expanded', String(!box.hidden));
  if (!box.hidden) fitTextarea(box.querySelector('[data-notes-input]'));
}

/** Höhe an den Text anpassen, damit immer alles sichtbar ist. */
function fitTextarea(ta) {
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 2 + 'px';
}

/**
 * Speichert Notiz-Änderungen verzögert in der Übung (auch beim Verlassen der Ansicht).
 * Gibt eine Aufräumfunktion zurück, die noch offene Änderungen speichert.
 */
export function bindNotesEditing(root, exById) {
  const pending = new Map();
  let timer = null;
  const flush = async () => {
    clearTimeout(timer);
    const items = [...pending];
    pending.clear();
    for (const [id, notes] of items) {
      const ex = await get('exercises', id);
      if (!ex || ex.notes === notes) continue;
      const saved = await saveExercise({ ...ex, notes });
      if (exById.has(id)) exById.set(id, saved);
    }
  };
  const onInput = (e) => {
    const ta = e.target.closest('[data-notes-input]');
    if (!ta) return;
    const id = ta.dataset.exerciseId;
    pending.set(id, ta.value);
    fitTextarea(ta);
    // Gleiche Übung mehrfach in der Liste: andere Felder mitziehen
    root.querySelectorAll('[data-notes-input]').forEach(o => { if (o !== ta && o.dataset.exerciseId === id) o.value = ta.value; });
    clearTimeout(timer);
    timer = setTimeout(flush, 600);
  };
  root.addEventListener('input', onInput);
  const unregister = registerFlusher(flush);
  return async () => {
    root.removeEventListener('input', onInput);
    await flush();
    unregister();
  };
}
