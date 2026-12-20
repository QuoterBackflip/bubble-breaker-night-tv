plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
    namespace = "com.quoterbackflip.nighttv"
    compileSdk = 36
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "com.quoterbackflip.nighttv"
        minSdk = 26
        targetSdk = 35
        // Jeder GitHub-Build bekommt eine höhere Versionsnummer, damit Updates sauber drüber installieren.
        val runNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "0").toIntOrNull() ?: 0
        versionCode = 1000 + runNumber
        // Anzeige-Version im Format x.xx.xx (z. B. Lauf 57 → 1.00.57, Lauf 123 → 1.01.23).
        // versionCode bleibt 1000 + Lauf, damit jedes Update weiter über die alte App installiert.
        versionName = "1.%02d.%02d".format(runNumber / 100, runNumber % 100)
    }

    // Fester Debug-Schlüssel im Repo: Vorher hat jeder GitHub-Build mit einem neuen Zufallsschlüssel
    // signiert. Dann meldet Android „Paket steht im Konflikt“ und man muss deinstallieren (Daten weg).
    // Nur für Debug-Builds zum Selbst-Installieren gedacht, nicht für den Play Store.
    signingConfigs {
        getByName("debug") {
            storeFile = file("nighttv-debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    // Native Android video playback (Media3 / ExoPlayer)
    implementation("androidx.media3:media3-exoplayer:1.4.1")
    implementation("androidx.media3:media3-ui:1.4.1")
    // Letterbox auf 1280×720 für das Live-Sendebild
    implementation("androidx.media3:media3-effect:1.4.1")
    // Shorts: 60-s-Clips hochkant aus der Originaldatei schneiden
    implementation("androidx.media3:media3-transformer:1.4.1")
    // RTMP/RTMPS-Live-Streaming (Twitch, Kick). 2.6.1 ist die letzte Version mit Kotlin 2.1,
    // die der Kotlin-2.0-Compiler dieses Projekts noch lesen kann.
    implementation("com.github.pedroSG94.RootEncoder:library:2.6.1")
    // Chat von Twitch/Kick mitlesen (WebSocket) für die Zuschauer-Abstimmung
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    debugImplementation("androidx.compose.ui:ui-tooling")
    testImplementation("junit:junit:4.13.2")
    // Bildschirmfotos der Oberfläche ohne Gerät (nur mit -Pscreenshots, siehe unten)
    testImplementation("org.robolectric:robolectric:4.13")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.26.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.26.0")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}

// Screenshot-Tests laufen nur auf Wunsch: ./gradlew testDebugUnitTest -Pscreenshots
tasks.withType<Test>().configureEach {
    if (project.hasProperty("screenshots")) {
        systemProperty("roborazzi.test.record", "true")
        filter { includeTestsMatching("*ScreenshotTest*") }
    } else {
        exclude("**/ScreenshotTest*")
    }
}
