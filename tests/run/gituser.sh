# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/gituser/.
#
#   gituser/NAME.env         GH_USER (PROJECT_GH_USER of the project, empty for none),
#                            ARGS (a git command run through the git() wrapper of
#                            packages/code/lib/github.sh in that project's checkout), ACTIVE
#                            (GH_TOKEN already exported by omac for that account):
#                            the GH_TOKEN the real git receives
# shellcheck disable=SC1090,SC2016,SC2034

# git() of packages/code/lib/github.sh in a project checkout, the real git replaced by a script
# that prints the GH_TOKEN it runs with, and gh by one that holds a token per account.
run_gituser() {
  (
    GH_USER="" ARGS="fetch" ACTIVE=""
    . "$1"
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
