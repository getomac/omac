# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/envproof/.
# shellcheck disable=SC1090,SC2016,SC2034

# A real start of a project's environment (prim_env_prove, #2059) on a small repository: its install, its dev server and its
# browser are stubs, omac's own steps are the real ones. A fixture writes INSTALL (ok, or the log of a failed install),
# PAGE (the dev server's answer: STATUS BODY; empty: it never listens), SETUP (a setup command), COMPOSE=1 (the project has
# a compose, Docker down), FULL=1 (the machine is short of memory), BROWSER=0 (none), DEV=0 (no dev script),
# SLOW_SHOT=1 (the capture outlasts its time), LOCK (its lockfile), DEV_CMD (its PROJECT_DEV), YML=1 (a .omac.yml nobody
# validated), COPY=1 (a data-copy database: its .env says KEY=copy once pointed at the copy). With CHECK
# (lines of omac check, ` ; ` between those of one report), only the reason each one gives, the page being front-web's; with BRIEF=1, only the database
# the setup may write in, as env-prove-brief says it. Printed: the
# result, without its time nor its commit, the package manager that installed then started it when LOCK is set, then what the trial left behind.
run_envproof() {
  (
    INSTALL=ok PAGE="200 <h1>Shop</h1>" SETUP="" COMPOSE=0 FULL=0 BROWSER=1 DEV=1 LEFTOVER=0 SLOW_SHOT=0 COPY=0 CHECK="" BRIEF=0 LOCK="" DEV_CMD="" YML=0
    . "$1"
    local tmp repo rc left range
    if [ -n "$CHECK" ]; then
      tmp=$(mktemp)
      while IFS= read -r repo; do printf '%s\n' "${repo// ; /$'\n'}" > "$tmp"; echo "$repo => $(env_prove_down "$tmp" front-web | tr '\t' ' ')"; done <<< "$CHECK"
      rm -f "$tmp"; return
    fi
    tmp=$(project_realpath "$(mktemp -d)"); repo="$tmp/shop"
    # Ports of its own: the fixtures run side by side, each with its own state.
    range=$((16000 + $(printf '%s\n' "$(dirname "$1")"/*.env | grep -nxF -- "$1" | cut -d: -f1) * 10))
    trap 'pkill -KILL -f "$tmp/" 2>/dev/null; rm -rf "$tmp"' EXIT
    HOME="$tmp/home" XDG_STATE_HOME="$tmp/state" TMPDIR="$tmp/tmp" PLAYWRIGHT_BROWSERS_PATH="$tmp/none"
    export HOME XDG_STATE_HOME TMPDIR PLAYWRIGHT_BROWSERS_PATH OMAC_PORT_RANGE="$range-$((range + 9))" ENV_PROVE_UP_SECONDS=90 ENV_PROVE_WAIT_SECONDS=8 ENV_PROVE_PAGE_SECONDS=10 ENV_PROVE_CAPTURE_SECONDS=20
    [ "$SLOW_SHOT" = 0 ] || export ENV_PROVE_CAPTURE_SECONDS=1
    export SLOW_SHOT INSTALL PAGE TRIED="$tmp/tried"
    unset OMAC_FRONT_HOST OMAC_ACTION_ID OMAC_SERVE_STATE COMPOSE_FILE
    mkdir -p "$HOME" "$TMPDIR" "$tmp/bin" "$repo"
    # shellcheck disable=SC2016
    # As the real one, a pnpm run writes its own lockfile where it has none.
    printf '%s\n' '#!/usr/bin/env bash' 'echo "${0##*/} $1" >> "$TRIED"' 'case "$1" in' \
      '  install) if [ "$INSTALL" = ok ]; then mkdir -p node_modules; else printf "%s\n" "$INSTALL"; exit 1; fi ;;' \
      '  run) [ -n "$PAGE" ] || exit 1; [ "${0##*/}" != pnpm ] || [ -f pnpm-lock.yaml ] || echo "lock: pnpm" > pnpm-lock.yaml; exec node "$PWD/server.js" ;;' 'esac' > "$tmp/bin/pnpm"
    cp "$tmp/bin/pnpm" "$tmp/bin/npm"
    printf '%s\n' '#!/usr/bin/env bash' 'exit 1' > "$tmp/bin/docker"
    printf '%s\n' '#!/usr/bin/env bash' 'for arg; do case "$arg" in --screenshot=*) [ "$SLOW_SHOT" = 0 ] || exec tail -f /dev/null; printf "a capture" > "${arg#*=}" ;; --dump-dom) dom=1 ;; esac; url="$arg"; done' \
      '[ -z "$dom" ] || curl -s "$url"' > "$tmp/bin/chromium"
    [ "$BROWSER" = 1 ] || rm "$tmp/bin/chromium"
    chmod +x "$tmp/bin/"*
    PATH="$tmp/bin:$(dirname "$(type -P node)"):/usr/bin:/bin"
    [ "$BROWSER" = 1 ] || proof_chrome() { return 1; }
    printf '%s\n' 'const [status, ...body] = (process.env.PAGE ?? "").split(" ");' \
      'require("node:http").createServer((req, res) => { res.writeHead(Number(status)); res.end(body.join(" ")); }).listen(process.env.PORT);' > "$repo/server.js"
    jq -n --arg dev "$DEV" '{scripts: (if $dev == "1" then {dev: "node server.js"} else {} end)}' > "$repo/package.json"
    echo "lock: 1" > "$repo/${LOCK:-pnpm-lock.yaml}"; printf 'node_modules\n.env\n' > "$repo/.gitignore"
    [ "$COMPOSE" = 0 ] || printf 'services: {db: {image: postgres}}\n' > "$repo/compose.yaml"
    [ "$YML" = 0 ] || printf 'version: 1\nprocesses: {web: {command: exit 1}}\n' > "$repo/.omac.yml"
    git init -q -b main "$repo"
    git -C "$repo" -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false add -A
    git -C "$repo" -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false commit -qm base
    echo "KEY=1" > "$repo/.env"
    if [ -n "$SETUP" ]; then project_settings_call set <<< "$(jq -nc --arg root "$repo" --arg setup "$SETUP" '{root: $root, label: "shop", settings: {PROJECT_WORKTREE_SETUP: $setup}}')" >/dev/null 2>&1; fi
    if [ -n "$DEV_CMD" ]; then project_settings_call set <<< "$(jq -nc --arg root "$repo" --arg dev "$DEV_CMD" '{root: $root, label: "shop", settings: {PROJECT_DEV: $dev}}')" >/dev/null 2>&1; fi
    if [ "$FULL" = 1 ]; then stack_machine_full() { return 0; }; else stack_machine_full() { return 1; }; fi
    if [ "$LEFTOVER" = 1 ]; then git -C "$repo" worktree add -q --detach "$(env_prove_dir "$repo")" main; echo old > "$(env_prove_dir "$repo")/left"; fi
    if [ "$COPY" = 1 ]; then
      envstack_wanted() { return 0; }; stack_up() { return 0; }
      envstack_up() { echo "KEY=copy" > "$PROJECT_PATH/.env"; }
    fi
    PRIM_RESULT="" PRIM_ERROR=""
    if [ "$BRIEF" = 1 ]; then
      prim_env_prove_brief "$repo"; echo "exit $? $PRIM_ERROR"; jq -c '{shared, setup: .settings.PROJECT_WORKTREE_SETUP}' <<< "$PRIM_RESULT"
      printf 'KEY=1\nDATABASE_URL=postgres://u:secret@db.acme.com/app\n' > "$repo/.env"
      prim_env_prove_brief "$repo"; jq -c '{shared}' <<< "$PRIM_RESULT"; echo "a value said: $(grep -c 'secret\|acme' <<< "$PRIM_RESULT")"
      return
    fi
    prim_env_prove "$repo" "" main; rc=$?
    echo "exit $rc ${PRIM_ERROR}"
    jq -S 'del(.seconds, .commit) | if .shot then .shot |= @base64d else . end' <<< "${PRIM_RESULT:-null}"
    echo "timed: $(jq '(.seconds | type) == "number" and (.commit | type) == "string"' <<< "${PRIM_RESULT:-null}" 2>/dev/null)"
    [ -z "$LOCK" ] || echo "ran: $(paste -sd, "$TRIED")"
    left=$(git -C "$repo" worktree list | wc -l | tr -d ' ')
    echo "left: $((left - 1)) checkout, $(find "$XDG_STATE_HOME/omac/env-proof" -mindepth 1 2>/dev/null | wc -l | tr -d ' ') file, $(pgrep -f "$tmp/state/omac/env-proof" | grep -c .) process, $(find "$XDG_STATE_HOME/omac/ports" -type f -name 'front-*' 2>/dev/null | wc -l | tr -d ' ') port"
    echo "repo: $(git -C "$repo" status --porcelain | wc -l | tr -d ' ') change"
  )
}
