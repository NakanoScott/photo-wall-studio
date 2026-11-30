#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MACOS_DIR="$ROOT_DIR/macos"
BUILD_DIR="$ROOT_DIR/build_macos"
DIST_DIR="$ROOT_DIR/dist"
APP_NAME="PhotoWall Studio.app"
APP_BUNDLE="$DIST_DIR/$APP_NAME"
VERSION="1.1.0"
DMG_NAME="PhotoWall-Studio-v${VERSION}-macOS-Universal.dmg"
ZIP_NAME="PhotoWall-Studio-v${VERSION}-macOS-Universal.zip"
DMG_PATH="$DIST_DIR/$DMG_NAME"
ZIP_PATH="$DIST_DIR/$ZIP_NAME"

echo "==> Cleaning previous build..."
rm -rf "$BUILD_DIR" "$APP_BUNDLE" "$DMG_PATH" "$ZIP_PATH"
mkdir -p "$BUILD_DIR" "$DIST_DIR"

echo "==> Generating native macOS AppIcon.icns..."
clang -O2 -fobjc-arc \
  -framework Foundation -framework CoreGraphics -framework ImageIO \
  "$MACOS_DIR/generate_icon.m" -o "$BUILD_DIR/generate_icon"
"$BUILD_DIR/generate_icon" "$BUILD_DIR/AppIcon.iconset"
iconutil -c icns "$BUILD_DIR/AppIcon.iconset" -o "$BUILD_DIR/AppIcon.icns"

echo "==> Compiling Universal binary (arm64 + x86_64)..."
COMMON_FLAGS=(
  -O2 -fobjc-arc -mmacosx-version-min=13.0
  -Wall -Wextra -Wno-unused-parameter
  -framework Cocoa
  -framework WebKit
  -framework CoreGraphics
  -framework ImageIO
  -framework UniformTypeIdentifiers
)
clang -arch arm64  "${COMMON_FLAGS[@]}" "$MACOS_DIR/Sources/main.m" -o "$BUILD_DIR/PhotoWallStudio_arm64"
clang -arch x86_64 "${COMMON_FLAGS[@]}" "$MACOS_DIR/Sources/main.m" -o "$BUILD_DIR/PhotoWallStudio_x86_64"
lipo -create -output "$BUILD_DIR/PhotoWallStudio" \
  "$BUILD_DIR/PhotoWallStudio_arm64" \
  "$BUILD_DIR/PhotoWallStudio_x86_64"
lipo -info "$BUILD_DIR/PhotoWallStudio"

echo "==> Assembling $APP_NAME bundle..."
mkdir -p "$APP_BUNDLE/Contents/MacOS"
mkdir -p "$APP_BUNDLE/Contents/Resources/web/styles"
mkdir -p "$APP_BUNDLE/Contents/Resources/web/src"

cp "$BUILD_DIR/PhotoWallStudio" "$APP_BUNDLE/Contents/MacOS/PhotoWallStudio"
cp "$MACOS_DIR/Info.plist" "$APP_BUNDLE/Contents/Info.plist"
cp "$BUILD_DIR/AppIcon.icns" "$APP_BUNDLE/Contents/Resources/AppIcon.icns"
printf "APPL????" > "$APP_BUNDLE/Contents/PkgInfo"

cp "$ROOT_DIR/index.html" "$APP_BUNDLE/Contents/Resources/web/index.html"
cp "$ROOT_DIR/styles/lightroom.css" "$APP_BUNDLE/Contents/Resources/web/styles/lightroom.css"
cp "$ROOT_DIR/src/layoutEngine.js" "$APP_BUNDLE/Contents/Resources/web/src/layoutEngine.js"
cp "$ROOT_DIR/src/exportManager.js" "$APP_BUNDLE/Contents/Resources/web/src/exportManager.js"
cp "$ROOT_DIR/src/exportWorker.js" "$APP_BUNDLE/Contents/Resources/web/src/exportWorker.js"
cp "$ROOT_DIR/src/sampleGenerator.js" "$APP_BUNDLE/Contents/Resources/web/src/sampleGenerator.js"
cp "$ROOT_DIR/src/app.js" "$APP_BUNDLE/Contents/Resources/web/src/app.js"

echo "==> Ad-hoc code signing $APP_NAME..."
codesign --force --deep --sign - "$APP_BUNDLE"
codesign --verify --deep --strict "$APP_BUNDLE"

echo "==> Running native 100 MP CoreGraphics + ImageIO self-test..."
"$APP_BUNDLE/Contents/MacOS/PhotoWallStudio" --self-test

echo "==> Packaging ZIP ($ZIP_NAME)..."
ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$ZIP_PATH"

echo "==> Packaging DMG ($DMG_NAME)..."
DMG_STAGE="$BUILD_DIR/dmg_stage"
mkdir -p "$DMG_STAGE"
ditto "$APP_BUNDLE" "$DMG_STAGE/$APP_NAME"
ln -s /Applications "$DMG_STAGE/Applications"
hdiutil create \
  -volname "PhotoWall Studio" \
  -srcfolder "$DMG_STAGE" \
  -ov -format UDZO \
  "$DMG_PATH" >/dev/null

rm -rf "$BUILD_DIR"
echo "==> Release artifacts ready:"
ls -lh "$DMG_PATH" "$ZIP_PATH"

if [[ "${1:-}" == "--install" ]]; then
  echo "==> Installing to /Applications/$APP_NAME (Launchpad)..."
  rm -rf "/Applications/$APP_NAME"
  ditto "$APP_BUNDLE" "/Applications/$APP_NAME"
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "/Applications/$APP_NAME"
  touch "/Applications/$APP_NAME"
  echo "==> Installed to /Applications/$APP_NAME"
fi
