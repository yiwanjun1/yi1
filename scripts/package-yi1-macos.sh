#!/usr/bin/env bash
set -euo pipefail

# Run from the repo root after the yi1 app and its two helpers have been built.
release_dir=src-tauri/target/release
app="$release_dir/bundle/macos/yi1.app"
resources="$app/Contents/Resources"
bin="$app/Contents/MacOS"
version=$(node -p 'require("./src-tauri/tauri.conf.json").version')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" == com.local.codexmonitor.workflow ]]
[[ "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" == "$version" ]]
[[ "$(plutil -extract CFBundleDisplayName raw "$app/Contents/Info.plist")" == yi1 ]]
test -s "$resources/workflow-yi1-framed.icns"
for file in start.sh server.mjs workflow.mjs public/index.html public/app.js; do
  cmp "codex-board/$file" "$resources/frontend-workflow/$file"
done
test ! -e "$resources/frontend-workflow/runs"

for helper in codex_monitor_daemon codex_monitor_daemonctl; do
  install -m 755 "$release_dir/$helper" "$bin/$helper"
  codesign --force --sign - --timestamp=none "$bin/$helper"
done
for binary in "$bin/codex-monitor" "$bin/codex_monitor_daemon" "$bin/codex_monitor_daemonctl"; do
  lipo "$binary" -verify_arch arm64
  if otool -L "$binary" | grep -E '^[[:space:]]+/(opt/homebrew|usr/local|Users)/'; then
    echo "Unexpected local dependency in $binary" >&2
    exit 1
  fi
done
codesign --force --sign - --timestamp=none --entitlements src-tauri/Entitlements.plist "$app"
codesign --verify --deep --strict --verbose=2 "$app"

mkdir -p release-artifacts
output="$PWD/release-artifacts/yi1_${version}_macos_arm64"
ditto -c -k --keepParent "$app" "$output.zip"
unzip -tq "$output.zip"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/yi1.app"
ln -s /Applications "$stage/Applications"
hdiutil create -volname yi1 -srcfolder "$stage" -ov -format UDZO "$output.dmg"
hdiutil verify "$output.dmg"
cd release-artifacts
shasum -a 256 "${output##*/}.zip" "${output##*/}.dmg" > SHA256SUMS.txt
shasum -a 256 -c SHA256SUMS.txt
