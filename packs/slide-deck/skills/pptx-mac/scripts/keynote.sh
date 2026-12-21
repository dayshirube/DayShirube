#!/bin/sh
# Export each slide of a .pptx as PNG, drawn by Keynote itself.
# Usage: sh keynote.sh <deck.pptx> <output folder>     Output: <output folder>/slide-N.png
# Run it outside an AI sandbox (Apple Events are blocked inside).
# Only the document opened here is closed. Other open documents and other files in the folder are left alone.
set -eu
APP=com.apple.Keynote
deck="${1:-}"; out="${2:-}"
[ -f "$deck" ] && [ -n "$out" ] || { echo "Usage: sh keynote.sh <deck.pptx> <output folder>" >&2; exit 1; }
deck="$(cd "$(dirname "$deck")" && pwd)/$(basename "$deck")"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
name="$(basename "$deck")"; name="${name%.*}"

# Prints yes when a document with the deck's name is open. Does not start Keynote.
is_open() {
  osascript - "$name" <<'EOF'
on run argv
  if application id "com.apple.Keynote" is not running then return "no"
  tell application id "com.apple.Keynote"
    repeat with d in documents
      if name of d is in {item 1 of argv, (item 1 of argv) & ".pptx", (item 1 of argv) & ".key"} then return "yes"
    end repeat
  end tell
  return "no"
end run
EOF
}

check() {
  state="$(is_open)" || { echo "Keynote refused to be controlled. Allow it in System Settings > Privacy & Security > Automation, and run this outside a sandbox." >&2; exit 1; }
}

check
if [ "$state" = yes ]; then
  echo "\"$name\" is already open in Keynote. Close it and run this again." >&2; exit 1
fi
work="$(mktemp -d "$out/.keynote.XXXXXX")"
# Only remove exported images and empty staging directories.
cleanup() {
  if [ -d "$work" ] && [ ! -L "$work" ] && [ -d "$work/slides" ] && [ ! -L "$work/slides" ]; then
    rm -f "$work"/slides/*.png
    rmdir "$work/slides" 2>/dev/null || :
  fi
  rmdir "$work" 2>/dev/null || :
}
trap cleanup EXIT
open -g -b "$APP" "$deck"
i=0
check
until [ "$state" = yes ]; do
  i=$((i + 1)); [ "$i" -lt 30 ] || { echo "Keynote did not open the file" >&2; exit 1; }
  sleep 1; check
done
sleep 2
osascript - "$name" "$work/slides" <<'EOF'
on run argv
  set n to item 1 of argv
  tell application id "com.apple.Keynote"
    repeat with x in documents
      if name of x is in {n, n & ".pptx", n & ".key"} then
        set d to contents of x
        try
          export d to (POSIX file (item 2 of argv)) as slide images with properties {image format:PNG}
        on error m number e
          close d saving no
          error m number e
        end try
        close d saving no
        return
      end if
    end repeat
  end tell
  error "the document is gone"
end run
EOF
n=0
for f in "$work"/slides/*.png; do
  [ -f "$f" ] || { echo "Keynote exported no images" >&2; exit 1; }
  n=$((n + 1)); mv -f "$f" "$out/slide-$n.png"; echo "$out/slide-$n.png"
done
