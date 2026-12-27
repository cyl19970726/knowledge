#!/bin/bash
# Runs the tests of the app. Without Xcode, SwiftPM does not find the testing library that the Command Line Tools bring, so it is told where it is.
set -euo pipefail
cd "$(dirname "$0")"
TOOLS="$(xcode-select -p)"; FLAGS=()
if [ -d "$TOOLS/Library/Developer/Frameworks/Testing.framework" ]; then
  HERE="$TOOLS/Library/Developer"
  FLAGS=(-Xswiftc -F -Xswiftc "$HERE/Frameworks" -Xswiftc -plugin-path -Xswiftc "$TOOLS/usr/lib/swift/host/plugins/testing" -Xlinker -rpath -Xlinker "$HERE/Frameworks" -Xlinker -rpath -Xlinker "$HERE/usr/lib")
fi
swift test --scratch-path .build/tests ${FLAGS[@]+"${FLAGS[@]}"} "$@"
