# shellcheck shell=bash
# omac — `omac supervise`: the Supervisor. Claude Code's PermissionRequest hook
# (sess_claude_hooks) runs `omac supervise permission`, which answers a request
# by the rules (supervise/rules.default, then the machine's supervise.local),
# a Bash line judged on the commands it really runs (packages/agents/core/bashTree.ts, a syntax
# tree with a risk level: medium and high are never allowed by rule, high is asked
# by the PreToolUse hook too, see docs/SUPERVISOR.md):
# a deny rule refuses, allow rules for every command of a Bash chain allow,
# anything else asks you as before. A deny is kept only for what cannot be undone
# or is dangerous (#1384). Its PreToolUse hook runs the same command on
# every tool call and only ever refuses, so deny rules hold in every permission
# mode, auto included, where no PermissionRequest comes. Off unless
# OMAC_SUPERVISOR=on, but for the task guard (supervise_task_guard, supervise/task-guard, #1262), always on for the agent
# of a task. Sourced by bin/omac.
#
# On a worker (#1189, docs/WORKERS.md § 6) the hook does not decide: it sends the request and the
# facts only that machine can read (supervise_worker_facts) to the Core, which decides with the
# VPS's settings and rules (primitive supervise-decide, SUPERVISE_REMOTE) and alone writes
# supervise.tsv. Without an answer it never allows: the worktree guard and the deny rules of
# rules.default still hold there, anything else is asked.
#
# supervise.tsv in the state dir, one row per decision (read by name, "-" for empty):
#   ts path number kind action tool subject rule
#   kind    permission loop
#   action  allow deny ask (permission); take release retry escalate (loop)
#
# The contract the Orchestrator calls (stable; values may be added, never renamed):
#   omac supervise status [--json]   a row per loop task: root number phase need last_decision updated
#   omac supervise log [--since EPOCH] [--json]
#   omac supervise take ROOT N | release ROOT N | act ROOT N retry|escalate
#   exit: 0 done, 2 unknown task, 3 refused (the task is not in a state that allows it)

SUPERVISE_HEADER=$'ts\tpath\tnumber\tkind\taction\ttool\tsubject\trule'

supervise_log_file() { state_file supervise.tsv; }
supervise_rules_default() { printf '%s/supervise/rules.default' "$OMAC_HOME"; }
supervise_rules_local() { printf '%s/supervise.local' "$OMAC_HOME"; }

# The rules, $OMAC_HOME in a pattern written as omac's folder by its own path, and again by
# the path its link points to; $OMAC_TMP as the agents' TMPDIRs (agent_tmp_root). For a worker's
# request (SUPERVISE_REMOTE), those of the worker. A worker's own supervise.local is never read (SUPERVISE_DEFAULT_ONLY).
supervise_rules() {
  local rules_local rules_home="$OMAC_HOME" rules_home_real rules_tmp
  rules_local=$(supervise_rules_local)
  [ -z "${SUPERVISE_DEFAULT_ONLY:-}" ] || rules_local=/dev/null
  rules_home_real=$(cd "$OMAC_HOME" 2>/dev/null && pwd -P)
  rules_tmp=$(agent_tmp_root)
  if [ -n "${SUPERVISE_REMOTE:-}" ]; then rules_home="$SUPERVISE_FACT_HOME" rules_home_real="$SUPERVISE_FACT_HOME_REAL" rules_tmp="$SUPERVISE_FACT_TMP"; fi
  cat "$(supervise_rules_default)" "$rules_local" 2>/dev/null | grep -vE '^[[:space:]]*(#|$)' \
    | awk 'BEGIN { FS = OFS = "\t" } $1 != "qa" { print; next } ENVIRON["OMAC_QA"] == 1 { sub(/^qa\t/, ""); print }' \
    | SUPERVISE_HOME="$rules_home" SUPERVISE_HOME_REAL="$rules_home_real" SUPERVISE_TMP="$rules_tmp" awk '
      function swap(line, token, path,   at, out) {
        out = ""
        while ((at = index(line, token)) > 0) { out = out substr(line, 1, at - 1) path; line = substr(line, at + length(token)) }
        return out line
      }
      { $0 = swap($0, "$OMAC_TMP", ENVIRON["SUPERVISE_TMP"]) }
      index($0, "$OMAC_HOME") == 0 { print; next }
      { print swap($0, "$OMAC_HOME", ENVIRON["SUPERVISE_HOME"]) }
      ENVIRON["SUPERVISE_HOME_REAL"] != "" && ENVIRON["SUPERVISE_HOME_REAL"] != ENVIRON["SUPERVISE_HOME"] { print swap($0, "$OMAC_HOME", ENVIRON["SUPERVISE_HOME_REAL"]) }'
}

supervise_log_ensure() {
  [ -s "$(supervise_log_file)" ] || printf '%s\n' "$SUPERVISE_HEADER" > "$(supervise_log_file)"
}

# supervise_log_add PATH KIND ACTION TOOL SUBJECT RULE
supervise_log_add() {
  local path="$1" kind="$2" action="$3" tool="$4" subject number
  subject=$(printf '%s' "$5" | tr '\t\n' '  ' | redact_secrets | cut -c1-200)
  number=$(basename "$path" | sed -n 's/^\([0-9][0-9]*\)-.*/\1/p')
  supervise_log_ensure
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$(date +%s)" "$path" "${number:--}" "$kind" "$action" "$tool" "${subject:--}" "${6:--}" >> "$(supervise_log_file)"
}

# supervise_rule_match KIND TOOL SUBJECT: the first rule of that kind that fits, on stdout.
# A path rule (any tool but Bash) ignores case on macOS, whose disk does (#610).
supervise_rule_match() {
  local kind="$1" tool="$2" subject="$3" rule_kind rule_tool pattern found=1 nocase=""
  if [ "$tool" != Bash ] && supervise_disk_nocase && ! shopt -q nocasematch; then shopt -s nocasematch; nocase=1; fi
  while IFS=$'\t' read -r rule_kind rule_tool pattern; do
    [ "$rule_kind" = "$kind" ] && [ "$rule_tool" = "$tool" ] || continue
    if [ -n "${SUPERVISE_RM_TEMP:-}" ]; then case "$pattern" in 'rm -rf /*'|'rm -rf ~*'|'rm -rf $HOME*') continue ;; esac; fi
    # shellcheck disable=SC2254
    case "$subject" in $pattern) printf '%s' "$pattern"; found=0; break ;; esac
  done < <(supervise_rules)
  [ -z "$nocase" ] || shopt -u nocasematch
  return "$found"
}

supervise_disk_nocase() {
  if [ -n "${SUPERVISE_REMOTE:-}" ]; then [ "${SUPERVISE_FACT_NOCASE:-}" = 1 ]; else ! on_linux; fi
}

# A test command allowed by rule runs code the agent can change: it is allowed only while
# its script (tests/run.sh and the tests/run/*.sh it sources, none added) or package.json
# (npm test, npm run) is as committed in CWD.
supervise_runs_edited() {
  local segment="$1" cwd="$2" files
  case "$segment" in
    tests/run.sh|"tests/run.sh "*|./tests/run.sh|"./tests/run.sh "*) files="tests/run.sh tests/run" ;;
    "npm test"*|"npm run "*) files=package.json ;;
    *) return 1 ;;
  esac
  if [ -n "${SUPERVISE_REMOTE:-}" ]; then
    case "$files" in package.json) [ "${SUPERVISE_FACT_PACKAGE_EDITED:-1}" = 1 ] ;; *) [ "${SUPERVISE_FACT_TESTS_EDITED:-1}" = 1 ] ;; esac
    return
  fi
  [ -n "$cwd" ] || return 0
  # shellcheck disable=SC2086
  ! git -C "$cwd" diff --quiet HEAD -- $files 2>/dev/null \
    || [ -n "$(git -C "$cwd" ls-files --others --exclude-standard -- $files 2>/dev/null)" ]
}

supervise_segments() {
  printf '%s\n' "$1" | awk '{ gsub(/&&|\|\||[&;|]/, "\n"); print }' \
    | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' | grep -v '^$'
}

# The commands of a Bash line as a deny rule must see them (#597): split on chains, pipes and
# what runs nested ($(…), backticks, a subshell, a group), each one normalized: quotes and a
# leading backslash gone, spaces squeezed, VAR=value, env (and its options), command, exec,
# nohup, time and builtin taken off the front, git's global options (-C, -c, --git-dir,
# --work-tree, --no-pager, -P) dropped, and rm's -r and -f, however written, as -rf.
supervise_deny_segments() {
  printf '%s\n' "$1" | awk '{ gsub(/&&|\|\||\$\(|[&;|`(){}]/, "\n"); print }' | awk '
    BEGIN { quote = sprintf("%c", 39) }
    {
      gsub(/"/, ""); gsub(quote, ""); sub(/^[[:space:]]*\\/, "")
      n = split($0, w, /[[:space:]]+/); k = 0
      for (i = 1; i <= n; i++) if (w[i] != "") v[++k] = w[i]
      if (!k) next
      i = 1
      while (i <= k) {
        if (v[i] ~ /^[A-Za-z_][A-Za-z0-9_]*=/ || v[i] == "command" || v[i] == "exec" || v[i] == "nohup" || v[i] == "time" || v[i] == "builtin") { i++; continue }
        if (v[i] == "env") { i++; while (i <= k && (v[i] ~ /^-/ || v[i] ~ /^[A-Za-z_][A-Za-z0-9_]*=/)) i++; continue }
        break
      }
      if (i > k) next
      out = v[i]
      if (v[i] == "git") {
        for (i++; i <= k; i++) {
          if (v[i] == "-C" || v[i] == "-c" || v[i] == "--git-dir" || v[i] == "--work-tree" || v[i] == "--namespace") { i++; continue }
          if (v[i] ~ /^--(git-dir|work-tree|namespace)=/ || v[i] == "--no-pager" || v[i] == "-P" || v[i] == "--paginate" || v[i] == "-p" || v[i] == "--bare" || v[i] == "--no-replace-objects") continue
          break
        }
        for (; i <= k; i++) out = out " " v[i]
      } else if (v[i] == "rm") {
        r = 0; f = 0; rest = ""
        for (i++; i <= k; i++) {
          if (v[i] == "--recursive") r = 1
          else if (v[i] == "--force") f = 1
          else if (v[i] ~ /^-[A-Za-z]+$/) { if (v[i] ~ /[rR]/) r = 1; if (v[i] ~ /f/) f = 1; flags = v[i]; gsub(/[rRf]/, "", flags); if (flags != "-") rest = rest " " flags }
          else rest = rest " " v[i]
        }
        out = "rm" (r && f ? " -rf" : r ? " -r" : f ? " -f" : "") rest
      } else {
        for (i++; i <= k; i++) out = out " " v[i]
      }
      print out
    }'
}

# supervise_tree LINE: the commands LINE really runs and its risk level, from its syntax tree
# (packages/agents/core/bashTree.ts): "risk<TAB>low|medium|high<TAB>reason", then "deny<TAB>command" for each
# command run (nested ones included) and "allow<TAB>command" for each of its first level.
# Fails, so the caller falls back to the text split, when node or the parser is not there.
supervise_tree() {
  command -v node >/dev/null 2>&1 || return 1
  local out
  out=$(printf '%s' "$1" | core_node bashTree.ts 2>/dev/null) || return 1
  case "$out" in risk$'\t'*) printf '%s\n' "$out" ;; *) return 1 ;; esac
}

# supervise_heredoc_free LINE (#1317): LINE without the bodies of its heredocs, the text the commands read and do not run,
# for the text split when there is no syntax tree. The body fed to a shell, eval or source is kept: it runs.
supervise_heredoc_free() {
  printf '%s\n' "$1" | awk '
    delimiter != "" {
      line = $0
      if (tabs) sub(/^\t+/, "", line)
      if (line == delimiter) delimiter = ""
      if (keep || delimiter == "") print
      next
    }
    { print }
    match($0, /(^|[^<])<<-?[ \t]*[\047"]?[A-Za-z_][A-Za-z0-9_]*[\047"]?/) {
      head = substr($0, 1, RSTART); found = substr($0, RSTART, RLENGTH)
      sub(/^[^<]?<</, "", found); tabs = sub(/^-/, "", found); sub(/^[ \t]*/, "", found); gsub(/[\047"]/, "", found)
      keep = head substr($0, RSTART, RLENGTH) ~ /(^|[ \t\/;&|(])(bash|sh|zsh|dash|ksh|eval|source|\.)[ \t]*(-[A-Za-z]+[ \t]*)*[^<]?<</
      delimiter = found
    }'
}

# The commands of a Bash line a deny rule is tried on: those of its syntax tree, else the text split without heredoc bodies.
supervise_deny_lines() {
  local tree
  if tree=$(supervise_tree "$1"); then printf '%s\n' "$tree" | sed -n 's/^deny\t//p'
  else supervise_deny_segments "$(supervise_heredoc_free "$1")"
  fi
}

# supervise_temp_inside PATH: what PATH names inside a temp folder (/tmp/, /private/tmp/, $TMPDIR/, ~/.cache/,
# $HOME/.cache/, the task's TMPDIR, inside an agent's TMPDIR on a worker's request), or fails.
supervise_temp_inside() {
  local target="$1" tmp home
  tmp=$(agent_tmp_root)
  [ -z "${SUPERVISE_REMOTE:-}" ] || tmp="${SUPERVISE_FACT_TMP:-}"
  home="${tmp%/.omac/tmp}"
  case "$target" in
    /tmp/*) printf '%s' "${target#/tmp/}"; return 0 ;;
    /private/tmp/*) printf '%s' "${target#/private/tmp/}"; return 0 ;;
    '$TMPDIR/'*) printf '%s' "${target#\$TMPDIR/}"; return 0 ;;
    '${TMPDIR}/'*) printf '%s' "${target#\$\{TMPDIR\}/}"; return 0 ;;
    '~/.cache/'*) printf '%s' "${target#\~/.cache/}"; return 0 ;;
    '$HOME/.cache/'*) printf '%s' "${target#\$HOME/.cache/}"; return 0 ;;
    '${HOME}/.cache/'*) printf '%s' "${target#\$\{HOME\}/.cache/}"; return 0 ;;
  esac
  [ -n "$tmp" ] || return 1
  case "$target" in "$home/.cache/"*) printf '%s' "${target#"$home/.cache/"}"; return 0 ;; esac
  if [ -z "${SUPERVISE_REMOTE:-}" ] && [ -n "${TMPDIR:-}" ]; then
    case "${TMPDIR%/}/" in "$tmp/"?*) case "$target" in "${TMPDIR%/}/"*) printf '%s' "${target#"${TMPDIR%/}/"}"; return 0 ;; esac ;; esac
  fi
  if [ -n "${SUPERVISE_REMOTE:-}" ]; then
    case "$target" in "$tmp/"*/?*) printf '%s' "${target#"$tmp/"}"; return 0 ;; esac
  fi
  return 1
}

# supervise_rm_temp SEGMENT SUBJECT (#1317): 0 when SEGMENT, an rm of the Bash line SUBJECT, removes only paths inside a
# temp folder (supervise_temp_inside), never the folder itself, a path with . or .., a glob or another expansion;
# $TMPDIR and $HOME only when SUBJECT does not set them.
supervise_rm_temp() {
  local segment="$1" subject="$2" rest word target inside skip=0 removes=0 words
  case "$segment" in "rm "*) ;; *) return 1 ;; esac
  rest="${subject//\$\{TMPDIR\}/}"; rest="${rest//\$TMPDIR/}"; rest="${rest//\$\{HOME\}/}"; rest="${rest//\$HOME/}"
  read -r -a words <<< "${segment#rm }"
  for word in "${words[@]}"; do
    if [ "$skip" = 1 ]; then skip=0; continue; fi
    word="${word//[\"\']/}"
    case "$word" in
      -[rRfv]|-[rRfv][rRfv]|-[rRfv][rRfv][rRfv]|--) continue ;;
      *'>'|*'<'|*'>&') skip=1; continue ;;
      *'>'*|*'<'*) continue ;;
      *[*?\[\\\`]*|-*) return 1 ;;
    esac
    case "$word" in *'$TMPDIR'*|*'${TMPDIR}'*|*'$HOME'*|*'${HOME}'*) case "$rest" in *TMPDIR*|*HOME*) return 1 ;; esac ;; esac
    target="$word"
    while [ "${target%/}" != "$target" ]; do target="${target%/}"; done
    inside=$(supervise_temp_inside "$target") || return 1
    case "/$inside/" in //|*/./*|*/../*|*'$'*|*'~'*) return 1 ;; esac
    removes=$((removes + 1))
  done
  [ "$removes" -gt 0 ]
}

# supervise_allow_match SEGMENT SUBJECT: the allow rule SEGMENT fits, rm-temp for an rm only inside temp folders.
supervise_allow_match() {
  supervise_rule_match allow Bash "$1" || { supervise_rm_temp "$1" "$2" && printf 'rm-temp'; }
}

# supervise_deny_match SEGMENT SUBJECT: the first Bash deny rule SEGMENT fits; an rm only inside temp folders
# (supervise_rm_temp) is not held by the rules on rm -rf of /, ~ and $HOME.
supervise_deny_match() {
  local segment="$1" subject="$2" rule
  rule=$(supervise_rule_match deny Bash "$segment") || return 1
  case "$rule" in
    'rm -rf /*'|'rm -rf ~*'|'rm -rf $HOME*')
      if supervise_rm_temp "$segment" "$subject"; then rule=$(SUPERVISE_RM_TEMP=1 supervise_rule_match deny Bash "$segment") || return 1; fi ;;
  esac
  printf '%s' "$rule"
}

supervise_git_tracks() {
  [ -z "${SUPERVISE_REMOTE:-}" ] || { [ "${SUPERVISE_FACT_TRACKED:-}" = 1 ]; return; }
  case "$1" in /*) ;; *) return 1 ;; esac
  [ -f "$1" ] && [ ! -L "$1" ] && git -C "$(dirname "$1")" ls-files --error-unmatch -- "$1" >/dev/null 2>&1
}

# supervise_decide TOOL SUBJECT: "allow|deny|ask<TAB>rule" ("unsafe" when a
# substitution or redirection keeps a Bash command from ever being allowed
# by rule, "-" when no rule fits). A deny rule is tried on each command as
# written and as supervise_deny_segments normalizes it; an allow rule only on
# each command as written, unless an ask rule fits it (an allowed command with
# an argument that must be asked about).
supervise_decide() {
  local tool="$1" subject="$2" cwd="${3:-}" segment rule allowed_rule="" segments=0 allowed=1 unsafe=0 tree kind risk=low plain
  if [ "$tool" != Bash ]; then
    if rule=$(supervise_rule_match deny "$tool" "$subject"); then printf 'deny\t%s\n' "$rule"; return 0; fi
    case "$tool" in
      Grep|Glob) if rule=$(supervise_rule_match deny Read "$subject"); then printf 'deny\t%s\n' "$rule"; return 0; fi ;;
      Edit|MultiEdit|NotebookEdit) if rule=$(supervise_rule_match deny Write "$subject"); then printf 'deny\t%s\n' "$rule"; return 0; fi ;;
    esac
    if rule=$(supervise_rule_match allow "$tool" "$subject"); then printf 'allow\t%s\n' "$rule"; return 0; fi
    if [ "$tool" = Read ] && supervise_git_tracks "$subject"; then printf 'allow\tgit-tracked\n'; return 0; fi
    printf 'ask\t-\n'; return 0
  fi
  if tree=$(supervise_tree "$subject"); then
    while IFS=$'\t' read -r kind segment; do
      case "$kind" in
        risk) IFS=$'\t' read -r risk _ <<< "$segment" ;;
        deny) if rule=$(supervise_deny_match "$segment" "$subject"); then printf 'deny\t%s\n' "$rule"; return 0; fi ;;
      esac
    done <<< "$tree"
    case "$risk" in
      high) printf 'ask\thigh-risk\n'; return 0 ;;
      medium) printf 'ask\tunsafe\n'; return 0 ;;
    esac
    while IFS=$'\t' read -r kind segment; do
      [ "$kind" = allow ] || continue
      segments=$((segments + 1))
      if ! supervise_rule_match ask Bash "$segment" >/dev/null \
         && rule=$(supervise_allow_match "$segment" "$subject") && ! supervise_runs_edited "$segment" "$cwd"; then allowed_rule="$rule"; else allowed=0; fi
    done <<< "$tree"
    if [ "$segments" -gt 0 ] && [ "$allowed" = 1 ]; then printf 'allow\t%s\n' "$allowed_rule"; else printf 'ask\t-\n'; fi
    return 0
  fi
  case "$subject" in *'$('*|*'`'*|*'>'*|*'<('*|*'${'*|*'<<'*) unsafe=1 ;; esac
  plain=$(supervise_heredoc_free "$subject")
  while IFS= read -r segment; do
    if rule=$(supervise_deny_match "$segment" "$subject"); then printf 'deny\t%s\n' "$rule"; return 0; fi
  done < <(supervise_deny_segments "$plain")
  while IFS= read -r segment; do
    segments=$((segments + 1))
    if rule=$(supervise_deny_match "$segment" "$subject"); then printf 'deny\t%s\n' "$rule"; return 0; fi
    if [ "$unsafe" = 0 ] && ! supervise_rule_match ask Bash "$segment" >/dev/null \
       && rule=$(supervise_allow_match "$segment" "$subject") && ! supervise_runs_edited "$segment" "$cwd"; then allowed_rule="$rule"; else allowed=0; fi
  done < <(supervise_segments "$plain")
  if [ "$segments" -gt 0 ] && [ "$allowed" = 1 ]; then printf 'allow\t%s\n' "$allowed_rule"
  elif [ "$unsafe" = 1 ]; then printf 'ask\tunsafe\n'
  else printf 'ask\t-\n'
  fi
}

# supervise_writes_inside SUBJECT CWD WORKTREE (#1319): 0 when every file the Bash line SUBJECT redirects into is inside
# WORKTREE, a temp folder (supervise_temp_inside) or /dev/null, /dev/stdout, /dev/stderr; a target with another
# expansion, a ~, a glob or a .. is not.
supervise_writes_inside() {
  local subject="$1" cwd="$2" worktree="$3" target path
  [ -n "$cwd" ] && [ -n "$worktree" ] || return 1
  while IFS= read -r target; do
    target="${target//[\"\']/}"
    case "$target" in ''|[0-9]|-|/dev/null|/dev/stdout|/dev/stderr) continue ;; esac
    path=$(supervise_temp_inside "$target") || path="$target"
    case "/$path/" in */../*|*'$'*|*'`'*|*'~'*|*[*?[]*) return 1 ;; esac
    [ "$path" = "$target" ] || continue
    path=$(supervise_resolve "$(supervise_absolute "$target" "$cwd")")
    case "$path" in "$worktree"|"$worktree"/*) ;; *) return 1 ;; esac
  done < <(supervise_deny_lines "$subject" | awk '{
    for (i = 1; i <= NF; i++) {
      word = $i
      if (word ~ /^[0-9]*&?>>?[&|]?$/) { print $(i + 1); i++ }
      else if (word ~ /^[0-9]*&?>>?[&|]?[^>&|]/) { sub(/^[0-9]*&?>>?[&|]?/, "", word); print word }
    }
  }')
  return 0
}

supervise_hook_answer() {
  local behavior="$1" message="${2:-}"
  message="${message//[\"\\]/}"
  if [ -n "$message" ]; then
    printf '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"%s","message":"%s"}}}\n' "$behavior" "$message"
  else
    printf '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"%s"}}}\n' "$behavior"
  fi
}

supervise_pretool_ask() {
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"%s"}}\n' "${1//[\"\\]/}"
}

supervise_pretool_deny() {
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"%s"}}\n' "${1//[\"\\]/}"
}

supervise_absolute() {
  local path="${1//[\"\']/}"
  case "$path" in
    "~"|"~/"*) path="$HOME${path#\~}" ;;
    /*) ;;
    *) path="${2:-$PWD}/$path" ;;
  esac
  printf '%s' "$path"
}

supervise_resolve() {
  local path="$1" missing=""
  while [ -n "$path" ] && [ ! -d "$path" ]; do missing="/${path##*/}$missing"; path="${path%/*}"; done
  printf '%s%s' "$(cd "${path:-/}" 2>/dev/null && pwd -P)" "$missing"
}

# The root of the linked worktree DIR is in (nothing and 1 for a main checkout or no repo).
supervise_worktree_root() {
  local top gitdir common
  top=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null) || return 1
  gitdir=$(git -C "$1" rev-parse --path-format=absolute --git-dir 2>/dev/null)
  common=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  [ "$gitdir" != "$common" ] || return 1
  (cd "$top" && pwd -P)
}

# supervise_in_other_tree WORKTREE PATH: 0 when PATH is in the main checkout or another worktree
# of WORKTREE's repo, and not in WORKTREE itself.
supervise_in_other_tree() {
  local worktree="$1" path tree found=1 nocase=""
  path=$(supervise_resolve "$2")
  if ! on_linux && ! shopt -q nocasematch; then shopt -s nocasematch; nocase=1; fi
  while IFS= read -r tree; do
    tree=$(cd "$tree" 2>/dev/null && pwd -P) || continue
    case "$path" in "$worktree"|"$worktree"/*) found=1; break ;; esac
    case "$path" in "$tree"|"$tree"/*) found=0 ;; esac
  done < <(git -C "$worktree" worktree list --porcelain 2>/dev/null | sed -n 's/^worktree //p')
  [ -z "$nocase" ] || shopt -u nocasematch
  return "$found"
}

# supervise_reads_only LINE (#1321): every command LINE runs, nested ones included, only reads (a listing, a file shown or
# searched, git's read commands, docker's listings), with no redirection into a file and no .env nor secret named.
supervise_reads_only() {
  local line="$1" segment word second rest
  line=$(printf '%s' "$line" | sed -E 's/[0-9]*>&[0-9-]//g; s/[0-9]*>>?[[:space:]]*\/dev\/null//g')
  case "$line" in *'>'*) return 1 ;; esac
  while IFS= read -r segment; do
    case "$segment" in *.env*|*.pem*|*.key*|*.ssh*) return 1 ;; esac
    read -r word second rest <<< "$segment"
    case "$word" in
      cd|pushd|popd|pwd|ls|cat|head|tail|less|more|grep|egrep|fgrep|rg|wc|stat|file|tree|du|df|echo|printf|true|test|'['|diff|cmp|sort|uniq|cut|tr|jq|basename|dirname|realpath|readlink|which|type) ;;
      find) case " $second $rest " in *' -delete '*|*' -exec'*|*' -ok'*|*' -fprint'*|*' -fls '*) return 1 ;; esac ;;
      sed) case " $second $rest " in *' -i'*|*' --in-place'*|*' -'[a-zA-Z]*i*) return 1 ;; esac ;;
      git) case "$second" in status|diff|log|show|rev-parse|ls-files|blame|grep|cat-file) ;; *) return 1 ;; esac ;;
      docker) case "$second" in ps|logs|inspect|images|stats|top|port|version|info) ;; *) return 1 ;; esac ;;
      *) return 1 ;;
    esac
  done < <(supervise_deny_lines "$1")
  return 0
}

# supervise_worktree_guard TOOL SUBJECT CWD (#737): for an agent launched in a linked worktree
# (its root is CLAUDE_PROJECT_DIR, which a cd in Bash does not move, else the payload's cwd),
# 0 and the reason on stdout when the call writes in the main checkout or another worktree. A Bash
# line that only reads there (supervise_reads_only) passes (#1321).
supervise_worktree_guard() {
  local tool="$1" subject="$2" cwd="$3" root worktree segment word second third fourth first target
  if [ -n "${SUPERVISE_REMOTE:-}" ]; then [ -n "${SUPERVISE_FACT_GUARD:-}" ] && printf '%s' "$SUPERVISE_FACT_GUARD"; return; fi
  root="${CLAUDE_PROJECT_DIR:-$cwd}"
  [ -n "$root" ] && worktree=$(supervise_worktree_root "$root") || return 1
  case "$tool" in
    Write|Edit|MultiEdit|NotebookEdit)
      supervise_in_other_tree "$worktree" "$(supervise_absolute "$subject" "$cwd")" || return 1
      printf 'Write inside your worktree %s, not in %s' "$worktree" "$subject"
      return 0 ;;
    Bash) ;;
    *) return 1 ;;
  esac
  if [ -n "$cwd" ] && supervise_in_other_tree "$worktree" "$cwd"; then
    first=$(supervise_segments "$subject" | head -n 1)
    read -r word second _ <<< "$first"
    if { [ "$word" != cd ] || [ -z "$second" ] || supervise_in_other_tree "$worktree" "$(supervise_absolute "$second" "$cwd")"; } \
       && ! supervise_reads_only "$subject"; then
      printf 'You are no longer in your worktree: cd %s first, or only read here' "$worktree"
      return 0
    fi
  fi
  while IFS= read -r segment; do
    read -r word second third fourth _ <<< "$segment"
    case "$word" in
      cd|pushd) target="$second" ;;
      git)
        [ "$second" = -C ] || continue
        case "$fourth" in status|diff|log|show|rev-parse|ls-files|blame|grep|cat-file) continue ;; esac
        target="$third" ;;
      *) continue ;;
    esac
    supervise_in_other_tree "$worktree" "$(supervise_absolute "$target" "$cwd")" || continue
    [ "$word" = git ] || ! supervise_reads_only "$subject" || continue
    printf 'Stay in your worktree %s: read the main checkout or another worktree, never write there' "$worktree"
    return 0
  done < <(supervise_segments "$subject")
  return 1
}

supervise_on() { [ "${OMAC_SUPERVISOR:-}" = on ] || [ "${OMAC_QA:-}" = 1 ]; }

# The tools a Claude Code agent's PreToolUse runs omac supervise permission on (sess_claude_hooks, the omac plugin's
# hooks.json, #1302): those that write or run, never Read, Grep or Glob, each call of which cost a second of forks.
# The task guard and the rules on Bash, Write and the MCP tools still hold; a permission request still comes to the
# Supervisor whatever its tool. The QA run keeps every tool (supervised_hooks): its rules deny Read, Grep and Glob.
SUPERVISE_TOOL_MATCHER='Bash|Edit|MultiEdit|Write|NotebookEdit|mcp__.*'

# supervise_read_denies: {"deny": […]}, the Read denies of supervise/rules.default as Claude Code's permission rules,
# for an agent whose Read no longer goes through the hook: .env files, private keys. Claude Code applies a Read deny to Grep and Glob too. A Read rule of supervise.local is not carried.
supervise_read_denies() {
  printf '%s\n' '{"deny": ["Read(//**/.env*)", "Read(//**/*.pem)", "Read(//**/*.key)", "Read(//**/.ssh/**)"]}'
}

supervise_task_guard_file() { printf '%s/supervise/task-guard' "$OMAC_HOME"; }

# The agent of a task: launched in a linked worktree of a project (CLAUDE_PROJECT_DIR, else CWD), not the QA run;
# the worktree's root on stdout. The companion works on the main checkout.
supervise_task_worktree() {
  local root="${CLAUDE_PROJECT_DIR:-$1}"
  [ "${OMAC_QA:-}" != 1 ] && [ -n "$root" ] || return 1
  supervise_worktree_root "$root"
}

# supervise_task_guard TOOL SUBJECT CWD (#1262): for the agent of a task, whether the Supervisor is on or not, 0 and
# "rule<TAB>reason" on stdout when the call does what omac does for it (supervise/task-guard): a warning, never a refusal
# (#1321).
supervise_task_guard() {
  local tool="$1" subject="$2" cwd="$3" reason segment rule rule_tool pattern
  supervise_task_worktree "$cwd" >/dev/null || return 1
  [ "$tool" = Bash ] || return 1
  while IFS= read -r segment; do
    while IFS=$'\t' read -r rule rule_tool pattern reason; do
      [ "$rule_tool" = "$tool" ] || continue
      # shellcheck disable=SC2254
      case "$segment" in $pattern) ;; *) continue ;; esac
      printf '%s\t%s' "$rule" "$reason"
      return 0
    done < <(grep -vE '^[[:space:]]*(#|$)' "$(supervise_task_guard_file)" 2>/dev/null)
  done < <(supervise_deny_lines "$subject")
  return 1
}

# supervise_task_refused EVENT TOOL CWD SUBJECT: a PreToolUse of a task's agent that writes outside its worktree
# (supervise_worktree_guard), refused and logged (on a worker the Core alone writes supervise.tsv), whether the
# Supervisor is on or not. No experiment switches it off: it protects the machine.
supervise_task_refused() {
  local event="$1" tool="$2" cwd="$3" subject="$4" reason
  [ "$event" = PreToolUse ] && supervise_task_worktree "$cwd" >/dev/null && reason=$(supervise_worktree_guard "$tool" "$subject" "$cwd") || return 1
  worker_joined || supervise_log_add "$cwd" permission deny "$tool" "$subject" outside-worktree
  supervise_respond "$event" deny "outside-worktree: $reason"
}

# supervise_task_warned EVENT TOOL CWD SUBJECT: the task guard's warning for a PreToolUse (supervise_task_guard), logged as
# warn, "rule: reason" on stdout; the command runs.
supervise_task_warned() {
  local event="$1" tool="$2" cwd="$3" subject="$4" found rule reason
  [ "$event" = PreToolUse ] && found=$(supervise_task_guard "$tool" "$subject" "$cwd") || return 1
  IFS=$'\t' read -r rule reason <<< "$found"
  worker_joined || supervise_log_add "$cwd" permission warn "$tool" "$subject" "$rule"
  printf '%s: %s' "$rule" "$reason"
}

# supervise_pretool_warn REASON: a PreToolUse answer that lets the command run and tells the agent REASON.
supervise_pretool_warn() {
  printf '{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"Warning from omac supervise: %s"}}\n' "${1//[\"\\]/}"
}

# A tool call another brick refuses before any rule (OMAC_HOOKS_TOOL_GATE TOOL CWD: the first that prints a reason holds
# it), its reason given to the agent as is: computer use stopped by the user (#1918). A gesture has no path to read.
OMAC_HOOKS_TOOL_GATE="${OMAC_HOOKS_TOOL_GATE:-}"

# Then the label that throws a mail away (#2130), the Supervisor on or off: an ask rule (claude_google_ask_rules) sees a tool's
# name, not the labels it is given.
supervise_permission() {
  local event tool cwd subject warning answer="" reason
  { read -r event; IFS=$'\t' read -r tool cwd; subject=$(cat); } < <(perl -MJSON::PP -e '
    binmode STDOUT, ":encoding(UTF-8)"; local $/; my $in = eval { decode_json(<STDIN>) } || {}; my $input = $in->{tool_input} || {};
    my $name = $in->{tool_name} // "";
    my $subject = $input->{command} // $input->{file_path} // $input->{notebook_path} // "";
    if ($subject eq "" && ($name eq "Glob" || $name eq "Grep")) {
      my $where = $input->{path} // "";
      my $what = $name eq "Glob" ? ($input->{pattern} // "") : ($input->{glob} // "");
      $subject = $where ne "" && $what ne "" ? "$where/$what" : $where ne "" ? $where : $what;
    }
    $subject = $input->{path} // $input->{pattern} // $input->{url} // "" if $subject eq "";
    $subject = join " ", map { uc } ref $input->{labelIds} eq "ARRAY" ? @{$input->{labelIds}} : ($input->{labelIds} // "") if $name =~ /^mcp__claude_ai_Gmail__label_(thread|message)$/;
    print(($in->{hook_event_name} // ""), "\n", ($in->{tool_name} // ""), "\t", ($in->{cwd} // ""), "\n", $subject);')
  if [ "$event" = PreToolUse ] && [ -n "$tool" ] && reason=$(hooks_first OMAC_HOOKS_TOOL_GATE "$tool" "$cwd"); then supervise_pretool_deny "$reason"; return 0; fi
  case "$tool" in
    mcp__claude_ai_Gmail__label_thread|mcp__claude_ai_Gmail__label_message)
      case "$event: $subject " in PreToolUse:*" TRASH "*|PreToolUse:*" SPAM "*) supervise_pretool_ask "This label throws the mail away (trash or spam): the user decides" ;; esac
      return 0 ;;
  esac
  [ -n "$tool" ] && [ -n "$subject" ] || return 0
  if worker_joined; then supervise_worker_answer "$event" "$tool" "$cwd" "$subject"; return 0; fi
  ! supervise_task_refused "$event" "$tool" "$cwd" "$subject" || return 0
  warning=$(supervise_task_warned "$event" "$tool" "$cwd" "$subject") || warning=""
  ! supervise_on || answer=$(supervise_answer "$event" "$tool" "$cwd" "$subject")
  if [ -n "$answer" ]; then printf '%s\n' "$answer"
  elif [ -n "$warning" ]; then supervise_pretool_warn "$warning"
  fi
  return 0
}

# supervise_respond EVENT ACTION RULE: the hook's answer to a decision, nothing for one that leaves it to Claude Code.
supervise_respond() {
  local event="$1" action="$2" rule="$3"
  if [ "$event" = PreToolUse ]; then
    case "$action:$rule" in
      ask:high-risk) supervise_pretool_ask "Held by omac supervise: this command runs code that comes from elsewhere (high-risk), you decide" ;;
      deny:*) supervise_pretool_deny "Blocked by omac supervise rule: $rule" ;;
    esac
    return 0
  fi
  case "$action" in
    allow) supervise_hook_answer allow ;;
    deny) supervise_hook_answer deny "Blocked by omac supervise rule: $rule" ;;
  esac
  return 0
}

# supervise_answer EVENT TOOL CWD SUBJECT: the request decided here, written to supervise.tsv, answered in the hook's shape.
supervise_answer() {
  local event="$1" tool="$2" cwd="$3" subject="$4" action rule reason worktree
  if reason=$(supervise_worktree_guard "$tool" "$subject" "$cwd"); then
    supervise_log_add "$cwd" permission deny "$tool" "$subject" outside-worktree
    supervise_respond "$event" deny "outside-worktree: $reason"
    return 0
  fi
  IFS=$'\t' read -r action rule <<< "$(supervise_decide "$tool" "$subject" "$cwd")"
  if [ "$event" = PreToolUse ]; then
    [ "$action" != deny ] || supervise_log_add "$cwd" permission deny "$tool" "$subject" "$rule"
    supervise_respond "$event" "$action" "$rule"
    return 0
  fi
  if [ "$action:$rule" = ask:unsafe ] && worktree=$(supervise_task_worktree "$cwd") && supervise_writes_inside "$subject" "$cwd" "$worktree"; then
    action=allow; rule=unsafe-in-worktree
  fi
  supervise_log_add "$cwd" permission "$action" "$tool" "$subject" "$rule"
  supervise_respond "$event" "$action" "$rule"
}

# supervise_worker_facts TOOL CWD SUBJECT GUARD: what the decision reads on the machine the agent runs on, as JSON for the
# Core: the guard's reason, a Read of a file git tracks, the test scripts and package.json changed in CWD, where omac and the
# agents' TMPDIRs are, whether the disk ignores case, a QA agent.
supervise_worker_facts() {
  local tool="$1" cwd="$2" subject="$3" tracked=0 tests=0 package=0 nocase=0
  [ "$tool" != Read ] || ! supervise_git_tracks "$subject" || tracked=1
  ! supervise_runs_edited tests/run.sh "$cwd" || tests=1
  ! supervise_runs_edited "npm test" "$cwd" || package=1
  on_linux || nocase=1
  jq -nc --arg guard "$4" --arg tracked "$tracked" --arg tests "$tests" --arg package "$package" --arg nocase "$nocase" \
    --arg home "$OMAC_HOME" --arg home_real "$(cd "$OMAC_HOME" 2>/dev/null && pwd -P)" --arg tmp "$(agent_tmp_root)" --arg qa "${OMAC_QA:-}" \
    '{guard: $guard, tracked: ($tracked == "1"), testsEdited: ($tests == "1"), packageEdited: ($package == "1"), nocase: ($nocase == "1"), home: $home, homeReal: $home_real, tmp: $tmp, qa: ($qa == "1")}'
}

# supervise_worker_answer EVENT TOOL CWD SUBJECT (#1189): a request on a worker, decided by the Core for the task's lease with
# the VPS's settings (OMAC_HOOKS_TASK_SETTINGS ROOT: worker_task_settings_load), answered as the Core says (OMAC_HOOKS_SUPERVISE_ASK
# REQUEST: supervise_core_ask, packages/code/lib/worker.sh). The guard and the deny rules of rules.default
# decide here first, so they hold without the network, and the task guard (supervise_task_guard) with the Supervisor off
# too; with no answer (no lease, Core unreachable, too late) nothing else
# is ever allowed.
supervise_worker_answer() {
  local event="$1" tool="$2" cwd="$3" subject="$4" root lease guard warning action rule request answer seconds=35
  root=$(project_checkout_of "${CLAUDE_PROJECT_DIR:-${cwd:-$PWD}}") && root=$(project_realpath "$root")
  if [ -n "$root" ]; then
    lease=$(PROJECT_PATH="$root" project_kv_get worker-lease)
    hooks_run OMAC_HOOKS_TASK_SETTINGS "$root"
  fi
  if ! supervise_on; then
    supervise_task_refused "$event" "$tool" "$cwd" "$subject" && return 0
    ! warning=$(supervise_task_warned "$event" "$tool" "$cwd" "$subject") || supervise_pretool_warn "$warning"
    return 0
  fi
  SUPERVISE_DEFAULT_ONLY=1
  if guard=$(supervise_worktree_guard "$tool" "$subject" "$cwd"); then action=deny rule="outside-worktree: $guard"
  else IFS=$'\t' read -r action rule <<< "$(supervise_decide "$tool" "$subject" "$cwd")"; guard=""; fi
  warning=$(supervise_task_warned "$event" "$tool" "$cwd" "$subject") || warning=""
  [ "$event" != PreToolUse ] || seconds=10
  if [ -n "${lease:-}" ]; then
    request=$(jq -nc --arg task "${lease#* }" --arg epoch "${lease%% *}" --arg event "$event" --arg tool "$tool" --arg cwd "$cwd" \
      --arg subject "$subject" --argjson facts "$(supervise_worker_facts "$tool" "$cwd" "$subject" "$guard")" --argjson seconds "$seconds" \
      '{task: $task, epoch: ($epoch | tonumber? // -1), event: $event, tool: $tool, cwd: $cwd, subject: $subject, facts: $facts, seconds: $seconds}')
    if answer=$(hooks_first OMAC_HOOKS_SUPERVISE_ASK "$request") && [ "$action" != deny ]; then
      if [ -n "$answer" ]; then printf '%s\n' "$answer"; elif [ -n "$warning" ]; then supervise_pretool_warn "$warning"; fi
      return 0
    fi
  fi
  [ "$action" != allow ] || action=ask
  answer=$(supervise_respond "$event" "$action" "$rule")
  if [ -n "$answer" ]; then printf '%s\n' "$answer"; elif [ -n "$warning" ]; then supervise_pretool_warn "$warning"; fi
}

# supervise_remote_answer EVENT TOOL CWD SUBJECT FACTS (#1189): a worker's request decided here, the Core's half of
# supervise_worker_answer: this omac's settings and rules, FACTS (supervise_worker_facts) in place of what only the worker
# can read.
supervise_remote_answer() {
  local facts="$5" qa
  IFS=$'\t' read -r SUPERVISE_FACT_GUARD SUPERVISE_FACT_TRACKED SUPERVISE_FACT_TESTS_EDITED SUPERVISE_FACT_PACKAGE_EDITED SUPERVISE_FACT_NOCASE \
    SUPERVISE_FACT_HOME SUPERVISE_FACT_HOME_REAL SUPERVISE_FACT_TMP qa < <(jq -r '[.guard // "", (.tracked, .testsEdited, .packageEdited, .nocase | if . then 1 else 0 end),
      .home // "", .homeReal // "", .tmp // "", (if .qa then 1 else "" end)] | map(if . == "" then "-" else . end) | @tsv' <<< "$facts")
  [ "$SUPERVISE_FACT_GUARD" != - ] || SUPERVISE_FACT_GUARD=""
  [ "$SUPERVISE_FACT_HOME_REAL" != - ] || SUPERVISE_FACT_HOME_REAL=""
  if [ "$qa" = 1 ]; then export OMAC_QA=1; else unset OMAC_QA; fi
  SUPERVISE_REMOTE=1
  supervise_on || return 0
  supervise_answer "$1" "$2" "$3" "$4"
}

supervise_tsv_json() {
  perl -MJSON::PP -e '
    my $head = <STDIN>; exit unless defined $head; chomp $head; my @names = split /\t/, $head, -1; my @rows;
    while (my $line = <STDIN>) { chomp $line; my @fields = split /\t/, $line, -1; my %row; @row{@names} = map { $_ eq "-" ? "" : $_ } @fields; push @rows, \%row }
    print JSON::PP->new->canonical->encode(\@rows), "\n";'
}

supervise_print() { if [ "${1:-}" = --json ]; then supervise_tsv_json; else cat; fi; }

supervise_status() {
  supervise_log_ensure
  { printf 'root\tnumber\tphase\tneed\tlast_decision\tupdated\n'
    state_has loop && awk -F'\t' -v OFS='\t' '
      FNR == 1 { if (NR != FNR) for (i = 1; i <= NF; i++) column[$i] = i; next }
      NR == FNR { logged++; stamp[logged] = $1; where[logged] = $2; decision[logged] = $4 "/" $5; next }
      {
        path = $column["path"]; last = 0
        for (i = logged; i >= 1; i--) if (where[i] == path || index(where[i], path "/") == 1) { last = i; break }
        print $column["root"], $column["number"], $column["step"], $column["need"], (last ? decision[last] : "-"), (last ? stamp[last] : "-")
      }' "$(supervise_log_file)" <(state_rows loop)
  } | supervise_print "${1:-}"
}

supervise_log() {
  local since=0 json=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --since) since="${2:-0}"; shift ;;
      --json) json=--json ;;
      *) echo "usage: omac supervise log [--since EPOCH] [--json]" >&2; return 1 ;;
    esac
    shift
  done
  supervise_log_ensure
  awk -F'\t' -v since="$since" 'NR == 1 || $1 + 0 >= since' "$(supervise_log_file)" | supervise_print "$json"
}

# supervise_loop ACTION ROOT N: what `omac supervise` asks the product's loop (OMAC_HOOKS_SUPERVISE_LOOP: loop_supervise,
# packages/code/lib/loop.sh): known (whether it runs task N), take, release, retry or escalate; 2 without a loop, 3 when it failed.
supervise_loop() {
  [ -n "${OMAC_HOOKS_SUPERVISE_LOOP:-}" ] || return 2
  hooks_run OMAC_HOOKS_SUPERVISE_LOOP "$@"
}

supervise_known_task() { supervise_loop known "$1" "$2"; }

supervise_task_args() {
  case "${2:-}" in ''|*[!0-9]*) echo "usage: omac supervise $SUPERVISE_SUB ROOT N" >&2; return 1 ;; esac
  [ -n "${1:-}" ] || { echo "usage: omac supervise $SUPERVISE_SUB ROOT N" >&2; return 1; }
}

supervise_take() {
  local root number="${2:-}"
  supervise_task_args "$@" || return 1
  root=$(project_realpath "$1")
  git -C "$root" rev-parse --show-toplevel >/dev/null 2>&1 || { echo "Not a project: $1" >&2; return 2; }
  supervise_loop take "$root" "$number" || return 3
  supervise_log_add "$root" loop take - "#$number" -
}

supervise_release() {
  local root number="${2:-}"
  supervise_task_args "$@" || return 1
  root=$(project_realpath "$1")
  supervise_known_task "$root" "$number" || { echo "#$number is not supervised" >&2; return 2; }
  supervise_loop release "$root" "$number"
  supervise_log_add "$root" loop release - "#$number" -
}

supervise_act() {
  local root number="${2:-}" action="${3:-}"
  supervise_task_args "$@" || return 1
  root=$(project_realpath "$1")
  supervise_known_task "$root" "$number" || { echo "#$number is not supervised" >&2; return 2; }
  case "$action" in
    retry) supervise_loop retry "$root" "$number" || return 3 ;;
    escalate) supervise_loop escalate "$root" "$number" ;;
    *) echo "usage: omac supervise act ROOT N retry|escalate" >&2; return 1 ;;
  esac
  supervise_log_add "$root" loop "$action" - "#$number" -
}

# The commands never allowed by a suggestion applied or a click (allow-like): they delete,
# publish, download or run any code they are given. A rule for them is written by hand.
SUPERVISE_NEVER_LIKE=" rm mv cp dd chmod chown sudo su doas kill pkill killall curl wget ssh scp rsync git gh npx docker eval exec source . sh bash zsh fish python python3 node perl ruby php env xargs find omac security "

# supervise_like SUBJECT: the rule pattern for commands like SUBJECT (its first two words, then
# anything), or nothing and 1 when its command is in SUPERVISE_NEVER_LIKE, unless its first two
# words are a read-only git or gh command.
supervise_like() {
  local first second
  read -r first second _ <<< "$1"
  [ -n "$first" ] || return 1
  case "$first $second" in
    "git status"|"git diff"|"git log"|"git show"|"git branch"|"gh pr view"|"gh pr list"|"gh pr checks"|"gh issue view"|"gh issue list"|"gh run view"|"gh run list") ;;
    npm\ *|pnpm\ *|yarn\ *|bun\ *)
      case "$second" in ''|install|i|ci|add|remove|rm|uninstall|update|up|upgrade|exec|x|dlx|create|init|publish|link|unlink|config|login|set|patch) return 1 ;; esac ;;
    *) case "$SUPERVISE_NEVER_LIKE" in *" $first "*) return 1 ;; esac ;;
  esac
  printf '%s%s *' "$first" "${second:+ $second}"
}

# The Bash commands asked about 3 times or more, as rules: `allow<TAB>Bash<TAB>PATTERN<TAB>N`.
# --apply adds those supervise_like gives a pattern to to supervise.local, and names the others.
supervise_suggest() {
  local apply="" kind tool pattern count
  case "${1:-}" in --apply) apply=1 ;; "") ;; *) echo "usage: omac supervise suggest [--apply]" >&2; return 1 ;; esac
  supervise_log_ensure
  awk -F'\t' -v OFS='\t' '
    NR > 1 && $4 == "permission" && $5 == "ask" && $6 == "Bash" {
      split($7, words, " "); key = words[1] (words[2] != "" ? " " words[2] : ""); asked[key]++
    }
    END { for (key in asked) if (asked[key] >= 3) print "allow", "Bash", key " *", asked[key] }' "$(supervise_log_file)" | sort \
    | while IFS=$'\t' read -r kind tool pattern count; do
        if [ -z "$apply" ]; then printf '%s\t%s\t%s\t%s\n' "$kind" "$tool" "$pattern" "$count"
        elif supervise_like "${pattern% \*}" >/dev/null; then
          supervise_rules_edit add allow Bash "$pattern" && echo "Added: allow Bash $pattern ($count asks)"
        else
          echo "Not added: $pattern deletes, publishes or runs any code: omac supervise rules add allow Bash '…' if you want it"
        fi
      done
}

# allow-like TOOL SUBJECT: an allow rule for the commands like SUBJECT (supervise_like), the
# cockpit's "Always allow" on a request it asked you about. Bash only.
supervise_allow_like() {
  local tool="$1" subject="$2" pattern
  [ "$tool" = Bash ] || { echo "omac supervise: only a Bash command is allowed this way" >&2; return 1; }
  pattern=$(supervise_like "$subject") \
    || { echo "omac supervise: $(printf '%s' "$subject" | awk '{ print $1 }') deletes, publishes or runs any code: never allowed in one click (omac supervise rules add allow Bash '…')" >&2; return 1; }
  supervise_rules_edit add allow Bash "$pattern" || return 1
  echo "Always allowed: $pattern"
}

supervise_rules_edit() {
  local action="${1:-list}" kind="${2:-}" tool="${3:-}" pattern="${4:-}" line local_file
  local_file=$(supervise_rules_local)
  case "$action" in
    list) supervise_rules ;;
    add|rm)
      case "$kind" in allow|deny|ask) ;; *) echo "usage: omac supervise rules add|rm allow|deny|ask TOOL PATTERN" >&2; return 1 ;; esac
      [ -n "$tool" ] && [ -n "$pattern" ] || { echo "usage: omac supervise rules add|rm allow|deny|ask TOOL PATTERN" >&2; return 1; }
      line=$(printf '%s\t%s\t%s' "$kind" "$tool" "$pattern")
      if [ "$action" = add ]; then
        grep -qxF -- "$line" "$local_file" 2>/dev/null || printf '%s\n' "$line" >> "$local_file"
      else
        [ -f "$local_file" ] && { grep -vxF -- "$line" "$local_file" || true; } | state_write "$local_file"
        return 0
      fi ;;
    *) echo "usage: omac supervise rules [list|add|rm allow|deny|ask TOOL PATTERN]" >&2; return 1 ;;
  esac
}

cmd_supervise() {
  local sub="${1:-status}"
  [ $# -gt 0 ] && shift
  SUPERVISE_SUB="$sub"
  case "$sub" in
    permission) supervise_permission ;;
    status) supervise_status "$@" ;;
    log) supervise_log "$@" ;;
    take) supervise_take "$@" ;;
    release) supervise_release "$@" ;;
    act) supervise_act "$@" ;;
    suggest) supervise_suggest "$@" ;;
    allow-like) supervise_allow_like "$@" ;;
    rules) supervise_rules_edit "$@" ;;
    *) echo "usage: omac supervise [status|log|take|release|act|suggest|rules|permission]" >&2; return 1 ;;
  esac
}

# supervised_hooks FILE: Claude's settings for an ephemeral run, written to FILE: the Supervisor's PreToolUse hook alone (the
# omac plugin's other hooks would write a task's agent status) and the .env files denied.
supervised_hooks() {
  state_write "$1" <<JSON
{ "permissions": { "deny": ["Read(**/.env*)", "Read(.env*)", "Bash(git * *.env*)", "Bash(curl * *.env*)"] }, "hooks": { "PreToolUse": [{ "matcher": "*", "hooks": [{ "type": "command", "command": "\"$OMAC_HOME/bin/omac\" supervise permission" }] }] } }
JSON
  printf '%s' "$1"
}
