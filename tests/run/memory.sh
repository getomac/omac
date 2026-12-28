# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/memory/ (#1129).
#
#   memory/NAME.env   STEP (settings: the auto memory each Claude agent is given, per account, project, worktree and
#                     start; merge: the accounts' memories merged once into the project's, then omac doctor;
#                     folder: a project folder without a repo keeps it in ROOT/memory/ and its AGENTS.md goes in the brief, #1524;
#                     connectors: the claude.ai connectors an orchestrator, a task's agent and a routine are given by
#                     the project's metier code and its bot's metier, #1490; routine: what `omac routine run` gives claude -p,
#                     its handler's brief, its MCP role, the only tools the product names, #1501; its script's output, a failing script
#                     ending the run without calling the agent, #1721; google: each tool of the Gmail and Google Calendar
#                     connectors, whether an agent with the user in front asks before it, and whether a routine has it,
#                     #2130; read: what `omac routine read` gives claude -p, #2130) in a throwaway HOME with
#                     ~/.claude and ~/.claude-perso
# shellcheck disable=SC1090,SC2016,SC2034

memory_fixture_account() {
  local dir="$HOME/$1/projects/$2/memory"
  mkdir -p "$dir"
  shift 2
  while [ $# -gt 1 ]; do printf '%s\n' "$2" > "$dir/$1"; shift 2; done
}

memory_fixture_tree() {
  (cd "$1" && find . -type f | sed 's|^\./||' | LC_ALL=C sort | while IFS= read -r f; do printf '  %s: %s\n' "$f" "$(tr '\n' '|' < "$f")"; done)
}

memory_fixture_connectors() {
  jq -r 'if .disableClaudeAiConnectors then "none" elif has("deniedMcpServers") then "denied " + ([.deniedMcpServers[].serverName] | join(",")) else "all" end' "$1"
}

# memory_fixture_fits TOOL RULES: TOOL is one of the permission RULES, one a line (a whole server, a glob, a name).
memory_fixture_fits() {
  local rule
  # shellcheck disable=SC2254
  while IFS= read -r rule; do case "$1" in $rule|"$rule"__*) return 0 ;; esac; done <<< "$2"
  return 1
}

memory_fixture_setting() {
  jq -r .autoMemoryDirectory "$(sess_claude_hooks "${1:-}")" | sed "s|$HOME|~|"
}

run_memory() {
  (
    STEP=settings
    . "$1"
    local home dir label account root slug
    home=$(mktemp -d)
    HOME="$home"; XDG_STATE_HOME="$home/state"; OMAC_HOME=/omac
    export HOME XDG_STATE_HOME
    unset OMAC_SUPERVISOR OMAC_QA CLAUDE_CONFIG_DIR OMAC_CLAUDE_DEFAULT_DIR OMAC_AGENT_POOL PROJECT_ROOT PROJECT_PATH PROJECT_CLAUDE_CONFIG_DIR
    claude_accounts() { printf 'claude\t\n'; printf 'claude-perso\t%s\n' "$HOME/.claude-perso"; }
    pool_accounts() { return 0; }
    mkdir -p "$home/.claude" "$home/.claude-perso"
    case "$STEP" in
      settings)
        memory_fixture_account .claude -work-shop MEMORY.md '- [Old](old.md) — old' old.md 'old lesson'
        for account in "" "$home/.claude-perso"; do
          PROJECT_CLAUDE_CONFIG_DIR="$account"; label=${account:+.claude-perso}; label=${label:-default}
          PROJECT_ROOT=/work/shop PROJECT_PATH=/work/shop
          echo "shop, orchestrator, account $label: $(memory_fixture_setting) / stream $(memory_fixture_setting stream)"
          PROJECT_PATH=/wt/shop/12-task
          echo "shop, worktree, account $label: $(memory_fixture_setting) / stream $(memory_fixture_setting stream)"
          PROJECT_ROOT=/work/blog PROJECT_PATH=/work/blog
          echo "blog, orchestrator, account $label: $(memory_fixture_setting) / stream $(memory_fixture_setting stream)"
        done
        echo "cross-session messages: $(jq -r .crossSessionInbound "$(sess_claude_hooks)") / stream $(jq -r .crossSessionInbound "$(sess_claude_hooks stream)")"
        echo "agent view disabled: $(jq -r .disableAgentView "$(sess_claude_hooks)") / stream $(jq -r .disableAgentView "$(sess_claude_hooks stream)")"
        echo "supervised tools: stream $(jq -r '.hooks.PreToolUse[] | select(any(.hooks[]; .command | endswith("supervise permission"))) | .matcher' "$(sess_claude_hooks stream)")" \
          "/ plugin $(jq -r '.hooks.PreToolUse[] | select(any(.hooks[]; .command | endswith("supervise permission"))) | .matcher' "$FIXTURES/../../plugins/claude/omac/hooks/hooks.json")"
        echo "read denies, Supervisor off: $(jq -c '.permissions.deny // []' "$(sess_claude_hooks)") / stream $(jq -c '.permissions.deny // []' "$(sess_claude_hooks stream)")"
        echo "read denies, Supervisor on: $(OMAC_SUPERVISOR=on; jq -r '.permissions.deny | length' "$(sess_claude_hooks)") / stream $(OMAC_SUPERVISOR=on; jq -r '.permissions.deny | join(" ")' "$(sess_claude_hooks stream)"), allow kept $(OMAC_SUPERVISOR=on; jq -c .permissions.allow "$(sess_claude_hooks stream)")"
        echo "shared memories:"
        for dir in "$XDG_STATE_HOME"/omac/memory/*/; do echo " ${dir#"$XDG_STATE_HOME"/omac/memory/}"; memory_fixture_tree "$dir"; done
        ;;
      connectors)
        printf '{"claudeAiMcpEverConnected":["claude.ai Gmail","claude.ai MCP Google agence","claude.ai Slack"]}\n' > "$home/.claude.json"
        printf '{"claudeAiMcpEverConnected":["claude.ai Notion"]}\n' > "$home/.claude-perso/.claude.json"
        printf '{"claude.ai Crm":{"timestamp":1},"plugin:figma:figma":{"timestamp":1}}\n' > "$home/.claude/mcp-needs-auth-cache.json"
        claude_connectors_refresh() { :; }
        mkdir -p "$(dirname "$(claude_connectors_file "")")"; printf 'claude.ai Docs\nclaude.ai Gmail\n' > "$(claude_connectors_file "")"
        mkdir -p "$home/bin"
        printf '#!/bin/sh\nfor a in "$@"; do printf "%%s\\n" "$a"; done\n' > "$home/bin/claude"; chmod +x "$home/bin/claude"
        PATH="$home/bin:$PATH"
        project_claude_dir() { printf '%s' "$PROJECT_CLAUDE_CONFIG_DIR"; }
        agent_tmpdir_make() { printf '%s' "$home"; }
        PROJECT_LABEL=shop
        prompt_render() { :; }
        core_node() {
          case "$1 $2" in
            "metiers.ts connectors") case "$4" in code) printf '%s\n' "$code" ;; "${PROJECT_BOT_METIER:-}") printf '%s\n' "$bot" ;; *) return 1 ;; esac ;;
            "metiers.ts show") jq -nc --arg name "$4" --arg listed "$bot" '{name: $name, prompt: "p", connectors: [$listed | splits(" ") | select(length > 0)]}' ;;
            *) return 1 ;;
          esac
        }
        while IFS='|' read -r code bot account; do
          PROJECT_CLAUDE_CONFIG_DIR="${account:+$home/$account}"
          PROJECT_BOT_METIER="${bot:+pm}"
          echo "metier code \"$code\", ${bot:+bot metier \"$bot\", }account ${account:-default}:"
          PROJECT_ROOT=/work/shop PROJECT_PATH=/work/shop PROJECT_AGENT_ORCHESTRATOR=1
          echo "  orchestrator: $(memory_fixture_connectors "$(sess_claude_hooks)") / stream $(memory_fixture_connectors "$(sess_claude_hooks stream)")"
          PROJECT_AGENT_ORCHESTRATOR="" PROJECT_PATH=/wt/shop/12-task
          echo "  task: $(memory_fixture_connectors "$(sess_claude_hooks)") / stream $(memory_fixture_connectors "$(sess_claude_hooks stream)")"
          echo "  task on a worker, none from the VPS: $(PROJECT_TASK_CONNECTORS=- memory_fixture_connectors "$(PROJECT_TASK_CONNECTORS=- sess_claude_hooks)")"
          PROJECT_PATH=/work/shop
          echo "  main checkout, not the orchestrator: $(memory_fixture_connectors "$(sess_claude_hooks)")"
          ROUTINE_BRIEF=""; ROUTINE_MODEL=""; ROUTINE_CONNECTORS=""
          hooks_all OMAC_HOOKS_ROUTINE_AGENT /work/shop
          label=$(routine_command /work/shop "" < /dev/null)
          dir=$(grep -A1 -e --settings <<< "$label" | tail -1)
          echo "  routine: $(if grep -q -e --strict-mcp-config <<< "$label"; then echo "no MCP (strict)"; else memory_fixture_connectors "$dir"; fi), tools $(grep -A1 -e --allowedTools <<< "$label" | tail -1 | tr ',' '\n' | grep mcp__ | paste -sd, -)"
        done <<'CASES'
||
mcp_google_agence Slack Unknown||
MCP_Google_agence||.claude-perso
Notion||.claude-perso
Docs|Gmail Slack|
Gmail|Gmail Slack|.claude-neuve
CASES
        ;;
      google)
        # The tools Google publishes (tools/list of gmailmcp and calendarmcp.googleapis.com, 2026-12-28), and one tool of each
        # family its connectors may add.
        PROJECT_ROOT=/work/shop PROJECT_PATH=/work/shop
        ask=$(jq -c '.permissions.ask // []' "$(sess_claude_hooks)")
        [ "$ask" = "$(jq -c '.permissions.ask // []' "$(sess_claude_hooks stream)")" ] || echo "the two starts differ"
        echo "rules kept beside: allow $(jq -c .permissions.allow "$(sess_claude_hooks stream)"), deny with the Supervisor $(OMAC_SUPERVISOR=on; jq '.permissions.deny | length' "$(sess_claude_hooks stream)")"
        allowed=$(claude_connector_tools "Gmail Google_Calendar" $'claude.ai Gmail\nclaude.ai Google Calendar')
        echo "tool / with the user in front / in a routine:"
        while read -r server names; do
          for label in $names; do
            printf '  %s %s: %s / %s\n' "$server" "$label" \
              "$(if memory_fixture_fits "mcp__claude_ai_${server}__$label" "$(jq -r '.[]' <<< "$ask")"; then echo ask; else echo free; fi)" \
              "$(if memory_fixture_fits "mcp__claude_ai_${server}__$label" "$(tr ',' '\n' <<< "$allowed")"; then echo yes; else echo no; fi)"
          done
        done <<'TOOLS'
Gmail send_message reply forward trash_thread trash_message mark_thread_spam mark_message_spam apply_sensitive_thread_label apply_sensitive_message_label create_filter
Gmail label_thread label_message unlabel_thread unlabel_message update_message_labels create_label update_label untrash_thread untrash_message unmark_thread_spam unmark_message_spam create_draft update_draft
Gmail search_threads get_thread get_message get_draft list_drafts list_labels list_filters
Google_Calendar create_event update_event delete_event respond_to_event
Google_Calendar list_events search_events get_event list_calendars suggest_time
Gmail delete_draft delete_label update_filter
TOOLS
        ;;
      merge)
        memory_fixture_account .claude -work-shop \
          MEMORY.md $'- [Same](same.md) — same\n- [Clash](clash.md) — default\n- [Mine](mine.md) — mine' \
          same.md 'same lesson' clash.md 'default version' mine.md 'default only'
        memory_fixture_account .claude-perso -work-shop \
          MEMORY.md $'- [Same](same.md) — same\n- [Clash](clash.md) — perso\n- [Theirs](theirs.md) — theirs' \
          same.md 'same lesson' clash.md 'perso version' theirs.md 'perso only'
        memory_fixture_account .claude-perso -work-blog MEMORY.md '- [Blog](blog.md) — blog' blog.md 'blog lesson'
        PROJECT_PATH=/work/shop
        project_paths() { printf 'declared\t/work/shop\ndeclared\t/work/blog\n'; }
        echo "doctor before:"; doctor_claude_memory | sed "s|$home|~|g"
        dir=$(project_memory_ready /work/shop)
        echo "merged into ${dir#"$home"/}:"; memory_fixture_tree "$dir"
        echo "marker:"; sed "s|$home|~|g" "$(project_memory_marker "$dir")"
        echo "accounts kept:"; memory_fixture_tree "$home/.claude/projects"; memory_fixture_tree "$home/.claude-perso/projects"
        find "$home/.claude" "$home/.claude-perso" -type f -exec touch -t 202601010000 {} +
        rm "$dir/mine.md"
        project_memory_ready /work/shop >/dev/null
        echo "a memory removed after the merge stays removed: $([ -e "$dir/mine.md" ] && echo no || echo yes)"
        echo "doctor after:"; doctor_claude_memory | sed "s|$home|~|g"
        rm "$dir/clash.from-claude-perso.md"
        project_memory_ready /work/blog >/dev/null
        printf 'late\n' > "$home/.claude/projects/-work-shop/memory/late.md"
        echo "doctor reconciled, then a late memory:"; doctor_claude_memory | sed "s|$home|~|g"
        ;;
      routine)
        mkdir -p "$home/bin" "$home/shop"
        printf '#!/bin/sh\nfor a in "$@"; do printf "%%s\\n" "$a"; done > "$HOME/args"\nprintf "%%s" "$CLAUDE_CONFIG_DIR" > "$HOME/account"\nenv > "$HOME/env"\ncat > "$HOME/prompt"\necho "{\\"result\\": \\"done\\", \\"usage\\": {}}"\n' > "$home/bin/claude"
        chmod +x "$home/bin/claude"
        PATH="$home/bin:$PATH"
        claude_connectors_refresh() { :; }
        mkdir -p "$(dirname "$(claude_connectors_file "")")"; printf 'claude.ai Gmail\nclaude.ai Slack\n' > "$(claude_connectors_file "")"
        # The pool gave the project's root the personal account; its settings declare the work one: a routine reads the
        # connectors of the declared one (a Gmail of the wrong account read a personal mail, 2/12).
        project_claude_dir() { printf '%s' "$home/.claude-perso"; }
        project_declared_claude_dir() { printf '%s' "$home/.claude-pro"; }
        mkdir -p "$(dirname "$(claude_connectors_file "$home/.claude-pro")")"; printf 'claude.ai Gmail\nclaude.ai Slack\n' > "$(claude_connectors_file "$home/.claude-pro")"
        agent_tmpdir_make() { printf '%s' "$home"; }
        agent_project_load() { PROJECT_ROOT="$1"; PROJECT_LABEL=shop; }
        usage_blocked() { :; }
        project_resources_block() { :; }
        prompt_render() {
          case "$1" in
            routine-script) printf '[From %s: %s]' "${2#command=}" "${3#output=}" ;;
            *) printf 'The task: %s' "${5#task=}" ;;
          esac
        }
        OMAC_HOOKS_ROUTINE_RAN="" OMAC_HOOKS_ROUTINE_REPORTED=""
        routine_fixture_agent() { [ -z "$TOOLS" ] || { ROUTINE_TOOLS="$TOOLS"; ROUTINE_CONNECTORS=Gmail; }; }
        OMAC_HOOKS_ROUTINE_AGENT=routine_fixture_agent
        core_node() {
          case "$1 $3" in
            "routines.ts get") jq -nc --arg role "$ROLE" '{id: 7, root: (env.HOME + "/shop"), name: "Sort", promptFile: "", prompt: "Sort the mail", model: "", mcpRole: $role, timeoutSeconds: 600, script: env.SCRIPT, secrets: (if env.SECRETS == "" then [] else [{credential: 1, env: "BILAN_SECRET"}] end)}' ;;
            "routines.ts secrets")
              [ "$4 $5" = "7 $SCRIPT" ] || { echo "omac routine: asked for routine $4 with another script" >&2; return 1; }
              [ "$SECRETS" != refuse ] || { echo "omac routine: its script changed since its secrets were given: give them again in Settings › Routines" >&2; return 1; }
              printf '%s\0\0' "$SECRETS" ;;
            "routines.ts brief") printf '%s' "$BRIEF" ;;
            "routines.ts finish") echo "  finished: $(cat "$5")" ;;
            *) return 1 ;;
          esac
        }
        while IFS='|' read -r ROLE BRIEF TOOLS SCRIPT SECRETS MASK; do
          export SCRIPT SECRETS
          # The masking failing (#1881): perl stands for it.
          if [ "$MASK" = broken ]; then perl() { return 2; }; else unset -f perl; fi
          echo "role \"$ROLE\", brief \"$BRIEF\", tools \"$TOOLS\"${SCRIPT:+, script \"$SCRIPT\"}${SECRETS:+, secrets \"$SECRETS\"}${MASK:+, masking $MASK}:"
          rm -f "$home/prompt" "$home/args" "$home/env"
          routine_run 7 3
          [ -e "$home/prompt" ] || { echo "  agent: not called"; continue; }
          echo "  allowed: $(grep -A1 -e --allowedTools "$home/args" | tail -1)"
          echo "  mcp: $(if grep -q -e --mcp-config "$home/args"; then grep -A1 -e --mcp-config "$home/args" | tail -1 | sed "s|$home|HOME|g"; else echo none; fi), $(grep -c -e --strict-mcp-config "$home/args") strict"
          echo "  prompt: $(tr '\n' '|' < "$home/prompt")"
          echo "  account: $(sed "s|$home|HOME|g" "$home/account")"
          [ -z "$SECRETS" ] || echo "  the agent's environment has the secret: $(grep -c '^BILAN_SECRET=' "$home/env")"
        done <<'CASES'
||
triage|Seen already: 2 mails|mcp__claude_ai_Gmail__search_threads,mcp__omac__triage_put
triage||
|||echo '{"ok":1}'; echo noise >&2
|||echo partial; echo no passphrase >&2; exit 3
|||echo "signed with $BILAN_SECRET"; echo "BILAN_SECRET is $BILAN_SECRET" >&2|BILAN_SECRET=s3cret v4lue
|||echo "debug: $BILAN_SECRET" >&2; exit 4|BILAN_SECRET=s3cret v4lue
|||echo never run|refuse
|||echo "signed with $BILAN_SECRET"; echo "BILAN_SECRET is $BILAN_SECRET" >&2|BILAN_SECRET=s3cret v4lue|broken
CASES
        ;;
      read)
        mkdir -p "$home/bin" "$home/shop"
        printf '#!/bin/sh\nfor a in "$@"; do printf "%%s\\n" "$a"; done > "$HOME/args"\nprintf "%%s" "$CLAUDE_CONFIG_DIR" > "$HOME/account"\ncat > "$HOME/prompt"\necho streamed\nexit 1\n' > "$home/bin/claude"
        chmod +x "$home/bin/claude"
        PATH="$home/bin:$PATH"
        OMAC_HOME=$(cd "$FIXTURES/../.." && pwd)
        claude_connectors_refresh() { :; }
        project_declared_claude_dir() { printf '%s' "$home/.claude-pro"; }
        mkdir -p "$(dirname "$(claude_connectors_file "$home/.claude-pro")")"; printf 'claude.ai Gmail\nclaude.ai Google Calendar\nclaude.ai Slack\n' > "$(claude_connectors_file "$home/.claude-pro")"
        agent_tmpdir_make() { printf '%s' "$home"; }
        agent_project_load() { [ "$1" = "$home/shop" ] || return 1; PROJECT_ROOT="$1"; PROJECT_LABEL=shop; }
        usage_blocked() { printf '%s' "$BLOCKED"; }
        read_arg() { grep -A1 -xe "$1" "$home/args" | tail -1; }
        while IFS='|' read -r label root BLOCKED text; do
          rm -f "$home/args" "$home/prompt"
          echo "$label:"
          rc=0; answer=$(printf '%s' "$text" | routine_read "$home/$root" 2>&1) || rc=$?
          echo "  code $rc: $answer" | sed "s|$home|HOME|g"
          [ -e "$home/args" ] || { echo "  agent: not called"; continue; }
          echo "  allowed: $(read_arg --allowedTools)"
          echo "  built in: [$(read_arg --tools)], turns $(read_arg --max-turns), mode $(read_arg --permission-mode), account $(sed "s|$home|HOME|g" "$home/account")"
          echo "  connectors: $(read_arg --settings | memory_fixture_connectors /dev/stdin)"
          for name in Gmail__send_message Gmail__get_thread Gmail__list_labels Google_Calendar__delete_event Google_Calendar__list_events; do
            printf '  told of %s: ' "$name"; if memory_fixture_fits "mcp__claude_ai_$name" "$(read_arg --disallowedTools | tr ',' '\n')"; then echo no; else echo yes; fi
          done
          echo "  prompt: $(grep '^- ' "$home/prompt" | tr '\n' '|')"
        done <<'CASES'
both services|shop||[{"tool":"mcp__claude_ai_Gmail__search_threads","input":{"query":"(in:inbox) after:2026/12/28","pageSize":25}},{"tool":"mcp__claude_ai_Google_Calendar__list_events","input":{}}]
a tool that sends beside|shop||[{"tool":"mcp__claude_ai_Gmail__send_message","input":{}},{"tool":"mcp__claude_ai_Gmail__list_labels","input":{}}]
only a tool that sends|shop||[{"tool":"mcp__claude_ai_Gmail__send_message","input":{}}]
the budget holds it|shop|the account is at 96 %|[{"tool":"mcp__claude_ai_Gmail__list_labels","input":{}}]
an unknown project|elsewhere||[{"tool":"mcp__claude_ai_Gmail__list_labels","input":{}}]
not a list|shop||nothing
CASES
        ;;
      folder)
        mkdir -p "$home/Projets/agence"
        root=$(project_realpath "$home/Projets/agence")
        slug=$(claude_project_slug "$root")
        memory_fixture_account .claude "$slug" MEMORY.md '- [Account](account.md) — account' account.md 'from the account'
        mkdir -p "$XDG_STATE_HOME/omac/memory/$slug"
        printf 'kept by omac\n' > "$XDG_STATE_HOME/omac/memory/$slug/state.md"
        dir=$(project_memory_ready "$root")
        echo "folder project's memory: ${dir#"$home"/}"; memory_fixture_tree "$dir"
        echo "marker in the project folder: $([ -e "$dir.merged" ] && echo yes || echo no), in the state: $([ -e "$(project_memory_marker "$dir")" ] && echo yes || echo no)"
        FOLDER_ROOT="$root"; project_of() { printf "%s" "$FOLDER_ROOT"; }
        echo "a repo of the project: $(project_memory_dir /work/site | sed "s|$home|~|")"
        echo "brief without AGENTS.md: [$(project_resources_block /work/site)]"
        printf '# Rules\nAnswer in French.\n' > "$root/AGENTS.md"
        OMAC_HOME=$(cd "$FIXTURES/../.." && pwd)
        echo "brief of a repo of the project:"; project_resources_block /work/site | sed "s|$home|~|"
        ;;
    esac
    rm -rf "$home"
  ) 2>&1
}
