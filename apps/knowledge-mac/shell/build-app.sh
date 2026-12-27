#!/bin/bash
# Builds the pages and the app around them, and puts both into one application. It needs Node and the Command Line Tools, and downloads nothing.
#   build-app.sh         → apps/knowledge-mac/build/Deep Research.app
#   build-app.sh debug   → apps/knowledge-mac/build/Deep Research Debug.app, with an identifier of its own and the scripted self-check
set -euo pipefail
cd "$(dirname "$0")"

if [ "${1:-release}" = debug ]; then CONFIG=debug; NAME="Deep Research Debug"; ID=app.deep-research.mac.debug; else CONFIG=release; NAME="Deep Research"; ID=app.deep-research.mac; fi
VERSION="$(node -p "require('../package.json').version")"

npm --prefix .. run build --silent
swift build -c "$CONFIG" --product DeepResearch
BIN="$(swift build -c "$CONFIG" --show-bin-path)/DeepResearch"

APP="../build/$NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/DeepResearch"
cp -R ../pages/dist "$APP/Contents/Resources/pages"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$NAME</string>
  <key>CFBundleDisplayName</key><string>$NAME</string>
  <key>CFBundleIdentifier</key><string>$ID</string>
  <key>CFBundleExecutable</key><string>DeepResearch</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
  <key>CFBundleLocalizations</key><array><string>zh_CN</string></array>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <!-- A library on this Mac or on a network of one's own may be plain http. Everything else has to be encrypted. -->
  <key>NSLocalNetworkUsageDescription</key><string>知识库在你自己网络里的另一台机器上时，要连过去读。</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
PLIST
# Signed for this Mac only. The Keychain knows an application by its signature, so after a new build it asks once more whether the app may read its item.
codesign --force --sign - --identifier "$ID" "$APP"
echo "$(cd ../build && pwd)/$NAME.app"
