# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/sleep/.
# shellcheck disable=SC1090,SC2016,SC2034

# A script of lines (tests/fixtures/sleep/*.txt) against what sleeps for being idle (#924, packages/code/lib/idle.sh, packages/code/core/asleep.ts):
# the tasks whose agent and front stop (idle_tick), the project's main stack that stops with them, the wake by a message
# (sess_agent_send, board_wake) and the orchestrator put to sleep (orchestrator_idle_sleep), with a clock, Docker, tmux
# and the agents simulated.
run_sleep() {
  (
    local home line
    home=$(project_realpath "$(mktemp -d)")
    HOME="$home"; XDG_STATE_HOME="$home/state"; OMAC_LANG=en; export HOME XDG_STATE_HOME OMAC_LANG
    mkdir -p "$home/state" "$home/mtimes" "$home/kv"
    : > "$home/events"; : > "$home/agents"; : > "$home/running"; : > "$home/containers"; : > "$home/transcripts"
    echo 0 > "$home/clock"
    PROJECT_ROOT="$home/acme"; PROJECT_DOCKER=1; PROJECT_WORKTREE=""; PROJECT_LABEL=acme
    clock() { cat "$home/clock"; }
    date() { clock; }
    sleep() { echo $(( $(clock) + 2 )) > "$home/clock"; }
    project_state() { mkdir -p "$home/state/$(dirname "$1")" 2>/dev/null; printf '%s/state/%s' "$home" "$1"; }
    file_mtime() { cat "$home/mtimes/$(basename "$1")" 2>/dev/null; }
    project_load() { PROJECT_ROOT="$home/acme"; PROJECT_PATH="$1"; PROJECT_WORKTREE=""; [ "$1" = "$home/acme" ] || PROJECT_WORKTREE="$1"; }
    project_paths() { printf 'acme\t%s\n' "$home/acme"; }
    project_root_of() { printf '%s' "$home/acme"; }
    project_stack_name() { echo acme; }
    project_kv_get() { cat "$home/kv/$1" 2>/dev/null || printf '%s' "${2:-}"; }
    project_kv_set() { printf '%s' "$2" > "$home/kv/$1"; }
    project_open() { echo "  project_open $(basename "$1") (the conversation resumes, the front starts)" >> "$home/events"; }
    project_agent_get() { echo claude; }
    project_agent_known() { return 0; }
    stack_docker_up() { [ "${DOCKER:-up}" = up ]; }
    stack_worktree_containers() { cat "$home/containers"; }
    stack_worktree_stopped() { return 1; }
    stack_up() { echo "  stack up" >> "$home/events"; echo acme >> "$home/running"; }
    tmux_find() { echo "s-$(basename "$1")"; }
    tmux_dev_state() { echo down; }
    fixture_files_as_state
    tasks_edit() { awk -F'\t' -v OFS='\t' -v col="$1" -v key="$2" -v value="$3" -v by="$4" '$by == key || (by == 4 && $4 ~ "/" key "$") { $col = value } { print }' "$home/state/tasks.tsv" > "$home/tasks.new" && mv "$home/tasks.new" "$home/state/tasks.tsv"; }
    front_stop_session() { echo "  front stopped: $1" >> "$home/events"; tasks_edit 10 "${1#s-}" down 4; }
    prim_agent_stop() { echo "  agent stopped: $1" >> "$home/events"; grep -v "$(printf '\t')$1$(printf '\t')" "$home/agents" > "$home/agents.new"; mv "$home/agents.new" "$home/agents"; tasks_edit 6 "$1" - 6; }
    sess_agents() { awk -F'\t' -v OFS='\t' '{ print $3, $2, $1, "claude", "", $2 }' "$home/agents"; }
    sess_agent_deliver() { echo "  delivered: $3" >> "$home/events"; }
    sess_waits_on_you() { return 1; }
    sess_delivery() { echo delivered; }
    project_agent_goto() { :; }
    transcript_find() { awk -F'\t' -v p="$1" '$1 == p { print "claude\t" $2; exit }' "$home/transcripts"; }
    orchestrator_on() { return 0; }
    orchestrator_pause() { echo "  orchestrator paused" >> "$home/events"; project_kv_set orchestrator-paused 1; : > "$home/agents"; }
    orchestrator_resume() { echo "  orchestrator resumed (same conversation)" >> "$home/events"; project_kv_set orchestrator-paused ""; project_kv_set orchestrator-asleep ""; project_kv_set orchestrator-woke "$(clock)"; printf '%s\t%s\tidle\n' "$PROJECT_ROOT" orch >> "$home/agents"; }
    docker() {
      case "$1" in
        ps) grep -qxF "${4#*project=}" "$home/running" && echo id1 ;;
        compose) echo "  docker: $4 $3" >> "$home/events"; grep -vxF "$3" "$home/running" > "$home/running.new"; mv "$home/running.new" "$home/running" ;;
      esac
    }
    clock_is() { echo "$1" > "$home/clock"; }
    wt() { mkdir -p "$home/$1"; }
    main() { mkdir -p "$home/acme"; }
    header() { [ -f "$home/state/tasks.tsv" ] || printf 'stage\tproject\troot\tpath\tbranch\tagent\tagent_status\tsince\tci\tdev\tmain\theld\n' > "$home/state/tasks.tsv"; }
    task() {
      header
      printf '%s\tacme\t%s\t%s\t%s\t%s\tidle\t%s\t%s\t%s\t-\t%s\n' "$2" "$home/acme" "$home/$1" "$1" "${5:--}" "$3" "${6:-pass}" "${7:-up}" "${4:--}" >> "$home/state/tasks.tsv"
      [ "${5:--}" = - ] || printf '%s\t%s\tidle\n' "$home/$1" "$5" >> "$home/agents"
    }
    maintask() { header; printf 'main\tacme\t%s\t%s\tmain\t-\t-\t-\t-\tdown\t1\t-\n' "$home/acme" "$home/acme" >> "$home/state/tasks.tsv"; }
    loop() { printf '%s\n' "$LOOP_HEADER" > "$home/state/loop.tsv"; printf 'acme\t%s\t7\tt\t%s\t-\t%s\t-\t0\t0\t-\t-\t-\t-\t-\tacme\tauto\tai\t-\ton\t-\t-\t-\n' "$home/acme" "$2" "$home/$1" >> "$home/state/loop.tsv"; }
    transcript() { printf '%s\t%s\n' "$home/$1" "$home/t-$1" >> "$home/transcripts"; : > "$home/t-$1"; echo "$2" > "$home/mtimes/t-$1"; }
    stacklog() { echo "$1" > "$home/mtimes/stack-$(state_slug "$home/acme").log"; }
    nowordpress() { : > "$home/containers"; }
    stage() { tasks_edit 1 "$1" "$2" 4; }
    noloop() { rm -f "$home/state/loop.tsv"; }
    stack() { echo acme >> "$home/running"; }
    wordpress() { printf '%s\t%s\t%s\tf\n' "$1" "acme-$2" "$home/$2" >> "$home/containers"; }
    tick() { idle_tick; show; }
    sleepnow() { idle_task_sleep "$home/$1" "$2" "$home/acme" "$1" 100 "$3" 86400; show; echo "  refused: $(cut -f3- "$home/state/stale-events.tsv" 2>/dev/null | tr '\t' ' ' | tr '\n' ';')"; }
    statusfile() { mkdir -p "$home/state/agents"; printf '%s\n' "$2" > "$home/state/agents/$1"; }
    live() { awk -F'\t' -v OFS='\t' -v p="$home/$1" -v s="$2" '$1 == p { $3 = s } { print }' "$home/agents" > "$home/agents.new" && mv "$home/agents.new" "$home/agents"; }
    show() {
      sed "s|$home|<home>|g" "$home/events"; : > "$home/events"
      echo "  asleep: $(state_rows asleep | awk -F'\t' '{ printf "%s(%s) ", $4, $1 }' | sed "s|$home|<home>|g")"
    }
    send() { sess_agent_send "$home/$1" "$2" prompt stay >/dev/null; wait; show; echo "  starting: $(state_rows agent-starting | cut -f1 | sed "s|$home|<home>|g" | tr '\n' ' ')"; }
    wake() { board_wake "$home/$1" >/dev/null; wait; show; }
    orchestrator() { orchestrator_idle_sleep "$home/acme" "$(sess_agents)"; show; echo "  paused: $(project_kv_get orchestrator-paused none) asleep: $(project_kv_get orchestrator-asleep none)"; }
    wakeasleep() { orchestrator_wake_asleep "$home/acme"; echo "  status $?"; show; }
    kept() { printf '%s' "$1" > "$home/kept"; }
    orchestrator_kept() { [ -s "$home/kept" ] && cat "$home/kept"; }
    thread() { printf '%s\t%s\t%s\n' "$home/acme/.omac/threads/$1" "orch-$1" "$2" >> "$home/agents"; }
    threadgone() { grep -v "/threads/$1$(printf '\t')" "$home/agents" > "$home/agents.new"; mv "$home/agents.new" "$home/agents"; }
    orchagent() { printf '%s\torch\tidle\n' "$home/acme" >> "$home/agents"; }
    SECONDS=0
    while IFS= read -r line; do
      case "$line" in ''|'#'*) continue ;; esac
      printf '> %s\n' "$line"
      case "$line" in
        'clock '*) clock_is "${line#clock }" ;;
        *) eval "$line" ;;
      esac
    done < "$1"
    # A wake started in the background may still write into the folder: remove it again until it is gone, for 5 s at most.
    local deadline=$((SECONDS + 5))
    until rm -rf "$home" 2>/dev/null; do
      [ "$SECONDS" -lt "$deadline" ] || { rm -rf "$home"; break; }
    done
  ) 2>&1
}
