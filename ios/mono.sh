#!/bin/bash
set -euo pipefail
cd "$SRCROOT/../shared"
target=IosArm64
if [[ "$PLATFORM_NAME" == iphonesimulator ]]; then
    target=IosSimulatorArm64
    if [[ "$ARCHS" == x86_64 ]]; then target=IosX64; fi
fi
mkdir -p src/commonMain/composeResources/font
cp ../android/app/src/main/res/font/{onest,unbounded}.ttf src/commonMain/composeResources/font/
../android/gradlew -p . "linkDebugFramework$target" -Dorg.gradle.jvmargs=-Xmx4g
out="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/compose-resources/composeResources/org.nyao.mono.resources"
mkdir -p "$out"
cp -R src/commonMain/composeResources/font "$out/"
dir="$(tr '[:upper:]' '[:lower:]' <<< "${target:0:1}")${target:1}"
mkdir -p "$BUILT_PRODUCTS_DIR"
ditto "build/bin/$dir/debugFramework/NyaoMono.framework" "$BUILT_PRODUCTS_DIR/NyaoMono.framework"
