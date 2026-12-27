# shellcheck shell=bash
# omac — The cockpit's window on this machine (docs/SERVER.md « On Linux »), and what the
# cockpit runs. Sourced by bin/omac.
#
# The cockpit (omac serve, in the browser) renders the state `omac watch`
# writes (packages/code/lib/state.sh) and runs:
# --act board VALUE: a board action (packages/code/lib/board.sh), VALUE passed verbatim.
# --create / --draft: the issue composer (title + Markdown body, AI optional).
# --project-repo / -save / -remove / -branches / -env / -env-read /
# -env-write / -env-from-example / -owners / -repos / -clone / -create / -setup: the
# cockpit's Settings (⌘,), packages/code/lib/projectconf.sh.
# The page knows neither git, GitHub or agent rules.

# Main checkouts only (path<TAB>label), never a worktree: a worktree that
# sits directly in the projects dir (~/Dev/<repo>-<branch>) is listed by
# project_rows as a repository of its own, so each path is checked with git.
dashboard_projects() {
  local path label
  project_rows | awk -F'\t' '{ print $3 "\t" $2 }' |
    while IFS=$'\t' read -r path label; do
      [ "$(project_root_of "$path")" = "$path" ] && printf '%s\t%s\n' "$path" "$label"
    done
}

# The main checkout of a path, always one listed by dashboard_projects, or
# nothing. Works for a worktree that has since been removed: git can no longer
# resolve it, so it is matched against each checkout's worktree list, then by
# folder name (~/.omac/worktrees/<project>/<branch>, <project>-<branch>…).
dashboard_main_of() {
  local path="$1" mains root main name best=""
  mains=$(dashboard_projects | cut -f1)
  root=$(project_root_of "$path")
  if grep -Fxq -- "$root" <<< "$mains"; then printf '%s' "$root"; return; fi
  while IFS= read -r main; do
    [ -n "$main" ] || continue
    if git -C "$main" worktree list --porcelain 2>/dev/null | grep -Fxq -- "worktree $path"; then
      printf '%s' "$main"; return
    fi
  done <<< "$mains"
  # Longest checkout name found as a component (or component prefix) of the path.
  while IFS= read -r main; do
    [ -n "$main" ] || continue
    name=$(basename "$main")
    case "/$path/" in
      */"$name"/*|*/"$name"-*|*/"$name"_*)
        [ "${#name}" -gt "${#best}" ] && best="$name" && root="$main" ;;
    esac
  done <<< "$mains"
  [ -n "$best" ] && printf '%s' "$root"
}

# A cockpit window open on this machine: omac serve touches cockpit.PORT.beat
# each second while one of its pages from here listens (packages/cockpit/core/server.ts).
cockpit_open() {
  local port beat
  serve_running && read -r _ port _ < "$(serve_listen_file)" \
    && beat=$(file_mtime "$(state_file "cockpit.$port.beat")") && [ $(( $(date +%s) - beat )) -le 3 ]
}

# What the open cockpit shows next: VIEW, CARD (omac serve passes it on).
cockpit_ask() { printf '%s\n%s\n' "$1" "${2:-}" > "$(state_file cockpit.view)"; }

# The open cockpit window brought forward, on Linux by Omarchy's launcher,
# which focuses the one it opened.
cockpit_raise() {
  on_linux && command -v omarchy-launch-or-focus-webapp >/dev/null 2>&1 && linux_open_app "$(cat "$(serve_url_file)")"
  return 0
}

# The cockpit, its inbox or its backlog: the cockpit window already open
# shows it and comes forward; only when there is none, a new one, the view in
# its address (#view=).
dashboard_browser() {
  local view="" url
  case "${1:-}" in --inbox) view=inbox ;; --issues) view=backlog ;; esac
  if cockpit_open; then
    [ -n "$view" ] && cockpit_ask "$view"
    cockpit_raise
    return 0
  fi
  url=$(cat "$(serve_url_file)")
  [ -n "$view" ] && url="$url&view=$view"
  if on_linux; then linux_open_app "$url"; else mac_open_app "$url"; fi
}

cmd_dashboard() {
  omac_path
  local mode="${1:-}" root bin
  case "$mode" in
    -h|--help)
      echo "usage: omac dashboard [--select CARD | --issues ROOT | --act board VALUE | --act core BODY VALUE]"
      echo "  --act board VALUE   run a cockpit verb, VALUE being \$'verb\\t…' (tab-separated), as the cockpit does"
      echo "  --act core BODY VALUE  post the verb to the Core ({verb, args}), as the cockpit does; VALUE runs here without omac serve"
      return 0 ;;
    --act)
      [ "${2:-}" != core ] || { [ -n "${3:-}" ] && [ -n "${4:-}" ] || { echo "omac dashboard: use --act core BODY VALUE" >&2; return 1; }; board_core_act "$3" "$4"; return; }
      [ "${2:-}" = board ] && [ -n "${3:-}" ] || { echo "omac dashboard: use --act board VALUE" >&2; return 1; }
      board_act "$3"
      return ;;
    --create)
      # --create ROOT TITLE BODY_FILE: the issue as written; prints its number.
      local number
      root="${2:-}"
      [ -d "$root" ] && [ -n "${3:-}" ] && [ -f "${4:-}" ] || { echo "omac dashboard: use --create ROOT TITLE BODY_FILE" >&2; return 1; }
      command -v gh >/dev/null 2>&1 || { echo "The GitHub CLI is not installed (gh)" >&2; return 1; }
      project_load "$root"
      number=$(issue_create "$3" "$(cat "$4")") || return 1
      printf '%s\n' "$number"
      return ;;
    --attach)
      # --attach ROOT FILE NAME: FILE kept on GitHub; prints the Markdown that shows it.
      root="${2:-}"
      [ -d "$root" ] && [ -f "${3:-}" ] || { echo "omac dashboard: use --attach ROOT FILE NAME" >&2; return 1; }
      command -v gh >/dev/null 2>&1 || { echo "The GitHub CLI is not installed (gh)" >&2; return 1; }
      project_load "$root"
      issue_attach "$3" "${4:-}"
      return ;;
    --draft)
      # --draft ROOT IDEA_FILE: the agent's draft (title line, blank, body) on
      # stdout; fails when the agent wrote nothing of its own.
      local idea draft out
      root="${2:-}"
      [ -d "$root" ] && [ -f "${3:-}" ] || { echo "omac dashboard: use --draft ROOT IDEA_FILE" >&2; return 1; }
      project_load "$root"
      idea=$(cat "$3")
      draft=$(issue_draft "$idea") && [ -f "$draft" ] || { echo "The draft could not be written" >&2; return 1; }
      out=$(cat "$draft"); rm -f "$draft"
      [ -n "$out" ] && [ "$out" != "$idea" ] || { echo "The AI wrote no draft: is claude (OMAC_DRAFT_CMD) installed and signed in?" >&2; return 1; }
      printf '%s\n' "$out"
      return ;;
    # The Projects view (⌘,): packages/code/lib/projectconf.sh.
    --project-repo) shift; project_conf_repo "$@"; return ;;
    --project-save) shift; project_conf_save "$@"; set -- $?; state_projects; return "$1" ;;
    --project-remove) project_conf_remove "${2:-}"; set -- $?; state_projects; return "$1" ;;
    --project-branches) project_conf_branches "${2:-}"; return ;;
    --project-owners) project_conf_owners "${2:-}"; return ;;
    --project-repos) project_conf_repos "${2:-}" "${3:-}"; return ;;
    --project-clone) project_conf_clone "${2:-}"; set -- $?; state_projects; return "$1" ;;
    # --project-create OWNER NAME private|public: the brief on stdin.
    --project-create) project_conf_create "${2:-}" "${3:-}" "${4:-}"; set -- $?; state_projects; return "$1" ;;
    # --project-export PATH: its config as a file; --project-import PATH: one from stdin (#1388).
    --project-export) project_config_export "${2:-}"; return ;;
    --project-import) project_config_import "${2:-}"; set -- $?; state_projects; return "$1" ;;
    # --project-env PATH: its .env* files; --project-env-read PATH FILE: one on
    # stdout; --project-env-write PATH FILE [new]: one from stdin;
    # --project-env-from-example PATH FILE EXAMPLE: a new FILE from EXAMPLE;
    # --project-env-set PATH FILE KEY: KEY in FILE from stdin (a secret).
    --project-env) project_conf_envs "${2:-}"; return ;;
    --project-env-read) project_conf_env_read "${2:-}" "${3:-}"; return ;;
    --project-env-write) project_conf_env_write "${2:-}" "${3:-}" "${4:-}"; return ;;
    --project-env-from-example) project_conf_env_from_example "${2:-}" "${3:-}" "${4:-}"; return ;;
    # --project-docs PATH: its Markdown files; --project-doc-read PATH FILE: one on stdout.
    --project-docs) project_conf_docs "${2:-}"; return ;;
    --project-doc-read) project_conf_doc_read "${2:-}" "${3:-}"; return ;;
    --project-env-set) project_conf_env_set "${2:-}" "${3:-}" "${4:-}"; return ;;
    # --issues [ROOT]: the backlog; --inbox: the agents waiting on you, the longest first.
    ''|--select|--focus|--tab|--issues|--settings|--inbox) ;;
    *) echo "omac dashboard: use [--select CARD | --issues ROOT]" >&2; return 1 ;;
  esac
  # --select CARD follows an action: the card in the cockpit open on this
  # machine, nothing opened or brought forward, nothing at all without one.
  # --focus [CARD], a notification clicked (notify): that window comes forward.
  if [ "$mode" = --select ] || [ "$mode" = --focus ]; then
    cockpit_open || return 0
    [ -n "${2:-}" ] && cockpit_ask "" "$2"
    [ "$mode" = --focus ] && cockpit_raise
    return 0
  fi
  # The cockpit is omac serve's, as an app window.
  serve_running || "$OMAC_HOME/bin/omac" serve --start >/dev/null || return 1
  dashboard_browser "$mode"
  on_linux && ! linux_desktop && serve_show_url
  return 0
}
