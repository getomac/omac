# shellcheck shell=bash
# omac — Updates: the pull, OMAC Core's packages, the front, the restart and
# the rollback. Sourced by bin/omac.

# ── omac update ─────────────────────────────────────────────────────────────

# The commit OMAC_HOME was on before the last update that pulled something: omac update --rollback goes back to it.
update_before_file() { state_file update-before; }
update_fetched_file() { state_file update.fetched; }

# What the cockpit's badge says (update.json, packages/code/lib/state.sh): the commits of
# OMAC_HOME's upstream not pulled yet (behind, pending), and those pulled
# since omac serve started (restart, pulled), from serve.commit (packages/cockpit/lib/serve.sh).
# Written by omac watch on every pass, only when HEAD, the upstream or the
# server's commit moved; a fetch every OMAC_UPDATE_CHECK minutes (15; 0: never)
# brings the upstream, in the background. rollback: the commit omac update --rollback goes back to, if any.
UPDATE_SEEN=""
update_tick() {
  local every="${OMAC_UPDATE_CHECK:-15}" stamp now last head upstream served seen out
  git -C "$OMAC_HOME" rev-parse --git-dir >/dev/null 2>&1 || return 0
  case "$every" in ''|*[!0-9]*) every=15 ;; esac
  stamp="$(update_fetched_file)"; now=$(date +%s); last=$(cat "$stamp" 2>/dev/null)
  if [ "$every" -gt 0 ] && [ $((now - ${last:-0})) -ge $((every * 60)) ]; then
    printf '%s\n' "$now" > "$stamp"
    ( GIT_TERMINAL_PROMPT=0 git -C "$OMAC_HOME" fetch -q >/dev/null 2>&1 ) </dev/null &
  fi
  head=$(git -C "$OMAC_HOME" rev-parse -q --verify HEAD 2>/dev/null) || return 0
  upstream=$(git -C "$OMAC_HOME" rev-parse -q --verify '@{upstream}' 2>/dev/null)
  served=""; serve_running && served=$(cat "$(state_file serve.commit)" 2>/dev/null)
  seen="$head $upstream $served"
  [ "$seen" = "$UPDATE_SEEN" ] && [ -f "$(update_state_file)" ] && return 0
  UPDATE_SEEN="$seen"
  out=$(update_state "$head" "$upstream" "$served") && [ -n "$out" ] && printf '%s\n' "$out" | state_write "$(update_state_file)"
  return 0
}

update_commits() {
  git -C "$OMAC_HOME" log --format='%h%x09%s' -n 20 "$1" 2>/dev/null \
    | jq -R -s -c 'split("\n") | map(select(length > 0) | split("\t") | {sha: .[0], subject: (.[1:] | join("\t"))})'
}

update_state() {
  local head="$1" upstream="$2" served="$3" behind=0 restart=0 pending="[]" pulled="[]" before rollback=""
  if [ -n "$upstream" ]; then
    behind=$(git -C "$OMAC_HOME" rev-list --count "HEAD..$upstream" 2>/dev/null || echo 0)
    [ "$behind" -gt 0 ] && pending=$(update_commits "HEAD..$upstream")
  fi
  if [ -n "$served" ] && [ "$served" != "$head" ]; then
    restart=$(git -C "$OMAC_HOME" rev-list --count "$served..HEAD" 2>/dev/null || echo 0)
    if [ "$restart" -gt 0 ]; then pulled=$(update_commits "$served..HEAD"); else restart=1; fi
  fi
  before=$(cat "$(update_before_file)" 2>/dev/null)
  if [ -n "$before" ] && [ "$before" != "$head" ] && git -C "$OMAC_HOME" cat-file -e "$before^{commit}" 2>/dev/null; then rollback="${before:0:7}"; fi
  jq -n -c --argjson behind "$behind" --argjson restart "$restart" --argjson pending "$pending" \
    --argjson pulled "$pulled" --arg head "${head:0:7}" --arg rollback "$rollback" --argjson agents "$(agents_pending)" \
    '{behind: $behind, restart: $restart, pending: $pending, pulled: $pulled, head: $head, rollback: $rollback, agents: $agents}'
}

# omac watch and omac serve started again on the code just pulled, two seconds
# after this returns: the server running it (the cockpit's Update & restart)
# says first that its job is done. Their systemd units when they run as such
# (omac login on), else stopped and started as omac startup starts them. Only
# what runs.
# The server's actions in a step that may not run twice (ship, a start: flows-unsafe, written
# by the Core) end before it restarts, 300 seconds at most: stopped in the
# middle, they would end "interrupted" while their bash goes on, and be launched again (#617).
update_wait_flows() {
  local waited=0 most=300
  while [ -s "$(state_file flows-unsafe)" ] && [ "$waited" -lt "$most" ]; do
    sleep 1; waited=$((waited + 1))
  done
  return 0
}

update_restart() {
  local units="" host="" port=""
  omac_path
  worker_joined && { worker_restart; return; }
  serve_node_ready || { echo "omac: Node 24 or newer not found, nothing restarted ($(pkg_hint node), or link node into ~/.local/bin/node)" >&2; return 1; }
  if service_needs_graphical_session; then service_graphical_ready || return 1; fi
  if on_linux && command -v systemctl >/dev/null 2>&1; then
    systemctl --user is-active --quiet omac-watch.service && units="omac-watch.service"
    systemctl --user is-active --quiet omac-serve.service && units="${units:+$units }omac-serve.service"
  fi
  read -r host port _ < "$(serve_listen_file)" 2>/dev/null
  (
    sleep 2
    update_wait_flows
    # shellcheck disable=SC2086 # the units are words on purpose
    [ -n "$units" ] && systemctl --user --no-block restart $units
    if [[ "$units" != *omac-watch* ]] && watch_running; then
      "$OMAC_HOME/bin/omac" watch --stop
      nohup "$OMAC_HOME/bin/omac" watch >/dev/null 2>&1 &
    fi
    if [[ "$units" != *omac-serve* ]] && serve_running; then
      "$OMAC_HOME/bin/omac" serve --stop
      "$OMAC_HOME/bin/omac" serve --start ${host:+--host "$host"} ${port:+--port "$port"}
    fi
  ) </dev/null >/dev/null 2>&1 &
  echo "omac watch and omac serve restart now"
}

# A git of OMAC_HOME, run again once when it met another git's lock (the
# merge's own pull, packages/code/lib/github.sh): after that git ends, up to ten seconds.
# On failure, git's reason: its first error line and the files it names.
update_git() {
  local out git_dir waited=0
  out=$(GIT_TERMINAL_PROMPT=0 git -C "$OMAC_HOME" "$@" 2>&1 </dev/null) && return 0
  case "$out" in *.lock*|*"cannot lock ref"*) ;; *) update_git_reason "$out"; return 1 ;; esac
  git_dir=$(git -C "$OMAC_HOME" rev-parse --absolute-git-dir 2>/dev/null)
  sleep 1
  while [ -e "$git_dir/index.lock" ] && [ "$waited" -lt 10 ]; do sleep 1; waited=$((waited + 1)); done
  out=$(GIT_TERMINAL_PROMPT=0 git -C "$OMAC_HOME" "$@" 2>&1 </dev/null) && return 0
  update_git_reason "$out"; return 1
}

update_git_reason() {
  local reason files
  reason=$(printf '%s\n' "$1" | grep -m 1 -E '^(fatal|error):')
  [ -n "$reason" ] || reason=$(printf '%s\n' "$1" | grep -v '^[[:space:]]*$' | tail -n 1)
  files=$(printf '%s\n' "$1" | sed -n 's/^\t//p' | paste -sd ' ' -)
  printf '%s%s\n' "${reason:-git failed}" "${files:+ $files}"
}

# The lock of the pulls of the git checkout at $1: omac update and the pull
# after a merge (review_follow_merge, packages/code/lib/github.sh) take turns on it.
pull_lock() { printf '%s/omac-pull.lock' "$(git -C "$1" rev-parse --absolute-git-dir 2>/dev/null)"; }

# The upstream fetched, then fast-forwarded to, unless HEAD already holds it
# (a merge from the cockpit pulls it itself); with OMAC_UPDATE_COMMIT, that
# commit of origin exactly (a worker goes to the VPS's, #1186), after any other pull of
# OMAC_HOME, waited for up to a minute. On failure, the files changed when
# local changes are in the way, else git's reason.
update_pull() {
  local lock status
  lock=$(pull_lock "$OMAC_HOME")
  lock_take "$lock" 60 || { echo "omac: another pull of $(short_path "$OMAC_HOME") is still running" >&2; return 1; }
  update_pull_locked; status=$?
  lock_drop "$lock"
  return "$status"
}

update_pull_locked() {
  local out changes target="${OMAC_UPDATE_COMMIT:-}" head
  if ! out=$(update_git fetch -q); then
    echo "omac: git fetch failed: $out" >&2; return 1
  fi
  if [ -n "$target" ]; then
    [ -n "$(git -C "$OMAC_HOME" for-each-ref --contains "$target" refs/remotes/origin 2>/dev/null)" ] || {
      echo "omac: ${target:0:7} is not on origin" >&2; return 1; }
    head=$(git -C "$OMAC_HOME" rev-parse HEAD)
    [ "$head" = "$(git -C "$OMAC_HOME" rev-parse "$target^{commit}")" ] && return 0
    git -C "$OMAC_HOME" merge-base --is-ancestor HEAD "$target" || {
      echo "omac: this clone is on ${head:0:7}, which does not lead to ${target:0:7}" >&2; return 1; }
    out=$(update_git merge --ff-only -q "$target") && return 0
  else
    git -C "$OMAC_HOME" rev-parse -q --verify '@{upstream}' >/dev/null 2>&1 || {
      echo "omac: $(git -C "$OMAC_HOME" symbolic-ref --short -q HEAD || echo HEAD) has no upstream to pull" >&2; return 1; }
    git -C "$OMAC_HOME" merge-base --is-ancestor '@{upstream}' HEAD 2>/dev/null && return 0
    out=$(update_git merge --ff-only -q '@{upstream}') && return 0
  fi
  changes=$(git -C "$OMAC_HOME" status --porcelain --untracked-files=no 2>/dev/null | cut -c4- | paste -sd ' ' -)
  if [ -n "$changes" ]; then
    echo "omac: git pull failed: local changes in $changes" >&2
  else
    echo "omac: git pull failed: $out" >&2
  fi
  return 1
}

# What follows a pull that brought something runs in a new omac: this one
# still holds the functions it read before. --restart: then omac watch and omac serve, as the
# cockpit's Update & restart asks; never after a failure, OMAC Core's packages
# or the front included: the server keeps running what it ran, and says how to
# go back. --rollback: OMAC_HOME back on the commit before the last update that
# pulled something (update-before), then the same steps, restart included. A Mac
# restarts them on every update: omac serve is its cockpit, and the server
# (packages/cockpit/core/server.ts) may have changed. OMAC_UPDATE_PULLED is
# for that new omac only: what it restarts must pull again next time.
cmd_update() {
  local before after restart="" pulled="${OMAC_UPDATE_PULLED:-}" failed="" rebuild=""
  unset OMAC_UPDATE_PULLED
  case "${1:-}" in
    --restart) restart=1 ;;
    --rollback) update_rollback; return ;;
    "") ;;
    *) echo "usage: omac update [--restart|--rollback]" >&2; return 1 ;;
  esac
  git -C "$OMAC_HOME" rev-parse --git-dir >/dev/null 2>&1 || { echo "omac: $OMAC_HOME is not a git clone" >&2; return 1; }
  if [ -z "$pulled" ]; then
    before=$(git -C "$OMAC_HOME" rev-parse HEAD)
    update_pull || return 1
    after=$(git -C "$OMAC_HOME" rev-parse HEAD)
    if [ "$before" = "$after" ]; then echo "Already up to date"; [ -n "$restart" ] && rebuild=--force; else
      printf '%s\n' "$before" | state_write "$(update_before_file)"
      git -C "$OMAC_HOME" log --oneline "$before..$after"
      OMAC_HOME="$OMAC_HOME" OMAC_UPDATE_PULLED=1 exec "$OMAC_HOME/bin/omac" update ${restart:+--restart}
    fi
  fi
  core_deps || failed=1
  project_settings_migrate || failed=1
  worker_joined || web_build $rebuild || failed=1
  on_linux && linux_units_upgrade
  if [ -n "$failed" ]; then
    echo "omac: nothing restarted: omac serve keeps running the version it runs$(update_rollback_hint)" >&2
    return 1
  fi
  if worker_joined; then worker_pool_align; worker_restart; return; fi
  if [ -n "$restart" ] || ! on_linux; then update_restart || return 1; fi
  return 0
}

update_rollback_hint() {
  local before
  before=$(cat "$(update_before_file)" 2>/dev/null)
  [ -n "$before" ] && printf '; omac update --rollback goes back to %s' "${before:0:7}"
}

# OMAC_HOME back on update-before, kept by the last update that pulled something: git
# reset --keep, which refuses rather than lose a local change; then what an update does
# after its pull, OMAC watch and serve restarted on it.
update_rollback() {
  local before lock out status
  before=$(cat "$(update_before_file)" 2>/dev/null)
  [ -n "$before" ] || { echo "omac: no update to go back from" >&2; return 1; }
  git -C "$OMAC_HOME" cat-file -e "$before^{commit}" 2>/dev/null || { echo "omac: $before is not in $(short_path "$OMAC_HOME")" >&2; return 1; }
  if [ "$(git -C "$OMAC_HOME" rev-parse HEAD)" = "$before" ]; then echo "Already on ${before:0:7}"; return 0; fi
  lock=$(pull_lock "$OMAC_HOME")
  lock_take "$lock" 60 || { echo "omac: another pull of $(short_path "$OMAC_HOME") is still running" >&2; return 1; }
  out=$(update_git reset -q --keep "$before"); status=$?
  lock_drop "$lock"
  [ "$status" -eq 0 ] || { echo "omac: could not go back to ${before:0:7}: $out" >&2; return 1; }
  echo "Back on $(git -C "$OMAC_HOME" log --oneline -1)"
  OMAC_HOME="$OMAC_HOME" OMAC_UPDATE_PULLED=1 exec "$OMAC_HOME/bin/omac" update --restart
}

# update [COMMIT]: the order update of the Machines view (#1182), run on the worker: its omac pulled and made ready (omac
# update) to COMMIT exactly, the VPS's (#1186), else to its upstream; its daemon not restarted (OMAC_UPDATE_NO_RESTART): the
# daemon restarts on the new version once it answered. Gives the version it pulled, {commit, date}; fails with omac
# update's reason (COMMIT not on origin, local changes, a clone past it).
prim_update() {
  local out target="${1:-}"
  worker_joined || { prim_refuse "not a worker: omac update on this machine"; return; }
  case "$target" in *[!0-9a-f]*) prim_refuse "not a commit: $target"; return ;; esac
  out=$(OMAC_UPDATE_NO_RESTART=1 OMAC_UPDATE_COMMIT="$target" cmd_update 2>&1) || { prim_fail "$(printf '%s\n' "$out" | grep '^omac' | tail -n 1)" "omac update failed"; return; }
  prim_done "$(worker_omac_version)"
}
