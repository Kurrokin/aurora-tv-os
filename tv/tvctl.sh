#!/bin/sh
# tvctl.sh <command>  - called by lginputhook "Execute" keybinds
# commands: bright-up bright-down bright-zero screen-off eco screensaver launcher control-center
CMD="$1"
URL="http://127.0.0.1:7777/cmd/$CMD"
if command -v curl >/dev/null 2>&1; then
  curl -s -m 5 "$URL" >/dev/null && exit 0
elif command -v wget >/dev/null 2>&1; then
  wget -q -O /dev/null -T 5 "$URL" && exit 0
fi
# Fallback if aurorad is not running
L="luna-send -n 1"
case "$CMD" in
  screen-off)  $L luna://com.webos.service.tvpower/power/turnOffScreen '{}' ;;
  eco)         $L luna://com.webos.settingsservice/setSystemSettings '{"category":"picture","settings":{"pictureMode":"eco"}}' ;;
  bright-zero) $L luna://com.webos.settingsservice/setSystemSettings '{"category":"picture","settings":{"backlight":0}}' ;;
  screensaver) $L luna://com.webos.applicationManager/launch '{"id":"com.webos.app.screensaver"}' ;;
  launcher)    $L luna://com.webos.applicationManager/launch '{"id":"com.aurora.launcher"}' ;;
  recents)     $L luna://com.webos.applicationManager/launch '{"id":"com.aurora.launcher","params":{"recents":true}}' ;;
  *) echo "aurorad not running and no fallback for '$CMD'" >&2; exit 1 ;;
esac
