# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/report/.
#
#   report/NAME.json         a report.json: two omac report without --pr-body,
#                            then the PR title and body ship reads (#238); then a
#                            page shown in the chat (--view), and one refused; files
#                            handed over (--file), accepted and refused; the summary's
#                            test address replaced by the task's Front, marked, or
#                            the environment said undeclared (#1808)
# shellcheck disable=SC1090,SC2016,SC2034

run_report() {
  (
    local repo
    repo=$(mktemp -d); XDG_STATE_HOME=$(mktemp -d)
    export XDG_STATE_HOME
    state_tasks() { :; }
    git -C "$repo" init -q
    project_load "$(project_realpath "$repo")"
    cp "$1" "$(proof_dir "$PROJECT_PATH")/report.json"
    cd "$repo" && cmd_report --summary "Next turn" && cmd_report --status needs_review
    echo "title: $(proof_report_get pr.title)"
    echo "body: $(proof_report_get pr.body)"
    echo "logged: $(wc -l < "$(proof_dir "$PROJECT_PATH")/reports.jsonl" | tr -d ' ')"
    echo "last logged is report.json: $(tail -n 1 "$(proof_dir "$PROJECT_PATH")/reports.jsonl" | jq -S 'del(.pr)' | cmp -s - <(jq -S 'del(.pr)' "$(proof_dir "$PROJECT_PATH")/report.json") && echo yes || echo no)"
    echo "summary reports: $(board_proof_summary "$PROJECT_PATH" | jq -c '[.reports[] | .status]')"
    printf '<p>chart</p>' > "$repo/../omac-chart page.html"
    printf 'x' > "$repo/../omac-notes.txt"
    cmd_report --status needs_review --view "$repo/../omac-chart page.html" | head -n 1
    local view; view=$(jq -r '.views[0]' "$(proof_dir "$PROJECT_PATH")/report.json")
    echo "view: $(printf '%s' "$view" | sed 's/^view-[0-9]*-/view-N-/') $(cat "$(proof_dir "$PROJECT_PATH")/$view")"
    cmd_report --view "$repo/../omac-notes.txt" | sed "s/: [^:]*$/: FILE/"; echo "code: ${PIPESTATUS[0]}"
    printf 'a,b\n1,2\n' > "$repo/../omac-export.csv"
    printf '%s' '%PDF-1.4 é' > "$repo/../omac-rapport final.pdf"
    printf 'MZ' > "$repo/../omac-tool.exe"
    cmd_report --status needs_review --file "$repo/../omac-export.csv" --file "$repo/../omac-rapport final.pdf" | head -n 1
    local stored
    jq -r '.files[] | "file: \(.file | sub("^file-[0-9]+-"; "file-N-")) name=\(.name) size=\(.size) type=\(.type)"' "$(proof_dir "$PROJECT_PATH")/report.json"
    for stored in $(jq -r '.files[].file' "$(proof_dir "$PROJECT_PATH")/report.json"); do
      case "$stored" in *csv) cmp -s "$(proof_dir "$PROJECT_PATH")/$stored" "$repo/../omac-export.csv" && echo "csv copied: same bytes" ;; *) cmp -s "$(proof_dir "$PROJECT_PATH")/$stored" "$repo/../omac-rapport final.pdf" && echo "pdf copied: same bytes" ;; esac
    done
    cmd_report --file "$repo/../omac-tool.exe" | sed "s/: [^:]*$/: FILE/"; echo "code: ${PIPESTATUS[0]}"
    REPORT_FILE_MAX=3 cmd_report --file "$repo/../omac-export.csv" | sed "s/^omac report: .* is over/omac report: FILE is over/"; echo "code: ${PIPESTATUS[0]}"
    cmd_report --file "$repo/../omac-missing.csv" | sed "s/: [^:]*$/: FILE/"; echo "code: ${PIPESTATUS[0]}"
    front_urls() { printf 'http://localhost:3130\thttps://omac-worker.tail1.ts.net:13130\n'; }
    project_dev_cmd() { printf 'pnpm run dev'; }
    cmd_report --summary "To test: https://acme-hub.example.ts.net:13130/dashboard" >/dev/null
    echo "test link: $(jq -c '[.summary, .test]' "$(proof_dir "$PROJECT_PATH")/report.json")"
    cmd_report --summary "On http://localhost:5173/x" >/dev/null
    echo "foreign port: $(jq -c '[.summary, .test]' "$(proof_dir "$PROJECT_PATH")/report.json")"
    project_dev_cmd() { :; }
    cmd_report --summary "On http://localhost:3130/x" >/dev/null
    echo "no front: $(jq -c '[.summary, .test]' "$(proof_dir "$PROJECT_PATH")/report.json")"
    echo "no front, one line: $(state_report_both "$(proof_dir "$PROJECT_PATH")/report.json" | tail -n 1)"
    project_dev_cmd() { printf 'pnpm run dev'; }
    cmd_report --summary "$(printf 'Long %.0s' {1..40}) http://localhost:3130/page" >/dev/null
    echo "long, one line: $(state_report_both "$(proof_dir "$PROJECT_PATH")/report.json" | tail -n 1)"
    rm -f "$repo/../omac-chart page.html" "$repo/../omac-notes.txt" "$repo/../omac-export.csv" "$repo/../omac-rapport final.pdf" "$repo/../omac-tool.exe"
    wait
    rm -rf "$repo" "$XDG_STATE_HOME"
  )
}
