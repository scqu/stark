# Stark

Persönliche Fitness-App als Progressive Web App (PWA) fürs iPhone. Läuft komplett offline, speichert alle Daten nur auf dem Gerät und braucht weder Login noch Server oder Mac.

**Funktionen:** Übungen mit Notizen (Links antippbar) · Trainingspläne mit Sätzen, Sollgewicht (kg) und Wiederholungen · Reihenfolge per Drag & Drop · Trainings live ausführen (Play-Button oder freies Training, Sätze abhaken, Stoppuhr, Pausentimer) mit Verlauf · Rekorde und Fortschritt pro Übung · Startseite mit Wochenziel und Serie · Vorschläge direkt in der App sammeln und als Prompt für Claude Code kopieren · Export/Import als JSON-Datei · Backup-Erinnerung · helles Design in Weiß, Schwarz und Lila.

---

## Inhalt

1. [Anleitung: Vom Ordner zur App auf dem iPhone](#anleitung-vom-ordner-zur-app-auf-dem-iphone)
2. [Datenschutz: Was auf GitHub liegt](#datenschutz-was-auf-github-liegt)
3. [Daten sichern](#daten-sichern)
4. [Vorschläge und Updates](#vorschläge-und-updates)
5. [Projektaufbau](#projektaufbau)
6. [Datenmodell](#datenmodell)
7. [Selbsttest](#selbsttest)

---

## Anleitung: Vom Ordner zur App auf dem iPhone

Du brauchst nur einen Browser (am PC oder am iPhone) und ein kostenloses GitHub-Konto. Ein Mac ist nicht nötig.

### Schritt 1: GitHub-Account anlegen

1. Öffne <https://github.com/signup>.
2. Gib E-Mail-Adresse, Passwort und einen Benutzernamen ein (z. B. `max-fit`). Der Benutzername taucht später in der Adresse deiner App auf.
3. Bestätige deine E-Mail-Adresse über den Code, den GitHub dir schickt.

> Hast du schon ein Konto, überspringe diesen Schritt.

### Schritt 2: Repository erstellen

Ein Repository („Repo“) ist ein Projektordner bei GitHub.

1. Melde dich bei GitHub an und tippe oben rechts auf **+** → **New repository**.
2. **Repository name:** `stark` (klein geschrieben, dann lautet die Adresse später `…/stark/`).
3. Sichtbarkeit: **Public**. (GitHub Pages ist im kostenlosen Tarif nur für öffentliche Repositories verfügbar. Deine Trainingsdaten liegen trotzdem nur auf deinem iPhone, nicht bei GitHub.)
4. Tippe auf **Create repository**.

> Gibt es das Repository `stark` schon (z. B. weil Claude Code die Dateien dort hineingelegt hat), überspringe Schritt 2 und 3 und mach mit Schritt 4 weiter.

### Schritt 3: Dateien hochladen

Am einfachsten geht das an einem Windows- oder Linux-PC:

1. Entpacke den Projektordner, falls du ihn als ZIP bekommen hast.
2. Öffne dein Repository auf github.com und klicke auf **uploading an existing file** (oder **Add file** → **Upload files**).
3. Öffne den Projektordner im Explorer, markiere **den gesamten Inhalt** (Strg + A) und ziehe ihn in das Browserfenster. Wichtig: den *Inhalt* des Ordners, nicht den Ordner selbst. Die Datei `index.html` muss direkt im Repository liegen, nicht in einem Unterordner.
4. Warte, bis alle Dateien aufgelistet sind (inklusive der Ordner `css`, `js`, `icons`).
5. Unten auf **Commit changes** klicken.

Danach sollte dein Repository so aussehen:

```
css/  icons/  js/  tests/  index.html  manifest.json  sw.js  version.js  suggestions-done.json  README.md
```

### Schritt 4: GitHub Pages aktivieren

1. Im Repository auf **Settings** (Zahnrad, oben) gehen.
2. Links im Menü **Pages** wählen.
3. Unter **Build and deployment** → **Source**: **Deploy from a branch**.
4. Unter **Branch**: `main` und Ordner `/ (root)` auswählen, dann **Save**.
5. Ein bis zwei Minuten warten und die Seite neu laden. Oben erscheint: *„Your site is live at https://DEIN-NAME.github.io/stark/“*.

### Schritt 5: In Safari öffnen

1. Öffne auf dem iPhone **Safari** (nicht Chrome, nur Safari kann Web-Apps auf den Home-Bildschirm legen).
2. Gib die Adresse ein: `https://DEIN-NAME.github.io/stark/`
3. Die App „Stark“ erscheint. Warte ein paar Sekunden, damit sie sich vollständig für den Offline-Betrieb speichern kann.

### Schritt 6: Zum Home-Bildschirm hinzufügen

1. In Safari auf das **Teilen-Symbol** tippen (Quadrat mit Pfeil nach oben).
2. Nach unten scrollen und **Zum Home-Bildschirm** wählen.
3. Name „Stark“ bestätigen und auf **Hinzufügen** tippen.
4. Ab jetzt die App **immer über das Symbol auf dem Home-Bildschirm** öffnen.

> **Wichtig:** Auf dem iPhone hat die App auf dem Home-Bildschirm einen *eigenen* Datenspeicher, getrennt vom Safari-Tab. Was du im Safari-Tab eingibst, siehst du in der Home-Bildschirm-App nicht (und umgekehrt). Nutze deshalb nur die App vom Home-Bildschirm.

### Schritt 7: Offline-Betrieb testen

1. Öffne Stark einmal vom Home-Bildschirm, solange du online bist, und lege eine Testübung an.
2. Schließe die App ganz (vom unteren Rand nach oben wischen und die App wegschieben).
3. Schalte den **Flugmodus** ein.
4. Öffne Stark erneut vom Home-Bildschirm. Die App muss normal starten und deine Testübung zeigen.
5. Flugmodus wieder ausschalten.

---

## Datenschutz: Was auf GitHub liegt

GitHub enthält **nur den Programmcode** der App. Deine persönlichen Daten bleiben auf deinem iPhone:

| Daten | Wo gespeichert | Auf GitHub? |
| --- | --- | --- |
| Übungen, Pläne, Sollwerte | IndexedDB auf dem iPhone | nein |
| Trainings und Verlauf | IndexedDB auf dem iPhone | nein |
| Vorschläge (Text, Kontext) | IndexedDB auf dem iPhone | nein, nur die **IDs** erledigter Vorschläge in `suggestions-done.json` |
| Backups (`stark-backup-….json`) | wo du sie im Teilen-Menü ablegst | nein (`.gitignore` verhindert versehentliches Hochladen) |

- Die App sendet nichts. Sie **lädt** nur ihre eigenen Dateien und `suggestions-done.json` von GitHub Pages.
- Der kopierte Prompt für Claude Code enthält keine Namen deiner Übungen oder Pläne (sie werden durch „…“ ersetzt), nur Bildschirm und deinen Vorschlagstext.
- Claude Code hat die Anweisung (`CLAUDE.md` und im Prompt), keine persönlichen Daten ins Repository, in Commits oder in Pull Requests zu schreiben.
- Lade Backup-Dateien nie in das Repository hoch. Das Repository ist öffentlich.

---

## Daten sichern

Alle Daten liegen nur auf deinem iPhone (IndexedDB). Wenn du die App löschst oder Safari-Daten entfernst, sind sie weg. Deshalb:

- **Einstellungen → Exportieren** erstellt eine Datei `stark-backup-JJJJ-MM-TT.json` mit allen Übungen, Plänen, Trainings und Vorschlägen und öffnet das iOS-Teilen-Menü. Wähle z. B. **In Dateien sichern** → iCloud Drive.
- Unter **Was sichern?** wählst du die Datenarten aus (Übungen, Trainingspläne, Trainings, Vorschläge). Pläne nehmen ihre Übungen immer mit. Ein Teil-Backup heißt z. B. `stark-backup-JJJJ-MM-TT-uebungen-plaene.json`. Beim Import ersetzt oder ergänzt es nur die enthaltenen Datenarten. Die Backup-Erinnerung (nach 6 Tagen) setzt nur ein vollständiges Backup zurück.
- **Einstellungen → Importieren** liest so eine Datei wieder ein. Die Datei wird vorher geprüft, auch die Trainings. Ein Training, das beim Backup gerade lief, wird nicht übernommen, und ein laufendes Training auf dem iPhone bleibt beim Ersetzen erhalten. Du entscheidest dann, ob deine bestehenden Daten **ersetzt** oder mit dem Backup **zusammengeführt** werden.
- Gab es in den letzten **6 Tagen** kein Backup, zeigt die App auf dem Start- und Einstellungsbildschirm einen Hinweis.
- Beim Start bittet die App das System um dauerhaften Speicher (`navigator.storage.persist()`).

---

## Vorschläge und Updates

### Vorschläge sammeln

Oben links auf jedem Bildschirm ist eine **Glühbirne**. Darüber schreibst du kurz, was anders sein soll. Die App speichert automatisch dazu, auf welchem Bildschirm du warst und welche Übung bzw. welcher Plan geöffnet war. Jeder Vorschlag bekommt eine ID wie `V-20261214-K7QM`.

### Vorschläge umsetzen lassen

1. **Einstellungen → Vorschläge → Prompt kopieren.** Das erzeugt einen fertigen Auftrag für Claude Code mit allen offenen Vorschlägen.
2. Den Text in Claude Code einfügen (mit diesem Repository verbunden).
3. Claude setzt die Änderungen um, trägt die IDs der erledigten Vorschläge in `suggestions-done.json` ein und erhöht die Versionsnummer.
4. Die geänderten Dateien landen im Repository (bei Claude Code über einen Pull Request, den du auf GitHub mit **Merge** übernimmst).

### So kommt das Update aufs iPhone

- Die Versionsnummer steht in **`version.js`** (`self.APP_VERSION`) **und** in **`sw.js`** (`SW_VERSION`). Beide müssen gleich sein.
- Updates gibt es nur auf Knopfdruck: Tippe oben rechts auf das **Zahnrad** (Einstellungen) und dann auf **Nach Updates suchen**. Gibt es eine neue Version, fragt die App bei jeder Datei nach, ob sie sich geändert hat (nur geänderte werden komplett geladen), startet einmal neu und zeigt „Aktualisiert auf Version …“. Ohne Knopfdruck bleibt die bisherige Version aktiv.
- Gleichzeitig liest die App `suggestions-done.json` und markiert die dort genannten Vorschläge als **erledigt**.
- GitHub Pages braucht nach einem Commit meist 1–2 Minuten, bis die neue Version online ist.

Änderst du Dateien von Hand: Versionsnummer in beiden Dateien erhöhen (z. B. `1.0.0` → `1.0.1`) und neue Dateien in die Liste `ASSETS` in `sw.js` eintragen.

---

## Projektaufbau

Reines HTML, CSS und JavaScript (ES Modules). Kein Build-Schritt, keine Frameworks, keine externen Abhängigkeiten. Alle Pfade sind relativ, deshalb funktioniert die App in jedem Unterordner (z. B. `/stark/`).

| Datei / Ordner | Zweck |
| --- | --- |
| `index.html` | Grundgerüst, Kopfzeile, Tab-Leiste, iOS-Meta-Tags |
| `version.js` | Versionsnummer der App |
| `sw.js` | Service Worker: Offline-Cache und Updates |
| `manifest.json` | Name, Icons, Standalone-Modus |
| `suggestions-done.json` | IDs erledigter Vorschläge |
| `css/app.css` | Design (Weiß, Schwarz, Lila; Safe Areas, 44-px-Touch-Ziele) |
| `js/app.js` | Start, Router, Service-Worker-Registrierung |
| `js/core.js` | Gemeinsamer Zustand (Kontext für Vorschläge, Navigation) |
| `js/db.js` | IndexedDB und Datenmodell |
| `js/ui.js` | Dialoge, Bottom-Sheets, Toasts, Formatierung |
| `js/sortable.js` | Drag & Drop für Maus und Touch |
| `js/workout.js` | Aktives Training, Beenden, Übernahme der Sollwerte |
| `js/backup.js` | Export, Import mit Prüfung, Backup-Erinnerung |
| `js/suggestions.js` | Vorschläge erfassen, Prompt erzeugen, Erledigte abgleichen |
| `js/views/*.js` | Die einzelnen Bildschirme |
| `js/views/set-editor.js` | Gemeinsamer Satz-Editor für Planeditor und Training (Satzzeilen, Plus/Minus, Sätze, Verschiebemodus, Übung hinzufügen) |
| `icons/` | App-Icons (SVG und PNG) |
| `tests/selbsttest.js` | Automatischer Selbsttest (nur für Entwicklung) |

Lokal ausprobieren (am PC, optional): im Ordner über dem Projekt `python -m http.server 8080` starten und `http://localhost:8080/stark/` öffnen.

---

## Datenmodell

IndexedDB-Datenbank `stark`, Schema-Version 2:

| Store | Inhalt |
| --- | --- |
| `exercises` | `{ id, name, notes, record?, createdAt, updatedAt }` – `record` ist der beste Satz aus dem Verlauf (wird berechnet) |
| `plans` | `{ id, name, items: [{ id, exerciseId, sets: [{ weight, reps }], repMin, repMax }], createdAt, updatedAt }` – `weight` in kg (Dezimalzahl), `reps` ganzzahlig. Das sind Sollwerte. `repMin`/`repMax` sind der optionale Wiederholungsbereich (sonst `null`); liegen Wiederholungen darunter oder darüber, zeigt die App unter dem Satz „Gewicht reduzieren“ bzw. „Gewicht erhöhen“. |
| `suggestions` | `{ id, createdAt, context: { screen, route, details }, text, status: 'open' \| 'done', doneAt }` |
| `meta` | Schlüssel/Wert, z. B. `lastBackupAt`, `firstUseAt`, `weeklyGoal`, `restSeconds`, `backupTypes` |
| `workouts` | Trainings (aktiv und beendet): `{ id, status: 'active' \| 'finished', free?, planId, planName, date, startedAt, finishedAt, restEndsAt?, entries: [{ id, planItemId, exerciseId, exerciseName, sets: [{ weight, reps, done, targetWeight, targetReps }] }] }` mit Indizes auf `date`, `planId` und `status` (seit Schema-Version 2; so findet die App das laufende Training, ohne alle Trainings zu laden) |

Jeder Planeintrag hat eine eigene stabile `id` (`planItemId`). So lassen sich die tatsächlichen Werte eines Trainings dem Sollwert zuordnen, auch wenn dieselbe Übung mehrfach im Plan steht. Ein Training speichert Plan- und Übungsnamen als Kopie, damit der Verlauf auch nach dem Löschen eines Plans oder einer Übung vollständig bleibt.

### Training ausführen

- **Play-Button** bei jedem Plan in der Planliste, oder **Freies Training** ganz oben ohne Plan (Übungen wählst du dann im Training, sie ändern keinen Plan). Es gibt immer nur ein aktives Training. Läuft schon eins, erscheint nur ein Hinweis.
- Das Training ist eine **Kopie** des Plans. Änderungen am Plan während des Trainings wirken sich nicht aus.
- Gewicht und Wiederholungen sind mit den Sollwerten vorausgefüllt, beide mit Plus/Minus anpassbar. Satz **abhaken**. Eine Fortschrittsleiste oben zeigt, wie viele Sätze erledigt sind. Übungen lassen sich einklappen. Fertige Übungen rücken grau nach oben, in der Reihenfolge, in der sie erledigt wurden. Übungen und Sätze lassen sich hinzufügen, entfernen und per Drag & Drop umsortieren. Ein abgehakter Satz lässt sich nur im Debug-Modus entfernen. Beim Hinzufügen kann man auch gleich eine neue Übung anlegen.
- Eine **Stoppuhr** läuft ab Start, auch wenn die App geschlossen ist. Ein **Banner über der Tab-Leiste** führt zurück zum Training.
- Alles wird bei jeder Änderung gespeichert. **Training beenden** speichert es im Verlauf; ist kein Satz abgehakt, wird es stattdessen verworfen und nicht gespeichert. Abgehakte Sätze zeigen keinen Hinweis „Gewicht erhöhen/reduzieren“ mehr.
- Beim Beenden werden die **abgehakten Werte als neue Sollwerte** in den Plan übernommen (nur Gewicht und Wiederholungen, der Aufbau des Plans bleibt). Nicht abgehakte Sätze bleiben unverändert und stehen im Verlauf als „nicht gemacht“.
- Der **Verlauf** zeigt jedes Training mit Datum, Dauer und Übungen; Gewichte und Wiederholungen stehen erst in der Detailansicht. Im Debug-Modus lassen sich einzelne Trainings dort löschen (die Sollwerte im Plan bleiben dabei unverändert).
- **Pausentimer:** Nach jedem abgehakten Satz startet eine Pause (Einstellungen → Pausentimer, Standard 1:30 min, in 15-s-Schritten, ganz links = aus). Die Endzeit wird gespeichert, die Pause läuft also weiter, wenn die App geschlossen ist. Mit −15 und +15 lässt sich die laufende Pause anpassen. Am Ende erscheint „Pause vorbei“ mit einem Ton (bei stummem iPhone eventuell nicht hörbar); während der Pause bleibt der Bildschirm an. Mitteilungen bei geschlossener App sind ohne Server nicht möglich.
- **Rekord und Fortschritt:** Jeder erledigte Satz wird aus Gewicht und Wiederholungen bewertet (geschätzte Maximalkraft für 1 Wiederholung, Formel nach Epley: Gewicht × (1 + Wdh./30)). Der beste Satz ist der Rekord der Übung und wird in der Übung gespeichert. Die Übung zeigt außerdem den besten Satz je Training als Liste und kleine Kurve. Im Training steht unter jedem Satz „Letztes Mal …“, nach dem Beenden erscheint eine Zusammenfassung mit neuen Rekorden.
- **Startseite:** Wochenziel als Balken („2 von 4 Trainings diese Woche“, Woche Montag bis Sonntag) mit Serie (Wochen in Folge mit erreichtem Ziel; das Ziel stellst du in den Einstellungen ein), das letzte Training zum Antippen und die letzten drei neuen Rekorde (nur echte Verbesserungen, das erste Training einer Übung zählt nicht).
- **Rückgängig:** Nach dem Löschen oder Entfernen (Training, Plan, Übung, Übung aus Plan oder Training, Vorschlag) bietet der Hinweis unten einige Sekunden lang „Rückgängig“ an.
- **Debug-Modus** (Einstellungen → Erweitert): Nur wenn er an ist, kann man neue Pläne anlegen, Übungen und Trainings löschen (auch direkt in der Verlauf-Liste), abgehakte Sätze entfernen sowie Pläne sortieren und ausblenden. Neue Übungen lassen sich immer anlegen. Er gilt nur bis zum Schließen der App und ist danach wieder aus.

---

## Selbsttest

`tests/selbsttest.js` startet einen lokalen Webserver, der die App wie GitHub Pages unter `/stark/` ausliefert, und prüft sie in einem Headless-Chromium mit iPhone-Emulation (142 Prüfungen):

- **Offline-Betrieb:** Service Worker aktiv im Unterpfad, Neustart und Kaltstart ohne Netz, Daten verfügbar
- **Export/Import:** Teilen-Menü und Download-Fallback, Inhalt vollständig, ungültige Datei wird abgelehnt, „Ersetzen“ und „Zusammenführen“
- **Löschwarnung:** Warnung nennt den betroffenen Plan, Abbrechen ändert nichts, Löschen entfernt die Übung auch aus dem Plan
- **Training:** Play-Button, nur ein aktives Training, Abhaken, Stoppuhr, Banner, Neuladen ohne Datenverlust, Übernahme der Sollwerte, Verlauf
- **Datenschutz:** App sendet keine Daten, Prompt enthält keine Namen von Übungen oder Plänen
- außerdem Drag & Drop (Maus und Touch), Sollwerte, Vorschläge mit Kontext, Prompt kopieren, `suggestions-done.json`, Update nur per Knopf, Backup-Erinnerung

Aufruf (Node.js und Playwright nötig):

```
node tests/selbsttest.js
```

Ein echter Test auf dem iPhone ersetzt das nicht. Siehe dazu [Schritt 7](#schritt-7-offline-betrieb-testen).
