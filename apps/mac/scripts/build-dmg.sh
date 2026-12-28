#!/usr/bin/env bash
# omac for Mac — builds omac.app and its .dmg, on a Mac with the Command Line Tools (or Xcode).
#
#   apps/mac/scripts/build-dmg.sh [--from URL] [--branch NAME] [--out DIR]
#
# The app carries omac's code as a git bundle of NAME (main by default) of the public repository, or of URL, and is built
# from that same code: the person who installs it needs no GitHub account. The bundle holds the whole history of what it
# is made from: never a private repository's for an app you give away (#2106), so this checkout and its origin are not
# read. A newer .dmg brings the newer code (omac update pulls it once the app is in Applications).
#
# Signing, never from the repo, by the environment:
#   OMAC_MAC_IDENTITY         a "Developer ID Application: …" identity of the keychain: the app and the .dmg are signed
#                             with the hardened runtime
#   OMAC_MAC_NOTARY_PROFILE   with it, a notarytool profile of the keychain (xcrun notarytool store-credentials NAME):
#                             the .dmg is notarized and stapled
# Without OMAC_MAC_IDENTITY the app is signed ad hoc: macOS asks for a right click › Open the first time (README).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
from="https://github.com/getomac/omac.git"
branch=main
out="$here/build"
while [ $# -gt 0 ]; do
  case "$1" in
    --from) from="${2:?--from needs a repository}"; shift 2 ;;
    --branch) branch="${2:?--branch needs a branch name}"; shift 2 ;;
    --out) out="${2:?--out needs a folder}"; shift 2 ;;
    -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "build-dmg: unknown option: $1" >&2; exit 2 ;;
  esac
done

fail() { echo "build-dmg: $*" >&2; exit 1; }

[ "$(uname -s)" = Darwin ] || fail "needs macOS (swift, hdiutil, iconutil); this machine is $(uname -s). Run it on a Mac."
for tool in swift hdiutil iconutil sips codesign git; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is missing: xcode-select --install installs the Command Line Tools."
done
[ -z "${OMAC_MAC_NOTARY_PROFILE:-}" ] || [ -n "${OMAC_MAC_IDENTITY:-}" ] || fail "OMAC_MAC_NOTARY_PROFILE needs OMAC_MAC_IDENTITY: only a signed app is notarized."

[ ! -e "$from" ] || from="$(cd "$(dirname "$from")" && pwd)/$(basename "$from")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "build-dmg: omac's code, $branch of $from"
repo="$work/omac"
git init -q -b main "$repo"
git -C "$repo" fetch -q "$from" "refs/heads/$branch" || fail "could not read $branch of $from"
git -C "$repo" reset -q --hard FETCH_HEAD
git -C "$repo" bundle create -q "$work/omac.bundle" main
commit="$(git -C "$repo" rev-parse --short main)"
here="$repo/apps/mac"
# The version published at that commit; the day of the build when it is not one.
version="$(git ls-remote --tags "$from" | awk -v head="$(git -C "$repo" rev-parse main)" '$1 == head { sub("refs/tags/v", "", $2); print $2; exit }')"
[[ "$version" =~ ^[0-9.]+$ ]] || version="$(date -u +%Y.%m.%d)"
build="$(date -u +%Y%m%d%H%M)"

echo "build-dmg: the app (swift build)"
swift build -c release --package-path "$here"
binary="$(swift build -c release --package-path "$here" --show-bin-path)/OmacMac"

app="$out/omac.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$binary" "$app/Contents/MacOS/omac"
sed -e "s/__VERSION__/$version/" -e "s/__BUILD__/$build/" "$here/Info.plist" > "$app/Contents/Info.plist"
cp "$here"/Resources/* "$app/Contents/Resources/"
sed 's/^export //' "$repo/apps/ios/www/core-address.js" > "$app/Contents/Resources/core-address.js"
cp "$work/omac.bundle" "$app/Contents/Resources/omac.bundle"
chmod +x "$app/Contents/Resources/first-run.sh" "$app/Contents/Resources/askpass.sh"

iconset="$work/AppIcon.iconset"
mkdir -p "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$here/assets/AppIcon.png" --out "$iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size * 2)) $((size * 2)) "$here/assets/AppIcon.png" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$app/Contents/Resources/AppIcon.icns"

if [ -n "${OMAC_MAC_IDENTITY:-}" ]; then
  echo "build-dmg: signing with $OMAC_MAC_IDENTITY"
  codesign --force --options runtime --timestamp --sign "$OMAC_MAC_IDENTITY" "$app"
else
  echo "build-dmg: no OMAC_MAC_IDENTITY, signed ad hoc (right click › Open the first time)"
  codesign --force --sign - "$app"
fi

dmg="$out/omac-$version-$commit.dmg"
mkdir -p "$work/dmg"
cp -R "$app" "$work/dmg/"
ln -s /Applications "$work/dmg/Applications"
rm -f "$dmg"
hdiutil create -quiet -volname omac -srcfolder "$work/dmg" -ov -format UDZO "$dmg"

if [ -n "${OMAC_MAC_IDENTITY:-}" ]; then
  codesign --force --timestamp --sign "$OMAC_MAC_IDENTITY" "$dmg"
  if [ -n "${OMAC_MAC_NOTARY_PROFILE:-}" ]; then
    echo "build-dmg: notarizing (a few minutes)"
    xcrun notarytool submit "$dmg" --keychain-profile "$OMAC_MAC_NOTARY_PROFILE" --wait
    xcrun stapler staple "$dmg"
  fi
fi

echo "build-dmg: $dmg"
