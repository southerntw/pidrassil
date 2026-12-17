import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The app's version is pidrassil's own, from package.json. The version code must grow with every release so a new
// APK installs over an old one: build-android.sh and the release workflow pass the number of commits.
val pidrassilVersion = (JsonSlurper().parse(rootProject.file("../package.json")) as Map<*, *>)["version"] as String
val env = System.getenv()

// The setup screen is the desktop app's (desktop/dist/index.html), with a shim that sends its two commands here.
val setupPage by tasks.registering(Copy::class) {
    from(rootProject.file("../desktop/dist/index.html"))
    into(layout.buildDirectory.dir("generated/setup"))
    rename { "setup.html" }
    filter { line -> if (line == "<script>") "<script src=\"setup-shim.js\"></script>\n<script>" else line }
}
tasks.named("preBuild") { dependsOn(setupPage) }

android {
    namespace = "dev.southerntw.pidrassil"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.southerntw.pidrassil"
        minSdk = 24
        targetSdk = 35
        versionCode = env["VERSION_CODE"]?.toIntOrNull() ?: 1
        versionName = pidrassilVersion
    }

    // A release is signed with your key when PIDRASSIL_KEYSTORE is set (see README.md), else with the debug key.
    signingConfigs {
        create("release") {
            env["PIDRASSIL_KEYSTORE"]?.let {
                storeFile = file(it)
                storePassword = env["PIDRASSIL_KEYSTORE_PASSWORD"]
                keyAlias = env["PIDRASSIL_KEY_ALIAS"]
                keyPassword = env["PIDRASSIL_KEY_PASSWORD"]
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (env["PIDRASSIL_KEYSTORE"] != null) "release" else "debug")
        }
    }
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/setup"))

    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    testOptions { unitTests.isReturnDefaultValues = true }
}

base { archivesName.set("pidrassil-$pidrassilVersion") }

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
