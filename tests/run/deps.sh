# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/deps/.
# shellcheck disable=SC1090,SC2016,SC2034

run_deps() {
  (
    SCRIPT="" DEV="pnpm run dev" INSTALL="mkdir -p node_modules" ROOT_ENV="" SETUP_SUBPACKAGES="" SETUP_CMD="" NESTED_REPO="" LOCK=pnpm-lock.yaml MANAGERS=""
    . "$1"
    local tmp repo wt other git_q lock
    tmp=$(project_realpath "$(mktemp -d)"); repo="$tmp/project" wt="$tmp/worktrees/12-issue" other="$tmp/worktrees/13-issue"
    if [ -n "$MANAGERS" ]; then
      # A checkout with these lockfiles (none: no lockfile): what installs it, what starts it, and which one stamps its install.
      for lock in $MANAGERS; do
        rm -rf "$repo"; mkdir -p "$repo"; echo '{"scripts":{"dev":"vite"}}' > "$repo/package.json"
        [ "$lock" = none ] || (cd "$repo" && for lock in ${lock//,/ }; do echo "$lock" > "$lock"; done)
        project_load "$repo"
        echo "$lock: $(project_install_cmd), $(project_dev_cmd local)$(worktree_front_port_args "$PROJECT_DEV" 3001), stamped by $(cd "$repo" && for lock in *lock*; do [ "$(git hash-object "$lock" 2>/dev/null)" != "$(worktree_deps_print "$repo")" ] || echo "$lock"; done)"
      done
      rm -rf "$tmp"
      return 0
    fi
    export XDG_STATE_HOME="$tmp/state" OMAC_PORT_RANGE=18950-18990
    git_q() { git -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false "$@" >/dev/null 2>&1; }
    git init -q -b main "$repo"
    if [ -n "$SETUP_SUBPACKAGES" ]; then
      mkdir -p "$repo/core" "$repo/web"
      echo '{}' > "$repo/core/package.json"; echo '{}' > "$repo/web/package.json"
      echo "lock: 1" > "$repo/core/package-lock.json"; echo "lock: 1" > "$repo/web/package-lock.json"
    else
      jq -n --arg s "$SCRIPT" '{scripts: {dev: $s}}' > "$repo/package.json"
      echo "lock: 1" > "$repo/$LOCK"
    fi
    printf '.env\nnode_modules\n' > "$repo/.gitignore"
    git_q -C "$repo" add -A && git_q -C "$repo" commit -m base
    [ -n "$ROOT_ENV" ] && printf '%b\n' "$ROOT_ENV" > "$repo/.env"
    git_q -C "$repo" worktree add -b 12-issue "$wt"
    git_q -C "$repo" worktree add -b 13-issue "$other"
    project_install_cmd() { printf '%s' "$INSTALL"; }
    docker_published() { :; }
    cmd_inbox_post() { echo "inbox: $2 ($5)" > "$tmp/inbox"; }
    anomaly_raise() { echo "anomaly raised: $1 ($3)" > "$tmp/anomaly"; }
    anomaly_clear() { echo "anomaly cleared: $1" > "$tmp/anomaly"; }
    project_load "$wt"; PROJECT_DEV="${DEV:-$PROJECT_DEV}"
    if [ -n "$NESTED_REPO" ]; then
      # A project folder that is a git checkout holding its repos (~/Projets/NAME/dev/ROLE): their .env files are theirs,
      # never the folder's (a worker would lay dev/ROLE/.env before its clone and the clone would refuse the folder).
      mkdir -p "$repo/dev/hub" "$repo/config"; git init -q -b main "$repo/dev/hub"
      echo "A=1" > "$repo/dev/hub/.env"; echo "B=1" > "$repo/config/.env.local"
      echo "--- env files of a project folder with a repo inside"
      project_env_files "$repo" | sort
      rm -rf "$tmp"
      return 0
    fi
    if [ -n "$SETUP_CMD" ]; then
      PROJECT_WORKTREE_SETUP="$SETUP_CMD"
      echo "--- setup"
      echo "new: $(worktree_deps_state "$wt") / $(worktree_setup_state "$wt")"
      worktree_deps_ensure >/dev/null 2>&1; echo "ensure ($?): $(worktree_deps_state "$wt") / $(worktree_setup_state "$wt")"
      echo "generated file: $(cat "$wt/generated.txt" 2>/dev/null | sed "s|$tmp/||")"
      cat "$tmp/anomaly" "$tmp/inbox" 2>/dev/null
      rm -f "$wt/generated.txt"
      worktree_deps_ensure >/dev/null 2>&1; echo "second ensure ($?): $(worktree_setup_state "$wt"), ran again: $([ -e "$wt/generated.txt" ] && echo yes || echo no)"
      echo "log: $(grep -c 'omac setup' "$(worktree_deps_file "$wt" log)") setup line(s)"
      rm -rf "$tmp"
      return 0
    fi
    if [ -n "$SETUP_SUBPACKAGES" ]; then
      echo "--- subpackages"
      worktree_deps_dirs "$wt" | sed "s|^$tmp/||"
      echo "new: $(worktree_deps_state "$wt")"
      worktree_deps_ensure >/dev/null 2>&1; echo "installed ($?): $(worktree_deps_state "$wt")"
      echo "lock: 2" > "$wt/web/package-lock.json"
      echo "web lockfile changed: $(worktree_deps_state "$wt")"
      worktree_deps_ensure >/dev/null 2>&1; echo "reinstalled ($?): $(worktree_deps_state "$wt")"
      rm -rf "$wt/core/node_modules"; echo "core node_modules deleted: $(worktree_deps_state "$wt")"
      rm -rf "$wt/core/node_modules"; mkdir "$wt/core/node_modules"; cp "$wt/core/package-lock.json" "$wt/core/node_modules/.omac-lock"
      echo "core installed by omac serve (.omac-lock): $(worktree_deps_state "$wt")"
      echo "commands: $(worktree_deps_cmds "$wt")"
      rm -rf "$tmp"
      return 0
    fi
    echo "--- deps"
    echo "no setup setting: $(worktree_setup_state "$wt")"
    echo "new: $(worktree_deps_state "$wt")"
    worktree_deps_ensure >/dev/null 2>&1; echo "installed ($?): $(worktree_deps_state "$wt")"
    echo "lock: 2" > "$wt/$LOCK"
    echo "lockfile changed: $(worktree_deps_state "$wt")"
    worktree_deps_ensure >/dev/null 2>&1; echo "reinstalled ($?): $(worktree_deps_state "$wt")"
    rm -rf "$wt/node_modules"; echo "node_modules deleted: $(worktree_deps_state "$wt")"
    echo "--- port"
    project_copy_env "$repo" "$wt"
    worktree_front_claim
    echo "main front: $(worktree_front_main_port "$SCRIPT")"
    echo "kept: $(worktree_front_port)"
    echo "dev: $(project_dev_cmd local)"
    project_load "$other"; worktree_front_claim; echo "other worktree: $(worktree_front_port)"
    project_load "$wt"
    if [ -f "$wt/.env" ]; then echo "--- .env"; cat "$wt/.env"; fi
    rm -rf "$tmp"
  ) | sed -E 's/18950/<port1>/g; s/18951/<port2>/g'
}
