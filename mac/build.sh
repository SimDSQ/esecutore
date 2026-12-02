#!/bin/zsh
# Compila Esecutore.app (app nella barra dei menu).
#   mac/build.sh            → build/Esecutore.app
#   mac/build.sh --install  → la installa in /Applicazioni e la avvia
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$ROOT/build"
APP="$BUILD/Esecutore.app"
cd "$ROOT"
mkdir -p "$BUILD"

echo "→ motore musicale"
node tools/build-engine.mjs "$BUILD/engine.js"

if [[ ! -f "$BUILD/AppIcon.icns" || mac/tools/make-icon.swift -nt "$BUILD/AppIcon.icns" ]]; then
  echo "→ icona"
  swiftc -O mac/tools/make-icon.swift -o "$BUILD/make-icon"
  rm -rf "$BUILD/AppIcon.iconset"
  "$BUILD/make-icon" "$BUILD/AppIcon.iconset" >/dev/null
  iconutil -c icns "$BUILD/AppIcon.iconset" -o "$BUILD/AppIcon.icns"
fi

echo "→ app nella barra dei menu"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 -target arm64-apple-macos13.0 -o "$APP/Contents/MacOS/Esecutore" mac/App/*.swift mac/Shared/*.swift
cp mac/Info.plist "$APP/Contents/Info.plist"
cp "$BUILD/engine.js" "$APP/Contents/Resources/engine.js"
cp "$BUILD/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"

echo "→ quaderno (processo separato)"
NB="$APP/Contents/Helpers/Quaderno.app"
mkdir -p "$NB/Contents/MacOS" "$NB/Contents/Resources"
swiftc -O -swift-version 5 -target arm64-apple-macos13.0 -o "$NB/Contents/MacOS/Quaderno" mac/Quaderno/*.swift mac/Shared/*.swift
cp mac/Quaderno-Info.plist "$NB/Contents/Info.plist"
cp "$BUILD/AppIcon.icns" "$NB/Contents/Resources/AppIcon.icns"
rsync -a --delete --exclude ".DS_Store" web/ "$NB/Contents/Resources/web/"

codesign --force --sign - "$NB"
codesign --force --sign - "$APP"
echo "✓ $APP ($(du -sh "$APP" | cut -f1))"

if [[ "${1:-}" == "--install" ]]; then
  echo "→ installazione in /Applications"
  pkill -TERM -x Quaderno 2>/dev/null || true
  if pgrep -x Esecutore >/dev/null; then
    pkill -TERM -x Esecutore || true
    for i in {1..20}; do pgrep -x Esecutore >/dev/null || break; sleep 0.25; done
  fi
  rm -rf /Applications/Esecutore.app
  ditto "$APP" /Applications/Esecutore.app
  open /Applications/Esecutore.app
  echo "✓ Esecutore è nella barra dei menu"
fi
