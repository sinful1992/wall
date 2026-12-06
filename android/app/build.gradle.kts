import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("io.github.takahirom.roborazzi")
}

// Release signing comes from CI secrets only (ANDROID_KEYSTORE_B64 + ANDROID_KEYSTORE_PASSWORD).
// Without them the release build is left unsigned and CI fails the upload step.
val keystoreB64: String? = System.getenv("ANDROID_KEYSTORE_B64")?.takeIf { it.isNotBlank() }
val keystorePassword: String? = System.getenv("ANDROID_KEYSTORE_PASSWORD")?.takeIf { it.isNotBlank() }
val keystoreFile = layout.buildDirectory.file("signing/wall.jks").get().asFile
// Package name: WD_APP_ID (Gradle property or env) lets a self-hoster build under their own name. The default is
// the one registered with Android developer verification; the Kotlin namespace stays home.wall.dashboard.
val wdAppId: String = (findProperty("WD_APP_ID") as String?)?.takeIf { it.isNotBlank() }
    ?: System.getenv("WD_APP_ID")?.takeIf { it.isNotBlank() }
    ?: "io.github.sinful1992.wall"
// Android developer verification: Play Console's ownership snippet ships as assets/adi-registration.properties
// only when WD_ADI_TOKEN is set (CI secret ADI_REGISTRATION); otherwise the folder is emptied, so no stale file.
val adiToken: String? = System.getenv("WD_ADI_TOKEN")?.takeIf { it.isNotBlank() }
val adiDir = layout.buildDirectory.dir("generated/adi").get().asFile
adiDir.deleteRecursively()
if (adiToken != null) {
    adiDir.mkdirs()
    adiDir.resolve("adi-registration.properties").writeText(adiToken.trim() + "\n")
}
val wdVersionCode: Int? = System.getenv("WD_VERSION_CODE")?.takeIf { it.isNotBlank() }?.toInt()

// a release without a real versionCode would install as 1: lower than the tablet's copy, so Android refuses it
gradle.taskGraph.whenReady {
    if (wdVersionCode == null && allTasks.any { it.name.startsWith("assembleRelease") || it.name.startsWith("bundleRelease") }) {
        throw GradleException("WD_VERSION_CODE is not set: release builds need it (1000 + git rev-list --count HEAD)")
    }
}

android {
    namespace = "home.wall.dashboard"
    compileSdk = 36

    defaultConfig {
        applicationId = wdAppId
        minSdk = 26
        targetSdk = 35
        // CI sets WD_VERSION_CODE = 1000 + commit count on main, so every release installs over the last
        // one and the app's update check sees it as newer. Local builds are 1.
        versionCode = wdVersionCode ?: 1
        versionName = System.getenv("WD_VERSION_NAME")?.takeIf { it.isNotBlank() } ?: "0.6.0"
        // no built-in server: first run asks for it in Setup
        buildConfigField("String", "DEFAULT_SERVER", "\"\"")
    }

    signingConfigs {
        if (keystoreB64 != null && keystorePassword != null) {
            create("release") {
                keystoreFile.parentFile.mkdirs()
                keystoreFile.writeBytes(Base64.getDecoder().decode(keystoreB64))
                storeFile = keystoreFile
                storePassword = keystorePassword
                keyAlias = "wall"
                keyPassword = keystorePassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    sourceSets.getByName("main").assets.srcDir(adiDir)

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.systemProperty("robolectric.pixelCopyRenderMode", "hardware")
                it.maxHeapSize = "3g"
            }
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    val bom = platform("androidx.compose:compose-bom:2025.08.00")
    implementation(bom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui-text")
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.2")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    testImplementation(bom)
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.10.2")
    testImplementation("org.robolectric:robolectric:4.15.1")
    testImplementation("androidx.compose.ui:ui-test-junit4")
    testImplementation("androidx.test.ext:junit:1.2.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi:1.46.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-compose:1.46.1")
    testImplementation("io.github.takahirom.roborazzi:roborazzi-junit-rule:1.46.1")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
