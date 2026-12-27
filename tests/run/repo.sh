# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/repo/.
#
#   repo/NAME.txt            a .omac, then "--- machine" and what the machine
#                            sets (omac.base=BRANCH, other lines go in a
#                            projects/project.sh of an omac before #1380, taken
#                            by project_settings_migrate): the keys
#                            dotomac_settings reads, project_load,
#                            project_base, what the migration kept, project
#                            show of a found folder and of an unknown name,
#                            what an arrival's detected settings add (never a
#                            key the .omac or the machine has), and whether
#                            anything in the file ran
# shellcheck disable=SC1090,SC2016,SC2034

run_repo() {
  (
    local tmp repo content machine line path
    tmp=$(project_realpath "$(mktemp -d)"); repo="$tmp/project"; path="$tmp/caller"
    OMAC_HOME="$tmp/home"; XDG_STATE_HOME="$tmp/state"; export XDG_STATE_HOME
    mkdir -p "$OMAC_HOME/projects"; fixture_core "$OMAC_HOME"
    git init -q -b main "$repo"
    git -C "$repo" -c user.name=omac -c user.email=omac@localhost -c commit.gpgsign=false commit -q --allow-empty -m base
    git -C "$repo" update-ref refs/remotes/origin/main HEAD
    git -C "$repo" update-ref refs/remotes/origin/develop HEAD
    awk '/^--- machine$/ { exit } { print }' "$1" > "$repo/.omac"
    machine=$(awk 'found { print } /^--- machine$/ { found = 1 }' "$1")
    while IFS= read -r line; do
      case "$line" in
        omac.base=*) git -C "$repo" config omac.base "${line#omac.base=}" ;;
        '') ;;
        *) printf '%s\n' "$line" >> "$OMAC_HOME/projects/project.sh" ;;
      esac
    done <<< "$machine"
    [ -f "$OMAC_HOME/projects/project.sh" ] && printf 'PROJECT_PATH=%s\n' "$repo" >> "$OMAC_HOME/projects/project.sh"
    project_settings_migrate 2>&1 | sed "s|$tmp|TMP|g; s|$(short_path "$tmp")|TMP|g; s|projects.migrated-[0-9-]*|projects.migrated-DATE|g" | grep -v '^$' | sed 's/^/migrate: /'
    cd "$tmp" || exit 1
    echo "--- keys"
    dotomac_settings < "$repo/.omac"
    project_load "$repo"
    echo "--- project"
    echo "dev: $PROJECT_DEV"
    echo "url: ${PROJECT_URL_PATH:--}"
    echo "docker: ${PROJECT_DOCKER:--}"
    echo "label: $PROJECT_LABEL"
    echo "checks: $(printf '%q' "${PROJECT_CHECKS:-}")"
    echo "concise: ${OMAC_CONCISE_CHAT:--}"
    project_settings_show | sed "s|$tmp|TMP|g; s|$HOME|HOME|g"
    mkdir -p "$tmp/projets/docs" "$tmp/dev"
    OMAC_PROJECTS_DIR="$tmp/projets" OMAC_DEV_DIR="$tmp/dev" project_settings_show docs 2>&1 | sed "s|$tmp|TMP|g; s|$(short_path "$tmp")|TMP|g; s|^|found: |"
    echo "found exit: ${PIPESTATUS[0]}"
    OMAC_PROJECTS_DIR="$tmp/projets" OMAC_DEV_DIR="$tmp/dev" project_settings_show nope 2>&1 | sed "s|$tmp|TMP|g; s|$(short_path "$tmp")|TMP|g; s|^|unknown: |"
    echo "unknown exit: ${PIPESTATUS[0]}"
    echo "base: $(project_base "$repo")"
    if [ -e "$tmp/pwned" ]; then echo "executed: yes"; else echo "executed: no"; fi
    echo "--- arrival"
    state_projects() { :; }
    project_arrive_settings "$repo" '{"PROJECT_DEV":"npm run dev","PROJECT_URL_PATH":"/app","PROJECT_TEST":"npm test"}'
    project_settings_of "$repo" | sort | sed "s|$HOME|HOME|g"
    git -C "$repo" status --porcelain --ignored | sed 's/^/repo: /'
    echo "caller path: ${path#"$tmp"/}"
    rm -rf "$tmp"
  )
}
