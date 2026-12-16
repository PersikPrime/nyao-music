plugins {
    kotlin("multiplatform") version "2.2.20"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.20"
    id("org.jetbrains.compose") version "1.9.1"
}
kotlin {
    listOf(iosArm64(), iosSimulatorArm64(), iosX64()).forEach {
        it.binaries.framework {
            baseName = "NyaoMono"
            isStatic = true
        }
    }
    sourceSets.commonMain.dependencies {
        implementation(compose.runtime)
        implementation(compose.foundation)
        implementation(compose.ui)
        implementation("org.jetbrains.compose.material3:material3:1.9.0")
        implementation(compose.components.resources)
    }
}
compose.resources { packageOfResClass = "org.nyao.mono.resources" }
