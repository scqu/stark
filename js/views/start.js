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
      <svg class="hero-dumbbell" viewBox="0 0 400 180" role="img" aria-label="Hantel">
        <rect x="100" y="76" width="200" height="28" rx="8"/>
        <rect x="64" y="20" width="40" height="140" rx="16"/>
        <rect x="30" y="44" width="34" height="92" rx="13"/>
        <rect x="296" y="20" width="40" height="140" rx="16"/>
        <rect x="336" y="44" width="34" height="92" rx="13"/>
      </svg>
    </section>`));
}
