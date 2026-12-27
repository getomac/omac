# shellcheck shell=bash
# omac — The agents' CLI versions: the one installed, the latest published, how
# it was installed and the command that updates it. Sourced by bin/omac.
# omac doctor lists them, omac watch checks them once a day (agents.json,
# update.json's `agents`) and the cockpit's update badge updates one
# (`agent-update`, packages/code/lib/board.sh). The command run is never taken from the page:
# it is derived here from where the agent's binary lives.

# What OMAC depends on (hooks, transcript format, the stream-json protocol of
# packages/agents/lib/stream.ts: --permission-prompt-tool stdio, control requests): below it, omac
# doctor fails, the cockpit says so and no agent starts. Bump it when OMAC starts to
# need a newer Claude Code (CONTRIBUTING.md).
OMAC_MIN_CLAUDE="${OMAC_MIN_CLAUDE:-2.1.306}"

agents_cache_file() { state_file agents.json; }

agents_label() {
  case "$1" in
    claude) printf 'Claude Code' ;;
    codex) printf 'Codex' ;;
    *) printf '%s' "$1" ;;
  esac
}

agents_min() {
  case "$1" in
    claude) printf '%s' "$OMAC_MIN_CLAUDE" ;;
  esac
}

agents_npm_package() {
  case "$1" in
    claude) printf '@anthropic-ai/claude-code' ;;
    codex) printf '@openai/codex' ;;
  esac
}

# The first x.y.z in what `agent --version` printed.
agents_version_parse() { printf '%s\n' "$1" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1; }

# -1, 0 or 1: A older than, as old as, or newer than B (dotted numbers).
agents_version_cmp() {
  local a="$1" b="$2" x y
  while [ -n "$a$b" ]; do
    x="${a%%.*}"; y="${b%%.*}"
    case "$a" in *.*) a="${a#*.}" ;; *) a="" ;; esac
    case "$b" in *.*) b="${b#*.}" ;; *) b="" ;; esac
    x="${x//[!0-9]/}"; y="${y//[!0-9]/}"
    x=$((10#${x:-0})); y=$((10#${y:-0}))
    [ "$x" -lt "$y" ] && { echo -1; return; }
    [ "$x" -gt "$y" ] && { echo 1; return; }
  done
  echo 0
}

# The file a command name finally points at, symlinks followed.
agents_resolve() {
  local path="$1" target hops=0
  while [ -L "$path" ] && [ "$hops" -lt 10 ]; do
    target=$(readlink "$path") || break
    case "$target" in /*) path="$target" ;; *) path="$(dirname "$path")/$target" ;; esac
    hops=$((hops + 1))
  done
  printf '%s' "$path"
}

# brew-cask, brew, native (the vendor's installer), npm, mise or other, from
# the resolved path of the agent's binary.
agents_method() {
  case "$2" in
    */Caskroom/*) echo brew-cask ;;
    */Cellar/*) echo brew ;;
    */node_modules/*) echo npm ;;
    */mise/installs/*) echo mise ;;
    */.local/share/claude/*|*/.claude/local/*) echo native ;;
    *) echo other ;;
  esac
}

# The same from the path `command -v` gave: a mise shim resolves to mise's own
# binary, so it is recognised before the symlinks are followed.
agents_method_for() {
  case "$2" in
    */mise/shims/*) echo mise ;;
    *) agents_method "$1" "$(agents_resolve "$2")" ;;
  esac
}

agents_method_label() {
  case "$1" in
    brew-cask) printf 'Homebrew cask' ;;
    brew) printf 'Homebrew' ;;
    native) printf 'native installer' ;;
    npm) printf 'npm' ;;
    mise) printf 'mise' ;;
    *) printf 'unknown method' ;;
  esac
}

# The command that updates AGENT installed with METHOD; nothing when none is known.
agents_update_command() {
  local agent="$1" method="$2" brew_name="$1" package
  package=$(agents_npm_package "$agent")
  case "$agent" in claude) brew_name=claude-code ;; esac
  case "$method" in
    brew-cask) printf 'brew upgrade --cask %s' "$brew_name" ;;
    brew) printf 'brew upgrade %s' "$brew_name" ;;
    native) case "$agent" in claude) printf '%s update' "$agent" ;; esac ;;
    npm) [ -n "$package" ] && printf 'npm install -g %s@latest' "$package" ;;
    mise) printf 'mise upgrade %s' "$agent" ;;
  esac
}

# One agent's JSON entry: name, label, current, latest ("" when unknown),
# method, command, min, behind, below_min.
agents_entry() {
  local agent="$1" current="$2" latest="$3" method="$4" min behind=false below=false
  min=$(agents_min "$agent")
  [ -n "$latest" ] && [ -n "$current" ] && [ "$(agents_version_cmp "$current" "$latest")" = -1 ] && behind=true
  [ -n "$min" ] && [ -n "$current" ] && [ "$(agents_version_cmp "$current" "$min")" = -1 ] && below=true
  jq -n -c --arg name "$agent" --arg label "$(agents_label "$agent")" --arg current "$current" \
    --arg latest "$latest" --arg method "$method" --arg command "$(agents_update_command "$agent" "$method")" \
    --arg min "$min" --argjson behind "$behind" --argjson below "$below" \
    '{name: $name, label: $label, current: $current, latest: $latest, method: $method, command: $command,
      min: $min, behind: $behind, below_min: $below}'
}

# The latest published version: what Homebrew offers for a brew install (it
# lags the vendor, and brew upgrade cannot give more), else the npm registry's.
agents_latest() {
  local agent="$1" method="$2" package
  case "$method" in
    brew-cask|brew)
      command -v brew >/dev/null 2>&1 || return 0
      local name="$agent" kind=formula
      case "$agent" in claude) name=claude-code ;; esac
      [ "$method" = brew-cask ] && kind=cask
      brew info "--$kind" --json=v2 "$name" 2>/dev/null \
        | jq -r '(.casks[0].version // .formulae[0].versions.stable // empty)' 2>/dev/null | sed 's/,.*//' ;;
    *)
      package=$(agents_npm_package "$agent")
      [ -n "$package" ] || return 0
      curl -fsS -m 8 "https://registry.npmjs.org/$package/latest" 2>/dev/null | jq -r '.version // empty' 2>/dev/null ;;
  esac
}

# AGENT's entry, read on this machine; no latest with an offline second argument.
agents_probe() {
  local agent="$1" path current method latest=""
  path=$(command -v "$agent" 2>/dev/null) || return 1
  current=$(agents_version_parse "$("$agent" --version 2>/dev/null </dev/null)")
  method=$(agents_method_for "$agent" "$path")
  [ -n "$current" ] && [ "${2:-}" != offline ] && latest=$(agents_latest "$agent" "$method")
  agents_entry "$agent" "$current" "$latest" "$method"
}

agents_installed() {
  local a
  for a in ${OMAC_AGENTS:-claude codex}; do
    command -v "$a" >/dev/null 2>&1 && printf '%s\n' "$a"
  done
  return 0
}

agents_probe_all() {
  local a
  while IFS= read -r a; do agents_probe "$a" "$@"; done < <(agents_installed) | jq -s -c '.'
}

# The cache omac watch keeps, only those that need an update: behind or too old.
agents_pending() {
  jq -c 'map(select(.behind or .below_min))' "$(agents_cache_file)" 2>/dev/null || echo '[]'
}

# update.json carries the agents list as the cache says it.
agents_publish() {
  local file base
  file=$(update_state_file)
  base=$(cat "$file" 2>/dev/null)
  [ -n "$base" ] || base='{"behind":0,"restart":0,"pending":[],"pulled":[],"head":""}'
  printf '%s\n' "$base" | jq -c --argjson agents "$(agents_pending)" '.agents = $agents' | state_write "$file" || true
}

agents_refresh() {
  agents_probe_all | state_write "$(agents_cache_file)" || true
  agents_publish
}

# omac watch, on every pass: the versions looked up once a day, in the
# background, and update.json refreshed when the cache moved.
AGENTS_SEEN=""
agents_tick() {
  local stamp now last sum
  stamp="$(state_file agents.fetched)"; now=$(date +%s); last=$(cat "$stamp" 2>/dev/null)
  case "$last" in ''|*[!0-9]*) last=0 ;; esac
  if [ $((now - last)) -ge 86400 ]; then
    printf '%s\n' "$now" > "$stamp"
    ( agents_refresh >/dev/null 2>&1 ) </dev/null &
  fi
  sum=$(cksum < "$(agents_cache_file)" 2>/dev/null)
  [ "$sum" = "$AGENTS_SEEN" ] && return 0
  AGENTS_SEEN="$sum"
  agents_publish
  return 0
}

# Updates AGENT with the command detected for its install (never one given),
# then reads its version again.
agents_update() {
  local agent="$1" path before method command after entry
  agents_installed | grep -qx "$agent" || { echo "$agent is not an agent installed here"; return 1; }
  path=$(command -v "$agent")
  before=$(agents_version_parse "$("$agent" --version 2>/dev/null </dev/null)")
  method=$(agents_method_for "$agent" "$path")
  command=$(agents_update_command "$agent" "$method")
  [ -n "$command" ] || { echo "$(agents_label "$agent") was installed in a way OMAC does not know how to update"; return 1; }
  echo "$ $command"
  bash -c "$command" </dev/null 2>&1 || { echo "$command failed"; return 1; }
  entry=$(agents_probe "$agent")
  after=$(printf '%s' "$entry" | jq -r .current)
  agents_refresh
  echo "$(agents_label "$agent") ${before:-?} → ${after:-?}. Agents already running keep their version until restarted."
  if [ "$(printf '%s' "$entry" | jq -r '.behind or .below_min')" = true ]; then
    case "$method" in
      brew|brew-cask) echo "$(agents_label "$agent") is still behind: Homebrew's index may lag, try brew update" ;;
      *) echo "$(agents_label "$agent") still reports ${after:-?}, $(printf '%s' "$entry" | jq -r .latest) is out: restart the shell or check $command" ;;
    esac
    return 1
  fi
  return 0
}

cmd_agents() {
  local entry
  case "${1:-}" in
    --json) agents_probe_all ;;
    --refresh) agents_refresh; agents_pending ;;
    --update) [ -n "${2:-}" ] || { echo "usage: omac agents --update AGENT" >&2; return 1; }; agents_update "$2" ;;
    "")
      while IFS= read -r entry; do
        printf '%s\n' "$entry" | jq -r '"\(.label)\t\(.current)\t\(.latest // "?")\t\(.method)\t\(.command)"'
      done < <(agents_probe_all | jq -c '.[]') | tsv_table ;;
    *) echo "usage: omac agents [--json|--refresh|--update AGENT]" >&2; return 1 ;;
  esac
}

# The skills directory of AGENT's CLI, empty when it reads no skills. For
# claude, $2 is the Claude config folder of a project's own account (see
# claude_accounts); without it, the default account's.
skill_dir_for() {
  case "$1" in
    claude) printf '%s/skills' "${2:-$HOME/.claude}" ;;
  esac
}

skill_source() { printf '%s' "$OMAC_HOME/skills/omac"; }

# unsupported, installed (our link), foreign (an omac that is not our link)
# or missing, in the skills directory of AGENT (and its account folder $2).
skill_state() {
  local dir link
  dir=$(skill_dir_for "$1" "${2:-}")
  [ -n "$dir" ] || { echo unsupported; return 0; }
  link="$dir/omac"
  if [ -L "$link" ] && [ "$(cd "$link" 2>/dev/null && pwd -P)" = "$(cd "$(skill_source)" 2>/dev/null && pwd -P)" ]; then echo installed
  elif [ -e "$link" ] || [ -L "$link" ]; then echo foreign
  else echo missing
  fi
}

skill_install() {
  local agent="$1" folder="${2:-}" dir label="$1"
  [ -z "$folder" ] || label="$agent ($(short_path "$folder"))"
  case "$(skill_state "$agent" "$folder")" in
    missing)
      dir=$(skill_dir_for "$agent" "$folder")
      mkdir -p "$dir" && ln -s "$(skill_source)" "$dir/omac" && echo "$label: skill installed in $dir/omac" ;;
    installed) echo "$label: skill already installed" ;;
    foreign) echo "$label: $(skill_dir_for "$agent" "$folder")/omac exists and is not OMAC's link, left alone"; return 1 ;;
    *) echo "$label: skill not supported" ;;
  esac
}

skill_uninstall() {
  local agent="$1" folder="${2:-}" label="$1"
  [ -z "$folder" ] || label="$agent ($(short_path "$folder"))"
  [ "$(skill_state "$agent" "$folder")" = installed ] || return 0
  rm -f "$(skill_dir_for "$agent" "$folder")/omac" && echo "$label: skill removed"
}

# The Claude config folders of the projects' own accounts, one per line, after the agent's default.
skill_folders() {
  local id dir
  printf '\n'
  [ "$1" = claude ] || return 0
  while IFS=$'\t' read -r id dir; do [ -z "$dir" ] || printf '%s\n' "$dir"; done < <(claude_accounts)
}

cmd_skill() {
  local action="${1:-}" agent folder failed=0
  case "$action" in
    ""|--install|--uninstall) ;;
    *) echo "usage: omac skill [--install|--uninstall]" >&2; return 1 ;;
  esac
  while IFS= read -r agent; do
    while IFS= read -r folder; do
      case "$action" in
        --install) [ "$(skill_state "$agent" "$folder")" = unsupported ] || skill_install "$agent" "$folder" || failed=1 ;;
        --uninstall) skill_uninstall "$agent" "$folder" ;;
        *) printf '%s\t%s\n' "$agent${folder:+ ($(short_path "$folder"))}" "$(skill_state "$agent" "$folder")" ;;
      esac
    done < <(skill_folders "$agent")
  done < <(agents_installed)
  return "$failed"
}
