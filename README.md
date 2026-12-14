# bubble-breaker-night-tv

# Bubble Breaker · Night-TV

Lokale Videosuche mit getrenntem Prüf- und Sendefreigabe-Workflow.

## Start

Node.js 20 oder neuer: `npm start`, dann `http://127.0.0.1:4173` öffnen. Für neue Funde **Überrasch mich!** drücken. Night-TV rotiert automatisch durch die aktiven Adapter und breit gefächerte Suchbegriffe. Themen, Länder und Videoarten sind optional und für diesen Suchlauf nicht erforderlich.

Aktive Quellen: Wikimedia Commons, Internet Archive, Prelinger Archives (eigene Sammlungssuche über Internet Archive), Blender Open Movies, NASA, CCC media.ccc.de und der PeerTube-Pilot. Die bestehenden Commons-, CCC- und NASA-Adapter bleiben erhalten; NASA bleibt Discovery-only. CCC enthält kein strukturiertes Lizenzfeld.

Prelinger wird als eigene Quelle geführt und nur innerhalb der IA-Sammlung `prelinger` gesucht. Lizenzangaben werden pro Eintrag ausgelesen; öffentliche Treffer können auch ohne verwertbaren Lizenzbeleg erscheinen und bleiben dann gesperrt. Prelinger weist auf separate Rechte an Katalogbeschreibungen hin. Blender sucht nur drei exakte Filme des offiziellen Kanals (Big Buck Bunny, Sintel, Tears of Steel). Deren offizielle Filmseiten nennen CC BY 3.0, während die Video-API „Unknown“ meldet. Der Filmseiten-Link und das API-Feld bleiben getrennt gespeichert. Alle drei Laufzeiten liegen unter 20 Minuten; für die Übernahme ist die sichtbare Kurzvideo-Ausnahme nötig.

## Prüfung und Ausstrahlung

Suchtreffer werden höchstens als gesperrte Prüfkandidaten übernommen. Es gibt keine automatische Sendelisten-Aufnahme oder Freigabe. Der Rechte-/Lizenzlink ist optional und dient der Dokumentation; ein fehlender Link blockiert die Bestätigung nicht. Stattdessen muss der Nutzer ausdrücklich bestätigen, dass genau dieses Video samt Urheber-, Musik- und Drittmaterialrechten auf Twitch und Kick genutzt werden darf. Die Anwendung kennzeichnet Freigaben ohne Link als Nutzerbestätigung und behauptet keinen verlinkten Rechtebeleg. Nichtkommerzielle Lizenzen (NC) sind für den Sendebetrieb ausgeschlossen. Bei ND-Material darf keine abgeleitete oder bearbeitete Fassung verbreitet werden; Attribution und weitere Lizenzbedingungen müssen eingehalten sein. Eine erkannte CC-Lizenz oder Public-Domain-Metadaten allein sind keine Freigabe. Kommerzielle Plattformnutzung, Bearbeitungsrechte, Musik und Drittmaterial werden separat geprüft.

Freigegebene Medien werden erst nach zusätzlicher ausdrücklicher Aktion zur Sendeliste hinzugefügt. Shuffle, Broadcast-Steuerung und Audiopfad bleiben davon getrennt. Ein öffentlicher Twitch- oder Kick-Stream startet nie automatisch, sondern nur über „Live gehen“ (siehe unten).

## Live senden (Twitch & Kick)

Im Bereich **9 · Live senden** werden Server-Adresse und Streamschlüssel für Twitch und/oder Kick hinterlegt. Die Schlüssel liegen nur lokal in `data/live-settings.json` (Dateirechte 600) und werden in der Oberfläche und im Sendeprotokoll nur maskiert angezeigt.

Gesendet wird ausschließlich das **Sendebild**: die freigegebene Sendeliste in 1280×720 mit Titel-Einblendung, Bauchbinde (Titel, Quelle, Urheber, Lizenz, Attribution) und Themenwechsel-Bumper, so wie unter „Broadcast-Ansicht“ eingestellt. Es gibt keine Bildschirmaufnahme und keine Prüfvorschau im Stream. Vor jedem Clip wird erneut geprüft, ob er noch auf der Sendeliste steht und `canPlay` erfüllt. „Live gehen“ verlangt zusätzlich eine ausdrückliche Bestätigung der Senderechte.

Technik: Der lokale Server rendert jeden Clip per ffmpeg in Echtzeit und leitet den Strom ohne erneute Kodierung an alle aktiven Ziele weiter (RTMP/RTMPS). Fällt ein Ziel aus, läuft das andere weiter. Voraussetzung ist ein installiertes **ffmpeg** (macOS: `brew install ffmpeg`, alternativ Pfad über `FFMPEG_PATH`). Live-Aktionen nehmen nur JSON-Anfragen vom eigenen Ursprung an, damit fremde Webseiten keinen Stream starten können.

**Twitch-Konto verknüpfen (optional, Web und Android):** Statt den Schlüssel abzutippen, kann das Twitch-Konto per OAuth („Device Code Flow“) verknüpft werden. Dafür einmalig auf dev.twitch.tv/console/apps eine Anwendung anlegen (OAuth-Redirect-URL `http://localhost`, Kategorie „Broadcaster Suite“, Client-Typ „Öffentlich“) und deren Client-ID eintragen – ein Client-Secret ist nicht nötig. Nach „Mit Twitch verbinden“ den angezeigten Code auf twitch.tv/activate bestätigen; angefragt wird nur der Bereich `channel:read:stream_key`. Danach wird der Streamschlüssel automatisch eingetragen und vor jedem „Live gehen“ aufgefrischt. Der Refresh-Token liegt im Web in `data/twitch-auth.json` (Dateirechte 600), auf Android verschlüsselt per Keystore; Zugriffstoken werden nie angezeigt. „Trennen“ widerruft den Zugriff und löscht den Schlüssel. Kick bietet keine vergleichbare Schlüssel-Schnittstelle und bleibt bei der manuellen Eingabe.

Grenzen: Zwischen zwei Clips entsteht eine kurze Ladepause, während ffmpeg die nächste Quelle öffnet. Bei Twitch und Kick gleichzeitig verdoppelt sich die Upload-Bandbreite (Standard 3.000 kbit/s Video + 160 kbit/s Audio je Ziel). Ob gleichzeitiges Senden auf beiden Plattformen erlaubt ist, regeln deren aktuelle Nutzungsbedingungen.

## Android-App: Debug-APK installieren und Daten sichern

Jeder CI-Lauf (GitHub → Actions → Lauf → Artifacts) liefert `night-tv-debug-apk`. Die APKs sind mit einem festen Schlüssel signiert (`android/signing/`), deshalb installiert Android neue Builds als Update und Bibliothek, Sendeliste und Einstellungen bleiben erhalten. Voraussetzung ist das Repository-Secret `NIGHTTV_KEYSTORE_PASSWORD`. Unter **Status → Sicherung** lassen sich Kandidaten, Bibliothek, Sendeliste, Prüfungen und Ausschlüsse als JSON-Datei exportieren und wieder importieren (gesicherte Einträge ersetzen gleiche Einträge, der Rest bleibt). Streamschlüssel und Twitch-Verknüpfung werden bewusst nicht gesichert.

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
