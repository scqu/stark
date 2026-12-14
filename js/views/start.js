// Start: Schriftzug "Stark". Platz für späteren Inhalt.

import { setContext, setTitle } from '../core.js';
import { html } from '../ui.js';
import { reminderNotice } from './common.js';

export async function renderStart(page) {
  setTitle(''); // Der große Schriftzug reicht
  setContext('Start');
  const notice = await reminderNotice();
  if (notice) page.appendChild(notice);
  page.appendChild(html(`
    <section class="hero">
      <h2 class="wordmark">Stark</h2>
    </section>`));
}
