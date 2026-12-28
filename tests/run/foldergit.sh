# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/foldergit/ (#1525).
#
#   foldergit/NAME.env   STEP (commits: the git of a project folder made at its first write, one commit per omac write,
#                        an edit by hand committed at the pass, a pass with nothing changed leaving .git untouched (#1744: observe reads a project again when .git moves), a .env never committed, the folder still a project without
#                        a repo; secret: a memory file with a secret kept out and said once in the inbox, a commit of other paths
#                        between the passes included, a word like task-model or « Bearer undefined » no secret; repo: a project
#                        whose root is a repo gets no commit; session: omac report from a free session of the folder
#                        lands in that session, never in the companion at the root, #1667, and so do its delivery, its
#                        commands, its permissions and its live notification, while it takes no snapshot of the companion's
#                        git, #1669) in a throwaway HOME
# shellcheck disable=SC1090,SC2016,SC2034

foldergit_log() { git -C "$1" log --format='  %an: %s' 2>/dev/null; }
foldergit_files() { git -C "$1" ls-files | sed 's/^/  /'; }

run_foldergit() {
  (
    STEP=commits
    . "$1"
    local home root said
    home=$(mktemp -d)
    HOME="$home"; XDG_STATE_HOME="$home/state"; GIT_CONFIG_GLOBAL=/dev/null; GIT_CONFIG_NOSYSTEM=1
    export HOME XDG_STATE_HOME GIT_CONFIG_GLOBAL GIT_CONFIG_NOSYSTEM
    unset OMAC_FOLDER_GIT_MAX_MB GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
    said="$home/said"
    OMAC_HOOKS_FOLDER_SECRET=foldergit_said
    foldergit_said() { printf 'inbox for %s:\n%s\n' "${1#"$HOME"/}" "$2" >> "$said"; }
    root="$home/Projets/agence"
    mkdir -p "$root"
    case "$STEP" in
      commits)
        printf 'settings: {}\n' > "$root/project.yml"
        printf 'TOKEN=x\n' > "$root/.env"
        printf 'TOKEN=y\n' > "$root/.env.local"
        mkdir -p "$root/dev" "$root/.omac/sessions/seo" "$root/files"
        printf 'build\n' > "$root/dev/out.txt"
        printf 'scratch\n' > "$root/.omac/sessions/seo/x.md"
        echo "write: $(folder_git_commit "$root" "Set PROJECT_TEST" project.yml | wc -l | tr -d ' ') commit"
        echo "has a repo: $(project_has_repo "$root" && echo yes || echo no)"
        printf -- '- Answer in French.\n' > "$root/lessons.md"
        printf 'settings: {PROJECT_TEST: npm test}\n' > "$root/project.yml"
        folder_git_commit "$root" "Update the accepted lessons" lessons.md >/dev/null
        echo "nothing changed: [$(folder_git_commit "$root" "Again" lessons.md)]"
        printf 'note\n' > "$root/notes.md"
        head -c 2000000 /dev/zero > "$root/files/big.bin"
        printf 'small\n' > "$root/files/small.txt"
        OMAC_FOLDER_GIT_MAX_MB=1 folder_git_commit "$root" "" >/dev/null
        echo "log:"; foldergit_log "$root"
        echo "history: $(folder_git_log "$root" 2 | cut -f3,4 | tr '\t\n' ': ')"
        echo "tracked:"; foldergit_files "$root"
        echo "status: [$(git -C "$root" status --porcelain | tr '\n' ' ')]"
        echo "remotes: [$(git -C "$root" remote)]"
        local before
        before=$(stat -c '%y' "$root/.git" "$root/.git/index" 2>/dev/null || stat -f '%Fm' "$root/.git" "$root/.git/index")
        folder_git_commit "$root" "" >/dev/null
        echo "a pass with nothing changed leaves .git as it was: $([ "$before" = "$(stat -c '%y' "$root/.git" "$root/.git/index" 2>/dev/null || stat -f '%Fm' "$root/.git" "$root/.git/index")" ] && echo yes || echo no)"
        ;;
      secret)
        mkdir -p "$root/memory"
        printf 'plain note\n' > "$root/memory/notes.md"
        # Whole, as gitleaks wants it (82 characters after the prefix) when it is installed; put together here, so no scan of the repo flags it.
        printf 'the key is github_pat_%s_%s\n' 11ABCDEFG0hIjKlMnOpQrS 3tUvWxYz5aBcDeFg7HiJkLmN9oPqRsTu2VwXyZa4bCdEfGh6IjKlMnO8pQr > "$root/memory/key.md"
        printf 'x\n' > "$root/memory/key.from-claude-perso.md"
        printf 'space-separated scopes sent Bearer undefined\n' > "$root/memory/task-model-preference.md"
        folder_git_commit "$root" "" >/dev/null
        printf 'notes of the companion\n' > "$root/notes.md"
        folder_git_commit "$root" "Companion notes" notes.md >/dev/null
        folder_git_commit "$root" "" >/dev/null
        echo "tracked:"; foldergit_files "$root"
        cat "$said"
        local kept
        kept=$(stat -c '%y' "$root/.git" "$root/.git/index" 2>/dev/null || stat -f '%Fm' "$root/.git" "$root/.git/index")
        folder_git_commit "$root" "" >/dev/null
        echo "a pass with only the secret kept out leaves .git as it was: $([ "$kept" = "$(stat -c '%y' "$root/.git" "$root/.git/index" 2>/dev/null || stat -f '%Fm' "$root/.git" "$root/.git/index")" ] && echo yes || echo no)"
        printf 'the key is gone\n' > "$root/memory/key.md"
        folder_git_commit "$root" "" >/dev/null
        echo "log:"; foldergit_log "$root"
        ;;
      session)
        local session companion_proof
        folder_git_init "$root"
        session="$root/.omac/sessions/agence-free-x"
        mkdir -p "$session/sub"
        state_tasks() { :; }
        companion_proof="$(proof_dir "$(project_realpath "$root")")/report.json"
        ( cd "$session/sub" && cmd_report --status blocked --question "Which change?" --option "Screenshots sent" )
        echo "checkout of the session: $(project_checkout_of "$session/sub" | sed "s|^$(project_realpath "$home")/||")"
        echo "checkout of the root: $(project_checkout_of "$root" | sed "s|^$(project_realpath "$home")/||")"
        echo "companion's report: $([ -f "$companion_proof" ] && echo yes || echo none)"
        echo "session's question: $(jq -r '.question // "none"' "$(proof_dir "$(project_realpath "$session")")/report.json" 2>/dev/null)"
        wait
        local here="$session/sub" input
        input=$(jq -nc --arg cwd "$here" '{cwd: $cwd}')
        tmx() { :; }
        foldergit_hooked() { echo "$1: ${2#"$(project_realpath "$home")"/}"; }
        foldergit_stop() { foldergit_hooked "delivery asked for" "$1"; }
        foldergit_settings() { foldergit_hooked "permission's task" "$1" >&3; }
        OMAC_HOOKS_AGENT_STOP=foldergit_stop sess_deliver_ask x "$input"
        foldergit_hooked "command's task" "$(command_task_path x "$input")"
        (unset CLAUDE_PROJECT_DIR; OMAC_HOOKS_TASK_SETTINGS=foldergit_settings supervise_worker_answer PreToolUse Read "$here" "$here/a.md" >/dev/null) 3>&1
        phone_backends() { echo webpush; }
        phone_webpush() { jq -r '.card' > "$home/card"; }
        OMAC_NOTIFY_LIVE=1 phone_live start x "$here" ""
        wait
        foldergit_hooked "live notification's card" "$(sed 's/^agent|x|//' "$home/card")"
        checkpoint_take "$here" >/dev/null
        echo "companion's snapshots: $(checkpoint_list "$root" | wc -l | tr -d ' ')"
        ;;
      repo)
        git init -q "$root"
        printf 'x\n' > "$root/project.yml"
        echo "write in a repo: [$(folder_git_commit "$root" "Set" project.yml)] commits $(git -C "$root" rev-list --all 2>/dev/null | wc -l | tr -d ' ')"
        echo "has a repo: $(project_has_repo "$root" && echo yes || echo no)"
        ;;
    esac
    rm -rf "$home"
  )
}
