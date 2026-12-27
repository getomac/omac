# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/scope/.
# shellcheck disable=SC2034

# A script of lines (tests/fixtures/scope/*.txt) against what spares the machine when tests/run.sh runs outside the
# CI: the fixture jobs (default_test_jobs), with HOME and the CI's variables simulated.
# changed.txt: tests/run.sh --changed (changed_filters) on a throwaway repo: repo, put FILE TEXT (printf), commit,
# edit FILE SED, reset, then changed lists the filters of what the edits touch, function by function.
run_scope() {
  (
    local home line
    home=$(mktemp -d)
    HOME="$home"; OMAC_HOME="$home/checkout"
    unset GITHUB_ACTIONS CI
    mkdir -p "$home/.config/omac" "$home/checkout"
    cores() { default_test_jobs "$1"; }
    FIXTURES="$OMAC_HOME/tests/fixtures"
    repo() { git -C "$OMAC_HOME" init -q -b main; }
    put() { mkdir -p "$(dirname "$OMAC_HOME/$1")"; printf "$2" > "$OMAC_HOME/$1"; }
    commit() { git -C "$OMAC_HOME" add -A; git -C "$OMAC_HOME" commit -qm base; }
    reset() { git -C "$OMAC_HOME" checkout -q -- .; git -C "$OMAC_HOME" clean -fdq; }
    changed() { changed_filters main | sort -u | tr '\n' ' '; echo; }
    edit() { sed -i "$2" "$OMAC_HOME/$1"; }
    while IFS= read -r line; do
      printf '> %s\n' "$line"
      eval "$line" > "$home/out" 2>&1
      sed 's/^/  /' "$home/out"
    done < "$1"
    rm -rf "$home"
  )
}
