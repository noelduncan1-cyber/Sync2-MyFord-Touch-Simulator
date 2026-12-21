#!/bin/sh
# Compile bootstrap.swf with MTASC (AS2 compiler). Finds mtasc on PATH,
# /tmp/mtasc-x, or downloads Debian snapshot build (Linux) / instructs Windows.
set -e
cd "$(dirname "$0")/.."
MTASC="$(command -v mtasc || true)"
[ -z "$MTASC" ] && [ -x /tmp/mtasc-x/usr/bin/mtasc ] && MTASC=/tmp/mtasc-x/usr/bin/mtasc
if [ -z "$MTASC" ]; then
  echo "mtasc not found. Linux: download mtasc_1.14-3_amd64.deb from snapshot.debian.org and extract;"
  echo "Windows: get MTASC 1.15 from web.archive.org (mtasc.org) and put mtasc.exe + std/ on PATH."
  echo "Prebuilt public/bootstrap.swf is included, so this is only needed after editing src/bootstrap/*.as"
  exit 1
fi
# MTASC looks for std headers in /usr/share/mtasc (Linux deb layout)
if [ -d /tmp/mtasc-x/usr/share/mtasc ] && [ ! -e /usr/share/mtasc ]; then
  ln -sfn /tmp/mtasc-x/usr/share/mtasc /usr/share/mtasc 2>/dev/null || true
fi
"$MTASC" -swf public/bootstrap.swf -main -header 800:480:15 -version 8 -cp src/bootstrap src/bootstrap/*.as
ls -lh public/bootstrap.swf
