#!/bin/sh
# Experimental mobile workspace: install a self-contained Android SDK + emulator.
# Nothing outside ~/Library/Android and ~/.android is touched.
set -eu

SDK="${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}"
export JAVA_HOME
PATH="$JAVA_HOME/bin:$PATH"

TOOLS_ZIP=/tmp/android-cmdline-tools.zip
TOOLS_URL=https://dl.google.com/android/repository/commandlinetools-mac-11076708_latest.zip

if [ ! -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "==> downloading command-line tools"
  mkdir -p "$SDK/cmdline-tools"
  curl -fsSL "$TOOLS_URL" -o "$TOOLS_ZIP"
  rm -rf "$SDK/cmdline-tools/latest" "$SDK/cmdline-tools/cmdline-tools"
  unzip -q "$TOOLS_ZIP" -d "$SDK/cmdline-tools"
  mv "$SDK/cmdline-tools/cmdline-tools" "$SDK/cmdline-tools/latest"
fi

SDKMANAGER="$SDK/cmdline-tools/latest/bin/sdkmanager"
yes | "$SDKMANAGER" --licenses >/dev/null 2>&1 || true
echo "==> installing platform, build tools, emulator and system image"
"$SDKMANAGER" --install \
  "platform-tools" \
  "platforms;android-35" \
  "build-tools;35.0.0" \
  "emulator" \
  "system-images;android-35;google_apis;arm64-v8a"

echo "==> done: $SDK"
