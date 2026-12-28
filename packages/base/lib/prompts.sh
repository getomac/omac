# shellcheck shell=bash
# omac — Every prompt OMAC sends to an agent: the defaults in the repo
# (prompts/, modes/), the machine's overrides in prompts.local/ (ignored by
# git, like config.sh), and `omac prompts` for Settings. Sourced by bin/omac.
#
# A prompt resolves to its override when that is not blank, else to the legacy
# OMAC_*_PROMPT of config.sh when it has one, else to its default. Each call
# resolves again, so an edit applies to the next task, review, draft or audit.
# The `[omac] ` prefix that transcript_parse reads is never part of a prompt:
# the code adds it.

# id|default file|placeholders|legacy config variable|warn (the cockpit parses the answer or the text)
prompts_registry() {
  cat <<'REGISTRY'
issue|prompts/issue.md|{number} {title} {repo} {branch} {issue}|OMAC_ISSUE_PROMPT|0
issue-short|prompts/issue-short.md|{number} {title} {repo} {branch} {base} {path} {issue}||0
lessons|packages/conversation/prompts/lessons.md|{lessons}||0
project-resources|packages/base/prompts/project-resources.md|{resources}||0
project-agents|packages/base/prompts/project-agents.md|{path} {rules}||0
agent-accesses|prompts/agent-accesses.md|{accesses}||0
project-files|packages/workers/prompts/project-files.md|{count} {sample}||0
upload-lost|packages/workers/prompts/upload-lost.md|{kind} {reason}||0
computer-use|packages/workers/prompts/computer-use.md|{machine} {apps}||0
computer-use-session-stopped|packages/workers/prompts/computer-use-session-stopped.md|||0
computer-use-mac-stopped|packages/workers/prompts/computer-use-mac-stopped.md|||0
same-files|prompts/same-files.md|{tasks}||0
issue-contract|prompts/issue-contract.md|{number}||0
issue-contract-short|prompts/issue-contract-short.md|{number}||0
issue-group|prompts/issue-group.md|{numbers}||0
batch-item|prompts/batch-item.md|{number} {position} {total} {progress}||0
metier|prompts/metier.md|{metier} {skills} {connectors} {request}||0
checklist-agent|prompts/checklist-agent.md|{title} {note} {project} {due} {outside}||0
checklist-companion|prompts/checklist-companion.md|{id} {list} {outside}||0
checklist-outside|prompts/checklist-outside.md|{source} {link}||0
checklist-nudge|prompts/checklist-nudge.md|{id} {title} {tool} {ask}||0
bot|prompts/bot.md|{name} {metier} {connectors}||0
bot-routine-report|prompts/bot-routine-report.md|{name} {report}||0
change|prompts/change.md|{number} {title} {repo} {branch} {issue} {change}|OMAC_CHANGE_PROMPT|0
codex-memory|prompts/codex-memory.md|{memory}||0
codex-plan|prompts/codex-plan.md|||0
codex-implement|prompts/codex-implement.md|||0
mode-plan|modes/plan.md|||0
mode-plan-code|modes/plan-code.md|||0
mode-code|modes/code.md|||0
mode-code-short|modes/code-short.md|||0
mode-plan-code-autopilot|modes/plan-code-autopilot.md|||0
environment|prompts/environment.md|||0
environment-ready|prompts/environment-ready.md|{date} {page}||0
environment-broken|prompts/environment-broken.md|{date} {why} {fix}||0
environment-unproved|prompts/environment-unproved.md|||0
browser-hand-back|prompts/browser-hand-back.md|||0
browser-hand-held|prompts/browser-hand-held.md|||0
browser-hand-hidden|prompts/browser-hand-hidden.md|||0
browser-hand-stale|prompts/browser-hand-stale.md|||0
browser-rest-back|prompts/browser-rest-back.md|||0
browser-rest-stale|prompts/browser-rest-stale.md|||0
stack-down|prompts/stack-down.md|{reason} {log}||0
stack-off|prompts/stack-off.md|||0
temp-files|prompts/temp-files.md|||0
test-account|prompts/test-account.md|{names}||0
pr-qa|prompts/pr-qa.md|{env} {urls}||0
report|prompts/report.md|||1
report-short|prompts/report-short.md|{omac_skill}||1
tests|prompts/tests.md|||0
tests-short|prompts/tests-short.md|||0
language|prompts/language.md|{language}||0
concise-chat|prompts/concise-chat.md|||0
review|prompts/review.md|{number} {title} {repo} {branch} {pr}|OMAC_REVIEW_PROMPT|0
takeover|prompts/takeover.md|{number} {title} {repo} {branch} {pr} {diff} {change}||0
resume|prompts/resume.md|{number} {branch} {base} {report} {check}||0
resources|prompts/resources.md|{elapsed} {quota}||0
memory-killed|prompts/memory-killed.md|{limit}||0
agent-switch|prompts/agent-switch.md|{from} {conversation}||0
review-conflicts|prompts/review-conflicts.md|{base}||0
new-issue|prompts/new-issue.md|{idea} {repo} {language}|OMAC_NEW_ISSUE_PROMPT|1
first-task|prompts/first-task.md|{issues} {language}||1
metier-draft|prompts/metier-draft.md|{words} {current} {examples} {resources} {taken} {connectors} {skills} {language}||1
pr-ci-failed|prompts/pr-ci-failed.md|{number} {log} {push}||0
pr-ci-nolog|prompts/pr-ci-nolog.md|{number} {push}||0
pr-changes|prompts/pr-changes.md|{number} {comments} {inline} {push}||0
pr-conflicts|prompts/pr-conflicts.md|{number} {base} {push}||0
pr-push|prompts/pr-push.md|||0
pr-push-free|prompts/pr-push-free.md|||0
orchestrator|modes/orchestrator.md|{{project}} {{root}}||0
orchestrator-handoff|prompts/orchestrator-handoff.md|||0
orchestrator-arrival|prompts/orchestrator-arrival.md|{project} {root} {detected}||0
orchestrator-arrival-folder|prompts/orchestrator-arrival-folder.md|{project} {name}||0
orchestrator-reinject|prompts/orchestrator-reinject.md|{source} {project}||0
companion-reader|prompts/companion-reader.md|||0
companion-triage|prompts/companion-triage.md|||0
companion-handoff|prompts/companion-handoff.md|{project} {from} {request} {source}||0
anomaly-relay|prompts/anomaly-relay.md|{kind} {key} {evidence} {repo}||0
decisions-waiting|prompts/decisions-waiting.md|{points}||0
plan-sent-back|prompts/plan-sent-back.md|{number} {title} {text}||0
task-events|prompts/task-events.md|{events}||0
watch-wake|prompts/watch-wake.md|{watches}||0
task-ending|prompts/task-ending.md|{endings}||0
companion-thread|prompts/companion-thread.md|||0
companion-thread-rest|prompts/companion-thread-rest.md|||0
companion-thread-given|prompts/companion-thread-given.md|{task} {title} {path}||0
companion-thread-taken|prompts/companion-thread-taken.md|{task} {title}||0
companion-thread-back|prompts/companion-thread-back.md|{task} {title}||0
companion-thread-failed|prompts/companion-thread-failed.md|{thread}||0
shared-content|prompts/shared-content.md|||0
triage-handoff|prompts/triage-handoff.md|||0
lessons-tidy|prompts/lessons-tidy.md|{used} {max} {lessons}||0
loop-push|prompts/loop-push.md|||0
loop-conflict|prompts/loop-conflict.md|||0
loop-report|prompts/loop-report.md|||0
loop-review|prompts/loop-review.md|{number} {title} {path} {branch} {commit} {report} {fixes} {criteria} {diffstat} {commands}||1
qa|prompts/qa.md|{number} {title} {path} {branch} {commit} {urls} {issue} {hint} {secrets} {contract} {calibration} {commands}||1
qa-contract|prompts/qa-contract.md|{number} {title} {path} {issue} {contract}||1
loop-handoff|prompts/loop-handoff.md|{number} {title} {pr} {commit} {summary} {tests} {files} {notes}||0
routine|packages/conversation/prompts/routine.md|{name} {project} {date} {task}||0
routine-script|packages/conversation/prompts/routine-script.md|{command} {output}||0
proposal-act-mail|packages/conversation/prompts/proposal-act-mail.md|{fields}||1
connector-read|packages/conversation/prompts/connector-read.md|{calls}||1
proposal-act-asana|packages/conversation/prompts/proposal-act-asana.md|{fields}||1
proposal-act-slack|packages/conversation/prompts/proposal-act-slack.md|{fields}||1
proposal-act-event|packages/conversation/prompts/proposal-act-event.md|{fields}||1
REGISTRY
}

prompt_field() {
  prompts_registry | awk -F'|' -v id="$1" -v n="$2" '$1 == id { print $n; found = 1; exit } END { exit !found }'
}

# OMAC_TASK_BRIEF=short (#1263): a task agent starts on the short brief (the
# *-short prompts) and reads omac's doc by topic in the `omac` skill.
prompt_brief_short() { [ "${OMAC_TASK_BRIEF:-long}" = short ]; }

# ID-short when the short brief is on and ID has one, else ID.
prompt_brief_id() {
  if prompt_brief_short && prompt_known "$1-short"; then printf '%s-short' "$1"; else printf '%s' "$1"; fi
}

prompt_known() { prompts_registry | cut -d'|' -f1 | grep -qxF -- "$1"; }

prompt_override_file() { printf '%s/prompts.local/%s.md' "$OMAC_HOME" "$1"; }

prompt_override_set() {
  local file="$(prompt_override_file "$1")"
  [ -s "$file" ] && [ -n "$(tr -d '[:space:]' < "$file")" ]
}

prompt_default() { cat "$OMAC_HOME/$(prompt_field "$1" 2)"; }

# The prompt's text as it stands now, without its trailing newlines.
prompt_text() {
  local id="$1" legacy text
  legacy=$(prompt_field "$id" 4) || return 1
  if prompt_override_set "$id"; then text=$(cat "$(prompt_override_file "$id")")
  elif [ -n "$legacy" ] && [ -n "${!legacy:-}" ]; then text="${!legacy}"
  else text=$(prompt_default "$id")
  fi
  printf '%s' "$text"
}

# prompt_text with each NAME=VALUE filled in, as {NAME} and {{NAME}}, in the
# order given: what comes from outside (an issue's body) goes last.
prompt_fill() {
  local text="$1" pair name value
  shopt -u patsub_replacement 2>/dev/null
  shift
  for pair in "$@"; do
    name="${pair%%=*}"; value="${pair#*=}"
    text=${text//"{{$name}}"/$value}
    text=${text//"{$name}"/$value}
  done
  printf '%s' "$text"
}

prompt_render() {
  local text
  text=$(prompt_text "$1") || return 1
  shift
  prompt_fill "$text" "$@"
}

prompts_list() {
  local id file placeholders legacy warn overridden
  while IFS='|' read -r id file placeholders legacy warn; do
    prompt_override_set "$id" && overridden=1 || overridden=0
    if [ -n "$legacy" ] && [ -n "${!legacy:-}" ]; then overridden=1; fi
    printf '%s\0%s\0%s\0%s\0%s\0%s\0' "$id" "$placeholders" "$warn" "$overridden" "$(prompt_default "$id")" "$(prompt_text "$id")"
  done < <(prompts_registry) | perl -CS -MJSON::PP -e '
    local $/ = "\0"; my @out;
    while (defined(my $id = <STDIN>)) {
      my @f = map { my $v = <STDIN>; chomp $v; $v } 1 .. 5; chomp $id;
      push @out, { id => $id, placeholders => [split / /, $f[0]], warn => $f[1] ? JSON::PP::true : JSON::PP::false,
                   overridden => $f[2] ? JSON::PP::true : JSON::PP::false, default => $f[3], current => $f[4] };
    }
    print JSON::PP->new->canonical->encode(\@out), "\n"'
}

prompt_reset() {
  local legacy
  rm -f "$(prompt_override_file "$1")"
  legacy=$(prompt_field "$1" 4)
  [ -n "$legacy" ] && [ -n "${!legacy:-}" ] && config_write "$legacy"
  return 0
}

prompt_write() {
  local id="$1" text file tmp
  text=$(cat)
  if [ -z "$(printf '%s' "$text" | tr -d '[:space:]')" ]; then prompt_reset "$id"; return 0; fi
  file=$(prompt_override_file "$id")
  mkdir -p "$(dirname "$file")"
  tmp=$(mktemp "$file.XXXXXX") || return 1
  printf '%s\n' "$text" > "$tmp" && mv "$tmp" "$file"
}

cmd_prompts() {
  local action="${1:-}" id="${2:-}"
  case "$action" in
    "") prompts_list ;;
    --write|--reset)
      prompt_known "$id" || { echo "omac prompts: unknown prompt '$id'" >&2; return 1; }
      if [ "$action" = --write ]; then prompt_write "$id"; else prompt_reset "$id"; fi ;;
    --text)
      prompt_known "$id" || { echo "omac prompts: unknown prompt '$id'" >&2; return 1; }
      prompt_text "$id"; echo ;;
    *) echo "usage: omac prompts | --write ID < text | --reset ID | --text ID" >&2; return 1 ;;
  esac
}
