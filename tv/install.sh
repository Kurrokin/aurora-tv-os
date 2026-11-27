#!/bin/sh
# Runs ON THE TV (as root). Called by deploy.ps1.
set -e
SRC=/tmp/aurora-dl
BASE=/media/developer/aurora
mkdir -p "$BASE" /var/lib/webosbrew/init.d
node --check "$SRC/tv/aurorad.js" || { echo "aurorad.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/media.js" || { echo "media.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/privacy.js" || { echo "privacy.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/services.js" || { echo "services.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/plex.js" || { echo "plex.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/home.js" || { echo "home.js has a syntax error - nothing changed"; exit 1; }
cp "$SRC/tv/aurorad.js" "$SRC/tv/media.js" "$SRC/tv/tvctl.sh" "$SRC/tv/hosts-block.txt" "$SRC/tv/plex.js" "$SRC/tv/home.js" "$BASE/"
# Privacy: ad & telemetry blocker, privacy switches, background services (ported from Glasshouse, MIT)
cp "$SRC/tv/privacy.js" "$SRC/tv/services.js" "$SRC/tv/privacyctl.sh" "$BASE/"
chmod +x "$BASE/privacyctl.sh"
# Static fallback table for the boot script, used only if node fails there
if node "$BASE/privacy.js" block > "$BASE/hosts-block.txt.new" 2>/dev/null && [ -s "$BASE/hosts-block.txt.new" ]; then
  mv "$BASE/hosts-block.txt.new" "$BASE/hosts-block.txt"
else
  rm -f "$BASE/hosts-block.txt.new"
fi
# Your own TMDB key for search and Cinema Mode (optional, never committed)
if [ -f "$SRC/tv/tmdb.key" ]; then tr -d '\r\n' < "$SRC/tv/tmdb.key" > "$BASE/tmdb.key"; chmod 600 "$BASE/tmdb.key"; fi
# Copied only, never run from here: debloating is a separate, manual step
cp "$SRC/tv/debloat.sh" "$SRC/tv/debloat.conf" "$BASE/"
[ -f "$BASE/config.json" ] && cp "$BASE/config.json" "$BASE/config.json.bak"
cp "$SRC/tv/config.json" "$BASE/"
chmod +x "$BASE/tvctl.sh" "$BASE/debloat.sh"
# Your own HDMI shortcut images, if you added any to tv/logos/
mkdir -p "$BASE/logos"
for f in "$SRC"/tv/logos/*.png; do [ -f "$f" ] && cp "$f" "$BASE/logos/"; done
# Remote button bindings for lginputhook (it reloads the file on change)
mkdir -p /home/root/.config/lginputhook
cp "$SRC/tv/keybinds.json" /home/root/.config/lginputhook/keybinds.json
cp "$SRC/tv/init.d/aurora" /var/lib/webosbrew/init.d/aurora
chmod +x /var/lib/webosbrew/init.d/aurora

IPK=$(ls "$SRC"/dist/*.ipk | head -n 1)
echo "Installing $IPK ..."
# Keep listening until the installer says "installed" (about 26 status messages): closing the subscription early abandons the install.
cp "$IPK" /tmp/aurora.ipk
timeout 180 luna-send -i luna://com.webos.appInstallService/dev/install '{"id":"com.aurora.launcher","ipkUrl":"/tmp/aurora.ipk","subscribe":true}' 2>&1 </dev/null \
  | while read -r line; do echo "$line" >> /tmp/aurora-install.log; case "$line" in *'"installed"'*|*failed*|*errorText*) break ;; esac; done
rm -f /tmp/aurora.ipk
if grep -q '"installed"' /tmp/aurora-install.log 2>/dev/null; then echo "App installed."
else echo "App install failed:"; tail -n 5 /tmp/aurora-install.log; fi
rm -f /tmp/aurora-install.log

# (re)start backend
[ -f /tmp/aurora.loop ] && kill "$(cat /tmp/aurora.loop)" 2>/dev/null || true   # stop the supervisor
rm -f /tmp/aurora.loop
pkill -f "aurorad.js" || true                                                     # and any running copy
sleep 1
sh /var/lib/webosbrew/init.d/aurora                                               # start fresh
sleep 4
curl -s -m 5 http://127.0.0.1:7777/config >/dev/null && echo "aurorad is running." || { echo "aurorad not responding, log:"; tail -n 20 /tmp/aurorad.log; }
luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"com.aurora.launcher"}' >/dev/null
rm -rf "$SRC"
echo "Done."
