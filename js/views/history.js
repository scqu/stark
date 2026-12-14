// Verlauf: Platzhalter. Hier erscheint später das Trainingsprotokoll (Store "workouts").

import { setContext, setTitle } from '../core.js';
import { html } from '../ui.js';

export function renderHistory(page) {
  setTitle('Verlauf');
  setContext('Verlauf');
  page.appendChild(html(`
    <div class="empty">
      <strong>Noch kein Verlauf</strong>
      Hier erscheinen später deine absolvierten Trainings.
    </div>`));
}
