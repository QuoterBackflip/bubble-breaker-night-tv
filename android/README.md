# Bubble Breaker · Night-TV (Android)

Smartphone-optimized native Android app (Kotlin + Jetpack Compose + Media3 ExoPlayer) in the separate `android/` folder. The Node.js web app in the repository root remains unchanged.

## Architecture

- **4-tab navigation:** `Search`, `Review`, `Show`, `Sources`.
- **Search and license filters:** surprise me, text search, source chips and license filters.
- **Rights review (`RightsGate.kt`):** every imported item starts as a blocked candidate. NC licenses are excluded, NASA remains discovery-only, and rights for streaming, safe URLs, creators and video types require explicit review.
- **Local storage (`AppDataStore.kt`):** atomic JSON files under `context.filesDir/night-tv-data`; no storage permission is needed.
- **Playback and clean feed (`VideoPlayerBox.kt`):** Media3 ExoPlayer with 16:9 video, stream quality selection (up to 5 Mbit/s), shuffle and a clean-feed fullscreen mode for screen casting or HDMI capture. It never starts a Twitch or Kick stream.

## Build a debug APK

Requirements: JDK 17 or newer, Android SDK Platform 36, and Android SDK Build Tools 35.0.0. Open this `android` folder in Android Studio and let SDK Manager install any missing components.

On macOS or Linux, run:

```bash
./build-apk.sh
```

On Windows, run `gradlew.bat assembleDebug` from this folder.

The APK is written to `app/build/outputs/apk/debug/app-debug.apk`. The Gradle Wrapper pins Gradle 8.9, so a separate system Gradle installation is not needed. To force a clean rebuild on macOS or Linux, run `./build-apk.sh clean`.

`local.properties` is machine-specific and must not be committed. Android Studio creates it when the project is opened; command-line builds can use `ANDROID_HOME` to point to the SDK.
