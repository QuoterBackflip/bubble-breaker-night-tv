# Open Issues & Entwicklungsstand

Stand: 10. Dezember 2026

## Erledigt (Runde 1 – 3)

### Runde 1: Stabilität & CI
- **Android Foreground-Playback & Locks**: `NightPlaybackService` (`foregroundServiceType="mediaPlayback"`, `START_NOT_STICKY`, sofortiges `stopSelf()` bei `Intent == null`) mit Benachrichtigung, `WifiLock` und `PARTIAL_WAKE_LOCK` (Timeout-Erneuerung bei jedem `startOrUpdate`, zuverlässige Freigabe beim Stoppen) sowie Runtime-Abfrage von `POST_NOTIFICATIONS` ab API 33 beim ersten Öffnen des Sendung-Tabs (bei Ablehnung läuft die Wiedergabe weiter und zeigt einen kurzen Statushinweis; Logik geprüft durch `NightPlaybackPolicyTest.kt`).
- **Gapless Prefetch & Lokales Notfallbild**: ExoPlayer-Playlist-Prefetch über `mediaItems` mit `DefaultLoadControl`, lokaler Fallback-Loop (`LocalEmergencySlateLoop`) bei >5 Sekunden Pufferverlust oder Stream-Fehlern und automatischer Rückkehr.
- **Rotierendes Diagnose-Log & Absturz-Wiederaufnahme**: `DiagnosticsLogger` (max. 1 MB rotierend in `filesDir`) mit Fehlercodes, Rebuffer, Netzwerkwechseln, Thermal-Status (`PowerManager`), Ladezustand und Share-Export im Quellen-Tab; `PlaybackCheckpoint` (alle 10 Sekunden) mit automatischer Wiederaufnahme innerhalb von 10 Minuten.
- **GitHub Actions CI**: `.github/workflows/ci.yml` führt `npm run build && npm test` (Node 22) sowie Android `assembleDebug` und `testDebugUnitTest` (JDK 17) aus und lädt die Debug-APK als Artifact hoch.

### Runde 2: Mehr Content & Schnellprüfung
- **Unbegrenzte Cursor- & Kategorie-Suche**: Internet Archive Scrape-API mit Cursor-Fortsetzung (`scrapeInternetArchiveCollection`, `rememberKnownDiscoveryPage`), Wikimedia Commons Kategorie-Crawl bis Tiefe 2 (`crawlCommonsCategory`, nur Videodateien, ohne NC).
- **Zusätzliche Quellen & Erweiterbarkeit**: Adapter für **Europeana** (`searchEuropeanaVideos`, Open-Access-Videofilter ohne NC, benötigt `EUROPEANA_API_KEY`) und **Library of Congress** (`searchLocVideos`, Allowlist + SSRF-Schutz + NC-Ausschluss). **Open Images V7** ist als vorbereiteter Adapter standardmäßig deaktiviert (`prepared-disabled`). Zusätzliche PeerTube-Instanzen lassen sich per `PEERTUBE_EXTRA_INSTANCES` (mit SSRF-/Origin-Prüfung über `url-safety.mjs`) konfigurieren.
- **Nächtlicher Hintergrund-Planer**: `night-scheduler.mjs` + UI im Entdecken-Bereich (standardmäßig aus); legt neue Funde ausschließlich als gesperrte Kandidaten ab und protokolliert Aussortier-Statistiken.
- **Kandidaten-Bewertung & Schnellprüfung**: `candidate-ranking.mjs` als reine Sortierhilfe (keine Freigabe!), 3-Stellen-Vorschau (`5% / 50% / 90%`) + `Anfang`/`Mitte`/`Ende`-Sprung, Swipe-Gesten (`Weiter` / `Verwerfen`) sowie Vorlagen-Vorbefüllung (`findRightsTemplateForSource`), die ausschließlich Textfelder füllt und niemals Häkchen setzt.

### Runde 3: Zuschauer-Erlebnis & Abschluss
- **Zuschaltbare Bauchbinde & Bumper**: `/broadcast` (HTML/CSS/JS) und Android Clean-Feed/Show-Ansicht zeigen Titel, Quelle, Urheber und Lizenz inkl. Attribution nur bei aktiver Sendelisten-Wiedergabe; 6-Sekunden-Themenwechsel-Bumper (`„Blase gebrochen: <Thema alt> → <Thema neu>“`) ohne eigene Videodatei.
- **Anonymer Twitch-Chat-Themenpoll (Read-Only)**: `chat-poll.mjs` liest optional anonym via TLS-IRC (`!vote 1`–`!vote 3`) auf Twitch mit (standardmäßig aus; Kick-Adapter vorbereitet/inaktiv, keine Zugangsdaten). Abstimmungsergebnisse beeinflussen nur das nächste Suchthema oder sortieren bereits freigegebene Sendelisten-Clips um.
- **Konfiguration**: `.env.example` setzt `HOST=127.0.0.1` als lokalen Standard und listet optionale Variablen (`EUROPEANA_API_KEY`, `PEERTUBE_EXTRA_INSTANCES`, `TWITCH_CHAT_CHANNEL`, `KICK_CHAT_CHANNEL`) ohne Secrets.

## Offen / Bekannte Grenzen

- **Quellen-Audit**: Für die übrigen ungeprüften Katalogeinträge im `source-catalog.json` (94 Leads) fehlen weiterhin individuelle Host-, API-, Terms-, Rechte- und Codec-Einzelnachweise.
- **Europeana API-Schlüssel**: Europeana ist ohne gesetztes `EUROPEANA_API_KEY` in der Server-Umgebung deaktiviert.
- **Open Images & Kick-Chat**: Open Images (`open-images.mjs`) und der Kick-Chat-Poll sind nur als vorbereitete Schnittstellen hinterlegt und bleiben standardmäßig deaktiviert/inaktiv.
- **Untertitel & Übersetzung**: Es werden nur vorhandene englische `.srt`/`.vtt`-Spuren aus Internet-Archive-Metadaten geladen; automatische Audio-Transkription/Übersetzung ist nicht aktiviert.
- **Rechte-Invarianten**: Keine automatische Freigabe, kein automatischer Sendelisten-Beitritt, kein NC-Material, kein Deployment. Ein öffentlicher Stream startet nur über „Live gehen“ mit eigenem Streamschlüssel und Rechtebestätigung.

- **Live senden (Web)**: Mit echtem ffmpeg und einem lokalen RTMP-Empfänger getestet, noch nicht gegen die echten Ingest-Server von Twitch und Kick. Zwischen Clips gibt es eine kurze Ladepause; Konto-Verknüpfung per OAuth ist noch nicht eingebaut (nur Streamschlüssel).

## Ungeprüft (Lokale Container-Umgebung)

- **Android Gradle Build & Unit-Tests**: In dieser Container-Umgebung sind weder JDK (`javac`), Android SDK noch Gradle installiert. `./gradlew assembleDebug` und `./gradlew testDebugUnitTest` (inklusive `PlaybackStabilityTest.kt`, `NightPlaybackPolicyTest.kt`, `RightsGateTest.kt` usw.) sowie ein physischer Gerätetest (inkl. Android-13+-Dialog für `POST_NOTIFICATIONS`) sind daher lokal nicht ausgeführt und werden über `.github/workflows/ci.yml` abgedeckt.
- **Live-Twitch-IRC & 5-Mbit/s-Dauertest**: Echte TLS-IRC-Verbindungen gegen `irc.chat.twitch.tv:6697`, echte HTTP-Abfragen an Europeana/LoC sowie ein Langlauf-/Soak-Test unter gedrosselten 5 Mbit/s und Browser-Sichttest von `/broadcast` wurden nicht gegen Live-Gegenstellen gefahren (Adapter und Poll-Parser sind mit gemockten Antworten getestet).
