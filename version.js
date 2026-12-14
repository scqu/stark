// Zentrale Versionsnummer der App.
// Wird von der Seite (index.html) und vom Service Worker (sw.js) geladen.
// Bei jeder Änderung erhöhen: Dann lädt der Service Worker beim nächsten
// Online-Start alle Dateien neu und die App aktualisiert sich automatisch.
// WICHTIG: Dieselbe Nummer auch in sw.js (SW_VERSION) eintragen.
self.APP_VERSION = '1.1.6';
