#!/bin/sh
# Runs ON THE TV (as root). Called by deploy.ps1.
set -e
SRC=/tmp/aurora-dl
BASE=/media/developer/aurora
mkdir -p "$BASE" /var/lib/webosbrew/init.d
INDEPENDENT=0
if [ "${AURORA_BLOCK_STOCK_HOME:-0}" = 1 ] || [ -f "$BASE/home-independent" ]; then INDEPENDENT=1; fi
if [ "$INDEPENDENT" = 1 ] && [ ! -f "$BASE/home-independent" ]; then
  # The old Home id may still have the Aurora page on screen. Detach it only in the background.
  BEFORE=$(luna-send -n 1 -w 3500 luna://com.webos.applicationManager/getForegroundAppInfo '{}' </dev/null |
    node -pe 'JSON.parse(require("fs").readFileSync(0)).appId || ""')
  if [ -z "$BEFORE" ] || [ "$BEFORE" = com.webos.app.home ]; then
    echo "Open an input or another app before switching away from LG's Home identity."
    exit 1
  fi
fi
node --check "$SRC/tv/aurorad.js" || { echo "aurorad.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/media.js" || { echo "media.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/watched.js" || exit 1
node --check "$SRC/tv/privacy.js" || { echo "privacy.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/services.js" || { echo "services.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/plex.js" || { echo "plex.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/home.js" || { echo "home.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/idle.js" || { echo "idle.js has a syntax error - nothing changed"; exit 1; }
node --check "$SRC/tv/wallpapers.js" || { echo "wallpapers.js has a syntax error - nothing changed"; exit 1; }
cp "$SRC/tv/aurorad.js" "$SRC/tv/media.js" "$SRC/tv/tvctl.sh" "$SRC/tv/hosts-block.txt" "$SRC/tv/plex.js" "$SRC/tv/home.js" "$BASE/"
cp "$SRC/tv/idle.js" "$SRC/tv/watched.js" "$SRC/tv/wallpapers.js" "$BASE/"
cp "$SRC/tv/wallpaper.py" "$BASE/"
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
if [ -f "$SRC/tv/watched.token" ]; then
  (umask 077; cat "$SRC/tv/watched.token" > "$BASE/watched.token.new")
  mv "$BASE/watched.token.new" "$BASE/watched.token"
  rm -f "$SRC/tv/watched.token"
fi
# Copied only, never run from here: debloating is a separate, manual step
cp "$SRC/tv/debloat.sh" "$SRC/tv/debloat.conf" "$BASE/"
[ -f "$BASE/config.json" ] && cp "$BASE/config.json" "$BASE/config.json.bak"
cp "$SRC/tv/config.json" "$BASE/"
if [ -n "${AURORA_PLEX_HOST:-}" ] && [ -n "${AURORA_PLEX_GATEWAY:-}" ]; then
  printf '%s %s\n' "$AURORA_PLEX_HOST" "$AURORA_PLEX_GATEWAY" > "$BASE/plex-lan-route.new"
  mv "$BASE/plex-lan-route.new" "$BASE/plex-lan-route"
fi
chmod +x "$BASE/tvctl.sh" "$BASE/debloat.sh"
# Your own HDMI shortcut images, if you added any to tv/logos/
mkdir -p "$BASE/logos"
for f in "$SRC"/tv/logos/*.png; do [ -f "$f" ] && cp "$f" "$BASE/logos/"; done
# Remote button bindings for lginputhook (it reloads the file on change)
if [ "${AURORA_REMOTE_BUTTONS:-0}" = 1 ]; then
  mkdir -p /home/root/.config/lginputhook
  if [ -f /home/root/.config/lginputhook/keybinds.json ] && [ ! -f "$BASE/keybinds-before-aurora.json" ]; then
    cp /home/root/.config/lginputhook/keybinds.json "$BASE/keybinds-before-aurora.json"
  fi
  cp "$SRC/tv/keybinds.json" /home/root/.config/lginputhook/keybinds.json
elif [ "${AURORA_SOUNDBAR_BUTTON:-0}" = 1 ]; then
  mkdir -p /home/root/.config/lginputhook
  node - "$SRC/tv/keybinds.json" "$BASE" <<'NODE'
const fs = require('fs');
const file = '/home/root/.config/lginputhook/keybinds.json';
const backup = process.argv[3] + '/keybinds-before-soundbar.json';
const red = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))['398'];
const bindings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
if (fs.existsSync(file) && !fs.existsSync(backup)) fs.copyFileSync(file, backup);
bindings['398'] = red;
fs.writeFileSync(file + '.tmp', JSON.stringify(bindings, null, 2) + '\n', { mode: 0o600 });
fs.renameSync(file + '.tmp', file);
NODE
fi
if [ "${AURORA_MIC_BUTTON:-0}" = 1 ]; then
  mkdir -p /home/root/.config/lginputhook
  node - "$BASE" <<'NODE'
const fs = require('fs');
const file = '/home/root/.config/lginputhook/keybinds.json';
const backup = process.argv[2] + '/keybinds-before-microphone.json';
const exists = fs.existsSync(file);
const bindings = exists ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
if (exists && !fs.existsSync(backup)) fs.copyFileSync(file, backup);
bindings['428'] = { action: 'ignore' };
fs.writeFileSync(file + '.tmp', JSON.stringify(bindings, null, 2) + '\n', { mode: 0o600 });
fs.renameSync(file + '.tmp', file);
NODE
fi
if [ "${AURORA_INPUT_BUTTON:-0}" = 1 ] && [ "${AURORA_REMOTE_BUTTONS:-0}" != 1 ]; then
  mkdir -p /home/root/.config/lginputhook
  node - "$SRC/tv/keybinds.json" "$BASE" <<'NODE'
const fs = require('fs');
const file = '/home/root/.config/lginputhook/keybinds.json';
const backup = process.argv[3] + '/keybinds-before-input-picker.json';
const input = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))['241'];
const exists = fs.existsSync(file);
const bindings = exists ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
if (exists && !fs.existsSync(backup)) fs.copyFileSync(file, backup);
bindings['241'] = input;
fs.writeFileSync(file + '.tmp', JSON.stringify(bindings, null, 2) + '\n', { mode: 0o600 });
fs.renameSync(file + '.tmp', file);
NODE
fi
cp "$SRC/tv/init.d/aurora" /var/lib/webosbrew/init.d/aurora
chmod +x /var/lib/webosbrew/init.d/aurora

# Install the launcher, overlay and Watched entry point.
# A consolidated installation keeps Aurora directly under the Home identity.
if [ -f "$BASE/home-standalone" ] && [ "$INDEPENDENT" = 0 ]; then
  cp -r "$SRC/app/." "$BASE/home-app/"
  node - "$BASE" <<'NODE'
const fs = require('fs'), base = process.argv[2];
const home = require(base + '/home');
const instance = home();
fs.writeFileSync(base + '/home-app/appinfo.json', JSON.stringify(instance.manifest(), null, 2) + '\n');
NODE
fi
for IPK in "$SRC"/dist/*.ipk; do
  APPID=$(basename "$IPK" | sed 's/_.*//')
  if [ -f "$BASE/home-standalone" ] && [ "$INDEPENDENT" = 0 ] && [ "$APPID" = com.aurora.launcher ]; then continue; fi
  echo "Installing $APPID ..."
  # Keep the subscription alive through "installed", then close it explicitly.
  cp "$IPK" /tmp/aurora.ipk
  rm -f /tmp/aurora-install.log
  luna-send -i luna://com.webos.appInstallService/dev/install "{\"id\":\"$APPID\",\"ipkUrl\":\"/tmp/aurora.ipk\",\"subscribe\":true}" > /tmp/aurora-install.log 2>&1 </dev/null &
  INSTALL_PID=$!
  WAITED=0
  while kill -0 "$INSTALL_PID" 2>/dev/null && [ "$WAITED" -lt 180 ]; do
    grep -Eq '"installed"|failed|errorText' /tmp/aurora-install.log 2>/dev/null && break
    sleep 1
    WAITED=$((WAITED + 1))
  done
  kill "$INSTALL_PID" 2>/dev/null || true
  wait "$INSTALL_PID" 2>/dev/null || true
  rm -f /tmp/aurora.ipk
  if grep -q '"installed"' /tmp/aurora-install.log 2>/dev/null; then echo "$APPID installed."
  else echo "$APPID install failed:"; tail -n 5 /tmp/aurora-install.log; exit 1; fi
  rm -f /tmp/aurora-install.log
  # Leave an active Watched session running during an update.
  if [ "$APPID" != com.aurora.watched ]; then
    luna-send -n 1 -w 3000 luna://com.palm.webappmanager/killApp "{\"appId\":\"$APPID\"}" >/dev/null 2>&1 </dev/null
  fi
done

# Give the installed launcher (and its staged Home copy) access to privileged local actions.
node - "$BASE" "$INDEPENDENT" <<'NODE'
const fs = require('fs');
const path = require('path');
const keyFile = path.join(process.argv[2], 'app-local-key');
let key;
try { key = fs.readFileSync(keyFile, 'utf8').trim(); } catch (_) {}
if (!/^[a-f0-9]{64}$/.test(key || '')) {
  key = require('crypto').randomBytes(32).toString('hex');
  fs.writeFileSync(keyFile, key, { mode: 0o600 });
}
fs.chmodSync(keyFile, 0o600);
const app = process.argv[3] === '0' && fs.existsSync(path.join(process.argv[2], 'home-standalone')) ?
  path.join(process.argv[2], 'home-app', 'app-local.js') : '/media/developer/apps/usr/palm/applications/com.aurora.launcher/app-local.js';
fs.writeFileSync(app, 'window.auroraLocalKey = ' + JSON.stringify(key) + ';\n');
NODE

# (re)start backend
[ -f /tmp/aurora.loop ] && kill "$(cat /tmp/aurora.loop)" 2>/dev/null || true   # stop the supervisor
rm -f /tmp/aurora.loop
pkill -f "aurorad.js" || true                                                     # and any running copy
sleep 1
if [ "$INDEPENDENT" = 1 ]; then
  if node "$BASE/home.js" block-stock; then
    touch "$BASE/home-independent"
  else
    echo "LG Home could not be blocked. The previous launcher mode remains configured."
    sh /var/lib/webosbrew/init.d/aurora --deploy
    exit 1
  fi
fi
sh /var/lib/webosbrew/init.d/aurora --deploy
i=0
while [ "$i" -lt 25 ] && ! curl -fsS -m 2 http://127.0.0.1:7777/config >/dev/null 2>&1; do
  sleep 1
  i=$((i+1))
done
curl -s -m 5 http://127.0.0.1:7777/config >/dev/null && echo "aurorad is running." || { echo "aurorad not responding, log:"; tail -n 20 /tmp/aurorad.log; }

# Aurora's copy in LG Home's place is refreshed by aurorad a few seconds after it starts (tv/home.js). Wait for that, then
# close the running Aurora pages so the next Home press loads the new version. Nothing jumps in front of the user: if an
# input or another app is on screen, the pages are closed in the background and the screen does not change.
i=0
EXPECTED='"taken":true'
[ "$INDEPENDENT" = 1 ] && EXPECTED='"stockBlocked":true'
while [ $i -lt 25 ]; do curl -s -m 2 http://127.0.0.1:7777/home | grep -q "$EXPECTED" && break; sleep 1; i=$((i+1)); done
FG=$(luna-send -n 1 -w 3000 luna://com.webos.applicationManager/getForegroundAppInfo '{}' 2>/dev/null </dev/null | sed -n 's/.*"appId":"\([^"]*\)".*/\1/p')
luna-send -n 1 -w 3000 luna://com.palm.webappmanager/killApp '{"appId":"com.aurora.launcher"}' >/dev/null 2>&1 </dev/null
if curl -s -m 2 http://127.0.0.1:7777/home | grep -q '"taken":true'; then
  luna-send -n 1 -w 3000 luna://com.palm.webappmanager/killApp '{"appId":"com.webos.app.home"}' >/dev/null 2>&1 </dev/null
fi
case "$FG" in
  ""|com.aurora.launcher|com.webos.app.home)
    sleep 1
    curl -s -m 5 http://127.0.0.1:7777/cmd/launcher >/dev/null
    echo "Aurora reopened with the new version." ;;
  *)
    case "$FG" in
      com.webos.app.hdmi[1-4]) curl -s -m 5 http://127.0.0.1:7777/cmd/prepare-home >/dev/null || true ;;
    esac
    echo "$FG is on screen: left alone. The new Aurora opens with the next Home press." ;;
esac
rm -rf "$SRC"
echo "Done."
