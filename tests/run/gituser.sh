# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/gituser/.
#
#   gituser/NAME.env         GH_USER (PROJECT_GH_USER of the project, empty for none),
#                            ARGS (a git command run through the git() wrapper of
#                            packages/code/lib/github.sh in that project's checkout), ACTIVE
#                            (GH_TOKEN already exported by omac for that account):
#                            the GH_TOKEN the real git receives
#   gituser/NAME.env         IDENTITY=1: `omac github identity` on a machine whose git has NAME and EMAIL (empty: not set),
#                            gh's active account being ACCOUNT (its id, login and name; empty: none); then `identity-set`
#                            with SET_NAME and SET_EMAIL when given, and what git's global configuration holds
# shellcheck disable=SC1090,SC2016,SC2034

# git() of packages/code/lib/github.sh in a project checkout, the real git replaced by a script
# that prints the GH_TOKEN it runs with, and gh by one that holds a token per account.
gituser_identity() {
  HOME=$(mktemp -d); export HOME GIT_CONFIG_NOSYSTEM=1; unset GIT_CONFIG_GLOBAL XDG_CONFIG_HOME
  [ -z "$NAME" ] || command git config --global user.name "$NAME"
  [ -z "$EMAIL" ] || command git config --global user.email "$EMAIL"
  mkdir "$HOME/bin"
  # gh api user --jq FILTER, on the account's own JSON.
  printf '%s' "$ACCOUNT" > "$HOME/account"
  printf '#!/bin/sh\n[ -s "$HOME/account" ] && jq -r "$4" "$HOME/account"\n' > "$HOME/bin/gh"; chmod +x "$HOME/bin/gh"
  PATH="$HOME/bin:$PATH"
  cmd_github identity
  if [ -n "$SET_NAME$SET_EMAIL" ]; then cmd_github identity-set "$SET_NAME" "$SET_EMAIL" 2>&1; echo "set: status $?"; fi
  echo "git: $(command git config --global user.name || echo no name) <$(command git config --global user.email || echo no address)>"
  rm -rf "$HOME"
}

run_gituser() {
  (
    GH_USER="" ARGS="fetch" ACTIVE="" IDENTITY="" NAME="" EMAIL="" ACCOUNT="" SET_NAME="" SET_EMAIL=""
    . "$1"
    [ -z "$IDENTITY" ] || { gituser_identity; exit 0; }
    local home bin root
    home=$(project_realpath "$(mktemp -d)"); bin="$home/bin"; root="$home/repo"
    mkdir -p "$bin" "$home/config"
    git init -q -b main "$root"
    XDG_STATE_HOME="$home/state" fixture_project test "$root" "PROJECT_GH_USER=$GH_USER"
    printf '#!/bin/sh\n[ "$1 $2" = "auth token" ] && { echo "token-of-$6"; exit 0; }\nexit 1\n' > "$bin/gh"
    printf '#!/bin/sh\ncase "$*" in *rev-parse*) exec %s "$@" ;; esac\necho "git $* GH_TOKEN=${GH_TOKEN:-unset}"\n' "$(type -P git)" > "$bin/git"
    chmod +x "$bin/gh" "$bin/git"
    OMAC_HOME="$home/config" PATH="$bin:$PATH" HOME="$home" XDG_STATE_HOME="$home/state"
    export XDG_STATE_HOME
    unset GH_TOKEN OMAC_GH_USER PROJECT_SETTINGS_TEXT
    [ -z "$ACTIVE" ] || export GH_TOKEN="token-of-$ACTIVE" OMAC_GH_USER="$ACTIVE"
    git -C "$root" $ARGS | sed "s|$home|~|g"
    ( cd "$root" && git rev-parse >/dev/null && git $ARGS ) | sed "s|$home|~|g"
    rm -rf "$home"
  )
}
