#!/usr/bin/env bash
# Builds and signs TDSC-HR.apk. Needs: Java 17+, and `apt install aapt apksigner zipalign`.
# Usage: KEYSTORE=/path/tdsc-hr.jks KEYSTORE_PASS=... VERSION=1 ./build.sh
set -euo pipefail
: "${KEYSTORE:?path of the signing key}" "${KEYSTORE_PASS:?password of the signing key}" "${VERSION:?a whole number, higher than the last one}"
cd "$(dirname "$0")"
tools=${TOOLS_DIR:-$HOME/.cache/tdsc-android}
jdk=$(java -XshowSettings:properties -version 2>&1 | sed -n "s/^ *java.home = //p")
out=build
mkdir -p "$tools"
rm -rf "$out"
mkdir -p "$out/classes" "$out/gen" "$out/dex"

fetch() { # file, sha256, url
  [ -f "$tools/$1" ] || curl -fsSL -o "$tools/$1" "$3"
  echo "$2  $tools/$1" | sha256sum -c --quiet
}
fetch r8.jar b908cf12a62eaa9aa6a36b0e65752250ad8f3fbe4d5508610b52a057671626de https://storage.googleapis.com/r8-releases/raw/8.13.19/r8.jar
# The Android 16 classes, and the Android 14 resources because aapt2 from apt cannot read newer ones.
fetch android.jar 8b74a0a137330658d2f33f0dc715d42734f74ba8b2d7014fc2e95aa40d3f682d https://repo1.maven.org/maven2/org/robolectric/android-all/16-robolectric-13921718/android-all-16-robolectric-13921718.jar
fetch android-res.jar 6be2218c6a53fe3c57bc22ebdc723edcb7270a8a6f187545708aa5c0ed813977 https://repo1.maven.org/maven2/org/robolectric/android-all/14-robolectric-10818077/android-all-14-robolectric-10818077.jar

aapt2 compile --dir res -o "$out/res.zip"
aapt2 link -o "$out/base.apk" -I "$tools/android-res.jar" --manifest AndroidManifest.xml --java "$out/gen" \
  --min-sdk-version 24 --target-sdk-version 36 --version-code "$VERSION" --version-name "1.$VERSION" "$out/res.zip"
find src "$out/gen" -name '*.java' > "$out/sources.txt"
javac -nowarn -Xlint:-options --release 8 -classpath "$tools/android.jar" -d "$out/classes" @"$out/sources.txt"
java -cp "$tools/r8.jar" com.android.tools.r8.D8 --release --min-api 24 --lib "$tools/android.jar" --lib "$jdk" --output "$out/dex" \
  $(find "$out/classes" -name '*.class')
(cd "$out/dex" && zip -q -X ../base.apk classes.dex)
zipalign -f 4 "$out/base.apk" "$out/aligned.apk"
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASS --out "$out/TDSC-HR.apk" "$out/aligned.apk"
rm -f "$out/TDSC-HR.apk.idsig"
apksigner verify --print-certs "$out/TDSC-HR.apk"
