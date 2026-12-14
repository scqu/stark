// Kalender: Übergibt ein geplantes Training an den iOS-Kurzbefehl „Stark Kalender“.
// Eine PWA kann den Kalender nicht selbst lesen oder ändern. Der Kurzbefehl legt
// den Termin an oder verschiebt ihn, wenn es für diesen Plan an diesem Tag schon
// einen gibt (erkannt an der Kennung in den Notizen). Es verlässt nichts das Gerät.

import { html, icons, openSheet, toast } from './ui.js';

export const SHORTCUT_NAME = 'Stark Kalender';
const DURATION_KEY = 'stark.kalenderDauer';

const pad = (n) => String(n).padStart(2, '0');
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localDateTime = (d) => `${localDay(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Vorschlag: nächste volle Stunde. */
function defaultStart() {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return localDateTime(d);
}

/** Text, den der Kurzbefehl als Wörterbuch liest. start im Format „JJJJ-MM-TT HH:MM“. */
export function shortcutPayload(plan, start, minutes) {
  return JSON.stringify({
    titel: plan.name.trim() || 'Training',
    start: start.replace('T', ' '),
    dauer: minutes,
    id: `stark:${plan.id}:${start.slice(0, 10)}`,
  });
}

export function shortcutUrl(text) {
  return `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}&input=text&text=${encodeURIComponent(text)}`;
}

/** Sheet mit Datum, Uhrzeit und Dauer; „Eintragen“ startet den Kurzbefehl. */
export function openCalendarSheet(plan) {
  const savedMinutes = parseInt(localStorage.getItem(DURATION_KEY), 10) || 60;
  const content = html(`
    <form class="stack">
      <div class="field">
        <label for="cal-start">Beginn</label>
        <input id="cal-start" class="input" type="datetime-local" required value="${defaultStart()}">
      </div>
      <div class="field">
        <label for="cal-dauer">Dauer in Minuten</label>
        <input id="cal-dauer" class="input" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${savedMinutes}">
      </div>
      <p class="muted small" style="margin:0">Öffnet den Kurzbefehl „${SHORTCUT_NAME}“. Gibt es für diesen Plan am selben Tag schon einen Termin, wird er auf die neue Zeit verschoben.</p>
      <button type="submit" class="btn block">${icons.calendar}<span>Eintragen</span></button>
    </form>`);
  const { close } = openSheet({ title: 'Im Kalender eintragen', content });
  content.addEventListener('submit', (e) => {
    e.preventDefault();
    const start = content.querySelector('#cal-start').value;
    const minutes = parseInt(content.querySelector('#cal-dauer').value, 10);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(start)) { toast('Bitte Datum und Uhrzeit wählen'); return; }
    if (!(minutes > 0 && minutes <= 600)) { toast('Bitte eine Dauer von 1 bis 600 Minuten eingeben'); return; }
    localStorage.setItem(DURATION_KEY, String(minutes));
    close();
    location.href = shortcutUrl(shortcutPayload(plan, start.slice(0, 16), minutes));
  });
}
