#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app="../产出汇总.app"
contents="$app/Contents"
binary="$contents/MacOS/Studio"
vision="../bin/vision"
mkdir -p "$contents/MacOS" "$contents/Resources" ../bin
compile() {
    xcrun swiftc -swift-version 5 -target arm64-apple-macos13.0 -O -parse-as-library "$@"
}
if [[ ! -x "$vision" || Vision.swift -nt "$vision" || build.sh -nt "$vision" ]]; then
    compile Vision.swift -o "$vision"
fi
if [[ ! -x "$binary" || Main.swift -nt "$binary" || Bridge.swift -nt "$binary" || build.sh -nt "$binary" ]]; then
    compile Main.swift Bridge.swift -o "$binary"
fi
cp Mark.icns "$contents/Resources/"
cp Info.plist "$contents/Info.plist"
plutil -lint "$contents/Info.plist"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"
