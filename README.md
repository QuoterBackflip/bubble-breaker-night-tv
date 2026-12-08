# bubble-breaker-night-tv

# Bubble Breaker · Night-TV

Lokale Videosuche mit getrenntem Prüf- und Sendefreigabe-Workflow.

## Start

Node.js 20 oder neuer: `npm start`, dann `http://127.0.0.1:4173` öffnen. Für neue Funde **Überrasch mich!** drücken. Night-TV rotiert automatisch durch die aktiven Adapter und breit gefächerte Suchbegriffe. Themen, Länder und Videoarten sind optional und für diesen Suchlauf nicht erforderlich.

Aktive Quellen: Wikimedia Commons, Internet Archive, Prelinger Archives (eigene Sammlungssuche über Internet Archive), Blender Open Movies, NASA, CCC media.ccc.de und der PeerTube-Pilot. Die bestehenden Commons-, CCC- und NASA-Adapter bleiben erhalten; NASA bleibt Discovery-only. CCC enthält kein strukturiertes Lizenzfeld.

Prelinger wird als eigene Quelle geführt und nur innerhalb der IA-Sammlung `prelinger` gesucht. Lizenzangaben werden pro Eintrag ausgelesen; öffentliche Treffer können auch ohne verwertbaren Lizenzbeleg erscheinen und bleiben dann gesperrt. Prelinger weist auf separate Rechte an Katalogbeschreibungen hin. Blender sucht nur drei exakte Filme des offiziellen Kanals (Big Buck Bunny, Sintel, Tears of Steel). Deren offizielle Filmseiten nennen CC BY 3.0, während die Video-API „Unknown“ meldet. Der Filmseiten-Link und das API-Feld bleiben getrennt gespeichert. Alle drei Laufzeiten liegen unter 20 Minuten; für die Übernahme ist die sichtbare Kurzvideo-Ausnahme nötig.

## Prüfung und Ausstrahlung

Suchtreffer werden höchstens als gesperrte Prüfkandidaten übernommen. Es gibt keine automatische Sendelisten-Aufnahme oder Freigabe. Der Rechte-/Lizenzlink ist optional und dient der Dokumentation; ein fehlender Link blockiert die Bestätigung nicht. Stattdessen muss der Nutzer ausdrücklich bestätigen, dass genau dieses Video samt Urheber-, Musik- und Drittmaterialrechten auf Twitch und Kick genutzt werden darf. Die Anwendung kennzeichnet Freigaben ohne Link als Nutzerbestätigung und behauptet keinen verlinkten Rechtebeleg. Nichtkommerzielle Lizenzen (NC) sind für den Sendebetrieb ausgeschlossen. Bei ND-Material darf keine abgeleitete oder bearbeitete Fassung verbreitet werden; Attribution und weitere Lizenzbedingungen müssen eingehalten sein. Eine erkannte CC-Lizenz oder Public-Domain-Metadaten allein sind keine Freigabe. Kommerzielle Plattformnutzung, Bearbeitungsrechte, Musik und Drittmaterial werden separat geprüft.

Freigegebene Medien werden erst nach zusätzlicher ausdrücklicher Aktion zur Sendeliste hinzugefügt. Shuffle, Broadcast-Steuerung und Audiopfad bleiben davon getrennt. Diese Anwendung startet keinen öffentlichen Twitch- oder Kick-Stream.

## EUscreen und Open Images

EUscreen selbst ist kein geeigneter automatisierter Adapter: Die Website-Nutzungsbedingungen beschränken ihre Nutzung auf persönliche, nichtkommerzielle Zwecke und untersagen die systematische Wiederverwendung von Datenbankinhalten ohne vorherige schriftliche Zustimmung. Öffentlich-rechtliche Herkunft allein bedeutet keine freie Lizenz.

Open Images dokumentiert suchbezogene Atom-Feeds sowie OAI-PMH (`oai_dc` und `oai_oi`) mit Lizenz-, Format-, Dauer- und Attributionsmetadaten. Seine API-Dokumentation war erreichbar, die dokumentierten API-Endpunkte antworteten bei der Live-Prüfung jedoch nicht. Daher ist Open Images noch kein aktiver Adapter. Ein künftiger Adapter muss NC-Treffer aussortieren, ND-Bedingungen sichtbar erhalten und jede Aufnahme weiterhin bis zur Einzelprüfung sperren. Für wiederholte oder umfangreiche Metadatenabfragen gelten die API-Hinweise zur Lastbegrenzung.

## Laufzeit und Tests

Lokaler Server: `npm start`. Regressionstests: `npm test`. Der Player, die bestehende Mediensammlung und gespeicherte Rechtefreigaben liegen in `data/`; sie werden durch Discovery nicht automatisch ersetzt. Es werden keine Dateien von YouTube heruntergeladen.

## Ordnerübersicht

- `src/`: Discovery-Adapter, Rechteprüfung und Streamlogik.
- `public/`: Player- und Broadcast-Oberfläche.
- `test/`: aktive Tests für die aktuelle Architektur.
- `scripts/`: Werkzeuge zum Erstellen des Quellenkatalogs und des Quellenberichts.
- `data/`: aktiver Katalog, Wiedergabestatus und Quellenübersicht; frühere Katalogstände liegen in `data/backups/`.
- `docs/`: Änderungswünsche, offene Punkte und Prüfberichte.
- `archive/legacy-root-files/`: aufbewahrte ältere Dateien aus der früheren flachen Projektstruktur. Sie werden nicht vom aktuellen Startskript geladen.
