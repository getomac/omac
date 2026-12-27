# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/computeruse/ (#1890), the Mac half of computer use in the background.
#
#   computeruse/NAME.env  SCENARIO (apply, off, foreign, stop, resume, held, unverified, install, linux, mcp, session: a Mac worker; here, held-elsewhere: the Mac
#                         omac itself runs on, #2038): a Mac
#                         (OMAC_PLATFORM=Darwin, a fake CuaDriver.app, launchctl, sw_vers, curl, codesign and spctl on
#                         PATH, each call noted; launchctl keeps whether the daemon is loaded) or a Linux machine, and the
#                         order or helper run. REVOKE=fail: the driver's revoke fails; SPCTL=fail, BUNDLE=ID: the install's
#                         checks.
#                         What the fixture prints: the result, the manifest and LaunchAgent laid, the calls.
# shellcheck disable=SC1090,SC2016,SC2034

computeruse_bin() {
  local bin="$1" app="$2"
  mkdir -p "$bin" "$app/Contents/MacOS"
  cat > "$app/Contents/MacOS/cua-driver" <<'SH'
#!/bin/sh
echo "cua-driver $*" >> "$CALLS"
case "$*" in
  --version) echo "cua-driver 0.76.7" ;;
  "permissions status --json") echo '{"accessibility":{"granted":true},"screen_recording":{"granted":false}}' ;;
  "status --json") echo "cua-driver status: unknown option '--json'." >&2; exit 64 ;;
  status) [ -f "$CALLS.loaded" ] || { echo "Cua Driver daemon is not running"; exit 1; }
    printf '%s\n' "Cua Driver daemon is running" "  permission mode: bounded (trusted_startup_configuration)" ;;
  "revoke --all") [ "$REVOKE" = fail ] && exit 1 ;;
esac
exit 0
SH
  cat > "$bin/launchctl" <<'SH'
#!/bin/sh
echo "launchctl $*" >> "$CALLS"
case "$1" in
  bootstrap) : > "$CALLS.loaded" ;;
  bootout) rm -f "$CALLS.loaded" ;;
  print) [ -f "$CALLS.loaded" ] || exit 113 ;;
esac
SH
  printf '#!/bin/sh\necho 27.0\n' > "$bin/sw_vers"
  printf '#!/bin/sh\necho "curl $*" >> "$CALLS"; echo "exit 0"\n' > "$bin/curl"
  printf '#!/bin/sh\necho "codesign $*" >> "$CALLS"\n' > "$bin/codesign"
  printf '#!/bin/sh\necho "spctl $*" >> "$CALLS"; [ "$SPCTL" != fail ]\n' > "$bin/spctl"
  chmod +x "$app/Contents/MacOS/cua-driver" "$bin/launchctl" "$bin/sw_vers" "$bin/curl" "$bin/codesign" "$bin/spctl"
}

# The answer of the agent's PreToolUse hook (omac supervise permission) to TOOL in the worktree DIR: deny and its code, or allow.
computeruse_hook() {
  local answer
  answer=$(jq -nc --arg tool "$1" --arg cwd "$2" '{hook_event_name: "PreToolUse", tool_name: $tool, cwd: $cwd, tool_input: {pid: 42, window_id: 7}}' | CLAUDE_PROJECT_DIR="$2" supervise_permission)
  if [ -n "$answer" ]; then jq -r '.hookSpecificOutput | .permissionDecision + " " + (.permissionDecisionReason | capture("\\((?<code>[a-z_]+)\\)").code)' <<< "$answer"; else echo allow; fi
}

computeruse_paths() { sed "s#$COMPUTERUSE_ROOT#ROOT#g; s#gui/[0-9]*#gui/UID#g"; }

computeruse_apply() {
  local manifest policy
  manifest=$(printf 'version: 3\nresources:\n  apps:\n    - bundle_id: com.apple.TextEdit\n' | base64 | tr -d '\n')
  policy=$(printf 'allow:\n  tools: [list_windows]\n' | base64 | tr -d '\n')
  PRIM_RESULT=""; PRIM_ERROR=""
  prim_computer_use_apply "${1:-resume}" "$manifest" "$policy"; echo "apply ${1:-resume}: $? $PRIM_RESULT$PRIM_ERROR"
}
# omac.db as the Core of this Mac leaves it: its driver ready, computer use off, ready or stopped here.
computeruse_here() {
  node --disable-warning=ExperimentalWarning --input-type=module -e '
    const [packages, dir, state] = process.argv.slice(1);
    const { openDatabase } = await import(`${packages}/base/core/db.ts`);
    const { keepHere, act } = await import(`${packages}/workers/core/computerUse.ts`);
    const db = openDatabase(`${dir}/omac.db`);
    keepHere(db, { macos: "15.2", installed: true, signed: true, accessibility: true, screen: true, daemon: "running" }, 1);
    act(db, "local", state === "ready" ? "resume" : state === "stopped" ? "stop" : "disable", 2);
    if (state === "ready") act(db, "local", "enable", 3);
  ' "$CHECKOUT_PACKAGES" "$(state_dir)" "$1"
}
# What the agent of the checkout $3 of project $2 is started with ($4: prompt or resume; $5: claude): the driver, and its words.
computeruse_agent() {
  local arg previous="" told=no driver=no prompts=0
  PROJECT_ROOT="$2"; PROJECT_PATH="$3"; PROJECT_AGENT_FLOW=code
  project_agent_args "${5:-claude}" "$4"
  for arg in ${PROJECT_AGENT_ARGS[@]+"${PROJECT_AGENT_ARGS[@]}"}; do
    case "$arg" in --mcp-config=*'"cua"'*) driver=yes ;; esac
    if [ "$previous" = --append-system-prompt ]; then
      prompts=$((prompts + 1)); case "$arg" in *"Computer use: this task runs on mac-lea"*"com.apple.TextEdit"*) told=yes ;; esac
    fi
    previous="$arg"
  done
  echo "$1: driver $driver, told $told$([ "$prompts" -le 1 ] || echo ", $prompts system prompts")"
}

computeruse_daemon() { echo "daemon: $(jq -r .daemon <<< "$(worker_computer_use_facts)"), loaded: $([ -f "$CALLS.loaded" ] && echo yes || echo no), stop mark: $([ -f "$(cu_stopped)" ] && echo yes || echo no)"; }

run_computeruse() {
  (
    SCENARIO="" REVOKE="" SPCTL="" BUNDLE=com.trycua.driver
    . "$1"
    local home
    home=$(mktemp -d)
    COMPUTERUSE_ROOT="$home"
    OMAC_HOME="$home/omac"; HOME="$home/mac"; XDG_STATE_HOME="$home/state"; CALLS="$home/calls"
    mkdir -p "$HOME"; fixture_core "$OMAC_HOME"; : > "$OMAC_HOME/config.sh"; : > "$CALLS"
    export OMAC_HOME HOME XDG_STATE_HOME CALLS REVOKE SPCTL OMAC_CUA_DRIVER_APP="$home/CuaDriver.app" OMAC_PLATFORM=Darwin
    unset OMAC_COMPUTER_USE
    computeruse_bin "$home/bin" "$OMAC_CUA_DRIVER_APP"
    PATH="$home/bin:$PATH"
    PRIM_RESULT=""; PRIM_ERROR=""
    cu_bundle_id() { echo "$BUNDLE"; }
    [ "$SCENARIO" = unverified ] || [ "$SCENARIO" = install ] || { mkdir -p "$(cu_dir)"; : > "$(cu_dir)/signed"; }
    # A worker is told by its Core with each task; omac's own Mac asks its omac.db.
    case "$SCENARIO" in stop|unverified|mcp) export OMAC_ORIGIN=worker; mkdir -p "$(state_dir)"; echo joined > "$(worker_conf_file)" ;; *) unset OMAC_ORIGIN ;; esac
    case "$SCENARIO" in
      apply)
        computeruse_apply | computeruse_paths
        echo "manifest:"; sed 's/^/  /' "$(cu_dir)/manifest.yaml"
        echo "modes: $(stat -c '%a' "$(cu_dir)" "$(cu_dir)/manifest.yaml" "$(cu_dir)/policy.yaml" 2>/dev/null || stat -f '%Lp' "$(cu_dir)" "$(cu_dir)/manifest.yaml" "$(cu_dir)/policy.yaml" | tr '\n' ' ')" | tr '\n' ' '; echo
        echo "LaunchAgent:"; grep -E '<string>|<key>' "$(cu_plist)" | sed 's/^ */  /' | computeruse_paths ;;
      off)
        computeruse_apply >/dev/null
        PRIM_RESULT=""; prim_computer_use_apply 0; echo "apply 0: $? $PRIM_RESULT"
        echo "LaunchAgent kept bounded: $(grep -c '<string>bounded</string>' "$(cu_plist)"), loaded: $([ -f "$CALLS.loaded" ] && echo yes || echo no)" ;;
      foreign)
        mkdir -p "$HOME/Library/LaunchAgents"; echo '<plist>mine</plist>' > "$(cu_plist)"
        computeruse_apply | computeruse_paths
        echo "LaunchAgent: $(cat "$(cu_plist)")" ;;
      stop)
        computeruse_apply >/dev/null; : > "$CALLS"
        prim_computer_use_stop; echo "stop: $? $PRIM_RESULT"
        computeruse_daemon
        computeruse_apply renew | computeruse_paths; computeruse_daemon
        echo "mcp under a Stop: $(OMAC_COMPUTER_USE=1 computer_use_mcp >/dev/null; echo $?)" ;;
      resume)
        computeruse_apply >/dev/null; cmd_computer_use stop; : > "$CALLS"
        computeruse_apply resume | computeruse_paths; computeruse_daemon ;;
      held)
        computeruse_apply >/dev/null; : > "$CALLS"
        PRIM_RESULT=""; prim_computer_use_stop; echo "stop, revoke failing: $? $PRIM_RESULT$PRIM_ERROR"
        computeruse_daemon ;;
      unverified)
        computeruse_apply | computeruse_paths
        echo "mcp: $(OMAC_COMPUTER_USE=1 computer_use_mcp >/dev/null; echo $?)" ;;
      install)
        prim_computer_use_install; echo "install: $? $PRIM_RESULT$PRIM_ERROR" | computeruse_paths
        echo "verified: $(cu_verified && echo yes || echo no)" ;;
      linux)
        export OMAC_PLATFORM=Linux
        prim_computer_use_apply 1 x y; echo "apply: $? $PRIM_ERROR"
        prim_computer_use_install; echo "install: $? $PRIM_ERROR"
        echo "facts: $(worker_computer_use_facts)"
        echo "inventory: [$(worker_inventory_computer_use)]"
        OMAC_COMPUTER_USE=1 computer_use_mcp; echo "mcp: $?" ;;
      session)
        local a b
        computeruse_apply >/dev/null; : > "$CALLS"
        a="$home/a"; b="$home/b"; git init -q "$a"; git init -q "$b"
        a=$(project_realpath "$a"); b=$(project_realpath "$b")
        PROJECT_PATH="$a" project_kv_set worker-lease "3 /w/shop#7"; PROJECT_PATH="$b" project_kv_set worker-lease "4 /w/shop#8"
        echo "before: A $(computeruse_hook mcp__cua__click "$a"), B $(computeruse_hook mcp__cua__click "$b")"
        PRIM_RESULT=""; prim_computer_use_session stop "/w/shop#7"; echo "session stop A: $? $PRIM_ERROR"
        echo "A stopped: A $(computeruse_hook mcp__cua__click "$a"), B $(computeruse_hook mcp__cua__click "$b"), A Bash $(computeruse_hook Bash "$a")"
        prim_computer_use_session stop "/w/shop#7"; echo "list: $(tr '\n' ' ' < "$(cu_sessions_stopped)")"
        prim_computer_use_stop >/dev/null
        echo "Mac stopped: A $(computeruse_hook mcp__cua__type_text "$a"), B $(computeruse_hook mcp__cua__type_text "$b")"
        computeruse_apply resume >/dev/null
        echo "Mac resumed: A $(computeruse_hook mcp__cua__click "$a"), B $(computeruse_hook mcp__cua__click "$b")"
        prim_computer_use_session resume "/w/shop#7"; echo "session resume A: $?"
        echo "A resumed: A $(computeruse_hook mcp__cua__click "$a"), B $(computeruse_hook mcp__cua__click "$b")"
        prim_computer_use_session pause "/w/shop#7"; echo "pause: $? $PRIM_ERROR" ;;
      here)
        local shop folder task free session
        hostname() { echo mac-lea; }
        shop="$home/shop"; folder="$home/client"
        git init -q "$shop"; git -C "$shop" -c user.name=t -c user.email=t@t commit -q --allow-empty -m first
        git -C "$shop" worktree add -q "$home/wt/12-cart"; git -C "$shop" worktree add -q "$home/wt/free-look"
        mkdir -p "$folder/.omac/sessions/free-note"
        shop=$(project_realpath "$shop"); folder=$(project_realpath "$folder")
        task=$(project_realpath "$home/wt/12-cart"); free=$(project_realpath "$home/wt/free-look"); session="$folder/.omac/sessions/free-note"
        PROJECT_PATH="$free" project_kv_set start-mode free; PROJECT_PATH="$session" project_kv_set start-mode free
        computeruse_apply >/dev/null
        computeruse_here off; computeruse_agent "off, a task" "$shop" "$task" prompt
        echo "config.sh cannot turn it on: $(OMAC_COMPUTER_USE=1 computer_use_mcp >/dev/null; echo $?)"
        computeruse_here ready
        computeruse_agent "ready, a task" "$shop" "$task" prompt
        computeruse_agent "ready, its resume" "$shop" "$task" resume
        computeruse_agent "ready, a free session" "$shop" "$free" prompt
        computeruse_agent "ready, a folder without a repo" "$folder" "$session" prompt
        computeruse_agent "ready, the main checkout" "$shop" "$shop" prompt
        computeruse_agent "ready, Codex" "$shop" "$task" prompt codex
        prim_computer_use_session stop "$task"; echo "session stop: $?"
        echo "one stopped: the task $(computeruse_hook mcp__cua__click "$task"), the free session $(computeruse_hook mcp__cua__click "$free"), the folder's $(computeruse_hook mcp__cua__click "$session")"
        prim_computer_use_session resume "$task"; prim_computer_use_session stop "$session"
        echo "another stopped: the task $(computeruse_hook mcp__cua__click "$task"), the free session $(computeruse_hook mcp__cua__click "$free"), the folder's $(computeruse_hook mcp__cua__click "$session")"
        prim_computer_use_stop >/dev/null; computeruse_agent "stopped on the Mac" "$shop" "$task" prompt
        computeruse_apply resume >/dev/null; computeruse_here stopped; computeruse_agent "stopped in the cockpit" "$shop" "$task" prompt
        computeruse_here ready; rm -rf "$OMAC_CUA_DRIVER_APP"; computeruse_agent "not installed" "$shop" "$task" prompt
        : > "$CALLS" ;;
      held-elsewhere)
        prim_computer_use_facts; echo "free: $? $(jq -c '.computerUse.held' <<< "$PRIM_RESULT")"
        computeruse_apply >/dev/null
        prim_computer_use_facts; echo "ours: $? $(jq -c '.computerUse.held' <<< "$PRIM_RESULT")"
        ( XDG_STATE_HOME="$home/other"; prim_computer_use_facts; echo "another omac's: $? $(jq -c '.computerUse.held' <<< "$PRIM_RESULT")"
          prim_computer_use_install; echo "install: $? $PRIM_ERROR"; prim_computer_use_stop; echo "stop: $? $PRIM_ERROR" )
        echo joined > "$(worker_conf_file)"; : > "$CALLS"
        prim_computer_use_facts; echo "a worker of another: $? $(jq -c '.computerUse.held' <<< "$PRIM_RESULT")"
        echo "its inventory: $(worker_inventory_computer_use | jq -c '.computerUse.held')"
        : > "$CALLS"
        # shellcheck disable=SC2086
        computeruse_apply; for order in install grant stop "session stop /w/a"; do PRIM_ERROR=""; "prim_computer_use_${order%% *}" ${order#* }; echo "${order%% *}: $? $PRIM_ERROR"; done
        rm -f "$(worker_conf_file)"; echo '<plist>mine</plist>' > "$(cu_plist)"
        prim_computer_use_facts; echo "a program's: $? $(jq -c '.computerUse.held' <<< "$PRIM_RESULT")"
        : > "$CALLS"
        export OMAC_PLATFORM=Linux; prim_computer_use_facts; echo "Linux: $? $PRIM_ERROR" ;;
      mcp)
        computer_use_mcp; echo "not offered: $?"
        OMAC_COMPUTER_USE=1 computer_use_mcp | computeruse_paths
        echo "denied: $(computer_use_denied | tr ',' '\n' | computeruse_paths | tr '\n' ' ')"
        computer_use_brief >/dev/null; echo "brief not offered: $?"
        mkdir -p "$(cu_dir)"; printf 'resources:\n  apps:\n    - bundle_id: com.apple.TextEdit\n    - bundle_id: com.apple.Notes\n' > "$(cu_dir)/manifest.yaml"
        hostname() { echo mac-atelier; }
        echo "brief:"; OMAC_COMPUTER_USE=1 computer_use_brief | head -n 1 | cut -c1-160
        echo "names the window: $(OMAC_COMPUTER_USE=1 computer_use_brief | grep -c 'target: {kind: window, pid, window_id}')"
        rm -rf "$OMAC_CUA_DRIVER_APP"; OMAC_COMPUTER_USE=1 computer_use_mcp; echo "not installed: $?" ;;
    esac
    echo "calls:"; sed 's/^/  /' "$CALLS" | computeruse_paths
    rm -rf "$home"
  )
}
