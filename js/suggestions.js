// Vorschläge: erfassen, Prompt für Claude Code erzeugen, erledigte übernehmen.

import { put, now, newSuggestionId, markSuggestionsDone } from './db.js';
import { APP_VERSION } from './core.js';
import { esc, html, openSheet, toast, formatDate } from './ui.js';

export function describeContext(ctx) {
  if (!ctx) return '–';
  return ctx.details ? `${ctx.screen} · ${ctx.details}` : ctx.screen;
}

/**
 * Kontext ohne persönliche Daten für den Prompt: Namen von Übungen und Plänen
 * (in der App immer in „…“ gesetzt) werden entfernt. Sie bleiben nur lokal.
 */
export function describeContextForPrompt(ctx) {
  if (!ctx) return '–';
  const details = (ctx.details || '').replace(/„[^“]*“/g, '„…“').replace(/\bID [\w-]+(, )?/g, '').replace(/ \(\)/g, '');
  return details ? `${ctx.screen} · ${details}` : ctx.screen;
}

/** Route ohne IDs (IDs importierter Daten können Namen enthalten). */
export function anonymizeRoute(route) {
  return String(route || '').replace(/^(#\/(?:plaene|uebungen|verlauf))\/(?!neu$)[\w-]+$/, '$1/…');
}

/** Öffnet das Eingabefenster für einen neuen Vorschlag. */
export function openSuggestionSheet(ctx) {
  const content = html(`
    <form class="suggest-form" autocomplete="off">
      <div class="context-box">
        <div class="small"><strong>Wird mitgespeichert:</strong></div>
        <div>${esc(describeContext(ctx))}</div>
      </div>
      <div class="field">
        <label for="suggest-text">Was soll anders sein?</label>
        <textarea id="suggest-text" class="textarea" required maxlength="2000"
          placeholder="z. B. Der Button zum Hinzufügen sollte größer sein."></textarea>
      </div>
      <button type="submit" class="btn block">Vorschlag speichern</button>
    </form>`);
  const sheet = openSheet({ title: 'Vorschlag', content });
  const ta = content.querySelector('textarea');
  setTimeout(() => ta.focus(), 50);
  content.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text) { ta.focus(); return; }
    const suggestion = {
      id: await newSuggestionId(),
      createdAt: now(),
      context: { screen: ctx.screen, route: ctx.route, details: ctx.details || '' },
      text,
      status: 'open',
      doneAt: null,
      appVersion: APP_VERSION,
    };
    await put('suggestions', suggestion);
    sheet.close();
    window.dispatchEvent(new CustomEvent('stark:data-changed'));
    toast(`Vorschlag ${suggestion.id} gespeichert`);
  });
}

/** Erzeugt den Prompt für Claude Code aus den offenen Vorschlägen. */
export function buildPrompt(openSuggestions) {
  const list = [...openSuggestions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const lines = [];
  lines.push('Du arbeitest am Projekt „Stark“, einer Fitness-PWA (reines HTML, CSS und JavaScript mit ES Modules, kein Build-Schritt, keine Frameworks, IndexedDB, Service Worker, nur Deutsch, nur kg).');
  lines.push(`Aktuelle App-Version: ${APP_VERSION}`);
  lines.push('');
  lines.push(`Bitte setze die folgenden ${list.length === 1 ? 'Änderung' : list.length + ' Änderungen'} um. Ich habe sie direkt in der App erfasst; der Kontext zeigt, auf welchem Bildschirm ich war. Namen meiner Übungen und Pläne sind bewusst durch „…“ ersetzt, sie bleiben privat auf meinem iPhone.`);
  lines.push('');
  lines.push('Wenn ein Vorschlag unklar ist oder sich verschieden verstehen lässt, frage bei mir nach, bevor du ihn umsetzt. Rate nicht. Eindeutige Vorschläge kannst du schon umsetzen.');
  lines.push('');
  list.forEach((s, i) => {
    lines.push(`${i + 1}. ID: ${s.id}`);
    lines.push(`   Erfasst: ${formatDate(s.createdAt)}`);
    lines.push(`   Kontext: ${describeContextForPrompt(s.context)}${s.context && s.context.route ? ` (Route ${anonymizeRoute(s.context.route)})` : ''}`);
    lines.push(`   Vorschlag: ${s.text.replace(/\n/g, '\n   ')}`);
    lines.push('');
  });
  lines.push('Nach der Umsetzung:');
  lines.push('1. Trage die IDs aller umgesetzten Vorschläge in die Datei suggestions-done.json im Projektordner ein. Bereits vorhandene IDs bleiben stehen. Format: {"done": ["V-…", "V-…"]}');
  lines.push(`2. Erhöhe die App-Version (aktuell ${APP_VERSION}) in version.js (self.APP_VERSION) und in sw.js (SW_VERSION). Beide Werte müssen gleich sein, sonst lädt der Service Worker das Update nicht.`);
  lines.push('3. Wenn du neue Dateien anlegst, ergänze sie in der Liste ASSETS in sw.js, damit sie offline verfügbar sind.');
  lines.push('4. Bestehende Daten in IndexedDB dürfen nicht verloren gehen. Falls sich das Datenmodell ändert, erhöhe DB_VERSION in js/db.js und ergänze eine Migration.');
  lines.push('5. Datenschutz: Meine Übungen, Pläne, Backups und Vorschlagstexte sind privat. Schreibe sie nicht ins Repository, nicht in Commit-Nachrichten und nicht in Pull Requests. Ins Repository kommen nur App-Code und die Vorschlags-IDs. Beschreibe Änderungen in Commits und PRs allgemein, ohne meinen Vorschlagstext zu zitieren. Die App darf keine Daten an GitHub oder andere Server senden.');
  lines.push('6. Optimiere vor jedem Test: Akku und Leistung prüfen (keine Dauer-Animationen, keine Timer im Hintergrund, kein unnötiges Neuzeichnen) und den Code aufräumen. Danach node tests/selbsttest.js ausführen.');
  lines.push('7. Beginne den Titel des Pull Requests (und damit des Merges) mit der neuen Versionsnummer, z. B. „1.0.3: …“.');
  lines.push('8. Nenne mir am Ende kurz, welche Vorschläge erledigt sind und welche nicht.');
  return lines.join('\n');
}

/** Lädt suggestions-done.json und markiert die genannten Vorschläge als erledigt. */
export async function syncDoneSuggestions() {
  try {
    const res = await fetch('./suggestions-done.json', { cache: 'no-store' });
    if (!res.ok) return 0;
    const data = await res.json();
    const ids = Array.isArray(data) ? data : (Array.isArray(data && data.done) ? data.done : []);
    return await markSuggestionsDone(ids.filter(x => typeof x === 'string'));
  } catch {
    return 0; // offline oder Datei fehlt – kein Problem
  }
}
