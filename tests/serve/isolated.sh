# shellcheck shell=bash
# omac — an omac cut off from this machine, for a real `omac serve` on fixture state: sourced by capture.sh (the
# screenshots) and trial.sh (the cockpit an agent tries its change in). Everything it starts carries TRIAL_COCKPIT=WORK in
# its environment, which isolated_stop reads to stop those processes and no other.

# What the caller's environment keeps: no OMAC_* (the real accounts and state), no token, no desktop session, no systemd.
ISOLATED_KEEPS='PATH|TERM|USER|LOGNAME|LANG|LC_[A-Z]*|CI|PORT|NODE_PATH|PLAYWRIGHT_BROWSERS_PATH|OMAC_CAPTURE_[A-Z_]*'
# What an isolated omac has no business reaching: each answers that it is not there.
ISOLATED_STUBS='gh codex tailscale docker ssh systemctl systemd-run loginctl launchctl security secret-tool notify-send osascript terminal-notifier open xdg-open qrencode'

# isolated_env ROOT WORK [LANG]: this shell becomes the isolated omac of the checkout ROOT, all of it under WORK.
isolated_env() {
  local root="$1" work="$2" lang="${3:-en}" var entry stub profile
  while IFS= read -r var; do
    [[ "$var" =~ ^($ISOLATED_KEEPS)$ ]] || unset "$var" 2>/dev/null || true
  done < <(compgen -e)
  export TRIAL_COCKPIT="$work" SHELL=/bin/bash
  export HOME="$work/home" XDG_STATE_HOME="$work/state" OMAC_HOME="$work/omac" OMAC_LANG="$lang"
  export XDG_CONFIG_HOME="$HOME/.config" XDG_CACHE_HOME="$HOME/.cache" XDG_DATA_HOME="$HOME/.local/share"
  export CLAUDE_CONFIG_DIR="$HOME/.claude" GH_CONFIG_DIR="$HOME/.config/gh" TMUX_TMPDIR="$work/t" TMPDIR="$work/tmp"
  mkdir -p "$HOME" "$XDG_STATE_HOME/omac" "$OMAC_HOME/node_modules" "$TMUX_TMPDIR" "$TMPDIR" "$work/bin"
  # A call to an outside service that nothing here foresaw fails at once: only this machine answers.
  export HTTP_PROXY=http://127.0.0.1:9 HTTPS_PROXY=http://127.0.0.1:9 NO_PROXY=127.0.0.1,localhost,::1 NODE_USE_ENV_PROXY=1
  export http_proxy="$HTTP_PROXY" https_proxy="$HTTPS_PROXY" no_proxy="$NO_PROXY"
  for stub in $ISOLATED_STUBS; do
    printf '#!/bin/sh\necho "%s: not in an isolated cockpit" >&2\nexit 1\n' "$stub" > "$work/bin/$stub"
    chmod +x "$work/bin/$stub"
  done
  ln -s "$root/tests/serve/claude" "$work/bin/claude"
  # omac_path puts these two before a PATH that lacks them: at the end of it, they hide no stub.
  export PATH="$work/bin:$PATH:/usr/local/bin:/opt/homebrew/bin"
  # An agent's command is typed in an interactive shell, whose startup files may set PATH again.
  for profile in .bash_profile .bashrc .profile .zprofile .zshrc; do printf 'export PATH=%q\n' "$PATH" > "$HOME/$profile"; done
  printf '[user]\n\tname = Trial\n\temail = trial@example.invalid\n[init]\n\tdefaultBranch = main\n' > "$HOME/.gitconfig"
  # The checkout's tracked files, without this machine's config.sh or other local files, nor its .git: an update asked from
  # this cockpit must find no repository.
  while IFS= read -r entry; do ln -s "$root/$entry" "$OMAC_HOME/$entry"; done < <(git -C "$root" ls-tree --name-only HEAD)
  # The packages are the checkout's, found through its real path. This stamp tells omac serve so (core_deps): else it
  # installs them again, moving away the node_modules of each workspace it reaches through these links.
  cp "$root/package-lock.json" "$OMAC_HOME/node_modules/.omac-lock"
}

# isolated_state ROOT WORK FIXTURES: the fixture state FIXTURES/state, its usage and its conversations, two projects and
# two routines, in the isolated omac.
isolated_state() {
  local root="$1" work="$2" fixtures="$3" state="$XDG_STATE_HOME/omac" replacement now fixture chat_dir companion_dir proof_dir
  # The Core scripts that seed the state below read where omac and its state are, as under omac serve.
  export OMAC_SERVE_BIN="$OMAC_HOME/bin/omac" OMAC_SERVE_STATE="$state" OMAC_SERVE_TOKEN_FILE="$state/serve.token"
  mkdir -p "$work/asking" "$work/project" "$HOME/.claude-shared"
  printf '%s\n' '{"permissions":{"allow":["Bash(npm test)","Read","mcp__claude_ai_Airtable__list_records_for_table"],"deny":["Bash(rm *)"]}}' > "$HOME/.claude-shared/settings.json"
  # The fixtures' project declared, so its page has its tabs and fields (the `project` capture).
  printf '{"label":"cockpit","root":"%s","settings":{"PROJECT_DEV":"npm run dev"}}' "$(cd "$work/project" && pwd -P)" \
    | node --disable-warning=ExperimentalWarning "$OMAC_HOME/packages/base/core/projectSettings.ts" "$state" set >/dev/null
  # A folder that is no repo beside it, a common metier and routines with long words (Settings › Projects, Metiers, Routines).
  mkdir -p "$work/agence" "$state/metiers"
  printf '{"label":"La Boutique Éphémère et ses agences régionales","root":"%s","settings":{"PROJECT_BOT_METIER":"chef-de-projet","PROJECT_METIER_CONNECTORS":"{\\"code\\":{\\"add\\":[\\"Figma\\"],\\"remove\\":[]}}"}}' "$(cd "$work/agence" && pwd -P)" \
    | node --disable-warning=ExperimentalWarning "$OMAC_HOME/packages/base/core/projectSettings.ts" "$state" set >/dev/null
  printf -- '---\nname: redacteur-fiches-produit-referencement\ndescription: Écrit et réécrit les fiches produit de la boutique pour le référencement naturel, une par une, sans jamais publier\nconnectors: [MCP_multi-client_GA, MCP_Google_agence_lecture_seule]\n---\nTu es le rédacteur.\n' > "$state/metiers/redacteur-fiches-produit-referencement.md"
  node --disable-warning=ExperimentalWarning --input-type=module -e '
    const { openDatabase } = await import(process.argv[1] + "/packages/base/core/db.ts");
    const { saveRoutine } = await import(process.argv[1] + "/packages/conversation/core/routines.ts");
    const db = openDatabase(process.argv[2] + "/omac.db");
    saveRoutine(db, { name: "Point du matin sur les fiches produit et les commandes en attente de validation", root: process.argv[3], cron: "0 8 * * 1-5", prompt: "Liste les commandes en attente, les fiches produit sans description et les retours clients de la veille, puis propose un ordre de traitement pour la journée." }, 0);
    saveRoutine(db, { name: "Revue hebdomadaire", root: process.argv[3], cron: "0 16 * * 5", prompt: "https://example.com/un-lien-tres-long-sans-espace-qui-ne-doit-pas-deborder-de-la-carte-des-routines-du-cockpit" }, 0);
    db.close();
  ' "$OMAC_HOME" "$state" "$(cd "$work/agence" && pwd -P)"
  # Escape a temporary path for sed's replacement, including user-provided TMPDIR.
  replacement=$(printf '%s' "$work" | sed 's/[\\&|]/\\&/g')
  now=$(date +%s)
  for fixture in "$fixtures"/state/*; do
    sed "s|@WORK@|$replacement|g" "$fixture" | awk -v now="$now" '{
      while (match($0, /@AGO[0-9]+@/)) $0 = substr($0, 1, RSTART - 1) (now - substr($0, RSTART + 4, RLENGTH - 5)) substr($0, RSTART + RLENGTH)
      print
    }' > "$state/$(basename "$fixture")"
  done
  node --disable-warning=ExperimentalWarning "$OMAC_HOME/tests/seed.ts" "$state"
  export OMAC_USAGE_DIR="$state/usage"
  mkdir -p "$OMAC_USAGE_DIR"
  ! ls "$fixtures"/usage/*.json >/dev/null 2>&1 || cp "$fixtures"/usage/*.json "$OMAC_USAGE_DIR/"
  chat_dir="$CLAUDE_CONFIG_DIR/projects/$(printf '%s' "$work/asking" | LC_ALL=C tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$chat_dir"
  cp "$fixtures/chat.claude.jsonl" "$chat_dir/capture.jsonl"
  companion_dir="$CLAUDE_CONFIG_DIR/projects/$(printf '%s' "$work/orchestrator" | LC_ALL=C tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$companion_dir"
  cp "$root/tests/serve/companion.claude.jsonl" "$companion_dir/capture.jsonl"
  # The capture its omac report --file call hands over (#1334), kept as omac report keeps it in the task's proof folder.
  proof_dir="$state/proof/$(printf '%s' "$work/asking" | sed 's|^/*||; s|[/:]|-|g')"
  mkdir -p "$proof_dir"
  cp "$root/docs/images/desktop-agents.png" "$proof_dir/file-$now-0-wide.png"
  touch "$state/watch.beat"
}

# isolated_acme ROOT WORK AT: the fictional company Acme (tests/serve/showcase/) as it stands at the epoch AT, instead of
# isolated_state's fixtures: no agent runs, one of them has a browser open.
isolated_acme() {
  local showcase="$1/tests/serve/showcase" work="$2" at="$3" state="$XDG_STATE_HOME/omac"
  export OMAC_SERVE_BIN="$OMAC_HOME/bin/omac" OMAC_SERVE_STATE="$state" OMAC_SERVE_TOKEN_FILE="$state/serve.token"
  export OMAC_USAGE_DIR="$state/usage"
  mkdir -p "$OMAC_USAGE_DIR"
  node --disable-warning=ExperimentalWarning "$showcase/fill.ts" "$work" "$state" "$at" || return 1
  nohup node --disable-warning=ExperimentalWarning "$showcase/browser.ts" "$work" "$state" "$at" </dev/null >> "$state/browser.log" 2>&1 &
}

# isolated_clock ROOT WORK AT: from now on this shell and what it starts are at the epoch AT, in UTC, and go forward: the
# node processes by showcase/clock.mjs, the shell's `date` by a stand-in.
isolated_clock() {
  local root="$1" work="$2" at="$3" real
  real=$(command -v date)
  export TZ=UTC ACME_CLOCK_SHIFT=$((at - $("$real" +%s)))
  export NODE_OPTIONS="--import=$root/tests/serve/showcase/clock.mjs"
  # shellcheck disable=SC2016 # its own variables
  printf '#!/bin/sh\n# A date given in the arguments is left as it is.\nfor arg; do case "$arg" in -d*|-r*|-j*|-v*|--date*|--reference*) exec %s "$@" ;; esac; done\nnow=$(($(%s +%%s) + ACME_CLOCK_SHIFT))\n%s -d "@$now" "$@" 2>/dev/null || %s -r "$now" "$@"\n' "$real" "$real" "$real" "$real" > "$work/bin/date"
  chmod +x "$work/bin/date"
  hash -r
}

# isolated_watch WORK SECONDS: what stands for `omac watch`, which omac serve would else start (watch_ensure): it only
# waits, then stops the isolated omac nobody stopped. Its own copy of this file: the checkout may be gone by then.
isolated_watch() {
  cp "${BASH_SOURCE[0]}" "$1/isolated.sh"
  # shellcheck disable=SC2016 # its own $1 and $2
  nohup bash -c 'sleep "$2"; exec env -u TRIAL_COCKPIT bash -c ". \"\$1/isolated.sh\"; isolated_stop \"\$1\"" isolated-stop "$1"' 'omac watch' "$1" "$2" </dev/null >/dev/null 2>&1 &
  printf '%s\n' "$!" > "$XDG_STATE_HOME/omac/watch.pid"
}

# isolated_pids WORK: the processes started in the isolated omac of WORK, told by the mark in their environment. Its own
# commands go without it: a caller that carries the mark (isolated_env) would else find them.
isolated_pids() (
  unset TRIAL_COCKPIT
  if [ -d /proc/self ]; then
    grep -slzxF "TRIAL_COCKPIT=$1" /proc/[0-9]*/environ | cut -d/ -f3 | grep -vx "$$"
  else
    # -E: with the environment. macOS hides the one of its own programs (/bin/bash): the watch is found by its argument.
    ps -A -ww -E -o pid=,command= | awk -v mark="TRIAL_COCKPIT=$1" -v watch="omac watch $1 " -v me="$$" \
      '$1 != me && (index($0 " ", mark " ") || index($0 " ", watch)) && !/awk -v mark/ { print $1 }'
  fi
)

# isolated_stop WORK: every process of the isolated omac of WORK stopped (TERM, then KILL after five seconds), its folder
# removed; no other process is touched. Fails when something is left.
isolated_stop() {
  local work="$1" pids tries=0
  case "$work" in */omac-trial.*|*/omac-capture.*) ;; *) echo "isolated_stop: $work is not an isolated omac's folder" >&2; return 1 ;; esac
  while pids=$(isolated_pids "$work"); [ -n "$pids" ]; do
    tries=$((tries + 1))
    [ "$tries" -le 100 ] || { echo "still running: $(printf '%s' "$pids" | tr '\n' ' ')" >&2; return 1; }
    # shellcheck disable=SC2086 # one pid per word
    if [ "$tries" -le 50 ]; then kill $pids 2>/dev/null; else kill -9 $pids 2>/dev/null; fi
    sleep 0.1
  done
  rm -rf "$work" && [ ! -e "$work" ]
}
