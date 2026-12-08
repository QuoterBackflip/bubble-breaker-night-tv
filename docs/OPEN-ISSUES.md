# Open Issues

Stand: 2. November 2026

## Quellen-Audit

- Für 94 Quellen fehlen unabhängige aktuelle Host-, API-, Terms-, Rechte- und Medienchecks. Der Status **ungeklärt** darf erst nach Einzelbelegen geändert werden.
- NASA, Library of Congress und Europeana haben dokumentierte technische Suchwege, aber noch keinen Night-TV-Adapter, keine 20–150-Minuten-Kandidatenprüfung und keine belastbare direkte Browserstream-/Codec-Prüfung.
- Vor Aktivierung eines neuen Adapters sind Request-Limits, Terms/robots/API-Nutzungsregeln, Datenminimierung, URL-Allowlist/SSRF-Schutz, Rechtekette, direkte HTTPS-Quelle, Browsercodec, Laufzeit, jüngste Veröffentlichungsdaten und Duplikatverhalten zu dokumentieren und zu testen.
- Live-Ausstrahlung erfordert weiterhin eine konkrete Rechtefreigabe je Video für Plattform, Musik/Tonträger, Bildbestandteile, Personenrechte und sonstige Drittrechte. Ein Open-Access- oder Lizenzsignal ersetzt diese Prüfung nicht.

## Untertitel und Übersetzung

- Derzeit werden nur bereits vorhandene englische Untertiteldateien (.srt/.vtt) aus Internet-Archive-Metadaten erkannt. Ein tatsächlicher Anteil englisch untertitelter geeigneter Langvideos ist noch nicht gemessen.
- Übersetzung vorhandener fremdsprachiger Untertitel ist nicht implementiert. Dafür müsste ein konkret benanntes lokales Übersetzungsmodell mit Lizenz, Installationsgröße, Sprachabdeckung, RAM/CPU, Laufzeit und Qualitätsprüfung erprobt werden.
- Audio-Transkription und Übersetzung sind unterschiedliche Schritte und nicht implementiert. Auf dem geprüften System war das `whisper`-Kommando auffindbar, der geprüfte Python-3-Aufruf konnte aber PyTorch/Whisper nicht importieren; Ollama war nicht erreichbar und ein Modell konnte nicht geprüft werden. Ein optionaler segmentweiser STT→Englisch-Pfad ist erst nach Benchmark mit lauffähigem lokalem Modell, kurzen gepufferten Audioblöcken, Abbruch-/Fallback-Verhalten und Prüfung auf 5-Mbit/s-Streambetrieb sinnvoll.
- Es gibt noch keinen Browser-/Meld-Studio-Sichttest der englischen Untertitelspur. Untertitel erscheinen nur, wenn im konkreten IA-Item eine passende englische Datei vorhanden ist; andernfalls bleibt die Spur leer.

## Videoarten und Discovery

- Die strukturierte Kategorienheuristik ist absichtlich eng und wird für viele Dateien **Unbekannt** liefern. Vor einer Erweiterung sind echte Quellenbeispiele und False-Positive-Prüfungen nötig.
- Der Videoart-Filter ist zunächst auf manuelle Suche beschränkt. Chaos-Discovery mischt weiterhin die Themen über aktive Quellen; eine gesteuerte Diversitätsquote pro Videoart wäre eine separate, messbare Verbesserung.
- Inhaltliche und Rechtefreigabe bleiben manuell. Ein gefiltertes Suchergebnis ist keine Aussage zur Eignung oder Ausstrahlungsberechtigung.

## Betrieb und Messungen

- Es wurde kein öffentlicher Stream gestartet.
- Ein echter Video-/Audiotest unter gedrosselten 5 Mbit/s sowie eine Langlaufmessung von Latenz, Pufferverhalten, CPU und RAM stehen aus.
- Der Quellen-Audit ist bewusst keine Massenerfassung: ungeprüfte Institutionen wurden nicht mit Bulk-Requests belastet.
