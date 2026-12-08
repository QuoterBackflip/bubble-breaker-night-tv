# Bubble Breaker · Night-TV (Android)

Smartphone-optimierte native Android-App (Kotlin + Jetpack Compose + Media3 ExoPlayer) im separaten Ordner `android/`, während die Node.js-Webanwendung im Projekt-Root unverändert erhalten bleibt.

## Architektur
- **4-Tab-Daumennavigation:** `Suche`, `Prüfen`, `Sendung`, `Quellen`
- **Suche & Lizenz-Filter:** „Überrasch mich!“, Freitextsuche, horizontal scrollbare Quellen-Chips und Lizenzfilter (`Klare Lizenz`, `Ohne ND`).
- **Gesperrte Prüfung (`RightsGate.kt`):** Jede Übernahme startet als gesperrter Kandidat (`CANDIDATE`). NC-Lizenzen werden ausgeschlossen, NASA bleibt `Discovery-only`, und Twitch/Kick/Safe-Stream/Urheber- sowie Videoart-spezifische Rechte müssen ausdrücklich bestätigt werden.
- **Lokaler Speicher (`AppDataStore.kt`):** Atomare JSON-Speicherung unter `context.filesDir/night-tv-data` (keine Speicherberechtigung nötig).
- **Sendung & Clean-Feed (`VideoPlayerBox.kt`):** Media3 ExoPlayer mit 16:9-Ansicht, Stream-Qualitätswahl (<= 5 Mbit/s), Shuffle und Clean-Feed-Vollbildmodus für Screen-Cast/HDMI in OBS oder Meld Studio. Startet niemals selbst einen Twitch- oder Kick-Stream.

## Lokaler APK-Build
Voraussetzungen: **JDK 17+**, **Android SDK (API 35, Build-Tools 35.0.0, Platform-Tools)**, **Gradle 8.9** (oder Android Studio).

```bash
cd android
gradle wrapper --gradle-version 8.9
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```
