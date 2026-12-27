#!/usr/bin/env bash
# omac — a real cockpit to try a change in (.claude/skills/verify/SKILL.md): this checkout's own `omac serve`, its bash,
# its Core and its front, on fixture projects and tasks and a stand-in claude, cut off from the omac in service
# (isolated.sh). One per checkout, under /tmp: a task's own TMPDIR is too long for tmux's socket.
#
#   tests/serve/trial.sh start [--lang fr|en] [--acme|--blank]
#                                               build the front, start the cockpit, print its address; --acme: filled with
#                                               the fictional company of the README's captures (tests/serve/showcase/);
#                                               --blank: a fresh install, no project, which opens on its first steps
#   tests/serve/trial.sh down | up              its server stopped, then started again on the same port and state
#   tests/serve/trial.sh run COMMAND…           a command inside it (omac …, node tests/seed.ts "$STATE")
#   tests/serve/trial.sh stop                   everything it started stopped, its folder removed
#
# Its scheduler is off: its passes would work the tasks out again from git and GitHub, and the fixtures' stages would go. A
# blank one has none to lose: it runs, so that its assistant and its first triage work.
set -uo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd -P)
. "$root/tests/serve/isolated.sh"
EXPIRES_AFTER=7200

usage() { sed -n 's/^#   //p' "$0" >&2; exit 2; }

# The trial of this checkout, if any: its folder.
trial_folder() {
  local file
  for file in /tmp/omac-trial.*/checkout; do
    [ -O "$file" ] && [ "$(cat "$file")" = "$root" ] || continue
    dirname "$file"
    return 0
  done
  return 1
}

# The environment of the trial in WORK, for `up` and `run`: what `start` left in WORK/env, and nothing of the caller's.
trial_exec() {
  local work="$1"
  shift
  # shellcheck disable=SC2016 # its own $1
  cd "$work" && exec env -i bash -c '. "$1/env"; shift; exec "$@"' trial "$work" "$@"
}

# The projects and tasks of the fixture state as git repositories and worktrees, with no remote: a commit and a change
# not committed in each task.
trial_repositories() {
  local work="$1" project path branch
  while IFS=$'\t' read -r project path branch; do
    if [ ! -f "$project/README.md" ]; then
      mkdir -p "$project" && git -C "$project" init -q || return 1
      printf '# %s\n\nA fixture project.\n' "$(basename "$project")" > "$project/README.md"
      git -C "$project" add -A && git -C "$project" commit -qm "Start the project" || return 1
    fi
    if [ "$branch" = main ]; then
      git clone -q "$project" "$path" && git -C "$path" remote remove origin || return 1
      continue
    fi
    git -C "$project" worktree add -q -b "$branch" "$path" || return 1
    printf 'export const title = "%s";\n' "$branch" > "$path/change.js"
    git -C "$path" add -A && git -C "$path" commit -qm "Work on $branch" || return 1
    printf '\nA line not committed yet.\n' >> "$path/README.md"
  done < <(sed "s|@WORK@|$work|g" "$root/tests/serve/state/tasks.tsv" | awk -F'\t' 'NR > 1 { print $3 "\t" $4 "\t" $5 }')
}

# The stand-in claude, signed in.
trial_sign_in() {
  mkdir -p "$CLAUDE_CONFIG_DIR"
  printf '{"claudeAiOauth":{"accessToken":"trial","expiresAt":%s000}}\n' "$(($(date +%s) + 86400))" > "$CLAUDE_CONFIG_DIR/.credentials.json"
}

# The agents of the tasks: the one that asks a question runs, behind the stand-in claude, signed in; the others are not
# started, and a message to one of them starts it, as omac does.
trial_agents() {
  local work="$1" state="$XDG_STATE_HOME/omac"
  trial_sign_in
  sed "s|@WORK@|$work|g; s|@AGO[0-9]*@|$(date +%s)|g" "$root/tests/serve/state/tasks.tsv" \
    | awk -F'\t' -v OFS='\t' -v asking="$work/asking" 'NR > 1 { $8 = $4 == asking ? "cockpit-191" : "-" } { print }' > "$state/tasks.tsv"
  node --disable-warning=ExperimentalWarning "$OMAC_HOME/tests/seed.ts" "$state" || return 1
  # shellcheck disable=SC2016 # its own $1
  OMAC_STAY=1 nohup bash -c 'for brick in base agents conversation workers cockpit code; do for file in "$OMAC_HOME/packages/$brick/lib/"*.sh; do . "$file"; done; done
    project_open "$1"' trial "$work/asking" </dev/null >> "$state/agents.log" 2>&1 &
}

# The server of the trial this shell is in, on PORT, once it answers.
trial_serve() {
  local port="$1" tries=0
  OMAC_SCHEDULER="${TRIAL_SCHEDULER:-off}" "$OMAC_HOME/bin/omac" serve --start --host 127.0.0.1 --port "$port" >/dev/null || return 1
  # 401 without the token: the Core answers (omac serve --status is true before it listens).
  until [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/api/state")" = 401 ]; do
    tries=$((tries + 1))
    [ "$tries" -lt 100 ] || { echo "the cockpit does not answer on port $port" >&2; return 1; }
    sleep 0.1
  done
}

trial_failed() {
  echo "the trial cockpit did not start: $1" >&2
  [ ! -s "$2/state/omac/serve.log" ] || { echo "the end of its serve.log:" >&2; tail -n 30 "$2/state/omac/serve.log" >&2; }
  trap - EXIT
  isolated_stop "$2"
  exit 1
}

trial_start() {
  local lang=en filled=fixtures work port built
  while [ $# -gt 0 ]; do
    case "$1" in --lang) lang="${2:-}"; shift 2 || usage ;; --acme|--blank) filled=${1#--}; shift ;; *) usage ;; esac
  done
  # A start killed outright left a folder with no address.
  while work=$(trial_folder) && [ ! -s "$work/url" ]; do isolated_stop "$work" || exit 1; done
  if work=$(trial_folder); then echo "already open: tests/serve/trial.sh stop, then start, to take a new build in" >&2; cat "$work/url"; return 0; fi
  [ -d "$root/node_modules" ] || { echo "no node_modules here: omac check --fix --wait 180" >&2; exit 1; }
  built=$("$root/web/build.sh" 2>&1) || { printf '%s\n' "$built" "the cockpit's front did not build" >&2; exit 1; }
  work=$(mktemp -d /tmp/omac-trial.XXXXXX) || exit 1
  trap 'trial_failed "interrupted" "$work"' INT TERM HUP EXIT
  printf '%s\n' "$root" > "$work/checkout"
  isolated_env "$root" "$work" "$lang" || trial_failed "its environment could not be made" "$work"
  isolated_watch "$work" "$EXPIRES_AFTER"
  if [ "$filled" = blank ]; then
    export TRIAL_SCHEDULER=on
    trial_sign_in && touch "$XDG_STATE_HOME/omac/watch.beat" || trial_failed "its state could not be written" "$work"
  elif [ "$filled" = acme ]; then
    trial_sign_in && isolated_acme "$root" "$work" "$(date +%s)" || trial_failed "Acme could not be written" "$work"
  else
    # Before the state: a project declared on a folder with no repository is one without git for omac.
    trial_repositories "$work" || trial_failed "its projects could not be made" "$work"
    isolated_state "$root" "$work" "$root/tests/serve" && trial_agents "$work" || trial_failed "its state could not be written" "$work"
  fi
  port=$(node -e 'const server = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(server.address().port); server.close(); })')
  printf '%s\n' "$port" > "$work/port"
  export STATE="$XDG_STATE_HOME/omac"
  export -p > "$work/env"
  cd "$work" && trial_serve "$port" || trial_failed "omac serve failed" "$work"
  "$OMAC_HOME/bin/omac" serve --url > "$work/url" || trial_failed "it has no address" "$work"
  trap - INT TERM HUP EXIT
  cat "$work/url"
}

command=${1:-}
[ $# -eq 0 ] || shift
case "$command" in
  start) trial_start "$@" ;;
  stop) work=$(trial_folder) || { echo "no trial cockpit is open for this checkout" >&2; exit 0; }
    isolated_stop "$work" ;;
  down|up|run)
    work=$(trial_folder) || { echo "no trial cockpit is open for this checkout: tests/serve/trial.sh start" >&2; exit 1; }
    case "$command" in
      down) trial_exec "$work" "$work/omac/bin/omac" serve --stop ;;
      up) trial_exec "$work" "$root/tests/serve/trial.sh" serve-here "$(cat "$work/port")" ;;
      run) [ $# -gt 0 ] || usage; trial_exec "$work" "$@" ;;
    esac ;;
  serve-here) [ -n "${TRIAL_COCKPIT:-}" ] || usage; trial_serve "$1" && cat "$TRIAL_COCKPIT/url" ;;
  *) usage ;;
esac
