#!/bin/sh
set -eu

src=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
[ "$(uname -s)" = Darwin ] || { echo 'Pi Helix Links requires macOS.' >&2; exit 1; }

agent_dir=${PI_CODING_AGENT_DIR:-"$HOME/.pi/agent"}
extension="$agent_dir/extensions/helix-links"
app="$HOME/Applications/Pi Helix Links.app"
lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT

staged="$build/Pi Helix Links.app"
mkdir -p "$staged/Contents/MacOS"
cp "$src/Info.plist" "$staged/Contents/Info.plist"
plutil -lint "$staged/Contents/Info.plist"
swiftc -target "$(uname -m)-apple-macosx14.0" "$src/URLHandler.swift" -o "$staged/Contents/MacOS/PiHelixLinks"
codesign --force --sign - "$staged"

# Quit the installed handler before replacing it so macOS launches the new binary.
pkill -f -x "$app/Contents/MacOS/PiHelixLinks" 2>/dev/null || true
mkdir -p "$extension" "$(dirname -- "$app")"
ditto "$staged" "$app"
"$lsregister" -f "$app"
open -g "$app"
cp "$src/index.ts" "$extension/index.ts"
printf 'Installed extension: %s\nInstalled URL handler: %s\nRestart Pi in Rex to load it.\n' "$extension" "$app"
