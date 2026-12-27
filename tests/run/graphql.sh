# shellcheck shell=bash
# omac — tests/run.sh: the fixtures of tests/fixtures/graphql/.
#
#   graphql/NAME.json        { targets, response }: a GraphQL answer of the GitHub
#                            sync (packages/code/core/github.ts) as the caches it writes
#                            (prs-full, prs, reviews, issues, merged, closed, github.tsv)
# shellcheck disable=SC1090,SC2016,SC2034

run_graphql() {
  (
    local dir file
    dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
    core_node "$GITHUB_SYNC" --export "$1" "$dir" /work/shop || return 1
    for file in "$dir"/*; do
      echo "== $(basename "$file")"
      awk -F'\t' -v OFS='\t' 'FILENAME ~ /github\.tsv$/ && FNR > 1 { if ($5 != "-") $5 = "NOW"; if ($7 != "" && $7 != "-") $7 = "NOW"; if ($8 != "" && $8 != "-") $8 = "NOW" } { print }' "$file"
    done
  )
}
