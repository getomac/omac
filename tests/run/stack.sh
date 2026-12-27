# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/stack/.
# shellcheck disable=SC1090,SC2016,SC2034

# A script of lines (tests/fixtures/stack/*.txt) against the stack of a project with docker, open and the
# clock simulated: DOCKER_DELAY (s Docker takes to answer once opened), COMPOSE_DELAY and DB_DELAY (s after
# compose up), STACK=up (already running), DOCKER_STATE=up, SERVICES=1 and SERVICES_UP_RC (the worktree's own services, .omac.yml),
# PRESSURE (the macOS memory pressure level), LINUX=1 with `psi AVG10`, `cgroup MAX_BYTES USED_MB` and `meminfo AVAILABLE_MB` (the files /proc and /sys read) and RUNNING with OMAC_MAX_STACKS (other worktrees' stacks);
# FRONT (the worktree's dev command) and FRONT_DELAY (s its front takes to answer once launched);
# `gate N` is the check issue_start_agent makes before an agent starts (on ENV, local by default), `tick` the pass of omac watch,
# `decide N CHOICE` your answer on an agent waiting on you.
run_stack() {
  (
    local home line
    home=$(project_realpath "$(mktemp -d)")
    XDG_STATE_HOME="$home/state"; OMAC_LANG=en; export XDG_STATE_HOME OMAC_LANG
    unset STACK_WAIT_SECONDS
    PROJECT_ROOT="$home/proj"; PROJECT_LABEL=proj; PROJECT_TITLE=proj; PROJECT_DOCKER=1; PROJECT_PATH="$home/wt-1"
    local DOCKER_STATE=stopped DOCKER_DELAY=0 COMPOSE_DELAY=0 DB_DELAY=0 STACK=down SERVICES=0 SERVICES_UP_RC=0 PRESSURE=1 RUNNING=0 OMAC_MAX_STACKS= FRONT="" FRONT_DELAY=0 ENV=local
    unset STACK_PRESSURE STACK_PSI STACK_MARGIN_MB
    OMAC_PSI_FILE="$home/psi" OMAC_CGROUP_ROOT="$home/cgroup" OMAC_SELF_CGROUP="$home/self-cgroup" OMAC_MEMINFO_FILE="$home/meminfo"; export OMAC_PSI_FILE OMAC_CGROUP_ROOT OMAC_SELF_CGROUP OMAC_MEMINFO_FILE
    mkdir -p "$PROJECT_ROOT" "$home/wt-1" "$home/wt-2" "$home/state"
    echo 0 > "$home/clock"
    clock() { cat "$home/clock"; }
    since() { [ -f "$home/$1" ] && [ $(( $(clock) - $(cat "$home/$1") )) -ge "$2" ]; }
    sleep() { echo $(( $(clock) + 2 )) > "$home/clock"; SECONDS=$(clock); }
    date() { case "$*" in '+%s') echo $((1000 + $(clock))) ;; *) jq -rn --argjson s $((1793095200 + $(clock))) '$s | todate' ;; esac; }
    short_path() { printf '%s' "${1//$home/<home>}"; }
    notify() { echo "  notify: $2" >> "$home/notes"; }
    notes() { sed "s|$home|<home>|g" "$home/notes" 2>/dev/null; }
    project_state() { printf '%s/state/%s' "$home" "$1"; }
    project_load() { PROJECT_PATH="$1"; }
    project_root_of() { printf '%s' "$PROJECT_ROOT"; }
    project_stack_name() { echo proj; }
    tmux_find() { return 1; }
    LINUX=0
    on_linux() { [ "$LINUX" = 1 ]; }
    psi() { printf 'some avg10=%s avg60=0.00 avg300=0.00 total=0\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n' "$1" > "$home/psi"; }
    cgroup() { mkdir -p "$home/cgroup/user.slice"; echo "0::/user.slice/omac.service" > "$home/self-cgroup"; echo "$1" > "$home/cgroup/user.slice/memory.max"; echo $(( $2 * 1048576 )) > "$home/cgroup/user.slice/memory.current"; }
    meminfo() { printf 'MemTotal:       %d kB\nMemFree:          102400 kB\nMemAvailable:   %d kB\n' 8388608 $(( $1 * 1024 )) > "$home/meminfo"; }
    open() { echo "  open $*"; clock > "$home/opened"; }
    project_docker_up() { echo "compose up -d"; clock > "$home/composed"; }
    stack_running() { [ "$STACK" = up ] || since composed "$COMPOSE_DELAY"; }
    sysctl() { echo "$PRESSURE"; }
    docker() {
      case "$1" in
        info) [ "$DOCKER_STATE" = up ] || since opened "$DOCKER_DELAY" ;;
        compose) stack_running && echo container ;;
        ps) case "$*" in *--format*) local k; for ((k = 1; k <= RUNNING; k++)); do printf 'running\tproj-%s\t%s/other-%s\t%s/state/env/proj-%s.yml\n' "$k" "$home" "$k" "$home" "$k"; done ;; *service=db*) stack_running && echo db1 ;; esac ;;
        inspect) echo none ;;
        exec) [ "$STACK" = up ] || since composed "$DB_DELAY" ;;
      esac
    }
    envstack_wanted() { [ "$SERVICES" = 1 ]; }
    envstack_ready() { [ "$SERVICES" = 1 ] || return 0; [ -f "$home/services-up" ]; }
    envstack_up() {
      [ "$SERVICES" = 1 ] || return 0
      if [ "$SERVICES_UP_RC" = 0 ]; then touch "$home/services-up"; return 0; fi
      STACK_WHY="could not copy proj to proj_1 on db: see $(short_path "$home/services.log")"
      return 1
    }
    check_http() { case "$1" in *:18002/) since front-launched "$FRONT_DELAY" && printf 200 || printf 000 ;; *) printf 000 ;; esac; }
    project_dev_cmd() { printf '%s' "$FRONT"; }
    worktree_front_claim() { :; }
    worktree_front_port() { echo 18002; }
    check_front_ports() { [ -f "$home/front-launched" ] && printf '18002\t42\tnode\n'; return 0; }
    tmux_session_new() { echo "  front launched in a session: $1" >> "$home/notes"; clock > "$home/front-launched"; echo proj-1; }
    front_logs() { echo "Error: listen EADDRINUSE"; }
    issue_start_agent() { echo "  agent started in $(basename "$1") (#$2)${OMAC_STACK_NOTE:+ with the note:
$OMAC_STACK_NOTE}" >> "$home/started"; }
    phone_notify() { echo "  phone: $1 | $3" >> "$home/notes"; }
    user_card() { echo "  card: $3 | $4 | $5 | ${6:-}" >> "$home/notes"; }
    project_worktree_drop() { echo "  worktree dropped: $(basename "$1")"; }
    project_base() { echo origin/main; }
    decide() { stack_decide "$home/wt-$1" "$2"; echo "  decide rc $?"; wait; SECONDS=$(clock); }
    started() { cat "$home/started" 2>/dev/null; }
    command() { if [ "$1" = -v ] && [ "$2" = docker ] && [ "${DOCKER_MISSING:-}" = 1 ]; then return 1; fi; builtin command "$@"; }
    gate() { stack_gate "$home/wt-$1" "$1" "issue $1" "$1-issue" "$ENV" claude plan-code "" "" ""; echo "  gate rc $?"; }
    tick() { stack_tick; wait; SECONDS=$(clock); }
    held() { echo "  held: $(stack_held_list | sed "s|$home|<home>|" | tr '\t' ' ' | tr '\n' ';')"; }
    progress() { jq -r '"  [" + .type + "] " + .text' "$home/state/stack/$(state_slug "$home/wt-$1").progress" | sed "s|$home|<home>|g"; }
    SECONDS=0
    while IFS= read -r line; do
      case "$line" in ''|'#'*) continue ;; esac
      printf '> %s\n' "$line"
      eval "$line"
    done < "$1"
    rm -rf "$home"
  ) 2>&1 | sed 's/[[:blank:]]*$//; s/stack-[A-Za-z0-9_]*proj\.log/stack-proj.log/g'
}
