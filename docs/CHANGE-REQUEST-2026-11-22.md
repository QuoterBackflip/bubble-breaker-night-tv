# Bubble Breaker / Night-TV – priorisierter Änderungsauftrag

## Ziel

NASA- und CCC-Funde sollen nachvollziehbar in den bestehenden Discovery-, Vorschau- und Freigabepfad passen. Bedienbereiche und Datumsfilter sollen eindeutig sein. Bestehende Suche, Katalog, Freigaben, Shuffle, Broadcast, Audiopfad und Rechte-Gates bleiben erhalten.

## Priorität 1 – NASA-Funde nach Medienquelle behandeln

- Original-Webseite und Discovery-Metadaten getrennt von der direkten Medien-URL speichern und anzeigen.
- Für jeden NASA-Treffer prüfen, ob eine offizielle, direkte HTTPS-MP4-Quelle vorhanden ist.
- Ohne direkte Quelle: nur informativer Discovery-Eintrag außerhalb der Freigabewarteschlange; Hinweis „Keine direkte Videovorschau verfügbar“ und Aktion „Originalquelle öffnen“; keine Übernahme- oder Freigabeaktion.
- Mit direkter Quelle: technische Vorschau und vollständige Bild-/Tonprüfung im normalen Kandidatenworkflow ermöglichen.
- NASA-Herkunft nie als Rechtebeleg werten. Vor Freigabe müssen Rechtebeleg, Rechteinhaber, Musik-, Marken-, Persönlichkeits- und Drittrechte sowie konkrete Twitch-/Kick-Ausstrahlungsrechte individuell belegt und bestätigt sein. NASA-Funde weder pauschal freigeben noch verwerfen.

## Priorität 2 – CCC-Quellseiten und Rechtebelege trennen

- Pro CCC-Treffer `frontend_link` oder einen validierten API-`slug` als kanonische Original-Videoseite verwenden. Fehlen beide, keine URL erfinden; manuelle Ergänzung ermöglichen.
- Originalseite und direkte Medien-/MP4-URL als getrennte Felder erhalten. Die UI zeigt die Originalseite als „Quelle öffnen“.
- Optional speicherbare Felder für Rechtebeleg-URL, Rechteinhaber/zuständige Quelle und Notiz am Kandidaten erhalten.
- Eine CCC-Quellseite ist kein Lizenz- oder Rechtebeleg. Ein Link allein löst keine Freigabe aus. Freigabe erfordert die manuelle Bild-/Tonprüfung, konkrete Rechtebelege, Dritt- und Musikrechte sowie ausdrückliche Twitch-/Kick-Rechte.
- `release_date` als öffentliches Veröffentlichungsdatum kennzeichnen; es ist kein Upload-Zeitstempel.

## Priorität 3 – Hauptbereiche bedienbar machen

- Die nummerierten Bereiche „Entdecken“, „Entscheiden“ und „Senden“ sowie die Vorschau unabhängig auf- und zuklappbar machen.
- Klare Steuerung, Tastaturfokus und je Bereich gespeicherten Zustand bereitstellen.
- Dokumentations- und Diagnoseübersichten bleiben einklappbar und nicht prominent.

## Priorität 4 – Discovery-Datumslogik klar ausweisen

- „Neue Uploads“ wendet das Zeitfenster auf das verfügbare Upload- oder Veröffentlichungsdatum an.
- „Überrasch mich!“ sucht bislang unbekannte Inhalte unabhängig vom Alter; frische belegte Daten dürfen bevorzugt sortiert werden, alte Archivfunde bleiben möglich.
- Freigabedaten dürfen nie als Upload-Datum dienen. Fehlende Datumswerte bleiben unbekannt.

## Abnahmekriterien

- Metadaten-only NASA-Funde können serverseitig nicht in Kandidaten oder Freigaben überführt werden; direkte NASA-MP4s bleiben bis zu getrennten Inhalts- und Rechteprüfungen gesperrt.
- CCC-Quellseite und direkte Medien-URL bleiben getrennt; die Quellseite kann nie allein die Rechtefreigabe erfüllen.
- CCC-/NASA-Wiedergabe verlangt einen eigenen HTTPS-Rechtenachweis und benannten Rechteinhaber.
- Alle vier Hauptbereiche behalten ihren Zustand unabhängig voneinander.
- Datumsfilter schließen alte unbekannte Funde nur im Modus „Neue Uploads“ anhand verfügbarer Daten aus.
- Beide Projektkopien enthalten bytegleichen Anwendungscode. Katalog-, Freigabe- und Wiedergabedaten werden nicht zwischen Kopien überschrieben.
- Keine öffentlichen Streams, Deployments oder Uploads.
