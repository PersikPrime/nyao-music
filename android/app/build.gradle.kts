plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.gms.google-services")
}

// Версия «0.2 (14)» берётся из общего ../version.json — того же, что у десктопной версии
val versionFile = rootProject.file("../version.json")
val versionJson = if (versionFile.exists()) versionFile.readText() else "{}"
val nyaoName = Regex("\"name\"\\s*:\\s*\"([^\"]+)\"").find(versionJson)?.groupValues?.get(1) ?: "0.2"
val nyaoDisplay = Regex("\"displayVersion\"\\s*:\\s*\"([^\"]+)\"").find(versionJson)?.groupValues?.get(1)
val nyaoBuild = Regex("\"build\"\\s*:\\s*(\\d+)").find(versionJson)?.groupValues?.get(1)?.toInt() ?: 1
// "channel": "dev" — сборка из dev-ветки
val nyaoChannel = Regex("\"channel\"\\s*:\\s*\"([^\"]+)\"").find(versionJson)?.groupValues?.get(1)
// канал nightly для людей называется Nyao Music Red: своё имя, красные волны на иконке, версия «Red · 106»
val nyaoRed = nyaoChannel == "nightly"
val nyaoVersionName = if (nyaoRed) "Red · $nyaoBuild" else (nyaoDisplay ?: "$nyaoName ($nyaoBuild)") + (nyaoChannel?.let { " $it" } ?: "")

android {
    namespace = "org.nyao.music"
    compileSdk = 36

    defaultConfig {
        applicationId = "org.nyao.music"
        minSdk = 26
        targetSdk = 36
        versionCode = nyaoBuild
        versionName = nyaoVersionName
        // как приложение называет себя в интерфейсе: «Nyao Music Red · 106» или «Nyao Music 0.8 (106) dev»
        buildConfigField("String", "DISPLAY_NAME", "\"Nyao Music $nyaoVersionName\"")
        // ключи Last.fm — из секретов GitHub (без них Last.fm в настройках выключен)
        buildConfigField("String", "CHANNEL", "\"" + (nyaoChannel ?: "stable") + "\"")
        buildConfigField("String", "LASTFM_KEY", "\"" + (System.getenv("NYAO_LASTFM_KEY") ?: "") + "\"")
        buildConfigField("String", "LASTFM_SECRET", "\"" + (System.getenv("NYAO_LASTFM_SECRET") ?: "") + "\"")
    }

    // Постоянный ключ подписи: без него каждая сборка на GitHub подписывалась новым случайным debug-ключом,
    // и Android отказывался ставить обновление поверх («App not installed»). Ключ лежит в секретах GitHub,
    // CI кладёт его в файл и передаёт путь и пароли через переменные окружения.
    val ksPath = System.getenv("NYAO_KEYSTORE")
    signingConfigs {
        if (ksPath != null && file(ksPath).exists()) {
            create("nyao") {
                storeFile = file(ksPath)
                storePassword = System.getenv("NYAO_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("NYAO_KEY_ALIAS") ?: "nyao"
                keyPassword = System.getenv("NYAO_KEY_PASSWORD") ?: System.getenv("NYAO_KEYSTORE_PASSWORD")
            }
        }
    }

    // Nyao Music Red: имя и иконка из src/red поверх основных (ресурсы типа сборки важнее main)
    if (nyaoRed) sourceSets {
        getByName("debug").res.srcDir("src/red/res")
        getByName("release").res.srcDir("src/red/res")
    }
    buildTypes {
        release {
            // Есть постоянный ключ — подписываем им; локально без ключа — debug-ключом, чтобы APK ставился
            signingConfig = signingConfigs.findByName("nyao") ?: signingConfigs.getByName("debug")
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all {
            it.systemProperty("roborazzi.test.record", "true")
            it.systemProperty("robolectric.pixelCopyRenderMode", "hardware")
            it.maxHeapSize = "4g"
            it.testLogging { events("passed", "failed", "standardOut", "standardError"); showStandardStreams = true }
        }
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    val composeBom = platform("androidx.compose:compose-bom:2025.08.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.animation:animation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    debugImplementation("androidx.compose.ui:ui-tooling")
    // рендер экранов для Figma (ветка design/figma-export)
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    testImplementation(composeBom)
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("org.robolectric:robolectric:4.16")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.50.0")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.50.0")

    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.2")
    implementation("androidx.webkit:webkit:1.12.1")
    // вход в Spotify во встроенной вкладке браузера (OAuth PKCE)
    implementation("androidx.browser:browser:1.8.0")

    val media3 = "1.8.0"
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-session:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-datasource:$media3")
    implementation("androidx.media3:media3-database:$media3")
    implementation("com.google.guava:guava:33.4.0-android")

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // push-уведомления (Firebase Cloud Messaging)
    implementation(platform("com.google.firebase:firebase-bom:33.16.0"))
    implementation("com.google.firebase:firebase-messaging")
    // QR-код приглашения в друзья
    implementation("com.google.zxing:core:3.5.3")
    implementation("io.coil-kt.coil3:coil-compose:3.3.0")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.3.0")
}
