// Gemeinsame Bausteine für mehrere Ansichten.

import { backupReminder } from '../backup.js';
import { html, icons } from '../ui.js';

/** Hinweis, wenn das letzte Backup älter als 14 Tage ist (oder es nie eins gab). */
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
