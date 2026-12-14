# Stark – Regeln für Claude Code

Persönliche Fitness-PWA. Reines HTML/CSS/JS (ES Modules), kein Build, keine Frameworks, nur Deutsch, nur kg.

## Datenschutz (immer einhalten)

Das Repository ist öffentlich. **Vor jeder Änderung und bei bestehendem Code prüfen, welche Daten auf GitHub landen.** Erlaubt ist nur nicht-persönliches Material:

- Erlaubt: App-Code, Icons, README, Vorschlags-**IDs** in `suggestions-done.json`, frei erfundene Testdaten in `tests/`.
- Verboten im Repository, in Commit-Nachrichten und in Pull Requests: Übungen, Pläne, Sollwerte, Trainingsprotokolle, Backups (`stark-backup-*.json`), Vorschlagstexte, Namen aus dem Vorschlagskontext, persönliche Angaben (Name, E-Mail, Gesundheit).
- Commits und PRs beschreiben Änderungen allgemein, ohne Vorschlagstexte zu zitieren.
- Die App darf keine Daten senden: kein POST/PUT, keine Analytics, keine externen Skripte, Schriften oder CDNs. Erlaubt sind nur GET-Anfragen an eigene Dateien (z. B. `suggestions-done.json`).
- Der Selbsttest (`node tests/selbsttest.js`) prüft, dass die App nichts sendet und der Prompt keine Plan- oder Übungsnamen enthält.

## Bei jeder Änderung

1. Version in `version.js` (`self.APP_VERSION`) **und** `sw.js` (`SW_VERSION`) gleich erhöhen.
2. Neue Dateien in `ASSETS` in `sw.js` eintragen.
3. Datenmodell geändert: `DB_VERSION` in `js/db.js` erhöhen und Migration ergänzen; keine Daten verlieren.
4. Erledigte Vorschlags-IDs in `suggestions-done.json` ergänzen (bestehende behalten).
5. **Vor jedem Test optimieren:** Diff auf Akku/Leistung prüfen (keine Dauer-Animationen, keine Timer im Hintergrund, kein unnötiges Neuzeichnen oder Speichern, keine unnötigen Netzwerkanfragen) und Code aufräumen (ESLint ohne Befund). Erst danach testen.
6. `node tests/selbsttest.js` muss grün sein (enthält Akku-Prüfungen).
7. Pull-Request-Titel (und damit der Merge) beginnen immer mit der neuen Versionsnummer, z. B. `1.0.3: Pausentimer im Plan`.
