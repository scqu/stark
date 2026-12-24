// Selbsttest für Stark (nicht Teil der App, wird vom Service Worker nicht gecacht).
//
// Startet einen kleinen Webserver, der die App unter /stark/ ausliefert (wie GitHub Pages),
// und prüft sie in einem Headless-Chromium mit iPhone-Emulation:
// Offline-Betrieb, Export/Import, Löschwarnung, Drag & Drop, Vorschläge, Updates.
//
// Aufruf (Node.js + Playwright nötig):  node tests/selbsttest.js

/* global window, self, document, indexedDB, caches, getComputedStyle, CSSKeyframesRule -- werden nur in page.evaluate() im Browser verwendet */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const PORT = 8765;
const BASE = `http://localhost:${PORT}/stark/`;
const overrides = new Map(); // Pfad -> Inhalt (simuliert neue Dateien auf dem Server)

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, BASE);
  if (!url.pathname.startsWith('/stark/')) { res.writeHead(404); return res.end(); }
  let rel = decodeURIComponent(url.pathname.slice('/stark/'.length)) || 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'max-age=600' };
  if (overrides.has(rel)) { res.writeHead(200, headers); return res.end(overrides.get(rel)); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, headers); res.end(buf);
  });
});

const results = [];
function check(name, ok, info = '') {
  results.push({ name, ok: !!ok, info });
  console.log(`${ok ? '✅' : '❌'} ${name}${info ? ' – ' + info : ''}`);
}

async function idb(page, fn, ...args) {
  return page.evaluate(async ([src, args]) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('stark'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (store) => new Promise((res) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); });
    const put = (store, v) => new Promise((res) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(v); tx.oncomplete = res; });
    const result = await (new Function('all', 'put', 'args', `return (${src})(all, put, ...args)`))(all, put, args);
    db.close();
    return result;
  }, [fn.toString(), args]);
}

async function waitForController(page) {
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 });
}

async function addExercise(page, name, notes = '') {
  await page.goto(BASE + '#/uebungen/neu');
  await page.fill('#ex-name', name);
  await page.fill('#ex-notes', notes);
  await page.click('.exercise-form button[type=submit]');
  await page.waitForSelector(`#exercise-list >> text=${name}`);
}

async function itemOrder(page) {
  return page.$$eval('#plan-items > .plan-item', els => els.map(e => e.querySelector('.title').textContent));
}

async function touchDrag(page, client, fromSel, toY) {
  const box = await page.locator(fromSel).boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (toY - y) * i / steps }] });
    await page.waitForTimeout(16);
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

(async () => {
  await new Promise(r => server.listen(PORT, r));
  const browser = await chromium.launch();
  const device = devices['iPhone 13'];
  const ctx = await browser.newContext({ ...device, acceptDownloads: true });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://localhost:${PORT}` });
  const page = await ctx.newPage();
  const outgoing = [];
  ctx.on('request', r => { if (r.method() !== 'GET' || !r.url().startsWith(BASE)) outgoing.push(`${r.method()} ${r.url()}`); });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !(m.location().url || '').startsWith('https://example.com')) errors.push(m.text() + ' @ ' + (m.location().url || '?')); });

  try {
    // ---------- Start & Service Worker ----------
    await page.goto(BASE);
    await page.waitForSelector('.hero-dumbbell');
    check('Startseite ohne Schriftzug „Stark“, nur Hantel', !(await page.$('.wordmark')) && !(await page.textContent('#view')).includes('Stark'));
    check('Hantel in Akzentfarbe Lila', await page.evaluate(() =>
      getComputedStyle(document.querySelector('.hero-dumbbell')).fill === 'rgb(124, 58, 237)'));
    check('Glühbirne für Vorschläge auch ohne Debug-Modus sichtbar', await page.isVisible('#suggest-btn'));
    check('Start: Wochenziel 0 von 3, noch kein Training, keine Rekorde', (await page.textContent('[data-week-goal]')).includes('0 von 3 Trainings') &&
      (await page.textContent('[data-last-workout]')).includes('Noch kein Training') && (await page.textContent('[data-recent-records]')).includes('Noch keine'));
    const statsOk = await page.evaluate(async () => {
      const { weekStats, weekStart } = await import('./js/stats.js');
      const { recordEvents } = await import('./js/records.js');
      const now = new Date(2026, 11, 16, 12); // Mittwoch
      const at = (y, m, d) => ({ status: 'finished', startedAt: new Date(y, m, d, 18).toISOString() });
      const ws = [at(2026, 11, 14), at(2026, 11, 15), at(2026, 11, 8), at(2026, 11, 10), at(2026, 11, 3), at(2026, 10, 24), at(2026, 10, 25)];
      const a = weekStats(ws, 2, now); // diese Woche 2, Vorwoche 2, davor 1 -> Serie 2
      const b = weekStats(ws.slice(1), 2, now); // diese Woche erst 1 -> Serie zählt ab Vorwoche (2) -> 1
      const mon = new Date(weekStart(now));
      const set = (weight, reps) => ({ weight, reps, done: true });
      const wo = (id, d, sets) => ({ id, status: 'finished', startedAt: new Date(2026, 11, d).toISOString(), entries: [{ exerciseId: 'x', exerciseName: 'X', sets }] });
      const ev = recordEvents([wo('a', 1, [set(50, 10)]), wo('b', 3, [set(55, 8)]), wo('c', 5, [set(50, 8)]), wo('d', 7, [set(60, 8)])]);
      return a.thisWeek === 2 && a.streak === 2 && a.reached && b.thisWeek === 1 && b.streak === 1 && !b.reached &&
        mon.getDay() === 1 && mon.getDate() === 14 && ev.length === 2 && ev[0].workoutId === 'd' && ev[1].workoutId === 'b';
    });
    check('Wochenziel, Serie und neue Rekorde richtig berechnet', statsOk);
    check('Tab-Leiste nur Start, Pläne, Verlauf', await page.evaluate(() =>
      [...document.querySelectorAll('.tabbar .tab')].map(t => t.dataset.tab).join() === 'start,plaene,verlauf'));
    check('Kopfleiste: Vorschlag oben links, Einstellungen oben rechts', await page.evaluate(() =>
      !!document.querySelector('.topbar-left #suggest-btn') && document.querySelector('.topbar-right #settings-btn')?.getAttribute('href') === '#/einstellungen'));
    check('Keine Animationen oder Übergänge im CSS', await page.evaluate(() =>
      [...document.styleSheets].every(sh => [...sh.cssRules].every(r =>
        !(r instanceof CSSKeyframesRule) && !/(^|[^-])(animation|transition)\s*:/.test(r.cssText)))));
    await waitForController(page);
    const cached = await page.evaluate(async () => (await caches.keys()).join(','));
    check('Service Worker aktiv und Dateien gecacht', cached.includes('stark-1.'), cached);
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope);
    check('Service Worker läuft im Unterpfad /stark/', scope === BASE, scope);

    // ---------- Debug-Modus ----------
    await page.goto(BASE + '#/plaene');
    await page.waitForSelector('.page');
    const noNewPlan = !(await page.$('[data-action=new-plan]'));
    await page.goto(BASE + '#/uebungen');
    await page.waitForSelector('.page');
    const noNewEx = !(await page.waitForSelector('[data-action=new-exercise]', { timeout: 3000 }).catch(() => null));
    check('Ohne Debug-Modus: kein neuer Plan, neue Übung aber möglich', noNewPlan && !noNewEx);
    await page.goto(BASE + '#/einstellungen');
    await page.click('[data-debug-toggle]');
    check('Debug-Modus in den Einstellungen einschaltbar', await page.evaluate(() => sessionStorage.getItem('stark.debug') === '1'));
    const fresh = await ctx.newPage(); // App neu geöffnet: Debug-Modus wieder aus
    await fresh.goto(BASE + '#/einstellungen');
    await fresh.waitForSelector('[data-debug-toggle]');
    check('Debug-Modus ist nach Neustart standardmäßig aus', !(await fresh.isChecked('[data-debug-toggle]')));
    await fresh.close();

    // ---------- Übungen & Plan ----------
    await addExercise(page, 'Bankdrücken', 'Schulterblätter zusammen');
    await addExercise(page, 'Kniebeuge');
    await addExercise(page, 'Klimmzüge');
    check('3 Übungen angelegt', (await page.$$('#exercise-list li')).length === 3);

    await page.goto(BASE + '#/plaene');
    await page.click('[data-action=new-plan]');
    await page.fill('#prompt-input', 'Push A');
    await page.click('.dialog button[type=submit]');
    await page.waitForSelector('#plan-items');
    for (const n of ['Bankdrücken', 'Kniebeuge', 'Bankdrücken']) {
      await page.click('[data-action=add-item]');
      await page.click(`.sheet [data-pick]:has-text("${n}")`);
      await page.waitForSelector('.overlay', { state: 'detached' });
    }
    check('Plan mit 3 Einträgen (Übung doppelt erlaubt)', JSON.stringify(await itemOrder(page)) === JSON.stringify(['Bankdrücken', 'Kniebeuge', 'Bankdrücken']));

    const first = page.locator('#plan-items > .plan-item').first();
    await first.locator('[data-action=sets-plus]').click();
    await first.locator('.set-row').nth(0).locator('[data-field=weight]').fill('62,5');
    await first.locator('.set-row').nth(1).locator('[data-action=weight-plus]').click();
    await first.locator('.set-row').nth(1).locator('[data-action=weight-plus]').click();
    await first.locator('.set-row').nth(0).locator('[data-field=reps]').fill('8');
    await page.waitForTimeout(700);

    // Verschiebemodus: Griffe nur nach Tippen auf den Knopf unten
    const gripsHidden = await page.$$eval('#plan-items .drag-handle', els => els.every(el => getComputedStyle(el).display === 'none'));
    await page.click('[data-action=toggle-reorder]');
    const gripsShown = await page.$$eval('#plan-items .drag-handle', els => els.every(el => getComputedStyle(el).display !== 'none'));
    check('Verschieben nur im Verschiebemodus (Knopf unten)', gripsHidden && gripsShown && (await page.textContent('[data-action=toggle-reorder]')).includes('Fertig'));

    // Drag & Drop per Maus: zweiten Eintrag nach oben
    const handles = page.locator('#plan-items .drag-handle');
    await handles.nth(1).scrollIntoViewIfNeeded();
    const hb = await handles.nth(1).boundingBox();
    const tb = await handles.nth(0).boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2, tb.y - 10, { steps: 10 });
    await page.mouse.up();
    check('Drag & Drop (Maus) ändert Reihenfolge', JSON.stringify(await itemOrder(page)) === JSON.stringify(['Kniebeuge', 'Bankdrücken', 'Bankdrücken']), (await itemOrder(page)).join(', '));

    // Drag & Drop per Touch: Kniebeuge ans Ende
    const client = await ctx.newCDPSession(page);
    const lastBox = await page.locator('#plan-items > .plan-item').last().boundingBox();
    await touchDrag(page, client, '#plan-items > .plan-item:first-child .drag-handle', lastBox.y + lastBox.height + 40);
    await page.waitForTimeout(500);
    check('Drag & Drop (Touch) ändert Reihenfolge', JSON.stringify(await itemOrder(page)) === JSON.stringify(['Bankdrücken', 'Bankdrücken', 'Kniebeuge']), (await itemOrder(page)).join(', '));

    // Wiederholungsbereich pro Übung mit Hinweis unter dem Satz
    await page.click('[data-action=toggle-reorder]');
    const firstItem = page.locator('#plan-items > .plan-item').first();
    await firstItem.locator('[data-range=repMin]').fill('9');
    await firstItem.locator('[data-range=repMax]').fill('12');
    const hint0 = firstItem.locator('.set-row').nth(0).locator('[data-hint]');
    check('Plan: Hinweis „Gewicht reduzieren“ unter dem Bereich', await hint0.isVisible() && (await hint0.textContent()).includes('reduzieren') && !(await firstItem.locator('.set-row').nth(1).locator('[data-hint]').isVisible()));
    const pNotesHidden = !(await firstItem.locator('[data-notes]').isVisible());
    await firstItem.locator('[data-action=toggle-notes]').click();
    const pNotes = firstItem.locator('[data-notes-input]');
    await pNotes.focus();
    check('Notizfeld beim Bearbeiten lila umrandet (nicht blau)', await pNotes.evaluate(el => getComputedStyle(el).outlineColor === 'rgb(124, 58, 237)'));
    const pNotesShown = await pNotes.isVisible() && (await pNotes.inputValue()) === 'Schulterblätter zusammen';
    await pNotes.fill('Zeile 1\nZeile 2\nZeile 3\nZeile 4\nZeile 5\nZeile 6\nZeile 7');
    check('Notizfeld wächst mit dem Text (alles sichtbar)', await pNotes.evaluate(el => el.scrollHeight <= el.clientHeight + 2 && el.clientHeight > 120));
    // Links in Notizen: antippbar, in der Home-Bildschirm-App über x-safari-https im normalen Safari
    const linkBox = firstItem.locator('[data-note-links]');
    const hrefs = () => linkBox.locator('a').evaluateAll(as => as.map(a => [a.getAttribute('href'), a.target].join('|')).join(' '));
    const linkNote = 'Video: https://example.com/a?b=1&c=2. (www.example.com/x_(y)) https://example.com/a?b=1&c=2 http://example.com/alt <b>';
    await pNotes.fill(linkNote);
    const inBrowser = await hrefs();
    check('Notizen: Links antippbar (Satzzeichen, Klammern, Doppelte)', inBrowser === 'https://example.com/a?b=1&c=2|_blank https://www.example.com/x_(y)|_blank http://example.com/alt|_blank', inBrowser);
    check('Notizen: Links groß genug zum Antippen', (await linkBox.locator('a').first().boundingBox()).height >= 44);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    });
    await pNotes.fill(linkNote + ' ');
    const inApp = await hrefs();
    check('Notizen: Home-Bildschirm-App öffnet https-Links in Safari', inApp === 'x-safari-https://example.com/a?b=1&c=2| x-safari-https://www.example.com/x_(y)| http://example.com/alt|_blank', inApp);
    await page.evaluate(() => { delete navigator.standalone; delete navigator.maxTouchPoints; });
    if (process.env.SHOT) await firstItem.screenshot({ path: process.env.SHOT });
    await pNotes.fill('Schulterblätter zusammen, Brust raus');
    check('Notizen ohne Link zeigen keine Linkzeile', (await linkBox.locator('a').count()) === 0);
    await page.waitForTimeout(900);
    const exAfterPlan = await idb(page, async (all) => (await all('exercises')).find(e => e.name === 'Bankdrücken'));
    check('Plan: Notizen einblendbar und bearbeitbar', pNotesHidden && pNotesShown && exAfterPlan.notes === 'Schulterblätter zusammen, Brust raus', exAfterPlan.notes);
    await page.waitForTimeout(700);

    await page.reload();
    await page.waitForSelector('#plan-items');
    const plan = (await idb(page, async (all) => all('plans')))[0];
    const planSets = plan.items.reduce((n, i) => n + i.sets.length, 0);
    check('Plan zeigt oben Anzahl Übungen und Sätze', (await page.textContent('[data-plan-summary]')) === `${plan.items.length} Übungen · ${planSets} Sätze`, await page.textContent('[data-plan-summary]'));
    check('Plan: Wiederholungsbereich gespeichert', plan.items[0].repMin === 9 && plan.items[0].repMax === 12, JSON.stringify([plan.items[0].repMin, plan.items[0].repMax]));
    const s = plan.items[0].sets;
    check('Sollwerte gespeichert (4 Sätze, 62,5 kg × 8, 0,5er-Schritte)',
      s.length === 4 && s[0].weight === 62.5 && s[0].reps === 8 && s[1].weight === 1,
      JSON.stringify(s));
    check('Reihenfolge nach Neuladen erhalten', JSON.stringify(await itemOrder(page)) === JSON.stringify(['Bankdrücken', 'Bankdrücken', 'Kniebeuge']));

    // ---------- Vorschläge ----------
    await page.click('#suggest-btn');
    const ctxText = await page.textContent('.context-box');
    check('Vorschlag-Fenster zeigt Kontext (Bildschirm + Plan)', ctxText.includes('Trainingsplan bearbeiten') && ctxText.includes('Push A'), ctxText.trim().replace(/\s+/g, ' '));
    await page.fill('#suggest-text', 'Pausentimer zwischen den Sätzen');
    await page.click('.suggest-form button[type=submit]');
    await page.waitForSelector('.overlay', { state: 'detached' });
    const sugg = (await idb(page, async (all) => all('suggestions')))[0];
    check('Vorschlag mit ID, Datum, Kontext, Text, Status gespeichert',
      /^V-\d{8}-[A-Z0-9]{4}$/.test(sugg.id) && sugg.createdAt && sugg.context.screen === 'Trainingsplan bearbeiten' && sugg.status === 'open',
      sugg.id);

    await page.goto(BASE + '#/einstellungen/vorschlaege');
    await page.click('[data-action=copy-prompt]');
    await page.waitForTimeout(300);
    const prompt = await page.evaluate(() => navigator.clipboard.readText());
    check('Prompt bittet bei Unklarheiten um Rückfrage', prompt.includes('frage bei mir nach'));
    check('„Prompt kopieren“ enthält offene Vorschläge + Anweisungen',
      prompt.includes(sugg.id) && prompt.includes('Pausentimer') && prompt.includes('suggestions-done.json') && prompt.includes('App-Version'));
    // Vorschlag bearbeiten
    await page.click('[data-action=edit-suggestion]');
    await page.fill('.dialog #prompt-input', 'Pausentimer zwischen den Sätzen, 90 s');
    await page.click('.dialog button[type=submit]');
    await page.waitForSelector('.overlay', { state: 'detached' });
    await page.waitForTimeout(300);
    const edited = (await idb(page, async (all) => all('suggestions')))[0];
    check('Offenen Vorschlag bearbeiten', edited.text.endsWith('90 s') && edited.id === sugg.id && (await page.textContent('#open-suggestions')).includes('90 s'));
    check('Prompt enthält keine Namen oder IDs von Plänen oder Übungen', !prompt.includes('Push A') && !prompt.includes('Bankdrücken') && !prompt.includes('Kniebeuge') && !prompt.includes(plan.id) && prompt.includes('#/plaene/…'));

    // ---------- Löschwarnung ----------
    const kb = await idb(page, async (all) => (await all('exercises')).find(e => e.name === 'Kniebeuge'));
    await page.goto(BASE + '#/uebungen/' + kb.id);
    await page.click('[data-action=delete]');
    const warn = await page.textContent('.dialog');
    check('Löschwarnung nennt betroffenen Plan', warn.includes('in Plänen verwendet') && warn.includes('Push A') && warn.includes('auch dort entfernt'), warn.replace(/\s+/g, ' ').slice(0, 140));
    await page.click('.dialog button:has-text("Abbrechen")');
    check('Abbrechen lässt Übung bestehen', !!(await idb(page, async (all, put, id) => (await all('exercises')).find(e => e.id === id), kb.id)));
    await page.click('[data-action=delete]');
    await page.click('.dialog button:has-text("Trotzdem löschen")');
    await page.waitForSelector('#exercise-list');
    const after = await idb(page, async (all) => ({ ex: await all('exercises'), plans: await all('plans') }));
    check('Übung gelöscht und aus Plan entfernt', !after.ex.some(e => e.name === 'Kniebeuge') && after.plans[0].items.every(i => i.exerciseId !== kb.id) && after.plans[0].items.length === 2);

    const kz = after.ex.find(e => e.name === 'Klimmzüge');
    await page.goto(BASE + '#/uebungen/' + kz.id);
    await page.click('[data-action=delete]');
    const plain = await page.textContent('.dialog');
    check('Ungenutzte Übung: einfache Löschbestätigung ohne Planwarnung', plain.includes('Übung löschen?') && !plain.includes('Plänen'));
    await page.click('.dialog button:has-text("Löschen")');
    await page.waitForSelector('#exercise-list');
    await page.click('.toast [data-toast-action]');
    await page.waitForSelector(`#exercise-list [data-exercise-id="${kz.id}"]`);
    check('Rückgängig nach dem Löschen einer Übung', !!(await idb(page, async (all, put, id) => (await all('exercises')).find(e => e.id === id), kz.id)));
    await page.goto(BASE + '#/uebungen/' + kz.id);
    await page.click('[data-action=delete]');
    await page.click('.dialog button:has-text("Löschen")');
    await page.waitForSelector('#exercise-list');

    // ---------- Export (Teilen-Menü) ----------
    await page.goto(BASE + '#/einstellungen');
    await page.waitForSelector('[data-action=export]');
    await page.evaluate(() => {
      window.__shared = null;
      navigator.canShare = () => true;
      navigator.share = async (d) => { window.__shared = { name: d.files[0].name, text: await d.files[0].text() }; };
    });
    await page.click('[data-action=export]');
    await page.waitForFunction(() => window.__shared);
    const shared = await page.evaluate(() => window.__shared);
    const backup = JSON.parse(shared.text);
    check('Export über Teilen-Menü (Web Share API)', /^stark-backup-\d{4}-\d{2}-\d{2}\.json$/.test(shared.name) && backup.format === 'stark-backup', shared.name);
    check('Export enthält Übungen, Pläne, Vorschläge',
      backup.data.exercises.length === 1 && backup.data.plans.length === 1 && backup.data.suggestions.length === 1);
    await page.waitForTimeout(300);
    check('Letztes Backup wird vermerkt', !(await page.textContent('[data-last-backup]')).includes('noch nie'));

    // Export-Fallback: Download
    await page.evaluate(() => { navigator.canShare = undefined; });
    await page.waitForSelector('[data-action=export]');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export]')]);
    const dlPath = await download.path();
    const dl = JSON.parse(fs.readFileSync(dlPath, 'utf8'));
    check('Export-Fallback als Download', dl.data.plans[0].name === 'Push A', download.suggestedFilename());

    // Teil-Backup: nur ausgewählte Datenarten
    await page.uncheck('[data-backup-types] [data-type=suggestions]');
    await page.uncheck('[data-backup-types] [data-type=workouts]');
    const exLocked = await page.isDisabled('[data-backup-types] [data-type=exercises]') && await page.isChecked('[data-backup-types] [data-type=exercises]');
    await page.waitForTimeout(300);
    const [dlPart] = await Promise.all([page.waitForEvent('download'), page.click('[data-action=export]')]);
    const part = JSON.parse(fs.readFileSync(await dlPart.path(), 'utf8'));
    const partText = JSON.stringify(part);
    check('Teil-Backup: Auswahl der Datenarten (Pläne brauchen Übungen)', exLocked && dlPart.suggestedFilename().endsWith('-uebungen-plaene.json') &&
      JSON.stringify(part.include) === '["exercises","plans"]' && !part.data.suggestions && !part.data.workouts && part.data.plans.length === 1, dlPart.suggestedFilename());
    await page.uncheck('[data-backup-types] [data-type=plans]');
    const exFree = !(await page.isDisabled('[data-backup-types] [data-type=exercises]'));
    await page.uncheck('[data-backup-types] [data-type=exercises]');
    check('Teil-Backup: ohne Auswahl kein Export', exFree && await page.isDisabled('[data-action=export]'));
    for (const k of ['exercises', 'plans', 'workouts', 'suggestions']) await page.check(`[data-backup-types] [data-type=${k}]`);
    await page.waitForTimeout(300);
    const typesMeta = await idb(page, async (all) => (await all('meta')).find(m => m.key === 'backupTypes'));
    check('Auswahl wird gemerkt', typesMeta && typesMeta.value.length === 4);

    // ---------- Import in frische App ----------
    const ctx2 = await browser.newContext({ ...device });
    const p2 = await ctx2.newPage();
    p2.on('pageerror', e => errors.push('[ctx2] ' + e.message));
    await p2.goto(BASE + '#/einstellungen');
    await p2.waitForSelector('[data-action=import]');
    await p2.setInputFiles('[data-import-input]', { name: 'kaputt.json', mimeType: 'application/json', buffer: Buffer.from('{"foo": 1}') });
    await p2.waitForSelector('.dialog');
    check('Ungültige Datei wird abgelehnt', (await p2.textContent('.dialog')).includes('Import nicht möglich'));
    await p2.click('.dialog button');

    await p2.evaluate(() => sessionStorage.setItem('stark.debug', '1'));
    await addExercise(p2, 'Wird ersetzt');
    await p2.goto(BASE + '#/einstellungen');
    await p2.waitForSelector('[data-action=import]');
    await p2.setInputFiles('[data-import-input]', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(shared.text) });
    await p2.waitForSelector('.dialog');
    const q = await p2.textContent('.dialog');
    check('Import fragt, ob bestehende Daten ersetzt werden', q.includes('ersetzt') && q.includes('1 Übung'));
    await p2.click('.dialog button:has-text("Bestehende Daten ersetzen")');
    await p2.waitForTimeout(500);
    const imported = await idb(p2, async (all) => ({ ex: await all('exercises'), plans: await all('plans'), sg: await all('suggestions') }));
    check('Import „Ersetzen“ stellt Daten exakt wieder her',
      imported.ex.length === 1 && imported.ex[0].name === 'Bankdrücken' && imported.plans[0].items[0].sets[0].weight === 62.5 && imported.sg[0].id === sugg.id);

    await addExercise(p2, 'Zusatzübung');
    await p2.goto(BASE + '#/einstellungen');
    await p2.waitForSelector('[data-action=import]');
    await p2.setInputFiles('[data-import-input]', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(shared.text) });
    await p2.click('.dialog button:has-text("Zusammenführen")');
    await p2.waitForTimeout(500);
    const merged = await idb(p2, async (all) => (await all('exercises')).map(e => e.name).sort());
    check('Import „Zusammenführen“ behält bestehende Daten', JSON.stringify(merged) === JSON.stringify(['Bankdrücken', 'Zusatzübung']));
    await p2.goto(BASE + '#/start');
    await p2.goto(BASE + '#/einstellungen');
    await p2.waitForSelector('[data-action=import]');
    await p2.setInputFiles('[data-import-input]', { name: 'teil.json', mimeType: 'application/json', buffer: Buffer.from(partText) });
    await p2.waitForSelector('.dialog');
    const qPart = await p2.textContent('.dialog');
    await p2.click('.dialog button:has-text("Bestehende Daten ersetzen")');
    await p2.waitForTimeout(500);
    const afterPart = await idb(p2, async (all) => ({ ex: (await all('exercises')).map(e => e.name), sg: (await all('suggestions')).length }));
    check('Teil-Backup ersetzt nur enthaltene Datenarten', qPart.includes('Teil-Backup') && JSON.stringify(afterPart.ex) === '["Bankdrücken"]' && afterPart.sg === 1, JSON.stringify(afterPart));
    await ctx2.close();

    // ---------- Offline ----------
    await ctx.setOffline(true);
    const netOk = await page.evaluate(() => fetch('https://example.com/', { mode: 'no-cors' }).then(() => true, () => false));
    check('Offline-Modus aktiv (Netz blockiert)', !netOk);
    await page.goto(BASE + '#/plaene');
    await page.reload(); // vollständiger Neustart der Seite ohne Netz
    await page.waitForSelector('#plan-list');
    check('Offline: App startet und zeigt gespeicherte Pläne', (await page.textContent('#plan-list')).includes('Push A'));
    await page.goto(BASE + '#/uebungen');
    await page.waitForSelector('#exercise-list');
    check('Offline: Übungen verfügbar', (await page.textContent('#exercise-list')).includes('Bankdrücken'));
    await page.screenshot({ path: path.join(require('os').tmpdir(), 'stark-offline.png') }).catch(() => {});
    const p3 = await ctx.newPage(); // neuer Tab, wie ein Kaltstart vom Home-Bildschirm
    await p3.goto(BASE);
    await p3.waitForSelector('.hero-dumbbell');
    check('Offline: Kaltstart in neuem Tab', await p3.isVisible('.hero-dumbbell'));
    await p3.close();
    await ctx.setOffline(false);

    // ---------- suggestions-done.json ----------
    overrides.set('suggestions-done.json', JSON.stringify({ done: [sugg.id] }));
    await page.goto(BASE + '#/start');
    await page.reload();
    await page.waitForFunction(async (id) => {
      const db = await new Promise(r => { const q = indexedDB.open('stark'); q.onsuccess = () => r(q.result); });
      const s = await new Promise(r => { const q = db.transaction('suggestions').objectStore('suggestions').get(id); q.onsuccess = () => r(q.result); });
      db.close();
      return s && s.status === 'done';
    }, sugg.id, { timeout: 10000 }).catch(() => {});
    const doneS = (await idb(page, async (all) => all('suggestions')))[0];
    check('suggestions-done.json markiert Vorschlag als erledigt', doneS.status === 'done' && doneS.doneAt);

    // ---------- Update ----------
    overrides.set('version.js', fs.readFileSync(path.join(ROOT, 'version.js'), 'utf8').replace(/APP_VERSION = '[^']+'/, "APP_VERSION = '9.9.9'"));
    overrides.set('sw.js', fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').replace(/SW_VERSION = '[^']+'/, "SW_VERSION = '9.9.9'"));
    // Der Browser findet die neue Version selbst – sie darf aber erst nach Knopfdruck aktiv werden
    const oldVersion = await page.evaluate(() => self.APP_VERSION);
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
    await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then(r => !!r.waiting), null, { timeout: 15000 }).catch(() => {});
    await page.reload();
    await page.waitForSelector('.hero-dumbbell');
    await page.waitForTimeout(500);
    const vWait = await page.evaluate(() => self.APP_VERSION);
    check('Update: neue Version wartet ohne Knopfdruck', vWait === oldVersion && await page.evaluate(() => navigator.serviceWorker.getRegistration().then(r => !!r.waiting)), `Version ${vWait}`);
    await page.click('#settings-btn');
    await page.waitForSelector('[data-action=check-update]');
    await page.click('[data-action=check-update]');
    await page.waitForFunction(() => self.APP_VERSION === '9.9.9', null, { timeout: 15000 }).catch(() => {});
    const v = await page.evaluate(() => self.APP_VERSION);
    const keys = await page.evaluate(async () => (await caches.keys()).join(','));
    check('Update: „Nach Updates suchen“ übernimmt neue Version', v === '9.9.9' && keys === 'stark-9.9.9', `Version ${v}, Caches ${keys}`);
    await page.waitForSelector('[data-action=check-update]');
    await page.click('[data-action=check-update]');
    await page.waitForSelector('.toast');
    check('Update: ohne neue Version Hinweis „aktuell“', (await page.textContent('.toast')).includes('aktuell'));
    // Overrides bleiben aktiv, sonst würde der Service Worker mitten im Test zurück-„aktualisieren“.

    // ---------- Pausentimer einstellen (90 s → 15 s) ----------
    await page.goto(BASE + '#/einstellungen');
    await page.waitForSelector('[data-action=rest-minus]');
    const restDefault = (await page.textContent('[data-rest-value]')).trim();
    for (let k = 0; k < 5; k++) await page.click('[data-action=rest-minus]');
    await page.waitForTimeout(300);
    const restMeta = await idb(page, async (all) => (await all('meta')).find(m => m.key === 'restSeconds'));
    check('Pausentimer in den Einstellungen änderbar (Standard 1:30)', restDefault === '1:30 min' && (await page.textContent('[data-rest-value]')).trim() === '0:15 min' && restMeta && restMeta.value === 15, restDefault);

    // ---------- Training ausführen ----------
    await page.goto(BASE + '#/plaene');
    await page.reload();
    await page.waitForSelector('#plan-list [data-action=play]');
    await page.click('#plan-list [data-action=play]');
    await page.waitForSelector('#workout-entries');
    check('Play-Button startet Training aus dem Plan', page.url().endsWith('#/training') && (await page.$$('#workout-entries > .plan-item')).length === 2);
    const e1 = page.locator('#workout-entries > .plan-item').first().locator('.set-row');
    check('Training startet eingeklappt bis auf die erste Übung', await page.$$eval('#workout-entries > .plan-item', els => !els[0].classList.contains('collapsed') && els.slice(1).every(el => el.classList.contains('collapsed'))));
    check('Sollwerte sind im Training vorausgefüllt', (await e1.nth(0).locator('[data-field=weight]').inputValue()) === '62,5' && (await e1.nth(0).locator('[data-field=reps]').inputValue()) === '8');
    const firstEntry = page.locator('#workout-entries > .plan-item').first();
    const trashBefore = await firstEntry.locator('[data-action=remove-entry]').isVisible();
    await e1.nth(0).locator('[data-action=toggle-done]').click();
    const restTxt = (await page.textContent('[data-rest-text]')).trim();
    const restEnd = await idb(page, async (all) => (await all('workouts')).find(x => x.status === 'active').restEndsAt);
    check('Pausentimer startet nach abgehaktem Satz (feste Endzeit gespeichert)', await page.isVisible('[data-rest]') && /^Pause 0:1\d$/.test(restTxt) && restEnd && Date.parse(restEnd) > Date.now(), restTxt);
    await page.click('[data-action=rest-plus]');
    const restPlus = (await page.textContent('[data-rest-text]')).trim();
    await page.click('[data-action=rest-minus]');
    const restMinus = (await page.textContent('[data-rest-text]')).trim();
    check('Pausentimer: +15 / −15 Sekunden', /^Pause 0:(2\d|30)$/.test(restPlus) && /^Pause 0:1\d$/.test(restMinus), `${restPlus} / ${restMinus}`);
    await page.goto(BASE + '#/verlauf');
    await page.waitForSelector('.notice.info');
    check('Verlauf: „läuft seit … Uhr“', /läuft seit \d\d:\d\d Uhr/.test(await page.textContent('.notice.info')));
    await page.goto(BASE + '#/training');
    await page.waitForSelector('#workout-entries');
    check('Löschen-Knopf verschwindet nach dem ersten erledigten Satz', trashBefore && !(await firstEntry.locator('[data-action=remove-entry]').isVisible()));
    await firstEntry.locator('[data-action=toggle-notes]').click();
    const wNotes = firstEntry.locator('[data-notes-input]');
    check('Notizen der Übung im Training einblendbar', await wNotes.isVisible() && (await wNotes.inputValue()).includes('Brust raus'));
    await wNotes.fill('Schulterblätter zusammen, Brust raus, Füße fest');
    await page.waitForTimeout(900);
    const exAfterWo = await idb(page, async (all) => (await all('exercises')).find(e => e.name === 'Bankdrücken'));
    check('Training: eingeblendete Notiz bearbeitbar (in der Übung gespeichert)', exAfterWo.notes.endsWith('Füße fest'), exAfterWo.notes);
    check('Wiederholungsbereich auch in der Übung', (await firstEntry.locator('.plan-item-body .sets-range').textContent()).trim() === '9–12');
    await e1.nth(1).locator('[data-field=weight]').fill('65');
    await e1.nth(1).locator('[data-action=toggle-done]').click();
    await e1.nth(2).locator('[data-action=reps-plus]').click();
    check('Plus/Minus bei Wiederholungen im Training', (await e1.nth(2).locator('[data-field=reps]').inputValue()) === '11');
    check('Training: kein Wiederholungsbereich unter dem Übungstitel', !(await firstEntry.locator('.plan-item-head').textContent()).includes('9–12'));
    const wGrips = await page.$$eval('#workout-entries .drag-handle', els => els.every(el => getComputedStyle(el).display === 'none'));
    await page.click('#workout-entries ~ .stack [data-action=toggle-reorder]');
    const colBefore = await page.locator('#workout-entries > .plan-item').nth(1).evaluate(el => el.classList.contains('collapsed'));
    await page.locator('#workout-entries > .plan-item').nth(1).locator('[data-action=toggle-collapse]').click();
    check('Verschiebemodus: kein Auf-/Zuklappen', colBefore === await page.locator('#workout-entries > .plan-item').nth(1).evaluate(el => el.classList.contains('collapsed')));
    const wGripsOn = await page.$$eval('#workout-entries .drag-handle', els => els.every(el => getComputedStyle(el).display !== 'none'));
    await page.click('#workout-entries ~ .stack [data-action=toggle-reorder]');
    check('Training: Verschieben nur im Verschiebemodus', wGrips && wGripsOn);
    const doneNoHint = !(await e1.nth(0).locator('[data-hint]').isVisible()); // Satz 1 ist abgehakt (8 Wdh.)
    for (let k = 0; k < 2; k++) await e1.nth(3).locator('[data-action=reps-minus]').click();
    const t0 = await e1.nth(3).locator('[data-hint]').isVisible() ? await e1.nth(3).locator('[data-hint]').textContent() : '';
    for (let k = 0; k < 2; k++) await e1.nth(3).locator('[data-action=reps-plus]').click();
    for (let k = 0; k < 3; k++) await e1.nth(3).locator('[data-action=reps-plus]').click();
    const t3 = await e1.nth(3).locator('[data-hint]').isVisible() ? await e1.nth(3).locator('[data-hint]').textContent() : '';
    for (let k = 0; k < 3; k++) await e1.nth(3).locator('[data-action=reps-minus]').click();
    check('Training: Hinweis reduzieren/erhöhen je nach Bereich', t0.includes('reduzieren') && t3.includes('erhöhen') && !(await e1.nth(3).locator('[data-hint]').isVisible()), `${t0} | ${t3}`);
    for (let k = 0; k < 3; k++) await e1.nth(3).locator('[data-action=reps-plus]').click();
    await e1.nth(3).locator('[data-action=toggle-done]').click();
    const hintDone = await e1.nth(3).locator('[data-hint]').isVisible();
    await e1.nth(3).locator('[data-action=toggle-done]').click();
    const hintUndone = await e1.nth(3).locator('[data-hint]').isVisible();
    for (let k = 0; k < 3; k++) await e1.nth(3).locator('[data-action=reps-minus]').click();
    check('Training: abgehakter Satz ohne Hinweis „Gewicht erhöhen“', doneNoHint && !hintDone && hintUndone);
    const pct = (await page.textContent('[data-progress-pct]')).trim();
    check('Fortschrittsleiste zeigt erledigte Sätze', pct === '29 %' && (await page.textContent('[data-progress]')).includes('2 von 7'), pct);
    await page.locator('#workout-entries > .plan-item').nth(1).locator('[data-action=toggle-collapse]').click();
    const expanded = await page.locator('#workout-entries > .plan-item').nth(1).evaluate(el => !el.classList.contains('collapsed'));
    await page.locator('#workout-entries > .plan-item').nth(1).locator('[data-action=toggle-collapse]').click();
    check('Übung im Training auf- und einklappbar', expanded && await page.locator('#workout-entries > .plan-item').nth(1).evaluate(el => el.classList.contains('collapsed') && getComputedStyle(el.querySelector('.plan-item-body')).display === 'none'));
    await page.click('[data-action=add-entry]');
    await page.click('.sheet [data-action=create-exercise]');
    await page.fill('#prompt-input', 'Seitheben');
    await page.click('.dialog button[type=submit]');
    await page.waitForSelector('#workout-entries > .plan-item:nth-child(3)');
    check('Übung im Training hinzufügen', (await page.textContent('#workout-entries')).includes('Seitheben'));
    // Erste Übung einklappen, dann Seitheben komplett abhaken: Seitheben klappt zu, nächste offene Übung auf
    await page.locator('#workout-entries > .plan-item').nth(0).locator('[data-action=toggle-collapse]').click();
    await page.locator('#workout-entries > .plan-item').nth(2).locator('[data-action=toggle-done]').first().click();
    check('Fertige Übung rückt nach oben und klappt zu, nächste offene klappt auf', await page.$$eval('#workout-entries > .plan-item', els =>
      els[0].textContent.includes('Seitheben') && els[0].classList.contains('collapsed') && !els[1].classList.contains('collapsed') && els[2].classList.contains('collapsed')));
    check('Fertige Übung hellgrau', await page.$$eval('#workout-entries > .plan-item', els =>
      els[0].classList.contains('all-done') && !els[1].classList.contains('all-done') && getComputedStyle(els[0]).backgroundColor === 'rgb(230, 230, 234)' && getComputedStyle(els[0].querySelector('.plan-item-head')).opacity === '0.45'));
    await page.waitForTimeout(500);
    check('Stoppuhr läuft', /^\d+:\d\d$/.test((await page.textContent('[data-timer]')).trim()));

    await page.goto(BASE + '#/uebungen');
    await page.waitForSelector('#exercise-list');
    check('Banner über der Tab-Leiste zeigt laufendes Training', await page.isVisible('#workout-banner') && (await page.textContent('#workout-banner')).includes('Push A'));
    const bannerSets = await page.textContent('[data-banner-sets]');
    check('Banner zeigt erledigte Sätze des ganzen Trainings', bannerSets === '3/8', bannerSets);
    await browser.startTracing(page, { categories: ['disabled-by-default-devtools.timeline.frame'] });
    await page.waitForTimeout(5000);
    const frames = JSON.parse((await browser.stopTracing()).toString()).traceEvents.filter(e => e.name === 'DrawFrame').length;
    check('Akku: im Leerlauf (5 s, Banner sichtbar) kaum Neuzeichnen', frames < 30, `${frames} Bilder`);
    check('Akku: Banner ohne Dauer-Animation', await page.evaluate(() => [...document.querySelectorAll('#workout-banner, #workout-banner *')].every(el => getComputedStyle(el).animationName === 'none')));
    const pausedOk = await page.evaluate(async () => {
      const el = document.querySelector('[data-banner-time]');
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      const before = el.textContent;
      await new Promise(r => setTimeout(r, 2300));
      const stillSame = el.textContent === before;
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise(r => setTimeout(r, 1300));
      return stillSame && el.textContent !== before;
    });
    check('Akku: Sekundentakt schläft im Hintergrund und läuft danach weiter', pausedOk);
    await page.goto(BASE + '#/plaene');
    await page.waitForSelector('#plan-list [data-action=play]');
    await page.click('#plan-list [data-action=play]');
    await page.waitForSelector('.dialog');
    check('Zweites Training: nur Hinweis, dass schon eins läuft', (await page.textContent('.dialog')).includes('läuft bereits'));
    await page.click('.dialog button:has-text("OK")');
    const activeCount = await idb(page, async (all) => (await all('workouts')).filter(w => w.status === 'active').length);
    check('Immer nur ein aktives Training', activeCount === 1);

    // Bereich fehlt im laufenden Training (z. B. vor dem Eintragen gestartet): wird aus dem Plan nachgetragen
    await idb(page, async (all, put) => {
      const w = (await all('workouts')).find(x => x.status === 'active');
      w.entries.forEach(e => { delete e.repMin; delete e.repMax; });
      w.restEndsAt = new Date(Date.now() + 1500).toISOString(); // Pause läuft, während die App „zu“ ist
      await put('workouts', w);
    });
    await page.reload();
    await page.click('#workout-banner');
    await page.waitForSelector('#workout-entries .sets-range');
    await page.waitForTimeout(2500);
    check('Pause läuft bei geschlossener App weiter und meldet das Ende', (await page.textContent('[data-rest-text]')).includes('vorbei'));
    check('Pause: Überspringen mittig zwischen −15 und +15', await page.$$eval('[data-rest] .rest-actions > button', els => els.map(e => e.dataset.action).join() === 'rest-minus,skip-rest,rest-plus'));
    await page.click('[data-action=skip-rest]');
    check('Pause lässt sich wegklicken', !(await page.isVisible('[data-rest]')));
    check('Wiederholungsbereich wird aus dem Plan nachgetragen', (await page.locator('#workout-entries > .plan-item').nth(1).locator('.sets-range').textContent()).includes('9–12'));
    await page.waitForSelector('#workout-entries');
    const r1 = page.locator('#workout-entries > .plan-item').nth(1).locator('.set-row'); // hinter der fertigen Übung
    check('Eingeklappter Zustand bleibt nach Neuladen', await page.locator('#workout-entries > .plan-item').nth(2).evaluate(el => el.classList.contains('collapsed')));
    check('Training übersteht Neuladen (automatisch gespeichert)',
      (await r1.nth(1).locator('[data-field=weight]').inputValue()) === '65' && (await r1.nth(1).getAttribute('class')).includes('done') && (await page.$$('#workout-entries > .plan-item')).length === 3);

    await page.click('[data-action=finish]');
    await page.click('.dialog button:has-text("Training beenden")');
    await page.waitForSelector('.dialog >> text=Training beendet');
    const summary = await page.textContent('.dialog');
    check('Zusammenfassung nach dem Beenden (Dauer, Sätze, kg, neuer Rekord)', summary.includes('Dauer') && summary.includes('erledigt') && summary.includes('kg bewegt') && summary.includes('Bankdrücken: 65 kg × 10'), summary.replace(/\s+/g, ' '));
    await page.click('.dialog button:has-text("Zum Verlauf")');
    await page.waitForSelector('.history-entry');
    check('Verlauf-Detail markiert den Rekord-Satz', (await page.$$('[data-record-badge]')).length >= 1);
    const planAfter = (await idb(page, async (all) => all('plans')))[0];
    const ps = planAfter.items[0].sets;
    check('Beenden übernimmt abgehakte Werte als Sollwerte, nicht abgehakte bleiben',
      ps[0].weight === 62.5 && ps[0].reps === 8 && ps[1].weight === 65 && ps[1].reps === 10 && ps[2].weight === 0 && planAfter.items.length === 2,
      JSON.stringify(ps));
    const wo = (await idb(page, async (all) => all('workouts')))[0];
    const woBench = wo.entries.find(e => e.exerciseName === 'Bankdrücken');
    check('Verlauf speichert alte Sollwerte und tatsächliche Werte', wo.status === 'finished' && woBench.sets[1].targetWeight === 1 && woBench.sets[1].weight === 65 && woBench.sets[2].done === false);
    check('Detail zeigt nicht gemachte Sätze', (await page.textContent('.page')).includes('nicht gemacht'));
    check('Verlauf-Detail: Knopf zum Plan', (await page.getAttribute('[data-action=open-plan]', 'href')) === '#/plaene/' + planAfter.id);
    await page.goto(BASE + '#/verlauf');
    await page.waitForSelector('#history-list');
    const hist = await page.textContent('#history-list');
    check('Verlauf-Liste zeigt nur Titel, Daten und bewegtes Gewicht, keine Übungen', hist.includes('Push A') && !hist.includes('Bankdrücken') && !hist.includes('Seitheben') && hist.includes('kg bewegt') && !hist.includes('×'), hist.replace(/\s+/g, ' '));
    check('Verlauf-Liste: Gesamtsumme bewegtes Gewicht', (await page.textContent('[data-history-total]')).includes('kg bewegt'));
    check('Banner verschwindet nach dem Beenden', !(await page.isVisible('#workout-banner')));
    // Training ohne abgehakten Satz beenden: wird verworfen, nicht im Verlauf gespeichert
    const woBefore = await idb(page, async (all) => (await all('workouts')).length);
    await page.goto(BASE + '#/plaene');
    await page.waitForSelector('#plan-list [data-action=play]');
    await page.click('#plan-list [data-action=play]');
    await page.waitForSelector('#workout-entries');
    await page.click('[data-action=finish]');
    await page.waitForSelector('.dialog');
    const emptyMsg = await page.textContent('.dialog');
    await page.click('.dialog button:has-text("Training verwerfen")');
    await page.waitForSelector('.hero-dumbbell');
    const woAfter = await idb(page, async (all) => all('workouts'));
    check('Leeres Training wird nicht im Verlauf gespeichert', emptyMsg.includes('nicht im Verlauf') && woAfter.length === woBefore && !woAfter.some(w => w.status === 'active') && !(await page.isVisible('#workout-banner')), emptyMsg);
    // Freies Training: ohne Plan, Übungen frei wählen, im Verlauf gespeichert, kein neuer Plan
    const plansBefore = await idb(page, async (all) => all('plans'));
    await page.goto(BASE + '#/plaene');
    await page.waitForSelector('[data-action=free-workout]');
    await page.click('[data-action=free-workout]');
    await page.waitForSelector('.sheet [data-pick]');
    check('Freies Training startet leer und öffnet die Übungsauswahl', page.url().endsWith('#/training') && (await page.$$('#workout-entries > .plan-item')).length === 0);
    await page.click('.sheet [data-pick]:has-text("Bankdrücken")');
    await page.waitForSelector('#workout-entries > .plan-item');
    const freeW = await page.locator('#workout-entries > .plan-item').first().locator('.set-row [data-field=weight]').first().inputValue();
    check('Freies Training: Werte vom letzten Mal vorausgefüllt', freeW === '62,5', freeW);
    await page.locator('#workout-entries [data-action=toggle-done]').first().click();
    await page.click('[data-action=finish]');
    await page.waitForSelector('.dialog');
    const freeMsg = await page.textContent('.dialog');
    await page.click('.dialog button:has-text("Training beenden")');
    await page.waitForSelector('.dialog >> text=Training beendet');
    await page.click('.dialog button:has-text("Zum Verlauf")');
    await page.waitForSelector('.history-entry');
    const plansAfterFree = await idb(page, async (all) => all('plans'));
    const freeWo = (await idb(page, async (all) => all('workouts'))).find(w => w.free);
    check('Freies Training im Verlauf, aber kein neuer oder geänderter Plan',
      freeMsg.includes('nicht als Plan') && freeWo && freeWo.status === 'finished' && freeWo.planId === null && freeWo.entries.length === 1 &&
      JSON.stringify(plansAfterFree) === JSON.stringify(plansBefore) && !(await page.$('[data-action=open-plan]')) && (await page.textContent('.page')).includes('Freies Training'), freeMsg);
    // Wieder entfernen, damit die folgenden Prüfungen (Wochenziel, letztes Training) unverändert bleiben
    await idb(page, async (all, put, id) => {
      const db = await new Promise(r => { const q = indexedDB.open('stark'); q.onsuccess = () => r(q.result); });
      await new Promise(r => { const tx = db.transaction('workouts', 'readwrite'); tx.objectStore('workouts').delete(id); tx.oncomplete = r; });
      db.close();
    }, freeWo.id);
    await page.goto(BASE + '#/einstellungen');
    await page.click('[data-action=goal-plus]');
    await page.waitForTimeout(200);
    const goalMeta = await idb(page, async (all) => (await all('meta')).find(m => m.key === 'weeklyGoal'));
    check('Wochenziel in den Einstellungen änderbar', goalMeta && goalMeta.value === 4 && (await page.textContent('[data-goal-value]')).includes('4 Trainings'));
    await page.goto(BASE + '#/start');
    await page.waitForSelector('[data-week-goal]');
    check('Start: Wochenziel 1 von 4 mit Balken und Serie', (await page.textContent('[data-week-goal]')).includes('1 von 4 Trainings') && !!(await page.$('[data-week-goal] [data-streak]')) &&
      (await page.getAttribute('[data-week-goal] .progress-fill', 'style')).includes('25%'));
    check('Start: Wochenziel öffnet die Pläne', (await page.getAttribute('[data-week-goal]', 'href')) === '#/plaene');
    check('Start: letztes Training antippbar', (await page.getAttribute('[data-last-workout]', 'href')) === '#/verlauf/' + wo.id && (await page.textContent('[data-last-workout]')).includes('Push A'));
    const bd = await idb(page, async (all) => (await all('exercises')).find(e => e.name === 'Bankdrücken'));
    await page.goto(BASE + '#/uebungen/' + bd.id);
    await page.waitForSelector('[data-action=last-workout]');
    check('Übung verlinkt das letzte Training im Verlauf', (await page.getAttribute('[data-action=last-workout]', 'href')) === '#/verlauf/' + wo.id && (await page.textContent('[data-action=last-workout]')).includes('Push A'));
    check('Tab „Pläne“ ist bei Übungen aktiv', (await page.getAttribute('.tab[data-tab=plaene]', 'aria-current')) === 'page');
    check('Rekord in der Übung gespeichert (aus Gewicht und Wdh. berechnet)', bd.record && bd.record.weight === 65 && bd.record.reps === 10 && bd.record.score === 86.7 && (await page.textContent('[data-record]')).includes('65 kg × 10'), JSON.stringify(bd.record));
    check('Fortschritt der Übung: Bestwert je Training', (await page.$$('[data-progress-list] li')).length === 1);
    check('Debug: Übung löschbar', await page.isVisible('[data-action=delete]'));

    // Zweites Training: letzte Werte und Rückgängig beim Entfernen
    await page.goto(BASE + '#/plaene');
    await page.click('#plan-list [data-action=play]');
    await page.waitForSelector('#workout-entries [data-last]');
    const lastTxt = await page.locator('#workout-entries > .plan-item').first().locator('.set-row').nth(1).locator('[data-last]').textContent();
    check('Training zeigt „Letztes Mal“ unter dem Satz', lastTxt.includes('Letztes Mal 65 kg × 10') && await page.$eval('[data-last]', el => getComputedStyle(el).textAlign === 'center') && !(await page.locator('#workout-entries > .plan-item').first().locator('.set-row').nth(2).locator('[data-last]').count()), lastTxt);
    const lastRow = page.locator('#workout-entries > .plan-item').first().locator('.set-row').nth(1);
    await lastRow.locator('[data-action=toggle-done]').click();
    const lastHiddenWhenDone = !(await lastRow.locator('[data-last]').isVisible());
    await lastRow.locator('[data-action=toggle-done]').click();
    check('„Letztes Mal“ bei abgehaktem Satz ausgeblendet', lastHiddenWhenDone && await lastRow.locator('[data-last]').isVisible());
    await page.click('[data-action=skip-rest]').catch(() => {});
    const nEntries = (await page.$$('#workout-entries > .plan-item')).length;
    await page.locator('#workout-entries > .plan-item').last().locator('[data-action=remove-entry]').click();
    await page.click('.dialog button:has-text("Entfernen")');
    const nAfterRemove = (await page.$$('#workout-entries > .plan-item')).length;
    await page.click('.toast [data-toast-action]');
    await page.waitForFunction((n) => document.querySelectorAll('#workout-entries > .plan-item').length === n, nEntries);
    check('Rückgängig nach dem Entfernen einer Übung im Training', nAfterRemove === nEntries - 1);
    await page.evaluate(async () => { // zweites Training wieder verwerfen
      const db = await new Promise(r => { const q = indexedDB.open('stark'); q.onsuccess = () => r(q.result); });
      const all = await new Promise(r => { const q = db.transaction('workouts').objectStore('workouts').getAll(); q.onsuccess = () => r(q.result); });
      await new Promise(r => { const tx = db.transaction('workouts', 'readwrite'); tx.objectStore('workouts').delete(all.find(w => w.status === 'active').id); tx.oncomplete = r; });
      db.close();
    });
    await page.goto(BASE + '#/uebungen/' + bd.id);
    await page.reload();
    await page.waitForSelector('[data-action=last-workout]');
    await page.click('[data-action=last-workout]');
    await page.waitForSelector('.history-entry');
    await page.goto(BASE + '#/verlauf');
    await page.waitForSelector('#history-list');
    check('Debug: Löschen-Knopf direkt in der Verlauf-Liste', await page.isVisible('#history-list [data-action=delete-workout]'));
    await page.click('#history-list .history-card');
    await page.waitForSelector('[data-action=delete-workout]');
    await page.click('[data-action=delete-workout]');
    await page.click('.dialog button:has-text("Löschen")');
    await page.waitForSelector('.page .empty');
    const left = await idb(page, async (all) => ({ wo: (await all('workouts')).length, plan: (await all('plans'))[0] }));
    const recGone = await idb(page, async (all) => (await all('exercises')).find(e => e.name === 'Bankdrücken').record);
    check('Training im Verlauf löschbar, Sollwerte bleiben, Rekord neu berechnet', left.wo === 0 && left.plan.items[0].sets[1].weight === 65 && !recGone);
    await page.click('.toast [data-toast-action]');
    await page.waitForSelector('#history-list');
    const back = await idb(page, async (all) => ({ wo: (await all('workouts')).length, rec: (await all('exercises')).find(e => e.name === 'Bankdrücken').record }));
    check('Rückgängig nach dem Löschen eines Trainings (Rekord wieder da)', back.wo === 1 && back.rec && back.rec.weight === 65);
    await page.click('#history-list [data-action=delete-workout]');
    await page.click('.dialog button:has-text("Löschen")');
    await page.waitForSelector('.page .empty');

    // ---------- Pläne sortieren und ausblenden (Debug) ----------
    await idb(page, async (all, put) => {
      const t = new Date().toISOString();
      await put('plans', { id: 'pl_testzug', name: 'Zug B', items: [], createdAt: t, updatedAt: t });
      await put('plans', { id: 'pl_testzzz', name: 'Zzz C', items: [], createdAt: t, updatedAt: t });
    });
    await page.goto(BASE + '#/plaene');
    await page.waitForSelector('[data-action=toggle-plan-reorder]');
    const planNames = () => page.$$eval('#plan-list > .list-row .title', els => els.map(e => e.textContent));
    const plGripsHidden = await page.$$eval('#plan-list .drag-handle', els => els.length === 3 && els.every(el => getComputedStyle(el).display === 'none'));
    await page.click('[data-action=toggle-plan-reorder]');
    const plHandles = page.locator('#plan-list .drag-handle');
    const ph2 = await plHandles.nth(2).boundingBox();
    const ph1 = await plHandles.nth(1).boundingBox();
    await page.mouse.move(ph2.x + ph2.width / 2, ph2.y + ph2.height / 2);
    await page.mouse.down();
    await page.mouse.move(ph2.x + ph2.width / 2, ph1.y - 5, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const dbOrder = await idb(page, async (all) => (await all('plans')).sort((a, b) => a.order - b.order).map(p => p.name).join());
    check('Debug: Reihenfolge der Pläne per Drag & Drop änderbar', plGripsHidden && JSON.stringify(await planNames()) === JSON.stringify(['Push A', 'Zzz C', 'Zug B']) && dbOrder === 'Push A,Zzz C,Zug B', dbOrder);
    await page.click('[data-action=toggle-plan-reorder]');
    await page.reload();
    await page.waitForSelector('#plan-list');
    check('Plan-Reihenfolge bleibt nach Neustart', JSON.stringify(await planNames()) === JSON.stringify(['Push A', 'Zzz C', 'Zug B']));
    await page.click('#plan-list [data-plan-id=pl_testzug] [data-action=toggle-hidden]');
    await page.waitForTimeout(200);
    const hiddenRec = await idb(page, async (all) => (await all('plans')).find(p => p.id === 'pl_testzug'));
    check('Debug: Plan ausblendbar (bleibt grau sichtbar)', hiddenRec.hidden === true && await page.isVisible('#plan-list [data-plan-id=pl_testzug].is-hidden'));

    // Rückgängig im Plan: Übung entfernen und Plan löschen
    const pushPlan = (await idb(page, async (all) => all('plans'))).find(p => p.name === 'Push A');
    await page.goto(BASE + '#/plaene/' + pushPlan.id);
    await page.waitForSelector('#plan-items [data-action=remove-item]');
    await page.locator('#plan-items [data-action=remove-item]').last().click();
    await page.click('.dialog button:has-text("Entfernen")');
    await page.waitForTimeout(200);
    const removedLen = (await idb(page, async (all, put, id) => (await all('plans')).find(p => p.id === id), pushPlan.id)).items.length;
    await page.click('.toast [data-toast-action]');
    await page.waitForFunction((n) => document.querySelectorAll('#plan-items > .plan-item').length === n, pushPlan.items.length);
    const restoredPlan = await idb(page, async (all, put, id) => (await all('plans')).find(p => p.id === id), pushPlan.id);
    check('Rückgängig nach dem Entfernen einer Übung aus dem Plan', removedLen === pushPlan.items.length - 1 && JSON.stringify(restoredPlan.items) === JSON.stringify(pushPlan.items));
    await page.goto(BASE + '#/plaene/pl_testzzz');
    await page.click('[data-action=delete-plan]');
    await page.click('.dialog button:has-text("Plan löschen")');
    await page.waitForSelector('#plan-list');
    const zzzGone = !(await page.$('[data-plan-id=pl_testzzz]'));
    await page.click('.toast [data-toast-action]');
    await page.waitForSelector('[data-plan-id=pl_testzzz]');
    check('Rückgängig nach dem Löschen eines Plans', zzzGone && (await idb(page, async (all) => (await all('plans')).find(p => p.id === 'pl_testzzz'))).order === 1);

    // Debug-Modus aus: Löschen und Anlegen verschwinden
    await page.evaluate(() => sessionStorage.removeItem('stark.debug'));
    await page.reload(); // gleiche Route: neu laden, damit die Liste ohne Debug gezeichnet wird
    await page.waitForSelector('#plan-list');
    check('Debug aus: ausgeblendeter Plan fehlt, keine Sortier-/Ausblendknöpfe, Glühbirne bleibt', !(await page.$('[data-plan-id=pl_testzug]')) && !!(await page.$('[data-plan-id=pl_testzzz]')) &&
      !(await page.$('#plan-list [data-action=toggle-hidden], [data-action=toggle-plan-reorder]')) && await page.isVisible('#suggest-btn'));
    await page.evaluate(async () => {
      const db = await new Promise(r => { const q = indexedDB.open('stark'); q.onsuccess = () => r(q.result); });
      await new Promise(r => { const tx = db.transaction('plans', 'readwrite'); tx.objectStore('plans').delete('pl_testzug'); tx.objectStore('plans').delete('pl_testzzz'); tx.oncomplete = r; });
      db.close();
    });
    await page.goto(BASE + '#/plaene');
    await page.waitForSelector('#plan-list');
    check('Debug aus: kein „Neuer Plan“', !(await page.$('[data-action=new-plan]')));
    await page.click('#plan-list .list-item');
    await page.waitForSelector('#plan-items');
    check('Debug aus: Übungen im Plan und Plan nicht löschbar', !(await page.$('[data-action=remove-item]')) && !(await page.$('[data-action=delete-plan]')));
    const bdEx = await idb(page, async (all) => (await all('exercises')).find(e => e.name === 'Bankdrücken'));
    await page.goto(BASE + '#/uebungen/' + bdEx.id);
    await page.waitForSelector('.exercise-form');
    check('Debug aus: Übung nicht löschbar', !(await page.$('[data-action=delete]')));
    await page.evaluate(() => sessionStorage.setItem('stark.debug', '1'));

    // ---------- Kopfleiste ----------
    await page.goto(BASE + '#/plaene');
    await page.waitForSelector('#plan-list');
    check('Kopfleiste: Umschalter Pläne/Übungen sichtbar', await page.isVisible('#topbar-switch') && !(await page.isVisible('#topbar-title')));
    await page.click('#topbar-switch a[data-switch=uebungen]');
    await page.waitForSelector('#exercise-list');
    check('Umschalter wechselt zu Übungen', (await page.getAttribute('#topbar-switch a[data-switch=uebungen]', 'aria-current')) === 'page');
    await page.goto(BASE + '#/einstellungen');
    await page.waitForSelector('[data-version]');
    check('Einstellungen: nur Versionsnummer klein unten', (await page.textContent('[data-version]')).trim().startsWith('Version ') && !(await page.$('[data-persist], [data-offline]')));

    // ---------- 1.6.0: Migration, Import von Trainings, abgehakte Sätze, Übung anlegen, Icons ----------
    {
      const ctx3 = await browser.newContext({ ...device });
      ctx3.on('request', r => { if (r.method() !== 'GET' || !r.url().startsWith(BASE)) outgoing.push(`${r.method()} ${r.url()}`); });
      const p6 = await ctx3.newPage();
      p6.on('pageerror', e => errors.push('[ctx3] ' + e.message));
      // Alte Datenbank (Schema-Version 1) mit laufendem und beendetem Training anlegen, bevor die App startet
      await p6.goto(BASE + '__leer');
      const t0 = new Date(Date.now() - 20 * 60000).toISOString();
      await p6.evaluate(async (t0) => {
        const db = await new Promise((res, rej) => {
          const r = indexedDB.open('stark', 1);
          r.onupgradeneeded = () => {
            const d = r.result;
            d.createObjectStore('exercises', { keyPath: 'id' }).createIndex('name', 'name');
            d.createObjectStore('plans', { keyPath: 'id' });
            d.createObjectStore('suggestions', { keyPath: 'id' }).createIndex('status', 'status');
            const wo = d.createObjectStore('workouts', { keyPath: 'id' });
            wo.createIndex('date', 'date'); wo.createIndex('planId', 'planId');
            d.createObjectStore('meta', { keyPath: 'key' });
          };
          r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
        });
        const tx = db.transaction(['exercises', 'plans', 'workouts', 'meta'], 'readwrite');
        tx.objectStore('exercises').put({ id: 'ex_t1', name: 'Testdrücken', notes: '', createdAt: t0, updatedAt: t0 });
        tx.objectStore('plans').put({ id: 'pl_t1', name: 'Testplan', items: [{ id: 'pi_t1', exerciseId: 'ex_t1', sets: [{ weight: 20, reps: 10 }, { weight: 20, reps: 10 }], repMin: null, repMax: null }], createdAt: t0, updatedAt: t0 });
        const set = (done) => ({ weight: 20, reps: 10, done, targetWeight: 20, targetReps: 10 });
        tx.objectStore('workouts').put({ id: 'wo_alt', status: 'finished', planId: 'pl_t1', planName: 'Testplan', date: '2026-01-05', startedAt: '2026-01-05T10:00:00.000Z', finishedAt: '2026-01-05T11:00:00.000Z', updatedAt: t0,
          entries: [{ id: 'we_a', planItemId: 'pi_t1', exerciseId: 'ex_t1', exerciseName: 'Testdrücken', sets: [set(true), set(true)] }] });
        tx.objectStore('workouts').put({ id: 'wo_lauf', status: 'active', planId: 'pl_t1', planName: 'Testplan', date: '2026-01-06', startedAt: t0, finishedAt: null, updatedAt: t0,
          entries: [{ id: 'we_b', planItemId: 'pi_t1', exerciseId: 'ex_t1', exerciseName: 'Testdrücken', sets: [set(false), set(true)] }] });
        tx.objectStore('meta').put({ key: 'firstUseAt', value: t0 });
        tx.objectStore('meta').put({ key: 'lastBackupAt', value: new Date().toISOString() });
        await new Promise(r => { tx.oncomplete = r; });
        db.close();
      }, t0);
      await p6.goto(BASE + '#/start');
      await p6.waitForSelector('#workout-banner:not([hidden])');
      const mig = await p6.evaluate(async () => {
        const db = await new Promise(r => { const q = indexedDB.open('stark'); q.onsuccess = () => r(q.result); });
        const store = db.transaction('workouts').objectStore('workouts');
        const out = { version: db.version, indexes: [...store.indexNames] };
        out.count = await new Promise(r => { const q = store.count(); q.onsuccess = () => r(q.result); });
        db.close();
        return out;
      });
      check('Migration auf Schema-Version 2: Index „status“, keine Daten verloren', mig.version === 2 && mig.indexes.includes('status') && mig.count === 2, JSON.stringify(mig));
      check('Laufendes Training wird über den Index gefunden (Banner)', (await p6.textContent('#workout-banner')).includes('Testplan'));

      // Neue Übung ohne Debug-Modus
      await p6.goto(BASE + '#/training');
      await p6.waitForSelector('#workout-entries');
      await p6.click('[data-action=add-entry]');
      check('Ohne Debug-Modus: „Neue Übung anlegen“ beim Hinzufügen', await p6.isVisible('.sheet [data-action=create-exercise]'));
      await p6.click('.sheet [data-close]');

      // Abgehakter letzter Satz: ohne Debug-Modus nicht entfernbar, mit Debug-Modus schon
      const lauf = p6.locator('#workout-entries > .plan-item').first();
      await lauf.locator('[data-action=sets-minus]').click();
      await p6.waitForSelector('.toast');
      const toastTxt = await p6.textContent('.toast');
      await p6.waitForTimeout(300);
      const setsNoDebug = await idb(p6, async (all) => (await all('workouts')).find(w => w.id === 'wo_lauf').entries[0].sets.length);
      check('Abgehakter Satz: ohne Debug-Modus nicht entfernbar', setsNoDebug === 2 && (await lauf.locator('.set-row').count()) === 2 && toastTxt.includes('Debug-Modus'), toastTxt);
      await p6.evaluate(() => sessionStorage.setItem('stark.debug', '1'));
      await p6.reload();
      await p6.waitForSelector('#workout-entries');
      await p6.locator('#workout-entries > .plan-item').first().locator('[data-action=sets-minus]').click();
      await p6.waitForTimeout(500);
      const setsDebug = await idb(p6, async (all) => (await all('workouts')).find(w => w.id === 'wo_lauf').entries[0].sets.length);
      check('Abgehakter Satz: im Debug-Modus entfernbar', setsDebug === 1);

      // Import: laufendes und ungültiges Training aus dem Backup auslassen, eigenes laufendes behalten
      const bset = { weight: 30, reps: 8, done: true, targetWeight: 30, targetReps: 8 };
      const backup = { format: 'stark-backup', formatVersion: 1, appVersion: '1.5.1', exportedAt: new Date().toISOString(), data: {
        exercises: [{ id: 'ex_t1', name: 'Testdrücken', notes: '' }],
        plans: [], suggestions: [],
        workouts: [
          { id: 'wo_ok', status: 'finished', planId: null, planName: 'Freies Training', startedAt: '2026-02-01T10:00:00.000Z', finishedAt: '2026-02-01T11:00:00.000Z', entries: [{ id: 'we_c', exerciseId: 'ex_t1', exerciseName: 'Testdrücken', sets: [bset] }] },
          { id: 'wo_backup_lauf', status: 'active', planId: null, planName: 'Alt', startedAt: '2026-02-02T10:00:00.000Z', finishedAt: null, entries: [] },
          { id: 'wo_kaputt', status: 'finished', planName: 'Kaputt', entries: 'x' },
        ] } };
      await p6.goto(BASE + '#/einstellungen');
      await p6.waitForSelector('[data-action=import]');
      await p6.setInputFiles('[data-import-input]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
      await p6.waitForSelector('.dialog');
      const qImp = await p6.textContent('.dialog');
      await p6.click('.dialog button:has-text("Bestehende Daten ersetzen")');
      await p6.waitForTimeout(500);
      const afterImp = await idb(p6, async (all) => (await all('workouts')).map(w => `${w.id}:${w.status}`).sort());
      check('Import: Hinweis auf laufendes und ungültiges Training', qImp.includes('lief beim Backup') && qImp.includes('ungültig'), qImp);
      check('Import „Ersetzen“: nur gültige beendete Trainings, eigenes laufendes bleibt', JSON.stringify(afterImp) === JSON.stringify(['wo_lauf:active', 'wo_ok:finished']), JSON.stringify(afterImp));
      await ctx3.close();

      // Icons: klein und nur die nötigen im Offline-Cache
      const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
      const assets = [...swSrc.match(/const ASSETS = \[([\s\S]*?)\];/)[1].matchAll(/'\.\/([^']*)'/g)].map(m => m[1] || 'index.html');
      const missing = assets.filter(a => !fs.existsSync(path.join(ROOT, a)));
      const totalKb = Math.round(assets.reduce((n, a) => n + (fs.existsSync(path.join(ROOT, a)) ? fs.statSync(path.join(ROOT, a)).size : 0), 0) / 1024);
      const pngKb = Math.round(fs.readdirSync(path.join(ROOT, 'icons')).filter(f => f.endsWith('.png')).reduce((n, f) => n + fs.statSync(path.join(ROOT, 'icons', f)).size, 0) / 1024);
      check('Update-Größe: 512er-Icons nicht im Offline-Cache, alle Dateien vorhanden, Icons klein',
        !assets.some(a => a.includes('512')) && !missing.length && pngKb < 120 && totalKb < 400, `Cache ${totalKb} KB, Icons ${pngKb} KB${missing.length ? ', fehlt: ' + missing.join(', ') : ''}`);
    }

    // ---------- 1.7.1: Fertige Übungen oben, in der Reihenfolge des Erledigens ----------
    {
      const ctx5 = await browser.newContext({ ...device });
      ctx5.on('request', r => { if (r.method() !== 'GET' || !r.url().startsWith(BASE)) outgoing.push(`${r.method()} ${r.url()}`); });
      const p8 = await ctx5.newPage();
      await p8.setViewportSize({ width: 390, height: 520 }); // klein, damit gescrollt werden muss
      p8.on('pageerror', e => errors.push('[ctx5] ' + e.message));
      await p8.goto(BASE + '#/start');
      await p8.waitForSelector('.hero-dumbbell');
      await idb(p8, async (all, put) => {
        const t = new Date().toISOString();
        const set = (done) => ({ weight: 20, reps: 10, done, targetWeight: 20, targetReps: 10 });
        await put('exercises', { id: 'ex_E', name: 'Test E', notes: 'Testnotiz', createdAt: t, updatedAt: t });
        // C ist schon fertig, steht aber noch unten (Training vor dem Update gestartet)
        await put('workouts', { id: 'wo_sort', status: 'active', planId: null, planName: 'Testplan', date: '2026-01-05', startedAt: t, finishedAt: null, updatedAt: t,
          entries: ['A', 'B', 'C', 'D', 'E'].map((n, i) => ({ id: 'we_' + n, planItemId: null, exerciseId: 'ex_' + n, exerciseName: 'Test ' + n, collapsed: i > 0, sets: [set(n === 'C')] })) });
      });
      await p8.goto(BASE + '#/training');
      await p8.waitForSelector('#workout-entries');
      const order = () => p8.$$eval('#workout-entries > .plan-item', els => els.map(el => el.dataset.entryId.slice(3)).join(''));
      const savedOrder = async () => {
        await p8.waitForTimeout(300);
        return idb(p8, async (all) => (await all('workouts'))[0].entries.map(e => e.id.slice(3)).join(''));
      };
      const card = (n) => p8.locator(`[data-entry-id=we_${n}]`);
      const open = async (n) => { if (await card(n).evaluate(el => el.classList.contains('collapsed'))) await card(n).locator('[data-action=toggle-collapse]').click(); };
      const tick = async (n) => { await open(n); await card(n).locator('[data-action=toggle-done]').first().click(); };
      const start = await order();
      await card('E').locator('[data-action=toggle-notes]').click();
      const notesOpen = await card('E').locator('[data-notes]').isVisible();
      await tick('E');
      check('Notiz klappt zu, sobald die Übung fertig ist', notesOpen && !(await card('E').locator('[data-notes]').isVisible())
        && await card('E').locator('[data-action=toggle-notes]').getAttribute('aria-expanded') === 'false');
      const afterE = await order();
      await tick('B');
      const afterB = await order();
      check('Fertige Übungen oben in der Reihenfolge des Erledigens', start === 'CABDE' && afterE === 'CEABD' && afterB === 'CEBAD' && await savedOrder() === 'CEBAD', `${start} ${afterE} ${afterB}`);
      const nextVisible = await p8.evaluate(() => {
        const r = document.querySelector('[data-entry-id=we_D]').getBoundingClientRect();
        return r.top >= document.querySelector('.workout-sticky').getBoundingClientRect().bottom - 1;
      });
      check('Nächste offene Übung aufgeklappt und nicht vom Kopf verdeckt', nextVisible && !(await card('D').evaluate(el => el.classList.contains('collapsed'))));
      await tick('C'); // Haken zurücknehmen
      const afterUndo = await order();
      await open('E');
      await card('E').locator('[data-action=sets-plus]').click(); // neuer Satz: wieder offen
      const afterPlus = await order();
      check('Wieder offene Übung rückt hinter die fertigen', afterUndo === 'EBCAD' && afterPlus === 'BECAD' && await savedOrder() === 'BECAD', `${afterUndo} ${afterPlus}`);
      await p8.reload();
      await p8.waitForSelector('#workout-entries');
      check('Sortierung bleibt nach Neuladen', await order() === 'BECAD');
      await ctx5.close();
    }

    // ---------- 1.7.0: Aufwärmen/Dehnen (zählt nicht zum Wochenziel), Zeit-Übungen mit Countdown ----------
    {
      const ctx4 = await browser.newContext({ ...device });
      ctx4.on('request', r => { if (r.method() !== 'GET' || !r.url().startsWith(BASE)) outgoing.push(`${r.method()} ${r.url()}`); });
      const p7 = await ctx4.newPage();
      p7.on('pageerror', e => errors.push('[ctx4] ' + e.message));
      await p7.goto(BASE);
      await p7.waitForSelector('.hero-dumbbell');
      const planId = await p7.evaluate(async () => {
        const db = await import('./js/db.js');
        const a = await db.saveExercise({ name: 'Testdehnung', notes: '' });
        const b = await db.saveExercise({ name: 'Testkreisen', notes: '' });
        const plan = await db.savePlan({ name: 'Testroutine', items: [db.newPlanItem(a.id, [{ weight: 0, reps: 10 }, { weight: 0, reps: 10 }]), db.newPlanItem(b.id, [{ weight: 0, reps: 10 }])] });
        return plan.id;
      });
      await p7.goto(BASE + '#/plaene/' + planId);
      await p7.waitForSelector('[data-mobility-toggle]');
      await p7.check('[data-mobility-toggle]');
      await p7.waitForSelector('.toast');
      const item0 = p7.locator('#plan-items > .plan-item').first();
      await item0.locator('[data-timed-toggle]').check();
      await p7.waitForTimeout(100);
      const timedUi = await p7.locator('#plan-items > .plan-item').first().evaluate(el =>
        el.querySelector('.set-head').textContent.includes('Dauer') && el.querySelector('.rep-range').hidden &&
        !el.querySelector('[data-field=weight]') && el.querySelector('[data-field=seconds]').value === '30');
      await p7.locator('#plan-items > .plan-item').first().locator('[data-action=seconds-plus]').first().click();
      const plus = await p7.locator('#plan-items > .plan-item').first().locator('[data-field=seconds]').first().inputValue();
      await p7.locator('#plan-items > .plan-item').first().locator('[data-field=seconds]').first().fill('2');
      await p7.waitForTimeout(800);
      const pl = await idb(p7, async (all, put, id) => (await all('plans')).find(p => p.id === id), planId);
      check('Plan: Schalter „Zählt nicht zum Wochenziel“ gespeichert', pl.mobility === true);
      check('Plan: Übung auf Zeit umstellbar (Dauer statt Gewicht/Wdh., 5-Sek.-Schritte)', timedUi && plus === '35' && pl.items[0].timed === true &&
        pl.items[0].sets[0].seconds === 2 && pl.items[0].sets[1].seconds === 30 && pl.items[0].sets[0].reps === 0 && !pl.items[1].timed, JSON.stringify(pl.items[0]));
      await p7.goto(BASE + '#/plaene');
      await p7.waitForSelector('#plan-list');
      check('Planliste zeigt „Mobilität“', (await p7.textContent('#plan-list')).includes('Mobilität'));

      // Training: Countdown startet per Knopf, Ende = Haken, nächster Satz startet nicht von selbst
      await p7.click('#plan-list [data-action=play]');
      await p7.waitForSelector('#workout-entries');
      const wItem = p7.locator('#workout-entries > .plan-item').first();
      check('Training: Zeit-Übung mit Start-Knopf statt Gewicht/Wdh.', (await wItem.locator('[data-action=countdown]').count()) === 2 && !(await wItem.locator('[data-field=weight]').count()));
      await wItem.locator('[data-action=countdown]').first().click();
      const cdRunning = await p7.isVisible('[data-countdown]') && /Satz 1: 0:0[12]$/.test((await p7.textContent('[data-countdown-text]')).trim()) &&
        await wItem.locator('.countdown-btn.running').count() === 1;
      const cdSaved = await idb(p7, async (all) => (await all('workouts')).find(w => w.status === 'active'));
      check('Countdown läuft (Leiste oben, Endzeit gespeichert)', cdRunning && cdSaved.countdown && cdSaved.countdown.set === 0 && cdSaved.mobility === true, JSON.stringify(cdSaved.countdown));
      await p7.waitForTimeout(3500);
      const afterCd = await idb(p7, async (all) => (await all('workouts')).find(w => w.status === 'active'));
      check('Countdown-Ende: Satz abgehakt, kein Pausentimer, nächster Satz startet nicht automatisch',
        afterCd.entries[0].sets[0].done && !afterCd.entries[0].sets[1].done && !afterCd.countdown && !afterCd.restEndsAt &&
        await p7.isHidden('[data-countdown]') && await p7.isHidden('[data-rest]') && !(await p7.locator('.countdown-btn.running').count()));
      await wItem.locator('[data-action=countdown]').nth(1).click();
      await wItem.locator('[data-action=countdown]').nth(1).click();
      check('Countdown per Knopf stoppbar', await p7.isHidden('[data-countdown]') && !(await idb(p7, async (all) => (await all('workouts')).find(w => w.status === 'active').entries[0].sets[1].done)));
      await p7.locator('#workout-entries > .plan-item').nth(1).locator('[data-action=toggle-collapse]').click();
      await p7.locator('#workout-entries > .plan-item').nth(1).locator('[data-action=toggle-done]').first().click();
      check('Zeit-Übung: kein Pausentimer, normale Übung schon', await p7.isVisible('[data-rest]'));
      await p7.click('[data-action=finish]');
      await p7.click('.dialog button:has-text("Training beenden")');
      await p7.waitForSelector('.dialog:has-text("Training beendet")');
      await p7.click('.dialog button:has-text("Zum Verlauf")');
      await p7.waitForSelector('.history-set');
      const detail = await p7.textContent('#view');
      check('Verlauf-Detail: Dauer statt Gewicht, Kennzeichnung Mobilität', detail.includes('2 Sek.') && detail.includes('Soll 2 Sek.') && detail.includes('Mobilität'), detail.replace(/\s+/g, ' ').slice(0, 200));
      await p7.goto(BASE + '#/verlauf');
      await p7.waitForSelector('#history-list');
      check('Verlauf: Mobilität grau und separat gezählt', await p7.$eval('#history-list .history-item', el => el.classList.contains('mobility') &&
        getComputedStyle(el.querySelector('.history-card')).backgroundColor === 'rgb(242, 242, 244)') &&
        (await p7.textContent('[data-history-total]')).includes('0 Trainings · 1 × Mobilität'), await p7.textContent('[data-history-total]'));
      await p7.goto(BASE + '#/start');
      await p7.waitForSelector('[data-week-goal]');
      check('Start: Mobilität zählt nicht zum Wochenziel und nicht als letztes Training', (await p7.textContent('[data-week-goal]')).includes('0 von') &&
        (await p7.textContent('[data-last-workout]')).includes('Noch kein Training'));
      const rt = await p7.evaluate(async () => {
        const { exportAll } = await import('./js/db.js');
        const { validateBackup } = await import('./js/backup.js');
        const data = await exportAll();
        const { data: d } = validateBackup({ format: 'stark-backup', formatVersion: 1, data: data });
        const w = d.workouts[0];
        const timed = w.entries.find(e => e.timed); // fertige Übungen stehen im Training oben
        return d.plans[0].mobility === true && d.plans[0].items[0].timed === true && d.plans[0].items[0].sets[0].seconds === 2 &&
          w.mobility === true && !!timed && timed.sets[0].seconds === 2 && timed.sets[0].targetSeconds === 2;
      });
      check('Backup behält Mobilität, Zeit-Übungen und Dauer', rt);
      await p7.goto(BASE + '#/plaene/' + planId);
      await p7.waitForSelector('[data-mobility-toggle]');
      await p7.uncheck('[data-mobility-toggle]');
      await p7.waitForSelector('.toast');
      await p7.goto(BASE + '#/start');
      await p7.waitForSelector('[data-week-goal]');
      check('Schalter aus: bisherige Trainings des Plans zählen wieder', (await p7.textContent('[data-week-goal]')).includes('1 von'));
      await ctx4.close();
    }

    // ---------- Backup-Erinnerung ----------
    await idb(page, async (all, put) => put('meta', { key: 'lastBackupAt', value: new Date(Date.now() - 5.9 * 86400000).toISOString() }));
    await page.goto(BASE + '#/start');
    await page.reload();
    await page.waitForSelector('.hero-dumbbell');
    const noRem6 = !(await page.$('[data-backup-reminder]'));
    await idb(page, async (all, put) => put('meta', { key: 'lastBackupAt', value: new Date(Date.now() - 7 * 86400000).toISOString() }));
    await page.reload();
    await page.waitForSelector('.hero-dumbbell');
    const rem = await page.$('[data-backup-reminder]');
    check('Backup-Erinnerung, wenn in den letzten 6 Tagen kein Backup', noRem6 && rem && (await rem.textContent()).includes('7 Tage'));
    await idb(page, async (all, put) => put('meta', { key: 'lastBackupAt', value: new Date().toISOString() }));
    await page.reload();
    await page.waitForSelector('.hero-dumbbell');
    check('Keine Erinnerung bei frischem Backup', !(await page.$('[data-backup-reminder]')));

    const appOutgoing = outgoing.filter(u => !u.includes('example.com'));
    check('Datenschutz: App sendet nichts (nur GET eigener Dateien)', appOutgoing.length === 0, appOutgoing.join(' | '));
    check('Keine JavaScript-Fehler', errors.length === 0, errors.join(' | '));
  } catch (err) {
    check('Testlauf ohne Abbruch', false, err.stack || String(err));
  } finally {
    await browser.close();
    server.close();
    const failed = results.filter(r => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} Prüfungen bestanden.`);
    process.exit(failed ? 1 : 0);
  }
})();
