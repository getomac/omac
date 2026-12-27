# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/credentials/.
#
#   credentials/NAME.env     KEYCHAIN (what security prints) and .credentials.json, then
#                            claude_credentials: the sign-in omac reads limits with
# shellcheck disable=SC1090,SC2016,SC2034

run_credentials() {
  (
    local home
    home=$(mktemp -d)
    claude_default_dir() { printf '%s' "$home/.claude"; }
    mkdir -p "$home/.claude"
    on_linux() { return 1; }
    security() { [ -n "${KEYCHAIN:-}" ] && printf '%s\n' "$KEYCHAIN"; }
    signin() { printf '{"claudeAiOauth":{"accessToken":"%s","expiresAt":%s}}' "$1" "$2"; }
    . "$1"
    rm -rf "$home"
  )
}
