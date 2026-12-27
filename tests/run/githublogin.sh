# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/githublogin/ (#1723).
#
#   githublogin/NAME.env   STATUS (the fake gh's exit), OUTPUT (what it prints after the code and the link, `\n` for a
#                          new line): `omac github login` with a fake gh first on the PATH and the hidden tmux session
#                          run as a background process of a private HOME. What the cockpit reads at each step: while gh
#                          waits (its code and link), after a second click, and once gh ended; then how many gh ran.
#                          ACCOUNTS (gh's accounts before, the active one first), NEW (the account the sign-in adds and
#                          makes active, as gh does): the active account after, and the `gh auth switch` omac ran.
#                          HELPER=1: git has an access of its own to github.com, left as it is.
#                          CLICKS: how many more `omac github login` while gh waits (1 by default).
#                          The fake gh stops on FIFOs, never on a sleep, and nothing reaches the network.
# shellcheck disable=SC1090,SC2016,SC2034

githublogin_step() {
  local label="$1"
  shift
  printf '%s: ' "$label"
  { "$@" 2>&1 || echo "(status $?)"; } | tr '\n\t' '|/' | sed 's#|$##'
  echo
}

run_githublogin() {
  (
    STATUS=0 OUTPUT="" CANCEL="" ACCOUNTS="" NEW="" CLICKS=1 HELPER=""
    . "$1"
    local home
    home=$(mktemp -d)
    HOME="$home/home"; XDG_STATE_HOME="$home/state"; TMPDIR="$home"
    mkdir -p "$HOME" "$home/bin"
    export HOME XDG_STATE_HOME GITHUBLOGIN_DIR="$home" GITHUBLOGIN_STATUS="$STATUS" GITHUBLOGIN_OUTPUT="$OUTPUT" GITHUBLOGIN_NEW="$NEW"
    printf '%s\n' $ACCOUNTS > "$home/accounts"
    printf '%s' "${ACCOUNTS%% *}" > "$home/active"
    mkfifo "$home/printed" "$home/release" "$home/ended"
    cat > "$home/bin/gh" <<'GH'
#!/bin/sh
d=$GITHUBLOGIN_DIR
case "$1 $2" in
  "auth status")
    grep -q . "$d/accounts" || { echo "You are not logged into any GitHub hosts." >&2; exit 1; }
    while read -r account; do
      [ -n "$account" ] || continue
      if [ "$account" = "$(cat "$d/active")" ]; then active=true; else active=false; fi
      printf 'github.com\n  ✓ Logged in to github.com account %s (keyring)\n  - Active account: %s\n' "$account" "$active"
    done < "$d/accounts"
    exit 0 ;;
  "auth setup-git") echo "$*" >> "$d/setups"; exit 0 ;;
  "auth switch") echo "$*" >> "$d/switches"; printf '%s' "$6" > "$d/active"; exit 0 ;;
esac
echo "$*" >> "$d/gh.calls"
printf '! First copy your one-time code: DAE9-3723\nOpen this URL to continue in your web browser: https://github.com/login/device\n'
read -r _ < "$GITHUBLOGIN_DIR/printed"
read -r _ < "$GITHUBLOGIN_DIR/release"
[ -z "$GITHUBLOGIN_OUTPUT" ] || printf "$GITHUBLOGIN_OUTPUT\n"
if [ "$GITHUBLOGIN_STATUS" = 0 ] && [ -n "$GITHUBLOGIN_NEW" ]; then
  grep -qx "$GITHUBLOGIN_NEW" "$d/accounts" || echo "$GITHUBLOGIN_NEW" >> "$d/accounts"
  printf '%s' "$GITHUBLOGIN_NEW" > "$d/active"
fi
exit "$GITHUBLOGIN_STATUS"
GH
    chmod +x "$home/bin/gh"
    PATH="$home/bin:$PATH"
    export GIT_CONFIG_NOSYSTEM=1; unset GIT_CONFIG_GLOBAL XDG_CONFIG_HOME
    [ -z "$HELPER" ] || command git config --global credential.helper store
    # The hidden session: its command in the background, alive while it runs; killed, its gh is stopped too.
    tmx() {
      case "$1" in
        new-session) echo new-session >> "$home/sessions"
          ( bash -c "${*: -1}"; : > "$home/ended" ) >/dev/null 2>&1 &
          echo $! > "$home/session-pid" ;;
        has-session) [ -f "$home/session-pid" ] && ! [ -f "$home/session-ended" ] ;;
        kill-session) [ -f "$home/session-pid" ] || return 1
          pkill -f -- "$XDG_STATE_HOME/omac/github-login.log" 2>/dev/null; pkill -f -- "$home/bin/gh" 2>/dev/null
          : > "$home/session-ended" ;;
      esac
    }
    githublogin_step "start" cmd_github login
    [ -s "$home/sessions" ] || { echo "gh was not started in the background"; rm -rf "$home"; return 0; }
    : > "$home/printed"
    githublogin_step "waiting" cmd_github login-show
    local click
    for click in $(seq "$CLICKS"); do githublogin_step "click again" cmd_github login; done
    echo "tmux sessions while gh waits: $(grep -c . "$home/sessions")"
    if [ -n "$CANCEL" ]; then
      githublogin_step "cancel" cmd_github login-cancel
      read -r _ < "$home/ended"
      githublogin_step "after cancel" cmd_github login-show
    else
      : > "$home/release"
      read -r _ < "$home/ended"
      : > "$home/session-ended"
      githublogin_step "ended" cmd_github login-show
    fi
    echo "gh runs: $(grep -c . "$home/gh.calls")/$(grep -c . "$home/sessions"), args: $(head -1 "$home/gh.calls")"
    echo "active after: $(cat "$home/active" | grep . || echo none), switches: $(cat "$home/switches" 2>/dev/null | tr '\n' ';')"
    echo "git's access to GitHub: $(cat "$home/setups" 2>/dev/null || echo untouched)"
    echo "logs left: $(find "$XDG_STATE_HOME" -name 'github-login.*' | wc -l | tr -d ' ')"
    rm -rf "$home"
  )
}
