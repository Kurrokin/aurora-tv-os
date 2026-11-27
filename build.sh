#!/bin/sh
# Builds dist/com.aurora.launcher_<version>_all.ipk from app/ (needs tar + ar; Git Bash/MSYS/Linux)
set -e
cd "$(dirname "$0")"
ID=com.aurora.launcher
VER=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' app/appinfo.json)
W=$(mktemp -d)
mkdir -p "$W/data/usr/palm/applications/$ID" "$W/data/usr/palm/packages/$ID" "$W/control" dist
cp -r app/. "$W/data/usr/palm/applications/$ID/"
printf '{"app":"%s","id":"%s","loc_name":"Aurora","package_format_version":2,"vendor":"Aurora","version":"%s"}\n' "$ID" "$ID" "$VER" \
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
Description: Aurora launcher
webOS-Package-Format-Version: 2
webOS-Packager-Version: 1.0.0
CTL
printf '2.0\n' > "$W/debian-binary"
(cd "$W/data" && tar --owner=0 --group=0 --numeric-owner -czf ../data.tar.gz .)
(cd "$W/control" && tar --owner=0 --group=0 --numeric-owner -czf ../control.tar.gz .)
OUT="dist/${ID}_${VER}_all.ipk"
rm -f dist/*.ipk   # install.sh takes the first .ipk it finds, so keep only this one
(cd "$W" && ar rc out.ipk debian-binary control.tar.gz data.tar.gz)
mv "$W/out.ipk" "$OUT"
rm -rf "$W"
echo "built $OUT"
