# shellcheck shell=bash
# omac — computer use in the background on a Mac, a worker or the one omac itself runs on (#1890, #2038, docs/WORKERS.md § 10):
# the Mac half of it. Cua Driver (MIT, trycua/cua) installed at the pinned OMAC_CUA_DRIVER_VERSION, its origin checked; its daemon started by the LaunchAgent
# com.trycua.cua-driver in bounded mode, on the manifest and policy the Core decides (packages/workers/core/computerUse.ts),
# laid here where no agent reads or writes them. A Stop is written here (the mark `stopped`) and unloads the daemon, which
# comes back neither after a crash nor at login, until Resume or Enable. The Core's orders are
# computer-use-install, -apply, -stop, -grant, -apps and -session (the Stop of one task's agent, #1918); each answers the
# driver's facts, which the worker's daemon sends at its next poll; omac's own Mac runs them in place (computerUseHere.ts) and
# reads the facts with computer-use-facts. Bash 3.2 and the Mac's BSD tools; every order is refused off a Mac.

PRIM_NAMES="${PRIM_NAMES:-} computer-use-install computer-use-apply computer-use-stop computer-use-grant computer-use-apps computer-use-session computer-use-facts"
PRIM_IDEMPOTENT="${PRIM_IDEMPOTENT:-} computer-use-install computer-use-apply computer-use-stop computer-use-grant computer-use-apps computer-use-session computer-use-facts"

# The label `cua-driver mcp` starts again when the daemon is down: the one omac writes, so that it never starts a daemon in
# the driver's standard mode, unbounded.
CU_LABEL=com.trycua.cua-driver
CU_MARK="written by omac (#1890)"
# The app the installer lays, as the driver's own sources name it (bundle.rs, RELEASE_BUNDLE_ID).
CU_BUNDLE_ID=com.trycua.driver

cu_on_mac() { ! on_linux; }
cu_app() { printf '%s' "${OMAC_CUA_DRIVER_APP:-/Applications/CuaDriver.app}"; }
cu_bin() { printf '%s/Contents/MacOS/cua-driver' "$(cu_app)"; }
cu_dir() { state_file computer-use; }
cu_plist() { printf '%s/Library/LaunchAgents/%s.plist' "$HOME" "$CU_LABEL"; }
cu_log() { printf '%s/Library/Logs/omac/cua-driver.log' "$HOME"; }
cu_service() { printf 'gui/%s/%s' "$(id -u)" "$CU_LABEL"; }
cu_stopped() { printf '%s/stopped' "$(cu_dir)"; }
cu_sessions_stopped() { printf '%s/sessions-stopped' "$(cu_dir)"; }
cu_verified() { [ -f "$(cu_dir)/signed" ]; }
cu_loaded() { launchctl print "$(cu_service)" >/dev/null 2>&1; }
cu_bundle_id() { /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist" 2>/dev/null; }

# The daemon unloaded and its LaunchAgent disabled, the plist kept: launchd starts it neither after a crash nor at login, and
# `cua-driver mcp` refuses an agent rather than open the app in its standard mode, unbounded (it does that only when no
# plist of that label is installed: cli.rs restart_managed_daemon_if_present, 0.76.7). Fails while it is still loaded.
cu_unload() {
  launchctl bootout "$(cu_service)" >/dev/null 2>&1
  launchctl disable "$(cu_service)" >/dev/null 2>&1
  ! cu_loaded
}
cu_xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

# A JSON flag of the driver's permissions status: the first of KEYS found anywhere, as true, false or null.
cu_permission() {
  jq -c --arg keys "$2" '
    [.. | objects | to_entries[] | select(.key as $k | ($keys | split(" ") | index($k)))
     | .value | if type == "boolean" then . elif type == "object" then (if has("granted") then .granted elif has("ok") then .ok elif has("allowed") then .allowed else null end)
       elif type == "string" then (. == "granted" or . == "authorized" or . == "allowed" or . == "ok") else null end]
    | map(select(. != null)) | if length > 0 then .[0] else null end' <<< "$1" 2>/dev/null || echo null
}

# What the cockpit shows of the driver on this machine: null off a Mac, else {macos, installed, version, signed, accessibility,
# screen, daemon} (daemon: running, expired when its manifest's time ran out, suspended while a Stop holds, down); signed
# only for an app this worker verified at its install. Each question to the driver is bounded in time.
worker_computer_use_facts() {
  local bin version="" perms="" status="" daemon=down installed=false signed=false
  cu_on_mac || { echo null; return 0; }
  bin=$(cu_bin)
  if [ -x "$bin" ]; then
    installed=true
    version=$(qa_timed 10 "$bin" --version 2>/dev/null </dev/null | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)
    perms=$(qa_timed 10 "$bin" permissions status --json 2>/dev/null </dev/null)
    # `status` answers in text (0.76.7 has no --json): « Cua Driver daemon is running », then its facts.
    status=$(qa_timed 10 "$bin" status 2>/dev/null </dev/null)
    if printf '%s' "$status" | grep -qi 'daemon is running'; then
      daemon=running
      printf '%s' "$status" | grep -qi expired && daemon=expired
      printf '%s' "$status" | grep -qi suspend && daemon=suspended
    fi
    cu_verified && signed=true
  fi
  [ -f "$(cu_stopped)" ] && daemon=suspended
  [ -n "$perms" ] || perms='{}'
  jq -nc --arg macos "$(sw_vers -productVersion 2>/dev/null)" --argjson installed "$installed" --arg version "$version" \
    --argjson signed "$signed" --arg daemon "$daemon" \
    --argjson accessibility "$(cu_permission "$perms" 'accessibility accessibility_granted')" \
    --argjson screen "$(cu_permission "$perms" 'screen_recording screenRecording screen_recording_granted')" \
    '{macos: $macos, installed: $installed, version: $version, signed: $signed, accessibility: $accessibility, screen: $screen, daemon: $daemon}'
}

# The inventory's part (OMAC_HOOKS_WORKER_INVENTORY): nothing off a Mac.
worker_inventory_computer_use() {
  cu_on_mac || return 0
  jq -nc --argjson facts "$(worker_computer_use_facts)" '{computerUse: $facts}'
}
OMAC_HOOKS_WORKER_INVENTORY="${OMAC_HOOKS_WORKER_INVENTORY:-} worker_inventory_computer_use"

# Who else has the driver's service on this Mac, which is one per macOS user (CU_LABEL): `omac` when this machine works for
# another omac (omac worker join) or its LaunchAgent runs on another omac's manifest, `program` when omac did not write it.
# Fails when nobody does. Asked by the Core on its own Mac only: a worker's orders are its Core's.
cu_held() {
  local plist
  plist=$(cu_plist)
  if worker_joined; then echo omac; return 0; fi
  [ -f "$plist" ] || return 1
  if ! grep -qF "$CU_MARK" "$plist"; then echo program; return 0; fi
  ! grep -qF "<string>$(cu_xml "$(cu_dir)/manifest.yaml")</string>" "$plist" || return 1
  echo omac
}

# An order of this Mac's own Core refused while another omac has the driver: 0, and why in PRIM_ERROR.
cu_refused_held() {
  [ "${OMAC_ORIGIN:-}" != worker ] && [ "$(cu_held)" = omac ] || return 1
  prim_refuse "the Cua Driver of this Mac belongs to another omac: set it there"
  return 0
}

# computer-use-facts: what the driver of omac's own Mac says, and who else has it (held). A read.
prim_computer_use_facts() {
  cu_on_mac || { prim_refuse "computer use runs on a Mac only"; return; }
  prim_done "$(jq -nc --argjson facts "$(worker_computer_use_facts)" --arg held "$(cu_held)" '{computerUse: ($facts + (if $held == "" then {} else {held: $held} end))}')"
}

cu_done() { prim_done "$(jq -nc --argjson facts "$(worker_computer_use_facts)" '{computerUse: $facts}')"; }

# The LaunchAgent of the bounded daemon, on the manifest and policy laid in DIR.
cu_plist_text() {
  local dir="$1"
  cat <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- $CU_MARK: Settings › Agents › Computer use changes it, not this file. -->
<plist version="1.0">
<dict>
  <key>Label</key><string>$CU_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$(cu_xml "$(cu_bin)")</string>
    <string>serve</string>
    <string>--permission-mode</string><string>bounded</string>
    <string>--capability-manifest</string><string>$(cu_xml "$dir/manifest.yaml")</string>
    <string>--approve-capability-manifest</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>CUA_DRIVER_POLICY_FILE</key><string>$(cu_xml "$dir/policy.yaml")</string>
    <key>CUA_DRIVER_RS_TELEMETRY_ENABLED</key><string>0</string>
    <key>CUA_TELEMETRY_ENABLED</key><string>0</string>
    <key>DO_NOT_TRACK</key><string>1</string>
  </dict>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$(cu_xml "$(cu_log)")</string>
  <key>StandardOutPath</key><string>$(cu_xml "$(cu_log)")</string>
</dict>
</plist>
PLIST
}

# computer-use-apply resume|renew MANIFEST_B64 POLICY_B64 | 0: the manifest and policy the Core sent laid, and the daemon
# started again on them. resume (Enable, Resume) lifts a Stop; renew (the list changed, the manifest near its end) never
# does: under a Stop it only lays the files. 0 (off) unloads the daemon and disables its LaunchAgent, kept bounded. A
# LaunchAgent of that label omac did not write is never replaced.
prim_computer_use_apply() {
  local mode="${1:-}" dir plist out
  cu_on_mac || { prim_refuse "computer use runs on a Mac only"; return; }
  ! cu_refused_held || return 2
  [ -x "$(cu_bin)" ] || { prim_refuse "Cua Driver is not installed: Install in Settings › Agents › Computer use"; return; }
  cu_verified || { prim_refuse "Cua Driver was not verified here: Install again in Settings › Agents › Computer use"; return; }
  dir=$(cu_dir); plist=$(cu_plist)
  if [ -f "$plist" ] && ! grep -qF "$CU_MARK" "$plist"; then prim_refuse "$(short_path "$plist") is not omac's: remove it first"; return; fi
  case "$mode" in
    0) cu_unload || { prim_fail "" "launchctl could not unload the driver"; return; }
       "$(cu_bin)" stop >/dev/null 2>&1 </dev/null
       cu_done; return ;;
    resume|renew) [ -n "${2:-}" ] && [ -n "${3:-}" ] || { prim_refuse "usage: computer-use-apply resume|renew MANIFEST_B64 POLICY_B64"; return; } ;;
    *) prim_refuse "usage: computer-use-apply resume|renew MANIFEST_B64 POLICY_B64 | 0"; return ;;
  esac
  mkdir -p "$dir" "$(dirname "$plist")" "$(dirname "$(cu_log)")" && chmod 700 "$dir" || { prim_fail "" "could not write $(short_path "$dir")"; return; }
  ( umask 077
    printf '%s' "$2" | base64 --decode > "$dir/manifest.yaml.new" && printf '%s' "$3" | base64 --decode > "$dir/policy.yaml.new" \
      && mv "$dir/manifest.yaml.new" "$dir/manifest.yaml" && mv "$dir/policy.yaml.new" "$dir/policy.yaml" ) \
    || { prim_fail "" "could not lay the manifest in $(short_path "$dir")"; return; }
  cu_plist_text "$dir" > "$plist.new" && mv "$plist.new" "$plist" || { prim_fail "" "could not write $(short_path "$plist")"; return; }
  if [ "$mode" = renew ] && [ -f "$(cu_stopped)" ]; then cu_done; return; fi
  launchctl bootout "$(cu_service)" >/dev/null 2>&1
  "$(cu_bin)" stop >/dev/null 2>&1 </dev/null
  rm -f "$(cu_stopped)"
  launchctl enable "$(cu_service)" >/dev/null 2>&1
  out=$(launchctl bootstrap "gui/$(id -u)" "$plist" 2>&1) || { prim_fail "$out" "launchctl could not start the driver"; return; }
  cu_done
}

# computer-use-stop: every agent of this Mac stopped at once, until Resume or Enable (computer-use-apply resume). The
# authorizations revoked when the driver answers, the Stop written, the daemon unloaded whatever the revoke did: a Stop never
# fails leaving an agent able to act.
cu_stop() {
  local written=1
  cu_on_mac || { echo "computer use runs on a Mac only" >&2; return 2; }
  [ -x "$(cu_bin)" ] && qa_timed 10 "$(cu_bin)" revoke --all </dev/null >/dev/null 2>&1
  { mkdir -p "$(cu_dir)" && chmod 700 "$(cu_dir)" && : > "$(cu_stopped)"; } || written=0
  cu_unload || { echo "launchctl could not unload the driver: $(cu_service) still runs" >&2; return 1; }
  [ -x "$(cu_bin)" ] && "$(cu_bin)" stop >/dev/null 2>&1 </dev/null
  [ "$written" = 1 ] || { echo "the driver is unloaded, but the Stop could not be written in $(short_path "$(cu_dir)")" >&2; return 1; }
}
prim_computer_use_stop() {
  local out
  ! cu_refused_held || return 2
  out=$(cu_stop 2>&1); case $? in 0) cu_done ;; 2) prim_refuse "$out" ;; *) prim_fail "$out" "the Stop did not hold" ;; esac
}

# computer-use-session stop|resume TASK (#1918): the agent of TASK (a lease's task id, as worker-lease has it, or its folder's
# real path on omac's own Mac, where a task has no lease) held or let go, the other agents of this Mac untouched: the Core keeps the Stop, this list is what this Mac's hook reads
# (computer_use_gate), one task per line.
prim_computer_use_session() {
  local action="${1:-}" task="${2:-}" file kept
  cu_on_mac || { prim_refuse "computer use runs on a Mac only"; return; }
  ! cu_refused_held || return 2
  case "$action" in stop|resume) ;; *) prim_refuse "usage: computer-use-session stop|resume TASK"; return ;; esac
  [ -n "$task" ] || { prim_refuse "usage: computer-use-session stop|resume TASK"; return; }
  file=$(cu_sessions_stopped)
  mkdir -p "$(cu_dir)" && chmod 700 "$(cu_dir)" || { prim_fail "" "could not write $(short_path "$(cu_dir)")"; return; }
  kept=$( [ -f "$file" ] && grep -vxF -- "$task" "$file")
  ( umask 077
    { [ -z "$kept" ] || printf '%s\n' "$kept"; [ "$action" = resume ] || printf '%s\n' "$task"; } > "$file.new" && mv "$file.new" "$file" ) \
    || { prim_fail "" "could not write $(short_path "$file")"; return; }
  cu_done
}

# computer_use_gate TOOL CWD (OMAC_HOOKS_TOOL_GATE): why a gesture of the driver is refused before it reaches it, nothing
# for any other tool: the whole Mac stopped, or the user stopped this task's agent (computer-use-session).
computer_use_gate() {
  local tool="$1" cwd="$2" root task
  case "$tool" in "$COMPUTER_USE_TOOLS"__*) ;; *) return 1 ;; esac
  cu_on_mac || return 1
  if [ -f "$(cu_stopped)" ]; then prompt_render computer-use-mac-stopped; return 0; fi
  [ -s "$(cu_sessions_stopped)" ] || return 1
  root=$(project_checkout_of "${CLAUDE_PROJECT_DIR:-${cwd:-$PWD}}") && root=$(project_realpath "$root") && [ -n "$root" ] || return 1
  task=$(PROJECT_PATH="$root" project_kv_get worker-lease); task="${task#* }"
  grep -qxF -- "${task:-$root}" "$(cu_sessions_stopped)" || return 1
  prompt_render computer-use-session-stopped
}
OMAC_HOOKS_TOOL_GATE="${OMAC_HOOKS_TOOL_GATE:-} computer_use_gate"

# computer-use-grant: the driver's guide to the two macOS permissions, opened on the Mac's screen; it waits for the user
# there, so it is left running and the order answers at once.
prim_computer_use_grant() {
  cu_on_mac || { prim_refuse "computer use runs on a Mac only"; return; }
  ! cu_refused_held || return 2
  [ -x "$(cu_bin)" ] || { prim_refuse "Cua Driver is not installed"; return; }
  ( nohup "$(cu_bin)" permissions grant </dev/null >/dev/null 2>&1 & )
  cu_done
}

# computer-use-install: Cua Driver at OMAC_CUA_DRIVER_VERSION by its own installer, which checks the archive against the
# release's SHA256SUMS (and its Sigstore signature when cosign is here); connected to no agent, its telemetry off, the user's
# shell files untouched. Then the app's identifier, code signature and Gatekeeper's verdict: an app that fails one is refused,
# and an app this worker did not verify is never started nor given to an agent (cu_verified).
prim_computer_use_install() {
  local script out id version="${OMAC_CUA_DRIVER_VERSION:-0.76.7}" signature=""
  cu_on_mac || { prim_refuse "computer use runs on a Mac only"; return; }
  ! cu_refused_held || return 2
  script=$(curl -fsSL --max-time 60 https://cua.ai/driver/install.sh) || { prim_fail "" "could not download the Cua Driver installer"; return; }
  command -v cosign >/dev/null 2>&1 && signature=1
  out=$(CUA_DRIVER_RS_VERSION="$version" CUA_DRIVER_NO_CONNECT=1 CUA_DRIVER_NO_TEST=1 CUA_DRIVER_NO_MODIFY_PATH=1 \
    CUA_DRIVER_RS_TELEMETRY_ENABLED=0 CUA_DRIVER_RS_REQUIRE_SIGNATURE="$signature" DO_NOT_TRACK=1 \
    /bin/bash -c "$script" cua-driver-install </dev/null 2>&1) || { prim_fail "$(printf '%s' "$out" | grep -i error | tail -n 1)" "the Cua Driver installer failed"; return; }
  rm -f "$(cu_dir)/signed"
  id=$(cu_bundle_id "$(cu_app)")
  [ "$id" = "$CU_BUNDLE_ID" ] || { prim_fail "" "$(cu_app) is ${id:-no app}, not $CU_BUNDLE_ID: not used"; return; }
  codesign --verify --deep --strict "$(cu_app)" >/dev/null 2>&1 || { prim_fail "" "$(cu_app) has no valid code signature: not used"; return; }
  spctl --assess --type execute "$(cu_app)" >/dev/null 2>&1 || { prim_fail "" "Gatekeeper refuses $(cu_app): not used"; return; }
  mkdir -p "$(cu_dir)" && chmod 700 "$(cu_dir)" && : > "$(cu_dir)/signed" || { prim_fail "" "could not write $(short_path "$(cu_dir)")"; return; }
  "$(cu_bin)" telemetry disable >/dev/null 2>&1 </dev/null
  cu_done
}

# computer-use-apps: the applications of this Mac, for the list's picker: {apps: [{bundleId, name, icon}]} (icon a PNG of 48 px as a
# data: URL, '' when the app has no .icns), the icons kept by bundle id.
prim_computer_use_apps() {
  local app plist id name icon png cache lines=""
  cu_on_mac || { prim_refuse "computer use runs on a Mac only"; return; }
  cache="$(cu_dir)/icons"; mkdir -p "$cache"
  while IFS= read -r app; do
    plist="$app/Contents/Info.plist"
    [ -f "$plist" ] || continue
    id=$(cu_bundle_id "$app") || continue
    case "$id" in ''|*[!A-Za-z0-9.-]*) continue ;; esac
    name=$(basename "$app" .app)
    png="$cache/$id.png"
    if [ ! -f "$png" ]; then
      icon=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIconFile' "$plist" 2>/dev/null)
      [ -z "$icon" ] || { case "$icon" in *.icns) ;; *) icon="$icon.icns" ;; esac
        sips -s format png -Z 48 "$app/Contents/Resources/$icon" --out "$png" >/dev/null 2>&1 || rm -f "$png"; }
    fi
    lines="$lines$id"$'\t'"$name"$'\t'"$( [ -f "$png" ] && base64 < "$png" | tr -d '\n')"$'\n'
  done < <(mdfind -onlyin /Applications -onlyin /System/Applications -onlyin "$HOME/Applications" "kMDItemContentType == 'com.apple.application-bundle'" 2>/dev/null | sort -u)
  prim_done "$(printf '%s' "$lines" | jq -Rsc 'split("\n") | map(select(. != "") | split("\t") | {bundleId: .[0], name: .[1], icon: (if (.[2] // "") == "" then "" else "data:image/png;base64," + .[2] end)}) | unique_by(.bundleId) | sort_by(.name | ascii_downcase) | {apps: .}')"
}

# omac computer-use stop|status, on the Mac itself: stop every agent at once without the cockpit; what the driver says.
cmd_computer_use() {
  case "${1:-status}" in
    stop) cu_stop || return 1; echo "Stopped: no agent acts on this Mac until Resume in the cockpit (Settings › Agents › Computer use)." ;;
    status) worker_computer_use_facts | jq . ;;
    *) echo "usage: omac computer-use [status|stop]" >&2; return 1 ;;
  esac
}

# Whether the Core offers the driver to an agent started now: on a worker, OMAC_COMPUTER_USE=1, sent with the task's settings by
# task-start; on omac's own Mac, asked of the Core's rule at each start and resume, whatever config.sh says.
cu_offered() {
  if worker_joined; then [ "${OMAC_COMPUTER_USE:-}" = 1 ]; return; fi
  core_node computerUse.ts offered "$(state_dir)" >/dev/null 2>&1
}

# The driver's MCP server for an agent of a task on this Mac, when the Core offers it (cu_offered): {"mcpServers": {"cua": …}}, the
# driver's own binary, connected to nothing else. Fails when not offered, off a Mac, not installed and verified here, or under a Stop.
COMPUTER_USE_TOOLS=mcp__cua
computer_use_mcp() {
  cu_on_mac && [ -x "$(cu_bin)" ] && cu_verified && [ ! -f "$(cu_stopped)" ] && cu_offered || return 1
  jq -nc --arg bin "$(cu_bin)" '{mcpServers: {cua: {command: $bin, args: ["mcp"], env: {CUA_DRIVER_NO_CONNECT: "1", DO_NOT_TRACK: "1"}}}}'
}

# What such an agent may not do, for --disallowedTools: run the driver's CLI (a mode, a revoke, a daemon of its own) or
# launchctl, read or change the manifest, the policy or the LaunchAgent. The same Unix user could still go around it with a
# script of its own: docs/ARCHITECTURE.md says so.
computer_use_denied() {
  local dir plist
  dir=$(cu_dir); plist=$(cu_plist)
  printf '%s' "Bash(cua-driver:*),Bash($(cu_bin):*),Bash(launchctl:*),Read(/$dir/**),Edit(/$dir/**),Write(/$dir/**),Read(/$plist),Edit(/$plist),Write(/$plist)"
}

# What the agent of a task this Mac's driver is offered to is told (prompt computer-use), the applications its manifest
# allows; nothing when it is not offered.
computer_use_brief() {
  local apps
  computer_use_mcp >/dev/null 2>&1 || return 1
  apps=$(sed -n 's/^ *- bundle_id: //p' "$(cu_dir)/manifest.yaml" 2>/dev/null | paste -sd, - | sed 's/,/, /g')
  prompt_render computer-use "machine=$(hostname -s 2>/dev/null || echo this Mac)" "apps=${apps:-none yet}"
}
