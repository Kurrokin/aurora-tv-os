#!/bin/sh
# Builds the IPKs from app/ (needs tar + ar; Git Bash/MSYS/Linux):
#   dist/com.aurora.launcher_<version>_all.ipk  the launcher
#   dist/com.aurora.cc_<version>_all.ipk        transparent overlay for Quick Settings, recents and the screensaver
set -e
cd "$(dirname "$0")"
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' app/appinfo.json)
mkdir -p dist
rm -f dist/*.ipk

build() {   # build <id> <name>; the app's appinfo.json must already be in $W/data/usr/palm/applications/<id>/
  ID=$1; NAME=$2
  printf '{"app":"%s","id":"%s","loc_name":"%s","package_format_version":2,"vendor":"Aurora","version":"%s"}\n' "$ID" "$ID" "$NAME" "$VER" \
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
  -e '/script src="app-local.js"/d' -e '/script src="media.js"/d' \
  -e '/script src="privacy-ui.js"/d' -e '/script src="plex.js"/d' app/index.html \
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
  "disableBackHistoryAPI": true
}
JSON
build $ID "Aurora quick settings"
rm -rf "$W"

# The standalone shortcut uses the same LG browser session as the launcher's TV tab.
ID=com.aurora.watched
W=$(mktemp -d)
APP="$W/data/usr/palm/applications/$ID"
mkdir -p "$APP" "$W/data/usr/palm/packages/$ID" "$W/control"
cp app/icon.png app/largeIcon.png "$APP/"
cat > "$APP/index.html" <<'HTML'
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Watched</title>
<style>html { background: #0c0c0c; color: white; }</style>
<button id="open">Open Watched in Web Browser</button>
<p id="status" role="status"></p>
<script>
(function () {
  var button = document.getElementById('open');
  var status = document.getElementById('status');
  var payload = { id: 'com.webos.app.browser', params: { target: 'https://watched.cx/tvui' } };
  var bridge;
  function finished(result) {
    if (result && result.returnValue === true) { window.close(); return; }
    status.textContent = 'Could not open Web Browser. Try again.';
    button.disabled = false;
    button.focus();
  }
  function direct() {
    try {
      bridge = new PalmServiceBridge();
      bridge.onservicecallback = function (response) { finished(JSON.parse(response)); };
      bridge.call('luna://com.webos.applicationManager/launch', JSON.stringify(payload));
    } catch (error) { finished(null); }
  }
  function openBrowser() {
    button.disabled = true;
    status.textContent = 'Opening Watched…';
    fetch('http://127.0.0.1:7777/launch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    }).then(function (response) { return response.json(); }).then(function (result) {
      if (result && result.returnValue) finished(result);
      else direct();
    }, direct);
  }
  button.onclick = openBrowser;
  openBrowser();
})();
</script>
</html>
HTML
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
  "noSplashOnLaunch": true
}
JSON
build $ID "Watched"
rm -rf "$W"
