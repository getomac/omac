#!/usr/bin/env bash
# shellcheck shell=bash
# omac — manually measure watch CPU/processes, GitHub, CI, fixture rendering and SSE.
# Never start/stop sessions or write to live state, worktrees or remote services.
# The live HTTP token-use minute is recorded by serve; its cockpit beat is restored.
set -uo pipefail

root=$(cd "$(dirname "$0")/.." && pwd -P)
only=watch,github,ci,front,volume,anomaly tours=20 gh_runs=1 ci_wait=600 events_for=60 front_runs=5 out=""
usage() {
  printf '%s\n' 'usage: tests/bench.sh [--only watch,github,ci,front,volume,anomaly] [--tours N]' \
    '       [--gh-runs N] [--ci-wait S] [--events-for S] [--front-runs N] [--out FILE]' \
    'Manual, read-only benchmark. CI wait may be 0 to skip. No sessions are changed.'
}
while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help) usage; exit 0 ;;
    --only|--tours|--gh-runs|--ci-wait|--events-for|--front-runs|--out)
      [ "$#" -ge 2 ] || { echo "$1 needs a value" >&2; exit 2; }
      case "$1" in
        --only) only=$2 ;; --tours) tours=$2 ;; --gh-runs) gh_runs=$2 ;;
        --ci-wait) ci_wait=$2 ;; --events-for) events_for=$2 ;; --front-runs) front_runs=$2 ;; --out) out=$2 ;;
      esac
      shift 2 ;;
    *) usage >&2; exit 2 ;;
  esac
done
for value in "$tours" "$gh_runs" "$ci_wait" "$events_for" "$front_runs"; do
  case "$value" in ''|*[!0-9]*) echo 'Counts and durations must be integers' >&2; exit 2 ;; esac
done
tours=$((10#$tours)); gh_runs=$((10#$gh_runs)); ci_wait=$((10#$ci_wait))
events_for=$((10#$events_for)); front_runs=$((10#$front_runs))
[ "$tours" -gt 0 ] && [ "$gh_runs" -gt 0 ] && [ "$events_for" -gt 0 ] && [ "$front_runs" -gt 0 ] \
  || { echo 'Only --ci-wait may be zero' >&2; exit 2; }
IFS=, read -r -a sections <<< "$only"
for section in "${sections[@]}"; do
  case "$section" in watch|github|ci|front|volume|anomaly) ;; *) echo "Unknown section: $section" >&2; exit 2 ;; esac
done
has() { [[ ",$only," == *",$1,"* ]]; }
for tool in perl python3 awk; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Required: $tool" >&2; exit 1; }
done
OMAC_HOME=${OMAC_HOME:-$HOME/.config/omac}
# shellcheck disable=SC1090
[ ! -r "$OMAC_HOME/config.sh" ] || . "$OMAC_HOME/config.sh"
# shellcheck disable=SC1090
for library in "$root"/packages/*/lib/*.sh "$root"/doctor.sh "$root"/update.sh "$root"/uninstall.sh; do . "$library"; done
omac_path
real_state_home=${XDG_STATE_HOME:-$HOME/.local/state}
real_state="$real_state_home/omac"
original_path=$PATH
export GIT_OPTIONAL_LOCKS=0
tmp=$(mktemp -d "${TMPDIR:-/tmp}/omac-bench.XXXXXX") || exit 1
curl_pid="" beat_file="" beat_existed=""
restore_beat() {
  [ -n "$beat_file" ] || return 0
  if [ -n "$beat_existed" ]; then touch -r "$tmp/beat.reference" "$beat_file"
  else rm -f "$beat_file"; fi
  beat_file=""
}
cleanup() {
  local status=$?
  trap - EXIT
  if [ -n "$curl_pid" ]; then kill "$curl_pid" 2>/dev/null || true; wait "$curl_pid" 2>/dev/null || true; fi
  restore_beat
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
[ -z "$out" ] || : > "$out"
row() {
  local detail=${4:-}
  detail=${detail//$'\t'/ }; detail=${detail//$'\n'/ }
  printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$detail"
  [ -z "$out" ] || printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$detail" >> "$out"
  return 0
}
row metric value unit detail
row date "$(date '+%Y-%m-%dT%H:%M:%S%z')" context 'local time'
row commit "$(git -C "$root" rev-parse --short HEAD)" context 'measured checkout; uncommitted changes are not identified by this hash'
if command -v sw_vers >/dev/null 2>&1; then
  row machine "$(sysctl -n hw.model)" context "chip=$(sysctl -n machdep.cpu.brand_string); cpus=$(sysctl -n hw.ncpu); ram_bytes=$(sysctl -n hw.memsize)"
  row os "$(sw_vers -productVersion)" context "macOS $(sw_vers -buildVersion)"
else
  row machine "$(uname -m)" context "cpus=$(getconf _NPROCESSORS_ONLN); ram_bytes=$(awk '/MemTotal/ { printf "%.0f", $2 * 1024 }' /proc/meminfo)"
  row os "$(uname -sr)" context Linux
fi
row bash "$BASH_VERSION" context 'benchmark shell'
row projects "$(project_paths | wc -l | tr -d ' ')" count 'declared and discovered'
row worktrees "$(awk -F'\t' 'NR==1 { for(i=1;i<=NF;i++) c[$i]=i; next } c["main"] && $(c["main"])!="1" { n++ } END { print n+0 }' <(XDG_STATE_HOME="$real_state_home" state_rows tasks) 2>/dev/null)" count 'tasks of omac.db; main checkouts excluded'
row agents "$(sess_agents | awk 'NF { n++ } END { print n+0 }')" count 'live, read-only tmux enumeration'

# All executable names share one shim: its shell builtins add no child process.
make_shims() {
  mkdir -p "$tmp/shims"
  export BENCH_REAL_PATH="$original_path" BENCH_DENIED="$tmp/denied" BENCH_EXEC_LOG="$tmp/exec"
  : > "$BENCH_DENIED"; : > "$BENCH_EXEC_LOG"
  cat > "$tmp/guard" <<'SHIM'
#!/bin/sh
name=${0##*/}
[ "${BENCH_RECORD:-0}" != 1 ] || printf '%s\t%s\n' "$$" "$name" >> "$BENCH_EXEC_LOG"
refuse() {
  printf '%s' "$name" >> "$BENCH_DENIED"
  printf ' %s' "$@" >> "$BENCH_DENIED"
  printf '\n' >> "$BENCH_DENIED"
  exit 125
}
# Validation runs in a subshell so the original argv survives for exec/refusal.
allowed() {
  case "$name" in
    terminal-notifier|osascript|sketchybar|caffeinate|open|pmset|shutdown) return 1 ;;
    tmux)
      for arg do case "$arg" in ';'|'\;') return 1 ;; esac; done
      while [ "$#" -gt 0 ]; do
        case "$1" in -L|-S|-f|-T) shift; [ "$#" -gt 0 ] || return 1; shift ;; -V) return 0 ;; -*) shift ;; *) break ;; esac
      done
      case "${1:-}" in list-*|ls|display*|capture-pane|show-*|has*) return 0 ;; *) return 1 ;; esac ;;
    gh)
      while [ "$#" -gt 0 ]; do
        case "$1" in --repo|-R|--hostname) shift; [ "$#" -gt 0 ] || return 1; shift ;; --repo=*|--hostname=*) shift ;; *) break ;; esac
      done
      case "${1:-} ${2:-}" in
        'pr list'|'pr view'|'pr status'|'pr checks'|'issue list'|'issue view'|'run list'|'run view'|'repo view'|'auth status'|'auth token'|search\ *) return 0 ;;
        api\ *)
          shift
          while [ "$#" -gt 0 ]; do
            case "$1" in
              -X|--method) shift; [ "${1:-}" = GET ] || return 1 ;;
              -XGET|--method=GET) ;;
              -X*|--method=*|-f*|-F*|--field*|--raw-field*|--input*) return 1 ;;
            esac
            shift
          done
          return 0 ;;
        *) return 1 ;;
      esac ;;
    git)
      while [ "$#" -gt 0 ]; do
        case "$1" in -C|--git-dir|--work-tree) shift; [ "$#" -gt 0 ] || return 1; shift ;; --git-dir=*|--work-tree=*|--no-optional-locks|--no-pager) shift ;; -*) return 1 ;; *) break ;; esac
      done
      command=${1:-}; [ "$#" -gt 0 ] && shift
      case "$command" in
        rev-parse|rev-list|status|log|show|for-each-ref|ls-files|ls-tree|ls-remote|merge-base|cherry|describe|check-ref-format) return 0 ;;
        diff) for arg do case "$arg" in --output|--output=*) return 1 ;; esac; done; return 0 ;;
        symbolic-ref) [ "$#" -le 2 ] && { case "${1:-}" in --short|-q|--quiet) [ "$#" -eq 2 ] ;; *) [ "$#" -eq 1 ] ;; esac; }; return ;;
        # gh itself runs `git remote -v` to find the repository.
        remote) case "$#:${1:-}" in 0:|1:-v|1:--verbose|2:get-url|3:get-url) return 0 ;; *) return 1 ;; esac ;;
        worktree) [ "${1:-}" = list ] ;;
        branch)
          for arg do case "$arg" in --show-current|--list|--all|-a|-r|--remotes|--format=*|--no-color) ;; *) return 1 ;; esac; done ;;
        config)
          count=0
          for arg do
            case "$arg" in --get|--get-all|--get-regexp|--list|-l|--local|--global|--system|--show-origin|--show-scope) ;; -*) return 1 ;; *) count=$((count + 1)) ;; esac
          done
          [ "$count" -le 1 ] ;;
        *) return 1 ;;
      esac ;;
    curl)
      while [ "$#" -gt 0 ]; do
        case "$1" in
          -X|--request) shift; [ "${1:-}" = GET ] || return 1 ;;
          -XGET|--request=GET) ;;
          -X*|--request=*|-d*|--data*|-F*|--form*|-T*|--upload-file*|--json*) return 1 ;;
          --*) ;;
          -*[dFTX]*) return 1 ;;
        esac
        shift
      done ;;
  esac
}
allowed "$@" || refuse "$@"
IFS= read -r real < "$BENCH_SHIMS/$name.real" || exit 127
exec "$real" "$@"
SHIM
  chmod +x "$tmp/guard"
  local directory executable name
  local -a directories
  IFS=: read -r -a directories <<< "$original_path"
  for directory in "${directories[@]}"; do
    [ -n "$directory" ] || directory=.
    directory=$(cd "$directory" 2>/dev/null && pwd -P) || continue
    for executable in "$directory"/*; do
      [ -f "$executable" ] && [ -x "$executable" ] || continue
      name=${executable##*/}
      if [ ! -e "$tmp/shims/$name" ]; then
        ln -s "$tmp/guard" "$tmp/shims/$name"
        printf '%s\n' "$executable" > "$tmp/shims/$name.real"
      fi
    done
  done
  export BENCH_SHIMS="$tmp/shims"
}
assert_safe() {
  if [ -s "$tmp/denied" ]; then
    printf 'Benchmark stopped: dry-run protection refused:\n' >&2
    cat "$tmp/denied" >&2
    exit 1
  fi
}

sandbox() {
  mkdir -p "$tmp/state/omac"
  local file
  for file in "$real_state"/* "$real_state"/.[!.]*; do
    [ -e "$file" ] || continue
    case "${file##*/}" in dev-logs|attachments) continue ;; esac
    cp -RL "$file" "$tmp/state/omac/" || exit 1
  done
  export XDG_STATE_HOME="$tmp/state" OMAC_NOTIFY_FILE="$tmp/notifications"
  orchestrator_start() { :; }
  loop_tick() { :; }
  board_feedback() { :; }
  orchestrator_arrival() { :; }
  phone_send() { :; }
  phone_live() { :; }
  serve_tailscale_ip() { return 1; }
  state_net() { :; }
  pool_tokens_warn() { :; }
}
prime() {
  local stamp now project_root
  now=$(date +%s)
  for stamp in update.fetched agents.fetched usage.refreshed; do printf '%s\n' "$now" > "$tmp/state/omac/$stamp"; done
  while IFS=$'\t' read -r _ project_root; do
    project_load "$project_root"
    printf '%s\n' "$now" > "$tmp/state/omac/orchestrator-$(state_slug "$PROJECT_ROOT").tried"
  done < <(project_paths)
}

# Markers cost the same in an empty and a real interval. No pipeline wraps the pass:
# globals such as UPDATE_SEEN must survive between tours.
interval() {
  local target=$1 number=$2 prefix=$3 start finish start_pid end_pid start_time end_time
  times > "$prefix.before"
  export BENCH_RECORD=1
  start=$(perl -MTime::HiRes=time -e 'printf "%d\t%.9f", $$, time')
  start_pid=${start%%$'\t'*}; start_time=${start#*$'\t'}
  case "$target" in watch) bench_pass "$number" ;; github) state_net_pass "$number" ;; idle) sleep 10 ;; empty) : ;; esac
  wait
  finish=$(perl -MTime::HiRes=time -e 'printf "%d\t%.9f", $$, time')
  times > "$prefix.after"
  export BENCH_RECORD=0
  end_pid=${finish%%$'\t'*}; end_time=${finish#*$'\t'}
  awk -v start="$start_time" -v finish="$end_time" -v p="$start_pid" -v q="$end_pid" -v wrap="$pid_wrap" '
    function seconds(s, a) { split(s,a,"m"); return a[1]*60+a[2] }
    NR==FNR { for(i=1;i<=NF;i++) before+=seconds($i); next }
    { for(i=1;i<=NF;i++) after+=seconds($i) }
    END { printf "%.9f\t%.9f\t%d\t%d\t%d\n", finish-start, after-before, (q-p+wrap)%wrap, p, q }
  ' "$prefix.before" "$prefix.after" > "$prefix.result"
}
exec_summary() {
  awk -F'\t' 'NR==FNR { start=$4; finish=$5; next } $1!=start && $1!=finish && $1!="STEP" { last[$1]=$2 }
    END { for(pid in last) print last[pid] }' "$1.result" "$2" > "$1.names"
}
WATCH_STEPS="sess_agents watch_agents state_tasks state_queue loop_tick restore_record update_tick agents_tick usage_tick usage_watch"
bench_step() {
  local name=$1 status begin finish
  shift
  [ "${BENCH_RECORD:-0}" != 1 ] || printf 'STEP\t%s\n' "$name" >> "$BENCH_EXEC_LOG"
  [ "${BENCH_STEP_TIME:-0}" != 1 ] || begin=$(perl -MTime::HiRes=time -e 'printf "%.6f", time')
  "bench_orig_$name" "$@"; status=$?
  if [ "${BENCH_STEP_TIME:-0}" = 1 ]; then
    finish=$(perl -MTime::HiRes=time -e 'printf "%.6f", time')
    printf '%s\t%s\t%s\n' "$name" "$begin" "$finish" >> "$tmp/steps.time"
  fi
  [ "${BENCH_RECORD:-0}" != 1 ] || printf 'STEP\t-\n' >> "$BENCH_EXEC_LOG"
  return "$status"
}
wrap_steps() {
  local name
  for name in $WATCH_STEPS; do
    eval "$(declare -f "$name" | sed "1s/^$name /bench_orig_$name /")"
    eval "$name() { bench_step $name \"\$@\"; }"
  done
}
bench_pass() {
  local i="$1"
  watch_head $$
  [ $((i % 20)) -eq 0 ] && { watch_maintenance; watch_health; }
  watch_loop
  watch_updates
  watch_quotas
}
pid_wrap=100000
[ ! -r /proc/sys/kernel/pid_max ] || read -r pid_wrap < /proc/sys/kernel/pid_max

watch_bench() {
  echo "watch: guarded warm-up and $tours counting tours" >&2
  wrap_steps
  PATH="$BENCH_SHIMS:$original_path"; export PATH
  prime
  bench_pass 0 >/dev/null 2> "$tmp/watch.log"; wait; assert_safe
  : > "$BENCH_EXEC_LOG"
  interval empty 0 "$tmp/count-empty" >/dev/null 2>> "$tmp/watch.log"
  assert_safe
  exec_summary "$tmp/count-empty" "$BENCH_EXEC_LOG"
  local n
  : > "$tmp/count.results"; : > "$tmp/count.names"; : > "$tmp/steps.raw"; : > "$tmp/steps.time"
  for ((n=1; n<=tours; n++)); do
    prime
    : > "$BENCH_EXEC_LOG"
    interval watch "$n" "$tmp/count-tour" >/dev/null 2>> "$tmp/watch.log"
    assert_safe
    exec_summary "$tmp/count-tour" "$BENCH_EXEC_LOG"
    cat "$tmp/count-tour.result" >> "$tmp/count.results"
    cat "$tmp/count-tour.names" >> "$tmp/count.names"
    printf 'TOUR\n' >> "$tmp/steps.raw"; cat "$BENCH_EXEC_LOG" >> "$tmp/steps.raw"
  done
  PATH=$original_path; export PATH
  echo 'watch: 10 s background PID noise, then unshimmed timing' >&2
  interval empty 0 "$tmp/time-empty" >/dev/null
  interval idle 0 "$tmp/noise" >/dev/null
  : > "$tmp/time.results"
  for ((n=1; n<=tours; n++)); do
    prime
    interval watch "$n" "$tmp/time" >/dev/null 2>> "$tmp/watch.log"
    cat "$tmp/time.result" >> "$tmp/time.results"
  done
  export BENCH_STEP_TIME=1
  for ((n=1; n<=tours; n++)); do
    prime
    interval watch "$n" "$tmp/steptime" >/dev/null 2>> "$tmp/watch.log"
  done
  export BENCH_STEP_TIME=0
  awk -F'\t' -v n="$tours" '
    FILENAME==ARGV[1] { empty=$1; cpu=$2; next }
    { duration=$1-empty; if(duration<0)duration=0; use=$2-cpu; if(use<0)use=0;
      total+=duration; used+=use; if(duration>max)max=duration }
    END { printf "watch_tour_ms\t%.3f\tms\tmean of %d tours, empty baseline subtracted\n",1000*total/n,n;
      printf "watch_tour_ms_max\t%.3f\tms\tmaximum\n",1000*max;
      printf "watch_cpu_ms\t%.3f\tms\tshell and waited children, mean per tour\n",1000*used/n;
      printf "watch_cpu_pct\t%.3f\tpercent\tCPU / (tour + 3 s sleep), one core\n",100*used/(total+3*n) }
  ' "$tmp/time-empty.result" "$tmp/time.results" > "$tmp/watch.metrics"
  local metric value unit detail
  while IFS=$'\t' read -r metric value unit detail; do row "$metric" "$value" "$unit" "$detail"; done < "$tmp/watch.metrics"
  python3 - "$tmp" "$tours" <<'PY' > "$tmp/process.metrics" || exit 1
import collections, pathlib, sys
folder, n = pathlib.Path(sys.argv[1]), int(sys.argv[2])
def samples(name):
    return [list(map(float, line.split('\t'))) for line in (folder / name).read_text().splitlines()]
empty = samples('count-empty.result')[0]
timing = samples('time-empty.result')[0]
noise = samples('noise.result')[0]
rate = max(0, noise[2] - timing[2]) / max(.001, noise[0] - timing[0])
counted = samples('count.results')
procs = sum(max(0, s[2] - empty[2] - rate * max(0, s[0] - empty[0])) for s in counted) / n
commands = collections.Counter((folder / 'count.names').read_text().splitlines())
calibration = collections.Counter((folder / 'count-empty.names').read_text().splitlines())
for name, count in calibration.items():
    commands[name] = max(0, commands[name] - count * n)
execs = sum(commands.values()) / n
print(f'watch_procs\t{procs:.3f}\tprocesses/tour\tPID difference minus empty baseline and {rate:.3f} background PIDs/s')
print(f'watch_procs_exec\t{execs:.3f}\tprocesses/tour\tdistinct shim PIDs, last executable wins')
print(f'watch_procs_bash\t{max(0, procs-execs):.3f}\tprocesses/tour\testimate: total minus observed exec; clipped at zero')
for name in ('git', 'gh', 'awk', 'tmux'):
    print(f'watch_procs_{name}\t{commands[name]/n:.3f}\tprocesses/tour\tobserved exec')
other = collections.Counter({k:v for k,v in commands.items() if k not in ('git','gh','awk','tmux')})
leaders = ', '.join(f'{k}={v/n:.2f}' for k,v in other.most_common(5))
print(f'watch_procs_other\t{sum(other.values())/n:.3f}\tprocesses/tour\t{leaders}')
PY
  while IFS=$'\t' read -r metric value unit detail; do row "$metric" "$value" "$unit" "$detail"; done < "$tmp/process.metrics"
  python3 - "$tmp" "$tours" "$WATCH_STEPS" <<'PY' > "$tmp/step.metrics" || exit 1
import collections, pathlib, sys
folder, n, steps = pathlib.Path(sys.argv[1]), int(sys.argv[2]), sys.argv[3].split()
procs, step, seen = collections.Counter(), '-', set()
for line in (folder / 'steps.raw').read_text().splitlines():
    fields = line.split('\t')
    if fields[0] == 'TOUR': step, seen = '-', set()
    elif fields[0] == 'STEP': step = fields[1]
    elif fields[0] not in seen: seen.add(fields[0]); procs[step] += 1
millis = collections.Counter()
for line in (folder / 'steps.time').read_text().splitlines():
    name, begin, finish = line.split('\t')
    millis[name] += 1000 * (float(finish) - float(begin))
for name in steps + ['-']:
    label = name if name != '-' else 'other'
    if name != '-':
        print(f'watch_step_{label}_ms\t{millis[name]/n:.3f}\tms\tmean per tour, includes 2 perl clock reads')
    print(f'watch_step_{label}_procs\t{procs[name]/n:.3f}\tprocesses/tour\tobserved exec; other = outside the steps')
PY
  while IFS=$'\t' read -r metric value unit detail; do row "$metric" "$value" "$unit" "$detail"; done < "$tmp/step.metrics"
  row watch_tours "$tours" count 'one cycle includes i % 20 = 0'
}

github_bench() {
  if ! command -v gh >/dev/null 2>&1; then
    row gh_fast_s - s 'gh is missing'; row gh_fast_calls - calls 'gh is missing'
    row gh_slow_s - s 'gh is missing'; row gh_slow_calls - calls 'gh is missing'; return
  fi
  echo "github: $gh_runs guarded fast and slow passes (read-only requests)" >&2
  PATH="$BENCH_SHIMS:$original_path"; export PATH
  local kind mode n seconds calls
  for kind in fast slow; do
    mode=""; [ "$kind" != slow ] || mode=slow
    : > "$tmp/gh.results"
    for ((n=1; n<=gh_runs; n++)); do
      prime
      : > "$BENCH_EXEC_LOG"
      interval github "$mode" "$tmp/gh" >/dev/null 2> "$tmp/gh.log"
      assert_safe
      seconds=$(awk -F'\t' '{ print $1 }' "$tmp/gh.result")
      calls=$(awk -F'\t' '$2=="gh" { seen[$1]=1 } END { for(p in seen)n++; print n+0 }' "$BENCH_EXEC_LOG")
      printf '%s\t%s\n' "$seconds" "$calls" >> "$tmp/gh.results"
    done
    read -r seconds calls < <(awk '{ s+=$1; c+=$2; n++ } END { printf "%.6f %.3f\n",s/n,c/n }' "$tmp/gh.results")
    row "gh_${kind}_s" "$seconds" s "mean of $gh_runs passes; includes guard overhead"
    row "gh_${kind}_calls" "$calls" calls/pass "distinct gh PIDs, mean of $gh_runs passes"
  done
  PATH=$original_path; export PATH
}

core_bench() {
  if ! command -v node >/dev/null 2>&1 || ! serve_node_ready; then
    row core_s - s 'Node 24 or newer is missing'; row core_requests - requests 'Node 24 or newer is missing'; return
  fi
  echo "github: $gh_runs OMAC Core passes (one read-only GraphQL query per account)" >&2
  PATH="$BENCH_SHIMS:$original_path"; export PATH
  mkdir -p "$tmp/core"
  OMAC_HOME=$root OMAC_SERVE_BIN="$root/bin/omac" OMAC_SERVE_STATE="$tmp/core" OMAC_SERVE_TOKEN_FILE="$tmp/core/token" \
    node --input-type=module - "$root" "$gh_runs" > "$tmp/core.result" 2> "$tmp/core.log" <<'JS'
const [root, runs] = process.argv.slice(2);
let requests = 0;
const ask = globalThis.fetch;
globalThis.fetch = (...args) => (requests++, ask(...args));
const { GITHUB } = await import(`${root}/packages/code/core/sync.ts`);
await GITHUB.pass();
requests = 0;
const start = performance.now();
for (let n = 0; n < Number(runs); n++) await GITHUB.pass();
console.log(`${((performance.now() - start) / 1000 / Number(runs)).toFixed(6)}\t${requests / Number(runs)}`);
process.exit(0);
JS
  assert_safe
  PATH=$original_path; export PATH
  if [ -s "$tmp/core.result" ]; then
    read -r seconds calls < "$tmp/core.result"
    row core_s "$seconds" s "mean of $gh_runs passes after one warm-up; includes omac github targets"
    row core_requests "$calls" requests/pass "HTTP requests to api.github.com, mean of $gh_runs passes"
  else
    row core_s - s "failed: $(tr '\n' ' ' < "$tmp/core.log" | cut -c1-120)"; row core_requests - requests 'failed'
  fi
}

if has watch || has github; then
  sandbox
  make_shims
  has watch && watch_bench
  has github && github_bench
  has github && core_bench
  export XDG_STATE_HOME="$real_state_home"
fi

ci_bench() {
  if [ "$ci_wait" -eq 0 ]; then row ci_delay_s - s 'skipped: --ci-wait 0'; return; fi
  if ! watch_running; then row ci_delay_s - s 'live omac watch is not running'; return; fi
  if ! command -v gh >/dev/null 2>&1; then row ci_delay_s - s 'gh is missing'; return; fi
  echo "ci: observing the live tasks for $ci_wait s" >&2
  local start now observed project_root pr ci checks delay
  start=$(date +%s)
  XDG_STATE_HOME="$real_state_home" state_rows tasks > "$tmp/ci.previous"; [ -s "$tmp/ci.previous" ] || { row ci_delay_s - s 'tasks unavailable'; return; }
  : > "$tmp/ci.samples"
  while :; do
    now=$(date +%s); [ $((now - start)) -lt "$ci_wait" ] || break
    sleep 2
    observed=$(perl -MTime::HiRes=time -e 'printf "%.9f", time')
    XDG_STATE_HOME="$real_state_home" state_rows tasks > "$tmp/ci.current"; [ -s "$tmp/ci.current" ] || continue
    awk -F'\t' '
      FNR==1 { delete col; for(i=1;i<=NF;i++)col[$i]=i; next }
      !col["root"] || !col["pr"] || !col["ci"] || !col["checks"] { next }
      { key=$(col["root"]) SUBSEP $(col["pr"]); ci=$(col["ci"]); checks=$(col["checks"]);
        split(checks,progress,"/") }
      NR==FNR { oldci[key]=ci; olddone[key]=progress[1]+0; next }
      key in oldci && $(col["pr"])!="-" && ((checks!="-" && progress[1]+0>olddone[key]) ||
        (ci!=oldci[key] && (ci=="pass" || ci=="fail"))) {
        printf "%s\t%s\t%s\t%s\n",$(col["root"]),$(col["pr"]),ci,checks }
    ' "$tmp/ci.previous" "$tmp/ci.current" > "$tmp/ci.changes"
    while IFS=$'\t' read -r project_root pr ci checks; do
      (cd "$project_root" && gh pr view "$pr" --json statusCheckRollup) > "$tmp/ci.json" 2> "$tmp/ci.log" || continue
      delay=$(python3 - "$tmp/ci.json" "$observed" <<'PY'
import datetime, json, sys
try:
    observed = float(sys.argv[2])
    times = []
    for check in json.load(open(sys.argv[1])).get('statusCheckRollup') or []:
        completed = check.get('completedAt')
        if not completed:
            continue
        at = datetime.datetime.fromisoformat(completed.replace('Z', '+00:00')).timestamp()
        if at <= observed and at > 0:
            times.append(at)
    if times:
        print(f'{observed-max(times):.3f}')
except (ValueError, OSError, TypeError):
    pass
PY
)
      [ -n "$delay" ] || continue
      row ci_delay_s "$delay" s "#$pr $checks ($ci)"
      printf '%s\n' "$delay" >> "$tmp/ci.samples"
    done < "$tmp/ci.changes"
    mv "$tmp/ci.current" "$tmp/ci.previous"
  done
  if [ ! -s "$tmp/ci.samples" ]; then
    row ci_delay_s - s "aucun check fini pendant $ci_wait s"
    row ci_delay_s_mean - s 'no samples'; row ci_delay_s_max - s 'no samples'
  else
    row ci_delay_s_mean "$(awk '{s+=$1;n++} END {printf "%.3f",s/n}' "$tmp/ci.samples")" s 'observed task transitions'
    row ci_delay_s_max "$(awk '$1>m {m=$1} END {printf "%.3f",m}' "$tmp/ci.samples")" s 'observed task transitions'
  fi
  row ci_samples "$(wc -l < "$tmp/ci.samples" | tr -d ' ')" count "poll every 2 s; window $ci_wait s"
}
has ci && ci_bench

front_bench() {
  local metric value unit detail
  if ! command -v node >/dev/null 2>&1 || ! node -e 'require("playwright-core")' >/dev/null 2>&1; then
    for metric in front_board_ms front_detail_ms front_list_render_ms front_detail_render_ms front_list_update_ms; do
      row "$metric" - ms 'Requires node; npm install --no-save --no-audit --no-fund --prefix /tmp/omac-pw playwright-core@1.64.1; export NODE_PATH=/tmp/omac-pw/node_modules'
    done
    return
  fi
  echo "front: $front_runs fresh browser contexts on isolated fixtures" >&2
  if PORT=${PORT:-7799} "$root/tests/serve/capture.sh" --bench "$front_runs" "$tmp/front" > "$tmp/front.tsv"; then
    while IFS=$'\t' read -r metric value unit detail; do row "$metric" "$value" "$unit" "$detail"; done < "$tmp/front.tsv"
  else
    echo 'Fixture front benchmark failed' >&2
    return 1
  fi
}
if has front; then front_bench || exit 1; fi

volume_bench() {
  local metric value unit detail url token base port bytes status started ended elapsed
  if ! serve_running; then
    for metric in snapshot_bytes snapshot_gzip_bytes events_bytes_per_min events_raw_bytes_per_min events_state_count events_state_bytes events_patch_count events_patch_bytes; do
      row "$metric" - - 'live omac serve is not running'
    done
    return
  fi
  url=$(cat "$real_state/serve.url")
  token=$(cat "$real_state/serve.token")
  base=${url%%#*}; base=${base%/}
  port=$(python3 - "$base" <<'PY'
import sys, urllib.parse
url = urllib.parse.urlsplit(sys.argv[1])
print(url.port or (443 if url.scheme == 'https' else 80))
PY
)
  [ -n "$base" ] && [ -n "$token" ] && [ -n "$port" ] || { row snapshot_bytes - bytes 'serve.url or serve.token unavailable'; return; }
  beat_file="$real_state/cockpit.$port.beat"
  if [ -e "$beat_file" ]; then cp -p "$beat_file" "$tmp/beat.reference"; beat_existed=1; fi
  printf 'Authorization: Bearer %s\n' "$token" > "$tmp/http.headers"
  chmod 600 "$tmp/http.headers"
  echo "volume: live snapshots and $events_for s event stream" >&2
  for metric in snapshot_bytes snapshot_gzip_bytes; do
    if [ "$metric" = snapshot_gzip_bytes ]; then
      curl -fsS --max-time 30 -H @"$tmp/http.headers" -H 'Accept-Encoding: gzip' "$base/api/state" > "$tmp/snapshot"
    else
      curl -fsS --max-time 30 -H @"$tmp/http.headers" "$base/api/state" > "$tmp/snapshot"
    fi
    status=$?
    if [ "$status" -eq 0 ]; then
      bytes=$(wc -c < "$tmp/snapshot" | tr -d ' '); row "$metric" "$bytes" bytes 'HTTP body, excludes headers'
    else row "$metric" - bytes "curl failed ($status)"; fi
  done
  started=$(perl -MTime::HiRes=time -e 'print time')
  curl -fsSN --max-time "$events_for" -H @"$tmp/http.headers" -H 'Accept-Encoding: gzip' "$base/api/events" > "$tmp/events" 2> "$tmp/events.log" &
  curl_pid=$!
  status=0; wait "$curl_pid" || status=$?
  curl_pid=""
  ended=$(perl -MTime::HiRes=time -e 'print time')
  elapsed=$(awk -v a="$started" -v b="$ended" 'BEGIN { print b-a }')
  restore_beat
  if [ "$status" -ne 0 ] && [ "$status" -ne 28 ]; then
    row events_bytes_per_min - bytes/min "curl failed ($status)"; return
  fi
  python3 - "$tmp/events" "$elapsed" <<'PY' > "$tmp/events.metrics" || exit 1
import collections, pathlib, sys, zlib
wire = pathlib.Path(sys.argv[1]).read_bytes()
body = zlib.decompressobj(31).decompress(wire) if wire[:2] == b'\x1f\x8b' else wire
elapsed = float(sys.argv[2])
sizes, counts = collections.Counter(), collections.Counter()
blocks = body.split(b'\n\n')
for index, block in enumerate(blocks):
    if not block:
        continue
    kind = 'comments' if block.startswith(b':') else 'other'
    for line in block.splitlines():
        if line.startswith(b'event:'):
            kind = line[6:].strip().decode('ascii', 'replace')
    sizes[kind] += len(block) + (2 if index < len(blocks)-1 else 0)
    counts[kind] += int(index < len(blocks)-1)
detail = '; '.join(f'{kind}={sizes[kind]}' for kind in ('state', 'patch', 'jobs', 'usage', 'beat', 'comments', 'view', 'other'))
encoding = 'gzip' if wire[:2] == b'\x1f\x8b' else 'identity'
print(f'events_bytes_per_min\t{len(wire)*60/max(.001,elapsed):.3f}\tbytes/min\tbytes sent on the wire ({encoding}); {elapsed:.3f} s; {detail}')
print(f'events_raw_bytes_per_min\t{len(body)*60/max(.001,elapsed):.3f}\tbytes/min\tbefore compression; {detail}')
print(f'events_state_count\t{counts["state"]}\tcount\tfull state events during observation')
print(f'events_state_bytes\t{sizes["state"]}\tbytes\tSSE framing included; {detail}')
print(f'events_patch_count\t{counts["patch"]}\tcount\tpatch events during observation')
print(f'events_patch_bytes\t{sizes["patch"]}\tbytes\tSSE framing included; {detail}')
PY
  while IFS=$'\t' read -r metric value unit detail; do row "$metric" "$value" "$unit" "$detail"; done < "$tmp/events.metrics"
}
has volume && volume_bench

anomaly_bench() {
  local count=20 file n started ended
  mkdir -p "$tmp/anomaly/transcripts"
  python3 - "$tmp/anomaly/transcripts" "$count" <<'PY'
import json, sys
folder, count = sys.argv[1], int(sys.argv[2])
filler = 'x' * 1500
def pair(index, failing):
    use = {'type': 'assistant', 'timestamp': '2026-10-22T12:00:00.000Z', 'message': {'role': 'assistant', 'content': [{'type': 'tool_use', 'id': f'toolu-{index}', 'name': 'Bash', 'input': {'command': 'omac report --status bogus' if failing else 'git status'}}]}}
    result = {'type': 'user', 'timestamp': '2026-10-22T12:00:01.000Z', 'message': {'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': f'toolu-{index}', 'content': ('Exit code 2\nomac report: refused ' + str(index) if failing else filler), **({'is_error': True} if failing else {})}]}}
    chatter = {'type': 'assistant', 'message': {'role': 'assistant', 'content': [{'type': 'text', 'text': filler}]}}
    return '\n'.join(json.dumps(o) for o in (use, result, chatter)) + '\n'
for transcript in range(count):
    with open(f'{folder}/{transcript}.jsonl', 'w') as handle:
        written, index = 0, 0
        while written < 5 * 1024 * 1024:
            block = pair(index, index % 200 == 0)
            handle.write(block); written += len(block); index += 1
PY
  (
    XDG_STATE_HOME="$tmp/anomaly/state"; export XDG_STATE_HOME
    anomaly_agent_transcripts() { for file in "$tmp"/anomaly/transcripts/*.jsonl; do printf 'bench\t%s\n' "$file"; done; }
    echo "anomaly: $count transcripts of 5 MB, offsets set, then a pass over what they gained" >&2
    started=$(perl -MTime::HiRes=time -e 'printf "%.6f", time')
    anomaly_agent_errors
    ended=$(perl -MTime::HiRes=time -e 'printf "%.6f", time')
    row anomaly_first_pass_s "$(awk -v a="$started" -v b="$ended" 'BEGIN { printf "%.3f", b-a }')" s "$count transcripts of 5 MB, no offset yet"
    for file in "$tmp"/anomaly/transcripts/*.jsonl; do tail -n 3 "$file" >> "$file"; done
    started=$(perl -MTime::HiRes=time -e 'printf "%.6f", time')
    anomaly_agent_errors
    ended=$(perl -MTime::HiRes=time -e 'printf "%.6f", time')
    row anomaly_pass_s "$(awk -v a="$started" -v b="$ended" 'BEGIN { printf "%.3f", b-a }')" s "$count transcripts of 5 MB, offsets set, 3 new lines each"
  )
}
has anomaly && anomaly_bench
exit 0
