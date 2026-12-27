# shellcheck shell=bash
# omac — the free session (docs/FREE-SESSION.md): an agent started in a project on a prompt alone, in a
# worktree detached on the base where it makes its own branch; in a folder project without a repo, in a subfolder of
# its own (project_session_dir), the project's folder given to its agent too (#1466). Its brief is the prompt and nothing else;
# omac neither delivers it nor enrolls it anywhere (start-mode free, read by sess_free).

# The slug of a free session from the first line of its prompt ($1): 20 characters at most, cut at a word.
free_slug() {
  local slug
  slug=$(printf '%s\n' "$1" | grep -m1 -v '^[[:space:]]*$')
  slug=$(printf '%s' "$slug" | iconv -f UTF-8 -t ASCII//TRANSLIT 2>/dev/null || printf '%s' "$slug")
  slug=$(printf '%s' "$slug" | tr -d "'\"^\`~?" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-' | sed -E 's/^-+//')
  [ "${#slug}" -gt 20 ] && { slug="${slug:0:21}"; case "$slug" in *-*) slug="${slug%-*}" ;; *) slug="${slug:0:20}" ;; esac; }
  slug=$(printf '%s' "$slug" | sed -E 's/-+$//')
  printf '%s' "${slug:-session}"
}

# free_start ROOT PROMPT_FILE [AGENT [ENV [METIER [MODEL]]]]: the free session of project ROOT, started on the prompt in
# PROMPT_FILE: a worktree detached on origin/<base>, its .env files and install, start-mode free, then the
# agent launched on a brief that is the prompt alone, the environment brought up behind it without holding
# it. AGENT and ENV, empty or -: the project's choice (free_env_pick). METIER, empty or -: none; else the metier of
# packages/code/core/metiers.ts: its prompt before the request (prompt metier), its model, its connectors as
# they are (kv agent-connectors, #1490). MODEL, empty or -: the metier's model, else the project's; a metier's
# own model wins over it. No budget, no loop, no issue. Prints the worktree.
free_start() {
  local root="$1" prompt_file="$2" agent="${3:-}" env="${4:-}" metier="${5:-}" model="${6:-}" stack=bg prompt slug name base path file title
  local metier_json="" metier_model
  [ "$model" = - ] && model=""
  [ "$agent" = - ] && agent=""
  [ "$env" = - ] && env=""
  [ "$metier" = - ] && metier=""
  [ "$env" = none ] && { env=""; stack=off; }
  [ -d "$root" ] || { echo "No checkout at $root"; return 1; }
  [ -f "$prompt_file" ] || { echo "No prompt file at $prompt_file"; return 1; }
  prompt=$(cat "$prompt_file")
  [ -n "$(printf '%s' "$prompt" | tr -d '[:space:]')" ] || { echo "Empty prompt: nothing started"; return 1; }
  project_load "$root"
  root="$PROJECT_ROOT"
  PROJECT_TITLE="$PROJECT_LABEL › free session"
  PROJECT_AGENT_TEMPLATE=""
  project_has_repo "$root" || { env=local; stack=off; }
  [ -n "$env" ] || [ "${PROJECT_START_ENV:-}" != none ] || stack=off
  [ -n "$env" ] || env=$(free_env_pick) || { printf '%s\n' "$env"; return 1; }
  case "$env" in local) ;; *) grep -qxF -- "$env" <<< "$(project_envs)" || { echo "Unknown environment $env for $PROJECT_LABEL"; return 1; } ;; esac
  [ -n "$agent" ] || agent=$(project_agent_pick) || return 1
  project_agent_known "$agent" || { echo "Unknown agent $agent for $PROJECT_LABEL"; return 1; }
  if [ -n "$metier" ]; then
    metier_json=$(metiers_node show "$root" "$metier" 2>&1) \
      || { printf '%s\n' "$metier_json" | grep -v '^[[:space:]]*$' | tail -n 1; return 1; }
  fi
  slug=$(free_slug "$prompt")
  name="free-$slug-$(od -An -N2 -tx1 /dev/urandom | tr -d ' \n')"
  if project_has_repo "$root"; then
    git -C "$root" fetch -q origin 2>/dev/null
    base=$(project_base "$root")
    path=$(sess_worktree_create_detached "$root" "$name" "$base") || { echo "Could not create the worktree of the free session"; return 1; }
  else
    path=$(project_session_dir "$root" "$name")
    mkdir -p "$path" || { echo "Could not create the folder of the free session"; return 1; }
  fi
  path=$(project_realpath "$path")
  [ -d "$path" ] && [ "$(project_root_of "$path")" = "$root" ] \
    || { echo "$(short_path "$path") is not a worktree of $PROJECT_LABEL: nothing started"; return 1; }
  ! project_has_repo "$root" || worktree_prepare "$root" "$path"
  project_load "$path"
  PROJECT_TITLE="$PROJECT_LABEL › free session"
  if [ "$agent" = codex ]; then
    local choice dir=""
    if choice=$(pool_pick "$root" codex); then IFS='|' read -r agent dir _ <<< "$choice"
    elif [ "${choice%%|*}" = exhausted ]; then echo "No available Codex account in the pool"; return 1; fi
    project_account_set "codex:$dir"
    project_task_account_apply
  fi
  project_kv_set start-mode free
  project_kv_set start-at "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  title=$(printf '%s\n' "$prompt" | grep -m1 -v '^[[:space:]]*$' | tr '\t' ' ')
  project_kv_set free-title "$title"
  project_stack_wait_set "$stack"
  agent_start_mark "$path" "" "$title" "" "$env" "$agent" free
  file="$(project_state prompts)"; mkdir -p "$file"; file="$file/$(project_id "$root")-$name.md"
  if [ -n "$metier_json" ]; then
    free_metier_brief "$metier_json" "$prompt" > "$file" || { echo "Could not write the brief of the free session"; return 1; }
    project_kv_set metier "$metier"
    project_kv_set agent-connectors "$(jq -r '.connectors | if length == 0 then "-" else join(" ") end' <<< "$metier_json")"
    metier_model=$(jq -r '.model // ""' <<< "$metier_json")
    project_claude_model_set "${metier_model:-$model}"
  else
    cp "$prompt_file" "$file" || { echo "Could not write the brief of the free session"; return 1; }
    [ -z "$model" ] || project_claude_model_set "$model"
  fi
  if [ "$agent" = claude ]; then project_claude_flow_set free; else project_claude_flow_set ""; fi
  project_env_set "$env"
  project_agent_set "$agent"
  PROJECT_AGENT_NAME="$(project_agent_slug "${PROJECT_AGENT_LABEL:-$PROJECT_LABEL}")-free-$slug"
  PROJECT_AGENT="$agent"; PROJECT_AGENT_MODE=prompt; PROJECT_AGENT_PROMPT="$file"; PROJECT_AGENT_FLOW=free
  project_launch "$env" "" || return 1
  printf '%s\n' "$path"
}

# The environment of a free session whose start names none: from the cockpit or on a terminal, project_env_pick (a
# menu on the terminal); without either, nothing to choose on, the project's default environment, else its last one,
# else local (project_start_env).
free_env_pick() {
  local env
  omac_board || [ -t 0 ] || { project_start_env; return 0; }
  env=$(OMAC_START_ENV="" project_env_pick task)
  [ -n "$env" ] || { echo "No environment chosen for $PROJECT_LABEL: nothing started"; return 1; }
  printf '%s' "$env"
}

# The brief of a free session on a metier (prompt metier): the metier's prompt, its skills, its connectors (from the JSON of metiers.ts show, $1), then the request ($2), last as it comes from outside.
free_metier_brief() {
  local json="$1" list
  list='if length == 0 then "none" else join(", ") end'
  prompt_render metier "metier=$(jq -r .prompt <<< "$json")" \
    "skills=$(jq -r ".skills | $list" <<< "$json")" \
    "connectors=$(jq -r ".connectors | $list" <<< "$json")" \
    "request=$2"
}

# omac free ROOT "prompt" [--agent A] [--env E] [--metier M]: a free session started from the shell.
cmd_free() {
  local root="" prompt="" agent="" env="" metier="" repo="" file rc
  while [ $# -gt 0 ]; do
    case "$1" in
      --agent) agent="${2:-}"; shift 2 || break ;;
      --repo) repo="${2:-}"; shift 2 || break ;;
      --env) env="${2:-}"; shift 2 || break ;;
      --metier) metier="${2:-}"; shift 2 || break ;;
      -h|--help) echo 'usage: omac free ROOT "prompt" [--agent A] [--env E] [--metier M] [--repo ROLE]'; return 0 ;;
      *) if [ -z "$root" ]; then root="$1"; elif [ -z "$prompt" ]; then prompt="$1"; else echo "omac free: one prompt, quoted" >&2; return 1; fi; shift ;;
    esac
  done
  [ -n "$root" ] && [ -n "$prompt" ] || { echo 'usage: omac free ROOT "prompt" [--agent A] [--env E] [--metier M] [--repo ROLE]' >&2; return 1; }
  root=$(project_realpath "$root")
  if [ -n "$repo" ]; then
    root=$(jq -nc --arg root "$root" --arg repo "$repo" '{root: $root, repo: $repo}' | core_node projectResources.ts "$(state_dir)" checkout) \
      || { printf '%s\n' "$root" >&2; return 1; }
  fi
  file=$(mktemp "${TMPDIR:-/tmp}/omac-free.XXXXXX") || return 1
  printf '%s\n' "$prompt" > "$file"
  free_start "$root" "$file" "$agent" "$env" "$metier"; rc=$?
  rm -f "$file"
  return "$rc"
}

# Whether the checkout at PATH is a free session (docs/FREE-SESSION.md): its start-mode kv says free. omac neither delivers it
# at its agent's stop, nor asks it a forced question, nor sends it its PR's needs, nor runs the loop on it.
sess_free() {
  [ "$(awk -F'\t' -v p="$1" '$1 == p { m = $2 } END { print m }' "$(project_state start-mode)" 2>/dev/null)" = free ]
}
