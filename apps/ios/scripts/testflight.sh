#!/usr/bin/env bash
# omac iOS — builds, signs and sends the app to TestFlight, on a Mac with Xcode.
#
#   scripts/testflight.sh [--no-upload]
#   scripts/testflight.sh --export-options [--no-upload]   print the ExportOptions.plist it would use, and stop
#
# Authenticated by an App Store Connect API key that never lives in the repo. The environment gives it:
#   OMAC_IOS_TEAM_ID     the Apple Developer team (10 characters)
#   ASC_KEY_ID           the API key's id
#   ASC_ISSUER_ID        the issuer id of the account's keys
#   ASC_KEY_PATH         the .p8 file, kept outside the repo (e.g. ~/.appstoreconnect/private_keys/AuthKey_ID.p8)
#   or ASC_KEY_P8        the .p8 content itself (a CI secret); written to a 0600 temporary file, removed on exit
# Signing is automatic (Xcode makes the certificate and the profile; the key needs the Admin role), unless
#   OMAC_IOS_PROFILE     an App Store provisioning profile: its UUID, or the path of its .mobileprovision (installed),
#                        signed with an Apple Distribution identity already in the keychain: manual signing, which an
#                        App Manager key is enough for
#   OMAC_IOS_PROFILE_NOTIFICATIONS   the same for the notifications' extension (com.omasuite.omac.notifications),
#                        needed with OMAC_IOS_PROFILE
#   OMAC_IOS_PROFILE_WIDGETS   the same for the live activities' extension (com.omasuite.omac.widgets), needed with
#                        OMAC_IOS_PROFILE
#   OMAC_IOS_PROFILE_SHARE   the same for the Share menu's extension (com.omasuite.omac.share), needed with
#                        OMAC_IOS_PROFILE
#   OMAC_IOS_IDENTITY    the signing identity for manual signing (default: Apple Distribution)
# On a Mac without a desktop session (SSH, CI) the login keychain stays locked; give a keychain of its own:
#   OMAC_IOS_KEYCHAIN    path of a dedicated keychain, unlocked and searched first for this build
#   OMAC_IOS_KEYCHAIN_PASSWORD   its password
# OMAC_IOS_BUILD_NUMBER overrides the build number (default: the UTC time, always higher than the last one).
# --no-upload stops at the signed .ipa in build/export, for a check without sending anything.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bundle_id="com.omasuite.omac"
extension_id="com.omasuite.omac.notifications"
widgets_id="com.omasuite.omac.widgets"
share_id="com.omasuite.omac.share"
upload=1
print_options=0
for arg in "$@"; do
  case "$arg" in
    --no-upload) upload=0 ;;
    --export-options) print_options=1 ;;
    -h|--help) sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "testflight: unknown option: $arg" >&2; exit 2 ;;
  esac
done

fail() { echo "testflight: $*" >&2; exit 1; }

# The UUID of OMAC_IOS_PROFILE: given as is, or read from the .mobileprovision it names.
profile_uuid() {
  case "$1" in
    *.mobileprovision) security cms -D -i "$1" | plutil -extract UUID raw -o - - ;;
    *) printf '%s\n' "$1" ;;
  esac
}

# The ExportOptions.plist: automatic signing, or manual with the profiles' UUIDs (the app's $2, the notifications'
# extension's $3, the widgets' $4, the share extension's $5) and the identity.
export_options() {
  local destination="$1" uuid="${2:-}" extension_uuid="${3:-}" widgets_uuid="${4:-}" share_uuid="${5:-}" signing extension=
  if [ -n "$uuid" ]; then
    [ -z "$extension_uuid" ] || extension="<key>$extension_id</key><string>$extension_uuid</string>"
    [ -z "$widgets_uuid" ] || extension="$extension<key>$widgets_id</key><string>$widgets_uuid</string>"
    [ -z "$share_uuid" ] || extension="$extension<key>$share_id</key><string>$share_uuid</string>"
    signing="  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>${OMAC_IOS_IDENTITY:-Apple Distribution}</string>
  <key>provisioningProfiles</key><dict><key>$bundle_id</key><string>$uuid</string>$extension</dict>"
  else
    signing="  <key>signingStyle</key><string>automatic</string>"
  fi
  cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$destination</string>
  <key>teamID</key><string>${OMAC_IOS_TEAM_ID:-}</string>
$signing
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST
}

destination=export
[ "$upload" = 1 ] && destination=upload
if [ "$print_options" = 1 ]; then
  uuid="" extension_uuid="" widgets_uuid="" share_uuid=""
  [ -n "${OMAC_IOS_PROFILE:-}" ] && uuid="$(profile_uuid "$OMAC_IOS_PROFILE")"
  [ -n "${OMAC_IOS_PROFILE_NOTIFICATIONS:-}" ] && extension_uuid="$(profile_uuid "$OMAC_IOS_PROFILE_NOTIFICATIONS")"
  [ -n "${OMAC_IOS_PROFILE_WIDGETS:-}" ] && widgets_uuid="$(profile_uuid "$OMAC_IOS_PROFILE_WIDGETS")"
  [ -n "${OMAC_IOS_PROFILE_SHARE:-}" ] && share_uuid="$(profile_uuid "$OMAC_IOS_PROFILE_SHARE")"
  export_options "$destination" "$uuid" "$extension_uuid" "$widgets_uuid" "$share_uuid"
  exit 0
fi

[ "$(uname -s)" = Darwin ] && command -v xcodebuild >/dev/null 2>&1 \
  || fail "needs macOS and Xcode (xcodebuild); this machine is $(uname -s). Run it on a Mac."

for name in OMAC_IOS_TEAM_ID ASC_KEY_ID ASC_ISSUER_ID; do
  [ -n "${!name:-}" ] || fail "$name is not set (see the README, « The API key »)."
done

key_file="${ASC_KEY_PATH:-}"
temp_dir="$(mktemp -d)"
trap 'rm -rf "$temp_dir"' EXIT
if [ -z "$key_file" ]; then
  [ -n "${ASC_KEY_P8:-}" ] || fail "give the API key by ASC_KEY_PATH (a .p8 file) or ASC_KEY_P8 (its content)."
  key_file="$temp_dir/AuthKey_$ASC_KEY_ID.p8"
  (umask 077 && printf '%s\n' "$ASC_KEY_P8" > "$key_file")
fi
[ -r "$key_file" ] || fail "cannot read the API key file: $key_file"
case "$key_file" in
  "$here"/*) git -C "$here" check-ignore -q "$key_file" 2>/dev/null || fail "the API key is inside the repo and not ignored: move it out." ;;
esac

# A locked keychain makes Xcode create a certificate at Apple whose private key it cannot store: the next run then
# asks to revoke it. Unlock the dedicated keychain, or stop before Xcode tries.
if [ -n "${OMAC_IOS_KEYCHAIN:-}" ]; then
  [ -n "${OMAC_IOS_KEYCHAIN_PASSWORD:-}" ] || fail "OMAC_IOS_KEYCHAIN is set without OMAC_IOS_KEYCHAIN_PASSWORD."
  security unlock-keychain -p "$OMAC_IOS_KEYCHAIN_PASSWORD" "$OMAC_IOS_KEYCHAIN" \
    || fail "cannot unlock the keychain $OMAC_IOS_KEYCHAIN."
  security set-keychain-settings "$OMAC_IOS_KEYCHAIN"
  # shellcheck disable=SC2046 # one keychain path per line, none with spaces in a user's Library
  security list-keychains -d user -s "$OMAC_IOS_KEYCHAIN" $(security list-keychains -d user | tr -d '"' | grep -v -F "$OMAC_IOS_KEYCHAIN")
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$OMAC_IOS_KEYCHAIN_PASSWORD" \
    "$OMAC_IOS_KEYCHAIN" >/dev/null 2>&1 || true
elif ! security show-keychain-info "$(security default-keychain -d user | tr -d '" ')" >/dev/null 2>&1; then
  fail "the default keychain is locked (no desktop session?): unlock it, or give OMAC_IOS_KEYCHAIN and OMAC_IOS_KEYCHAIN_PASSWORD (see the README)."
fi

# The archive is always signed automatically (an Apple Development certificate and profile, which an App Manager key
# may create): a profile given on the command line would reach Capacitor's Swift packages too, which refuse it.
# Manual signing applies to the export, where the App Store profile and the distribution identity are chosen.
# A profile given as a file is installed where Xcode looks; its UUID, printed.
installed_profile() {
  local given="$1" id
  [ -f "$given" ] || { printf '%s\n' "$given"; return; }
  id="$(profile_uuid "$given")"
  mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
  cp "$given" "$HOME/Library/MobileDevice/Provisioning Profiles/$id.mobileprovision"
  printf '%s\n' "$id"
}
uuid="" extension_uuid="" widgets_uuid="" share_uuid=""
if [ -n "${OMAC_IOS_PROFILE:-}" ]; then
  [ -n "${OMAC_IOS_PROFILE_NOTIFICATIONS:-}" ] \
    || fail "manual signing needs OMAC_IOS_PROFILE_NOTIFICATIONS too: an App Store profile for $extension_id."
  [ -n "${OMAC_IOS_PROFILE_WIDGETS:-}" ] \
    || fail "manual signing needs OMAC_IOS_PROFILE_WIDGETS too: an App Store profile for $widgets_id."
  [ -n "${OMAC_IOS_PROFILE_SHARE:-}" ] \
    || fail "manual signing needs OMAC_IOS_PROFILE_SHARE too: an App Store profile for $share_id."
  uuid="$(installed_profile "$OMAC_IOS_PROFILE")"
  extension_uuid="$(installed_profile "$OMAC_IOS_PROFILE_NOTIFICATIONS")"
  widgets_uuid="$(installed_profile "$OMAC_IOS_PROFILE_WIDGETS")"
  share_uuid="$(installed_profile "$OMAC_IOS_PROFILE_SHARE")"
  security find-identity -v -p codesigning | grep -q -F "${OMAC_IOS_IDENTITY:-Apple Distribution}" \
    || fail "no « ${OMAC_IOS_IDENTITY:-Apple Distribution} » identity in the keychain for manual signing."
fi

build_number="${OMAC_IOS_BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}"
archive="$here/build/omac.xcarchive"
export_dir="$here/build/export"
auth=(-allowProvisioningUpdates
  -authenticationKeyPath "$key_file"
  -authenticationKeyID "$ASC_KEY_ID"
  -authenticationKeyIssuerID "$ASC_ISSUER_ID")

cd "$here"
echo "testflight: web shell and native project (npm ci, cap sync ios)"
npm ci --no-audit --no-fund
npx cap sync ios

echo "testflight: archive, build $build_number"
rm -rf "$archive" "$export_dir"
xcodebuild archive \
  -project ios/App/App.xcodeproj \
  -scheme App \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$archive" \
  DEVELOPMENT_TEAM="$OMAC_IOS_TEAM_ID" \
  CODE_SIGN_STYLE=Automatic \
  CURRENT_PROJECT_VERSION="$build_number" \
  "${auth[@]}"

export_options "$destination" "$uuid" "$extension_uuid" "$widgets_uuid" "$share_uuid" > "$temp_dir/ExportOptions.plist"

how="automatic signing"
[ -n "$uuid" ] && how="manual signing, profile $uuid"
echo "testflight: export ($destination, $how)"
xcodebuild -exportArchive \
  -archivePath "$archive" \
  -exportPath "$export_dir" \
  -exportOptionsPlist "$temp_dir/ExportOptions.plist" \
  "${auth[@]}"

if [ "$upload" = 1 ]; then
  echo "testflight: build $build_number sent; it shows in TestFlight once App Store Connect has processed it (10-30 min)."
else
  echo "testflight: signed .ipa in $export_dir, nothing sent."
fi
