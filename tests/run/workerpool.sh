# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/workerpool/ (#1813), a worker's pool aligned on the Core's.
#
#   workerpool/NAME.env  SCENARIO (empty, uptodate, behind, handmade, plugin-fails, mac): a Core's home (two plugins, a folder skill, a hub of skills cloned from a local
#                        repository, omac's skill) read by omac pool manifest, and a worker's home aligned on it by
#                        omac worker pool, with fake claude and gh, and a git that notes what it fetches, on PATH. The
#                        HTTP between them is left out: the manifest and the folder skills are handed over as the routes would.
#                        What the fixture prints: the calls, the worker's skills, its pool.json.
# shellcheck disable=SC1090,SC2016,SC2034

# The fake CLIs: each call noted in $CALLS. claude writes what a plugin install writes; FAIL_PLUGIN fails to install.
workerpool_bin() {
  local bin="$1" git
  git=$(type -P git)
  mkdir -p "$bin"
  cat > "$bin/claude" <<'SH'
#!/bin/sh
echo "claude $* (${CLAUDE_CONFIG_DIR#"$HOME"/})" >> "$CALLS"
dir="$CLAUDE_CONFIG_DIR/plugins"; mkdir -p "$dir"
case "$1 $2 $3" in
  "plugin marketplace add") [ -f "$dir/known_marketplaces.json" ] || echo '{}' > "$dir/known_marketplaces.json"
    jq '. + {official: {source: {source: "github", repo: "anthropics/claude-plugins-official"}}}' "$dir/known_marketplaces.json" > "$dir/m" && mv "$dir/m" "$dir/known_marketplaces.json" ;;
  "plugin install "*) [ "$3" != "$FAIL_PLUGIN" ] || { echo "Error: plugin $3 not found in marketplace official"; exit 1; }
    [ -f "$dir/installed_plugins.json" ] || echo '{"version":2,"plugins":{}}' > "$dir/installed_plugins.json"
    jq --arg id "$3" '.plugins[$id] = [{scope: "user"}]' "$dir/installed_plugins.json" > "$dir/i" && mv "$dir/i" "$dir/installed_plugins.json" ;;
esac
SH
  cat > "$bin/gh" <<SH
#!/bin/sh
echo "gh \$*" >> "\$CALLS"
[ "\$1 \$2" = "repo clone" ] || exit 1
$git clone -q "\$HUB_SOURCE" "\$4" && $git -C "\$4" remote set-url origin "https://github.com/\$3.git"
SH
  cat > "$bin/git" <<SH
#!/bin/sh
case " \$* " in *" clone "*|*" fetch "*|*" merge "*) echo "git \$*" | sed "s#\$HOME#~#g" >> "\$CALLS" ;; esac
case " \$* " in *" fetch "*) exec $git "\$@" "\$HUB_SOURCE" ;; esac
exec $git "\$@"
SH
  chmod +x "$bin/claude" "$bin/gh" "$bin/git"
}

# The Core's home: plugins in its default account, impeccable a folder, audit-tracking from the hub, omac's skill.
workerpool_core() {
  local core="$1"
  mkdir -p "$core/.claude/plugins" "$core/.claude/skills/impeccable/scripts" "$core/hub"
  echo '{"version":2,"plugins":{"frontend-design@official":[{"scope":"user"}],"broken@official":[{"scope":"user"}]}}' > "$core/.claude/plugins/installed_plugins.json"
  echo '{"official":{"source":{"source":"github","repo":"anthropics/claude-plugins-official"}}}' > "$core/.claude/plugins/known_marketplaces.json"
  echo impeccable > "$core/.claude/skills/impeccable/SKILL.md"
  echo 'echo run' > "$core/.claude/skills/impeccable/scripts/run.sh"
  git init -q "$HUB_SOURCE" && mkdir -p "$HUB_SOURCE/audit-tracking" && echo audit > "$HUB_SOURCE/audit-tracking/SKILL.md"
  git -C "$HUB_SOURCE" add -A && git -C "$HUB_SOURCE" commit -qm hub
  git clone -q "$HUB_SOURCE" "$core/hub/acme-skill-hub"
  git -C "$core/hub/acme-skill-hub" remote set-url origin https://github.com/Acme-Agency/acme-skill-hub.git
  ln -s "$core/hub/acme-skill-hub/audit-tracking" "$core/.claude/skills/audit-tracking"
  ln -s "$OMAC_HOME/skills/omac" "$core/.claude/skills/omac"
}

workerpool_paths() { sed "s#$HOME#~#g; s#$OMAC_HOME#OMAC_HOME#g; s#$WORKERPOOL_ROOT#ROOT#g; s/[0-9a-f]\{40\}/COMMIT/g"; }

# The worker's skills: each entry, a link with its target, a folder with its SKILL.md.
workerpool_skills() {
  local entry
  for entry in "$HOME/.claude/skills/"*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    if [ -L "$entry" ]; then printf '%s -> %s\n' "${entry##*/}" "$(readlink "$entry")"
    else printf '%s: %s\n' "${entry##*/}" "$(cat "$entry/SKILL.md")"; fi
  done | workerpool_paths
}

workerpool_align() {
  : > "$CALLS"
  echo "> omac worker pool"
  worker_pool_align | workerpool_paths
  echo "calls:"; sed 's/^/  /' "$CALLS" | workerpool_paths
}

run_workerpool() {
  (
    SCENARIO=""
    . "$1"
    local home core
    home=$(mktemp -d)
    WORKERPOOL_ROOT="$home"
    OMAC_HOME="$home/omac"; HOME="$home/worker"; XDG_STATE_HOME="$home/state"; XDG_DATA_HOME=""; CALLS="$home/calls"; HUB_SOURCE="$home/hub-source"
    core="$home/core"
    mkdir -p "$HOME" "$OMAC_HOME/skills/omac" "$OMAC_HOME/bin"
    echo omac > "$OMAC_HOME/skills/omac/SKILL.md"
    fixture_core "$OMAC_HOME"
    : > "$OMAC_HOME/config.sh"
    export OMAC_HOME HOME XDG_STATE_HOME CALLS HUB_SOURCE FAIL_PLUGIN=""
    unset CLAUDE_CONFIG_DIR OMAC_AGENT_POOL XDG_DATA_HOME
    [ "$SCENARIO" != mac ] || export OMAC_PLATFORM=Darwin
    workerpool_core "$core"
    WORKERPOOL_MANIFEST=$(HOME="$core" OMAC_CLAUDE_SHARED_DIR="$core/.claude-shared" pool_manifest)
    workerpool_bin "$home/bin"
    PATH="$home/bin:$PATH"
    worker_pool_manifest() { printf '%s\n' "$WORKERPOOL_MANIFEST"; }
    worker_pool_skill() { cp -R "$core/.claude/skills/$1" "$2"; }
    claude_accounts() { printf 'claude\t\n'; }
    echo "core's pool: $(jq -c '{plugins: [.plugins[].id], repos: [.repos[] | "\(.name) \(.url)"], folders: [.folders[].name], omac}' <<< "$WORKERPOOL_MANIFEST")"
    case "$SCENARIO" in
      empty|mac) workerpool_align ;;
      uptodate) worker_pool_align >/dev/null; workerpool_align ;;
      handmade)
        mkdir -p "$HOME/.claude/skills/impeccable"; echo "mine, by hand" > "$HOME/.claude/skills/impeccable/SKILL.md"
        workerpool_align ;;
      plugin-fails) FAIL_PLUGIN=broken@official workerpool_align ;;
      behind)
        worker_pool_align >/dev/null
        echo more > "$HUB_SOURCE/audit-tracking/more.md"; git -C "$HUB_SOURCE" add -A; git -C "$HUB_SOURCE" commit -qm more
        git -C "$core/hub/acme-skill-hub" pull -q "$HUB_SOURCE" HEAD
        WORKERPOOL_MANIFEST=$(HOME="$core" OMAC_CLAUDE_SHARED_DIR="$core/.claude-shared" pool_manifest)
        workerpool_align
        echo "the hub has the new file: $([ -f "$HOME/.local/share/acme-skill-hub/audit-tracking/more.md" ] && echo yes || echo no)" ;;
    esac
    echo "skills:"; workerpool_skills | sed 's/^/  /'
    echo "pool.json: $(jq -c 'del(.at)' "$(worker_pool_file)" | workerpool_paths)"
    echo "inventory pool: $(worker_pool_status | jq -c '.state')"
    rm -rf "$home"
  )
}
