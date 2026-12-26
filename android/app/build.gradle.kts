plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "app.kanibar"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.kanibar"
        minSdk = 26
        targetSdk = 37
        versionCode = 12
        versionName = "1.11"
    }

    buildTypes {
        // What goes on the phone: not debuggable, signed with this computer's debug key (the one the site and Google know).
        release { signingConfig = signingConfigs.getByName("debug") }
    }

    buildFeatures { compose = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// The prompt and the answer's shape, from the site's own files (Gemini.kt; used when the site's cannot be fetched).
val readingAssets = tasks.register<Sync>("readingAssets") {
    from(rootDir.resolve("../reading.json"), rootDir.resolve("../cloud/prompt.json"), rootDir.resolve("../people.json"))
    into(layout.buildDirectory.dir("readingAssets"))
}
android.sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("readingAssets").get().asFile)
tasks.named("preBuild") { dependsOn(readingAssets) }

dependencies {
    // Shows the site itself, in Chrome's engine, with no address bar (Trusted Web Activity).
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")

    implementation(platform("androidx.compose:compose-bom:2026.09.00"))
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.0")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.work:work-runtime-ktx:2.12.0")
    implementation("com.google.android.gms:play-services-auth:22.0.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-play-services:1.10.2")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517") // the phone has its own; unit tests have only a stub
}
