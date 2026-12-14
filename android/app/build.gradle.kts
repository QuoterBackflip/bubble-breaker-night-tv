plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.quoterbackflip.nighttv"
    compileSdk = 36
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "com.quoterbackflip.nighttv"
        minSdk = 26
        targetSdk = 35
        // In der CI steigt die Versionsnummer mit jedem Lauf, damit jede APK ein Update ist.
        versionCode = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
        versionName = "0.1.0"
    }

    // Fester Signaturschlüssel für Debug-APKs aus der CI: Nur mit gleichem Schlüssel installiert
    // Android eine neue APK als Update, ohne die App-Daten (Bibliothek) zu löschen.
    // Der Schlüsselspeicher ist verschlüsselt; das Passwort kommt aus dem GitHub-Secret
    // NIGHTTV_KEYSTORE_PASSWORD. Fehlt es (z. B. lokal), gilt der normale Debug-Schlüssel.
    val ciKeystore = rootProject.file("signing/nighttv-ci.p12")
    val ciKeystorePassword = System.getenv("NIGHTTV_KEYSTORE_PASSWORD").orEmpty()
    val useCiSigning = ciKeystorePassword.isNotBlank() && ciKeystore.exists()
    if (useCiSigning) {
        signingConfigs {
            create("nightTvCi") {
                storeFile = ciKeystore
                storeType = "PKCS12"
                storePassword = ciKeystorePassword
                keyAlias = "nighttv"
                keyPassword = ciKeystorePassword
            }
        }
    }

    buildTypes {
        debug {
            if (useCiSigning) signingConfig = signingConfigs.getByName("nightTvCi")
        }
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
    // RTMP/RTMPS-Live-Streaming (Twitch, Kick). 2.6.1 ist die letzte Version mit Kotlin 2.1,
    // die der Kotlin-2.0-Compiler dieses Projekts noch lesen kann.
    implementation("com.github.pedroSG94.RootEncoder:library:2.6.1")

    debugImplementation("androidx.compose.ui:ui-tooling")
    testImplementation("junit:junit:4.13.2")
}
