# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/github/.
#
#   github/NAME.env         ACTION (create|clone), PROTOCOL (gh's git protocol:
#                            ssh holds a key of another account), EXISTS (the
#                            repo is already on GitHub), UNREACHABLE (even over
#                            HTTPS): project_conf_create or
#                            project_conf_clone with a stubbed gh, its calls and
#                            what it prints
#                            ACTION=repo-add|repo-create (#1663): SOURCE (owner/repo or a URL), ROLE,
#                            PRESENT (a folder dev/PRESENT already there): project_repo_add or
#                            project_repo_create into the project folder initech, then its repos;
#                            PROJECT_GH, the project's GitHub account: gh runs with its token ([as TOKEN]) from the
#                            project's folder ((in DIR)), whatever the folder omac runs from
#                            ACTION=closes: GROUP (`KIND N:STATE …`, the rows of issue_groups of a
#                            group or a batch on branch N-shared), the Closes of ship_pr_text
#                            ACTION=repos (#2096): github_repos with a gh on the PATH that answers ANSWER, or
#                            refuses with REFUSED
#                            ACTION=issues (#2102): github_issues the same way, on a repo that has issues (ISSUES) or not
#                            ACTION=first-task (#2102): the line of ANSWER in the prompt first_task_pick sends
#   github/NAME.json        { workflow, prs }: the PR list of gh pr list --json (prs) as PR_ROLLUP_JQ reads
#                            it in a checkout whose .github/workflows/ci.yml is `workflow` (none without)
# shellcheck disable=SC1090,SC2016,SC2034

run_github() {
  case "$1" in *.json) run_github_rollup "$1"; return ;; esac
  (
    ACTION="" PROTOCOL=https EXISTS="" UNREACHABLE="" REFUSED="" GROUP="" SOURCE="" ROLE="" PRESENT="" PROJECT_GH="" ANSWER="" ISSUES=true
    . "$1"
    local home calls
    home=$(project_realpath "$(mktemp -d)"); HOME="$home" OMAC_PROJECTS_DIR="$home/Dev" XDG_STATE_HOME="$home/state"
    calls="$home/gh.calls"
    gh_accounts() { echo account; }
    project_arrive() { :; }
    project_load() { :; }
    issue_list() { :; }
    gh() {
      printf 'gh %s%s%s\n' "${PROJECT_GH:+(in ${PWD/#$home/~}) }" "${GH_TOKEN:+[as $GH_TOKEN] }" "$*" | head -1 >> "$calls"
      case "$1 $2" in
        "repo view") [ -n "$EXISTS" ] && echo ADMIN ;;
        "repo create") [ -z "$EXISTS" ] || { echo "GraphQL: Name already exists on this account (createRepository)"; return 1; }
          EXISTS=yes; echo "https://github.com/$3" ;;
        "repo clone")
          case "$3" in
            https://github.com/*) [ -z "$UNREACHABLE" ] && { git init -q "$4"; return 0; } ;;
            *) [ "$PROTOCOL" = https ] && [ -z "$UNREACHABLE" ] && { git init -q "$4"; return 0; } ;;
          esac
          printf "Cloning into '%s'...\nERROR: Repository not found.\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\nfailed to run git: exit status 128\n" "$4"
          return 1 ;;
        "issue create") echo "https://github.com/account/x/issues/1" ;;
        "issue edit") [ -z "$REFUSED" ] || return 1 ;;
      esac
    }
    echo "--- prints"
    case "$ACTION" in
      create) echo "Set up a blog." | project_conf_create account test-to-drop private ;;
      clone) project_conf_clone account/test-to-drop ;;
      assign) PROJECT_ROOT="$home" issue_assign_self 7 ;;
      closes) run_github_closes "$home" ;;
      repos) run_github_repos "$home" ;;
      issues) run_github_issues "$home" ;;
      first-task) run_github_first_task "$home" ;;
      repo-add|repo-create) run_github_repo "$home" ;;
    esac | sed "s|$home|~|g"
    echo "exit: ${PIPESTATUS[0]}"
    echo "--- gh"
    sed "s|$home|~|g" "$calls"
    rm -rf "$home"
  )
}

run_github_repo() {
  local home="$1" root="$1/Dev/initech" code
  mkdir -p "$root/dev" "$home/state"; : >> "$home/gh.calls"
  [ -z "$PRESENT" ] || mkdir -p "$root/dev/$PRESENT"
  state_projects() { :; }
  unset GH_TOKEN OMAC_GH_USER
  project_setting() { [ "$2" != PROJECT_GH_USER ] || printf '%s' "$PROJECT_GH"; }
  gh_env_use() { if [ -n "$1" ]; then export GH_TOKEN="token-of-$1" OMAC_GH_USER="$1"; else unset GH_TOKEN OMAC_GH_USER; fi; }
  cd "$OMAC_HOME" || return 1
  if [ "$ACTION" = repo-add ]; then project_repo_add initech "$SOURCE" "$ROLE"; code=$?
  else project_repo_create initech "$SOURCE" "$ROLE"; code=$?; fi
  echo "--- repos of initech"
  jq -nc --arg root "$root" '{root: $root}' | core_node projectResources.ts "$(state_dir)" list | jq -r '.[] | [.kind, .ref, .role] | @tsv'
  return "$code"
}

# A gh on the PATH that answers ANSWER, whether the repo has issues first, or refuses with REFUSED.
run_github_stub() {
  mkdir -p "$1/bin"
  cat > "$1/bin/gh" <<'GH'
#!/bin/sh
echo "gh $1 $2 $3 [token ${GH_TOKEN:-none}]" >> "$REPOS_CALLS"
[ -z "$REPOS_REFUSED" ] || { printf 'Try again\n%s\n' "$REPOS_REFUSED" >&2; exit 1; }
[ "$2" != repos/acme/shop ] || { echo "$REPOS_ISSUES"; exit 0; }
while [ "$1" != --jq ]; do shift; done
printf '%s' "$REPOS_ANSWER" | jq -c "$2" | jq -r .
GH
  chmod +x "$1/bin/gh"
  unset -f gh
  export PATH="$1/bin:$PATH" GH_TOKEN=another REPOS_CALLS="$1/gh.calls" REPOS_ANSWER="$ANSWER" REPOS_REFUSED="$REFUSED" REPOS_ISSUES="$ISSUES"
}

run_github_repos() {
  run_github_stub "$1"
  cmd_github repos 2>&1
}

run_github_issues() {
  run_github_stub "$1"
  mkdir -p "$1/shop"
  github_repo() { echo acme/shop; }
  gh_login() { echo camille; }
  cmd_github issues "$1/shop" 2>&1
}

# What first_task_pick sends to Claude of the issue ANSWER.
run_github_first_task() {
  mkdir -p "$1/shop"
  printf '%s\n' "$ANSWER" > "$1/asked"
  : > "$1/gh.calls"
  project_run_claude_dir() { :; }
  claude_account_env() { :; }
  OMAC_DRAFT_CMD=cat cmd_github first-task "$1/shop" "$1/asked" 2>&1 | grep -F '<issue'
}

run_github_closes() {
  local home="$1" body title primary
  mkdir -p "$home/state"
  primary=$(printf '%s' "$GROUP" | awk '{ split($2, item, ":"); print item[1] }')
  node --disable-warning=ExperimentalWarning --input-type=module -e '
    const { openDatabase } = await import(process.argv[1] + "/packages/base/core/db.ts");
    const [file, root, kind, ...items] = process.argv.slice(2);
    const db = openDatabase(file);
    const primary = items[0].split(":")[0];
    items.forEach((item, position) => {
      const [number, state] = item.split(":");
      db.prepare("INSERT INTO issue_groups (root, number, primary_number, position, action, branch, path, kind, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(root, number, primary, position, "fixture", primary + "-shared", root, kind, state);
    });
    db.close();
  ' "$OMAC_HOME" "$home/state/omac.db" "$home" $GROUP || return 1
  state_file() { printf '%s/state/%s' "$home" "$1"; }
  proof_report_get() { return 1; }
  proof_dir() { printf '%s/proof' "$home"; }
  PROJECT_ROOT="$home" PROJECT_PATH="$home" PROJECT_BRANCH="$primary-shared"
  ship_pr_text main "$primary" "$home" 2>/dev/null || return 1
  printf '%s\n' "$body" | grep '^Closes'
  return 0
}

run_github_rollup() {
  (
    local root
    root=$(mktemp -d); trap 'rm -rf "$root"' EXIT
    if jq -e 'has("workflow")' "$1" >/dev/null; then
      mkdir -p "$root/.github/workflows"
      jq -r .workflow "$1" > "$root/.github/workflows/ci.yml"
    fi
    jq -r "$(pr_rollup_jq "$root")"' .prs[] | [.number, ci, checks] | @tsv' "$1"
  )
}
