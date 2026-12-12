#!/bin/sh
# Builds the IPKs from app/ (needs tar + ar; Git Bash/MSYS/Linux):
#   dist/com.aurora.launcher_<version>_all.ipk  the launcher
#   dist/com.aurora.cc_<version>_all.ipk        transparent overlay for Quick Settings, recents and the screensaver
set -e
cd "$(dirname "$0")"
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' app/appinfo.json)
mkdir -p dist
rm -f dist/com.aurora.launcher_*_all.ipk dist/com.aurora.cc_*_all.ipk dist/com.aurora.watched_*_all.ipk

build() {   # build <id> <name>; the app's appinfo.json must already be in $W/data/usr/palm/applications/<id>/
  ID=$1; NAME=$2
  SERVICES=""
  if [ -d "$W/data/usr/palm/services/$ID.service" ]; then SERVICES=",\"services\":[\"$ID.service\"]"; fi
  printf '{"app":"%s","id":"%s","loc_name":"%s","package_format_version":2,"vendor":"Aurora","version":"%s"%s}\n' "$ID" "$ID" "$NAME" "$VER" "$SERVICES" \
    > "$W/data/usr/palm/packages/$ID/packageinfo.json"
  SIZE=$(du -sk "$W/data" | cut -f1)
  cat > "$W/control/control" <<CTL
Package: $ID
Version: $VER
Section: misc
Priority: optional
Architecture: all
Installed-Size: $SIZE
Maintainer: Aurora <noreply@localhost>
Description: $NAME
webOS-Package-Format-Version: 2
webOS-Packager-Version: 1.0.0
CTL
  printf '2.0\n' > "$W/debian-binary"
  (cd "$W/data" && tar --owner=0 --group=0 --numeric-owner -czf ../data.tar.gz .)
  (cd "$W/control" && tar --owner=0 --group=0 --numeric-owner -czf ../control.tar.gz .)
  OUT="dist/${ID}_${VER}_all.ipk"
  (cd "$W" && ar rc out.ipk debian-binary control.tar.gz data.tar.gz)
  mv "$W/out.ipk" "$OUT"
  echo "built $OUT"
}

# the launcher
ID=com.aurora.launcher
W=$(mktemp -d)
mkdir -p "$W/data/usr/palm/applications/$ID" "$W/data/usr/palm/packages/$ID" "$W/control"
cp -r app/. "$W/data/usr/palm/applications/$ID/"
build $ID Aurora
rm -rf "$W"

# the control-center overlay: the same files, an overlay window with a see-through background (like LG's own overlays)
ID=com.aurora.cc
W=$(mktemp -d)
mkdir -p "$W/data/usr/palm/applications/$ID" "$W/data/usr/palm/packages/$ID" "$W/control"
cp -r app/. "$W/data/usr/palm/applications/$ID/"
sed -e 's/<html lang="en">/<html lang="en" class="overlay">/' \
  -e '/script src="media.js"/d' \
  -e '/script src="tv-submenu.js"/d' -e '/script src="watched-player.js"/d' -e '/script src="streaming-motion.js"/d' app/index.html \
  > "$W/data/usr/palm/applications/$ID/overlay.html"
cat > "$W/data/usr/palm/applications/$ID/appinfo.json" <<JSON
{
  "id": "$ID",
  "version": "$VER",
  "vendor": "Aurora",
  "type": "web",
  "main": "overlay.html",
  "title": "Aurora quick settings",
  "icon": "icon.png",
  "largeIcon": "largeIcon.png",
  "resolution": "1920x1080",
  "visible": false,
  "defaultWindowType": "overlay",
  "transparent": true,
  "noSplashOnLaunch": true,
  "spinnerOnLaunch": false,
  "handlesRelaunch": true,
  "keepAlive": true,
  "disableBackHistoryAPI": true
}
JSON
build $ID "Aurora quick settings"
rm -rf "$W"

# Watched webOS app with a private JavaScript service for catalog and playback.
ID=com.aurora.watched
W=$(mktemp -d)
APP="$W/data/usr/palm/applications/$ID"
mkdir -p "$APP" "$W/data/usr/palm/packages/$ID" "$W/control"
cp watched/icon.png watched/largeIcon.png "$APP/"
SERVICE="$W/data/usr/palm/services/$ID.service"
mkdir -p "$SERVICE"
cp watched/index.html watched/standalone.js app/tv-submenu.js app/watched-player.js app/streaming-motion.js app/captions.js app/style.css app/themes.css app/streaming.css "$APP/"
cp watched/service/* tv/watched.js tv/watched-hls.js "$SERVICE/"
cat > "$APP/appinfo.json" <<JSON
{
  "id": "$ID",
  "version": "$VER",
  "vendor": "Aurora",
  "type": "web",
  "main": "index.html",
  "title": "Watched",
  "icon": "icon.png",
  "largeIcon": "largeIcon.png",
  "resolution": "1920x1080",
  "bgColor": "#0c0c0c",
  "disableBackHistoryAPI": true,
  "handlesRelaunch": true,
  "noSplashOnLaunch": true
}
JSON
build $ID "Watched"
rm -rf "$W"
