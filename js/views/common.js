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

/** Web-Adressen aus einem Notiztext (ohne Satzzeichen am Ende, ohne Doppelte). */
function findLinks(text) {
  const links = new Map();
  for (let raw of String(text || '').match(/\b(?:https?:\/\/|www\.)[^\s<>"„“”]+/gi) || []) {
    raw = raw.replace(/[.,;:!?'…]+$/, '');
    // Schließende Klammer nur behalten, wenn sie zur Adresse gehört
    while (raw.endsWith(')') && raw.split(')').length > raw.split('(').length) raw = raw.slice(0, -1).replace(/[.,;:!?'…]+$/, '');
    try {
      const { href } = new URL(/^www\./i.test(raw) ? `https://${raw}` : raw);
      if (!links.has(href)) links.set(href, raw.replace(/^https?:\/\//i, '').replace(/^www\./i, ''));
    } catch { /* unvollständige Adresse beim Tippen */ }
  }
  return [...links];
}

/**
 * In der App vom Home-Bildschirm öffnet iOS fremde Seiten sonst in einem Fenster innerhalb der App.
 * „x-safari-https:“ übergibt sie an das normale Safari (ab iOS 17; für http gibt es das nicht).
 */
function linkAttrs(href) {
  const homeScreenApp = navigator.standalone === true && navigator.maxTouchPoints > 1;
  return homeScreenApp && href.startsWith('https:')
    ? `href="${esc(`x-safari-${href}`)}"`
    : `href="${esc(href)}" target="_blank" rel="noopener noreferrer"`;
}

function linkListHtml(notes) {
  return findLinks(notes).map(([href, label]) =>
    `<a class="note-link" ${linkAttrs(href)}>${icons.link}<span>${esc(label)}</span></a>`).join('');
}

/** Antippbare Links aus der Notiz; steht direkt unter dem Notizfeld. */
export function noteLinksHtml(notes) {
  return `<div class="note-links" data-note-links>${linkListHtml(notes)}</div>`;
}

/** Links unter einem Notizfeld nach einer Eingabe aktualisieren (nur wenn es welche gibt oder gab). */
export function updateNoteLinks(ta) {
  const box = ta.nextElementSibling;
  const markup = linkListHtml(ta.value);
  if (markup || box.childElementCount) box.innerHTML = markup;
}

export function notesBoxHtml(exerciseId, notes) {
  return `
    <div class="entry-notes" data-notes hidden>
      <textarea class="notes-input" data-notes-input data-exercise-id="${esc(exerciseId)}" rows="3" maxlength="5000"
        placeholder="Notiz zur Übung …" aria-label="Notiz zur Übung">${esc(notes || '')}</textarea>
      ${noteLinksHtml(notes)}
    </div>`;
}

/** Blendet die Notiz unter dem Kopf eines Eintrags ein oder aus (ohne Angabe: umschalten). */
export function toggleNotes(li, open) {
  const box = li.querySelector('[data-notes]');
  if (!box) return;
  box.hidden = open === undefined ? !box.hidden : !open;
  li.querySelector('[data-action="toggle-notes"]').setAttribute('aria-expanded', String(!box.hidden));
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
    root.querySelectorAll('[data-notes-input]').forEach(o => {
      if (o.dataset.exerciseId !== id) return;
      if (o !== ta) o.value = ta.value;
      updateNoteLinks(o);
    });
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
